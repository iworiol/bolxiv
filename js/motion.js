// PC-only sequence editor. Records persist separately from normal content and Drive data.
(()=>{
 const desktop=matchMedia('(min-width:851px)');
 // A sequence-owned lane, never a layout object or position/appearance track.
 const castRowId='@sequence/cast';
 const castClip=clip=>clip?.kind==='cast'&&clip.objectId===castRowId;
 const castPositions=Object.freeze(['top','middle','bottom']);
 let view=null,active=false,unsupported=false,ownerGroup=null,queued=false,owner=null,page=null,picked=null,preview=null;
 const locks=new Map();
 const toolbarLocks=new Map();
 const phaseViewStates=new Map();
 let mountedPhaseId=null,viewRestoreToken=0,skipPhaseRestore=false;
 const drafts=new Map(),rows=new Map(),objects=new Map(),storedSequences=new Map(),pendingSequences=new Map(),identitySaved=new Set();
 let sequenceDb=null,storageReady=false,storageFailure=null,storageTimer=0,storageWorker=null,storageClearing=false,storageWarned=false;
 const sequencePrefix='bolxiv-sequence:';
 const sequenceHistories=new WeakMap(),removedSequenceObjects=new Map(),clipMembershipEpochs=new WeakMap();
 let layoutSwapStates=new WeakMap();
 function layoutHistoryState(board){return layoutSwapStates.get(board)||null}
 function editableSequence(id){
  let value=drafts.get(id);if(!value){const saved=pendingSequences.get(id)||storedSequences.get(id);if(!saved)return null;value=decodeDraft(saved);drafts.set(id,value)}return value;
 }
 function prepareObjectPositionSwap(items){
  if(storageClearing||storageFailure||!storageReady)return {error:storageFailure?'シーケンスの保存データを読み込めないため、位置を入れ替えられません。':'シーケンスの保存データを読み込み中です。少し待ってから入れ替えてください。'};
  const sequenceId=data.pageSequenceIds?.[data.page];if(!sequenceId)return null;
  let value;try{value=editableSequence(sequenceId)}catch(error){return {error:'シーケンスの保存データが不正なため、位置を入れ替えられません。'}}if(!value)return null;
  const ids=items.map(item=>item.id),swap=id=>id===ids[0]?ids[1]:id===ids[1]?ids[0]:id;
  if(!value.starts.some(clip=>ids.includes(clip.objectId))&&!ids.some(id=>value.bases.has(id)||(value.tracks.get(id)||[]).length))return null;
  for(let i=0;i<2;i++){const source=ids[i],target=items[1-i],frames=value.tracks.get(source)||[],hasData=value.starts.some(clip=>clip.objectId===source)||frames.length||value.bases.has(source);if(hasData&&!sequenceObject(target)||frames.some(frame=>frame.appearance&&!appearanceAction(frame.appearance.type)?.supports(target)))return {error:'移動先のオブジェクトで使えないシーケンス設定があるため、位置を入れ替えられません。'};}
  return {sequenceId,ids,value,board:data,swap};
 }
 function swapSequenceObjects(sequenceId,ids,value=editableSequence(sequenceId)){
  if(!value)return;
  const [a,b]=ids,swap=id=>id===a?b:id===b?a:id;
  for(const map of [value.bases,value.tracks,value.motions,value.activeMotions]){const hasA=map.has(a),hasB=map.has(b),first=map.get(a),second=map.get(b);if(hasB)map.set(a,second);else map.delete(a);if(hasA)map.set(b,first);else map.delete(b)}
  for(const clip of value.starts)clip.objectId=swap(clip.objectId);
  const state=phaseViewStates.get(sequenceId);if(state){state.picked=swap(state.picked);state.objectIds=(state.objectIds||[]).map(swap);state.keys=(state.keys||[]).map(key=>({...key,id:swap(key.id)}))}
  sequenceHistories.delete(value);queueSequenceWrite(sequenceId,encodeDraft(value));
 }
 function applyObjectPositionSwap(prepared){
  if(!prepared||prepared.error||prepared.board!==data)return;
  swapSequenceObjects(prepared.sequenceId,prepared.ids,prepared.value);
  const next={previous:layoutHistoryState(data),operation:{sequenceId:prepared.sequenceId,ids:prepared.ids.slice()}};layoutSwapStates.set(data,next);
  // The layout stack holds at most 100 operations. Older transpositions are not needed.
  let oldest=next;for(let i=0;i<100&&oldest.previous;i++)oldest=oldest.previous;oldest.previous=null;
 }
 function restoreLayoutHistory(previous,next,target){
  const source=layoutHistoryState(previous);if(source!==target){const ancestors=new Set([null]);for(let at=source;at;at=at.previous)ancestors.add(at);const forward=[];let common=target;while(!ancestors.has(common)){forward.push(common);common=common.previous}for(let at=source;at!==common;at=at.previous)swapSequenceObjects(at.operation.sequenceId,at.operation.ids);for(const at of forward.reverse())swapSequenceObjects(at.operation.sequenceId,at.operation.ids)}
  if(target)layoutSwapStates.set(next,target);else layoutSwapStates.delete(next);
 }
 function sequenceHistory(){let state=sequenceHistories.get(draft);if(!state){state={current:JSON.stringify(encodeDraft(draft)),undo:[],redo:[]};sequenceHistories.set(draft,state)}return state}
 function rememberSequenceEdit(value){const state=sequenceHistory(),next=JSON.stringify(value);if(next!==state.current){state.undo.push(state.current);if(state.undo.length>100)state.undo.shift();state.redo=[];state.current=next}updateHistoryButtons()}
 function sequenceCanHistory(forward){return active&&!unsupported&&draft&&!pointerDrag&&!timeDrag&&!reorderSource&&(forward?sequenceHistory().redo:sequenceHistory().undo).length>0}
 function sequenceHistoryAction(forward){
  if(!sequenceCanHistory(forward))return;closeSequenceMenu();pausePlayback();
  const state=sequenceHistory(),from=forward?state.redo:state.undo,to=forward?state.undo:state.redo,time=draft.time,id=picked,objectIds=[...selectedObjects],band=selectedBand,recording=recordingBand,clips=[...selectedClips],activeMotions=new Map(draft.activeMotions);
  const scroll=[...view.root.querySelectorAll('.motion-timeline-scroll,.motion-horizontal-scroll,.motion-properties-body')].map(node=>({node,top:node.scrollTop,left:node.scrollLeft}));
  const keys=[...selectedKeys.values()].map(key=>({id:key.id,time:key.frame.time}));
  const membershipBefore=clipMembershipSnapshot(draft);to.push(state.current);state.current=from.pop();Object.assign(draft,decodeDraft(JSON.parse(state.current)),{time});markClipMembershipChanges(draft,membershipBefore);
  for(const [id,motion]of activeMotions)if(draft.motions.get(id)?.some(item=>item.id===motion))draft.activeMotions.set(id,motion);
  owner=page=null;refresh();
  selectRecordingBand(draft.starts.find(group=>group.id===recording));
  const selectedGroup=draft.starts.find(group=>group.id===band);if(selectedGroup)selectRecordingBand(selectedGroup,{inspect:true});else if(id&&rows.has(id))selectObject(id,{objectIds});
  for(const key of keys){const frame=draft.tracks.get(key.id)?.find(frame=>frame.time===key.time),node=rows.get(key.id)?.markers.get(key.time);if(frame&&node)pickKey(key.id,frame,node,true)}
  for(const clip of clips)if(draft.starts.some(group=>group.id===clip))selectedClips.add(clip);updateClipSelection();setTime(time,{snap:false});for(const saved of scroll){saved.node.scrollTop=saved.top;saved.node.scrollLeft=saved.left}
  persistDraft();notify(forward?'シーケンスの操作をやり直しました':'シーケンスの操作を元に戻しました');
 }
 const sequenceObject=item=>item&&item.type!=='text';
 // Appearance actions own their parameters, target support and playback calculation.
 const appearanceDurationParameter=Object.freeze({min:100,max:60000,step:100,defaultValue:1000});
 const fadeDurationParameter=Object.freeze({...appearanceDurationParameter,defaultValue:300});
 const anyAppearanceTarget=()=>true;
 const appearanceActions=Object.freeze(Object.fromEntries([
  ['show',{label:'表示',visible:true,supports:anyAppearanceTarget}],
  ['hide',{label:'非表示',visible:false,supports:anyAppearanceTarget}],
  ['grow',{label:'中心から拡大して表示',visible:true,supports:item=>item?.type==='circle'||item?.type==='icon'&&item.iconName==='AoE 円範囲',duration:appearanceDurationParameter,sample:(progress,frame)=>({visible:frame.visible,scale:Math.round(progress*10000)/10000,opacity:1})}],
  ['fade-in',{label:'フェードイン',visible:true,supports:anyAppearanceTarget,duration:fadeDurationParameter,defaultOnSelect:true,sample:progress=>({visible:progress>0,scale:1,opacity:progress})}],
  ['fade-out',{label:'フェードアウト',visible:false,supports:anyAppearanceTarget,duration:fadeDurationParameter,defaultOnSelect:true,sample:progress=>({visible:progress<1,scale:1,opacity:1-progress})}]
 ].map(([type,definition])=>[type,Object.freeze({type,...definition})])));
 const appearanceAction=type=>Object.hasOwn(appearanceActions,type)?appearanceActions[type]:null;
 const defaultEffectDuration=type=>appearanceAction(type)?.duration?.defaultValue||0;
 const effectDuration=frame=>appearanceAction(frame.appearance?.type)?.duration?frame.appearance.duration:0;
 function readAppearanceDuration(input){return Math.round(Number(input.value)*1000/appearanceDurationParameter.step)*appearanceDurationParameter.step}
 function validAppearanceDuration(action,duration,time,end){return !!action?.duration&&Number.isInteger(duration)&&duration>=action.duration.min&&duration<=action.duration.max&&time+duration<=end}
 function writeAppearance(frame,action,duration){frame.visible=action.visible;if(action.duration)frame.appearance={type:action.type,duration};else delete frame.appearance}
 function appearanceOptionsMarkup(){return '<option value="mixed" disabled hidden>混在</option>'+Object.entries(appearanceActions).map(([type,action])=>'<option value="'+type+'">'+action.label+'</option>').join('')}
 function updateAppearanceOptions(items,multiple=false){for(const option of view.visible.options){const action=appearanceAction(option.value),available=action&&items.every(item=>action.supports(item));option.hidden=option.value==='mixed'?!multiple:!available;option.disabled=!available}}

 function sequenceStatus(text){window.BolxivSaveStatus.set('sequence',text)}
 const positionFrame=frame=>Number.isFinite(frame.x)&&Number.isFinite(frame.y);
 function releaseUnusedBase(value,id){if(value.bases.has(id)&&!(value.tracks.get(id)||[]).some(positionFrame)){value.bases.delete(id);return true}return false}
 function clipMembershipSnapshot(value){return new Map(value.starts.map(clip=>[clip.id,clip.clipGroupId||null]))}
 function clipEpochs(value){let epochs=clipMembershipEpochs.get(value);if(!epochs){epochs=new Map();clipMembershipEpochs.set(value,epochs)}return epochs}
 function markClipMembershipChanges(value,before){const epochs=clipEpochs(value);for(const clip of value.starts)if(before.get(clip.id)!==(clip.clipGroupId||null))epochs.set(clip.id,(epochs.get(clip.id)||0)+1)}
 // Removed object records are an in-memory companion to layout Undo, never saved/exported.
 function archiveRemovedObjects(sequenceId,value,missing){
  if(!missing.size)return;let archive=removedSequenceObjects.get(sequenceId);if(!archive){archive={records:new Map(),repairs:new Map(),batches:[]};removedSequenceObjects.set(sequenceId,archive)}
  const byObject=new Map(),byGroup=new Map(),order=new Map((value.order||[]).map((id,index)=>[id,index])),epochs=clipEpochs(value),batch={records:[],repairs:[]};
  for(const clip of value.starts){if(!byObject.has(clip.objectId))byObject.set(clip.objectId,[]);byObject.get(clip.objectId).push(clip);if(clip.clipGroupId){if(!byGroup.has(clip.clipGroupId))byGroup.set(clip.clipGroupId,[]);byGroup.get(clip.clipGroupId).push(clip)}}
  for(const id of missing){const clips=byObject.get(id)||[],tracks=value.tracks.get(id)||[],motions=value.motions.get(id)||[];if(!clips.length&&!tracks.length&&!value.bases.has(id))continue;
   const record=JSON.parse(JSON.stringify({base:value.bases.get(id),tracks,motions,clips,active:value.activeMotions.get(id),orderIndex:order.get(id)??-1,epochs:clips.map(clip=>[clip.id,epochs.get(clip.id)||0])}));archive.records.set(id,record);batch.records.push([id,record]);
  }
  for(const [id,clips]of byGroup)if(clips.some(clip=>missing.has(clip.objectId))&&clips.filter(clip=>!missing.has(clip.objectId)).length<2&&!archive.repairs.has(id)){const repair={id,members:clips.map(clip=>({id:clip.id,objectId:clip.objectId,color:clip.clipGroupColor,epoch:epochs.get(clip.id)||0}))};archive.repairs.set(id,repair);batch.repairs.push([id,repair])}
  if(batch.records.length||batch.repairs.length)archive.batches.push(batch);
  while(archive.batches.length>100){const old=archive.batches.shift();for(const [id,record]of old.records)if(archive.records.get(id)===record)archive.records.delete(id);for(const [id,repair]of old.repairs)if(archive.repairs.get(id)===repair)archive.repairs.delete(id)}
 }
 function discardClipRepairs(clipIds){const archive=removedSequenceObjects.get(mountedPhaseId);if(!archive)return;const removed=new Map(draft.starts.filter(clip=>clipIds.has(clip.id)).map(clip=>[clip.id,clip.objectId]));for(const [id,repair]of archive.repairs)if(repair.members.some(member=>removed.get(member.id)===member.objectId))archive.repairs.delete(id)}
 function restoreLayoutObjects(previous,next){
  if(storageClearing||!removedSequenceObjects.size)return;
  const oldPages=new Map((previous.pageSequenceIds||[]).map((id,index)=>[id,previous.pages[index]])),newPages=new Map((next.pageSequenceIds||[]).map((id,index)=>[id,next.pages[index]]));
  for(const [sequenceId,archive]of removedSequenceObjects){if(!archive.records.size)continue;const page=newPages.get(sequenceId);if(!page)continue;const present=new Set(page.map(item=>item.id)),before=new Set((oldPages.get(sequenceId)||[]).map(item=>item.id)),restored=[...archive.records].filter(([id])=>present.has(id)&&!before.has(id));if(!restored.length)continue;
   const value=drafts.get(sequenceId);if(!value)continue;const used=new Set(value.starts.map(clip=>clip.id)),epochs=clipEpochs(value),peers=new Map();for(const clip of value.starts)if(clip.clipGroupId&&!peers.has(clip.clipGroupId))peers.set(clip.clipGroupId,clip);let nextClipIndex=1;restored.sort((a,b)=>a[1].orderIndex-b[1].orderIndex);
   for(const [id,record]of restored){if(value.tracks.has(id)||value.starts.some(clip=>clip.objectId===id)){archive.records.delete(id);continue}const copy=JSON.parse(JSON.stringify(record)),remap=new Map(),oldEpochs=new Map(copy.epochs||[]);
    for(const clip of copy.clips){const original=clip.id;if(used.has(original)){while(used.has('start-'+nextClipIndex))nextClipIndex++;clip.id='start-'+nextClipIndex++}used.add(clip.id);remap.set(original,clip.id);epochs.set(clip.id,oldEpochs.get(original)||0);const peer=clip.clipGroupId&&peers.get(clip.clipGroupId);if(peer){if(peer.clipGroupColor)clip.clipGroupColor=peer.clipGroupColor;else delete clip.clipGroupColor}}
    for(const motion of copy.motions)motion.startId=remap.get(motion.startId)||motion.startId;
    if(copy.base)value.bases.set(id,copy.base);if(copy.tracks.length)value.tracks.set(id,copy.tracks);value.motions.set(id,copy.motions);if(copy.active)value.activeMotions.set(id,copy.active);value.starts.push(...copy.clips);for(const clip of copy.clips)if(clip.clipGroupId&&!peers.has(clip.clipGroupId))peers.set(clip.clipGroupId,clip);
    if(value.order&&!value.order.includes(id))value.order.splice(Math.max(0,Math.min(copy.orderIndex<0?value.order.length:copy.orderIndex,value.order.length)),0,id);
    for(const repair of archive.repairs.values())for(const member of repair.members)if(member.objectId===id)member.id=remap.get(member.id)||member.id;archive.records.delete(id);releaseUnusedBase(value,id);
   }
   const clips=new Map(value.starts.map(clip=>[clip.id,clip]));
   for(const [id,repair]of archive.repairs){const members=repair.members.map(member=>({member,clip:clips.get(member.id)})).filter(({member,clip})=>clip?.objectId===member.objectId);if(members.some(({member,clip})=>(epochs.get(clip.id)||0)!==member.epoch||clip.clipGroupId&&clip.clipGroupId!==id)){archive.repairs.delete(id);continue}if(members.length<2)continue;for(const {member,clip}of members){clip.clipGroupId=id;if(member.color)clip.clipGroupColor=member.color;else delete clip.clipGroupColor}archive.repairs.delete(id)}
   normalizeClipGroups(value);sequenceHistories.delete(value);queueSequenceWrite(sequenceId,encodeDraft(value));if(!archive.records.size&&!archive.repairs.size)removedSequenceObjects.delete(sequenceId);
  }
 }
 function encodeDraft(value){return JSON.parse(JSON.stringify({schema:2,starts:value.starts,bases:[...value.bases],tracks:[...value.tracks],motions:[...value.motions],order:value.order??null}))}
 function migrateSequence(value){
  const copy=JSON.parse(JSON.stringify(value));if(copy.schema!==1)return copy;
  const old=new Map(copy.starts.map(group=>[group.id,group]));let index=1;
  copy.starts=[];
  for(const [objectId,motions]of copy.motions)for(const motion of motions){const source=old.get(motion.startId);if(!source)throw Error('変換元の区間が見つかりません');const group={...source,id:'start-'+index++,objectId,name:source.name==='基準'?motion.name:source.name};copy.starts.push(group);motion.startId=group.id}
  copy.schema=2;return copy;
 }
 function decodeDraft(value){
  if(![1,2].includes(value?.schema)||!Array.isArray(value.starts)||(value.schema===1&&!value.starts.length))throw Error('シーケンス保存データの形式が不正です');
  const copy=migrateSequence(value),beforeCount=copy.starts.length,usedStarts=new Set((copy.motions||[]).flatMap(([,items])=>items.map(item=>item.startId)));
  const casts=copy.starts.filter(clip=>clip.kind==='cast'||clip.objectId===castRowId);
  if(casts.some(clip=>!castClip(clip)||typeof clip.name!=='string'||clip.name.length>80||clip.castPosition!==undefined&&!castPositions.includes(clip.castPosition))||casts.some(clip=>casts.some(other=>other!==clip&&clip.time<other.end&&other.time<clip.end))||(copy.motions||[]).some(([id])=>id===castRowId)||(copy.tracks||[]).some(([id])=>id===castRowId)||(copy.bases||[]).some(([id])=>id===castRowId))throw Error('キャストバーの保存データが不正です');
  copy.starts=copy.starts.filter(group=>!(group.id==='start-0'&&!group.objectId&&!usedStarts.has(group.id)));
  if(copy.order!=null&&(!Array.isArray(copy.order)||copy.order.some(id=>typeof id!=='string')||new Set(copy.order).size!==copy.order.length))throw Error('シーケンスの行順が不正です');
  if(copy.starts.some(group=>typeof group.id!=='string'||!Number.isFinite(group.time)||!Number.isFinite(group.end)||group.time<0||group.end>300000||group.end-group.time<100||(group.clipGroupColor!==undefined&&!validGroupColor(group.clipGroupColor))||(group.clipGroupId!==undefined&&(typeof group.clipGroupId!=='string'||!group.clipGroupId))))throw Error('シーケンスの期間が不正です');
  const bases=new Map(copy.bases),tracks=new Map(copy.tracks),motions=new Map(copy.motions),groups=new Map(copy.starts.map(group=>[group.id,group]));
  if(groups.size!==copy.starts.length)throw Error('開始タイミングの識別情報が重複しています');
  for(const [id,items]of motions)if(typeof id!=='string'||!Array.isArray(items)||items.some(item=>typeof item.id!=='string'||!groups.has(item.startId)||groups.get(item.startId).objectId!==id)||new Set(items.map(item=>item.id)).size!==items.length)throw Error('動きの保存データが不正です');
  for(const [id,frames]of tracks){if(!Array.isArray(frames)||!motions.has(id)||new Set(frames.map(frame=>frame.time)).size!==frames.length)throw Error('時刻の保存データが不正です');for(const frame of frames){const motion=motions.get(id).find(motion=>motion.id===frame.motionId),group=motion&&groups.get(motion.startId);if(!group||!Number.isFinite(frame.time)||frame.time<group.time||frame.time>group.end||('x'in frame&&(!Number.isFinite(frame.x)||!Number.isFinite(frame.y)))||('visible'in frame&&typeof frame.visible!=='boolean'))throw Error('時刻の保存データが不正です')}frames.sort((a,b)=>a.time-b.time)}
  for(const [id,frames]of tracks)for(const frame of frames)if(frame.appearance){const group=groups.get(motions.get(id).find(motion=>motion.id===frame.motionId).startId);const action=appearanceAction(frame.appearance.type);if(frame.visible!==action?.visible||!validAppearanceDuration(action,frame.appearance.duration,frame.time,group.end))throw Error('表示エフェクトの保存データが不正です')}
  let releasedBase=false;for(const id of [...bases.keys()])if(releaseUnusedBase({bases,tracks},id))releasedBase=true;
  return {time:0,starts:copy.starts,bases,tracks,motions,activeMotions:new Map(),order:copy.order??null,migrated:releasedBase||value.schema===1||copy.starts.length!==beforeCount};
 }
 function sequenceTransaction(mode,action){return new Promise((resolve,reject)=>{let tx;try{if(storageFailure)throw storageFailure;tx=sequenceDb.transaction('boards',mode);tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error||Error('シーケンスの保存が中断されました'));tx.onerror=()=>{};const store=tx.objectStore('boards');if(mode==='readwrite')window.BolxivSession.guardWrite(store,tx,()=>action(store));else action(store)}catch(error){if(tx)try{tx.abort()}catch{}reject(error)}})}
 function reportStorageFailure(error){sequenceStatus('未保存');console.warn('Sequence persistence failed',error);if(!storageWarned){storageWarned=true;notifyFailure('シーケンスを自動保存できませんでした',{error,retained:'編集内容はこの画面に残っています',action:'この画面を閉じずに、ブラウザーの保存容量・設定を確認してください。次の編集時に再試行します。'})}}
 async function flushSequences(){
  clearTimeout(storageTimer);storageTimer=0;if(storageWorker)return storageWorker;if(storageClearing||!pendingSequences.size)return;
  storageWorker=(async()=>{while(pendingSequences.size&&!storageClearing){const [id,value]=pendingSequences.entries().next().value;try{
   if(!window.BolxivSession.owned)throw Error('保存先を使用する権限がありません');
   if(!identitySaved.has(id)){if(!persistBoardSafely(JSON.stringify(boardSaveState()),true))throw Error('フェーズの識別情報を保存できません');await window.boardStorage.flush();identitySaved.add(id)}
   sequenceStatus('保存中…');const original=storedSequences.get(id);await sequenceTransaction('readwrite',store=>{if(original?.schema===1){const key='bolxiv-sequence-v1-backup:'+id,request=store.getKey(key);request.onsuccess=()=>{if(request.result===undefined)store.put(original,key)}}store.put(value,sequencePrefix+id)});storedSequences.set(id,value);if(pendingSequences.get(id)===value)pendingSequences.delete(id);
  }catch(error){reportStorageFailure(error);break}}
  if(!pendingSequences.size&&!storageClearing){storageWarned=false;sequenceStatus('保存済み')}
  })().finally(()=>{storageWorker=null});return storageWorker;
 }
 function queueSequenceWrite(id,value){if(JSON.stringify(value)===JSON.stringify(pendingSequences.get(id)||storedSequences.get(id)))return;pendingSequences.set(id,value);sequenceStatus('未保存の変更あり');clearTimeout(storageTimer);storageTimer=setTimeout(flushSequences,180)}
 function persistDraft(){if(!active||unsupported||!draft||storageClearing)return;const id=owner?.pageSequenceIds?.[owner.pages.indexOf(page)];if(!id)return;reconcileTimelineExtent();const value=encodeDraft(draft);rememberSequenceEdit(value);queueSequenceWrite(id,value)}
 async function initializeSequences(){try{
  sequenceDb=await new Promise((resolve,reject)=>{const request=indexedDB.open('tactica-board-storage',2);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);request.onblocked=()=>reject(Error('シーケンスの保存先を開けません'))});
  sequenceDb.onversionchange=()=>{sequenceDb.close();storageFailure=Error('保存先が更新されました。再読み込みしてください')};
  await sequenceTransaction('readonly',store=>{const request=store.openCursor(IDBKeyRange.bound(sequencePrefix,sequencePrefix+'\uffff'));request.onsuccess=()=>{const entry=request.result;if(entry){const id=String(entry.key).slice(sequencePrefix.length);storedSequences.set(id,entry.value);identitySaved.add(id);entry.continue()}}});storageReady=true;sequenceStatus('保存済み');
 }catch(error){storageFailure=error;console.warn('Sequence storage initialization failed',error)}scheduleRefresh()}
 const timelineZoomLevels=Object.freeze([.5,.75,1,1.25,1.5,1.75,2]);let pixelsPerSecond=100;
 const durationMs=300000,stepMs=100,playbackRates=Object.freeze([.5,1,1.5,2]);
 let timelineDurationMs=10000;
 let recordingBand=null,selectedBand=null;
 const selectedClips=new Set();
 let layoutGridBefore=null;
 let timelineResize=null,preferredTimelineHeight=null;
 let reorderSource=null,reorderTarget=null,rowDragOwner=null;
 const reorderType='application/x-bolxiv-sequence-row';
 function clearReorderTarget(){if(reorderTarget){clearListDropState(reorderTarget);reorderTarget=null}}
 function endRowReorder(){if(pointerDrag?.fromList){finishMove(null,true);markActiveKey()}view?.preview.classList.remove('motion-list-drop-target');clearReorderTarget();reorderSource=null;rowDragOwner=null;if(active)updateHistoryButtons()}
 const canReorderRows=()=>active&&!unsupported&&!playback&&!pointerDrag&&!timeDrag&&!timelineResize;
 function layoutRowOrder(){return objectLayerBlocks(current().slice().reverse()).flat().map(item=>item.id)}
 function reorderRows(from,to,after){
  const order=draft.order?.slice()||layoutRowOrder(),previous=order.slice(),index=order.indexOf(from);if(index<0||from===to)return;
  order.splice(index,1);const target=order.indexOf(to);if(target<0)return;order.splice(target+(after?1:0),0,from);
  if(order.every((id,i)=>id===previous[i]))return;
  draft.order=order;const nodes=new Map([...view.rows.children].map(row=>[row.dataset.id,row]));
  const scroller=view.rows.closest('.motion-timeline-scroll'),top=scroller.scrollTop,left=scroller.scrollLeft,focused=view.rows.contains(document.activeElement)?document.activeElement:null;
  // Moving all rows through append(...rows) empties the list temporarily and clamps scrollTop to zero.
  [castRowId,...order.filter(id=>nodes.has(id))].filter(id=>nodes.has(id)).forEach((id,index)=>{const node=nodes.get(id);if(view.rows.children[index]!==node)view.rows.insertBefore(node,view.rows.children[index]||null)});
  if(focused&&document.activeElement!==focused)focused.focus({preventScroll:true});
  if(scroller.scrollTop!==top)scroller.scrollTop=top;if(scroller.scrollLeft!==left)scroller.scrollLeft=left;persistDraft();
 }
 function bindRowReorder(button,id){
  button.draggable=true;button.title+='\nドラッグ：リスト内で並べ替え／プレビューで移動';
  button.ondragstart=event=>{if(!canReorderRows()){event.preventDefault();return}reorderSource=id;rowDragOwner={owner:data,page:current()};event.dataTransfer.setData(reorderType,id);event.dataTransfer.effectAllowed='move';beginCanvasRowGhost(event,button,view.preview)};
  button.ondragover=event=>{if(!reorderSource||reorderSource===id||!canReorderRows()||!Array.from(event.dataTransfer.types).includes(reorderType))return;event.preventDefault();event.stopPropagation();const after=event.clientY>button.getBoundingClientRect().top+button.offsetHeight/2;if(reorderTarget!==button){clearReorderTarget();reorderTarget=button}setListDropState(button,{over:true,before:!after,after});event.dataTransfer.dropEffect='move'};
  button.ondragleave=event=>{if(!button.contains(event.relatedTarget)&&reorderTarget===button)clearReorderTarget()};
  button.ondrop=event=>{if(!reorderSource||!canReorderRows()||!Array.from(event.dataTransfer.types).includes(reorderType))return;event.preventDefault();event.stopPropagation();reorderRows(reorderSource,id,event.clientY>button.getBoundingClientRect().top+button.offsetHeight/2);endRowReorder()};
  button.ondragend=endRowReorder;
 }
 let sequenceMenu=null,menuOwner=null,menuPage=null;
 let coordinateGesture=null;
 let draft=null,pointerDrag=null,timeDrag=null,activeKey=null,pickedItem=null,playback=null,animationFrame=0,playbackRate=1;
 const selectedObjects=new Set();let objectAnchor=null;
 const selectedKeys=new Map();
 function clearKeySelection(){for(const item of selectedKeys.values())item.key.classList.remove('motion-key-selected');selectedKeys.clear()}
 function pickKey(id,frame,key,additive=false){
  if(additive&&selectedKeys.has(frame)){selectedKeys.delete(frame);key.classList.remove('motion-key-selected');const remaining=[...selectedKeys.values()].at(-1);if(remaining){selectObject(remaining.id,{preserveKeys:true});chooseFrameMotion(remaining.id,remaining.frame.time);setTime(remaining.frame.time)}else markActiveKey();return false}
  if(!additive&&!selectedKeys.has(frame))clearKeySelection();
  selectedKeys.set(frame,{id,frame,key});key.classList.add('motion-key-selected');return true;
 }
 const seconds=time=>(time/1000).toFixed(1),rounded=value=>Math.round(value*100)/100;
 const validGroupColor=value=>typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value);
 const bandColor=()=> 'var(--workspace-content-ink,var(--blue,#4769b3))';
 function clipRangesValid(changes){const changed=new Map(changes.map(group=>[group.id,group])),next=draft.starts.map(group=>changed.get(group.id)||group);for(const group of changes)if(next.some(other=>other.id!==group.id&&other.objectId===group.objectId&&group.time<other.end&&other.time<group.end))return false;return true}
 function reportClipOverlap(){const message='同じ行の区間は重ねられません。空いている時間を指定してください。';reportStartError(message);return message}
 function keyAtPointer(event){return document.elementsFromPoint(event.clientX,event.clientY).map(node=>node.closest?.('.motion-keyframe')).find(node=>node&&view.rows.contains(node))}
 function keyMoveProposal(gesture){
  const delta=gesture.targetTime-gesture.originalTime,keys=gesture.keys||[{id:gesture.id,frame:gesture.frame,key:gesture.key,originalTime:gesture.originalTime}],moving=new Set(keys.map(item=>item.frame));
  const clipsByObject=gesture.clipTargets??=new Map();
  const records=keys.map(item=>{const time=item.originalTime+delta,originalGroup=item.originalGroup??=groupFor(frameMotion(item.id,item.frame));if(!clipsByObject.has(item.id))clipsByObject.set(item.id,draft.starts.filter(clip=>clip.objectId===item.id&&!castClip(clip)));const clips=clipsByObject.get(item.id),group=time===item.originalTime?originalGroup:clips.find(clip=>time>=clip.time&&time<clip.end)||(originalGroup&&inBand(originalGroup,time)?originalGroup:clips.find(clip=>inBand(clip,time)));return {...item,time,originalGroup,group}});let reason='';
  for(const item of records){if(!item.group){reason='移動先にクリップがありません';break}if(!inBand(item.group,item.time+effectDuration(item.frame))){reason='効果が移動先のクリップに収まりません';break}if(gesture.fixedTimes?gesture.fixedTimes.get(item.id)?.has(item.time):(draft.tracks.get(item.id)||[]).some(frame=>!moving.has(frame)&&frame.time===item.time)){reason='同じ時刻にキーがあります';break}}
  return {time:gesture.originalTime+delta,valid:!reason,reason,records};
 }
 function clearKeyDragFeedback(gesture){view.root.classList.remove('motion-key-dragging');for(const node of gesture.dropTargets||[])node.classList.remove('motion-key-drop-target');for(const item of gesture.keys||[{key:gesture.key}])item.key?.classList.remove('motion-key-drag-source');gesture.ghost?.remove()}
 function showKeyDragFeedback(gesture,event){
  if(!gesture.ghost){const ghost=document.createElement('div');ghost.className='motion-key-drag-ghost';ghost.setAttribute('aria-hidden','true');ghost.append(gesture.key.querySelector('svg').cloneNode(true));const caption=document.createElement('span');ghost.append(caption);document.body.append(ghost);gesture.ghost=ghost;gesture.ghostCaption=caption;gesture.sourceColor=getComputedStyle(gesture.key).color;for(const item of gesture.keys)item.key.classList.add('motion-key-drag-source')}
  const proposal=keyMoveProposal(gesture),ghost=gesture.ghost;ghost.style.color=gesture.sourceColor;ghost.style.left=Math.min(event.clientX+12,innerWidth-224)+'px';ghost.style.top=Math.max(18,Math.min(event.clientY,innerHeight-18))+'px';ghost.classList.toggle('motion-key-drop-invalid',!proposal.valid);
  const targets=new Set(proposal.valid?proposal.records.map(item=>view.startButtons.get(item.group.id)).filter(Boolean):[]);for(const node of gesture.dropTargets||[])if(!targets.has(node))node.classList.remove('motion-key-drop-target');for(const node of targets)if(!gesture.dropTargets?.has(node))node.classList.add('motion-key-drop-target');gesture.dropTargets=targets;
  const transferred=proposal.records.some(item=>item.group&&item.group!==item.originalGroup);gesture.ghostCaption.textContent=proposal.valid?((gesture.keys.length>1?gesture.keys.length+'個 · ':'')+seconds(proposal.time)+'秒'+(transferred?gesture.keys.length===1?' → '+proposal.records[0].group.name:'（クリップ間移動）':'')):proposal.reason;
  return proposal;
 }
 const motionFor=id=>draft?.motions.get(id)?.find(motion=>motion.id===draft.activeMotions.get(id))||draft?.motions.get(id)?.[0];
 const groupFor=motion=>motion?draft?.starts.find(group=>group.id===motion.startId):null;
 const frameMotion=(id,frame)=>draft.motions.get(id)?.find(motion=>motion.id===frame.motionId);
 const startGroup=id=>groupFor(motionFor(id));
 function nextMotionId(motions){let index=0;while(motions.some(motion=>motion.id==='motion-'+index))index++;return 'motion-'+index}
 function ensureMotion(id,group){const motions=draft.motions.get(id);let motion=motions.find(motion=>motion.startId===group.id);if(!motion){motion={id:nextMotionId(motions),name:'動き'+(motions.length+1),startId:group.id};motions.push(motion)}return motion}
 function clipUnit(group){return group.clipGroupId?draft.starts.filter(item=>item.clipGroupId===group.clipGroupId):[group]}
 function normalizeClipGroups(value=draft){const counts=new Map();for(const group of value.starts)if(group.clipGroupId)counts.set(group.clipGroupId,(counts.get(group.clipGroupId)||0)+1);for(const group of value.starts)if(group.clipGroupId&&counts.get(group.clipGroupId)<2){delete group.clipGroupId;delete group.clipGroupColor}}
 function selectedClipRecords(){return draft.starts.filter(group=>selectedClips.has(group.id))}
 function groupClips(ungroup=false){
  if(!active||playback||pointerDrag||timeDrag)return;closeSequenceMenu();const membershipBefore=clipMembershipSnapshot(draft),clips=selectedClipRecords();
  if(ungroup){const ids=new Set(clips.map(group=>group.clipGroupId).filter(Boolean));if(!ids.size)return;for(const group of draft.starts)if(ids.has(group.clipGroupId)){delete group.clipGroupId;delete group.clipGroupColor}}
  else{if(clips.length<2||clips[0].clipGroupId&&clips.every(group=>group.clipGroupId===clips[0].clipGroupId))return;const id=createObjectId();for(const group of clips){group.clipGroupId=id;delete group.clipGroupColor}}
  markClipMembershipChanges(draft,membershipBefore);renderStarts();updateClipSelection();updateBandProperties(true);persistDraft();notify(ungroup?'クリップのグループを解除しました':'クリップをグループ化しました');
 }
 function renameClip(){const group=draft?.starts.find(group=>group.id===selectedBand);if(selectedClipRecords().length!==1||!group||playback||pointerDrag||timeDrag)return;closeSequenceMenu();view.bandName.focus({preventScroll:true});view.bandName.select()}
 function selectRecordingBand(group,{inspect=false,additive=false,preserveSelection=false}={}){
  if(!group)return;recordingBand=group.id;view.root.style.setProperty('--motion-cursor-color',bandColor(group));
  if(inspect){selectObject(null,{preserveClips:true});if(!additive&&!preserveSelection)selectedClips.clear();const unit=clipUnit(group),remove=additive&&unit.every(item=>selectedClips.has(item.id));for(const item of unit)if(remove)selectedClips.delete(item.id);else selectedClips.add(item.id);selectedBand=selectedClips.has(group.id)?group.id:[...selectedClips].at(-1)||null;view.empty.hidden=!!selectedBand;updateBandProperties()}
  updateClipSelection();reportStartError();markActiveKey();
 }
 function updateClipSelection(){for(const [id,node]of view?.startButtons||[]){node.classList.toggle('motion-clip-selected',selectedClips.has(id));node.setAttribute('aria-pressed',String(selectedClips.has(id)))}if(view?.bandAddAction)view.bandAddAction.disabled=!rows.size||!!playback||!!pointerDrag||!!timeDrag&&!timeDrag.placement;if(view?.bandDeleteAction)view.bandDeleteAction.disabled=!selectedClips.size||!!playback||!!pointerDrag||!!timeDrag&&!timeDrag.group}
 function selectAddedClip(group){selectRecordingBand(group,{inspect:castClip(group)||!selectedObjects.size})}
 function createObjectClip(id,time=0,end=time+1000,name=id===castRowId?'キャストバー':'動き'){let index=1;while(draft.starts.some(group=>group.id==='start-'+index))index++;const group={id:'start-'+index,objectId:id,name,time,end};if(id===castRowId)group.kind='cast';if(time<0||end>durationMs||end-time<stepMs)return null;if(!clipRangesValid([group])){notify(reportClipOverlap());return null}draft.starts.push(group);if(castClip(group))return group;const motions=draft.motions.get(id)||[];if(!draft.motions.has(id))draft.motions.set(id,motions);const motion={id:nextMotionId(motions),name,startId:group.id};motions.push(motion);draft.activeMotions.set(id,motion.id);return group}
 function pointInside(event,bounds){return !!event&&event.clientX>=bounds.left&&event.clientX<=bounds.right&&event.clientY>=bounds.top&&event.clientY<=bounds.bottom}
 function clipPlacementProposal(event){
  const scrollBounds=view.timelineScroll.getBoundingClientRect(),x=Math.max(scrollBounds.left+163,Math.min(scrollBounds.left+view.timelineScroll.clientWidth-1,event.clientX));
  const viewport=document.elementsFromPoint(x,event.clientY).map(node=>node.closest?.('.motion-track-viewport')).find(node=>node&&view.rows.contains(node));if(!viewport)return {valid:false,reason:'オブジェクトの時間軸へドラッグしてください。'};
  const id=viewport.parentElement.dataset.id,row=rows.get(id),bounds=row.track.getBoundingClientRect(),time=Math.round((x-bounds.left)/pixelsPerSecond*1000/stepMs)*stepMs,group={id:'clip-placement-preview',objectId:id,time,end:time+1000};
  const reason=time<0||group.end>durationMs?'1秒の区間が5分以内に収まる場所へ配置してください。':!clipRangesValid([group])?'同じ行の区間には重ねられません。':'';return {id,row,group,time,valid:!reason,reason};
 }
 function clearClipDragFeedback(gesture){gesture.transportGhost?.remove();gesture.placementGhost?.remove();view.bandDeleteAction?.classList.remove('motion-clip-trash-target')}
 function previewClipPlacement(gesture,event){
  const proposal=clipPlacementProposal(event),inTools=pointInside(event,view.clipToolsRow.getBoundingClientRect());gesture.proposal=proposal;view.root.classList.toggle('motion-clip-drop-forbidden',inTools||!!proposal.row&&!proposal.valid);
  if(proposal.valid)growTimeline(proposal.group.end);
  if(proposal.row){if(!gesture.placementGhost){const node=document.createElement('div');node.className='motion-row-clip motion-clip-placement';node.style.setProperty('--motion-band-color',bandColor());node.setAttribute('aria-hidden','true');node.innerHTML='<span class="motion-clip-name">クリップ</span>';gesture.placementGhost=node}const node=gesture.placementGhost;if(node.parentElement!==proposal.row.track)proposal.row.track.append(node);placeMarker(node,proposal.time);node.style.width='calc(var(--motion-second-width,100px) * 1)';node.style.top='calc(50% - 12px)';node.classList.toggle('motion-clip-placement-invalid',!proposal.valid)}else gesture.placementGhost?.remove();
  if(gesture.placementGhost&&proposal.row)gesture.placementGhost.querySelector('.motion-clip-name').textContent=proposal.valid?seconds(proposal.time)+'〜'+seconds(proposal.time+1000)+'秒':'配置不可';reportStartError(inTools||proposal.valid?'':proposal.reason);
 }
 function showClipTransportGhost(gesture,event,visible){
  if(!visible){gesture.transportGhost?.remove();return}
  if(!gesture.transportGhost){
   const ghost=document.createElement('div'),paint=gesture.ghostPaint;ghost.className='motion-clip-transport-ghost';ghost.setAttribute('aria-hidden','true');
   Object.assign(ghost.style,paint);const name=document.createElement('span');name.textContent=gesture.group.name;ghost.append(name);
   if(gesture.groups.length>1){const count=document.createElement('span');count.className='motion-clip-transport-count';count.textContent=gesture.groups.length+'個';ghost.append(count)}
   gesture.transportGhost=ghost;
  }
  const ghost=gesture.transportGhost;if(!ghost.isConnected)document.body.append(ghost);
  ghost.style.transform='translate('+(event.clientX-gesture.ghostOffsetX)+'px,'+(event.clientY-gesture.ghostOffsetY)+'px)';
 }
 function startClipPlacement(event){if(!active||!rows.size||playback||pointerDrag||timeDrag||event.button!==0||event.isPrimary===false)return;event.preventDefault();event.stopPropagation();event.currentTarget._clipDragConsumed=false;timeDrag={placement:true,errorBefore:view.startError.textContent,pointerId:event.pointerId,surface:event.currentTarget,startX:event.clientX,startY:event.clientY,startTime:draft.time,owner:data,page:current(),moved:false};event.currentTarget.setPointerCapture(event.pointerId);markActiveKey()}
 function clipDragInsideRow(gesture,event){const row=gesture.surface.parentElement.getBoundingClientRect(),list=view.timelineScroll.getBoundingClientRect();return !!event&&event.clientX>=row.left&&event.clientY>=Math.max(row.top,list.top)&&event.clientY<=Math.min(row.bottom,list.bottom)}
 function restoreClipGesture(gesture){if(gesture.edge==='move')moveClipSet(gesture.groups,-gesture.applied,{restore:true});else resizeClipSet(gesture.groups,gesture.edge,-gesture.applied,{restore:true});gesture.applied=0}
 function resizeClipSet(groups,edge,delta,{restore=false,end=null}={}){
  const changes=groups.map(group=>({...group,time:edge==='left'?group.time+delta:group.time,end:edge==='right'?(end??group.end+delta):group.end}));
  if(changes.some((next,i)=>next.time<0||next.end>durationMs||next.end-next.time<stepMs||lastBandKey(groups[i])+(edge==='left'?delta:0)>next.end))return false;
  if(!restore&&!clipRangesValid(changes)){reportClipOverlap();return false}
  const ids=new Set(groups.map(group=>group.id));if(edge==='left'&&!shiftRecords((id,frame)=>ids.has(groupFor(frameMotion(id,frame))?.id),delta))return false;
  for(let i=0;i<groups.length;i++){groups[i].time=changes[i].time;groups[i].end=changes[i].end}return true;
 }
 function moveClipSet(groups,delta,{restore=false}={}){if(!delta)return true;const ids=new Set(groups.map(group=>group.id)),next=groups.map(group=>({...group,time:group.time+delta,end:group.end+delta}));if(!restore&&!clipRangesValid(next)){reportClipOverlap();return false}if(groups.some(group=>group.time+delta<0||group.end+delta>durationMs)||!shiftRecords((id,frame)=>ids.has(groupFor(frameMotion(id,frame))?.id),delta))return false;for(const group of groups){group.time+=delta;group.end+=delta}return true}
 function setClipGroupColor(value,picker=null){
  if(!active||playback||pointerDrag||timeDrag)return;
  const selection=clipPropertySelection(),group=selection?.primary;
  if(!selection?.sameGroup||!group?.clipGroupId||picker&&(!view.groupColor.contains(picker)||picker.dataset.objectId!==group.id)||value!==null&&!validGroupColor(value))return;
  for(const clip of clipUnit(group))if(value===null)delete clip.clipGroupColor;else clip.clipGroupColor=value.toLowerCase();
  rebuildRegions();updateBandProperties(true);persistDraft();
 }
 function paintClipGroupColor(button,group){
  const value=group.clipGroupId&&validGroupColor(group.clipGroupColor)?group.clipGroupColor:null;
  if(value)button.style.setProperty('--motion-clip-tint',value);else button.style.removeProperty('--motion-clip-tint');
  button.classList.toggle('motion-clip-tinted',!!value);
 }
 function clipPropertySelection(){
  const primary=draft?.starts.find(group=>group.id===selectedBand);if(!primary)return null;
  const selected=selectedClipRecords(),clips=selected.length?selected:[primary],multiple=clips.length>1,sameGroup=multiple&&!!primary.clipGroupId&&clips.every(clip=>clip.clipGroupId===primary.clipGroupId)&&clipUnit(primary).every(clip=>selectedClips.has(clip.id));
  return {primary,clips,multiple,sameGroup,start:Math.min(...clips.map(clip=>clip.time)),end:Math.max(...clips.map(clip=>clip.end)),mixed:multiple&&!sameGroup&&clips.some(clip=>clip.clipGroupId)};
 }
 function updateBandProperties(force=false){
  const selection=clipPropertySelection();view.bandFields.hidden=!selection;
  view.castPositionRow.hidden=!selection||!selection.clips.every(castClip);
  const title=!selection?(selectedKeys.size>1?'キーフレームプロパティ（'+selectedKeys.size+'個）':selectedObjects.size>1?'オブジェクトプロパティ（'+selectedObjects.size+'個）':'キーフレームプロパティ'):selection.sameGroup?'グループプロパティ（'+selection.clips.length+'個）':selection.mixed?'選択プロパティ（'+selection.clips.length+'個）':selection.multiple?'クリッププロパティ（'+selection.clips.length+'個）':'クリッププロパティ';if(view.propertiesTitle.textContent!==title)view.propertiesTitle.textContent=title;
  if(!selection)return;
  const {primary:group,multiple,sameGroup,start,end,clips}=selection,mixedEnd=multiple&&clips.some(clip=>clip.end!==end),blocked=!!playback||!!pointerDrag||!!timeDrag;
  if(!view.castPositionRow.hidden){const position=group.castPosition||'top',mixed=clips.some(clip=>(clip.castPosition||'top')!==position),value=mixed?'mixed':position;if(view.castPosition.value!==value)view.castPosition.value=value;view.castPosition.querySelector('[value="mixed"]').hidden=!mixed;view.castPosition.disabled=blocked}
  view.bandName.parentElement.firstChild.nodeValue=!multiple&&castClip(group)?'技名':'名前';
  for(const [input,value]of [[view.bandName,multiple?'複数のクリップ':group.name],[view.bandStart,seconds(start)],[view.bandEnd,mixedEnd?'':seconds(end)]]){if((force||document.activeElement!==input||input===view.bandName&&multiple)&&input.value!==value)input.value=value;const disabled=blocked||input===view.bandName&&multiple;if(input.disabled!==disabled)input.disabled=disabled}
  view.bandEnd.placeholder=mixedEnd?'混在':'';if(view.bandStart.readOnly)view.bandStart.readOnly=false;if(view.bandEnd.readOnly)view.bandEnd.readOnly=false;
  for(const [input,label]of [[view.bandStart,multiple?'開始（全体・秒）':'開始（秒）'],[view.bandEnd,multiple?'終了（共通・秒）':'終了（秒）']])if(input.parentElement.firstChild.nodeValue!==label)input.parentElement.firstChild.nodeValue=label;
  view.bandStart.title=multiple?'選択全体を同じ時間だけ移動します。長さと間隔は維持します。':'';view.bandEnd.title=multiple?'選択したすべてのクリップの終了を指定時刻に揃えます。':'';view.bandName.title=multiple?'複数選択時は名称を一括変更しません。':'';
  view.groupColorRow.hidden=!sameGroup;
  if(sameGroup){const color=validGroupColor(group.clipGroupColor)?group.clipGroupColor:null,key=group.id+':'+(color||'default');if(view.groupColor.dataset.key!==key){view.groupColor.innerHTML=colorPickerMarkup('sequenceClipGroup',color||'#4769b3',group.id);view.groupColor.dataset.key=key;const trigger=view.groupColor.querySelector('[data-color-trigger]');trigger.setAttribute('aria-label','グループ色を選択');if(!color){trigger.querySelector('span:last-child').textContent='標準';trigger.querySelector('.color-preview').style.backgroundColor=bandColor()}}view.groupColor.querySelector('[data-color-trigger]').disabled=blocked;view.groupColorReset.disabled=blocked||!color}
 }
 function changeBandProperty(kind){
  const selection=clipPropertySelection();if(!selection||playback||pointerDrag||timeDrag)return;const {primary:group,multiple,clips,start}=selection;
  if(multiple){if(!['start','end'].includes(kind)){updateBandProperties(true);return}const input=kind==='start'?view.bandStart:view.bandEnd,time=Math.round(Number(input.value)*1000/stepMs)*stepMs;if(input.value===''||!Number.isFinite(time)||time<0||time>durationMs||!(kind==='start'?moveClipSet(clips,time-start):resizeClipSet(clips,'right',0,{end:time}))){const message='選択したクリップやキー・エフェクトが範囲外になるか、ほかのクリップと重なるため変更できません。';reportStartError(message);notify(message);updateBandProperties(true);return}reportStartError();updateStartViews(true);updateBandProperties(true);return}
  if(kind==='name'){const name=view.bandName.value.trim();if(!name){updateBandProperties(true);return}group.name=name}
  else{
   const input=kind==='start'?view.bandStart:view.bandEnd,time=Math.round(Number(input.value)*1000/stepMs)*stepMs;
   if(kind==='end'&&!clipRangesValid([{...group,end:time}])){notify(reportClipOverlap());updateBandProperties(true);return}
   const valid=input.value!==''&&Number.isFinite(time)&&time>=0&&time<=durationMs;
   if(!valid||(kind==='start'?!moveStart(group,time):time<group.time+stepMs||time<lastBandKey(group))){const message='区間の範囲や設定済みの◆が不正になるため変更できません。';reportStartError(message);notify(message);updateBandProperties(true);return}
   if(kind==='end')group.end=time;
  }
  reportStartError();updateStartViews(true);updateBandProperties(true);
 }
 function changeCastPosition(){
  const selection=clipPropertySelection(),position=view.castPosition.value;if(!active||!selection||!selection.clips.every(castClip)||!castPositions.includes(position)||playback||pointerDrag||timeDrag)return;
  for(const clip of selection.clips)clip.castPosition=position;paintCast();updateBandProperties(true);persistDraft();
 }
 function clearTimeline(context){
  if(!active||context.board!==data||context.page!==current()||context.draft!==draft||pointerDrag||timeDrag)return;
  pausePlayback();cancelCoordinatePreview();closeSequenceMenu();sequenceHistory();
  discardClipRepairs(new Set(draft.starts.map(clip=>clip.id)));draft.starts=[];draft.bases.clear();draft.tracks.clear();draft.activeMotions.clear();draft.motions=new Map(current().map(item=>[item.id,[]]));draft.order=null;draft.time=0;timelineDurationMs=10000;
  owner=page=null;refresh();syncTimelineScroll(0);persistDraft();notify('表示中フェーズのタイムラインを削除しました');
 }
 function requestClearTimeline(){
  if(!active||!draft||!available()||pointerDrag||timeDrag)return;
  pausePlayback();cancelCoordinatePreview();closeSequenceMenu();
  const name=data.pageNames[data.page]||'フェーズ'+(data.page+1);
  view.clearConfirmation.show('コンテンツ「'+(data.title||'新規コンテンツ')+'」のフェーズ「'+name+'」のタイムライン（クリップ・キー・グループ設定・並び順）をすべて削除しますか？ レイアウトのオブジェクトは削除しません。',{board:data,page:current(),draft});
 }
 function deleteBand(){
  if(playback||pointerDrag||timeDrag||!selectedClips.size)return;closeSequenceMenu();
  const removedGroups=new Set(selectedClips),ids=new Set(draft.starts.filter(group=>removedGroups.has(group.id)).map(group=>group.objectId));
  for(const id of ids){const motions=draft.motions.get(id)||[],removed=new Set(motions.filter(motion=>removedGroups.has(motion.startId)).map(motion=>motion.id)),frames=draft.tracks.get(id)||[],remaining=frames.filter(frame=>!removed.has(frame.motionId));
   if(id===castRowId)continue;
   for(const frame of frames)if(removed.has(frame.motionId)){rows.get(id)?.markers.get(frame.time)?.remove();rows.get(id)?.markers.delete(frame.time)}
   if(remaining.length)draft.tracks.set(id,remaining);else{draft.tracks.delete(id);draft.bases.delete(id)}draft.motions.set(id,motions.filter(motion=>!removed.has(motion.id)));draft.activeMotions.delete(id);releaseUnusedBase(draft,id);
  }
  discardClipRepairs(removedGroups);draft.starts=draft.starts.filter(group=>!removedGroups.has(group.id));normalizeClipGroups();selectedClips.clear();selectedBand=null;recordingBand=null;renderStarts();selectObject(ids.values().next().value);updateStartViews(true);notify('クリップと中のキーを削除しました');
 }
 function rebuildRegions(objectIds=null){
  for(const [id,row]of rows){if(objectIds&&!objectIds.has(id))continue;for(const group of draft.starts.filter(group=>group.objectId===id).sort((a,b)=>a.time-b.time||a.id.localeCompare(b.id))){const button=view.startButtons.get(group.id);if(button){paintClipGroupColor(button,group);placeMarker(button,group.time);button.style.setProperty('--motion-band-color',bandColor(group));button.style.width='calc(var(--motion-second-width,100px) * '+((group.end-group.time)/1000)+')';button.style.top='calc(50% - 12px)';button.title=group.name+'：'+seconds(group.time)+'〜'+seconds(group.end)+'秒'+(group.clipGroupId?'／グループ':'')+'（中央：キーごと移動／左端：開始変更／右端：終了変更）';button.setAttribute('aria-label',button.title);button.querySelector('.motion-clip-name').textContent=group.name}}
   for(const key of row.markers.values())if(key.style.top!=='50%')key.style.top='50%';
  }
  updateClipSelection();
 }
 function reportStartError(message=''){view.startError.textContent=message}
 function updateStartViews(save=false){
  growTimelineToClips();
  for(const row of rows.values())for(const [time,button]of row.markers)describeMarker(button,row,time);

  rebuildRegions();
  setTime(draft.time,{snap:false});
  updateBandProperties();
  if(save)persistDraft();
 }

 function shiftRecords(matches,delta){
  const changed=[];
  for(const [id,frames]of draft.tracks){if(!frames.some(frame=>matches(id,frame)))continue;const times=new Set();for(const frame of frames){const time=frame.time+(matches(id,frame)?delta:0);if(time<0||time+effectDuration(frame)>durationMs||times.has(time)){reportStartError('◆が重なるか5分を超えるため変更できません。');return false}times.add(time);if(matches(id,frame))changed.push({id,frame,old:frame.time,time,button:rows.get(id)?.markers.get(frame.time)})}}
  for(const record of changed)rows.get(record.id)?.markers.delete(record.old);
  for(const {id,frame,time,button}of changed){frame.time=time;if(button)rows.get(id).markers.set(time,button)}
  for(const id of new Set(changed.map(record=>record.id)))draft.tracks.get(id).sort((a,b)=>a.time-b.time);reportStartError();return true;
 }
 function lastBandKey(group){let last=group.time;for(const [id,frames]of draft.tracks)for(const frame of frames)if(groupFor(frameMotion(id,frame))===group)last=Math.max(last,frame.time+effectDuration(frame));return last}
 function moveStart(group,time,end=group.end,{restore=false}={}){if(!restore&&!clipRangesValid([{...group,time,end}])){reportClipOverlap();return false}if(time<0||end>durationMs||end-time<stepMs||lastBandKey(group)+time-group.time>end)return false;if(!shiftRecords((id,frame)=>groupFor(frameMotion(id,frame))===group,time-group.time))return false;group.time=time;group.end=end;return true}
 function chooseFrameMotion(id,time){const frame=draft.tracks.get(id)?.find(frame=>frame.time===time);if(frame){draft.activeMotions.set(id,frame.motionId);selectRecordingBand(groupFor(frameMotion(id,frame)))}}
 function inBand(group,time){return time>=group.time&&time<=group.end}
 function reportOutsideBand(){const message='区間の範囲外には設定できません。区間の範囲内の時刻を選んでください。';reportStartError(message);notify(message)}
 function recordAt(id,time,requiredDuration=null,renderNewClip=true){
  let target=draft.starts.find(group=>group.id===recordingBand&&group.objectId===id);const existing=draft.tracks.get(id)?.find(frame=>frame.time===time);if(existing)target=groupFor(frameMotion(id,existing));
  if(!target)target=draft.starts.find(group=>group.objectId===id&&inBand(group,time))||null;
  if(!target){target=createObjectClip(id,Math.min(time,durationMs-stepMs),Math.min(durationMs,Math.max(time+1000,time+(requiredDuration||0))));if(!target)return null;if(renderNewClip)renderStarts()}
  if(!inBand(target,time)||!inBand(target,time+(requiredDuration??(existing?effectDuration(existing):0)))){reportOutsideBand();return null}
  let frames=draft.tracks.get(id);if(!frames){frames=[];draft.tracks.set(id,frames)}let frame=frames.find(frame=>frame.time===time);const motion=ensureMotion(id,target);draft.activeMotions.set(id,motion.id);recordingBand=target.id;
  if(!frame){frame={time,motionId:motion.id};frames.push(frame);frames.sort((a,b)=>a.time-b.time)}reportStartError();return frame;
 }
 function renderStarts(){
  view.castClips=draft.starts.filter(castClip);
  view.timelineHint.hidden=!unsupported&&!!rows.size&&!!draft.starts.length;view.timelineHint.textContent=unsupported?(!playlistSelected()?'プレイリストにフェーズ・グループを追加・選択してください。':'この対象はシーケンス編集に対応していません。'):rows.size?'クリップをボタンから各行へドラッグして追加してください。':'このフェーズには編集できるオブジェクトがありません。';
  growTimelineToClips();
  for(const node of view.startButtons?.values()||[])node.remove();view.startControls=[];view.startButtons=new Map();view.startActions.replaceChildren();
  for(const group of draft.starts){const row=rows.get(group.objectId);if(!row)continue;
   const button=document.createElement('button');button.type='button';button.className='motion-start-handle motion-row-clip';button.dataset.startId=group.id;button.classList.toggle('motion-clip-grouped',!!group.clipGroupId);button.innerHTML='<span class="motion-clip-name"></span><span data-band-edge="left" aria-hidden="true"></span><span data-band-edge="right" aria-hidden="true"></span>';
   if(group.clipGroupId){const mark=document.createElement('span');mark.className='motion-clip-group-mark';mark.setAttribute('aria-hidden','true');mark.innerHTML='<svg viewBox="0 0 20 20"><path d="M2 3h10v9H2zM8 8h10v9H8z"/></svg>';button.append(mark)}
   button.onpointerdown=event=>{if(!active||playback||pointerDrag||timeDrag||event.button!==0||event.isPrimary===false)return;event.preventDefault();event.stopPropagation();const additive=event.ctrlKey||event.metaKey||event.shiftKey,edge=event.target.dataset.bandEdge||'move';if(additive){selectRecordingBand(group,{inspect:true,additive:true});return}selectRecordingBand(group,{inspect:true,preserveSelection:selectedClips.has(group.id)});const bounds=row.track.getBoundingClientRect(),groups=draft.starts.filter(item=>selectedClips.has(item.id));timeDrag={pointerId:event.pointerId,surface:row.track,left:bounds.left,width:bounds.width,startX:event.clientX,startY:event.clientY,startTime:draft.time,owner:data,page:current(),moved:false,group,groups,edge,startScroll:view.horizontal.scrollLeft,applied:0,originalStart:group.time,originalEnd:group.end};const ghostBounds=button.getBoundingClientRect(),ghostStyle=getComputedStyle(button);Object.assign(timeDrag,{ghostOffsetX:event.clientX-ghostBounds.left,ghostOffsetY:event.clientY-ghostBounds.top,ghostPaint:{width:ghostBounds.width+'px',height:ghostBounds.height+'px',background:ghostStyle.backgroundColor,borderColor:ghostStyle.borderColor,color:ghostStyle.color,font:ghostStyle.font}});for(const item of groups)view.startButtons.get(item.id)?.classList.add('motion-band-dragging');row.track.setPointerCapture(event.pointerId)};
   button.onclick=event=>{if(event.detail===0&&!playback&&!pointerDrag&&!timeDrag)selectRecordingBand(group,{inspect:true,additive:event.ctrlKey||event.metaKey||event.shiftKey})};
   button.onkeydown=event=>{if(!['ArrowLeft','ArrowRight'].includes(event.key)||playback||pointerDrag||timeDrag)return;event.preventDefault();event.stopPropagation();if(!selectedClips.has(group.id))selectRecordingBand(group,{inspect:true});if(moveClipSet(draft.starts.filter(item=>selectedClips.has(item.id)),event.key==='ArrowLeft'?-stepMs:stepMs))updateStartViews(true)};
   row.track.append(button);view.startButtons.set(group.id,button);view.startControls.push(button);
  }
  const add=document.createElement('button');add.type='button';add.className='btn motion-clip-tool';add.dataset.motionBandAdd='';add.innerHTML='<span class="motion-clip-tool-label">クリップ</span><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4v12M4 10h12"/></svg>';add.title='時間軸へドラッグして1秒のクリップを配置（クリック：選択行の現在時刻へ追加）';add.setAttribute('aria-label','クリップを追加');add.disabled=!rows.size;add.onpointerdown=startClipPlacement;add.onclick=event=>{if(event.detail>0&&add._clipDragConsumed){add._clipDragConsumed=false;return}const id=picked||draft.starts.find(group=>group.id===selectedBand)?.objectId;if(!rows.has(id)||playback||pointerDrag||timeDrag)return;const time=Math.round(draft.time/stepMs)*stepMs,group=createObjectClip(id,time,time+1000);if(!group){if(time+1000>durationMs)notify('1秒の区間が5分以内に収まる場所を指定してください。');return}renderStarts();selectAddedClip(group);updateStartViews(true)};view.startActions.append(add);view.bandAddAction=add;
  const remove=document.createElement('button');remove.type='button';remove.className='btn motion-clip-tool';remove.dataset.motionBandDelete='';remove.title='クリップをここへドラッグして削除（選択してDeleteでも削除）';remove.setAttribute('aria-label','クリップを削除');const label=document.createElement('span');label.className='motion-clip-tool-label';label.textContent='クリップ';remove.append(label,document.querySelector('#clearBtn svg').cloneNode(true));remove.disabled=true;remove.onclick=deleteBand;view.bandDeleteAction=remove;view.startActions.append(remove);rebuildRegions();
 }
 function rawPositionAt(item,time=draft?.time||0){
  if(item.locked)return {x:item.x,y:item.y};
  const base=draft?.bases.get(item.id)||item;
  let before={time:0,x:base.x,y:base.y},after=null;
  for(const frame of draft?.tracks.get(item.id)||[]){if(!Number.isFinite(frame.x)||!Number.isFinite(frame.y))continue;if(frame.time<=time)before=frame;else{after=frame;break}}
  if(!after)return {x:before.x,y:before.y};
  const begin=Math.max(before.time,groupFor(frameMotion(item.id,after)).time);if(time<begin)return {x:before.x,y:before.y};
  const fraction=(time-begin)/(after.time-begin);
  return {x:rounded(before.x+(after.x-before.x)*fraction),y:rounded(before.y+(after.y-before.y)*fraction)};
 }
 function positionAt(item,time=draft?.time||0){if(!supportsCenterFollow(item)||!item.followTargetId)return rawPositionAt(item,time);if(view.connectionLookup?.get(item.id)!==item)view.connectionLookup=new Map(current().map(item=>[item.id,item]));return followObjectPosition(item,view.connectionLookup,target=>rawPositionAt(target,time))}
 function paintPosition(id,position){
  const node=objects.get(id);if(!node)return;
  const left=position.x+'%',top=position.y+'%';
  if(node.style.left!==left)node.style.left=left;if(node.style.top!==top)node.style.top=top;
 }
 function paintConnections(moving=null){
  const resolve=target=>followObjectPosition(target,view.connectionLookup,item=>moving?.id===item.id?moving.position:rawPositionAt(item));
  for(const item of view.connectedFollowers||[])paintPosition(item.id,resolve(item));
  for(const item of view.connectedLines||[]){const node=objects.get(item.id),pose=segmentConnectionPose(item,view.connectionLookup,resolve);if(!node||!pose)continue;
   paintPosition(item.id,pose);const width=pose.width+'px';if(node.style.width!==width){node.style.width=width;renderSegmentVisual(node,{...item,...pose})}
   node.style.transform='translate(-50%,-50%) rotate('+pose.rotation+'deg)'+(node.dataset.motionScale==='1'?'':' scale('+node.dataset.motionScale+')');
  }
 }
 function showPosition(position){for(const axis of ['x','y']){const px=String(Math.round(position[axis]*6.4));view[axis].value=px;view[axis+'Range'].value=px;view[axis+'Value'].textContent=px}}
 function appearanceAt(item,time=draft?.time||0){
  if(item.locked)return {visible:item.visible!==false,scale:1,opacity:1};
  let frame=null;for(const key of draft?.tracks.get(item.id)||[]){if(key.time>time)break;if(typeof key.visible==='boolean')frame=key}
  if(!frame)return {visible:item.visible!==false,scale:1,opacity:1};
  const effect=frame.appearance,type=effect?.type,duration=effectDuration(frame),progress=duration?Math.max(0,Math.min(1,(time-frame.time)/duration)):1;
  const action=appearanceAction(type);return action?.sample&&action.supports(item)?action.sample(progress,frame):{visible:frame.visible,scale:1,opacity:1};
 }
 function visibleAt(item,time=draft?.time||0){return appearanceAt(item,time).visible}
 function selectedKeyRecords(){return [...selectedKeys.values()].filter(item=>draft.tracks.get(item.id)?.includes(item.frame))}
 function keyAppearance(frame){return frame.appearance?.type||(typeof frame.visible==='boolean'?(frame.visible?'show':'hide'):'mixed')}
 function updateSelectedKeyControls(keys,force,objectSelection=false){
  view.name.textContent=keys.length+(objectSelection?'個のオブジェクト':'個のキーフレーム');view.root.querySelector('.motion-position-fields').hidden=true;
  const items=new Map(current().map(item=>[item.id,item])),types=keys.map(key=>keyAppearance(key.frame)),type=types.every(value=>value===types[0])?types[0]:'mixed';
  updateAppearanceOptions(keys.map(key=>items.get(key.id)),true);view.visible.value=type;
  const effects=keys.filter(key=>effectDuration(key.frame)>0),allTimed=effects.length===keys.length;
  view.appearanceFields.hidden=view.appearanceDurationRow.hidden=!effects.length;view.appearanceDuration.disabled=!allTimed||!!playback||!!pointerDrag||!!timeDrag;
  const durations=effects.map(key=>key.frame.appearance.duration),same=allTimed&&durations.every(value=>value===durations[0]),context=(objectSelection?'objects:':'keys:')+keys.map(key=>key.id+':'+key.frame.time).join('|');
  view.appearanceDuration.placeholder=same?'':'混在';
  if(force||view.appearanceContext!==context||document.activeElement!==view.appearanceDuration)view.appearanceDuration.value=same?String(durations[0]/1000):'';
  view.appearanceContext=context;
 }
 function updateAppearanceControls(force=false){
  const keys=selectedKeyRecords();if(keys.length>1){view.timeInput.parentElement.hidden=false;updateSelectedKeyControls(keys,force);return}
  view.appearanceDuration.placeholder='';
  const multiple=selectedObjects.size>1;
  view.timeInput.parentElement.hidden=multiple;view.root.querySelector('.motion-position-fields').hidden=multiple;
  if(multiple){updateSelectedKeyControls(objectAppearanceRecords(),force,true);return}
  updateAppearanceOptions(pickedItem?[pickedItem]:[]);
  if(pickedItem)view.name.textContent=objectTitle(pickedItem);
  if(!pickedItem){view.appearanceFields.hidden=true;view.appearanceContext=null;return}
  let frame=null,latest=null;for(const key of draft.tracks.get(picked)||[]){if(key.time>draft.time)break;if(key.time===draft.time)frame=key;if(typeof key.visible==='boolean')latest=key}
  const running=latest?.appearance&&draft.time<latest.time+effectDuration(latest)?latest:null,type=frame?.appearance?.type||running?.appearance?.type;
  view.visible.value=type||((typeof frame?.visible==='boolean'?frame.visible:visibleAt(pickedItem))?'show':'hide');
  const timed=!!appearanceAction(type)?.duration;view.appearanceFields.hidden=!timed;view.appearanceDurationRow.hidden=!timed;view.appearanceDuration.disabled=!frame?.appearance||!!playback||!!pointerDrag||!!timeDrag;
  view.appearanceDefault=!frame?.appearance&&!running?.appearance;
  const group=frame?groupFor(frameMotion(picked,frame)):draft.starts.find(group=>group.id===recordingBand),initial=Math.max(appearanceDurationParameter.min,Math.min(appearanceDurationParameter.defaultValue,(group?.end||durationMs)-draft.time));
  const context=picked+':'+draft.time;
  if(force||view.appearanceContext!==context||document.activeElement!==view.appearanceDuration)view.appearanceDuration.value=String((frame?.appearance?.duration||running?.appearance?.duration||initial)/1000);
  view.appearanceContext=context;
 }
 function paintState(item){paintPosition(item.id,positionAt(item));const node=objects.get(item.id);if(node){const state=appearanceAt(item),display=state.visible?node.dataset.motionDisplay:'none';if(node.style.display!==display)node.style.setProperty('display',display,'important');const scale=String(state.scale);if(node.dataset.motionScale!==scale){node.style.transform=node.dataset.motionTransform+(state.scale===1?'':' scale('+scale+')');node.dataset.motionScale=scale}const opacity=String(Math.round(state.opacity*10000)/10000);if(node.dataset.motionFade!==opacity){if(state.opacity===1){if(node.dataset.motionOpacityStyle)node.style.opacity=node.dataset.motionOpacityStyle;else node.style.removeProperty('opacity')}else node.style.opacity=String(Number(node.dataset.motionOpacity)*state.opacity);node.dataset.motionFade=opacity}}}
 function installCastPreview(){
  const bar=document.createElement('div');bar.className='motion-cast-preview';bar.hidden=true;bar.setAttribute('role','progressbar');bar.setAttribute('aria-label','キャストバー');bar.setAttribute('aria-valuemin','0');bar.setAttribute('aria-valuemax','100');
  const name=document.createElement('span');name.className='motion-cast-name';const track=document.createElement('div');track.className='motion-cast-progress';const fill=document.createElement('span');track.append(fill);bar.append(name,track);preview.append(bar);view.castPreview={bar,name,fill};paintCast();
 }
 function paintCast(){
  const ui=view.castPreview;if(!ui||!ui.bar.isConnected)return;
  const clip=!unsupported&&view.castClips?.find(clip=>draft.time>=clip.time&&draft.time<clip.end);
  const hidden=!clip;if(ui.bar.hidden!==hidden)ui.bar.hidden=hidden;if(!clip)return;
  if(ui.name.textContent!==clip.name)ui.name.textContent=clip.name;
  const position=clip.castPosition||'top';if(ui.bar.dataset.position!==position)ui.bar.dataset.position=position;
  const progress=Math.max(0,Math.min(1,(draft.time-clip.time)/(clip.end-clip.time))),value=String(Math.round(progress*100));ui.fill.style.transform='scaleX('+progress+')';if(ui.bar.getAttribute('aria-valuenow')!==value)ui.bar.setAttribute('aria-valuenow',value);
 }
 function objectAppearanceRecords(){
  const time=Math.round(draft.time/stepMs)*stepMs,items=new Map(current().map(item=>[item.id,item]));
  return [...selectedObjects].map(id=>{let exact=null,latest=null;for(const frame of draft.tracks.get(id)||[]){if(frame.time>time)break;if(frame.time===time)exact=frame;if(typeof frame.visible==='boolean')latest=frame}const running=latest?.appearance&&time<latest.time+effectDuration(latest)?latest.appearance:null;return {id,frame:exact||{time,visible:visibleAt(items.get(id),time),...(running?{appearance:running}:{})}}});
 }
 function changeAppearanceRecords(records,durationOnly=false,createKeys=false){
  const action=view.visible.value,input=view.appearanceDuration.value,explicit=input!==''&&Number.isFinite(Number(input)),duration=readAppearanceDuration(view.appearanceDuration);
  const items=new Map(current().map(item=>[item.id,item])),changes=[];
  for(const {id,frame}of records){
   const type=durationOnly?frame.appearance?.type:action,definition=appearanceAction(type),timed=!!definition?.duration;
   if(!definition||!definition.supports(items.get(id)))return;
   const nextDuration=timed?(durationOnly?duration:explicit?duration:effectDuration(frame)||defaultEffectDuration(type)):0;
   const existing=draft.tracks.get(id)?.find(key=>key.time===frame.time);
   let group=existing?groupFor(frameMotion(id,existing)):createKeys?draft.starts.find(clip=>clip.objectId===id&&inBand(clip,frame.time)):groupFor(frameMotion(id,frame));
   if(!group&&createKeys){group={time:Math.min(frame.time,durationMs-stepMs),end:Math.min(durationMs,Math.max(frame.time+1000,frame.time+nextDuration))};if(draft.starts.some(clip=>clip.objectId===id&&group.time<clip.end&&clip.time<group.end)){notify(reportClipOverlap());updateAppearanceControls(true);return}}
   if(!group||timed&&(durationOnly&&!explicit||!validAppearanceDuration(definition,nextDuration,frame.time,group.end))||!inBand(group,frame.time+nextDuration)){const message='選択した対象のエフェクトがクリップ内に収まる所要時間を指定してください。';reportStartError(message);notify(message);updateAppearanceControls(true);return}
   changes.push({id,frame,type,duration:nextDuration});
  }
  for(const change of changes){const {id,type,duration}=change;let frame=change.frame;if(createKeys){recordingBand=null;frame=recordAt(id,frame.time,duration,false)}writeAppearance(frame,appearanceAction(type),duration);if(createKeys)renderMarker(id,frame.time);describeMarker(rows.get(id).markers.get(frame.time),rows.get(id),frame.time)}
  if(createKeys)renderStarts();reportStartError();setTime(draft.time,{snap:false});updateAppearanceControls(true);rebuildRegions();persistDraft();
 }
 function changeVisibility(event){
  if(!active||!pickedItem||playback||pointerDrag||timeDrag)return;
  const keys=selectedKeyRecords();if(keys.length>1){changeAppearanceRecords(keys,event?.target===view.appearanceDuration);return}
  if(selectedObjects.size>1){changeAppearanceRecords(objectAppearanceRecords(),event?.target===view.appearanceDuration,true);return}
  const action=view.visible.value,definition=appearanceAction(action),timed=!!definition?.duration,duration=timed?(event?.target!==view.appearanceDuration&&view.appearanceDefault&&definition.defaultOnSelect?defaultEffectDuration(action):readAppearanceDuration(view.appearanceDuration)):0;
  if(!definition||!definition.supports(pickedItem))return;
  setTime(draft.time);
  const group=draft.starts.find(group=>group.id===recordingBand)||startGroup(picked);
  if(timed&&(view.appearanceDuration.value===''||!validAppearanceDuration(definition,duration,draft.time,group?.end??durationMs))){const message='エフェクトが区間内に収まる時間を指定してください。';reportStartError(message);notify(message);updateAppearanceControls(true);return}
  const frame=recordAt(picked,draft.time,duration);if(!frame){setTime(draft.time);updateAppearanceControls(true);return}writeAppearance(frame,definition,duration);
  reportStartError();renderMarker(picked,draft.time);describeMarker(rows.get(picked).markers.get(draft.time),rows.get(picked),draft.time);setTime(draft.time,{snap:false});updateAppearanceControls(true);rebuildRegions();persistDraft();
 }
 function moveKeyRecords(gesture,proposal){
  for(const item of proposal.records)rows.get(item.id).markers.delete(item.originalTime);
  for(const item of proposal.records){item.frame.time=item.time;item.frame.motionId=ensureMotion(item.id,item.group).id;rows.get(item.id).markers.set(item.time,item.key)}
  for(const id of new Set(proposal.records.map(item=>item.id)))draft.tracks.get(id).sort((a,b)=>a.time-b.time);
  draft.activeMotions.set(gesture.id,gesture.frame.motionId);recordingBand=groupFor(frameMotion(gesture.id,gesture.frame))?.id||null;for(const item of proposal.records)describeMarker(item.key,rows.get(item.id),item.time);rebuildRegions();setTime(proposal.time,{snap:false});persistDraft();
 }
 function changeKeyTime(){
  if(!active||!pickedItem||!activeKey||playback||pointerDrag||timeDrag)return;
  const frame=draft.tracks.get(picked)?.find(item=>item.time===draft.time),value=view.timeInput.value,next=Math.round(Number(value)*1000/stepMs)*stepMs;
  if(!frame)return;if(value===''||!Number.isFinite(next)||next<0||next>durationMs){notify('0～300秒の時刻を指定してください。');setTime(draft.time,{snap:false});return}if(next===frame.time)return;
  const entries=selectedKeys.has(frame)?[...selectedKeys.values()]:[{id:picked,frame,key:activeKey}],keys=entries.map(item=>({...item,originalTime:item.frame.time})),gesture={id:picked,frame,keys,originalTime:frame.time,targetTime:next},proposal=keyMoveProposal(gesture);
  if(!proposal.valid){reportStartError(proposal.reason);notify(proposal.reason);setTime(draft.time,{snap:false});return}moveKeyRecords(gesture,proposal);
 }
 function canEditPosition(){return !!pickedItem&&!(supportsCenterFollow(pickedItem)&&pickedItem.followTargetId)&&!(pickedItem.type==='segment'&&(pickedItem.lineConnections?.start||pickedItem.lineConnections?.end))}
 function changePositionProperty(axis){
  if(!active||!canEditPosition()||playback||pointerDrag||timeDrag)return;
  const input=view[axis],value=input.value,next=Number(value),position=positionAt(pickedItem);
  if(value===''||!Number.isFinite(next)||next<0||next>640){notify('位置は0～640 pxで指定してください。');showPosition(position);return}
  if(Math.round(next)===Math.round(position[axis]*6.4))return;setTime(draft.time);const snappedPosition=positionAt(pickedItem),frame=recordAt(picked,draft.time);if(!frame){showPosition(snappedPosition);return}
  Object.assign(frame,snappedPosition,{[axis]:Math.round(next)/6.4});if(!draft.bases.has(picked))draft.bases.set(picked,{x:pickedItem.x,y:pickedItem.y});
  renderMarker(picked,draft.time);rebuildRegions();setTime(draft.time,{snap:false});persistDraft();
 }
 function previewCoordinate(axis,input){
  if(!active||input.disabled||!canEditPosition()||playback||pointerDrag||timeDrag)return;
  const value=Number(input.value);if(!Number.isFinite(value))return;
  if(!coordinateGesture)coordinateGesture={axis,item:pickedItem,board:data,page:current(),time:draft.time,before:positionAt(pickedItem)};
  const gesture=coordinateGesture;if(gesture.axis!==axis||gesture.item!==pickedItem||gesture.board!==data||gesture.page!==current()||gesture.time!==draft.time){cancelCoordinatePreview();return}
  const position={...gesture.before,[axis]:Math.max(0,Math.min(640,Math.round(value)))/6.4};previewMovingObject(gesture,position);
 }
 function finishCoordinatePreview(){
  const gesture=coordinateGesture;if(!gesture)return;coordinateGesture=null;
  if(active&&gesture.board===data&&gesture.page===current()&&gesture.item===pickedItem&&gesture.time===draft.time){if(Number(view[gesture.axis].value)===Math.round(gesture.before[gesture.axis]*6.4)){paintState(gesture.item);paintConnections();showPosition(positionAt(pickedItem))}else changePositionProperty(gesture.axis)}
 }
 function cancelCoordinatePreview(){
  const gesture=coordinateGesture;coordinateGesture=null;if(!gesture||!active||gesture.board!==data||gesture.page!==current())return;
  paintState(gesture.item);paintConnections();if(pickedItem)showPosition(positionAt(pickedItem));
 }
 function deleteKey(){
  if(!active||playback||pointerDrag||timeDrag)return;closeSequenceMenu();
  const targets=[...selectedKeys.values()].filter(item=>draft.tracks.get(item.id)?.includes(item.frame));
  if(!targets.length){const frame=draft.tracks.get(picked)?.find(frame=>frame.time===draft.time);if(frame)targets.push({id:picked,frame})}if(!targets.length)return;
  for(const {id,frame}of targets){const frames=draft.tracks.get(id),index=frames.indexOf(frame);if(index<0)continue;frames.splice(index,1);rows.get(id)?.markers.get(frame.time)?.remove();rows.get(id)?.markers.delete(frame.time);if(!frames.length){draft.tracks.delete(id);draft.bases.delete(id)}else releaseUnusedBase(draft,id)}
  clearKeySelection();activeKey=null;setTime(draft.time,{snap:false});persistDraft();
 }
 function markActiveKey(){
  const next=rows.get(picked)?.markers.get(draft.time)||null;
  if(activeKey!==next){activeKey?.setAttribute('aria-pressed','false');next?.setAttribute('aria-pressed','true');activeKey=next}
  updateTimelineZoomControls();updateBandProperties();updateAppearanceControls();const blocked=unsupported||!!playback||!!pointerDrag||!!timeDrag;view.visible.disabled=!pickedItem||blocked||(selectedObjects.size<2&&!recordingBand&&draft.time<(groupFor(motionFor(picked))?.time??0));view.timeInput.disabled=!next||blocked;view.x.disabled=view.y.disabled=view.xRange.disabled=view.yRange.disabled=blocked||!canEditPosition();for(const control of view.startControls){const disabled=blocked;if(control.disabled!==disabled)control.disabled=disabled;}updateClipSelection();
 }
 function playbackButtonMarkup(paused){return '<svg viewBox="0 0 20 20" aria-hidden="true">'+(paused?'<path d="M5 3h4v14H5zM12 3h4v14h-4z"/>':'<path d="M5 3l12 7-12 7z"/>')+'</svg>'}
 function closeSequenceMenu(){closeTimelineZoomMenu();if(sequenceMenu)setMenuOpen(sequenceMenu,false);menuOwner=menuPage=null}
 function openSequenceMenu(event,target,kind){
  event.preventDefault();event.stopImmediatePropagation();if(!active||playback||pointerDrag||timeDrag)return;
  closeSequenceMenu();document.dispatchEvent(new CustomEvent('menu-context-changing',{detail:{source:'sequence'}}));closeObjectContextMenu();closeColorPopovers();
  let clip=null;
  if(kind==='key'){
   const id=target.closest('.motion-track-row').dataset.id,frame=draft.tracks.get(id)?.find(item=>item.time===Number(target.dataset.time));if(!frame)return;
   pickKey(id,frame,target);selectObject(id,{preserveKeys:true});chooseFrameMotion(id,frame.time);setTime(frame.time);
  }else{clip=draft.starts.find(item=>item.id===target.dataset.startId);if(!clip)return;selectRecordingBand(clip,{inspect:true,preserveSelection:selectedClips.has(clip.id)})}
  menuOwner=data;menuPage=current();sequenceMenu.replaceChildren();sequenceMenu._opener=target;sequenceMenu.setAttribute('aria-label',kind==='key'?'キーフレームの操作':'クリップの操作');
  const add=(action,label,shortcut,disabled,invoke,destructive=false)=>{const button=createMenuAction({label,shortcut,disabled,destructive,onInvoke:()=>{const valid=active&&menuOwner===data&&menuPage===current()&&!playback&&!pointerDrag&&!timeDrag;closeSequenceMenu();if(valid)invoke()}});button.dataset.action=action;sequenceMenu.append(button)};
  if(kind==='clip'){
   add('rename','名前の変更','F2',selectedClipRecords().length!==1,renameClip);sequenceMenu.append(createMenuSeparator());
   const clips=selectedClipRecords(),same=clips.length>1&&!!clips[0].clipGroupId&&clips.every(item=>item.clipGroupId===clips[0].clipGroupId);
   add('group','グループ化','Ctrl+G',clips.length<2||same,()=>groupClips());
   add('ungroup','グループ解除','Ctrl+Shift+G',!clips.some(item=>item.clipGroupId),()=>groupClips(true));
   sequenceMenu.append(createMenuSeparator());
  }
  add('delete','削除','Delete',false,kind==='key'?deleteKey:deleteBand,true);
  addPhoneMenuClose(sequenceMenu,closeSequenceMenu);
  setMenuOpen(sequenceMenu,true);sequenceMenu.style.left=Math.max(8,Math.min(event.clientX,innerWidth-sequenceMenu.offsetWidth-8))+'px';sequenceMenu.style.top=Math.max(8,Math.min(event.clientY,innerHeight-sequenceMenu.offsetHeight-8))+'px';

 }
 function installSequenceMenu(){
  sequenceMenu=document.createElement('div');sequenceMenu.id='motionContextMenu';sequenceMenu.className='object-context-menu';sequenceMenu.setAttribute('role','menu');setMenuOpen(sequenceMenu,false);document.body.append(sequenceMenu);
  bindMenuOutsideDismiss({menu:sequenceMenu,onDismiss:closeSequenceMenu,eventRoot:window,closeOnScroll:'user'});
  view.root.addEventListener('contextmenu',event=>{let target=event.target.closest('.motion-keyframe,.motion-row-clip');if(!target&&event.target.closest('.motion-playhead-line'))target=keyAtPointer(event)||document.elementsFromPoint(event.clientX,event.clientY).map(node=>node.closest?.('.motion-row-clip')).find(Boolean);if(target)openSequenceMenu(event,target,target.matches('.motion-keyframe')?'key':'clip')},true);
  view.root.addEventListener('keydown',event=>{if(event.key!=='ContextMenu'&&!(event.shiftKey&&event.key==='F10'))return;const target=event.target.closest('.motion-keyframe,.motion-row-clip');if(!target)return;const r=target.getBoundingClientRect();openSequenceMenu({clientX:r.left+r.width/2,clientY:r.bottom,preventDefault:()=>event.preventDefault(),stopImmediatePropagation:()=>event.stopImmediatePropagation()},target,target.matches('.motion-keyframe')?'key':'clip')});
 }
 function pausePlayback(){
  if(!playback)return;
  playback=null;syncPlaylistPlayback();if(animationFrame)cancelAnimationFrame(animationFrame);animationFrame=0;
  view.play.innerHTML=playbackButtonMarkup(false);view.play.title='再生';view.play.setAttribute('aria-label','再生');view.play.setAttribute('aria-pressed','false');view.preview.inert=false;view.root.classList.remove('motion-playing');
  markActiveKey();
 }
 function sequenceEnd(){return Math.max(0,...draft.starts.filter(group=>rows.has(group.objectId)).map(group=>group.end))}
 function playbackRange(){
  if(view.scope.value==='phase')return [{id:data.pageSequenceIds[data.page],index:data.page,end:unsupported?0:sequenceEnd()}];
  const ids=view.scope.value==='group'?groupMembers(playlistCurrentGroup()?.slice(6)):playlistIds();
  return ids.map(id=>{const index=data.pageSequenceIds.indexOf(id),items=data.pages[index]||[],ids=new Set(items.filter(item=>sequenceObject(item)&&!item.locked).map(item=>item.id));const value=drafts.get(id)||storedSequences.get(id);return {id,index,end:data.pageBoardShapes[index]==='image4'?0:Math.max(0,...(value?.starts||[]).filter(clip=>castClip(clip)||ids.has(clip.objectId)).map(clip=>clip.end))}}).filter(entry=>entry.end>0);
 }
 function syncPlaybackPosition(range=playback?.range||playbackRange()){
  if(!playback){const group=playlistCurrentGroup();view.scope.querySelector('[value=group]').disabled=!group;if(!group&&view.scope.value==='group'){view.scope.value='phase';range=playbackRange()}}
  const at=range.findIndex(entry=>entry.index===data.page),offset=range.slice(0,Math.max(0,at)).reduce((sum,entry)=>sum+entry.end,0),total=range.reduce((sum,entry)=>sum+entry.end,0),value=at<0?0:offset+Math.min(draft.time,range[at].end);
  if(view.seekBoundaryRange!==range){view.seekBoundaryRange=range;let end=0;const boundaries=view.scope.value!=='phase'&&total?range.slice(0,-1).map(entry=>(end+=entry.end)/total):[],signature=boundaries.join(',');
  if(view.seekBoundarySignature!==signature){view.seekBoundarySignature=signature;view.seekBoundaries.replaceChildren(...boundaries.map(position=>{const mark=document.createElement('span');mark.className='motion-seek-boundary';mark.style.left=position*100+'%';return mark}))}}
  view.seek.max=String(total);view.seek.value=String(value);view.seek.disabled=!total||unsupported;const elapsedText=seconds(draft.time)+' / '+((view.playbackEnd||0)/1000).toFixed(1)+' 秒';if(view.elapsed.textContent!==elapsedText)view.elapsed.textContent=elapsedText;
 }
 function visitPlaybackPhase(entry,time){
  pausePlayback();if(data.page!==entry.index||data.activePhaseGroup){skipPhaseRestore=true;try{selectPhase(entry.index);refresh()}finally{skipPhaseRestore=false}}
  setTime(time,{snap:false});syncTimelineScroll(0);
 }
 function seekPlayback(value){
  const range=playbackRange();let remaining=Number(value);for(let i=0;i<range.length;i++){const entry=range[i];if(remaining<=entry.end||i===range.length-1){visitPlaybackPhase(entry,Math.min(entry.end,remaining));followPlaybackTime();return}remaining-=entry.end}
 }
 function play(rangeOverride){
  closeSequenceMenu();
  if(!active||!available())return;
  if(playback){pausePlayback();return}
  finishScrub(null);finishMove(null,true);
  const range=Array.isArray(rangeOverride)?rangeOverride:playbackRange(),at=range.findIndex(entry=>entry.index===data.page),endTime=range[at]?.end||0;if(!endTime){if(!range.length)return;const ids=view.scope.value==='group'?groupMembers(playlistCurrentGroup()?.slice(6)):playlistIds(),current=ids.indexOf(data.pageSequenceIds[data.page]),next=range.find(entry=>ids.indexOf(entry.id)>current)||range[0];visitPlaybackPhase(next,0);play(range);return}
  if(draft.time>=endTime)setTime(0);
  const session={owner:data,page:current(),range,at,endTime,startTime:draft.time,startedAt:performance.now(),rate:playbackRate,items:current().filter(item=>!item.locked&&draft.tracks.has(item.id)&&objects.has(item.id))};
  playback=session;closePlaylistMenu();syncPlaylistPlayback();view.play.innerHTML=playbackButtonMarkup(true);view.play.title='一時停止';view.play.setAttribute('aria-label','一時停止');view.play.setAttribute('aria-pressed','true');view.preview.inert=true;view.root.classList.add('motion-playing');
  markActiveKey();
  const tick=now=>{
   animationFrame=0;if(playback!==session)return;
   if(!active||!desktop.matches||data!==session.owner||current()!==session.page||document.hidden){pausePlayback();return}
   setTime(Math.min(session.endTime,session.startTime+Math.max(0,now-session.startedAt)*session.rate),{snap:false,fromPlayback:true});
   if(draft.time>=session.endTime){const next=session.range[session.at+1];pausePlayback();if(next){visitPlaybackPhase(next,0);play(session.range)}return}
   animationFrame=requestAnimationFrame(tick);
  };
  animationFrame=requestAnimationFrame(tick);
 }
 function closeSpeedMenu(){if(view?.speedMenu)setMenuOpen(view.speedMenu,false,{trigger:view.speed})}
 function changePlaybackRate(rate){
  if(!playbackRates.includes(rate))return;
  if(playback){const now=performance.now(),session=playback;setTime(Math.min(session.endTime,session.startTime+Math.max(0,now-session.startedAt)*session.rate),{snap:false,fromPlayback:true});session.startTime=draft.time;session.startedAt=now;session.rate=rate}
  playbackRate=rate;rememberViewSetting('motionPlaybackRate',rate);view.speed.textContent=rate+'×';view.speed.title='再生速度：'+rate+'×'+(rate===1?'（標準）':'');view.speed.setAttribute('aria-label',view.speed.title);closeSpeedMenu();
 }
 function installPlaybackSpeed(){
  view.speed=view.root.querySelector('[data-motion-speed]');const menu=document.createElement('div');menu.id='motionSpeedMenu';menu.className='object-context-menu';menu.setAttribute('role','menu');menu.hidden=true;document.body.append(menu);view.speedMenu=menu;
  playbackRate=playbackRates.includes(viewSettings.motionPlaybackRate)?viewSettings.motionPlaybackRate:1;view.speed.textContent=playbackRate+'×';view.speed.title='再生速度：'+playbackRate+'×'+(playbackRate===1?'（標準）':'');view.speed.setAttribute('aria-label',view.speed.title);
  view.speed.onclick=()=>{if(!menu.hidden){closeSpeedMenu();return}document.dispatchEvent(new CustomEvent('menu-context-changing',{detail:{source:'sequence'}}));menu.replaceChildren();for(const rate of playbackRates){const item=createMenuAction({label:rate+'×'+(rate===1?'（標準）':''),onInvoke:()=>changePlaybackRate(rate)});item.setAttribute('role','menuitemradio');setMenuChecked(item,rate===playbackRate);menu.append(item)}addPhoneMenuClose(menu,closeSpeedMenu);setMenuOpen(menu,true,{trigger:view.speed});const bounds=view.speed.getBoundingClientRect();menu.style.left=Math.max(8,Math.min(bounds.left,innerWidth-menu.offsetWidth-8))+'px';menu.style.top=Math.max(8,Math.min(bounds.bottom+4,innerHeight-menu.offsetHeight-8))+'px'};
  view.speed.onkeydown=event=>{if(event.key==='ArrowDown'){event.preventDefault();if(menu.hidden)view.speed.click();menu.querySelector('[aria-checked=true]')?.focus({preventScroll:true})}};
  bindMenuOutsideDismiss({menu,inside:[view.speed],closeOnScroll:'user',onDismiss:closeSpeedMenu});
 }
 function closeTimelineZoomMenu(){if(view?.timelineZoomMenu)setMenuOpen(view.timelineZoomMenu,false,{trigger:view.timelineZoomValue})}
 function updateTimelineZoomControls(){if(!view?.timelineZoomOut)return;const blocked=unsupported||!!pointerDrag||!!timeDrag||!!timelineResize,zoom=pixelsPerSecond/100;for(const [node,disabled]of [[view.timelineZoomOut,blocked||zoom===timelineZoomLevels[0]],[view.timelineZoomIn,blocked||zoom===timelineZoomLevels.at(-1)],[view.timelineZoomValue,blocked]])if(node.disabled!==disabled)node.disabled=disabled;const label=view.timelineZoomValue.querySelector('span'),text=String(zoom*100);if(label.textContent!==text)label.textContent=text}
 function changeTimelineZoom(zoom){
  if(!active||unsupported||pointerDrag||timeDrag||timelineResize||!timelineZoomLevels.includes(zoom))return;
  const width=view.playbackViewportWidth,head=draft.time/1000*pixelsPerSecond-view.horizontal.scrollLeft,anchor=head>=0&&head<width?head:width/2;
  pixelsPerSecond=100*zoom;fit();syncTimelineScroll(draft.time/1000*pixelsPerSecond-anchor);updateTimelineZoomControls();closeTimelineZoomMenu();rememberViewSetting('motionTimelineZoom',zoom);
 }
 function installTimelineZoom(){
  const group=document.querySelector('.board-display-toolbar .board-zoom-group').cloneNode(true);group.classList.add('motion-timeline-zoom','panel-surface-controls');group.setAttribute('aria-label','タイムラインの表示倍率');group.querySelector('#fitBoardZoom').remove();group.querySelector('.board-zoom-separator').remove();
  for(const node of group.querySelectorAll('[id]')){node.dataset.sourceId=node.id;node.removeAttribute('id')}
  view.timelineZoomOut=group.querySelector('.board-zoom-out');view.timelineZoomIn=group.querySelector('.board-zoom-in');view.timelineZoomValue=group.querySelector('.board-zoom-reset');
  for(const [node,name,label]of [[view.timelineZoomOut,'out','タイムラインを縮小'],[view.timelineZoomIn,'in','タイムラインを拡大'],[view.timelineZoomValue,'value','タイムラインの表示倍率を選択']]){node.dataset.timelineZoom=name;node.title=label;node.setAttribute('aria-label',label)}
  const menu=document.createElement('div');menu.id='motionTimelineZoomMenu';menu.className='board-zoom-menu';menu.setAttribute('role','menu');menu.setAttribute('aria-label','タイムラインの表示倍率');menu.hidden=true;document.body.append(menu);view.timelineZoomMenu=menu;view.timelineZoomValue.setAttribute('aria-haspopup','menu');view.timelineZoomValue.setAttribute('aria-controls',menu.id);view.timelineZoomValue.setAttribute('aria-expanded','false');
  for(const zoom of timelineZoomLevels){const item=createMenuAction({label:zoom*100+'%',onInvoke:()=>changeTimelineZoom(zoom)});item.dataset.timelineZoomLevel=zoom;item.setAttribute('role','menuitemradio');menu.append(item)}
  view.timelineZoomOut.onclick=()=>changeTimelineZoom(timelineZoomLevels[timelineZoomLevels.indexOf(pixelsPerSecond/100)-1]);view.timelineZoomIn.onclick=()=>changeTimelineZoom(timelineZoomLevels[timelineZoomLevels.indexOf(pixelsPerSecond/100)+1]);
  view.timelineZoomValue.onclick=()=>{if(!menu.hidden){closeTimelineZoomMenu();return}closeSequenceMenu();closeSpeedMenu();document.dispatchEvent(new CustomEvent('menu-context-changing',{detail:{source:'sequence'}}));for(const item of menu.children)setMenuChecked(item,Number(item.dataset.timelineZoomLevel)===pixelsPerSecond/100);setMenuOpen(menu,true,{trigger:view.timelineZoomValue});const bounds=view.timelineZoomValue.getBoundingClientRect();menu.style.left=Math.max(8,Math.min(bounds.right-menu.offsetWidth,innerWidth-menu.offsetWidth-8))+'px';menu.style.top=Math.max(8,Math.min(bounds.bottom+4,innerHeight-menu.offsetHeight-8))+'px'};
  bindMenuNavigation(menu,{onClose:()=>{closeTimelineZoomMenu();view.timelineZoomValue.focus({preventScroll:true})}});bindMenuOutsideDismiss({menu,inside:[view.timelineZoomValue],closeOnScroll:'user',onDismiss:closeTimelineZoomMenu});view.timelineZoomValue.onkeydown=event=>{if(event.key==='ArrowDown'){event.preventDefault();if(menu.hidden)view.timelineZoomValue.click();menu.querySelector('[aria-checked=true]')?.focus({preventScroll:true})}};
  view.timelineHeader.previousElementSibling.append(group);pixelsPerSecond=100*(timelineZoomLevels.includes(viewSettings.motionTimelineZoom)?viewSettings.motionTimelineZoom:1);updateTimelineZoomControls();
 }
 function syncTimelineExtent(){
  if(!view)return;
  const timeWidth=timelineDurationMs/1000*pixelsPerSecond+'px',secondWidth=pixelsPerSecond+'px';
  if(view.root.style.getPropertyValue('--motion-time-width')!==timeWidth)view.root.style.setProperty('--motion-time-width',timeWidth);
  if(view.root.style.getPropertyValue('--motion-second-width')!==secondWidth)view.root.style.setProperty('--motion-second-width',secondWidth);
  view.playbackScrollMax=Math.max(0,timelineDurationMs/1000*pixelsPerSecond+16-(view.horizontalWidth||view.horizontal.clientWidth));
  if(view.rulerEnd===timelineDurationMs)return;
  view.scale.setAttribute('aria-valuemax',String(timelineDurationMs/1000));
  let last=-1000;for(const tick of view.scale.querySelectorAll('[data-ruler-time]')){const time=Number(tick.dataset.rulerTime);if(time>timelineDurationMs)tick.remove();else{tick.classList.remove('motion-last-tick');last=time}}
  const fragment=document.createDocumentFragment();for(let time=last+1000;time<=timelineDurationMs;time+=1000){const tick=document.createElement('span');tick.dataset.rulerTime=String(time);tick.textContent=time/1000+'秒';placeMarker(tick,time);fragment.append(tick)}view.scale.insertBefore(fragment,view.scale.querySelector('.motion-playhead'));view.scale.querySelector('[data-ruler-time="'+timelineDurationMs+'"]')?.classList.add('motion-last-tick');view.rulerEnd=timelineDurationMs;
 }
 function growTimeline(time){
  const next=Math.min(durationMs,Math.max(10000,Math.ceil((time+1000)/10000)*10000));if(next<=timelineDurationMs)return false;
  timelineDurationMs=next;syncTimelineExtent();return true;
 }
 function timelineExtentForClips(){return Math.min(durationMs,Math.max(10000,Math.ceil((Math.max(0,...(draft?.starts||[]).map(clip=>clip.end))+1000)/10000)*10000))}
 function reconcileTimelineExtent(){
  if(!draft||unsupported||pointerDrag||timeDrag)return;const next=timelineExtentForClips();if(next===timelineDurationMs)return;
  timelineDurationMs=next;syncTimelineExtent();syncTimelineScroll(view.horizontal.scrollLeft);if(draft.time>next)setTime(next,{snap:false});
 }
 function growTimelineToClips(){if(!unsupported&&draft)growTimeline(Math.max(0,...draft.starts.map(clip=>clip.end)))}
 function syncTimelineScroll(value){
  const x=Math.max(0,Math.min(view.playbackScrollMax||0,value));
  for(const node of [view.horizontal,view.timelineScroll,view.timelineHeader])if(node.scrollLeft!==x)node.scrollLeft=x;
  const timeline=view.timelineScroll.parentElement;timeline.dataset.atStart=String(x<.5);timeline.style.setProperty('--motion-scroll-x',x+'px');
 }
 function followPlaybackTime(){
  const horizontal=view.horizontal,width=view.playbackViewportWidth;if(!horizontal||!width)return;
  const x=draft.time/1000*pixelsPerSecond,left=horizontal.scrollLeft;
  if(x>=left&&x<left+width-8)return;
  const page=Math.max(1,width-16),next=Math.min(view.playbackScrollMax,Math.max(0,Math.floor(x/page)*page));
  if(Math.abs(next-left)>.5){syncTimelineScroll(next)}
 }
 function setTime(value,{snap=true,fromPlayback=false}={}){
  if(!active||pointerDrag)return;coordinateGesture=null;
  if(!fromPlayback)pausePlayback();
  const time=unsupported?0:Math.max(0,Math.min(timelineDurationMs,snap?Math.round(value/stepMs)*stepMs:value));draft.time=time;
  view.root.style.setProperty('--motion-time-progress','calc(var(--motion-second-width,100px) * '+time/1000+')');
  if(fromPlayback)followPlaybackTime();
  const display=seconds(time);
  if(!fromPlayback)view.playbackEnd=sequenceEnd();
  if(view.timeInput.value!==display)view.timeInput.value=display;syncPlaybackPosition();
  if(view.scale.getAttribute('aria-valuenow')!==display){view.scale.setAttribute('aria-valuenow',display);view.scale.setAttribute('aria-valuetext',display+'秒')}
  if(!unsupported){for(const item of fromPlayback?playback.items:current())paintState(item);paintConnections()}paintCast();
  if(pickedItem){showPosition(positionAt(pickedItem));updateAppearanceControls()}markActiveKey();
 }
 function chooseTime(event,surface){
  if(!active||unsupported||event.button!==0||event.isPrimary===false||pointerDrag||timeDrag)return;
  const bounds=surface.getBoundingClientRect();event.preventDefault();event.stopPropagation();
  const startTime=draft.time;
  setTime((event.clientX-bounds.left)/pixelsPerSecond*1000);
  timeDrag={pointerId:event.pointerId,surface,left:bounds.left,width:bounds.width,startScroll:view.horizontal.scrollLeft,startX:event.clientX,startY:event.clientY,startTime,owner:data,page:current(),moved:false};surface.setPointerCapture(event.pointerId);
 }
 function stopClipEdgeScroll(gesture){if(gesture.edgeScrollFrame)cancelAnimationFrame(gesture.edgeScrollFrame);gesture.edgeScrollFrame=0;gesture.edgeScrollSpeed=0}
 function updateClipEdgeScroll(gesture,event){
  if(gesture.placement&&!gesture.proposal?.row){stopClipEdgeScroll(gesture);return}
  const bounds=(gesture.placement?gesture.proposal.row.track.parentElement:gesture.surface.parentElement).getBoundingClientRect(),viewport=view.timelineScroll.getBoundingClientRect(),axis=!gesture.placement&&!gesture.group&&!gesture.key,left=axis?viewport.left+162:bounds.left+12,right=axis?viewport.left+view.timelineScroll.clientWidth-1:Math.min(bounds.right,viewport.right-16),top=axis?view.timelineHeader.getBoundingClientRect().top:viewport.top,margin=28;
  if(axis||gesture.key)gesture.scrollBounds={left,right};
  gesture.edgePointer={pointerId:event.pointerId,clientX:event.clientX,clientY:event.clientY,preventDefault(){},stopPropagation(){}};
  gesture.edgeScrollSpeed=event.clientY<top-24||event.clientY>viewport.bottom+24?0:event.clientX<left+margin?-Math.min(1,(left+margin-event.clientX)/margin)*700:event.clientX>right-margin?Math.min(1,(event.clientX-right+margin)/margin)*700:0;
  if(!gesture.edgeScrollSpeed){stopClipEdgeScroll(gesture);return}if(gesture.edgeScrollFrame)return;
  let last=performance.now();const tick=now=>{
   gesture.edgeScrollFrame=0;if(timeDrag!==gesture||!gesture.edgeScrollSpeed)return;
   const old=view.horizontal.scrollLeft,delta=gesture.edgeScrollSpeed*Math.max(1,Math.min(32,now-last))/1000;last=now;
   if(delta>0&&old+delta>=view.playbackScrollMax-1&&(gesture.placement||gesture.group&&gesture.edge!=='left'))growTimeline(timelineDurationMs);
   const next=Math.max(0,Math.min(view.playbackScrollMax,old+delta));
   if(Math.abs(next-old)<.1)return;
   syncTimelineScroll(next);
   scrubPointer(gesture.edgePointer,true);if(timeDrag===gesture&&gesture.edgeScrollSpeed)gesture.edgeScrollFrame=requestAnimationFrame(tick);
  };gesture.edgeScrollFrame=requestAnimationFrame(tick);
 }
 function scrubPointer(event,fromAuto=false){
  const gesture=timeDrag;if(!gesture||event.pointerId!==gesture.pointerId)return;
  event.preventDefault();event.stopPropagation();
  if(!gesture.moved&&Math.hypot(event.clientX-gesture.startX,event.clientY-(gesture.startY??event.clientY))<2)return;
  gesture.moved=true;
  if(gesture.placement||gesture.group&&gesture.edge==='move'){view.root.classList.add('motion-clip-pointer-drag');view.startActions.style.removeProperty('cursor')}
  if(gesture.placement){previewClipPlacement(gesture,event);if(!fromAuto)updateClipEdgeScroll(gesture,event);return}
  view.root.classList.add('motion-time-dragging');
  if(!gesture.group&&!gesture.key){view.root.classList.add('motion-axis-dragging');if(!gesture.highlightBand){gesture.highlightBand=view.startButtons.get(recordingBand);gesture.highlightBand?.classList.add('motion-band-dragging')}}
  const axis=!gesture.group&&!gesture.key;if((axis||gesture.key)&&!fromAuto)updateClipEdgeScroll(gesture,event);
  const x=(axis||gesture.key)&&gesture.scrollBounds?Math.max(gesture.scrollBounds.left,Math.min(gesture.scrollBounds.right,event.clientX)):event.clientX,scrollDelta=axis||gesture.key?view.horizontal.scrollLeft-gesture.startScroll:0;
  const value=(x-gesture.left+scrollDelta)/pixelsPerSecond*1000;
  if(gesture.group){
   if(!fromAuto)updateClipEdgeScroll(gesture,event);
   if(gesture.edge==='move'){
    const trash=pointInside(event,view.bandDeleteAction.getBoundingClientRect()),inside=clipDragInsideRow(gesture,event);view.bandDeleteAction.classList.toggle('motion-clip-trash-target',trash);view.root.classList.toggle('motion-clip-drop-forbidden',!trash&&pointInside(event,view.clipToolsRow.getBoundingClientRect()));
    showClipTransportGhost(gesture,event,!inside);
    if(trash||!inside){const changed=gesture.applied!==0;restoreClipGesture(gesture);if(changed){const ids=new Set(gesture.groups.map(group=>group.objectId));for(const id of ids){const row=rows.get(id);if(row)for(const [time,key]of row.markers)describeMarker(key,row,time)}rebuildRegions(ids);setTime(draft.time,{snap:false})}return}
   }
   const delta=Math.round((event.clientX-gesture.startX+view.horizontal.scrollLeft-gesture.startScroll)/pixelsPerSecond*1000/stepMs)*stepMs,group=gesture.group;
   if(gesture.edge!=='move'){const groups=gesture.groups,lower=gesture.edge==='left'?-Math.min(...groups.map(item=>item.time))+gesture.applied:Math.max(...groups.map(item=>Math.max(lastBandKey(item),item.time+stepMs)-item.end))+gesture.applied,upper=gesture.edge==='left'?Math.min(...groups.map(item=>item.end-Math.max(lastBandKey(item),item.time+stepMs)))+gesture.applied:durationMs-Math.max(...groups.map(item=>item.end))+gesture.applied,target=Math.max(lower,Math.min(upper,delta));if(resizeClipSet(groups,gesture.edge,target-gesture.applied))gesture.applied=target}
   else{const groups=gesture.groups,lower=-Math.min(...groups.map(item=>item.time))+gesture.applied,upper=durationMs-Math.max(...groups.map(item=>item.end))+gesture.applied,target=Math.max(lower,Math.min(upper,delta));if(moveClipSet(groups,target-gesture.applied))gesture.applied=target}
   growTimelineToClips();const affected=new Set(gesture.groups.map(group=>group.objectId));for(const id of affected){const row=rows.get(id);if(row)for(const [time,key]of row.markers)describeMarker(key,row,time)}rebuildRegions(affected);setTime(draft.time,{snap:false});return;
  }
  if(gesture.key){
   gesture.targetTime=Math.max(0,Math.min(durationMs,Math.round(value/stepMs)*stepMs));
   const proposal=showKeyDragFeedback(gesture,event);
   for(const item of proposal.records)placeMarker(item.key,item.time);setTime(proposal.time);
  }else setTime(value,{snap:false});
 }
 function finishScrub(event,cancel=false){
  const gesture=timeDrag;if(!gesture||event&&event.pointerId!==gesture.pointerId)return;
  stopClipEdgeScroll(gesture);
  if(gesture.key)clearKeyDragFeedback(gesture);
  timeDrag=null;view.root.classList.remove('motion-time-dragging','motion-axis-dragging','motion-clip-pointer-drag','motion-clip-drop-forbidden');gesture.highlightBand?.classList.remove('motion-band-dragging');if(gesture.surface.hasPointerCapture(gesture.pointerId))gesture.surface.releasePointerCapture(gesture.pointerId);
  if(gesture.placement){
   gesture.surface._clipDragConsumed=gesture.moved||cancel;const proposal=!cancel&&gesture.moved&&event&&gesture.owner===data&&gesture.page===current()?clipPlacementProposal(event):null;clearClipDragFeedback(gesture);
   if(cancel&&gesture.owner===data&&gesture.page===current())reportStartError(gesture.errorBefore);if(proposal?.valid){const group=createObjectClip(proposal.id,proposal.time,proposal.time+1000);if(group){renderStarts();selectAddedClip(group);setTime(proposal.time);followPlaybackTime();updateStartViews(true)}}else if(proposal?.reason&&!pointInside(event,view.clipToolsRow.getBoundingClientRect())){reportStartError(proposal.reason);notify(proposal.reason)}reconcileTimelineExtent();markActiveKey();return;
  }
  if(gesture.group){const currentOwner=gesture.owner===data&&gesture.page===current(),trash=!cancel&&currentOwner&&gesture.moved&&gesture.edge==='move'&&pointInside(event,view.bandDeleteAction.getBoundingClientRect());if(gesture.moved&&(!currentOwner||gesture.edge==='move'&&!clipDragInsideRow(gesture,event))&&!trash)cancel=true;clearClipDragFeedback(gesture);if(!cancel&&!gesture.moved)selectRecordingBand(gesture.group,{inspect:true,preserveSelection:true});for(const group of gesture.groups)view.startButtons.get(group.id)?.classList.remove('motion-band-dragging');if(cancel||trash)restoreClipGesture(gesture);if(trash){deleteBand();markActiveKey();return}updateStartViews(!cancel&&gesture.moved)}
  if(gesture.key){
   const currentOwner=gesture.owner===data&&gesture.page===current(),proposal=currentOwner?keyMoveProposal(gesture):null;
   if(!cancel&&gesture.moved&&proposal?.valid){
    moveKeyRecords(gesture,proposal);
   }else{for(const item of gesture.keys)placeMarker(item.key,item.originalTime);if(!cancel&&currentOwner){if(gesture.moved&&proposal?.reason){reportStartError(proposal.reason);notify(proposal.reason)}setTime(gesture.originalTime)}}
  }
  if(cancel&&active&&gesture.owner===data&&gesture.page===current()){if(!gesture.group)syncTimelineScroll(gesture.startScroll);setTime(gesture.startTime,{snap:false})}
  reconcileTimelineExtent();markActiveKey();
 }
 function placeMarker(button,time){button.style.left='calc(var(--motion-second-width,100px) * '+time/1000+')'}
 function describeMarker(button,row,time){const frame=draft.tracks.get(row.id)?.find(frame=>frame.time===time),motion=frame&&frameMotion(row.id,frame);button.dataset.time=String(time);button.dataset.motionId=motion?.id||'';if(motion)button.style.setProperty('--motion-band-color',bandColor(groupFor(motion)));button.setAttribute('aria-label',row.label+'・'+seconds(time)+'秒の設定');button.title=(motion?.name||'')+'／'+(motion?groupFor(motion).name:'')+'・'+seconds(time)+'秒（ドラッグで時刻・所属クリップ変更／Ctrl・Shift＋クリックで複数選択）'+(frame?.appearance?'／'+(appearanceAction(frame.appearance.type)?.label||'')+' '+seconds(frame.appearance.duration)+'秒':'');placeMarker(button,time)}
 function renderMarker(id,time){
  const row=rows.get(id);if(!row)return;
  let button=row.markers.get(time);
  if(!button){
   button=document.createElement('button');button.type='button';button.className='motion-keyframe';button.dataset.time=String(time);button.setAttribute('aria-label',row.label+'・'+seconds(time)+'秒の位置');button.setAttribute('aria-pressed','false');button.title=seconds(time)+'秒の位置';
   button.innerHTML='<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1 15 8 8 15 1 8Z"/></svg>';
   describeMarker(button,row,time);
   button.onpointerdown=event=>{
    event.preventDefault();event.stopPropagation();if(!active||event.button!==0||event.isPrimary===false||pointerDrag||timeDrag)return;
    const originalTime=Number(button.dataset.time),frame=draft.tracks.get(id).find(frame=>frame.time===originalTime),startTime=draft.time,bounds=row.track.getBoundingClientRect();
    if(!pickKey(id,frame,button,event.ctrlKey||event.metaKey||event.shiftKey))return;
    view.root.classList.add('motion-key-dragging');button.focus({preventScroll:true});selectObject(id,{preserveKeys:true});chooseFrameMotion(id,originalTime);setTime(originalTime);
    const keys=[...selectedKeys.values()].filter(item=>draft.tracks.get(item.id)?.includes(item.frame)).map(item=>({...item,originalTime:item.frame.time}));
    const movingFrames=new Set(keys.map(item=>item.frame)),fixedTimes=new Map([...new Set(keys.map(item=>item.id))].map(id=>[id,new Set((draft.tracks.get(id)||[]).filter(frame=>!movingFrames.has(frame)).map(frame=>frame.time))]));
    timeDrag={fixedTimes,pointerId:event.pointerId,surface:row.track,left:bounds.left,width:bounds.width,startScroll:view.horizontal.scrollLeft,startX:event.clientX,startY:event.clientY,startTime,owner:data,page:current(),moved:false,key:button,id,frame,keys,originalTime,targetTime:originalTime};row.track.setPointerCapture(event.pointerId);
   };button.onclick=event=>{if(event.detail===0){const time=Number(button.dataset.time),frame=draft.tracks.get(id).find(frame=>frame.time===time);if(!pickKey(id,frame,button,event.ctrlKey||event.metaKey||event.shiftKey))return;selectObject(id,{preserveKeys:true});chooseFrameMotion(id,time);setTime(time)}};   row.track.append(button);row.markers.set(time,button);
  }
  describeMarker(button,row,time);markActiveKey();
 }
 function finishMove(event,cancel=false){
  const gesture=pointerDrag;if(!gesture||event&&event.pointerId!==gesture.pointerId)return;
  pointerDrag=null;
  if(gesture.fromList)view.preview.classList.remove('motion-list-drop-target');
  if(view.preview.hasPointerCapture(gesture.pointerId))view.preview.releasePointerCapture(gesture.pointerId);
  if(cancel||gesture.owner!==data||gesture.page!==current()||!gesture.moved){paintPosition(gesture.item.id,gesture.before);paintConnections();if(picked===gesture.item.id)showPosition(gesture.before);return}
  const position=gesture.position;
  if(position.x===gesture.before.x&&position.y===gesture.before.y)return;
  const frame=recordAt(gesture.item.id,gesture.time);if(!frame){paintState(gesture.item);paintConnections();showPosition(positionAt(gesture.item));return}Object.assign(frame,position);
  if(!draft.bases.has(gesture.item.id))draft.bases.set(gesture.item.id,{x:gesture.item.x,y:gesture.item.y});
  renderMarker(gesture.item.id,gesture.time);paintConnections();rebuildRegions();persistDraft();
 }
 function previewMovingObject(gesture,position){gesture.position=position;paintPosition(gesture.item.id,position);showPosition(position);paintConnections({id:gesture.item.id,position})}
 function listPreviewItem(event){if(!active||unsupported||playback||timeDrag||timelineResize||pointerDrag&&!pointerDrag.fromList||!reorderSource||rowDragOwner?.owner!==data||rowDragOwner?.page!==current()||!Array.from(event.dataTransfer?.types||[]).includes(reorderType))return null;return current().find(item=>item.id===reorderSource&&!item.locked&&sequenceObject(item))}
 function moveFromList(event){
  const item=listPreviewItem(event);if(!item)return false;event.preventDefault();event.stopPropagation();clearReorderTarget();
  if(!pointerDrag){setTime(draft.time);selectObject(item.id);pointerDrag={fromList:true,item,owner:data,page:current(),time:draft.time,before:positionAt(item),position:positionAt(item),bounds:view.preview.getBoundingClientRect(),moved:false};markActiveKey()}
  const gesture=pointerDrag,r=gesture.bounds;gesture.moved=true;event.dataTransfer.dropEffect='move';view.preview.classList.add('motion-list-drop-target');previewMovingObject(gesture,{x:rounded(Math.max(0,Math.min(100,(event.clientX-r.left)/r.width*100))),y:rounded(Math.max(0,Math.min(100,(event.clientY-r.top)/r.height*100)))});return true;
 }
 function startMove(event){
  if(!active||unsupported||playback||event.button!==0||event.isPrimary===false||pointerDrag||timeDrag)return;
  event.preventDefault();event.stopPropagation();
  // Editing keys use the 0.1-second grid; playback itself uses continuous time.
  setTime(draft.time);
  const node=event.target.closest('.motion-object'),item=node&&current().find(object=>object.id===node.dataset.motionObjectId);
  selectObject(item?.id||null);if(item&&!item.locked)revealTimelineObject(item.id);if(!item||item.locked||(!recordingBand&&draft.time<(groupFor(motionFor(picked))?.time??0)))return;
  const bounds=preview.getBoundingClientRect(),before=positionAt(item);
  pointerDrag={pointerId:event.pointerId,item,owner:data,page:current(),time:draft.time,before,position:before,startX:event.clientX,startY:event.clientY,width:bounds.width,height:bounds.height,moved:false};
  view.preview.setPointerCapture(event.pointerId);
 }
 function revealTimelineObject(id){
  const row=rows.get(id)?.track.parentElement.parentElement;if(!row)return;
  const scroller=view.timelineScroll,bounds=scroller.getBoundingClientRect(),item=row.getBoundingClientRect(),top=bounds.top+scroller.clientTop,bottom=top+scroller.clientHeight;
  if(item.top<top||item.height>scroller.clientHeight)scroller.scrollTop+=item.top-top;
  else if(item.bottom>bottom)scroller.scrollTop+=item.bottom-bottom;
 }
 function movePointer(event){
  const gesture=pointerDrag;if(!gesture||event.pointerId!==gesture.pointerId)return;
  event.preventDefault();event.stopPropagation();
  const dx=event.clientX-gesture.startX,dy=event.clientY-gesture.startY;
  if(!gesture.moved&&Math.hypot(dx,dy)<3)return;
  gesture.moved=true;previewMovingObject(gesture,{x:rounded(Math.max(0,Math.min(100,gesture.before.x+dx/gesture.width*100))),y:rounded(Math.max(0,Math.min(100,gesture.before.y+dy/gesture.height*100)))});
 }
 // Playlist owns only ordered references to phases in the current content.
 const playlistType='application/x-bolxiv-playlist-phase';
 let playlistView=null,playlistOwner=null,playlistSignature='',playlistDrag=null,historyTarget='sequence';
 let playlistHistories=new WeakMap();
 const playlistCollapsed=new WeakMap();
 const groupKey=id=>'group:'+id;
 function groupMembers(id){if(!id)return [];return (data.pageSequenceIds||[]).filter((_,i)=>data.pageGroupIds?.[i]===id)}
 function playlistEntries(values=data.sequencePlaylist){
  const phases=new Set(data.pageSequenceIds||[]),groups=new Map((data.phaseGroups||[]).map(group=>[groupKey(group.id),group])),raw=[...new Set((Array.isArray(values)?values:[]).filter(key=>phases.has(key)||groups.has(key)))],covered=new Set(raw.flatMap(key=>groups.has(key)?groupMembers(groups.get(key).id):[]));
  return raw.filter(key=>groups.has(key)||!covered.has(key));
 }
 function playlistIds(){return playlistEntries().flatMap(key=>key.startsWith('group:')?groupMembers(key.slice(6)):[key])}
 function playlistCurrentGroup(){return playlistEntries().find(key=>key.startsWith('group:')&&groupMembers(key.slice(6)).includes(data.pageSequenceIds?.[data.page]))||null}
 function playlistSelected(){return !data.activePhaseGroup&&playlistIds().includes(data.pageSequenceIds?.[data.page])}
 function playlistHistory(){let state=playlistHistories.get(data);if(!state){state={undo:[],redo:[]};playlistHistories.set(data,state)}return state}
 function playlistSnapshot(){return {entries:playlistEntries(),phaseId:data.pageSequenceIds?.[data.page],scope:view.scope.value,scroll:playlistView.list.scrollTop}}
 function playlistCanHistory(forward){return active&&!pointerDrag&&!timeDrag&&!playlistDrag&&!timelineResize&&(forward?playlistHistory().redo:playlistHistory().undo).length>0}
 function applyPlaylistHistory(forward){
  if(!playlistCanHistory(forward))return;pausePlayback();closeSequenceMenu();closePlaylistMenu();
  const state=playlistHistory(),from=forward?state.redo:state.undo,to=forward?state.undo:state.redo,current=playlistSnapshot();let restored;
  while(from.length){const candidate=from.pop(),entries=playlistEntries(candidate.entries);if(JSON.stringify(entries)!==JSON.stringify(current.entries)){restored={...candidate,entries};break}}
  if(!restored){updateHistoryButtons();return}to.push(current);data.sequencePlaylist=restored.entries;contentBoards[activeContent]=data;scheduleBoardSave(false);
  const ids=playlistIds(),phaseId=ids.includes(restored.phaseId)?restored.phaseId:ids.includes(current.phaseId)?current.phaseId:ids[0];
  if(phaseId){data.page=data.pageSequenceIds.indexOf(phaseId);data.activePhaseGroup=null}view.scope.value=restored.scope;owner=page=null;refresh();playlistView.list.scrollTop=restored.scroll;
  document.dispatchEvent(new Event('sequence-playlist-changed'));updateHistoryButtons();notify(forward?'プレイリストの操作をやり直しました':'プレイリストの操作を元に戻しました');
 }
 function motionHistory(forward){if(historyTarget==='playlist')applyPlaylistHistory(forward);else sequenceHistoryAction(forward)}
 function setHistoryTarget(target){if(historyTarget===target)return;historyTarget=target;updateHistoryButtons()}
 function transferPlaylistHistory(previous,next){const state=playlistHistories.get(previous);if(state)playlistHistories.set(next,state)}
 function savePlaylist(ids){if(JSON.stringify(playlistEntries(ids))===JSON.stringify(playlistEntries()))return;const state=playlistHistory();state.undo.push(playlistSnapshot());if(state.undo.length>100)state.undo.shift();state.redo=[];historyTarget='playlist';data.sequencePlaylist=ids;contentBoards[activeContent]=data;scheduleBoardSave(false);renderPlaylist();document.dispatchEvent(new Event('sequence-playlist-changed'));updateHistoryButtons()}
 function syncPlaylistPlayback(){if(!playlistView)return;playlistView.add.disabled=!!playback;for(const action of playlistView.list.querySelectorAll('.page-tab-x,.phase-group-ungroup'))action.disabled=!!playback}
 function closePlaylistMenu(){if(playlistView)setMenuOpen(playlistView.menu,false,{trigger:playlistView.add})}
 function choosePlaylistPhase(id){const index=data.pageSequenceIds.indexOf(id);if(index<0||!playlistIds().includes(id))return;closePlaylistMenu();selectPhase(index)}
 function choosePlaylistGroup(key){const ids=groupMembers(key.slice(6)),first=ids.find(id=>data.pageBoardShapes[data.pageSequenceIds.indexOf(id)]!=='image4')||ids[0];if(!first){notify('このグループにはフェーズがありません。');return}view.scope.value='group';rememberViewSetting('motionPlaybackScope','group');choosePlaylistPhase(first);syncPlaybackPosition()}
 function removePlaylistPhase(key){if(playback||pointerDrag||timeDrag)return;const entries=playlistEntries(),at=entries.indexOf(key);if(at<0)return;entries.splice(at,1);savePlaylist(entries);if(!playlistSelected()&&playlistIds().length)choosePlaylistPhase(playlistIds()[0]);else{owner=page=null;refresh()}}
 function bindPlaylistReorder(row,key){
  const list=playlistView.list;row.draggable=true;
  row.ondragstart=event=>{if(playback||pointerDrag||timeDrag||event.target.closest('button:not(.phase-group-drag)')){event.preventDefault();return}playlistDrag={board:data,id:key};event.dataTransfer.setData(playlistType,key);event.dataTransfer.effectAllowed='move';row.classList.add('dragging')};
  row.ondragend=()=>{playlistDrag=null;row.classList.remove('dragging');for(const node of list.children)clearListDropState(node)};
  row.ondragover=event=>{if(!playlistDrag||playlistDrag.board!==data||playlistDrag.id===key||!event.dataTransfer.types.includes(playlistType))return;event.preventDefault();event.dataTransfer.dropEffect='move';const after=event.clientY>row.getBoundingClientRect().top+row.offsetHeight/2;for(const node of list.children)if(node!==row)clearListDropState(node);setListDropState(row,{before:!after,after})};
  row.ondragleave=()=>clearListDropState(row);
  row.ondrop=event=>{event.preventDefault();const source=playlistDrag;playlistDrag=null;clearListDropState(row);if(!source||source.board!==data||source.id===key)return;const after=event.clientY>row.getBoundingClientRect().top+row.offsetHeight/2,next=playlistEntries().filter(value=>value!==source.id),at=next.indexOf(key);if(at<0)return;next.splice(at+(after?1:0),0,source.id);savePlaylist(next)};
  row.addEventListener('keydown',event=>{if(event.target===row&&event.key==='Delete'){event.preventDefault();event.stopPropagation();removePlaylistPhase(key)}});
 }
 function renderPlaylist(){
  if(!playlistView||!active)return;
  const entries=playlistEntries();if(JSON.stringify(data.sequencePlaylist||[])!==JSON.stringify(entries)){data.sequencePlaylist=entries;contentBoards[activeContent]=data;scheduleBoardSave(false)}
  if(!playlistCollapsed.has(data))playlistCollapsed.set(data,new Set());const collapsed=playlistCollapsed.get(data);
  const signature=JSON.stringify([entries.map(key=>key.startsWith('group:')?[key,data.phaseGroups.find(group=>group.id===key.slice(6))?.name,collapsed.has(key),groupMembers(key.slice(6)).map(id=>{const i=data.pageSequenceIds.indexOf(id);return [id,data.pageNames[i],data.pageBoardShapes[i]]})]:[key,data.pageNames[data.pageSequenceIds.indexOf(key)]]),data.page,data.activePhaseGroup]);
  if(playlistOwner===data&&playlistSignature===signature)return;
  if(playlistOwner!==data){closePlaylistMenu();historyTarget='sequence'}playlistOwner=data;playlistSignature=signature;
  const list=playlistView.list,scroll=list.scrollTop,fragment=document.createDocumentFragment();let number=0;
  function phaseRow(id,parent){const i=data.pageSequenceIds.indexOf(id),selected=i===data.page&&!data.activePhaseGroup,tiled=data.pageBoardShapes[i]==='image4';
   const {row,action}=createListItemView({model:{name:(data.pageNames[i]||'フェーズ'+(i+1))+(tiled?'（2×2・対象外）':''),number:++number,active:selected,selected},select:()=>choosePlaylistPhase(id),action:parent?undefined:()=>removePlaylistPhase(id)});
   row.dataset.phaseId=id;row.title=tiled?'2×2はシーケンス編集・再生の対象外です。':parent?'クリックしてシーケンスを編集。所属と順番はレイアウト側で変更します。':'クリックしてシーケンスを編集。ドラッグで再生順を変更';
   if(parent){row.classList.add('group-member');row.dataset.playlistGroup=parent;row.hidden=collapsed.has(parent);action.remove();row.draggable=false}else{action.title='プレイリストから外す（フェーズとタイムラインは残します）';action.setAttribute('aria-label',action.title);bindPlaylistReorder(row,id)}return row;
  }
  for(const key of entries){if(!key.startsWith('group:')){fragment.append(phaseRow(key));continue}
   const group=data.phaseGroups.find(group=>group.id===key.slice(6)),members=groupMembers(group.id),isCollapsed=collapsed.has(key);
   const {row,grip,remove}=createListGroupView({name:group.name,active:false,collapsed:isCollapsed,onToggle:()=>{if(collapsed.has(key))collapsed.delete(key);else collapsed.add(key);renderPlaylist()},onSelect:()=>choosePlaylistGroup(key),onUngroup:()=>removePlaylistPhase(key),ungroupTitle:'プレイリストから外す（元のグループとフェーズは残します）',ungroupLabel:group.name+'をプレイリストから外す'});
   row.dataset.playlistEntry=key;row.classList.toggle('group-expanded',!isCollapsed&&members.length>0);row.classList.toggle('contains-active-phase',members.includes(data.pageSequenceIds[data.page])&&!data.activePhaseGroup);row.tabIndex=0;row.setAttribute('role','button');row.addEventListener('keydown',event=>{if(event.target===row&&['Enter',' '].includes(event.key)){event.preventDefault();choosePlaylistGroup(key)}});bindPlaylistReorder(row,key);grip.draggable=true;remove.disabled=!!playback;fragment.append(row,...members.map(id=>phaseRow(id,key)));
  }
  list.replaceChildren(fragment);list.scrollTop=scroll;playlistView.hint.hidden=entries.length>0;syncPlaylistPlayback();
  requestAnimationFrame(()=>{if(!active||playlistOwner!==data)return;const sample=list.querySelector('.page-tab:not([hidden])'),heading=list.querySelector('.phase-group-heading');if(sample&&heading){const style=getComputedStyle(heading);list.style.setProperty('--group-name-offset',Math.max(0,sample.querySelector('.page-tab-name').getBoundingClientRect().left-sample.getBoundingClientRect().left-parseFloat(style.paddingLeft)-parseFloat(style.borderLeftWidth))+'px')}for(const header of list.querySelectorAll('.phase-group-heading.group-expanded')){const members=[...list.querySelectorAll('.group-member')].filter(row=>row.dataset.playlistGroup===header.dataset.playlistEntry),last=members.at(-1);if(last){header.style.setProperty('--group-header-height',header.offsetHeight+'px');header.style.setProperty('--group-frame-height',(last.getBoundingClientRect().bottom-header.getBoundingClientRect().top)+'px')}}});
 }
 function installPlaylist(){
  const {section,heading,list}=createStaticPanel({id:'sequencePlaylist',title:'プレイリスト',titleId:'sequencePlaylistTitle',bodyId:'sequencePlaylistBody',listId:'sequencePlaylistRows',actions:[{id:'addPlaylistPhase',label:'プレイリストにフェーズ・グループを追加',text:'＋'}]});
  section.classList.add('sequence-playlist','workspace-theme-ui','workspace-theme-scroll','workspace-theme-lists');section.hidden=true;section.style.setProperty('display','none','important');
  const hint=document.createElement('p');hint.className='hint sequence-playlist-hint';hint.textContent='＋からフェーズまたはグループを追加してください。';section.querySelector('.page-list-box').prepend(hint);
  const add=section.querySelector('#addPlaylistPhase');const menu=document.createElement('div');menu.id='sequencePlaylistAddMenu';menu.className='object-context-menu sequence-playlist-add-menu';menu.setAttribute('role','menu');menu.hidden=true;add.setAttribute('aria-haspopup','menu');add.setAttribute('aria-controls',menu.id);add.setAttribute('aria-expanded','false');document.body.append(menu);document.getElementById('contentPanel').append(section);window.Bolxiv.workspaceBackground?.refreshScopes(section);
  playlistView={section,add,menu,list:list,hint:section.querySelector('.sequence-playlist-hint')};
  add.onclick=()=>{if(!menu.hidden){closePlaylistMenu();return}const board=data,ids=new Set(playlistIds()),entries=new Set(playlistEntries());menu.replaceChildren();
   for(const group of data.phaseGroups||[]){const key=groupKey(group.id),members=groupMembers(group.id),included=entries.has(key),overlap=members.some(id=>ids.has(id));menu.append(createMenuAction({label:group.name+'（グループ）'+(included?'（追加済み）':overlap?'（配下のフェーズが追加済み）':''),disabled:included||overlap,onInvoke:()=>{if(data!==board)return;savePlaylist([...playlistEntries(),key]);choosePlaylistGroup(key)}}))}
   data.pages.forEach((_,i)=>{const id=data.pageSequenceIds[i],tiled=data.pageBoardShapes[i]==='image4',included=ids.has(id);menu.append(createMenuAction({label:String(i+1).padStart(2,'0')+' '+data.pageNames[i]+(included?'（追加済み）':tiled?'（2×2は対象外）':''),disabled:included||tiled,onInvoke:()=>{if(data!==board)return;savePlaylist([...playlistEntries(),id]);choosePlaylistPhase(id)}}))});addPhoneMenuClose(menu,closePlaylistMenu);setMenuOpen(menu,true,{trigger:add});const rect=add.getBoundingClientRect();menu.style.left=Math.max(8,Math.min(rect.left,innerWidth-menu.offsetWidth-8))+'px';menu.style.top=Math.max(8,Math.min(rect.bottom+4,innerHeight-menu.offsetHeight-8))+'px'};
  add.onkeydown=event=>{if(event.key==='ArrowDown'){event.preventDefault();if(menu.hidden)add.click();menu.querySelector('button:not(:disabled)')?.focus({preventScroll:true})}};
  bindMenuOutsideDismiss({menu,inside:[add],closeOnScroll:'user',onDismiss:closePlaylistMenu});
 }
 const modeAvailable=()=>storageReady&&!storageFailure&&desktop.matches&&!boardReadOnly&&!phaseComparisonActive()&&!Bolxiv.phaseMasters?.active&&!Bolxiv.pngPreview?.active;
 const targetSupported=()=>playlistSelected()&&activeBoardShape()!=='image4';
 const available=()=>modeAvailable()&&targetSupported();
 function scheduleRefresh(){
  if(!view||!desktop.matches||queued)return;
  queued=true;queueMicrotask(()=>{queued=false;refresh()});
 }
 function lock(node){if(node&&!locks.has(node)){locks.set(node,node.inert);node.inert=true}}
 const contentEdits='#addContent,.content-list-history-button,.content-row-action,.content-option-input,#addPage,#copyPage,#copyPageToContent,#addPhaseGroup,.page-tab-edit,.page-tab-x,.page-tab-input,.phase-group-menu-trigger,.phase-group-ungroup,[data-cancel-group-addition],#contentPanel input,#contentPanel select,#contentPanel textarea,#phaseMasterAssignmentBody button,#phaseMasterGroupBody button,#layoutPropertiesPanel button';
 const contentLocks=new Map();
 function restoreContentEdit(node,state){node.inert=state.inert;node.classList.remove('motion-content-disabled');if(state.aria===null)node.removeAttribute('aria-disabled');else node.setAttribute('aria-disabled',state.aria)}
 function unlockContentEdits(){for(const [node,state]of contentLocks)restoreContentEdit(node,state);contentLocks.clear()}
 function lockContentEdits(){
  // Ordinary UI refresh only; no observer or playback-frame DOM scan.
  for(const [node,state]of contentLocks)if(!node.isConnected){restoreContentEdit(node,state);contentLocks.delete(node)}
  for(const node of document.querySelectorAll(contentEdits)){if(node.closest('#sequencePlaylist'))continue;if(!contentLocks.has(node))contentLocks.set(node,{inert:node.inert,aria:node.getAttribute('aria-disabled')});node.inert=true;node.setAttribute('aria-disabled','true');node.classList.add('motion-content-disabled')}
 }
 // Selection and viewport state are transient and shared by phase and field roundtrips.
 function captureEditorView(){return {time:draft.time,picked,objectIds:[...selectedObjects],band:selectedBand,recording:recordingBand,clips:[...selectedClips],keys:[...selectedKeys.values()].map(key=>({id:key.id,time:key.frame.time})),horizontal:view.horizontal.scrollLeft,pixelsPerSecond,vertical:view.timelineScroll.scrollTop,propertiesTop:view.root.querySelector('.motion-properties-body').scrollTop}}
 function rememberEditorView(){if(active&&mountedPhaseId&&draft&&!unsupported)phaseViewStates.set(mountedPhaseId,captureEditorView())}
 function restoreEditorView(state){
  if(!state)return;
  const token=++viewRestoreToken,phaseId=mountedPhaseId,board=data;
  const band=draft.starts.find(group=>group.id===state.band),recording=draft.starts.find(group=>group.id===state.recording);if(recording)selectRecordingBand(recording);if(band)selectRecordingBand(band,{inspect:true});else if(state.picked&&rows.has(state.picked))selectObject(state.picked,{objectIds:state.objectIds});
  for(const id of state.clips||[])if(draft.starts.some(group=>group.id===id))selectedClips.add(id);updateClipSelection();
  for(const key of state.keys||[]){const frame=draft.tracks.get(key.id)?.find(frame=>frame.time===key.time),node=rows.get(key.id)?.markers.get(key.time);if(frame&&node)pickKey(key.id,frame,node,true)}
  setTime(state.time,{snap:false});
  requestAnimationFrame(()=>{if(token!==viewRestoreToken||!active||data!==board||mountedPhaseId!==phaseId)return;fit();syncTimelineScroll((state.horizontal||0)*pixelsPerSecond/(state.pixelsPerSecond||100));view.timelineScroll.scrollTop=state.vertical||0;view.root.querySelector('.motion-properties-body').scrollTop=state.propertiesTop||0;if(Number.isFinite(state.playlistTop))playlistView.list.scrollTop=state.playlistTop});
 }
 // Field editing is a temporary excursion; keep its return state out of saved data.
 function suspendForField(){
  if(!active)return null;pausePlayback();finishScrub(null,true);finishMove(null,true);cancelCoordinatePreview();
  const state={...captureEditorView(),board:data,phaseId:data.pageSequenceIds?.[data.page],phaseGroup:data.activePhaseGroup||null,scope:view.scope.value,historyTarget,playlistTop:playlistView.list.scrollTop};
  leave();return state;
 }
 function resumeFromField(state){
  if(!state||state.board!==data||!modeAvailable())return;
  const index=data.pageSequenceIds?.indexOf(state.phaseId);if(index<0)return;
  data.page=index;data.activePhaseGroup=state.phaseGroup&&data.phaseGroups?.some(group=>group.id===state.phaseGroup)?state.phaseGroup:null;
  view.scope.value=state.scope;enter({preservePhase:true});if(!active)return;
  restoreEditorView(state);historyTarget=state.historyTarget||'sequence';updateHistoryButtons();
 }
 function leave(){
  view?.clearConfirmation?.close();closePlaylistMenu();closeSpeedMenu();
  cancelCoordinatePreview();
  closeSequenceMenu();if(!active)return;

  endRowReorder();
  finishTimelineResize(true);
  pausePlayback();
  finishScrub(null,true);
  finishMove(null,true);
  rememberEditorView();mountedPhaseId=null;viewRestoreToken++;clearKeySelection();selectedObjects.clear();objectAnchor=null;selectedClips.clear();active=false;document.querySelector('.layout').classList.remove('motion-layout-active');
  document.dispatchEvent(new Event('sequence-mode-changed'));
  unlockContentEdits();if(playlistView)for(const panel of [playlistView.section,playlistView.playbackPanel]){panel.hidden=true;panel.style.setProperty('display','none','important')}
  if(layoutGridBefore){gridVisible=layoutGridBefore.visible;gridSpacing=layoutGridBefore.spacing;layoutGridBefore=null;updateGridToggle();stage.classList.toggle('grid-hidden',!gridVisible);stage.style.setProperty('--grid-step',(activeBoardShape()==='image4'&&gridSpacing===128?64:gridSpacing)+'px')}
  view.root.hidden=true;view.button.setAttribute('aria-pressed','false');view.button.title='シーケンスに切り替え';view.buttonLabel.textContent='レイアウト';
  for(const [node,inert] of locks)node.inert=inert;locks.clear();
  if(view.clearButtonState){for(const [key,value]of Object.entries(view.clearButtonState))if(value===null)view.clearButton.removeAttribute(key);else view.clearButton.setAttribute(key,value);view.clearButtonState=null}
  for(const [node,aria]of toolbarLocks){node.classList.remove('motion-toolbar-disabled');if(aria===null)node.removeAttribute('aria-disabled');else node.setAttribute('aria-disabled',aria)}toolbarLocks.clear();
  view.play.disabled=view.rewind.disabled=false;view.scale.inert=false;view.scale.removeAttribute('aria-disabled');view.root.querySelector('.motion-playhead-line-viewport').inert=false;view.clearButton.disabled=!!data.activePhaseGroup||boardReadOnly||phaseComparisonActive();unsupported=false;ownerGroup=null;
  view.preview.replaceChildren();preview=null;owner=page=null;picked=null;selectedBand=null;draft=null;activeKey=null;pickedItem=null;rows.clear();objects.clear();updateHistoryButtons();
 }
 function selectObjectRow(id,event){
  if(id===castRowId){selectObject(id);return}
  const ids=[...rows.keys()].filter(id=>id!==castRowId),next=new Set(selectedObjects);
  if(event.shiftKey&&objectAnchor!==castRowId&&rows.has(objectAnchor)){const a=ids.indexOf(objectAnchor),b=ids.indexOf(id);if(!event.ctrlKey&&!event.metaKey)next.clear();for(const value of ids.slice(Math.min(a,b),Math.max(a,b)+1))next.add(value)}
  else if(event.ctrlKey||event.metaKey){if(next.has(id))next.delete(id);else next.add(id);objectAnchor=id}
  else{next.clear();next.add(id);objectAnchor=id}
  selectObject(next.has(id)?id:[...next].at(-1)||null,{objectIds:next});
 }
 function selectObject(id,{preserveKeys=false,preserveClips=false,objectIds=null}={}){
  cancelCoordinatePreview();selectedObjects.clear();for(const value of objectIds||[id])if(value!==castRowId&&rows.has(value))selectedObjects.add(value);if(!objectIds)objectAnchor=id;
  if(!preserveClips){selectedClips.clear();updateClipSelection()}
  if(!preserveKeys)clearKeySelection();

  selectedBand=null;view.bandFields.hidden=true;
  const item=unsupported?null:current().find(object=>object.id===id&&!object.locked&&sequenceObject(object));pickedItem=item||null;picked=item?.id||(!unsupported&&id===castRowId?castRowId:null);id=picked;
  for(const row of view.rows.children){const label=row.querySelector('button'),selected=selectedObjects.has(row.dataset.id)||picked===castRowId&&row.dataset.id===castRowId;label?.setAttribute('aria-pressed',String(selected));label?.classList.toggle('selected',selected);row.classList.toggle('selected',selected)}
  view.empty.hidden=!!item;view.fields.hidden=!item;
  for(const [objectId,node]of objects)node.classList.toggle('motion-object-selected',selectedObjects.has(objectId));
  if(item){const recorded=draft.starts.find(group=>group.id===recordingBand&&group.objectId===id),motion=recorded?ensureMotion(id,recorded):motionFor(id);if(motion)draft.activeMotions.set(id,motion.id);recordingBand=motion?.startId||null;view.name.textContent=objectTitle(item);showPosition(positionAt(item));updateAppearanceControls()}
  updateClipSelection();markActiveKey();
 }
 function snapshot(){
  // Live preview shares canvas CSS; only exports need computed styles on every descendant.
  const fixedIds=new Set(current().filter(item=>item.locked).map(item=>item.id));let copy;
  if(unsupported&&data.activePhaseGroup){copy=document.createElement('div');copy.className='phase-group-overview';Bolxiv.drawGroupPreview(copy,data.phaseGroups.find(group=>group.id===data.activePhaseGroup)?.name||'フェーズグループ')}else if(!unsupported&&current().some(item=>item.visible===false)){
   // Build only missing sequence visuals with the shared object builder. Never
   // copy the whole content or rerender the live canvas to reveal hidden items.
   const temporary=[];
   try{current().forEach((item,index)=>{if(item.visible!==false||!sequenceObject(item))return;const node=createCanvasObjectVisual(item,index,[]);temporary.push(node);layer.append(node);updateObjectTileClip(item,node)});copy=cloneMotionStage()}
   finally{for(const node of temporary)node.remove()}
  }else copy=cloneMotionStage();
  Object.assign(copy.style,{position:'relative',inset:'auto',margin:'0',width:'640px',height:'640px',transform:'none',zoom:'1',display:'block',opacity:'1'});
  // SVG definitions need local references; no duplicate IDs or editable canvas nodes are retained.
  const ids=new Map();for(const node of [copy,...copy.querySelectorAll('[id]')])if(node.id){ids.set(node.id,'motion-preview-'+node.id);node.id=ids.get(node.id)}
  for(const node of [copy,...copy.querySelectorAll('*')]){
   for(const attribute of [...node.attributes]){
    let value=attribute.value.replace(/url\((['"]?)#([^'"\)]+)\1\)/g,(all,quote,id)=>ids.has(id)?'url('+quote+'#'+ids.get(id)+quote+')':all);
    if((attribute.localName==='href')&&value.startsWith('#')&&ids.has(value.slice(1)))value='#'+ids.get(value.slice(1));
    if(value!==attribute.value)node.setAttribute(attribute.name,value);
   }
   node.removeAttribute('tabindex');node.removeAttribute('contenteditable');
   // The source pane is inert; its computed interactivity must not leak into the editing clone.
   if(node instanceof HTMLElement&&!unsupported){node.inert=false;node.style.setProperty('interactivity','auto','important')}
   if(node.classList.contains('obj')){node.classList.remove('obj');node.classList.add('motion-object');node.dataset.motionObjectId=node.dataset.id;node.dataset.motionOpacityStyle=node.style.opacity;node.dataset.motionTransform=node.style.transform||'translate(-50%,-50%)';node.dataset.motionDisplay=node.dataset.motionDisplay||node.style.display||'block';node.removeAttribute('data-id');objects.set(node.dataset.motionObjectId,node);if(fixedIds.has(node.dataset.motionObjectId))node.classList.add('motion-object-fixed')}
   if(node instanceof HTMLImageElement)node.draggable=false;
  }
  view.connectionLookup=new Map(current().map(item=>[item.id,item]));view.connectedFollowers=current().filter(item=>supportsCenterFollow(item)&&item.followTargetId&&objects.has(item.id));view.connectedLines=current().filter(item=>item.type==='segment'&&item.lineConnections&&objects.has(item.id));
  copy.inert=unsupported;view.preview.replaceChildren(copy);view.preview.inert=unsupported;preview=copy;installCastPreview();fit();
 }
 function cloneMotionStage(){
  const copy=stage.cloneNode(true),style=getComputedStyle(stage);
  // Live CSS supplies layout. Only inherited/contextual stage appearance needs
  // resolving here; the export helper reads every used dimension and forces layout.
  for(const key of ['color','background-color','background-image','background-size','background-position','background-repeat','background-origin','background-clip','border-color','border-style','border-width','border-radius','box-shadow'])copy.style.setProperty(key,style.getPropertyValue(key));
  // A resolved stage text-fill would override every child's own text color.
  copy.style.setProperty('-webkit-text-fill-color','currentColor');
  copy.querySelectorAll('#objectControls,.selection-marquee,.guide-selection-controls,.guide-editor-overlay').forEach(node=>node.remove());
  copy.querySelector('#objects')?.classList.add('motion-objects');
  const sources=new Map([...layer.children].map(node=>[node.dataset.id,node]));
  const excluded=new Set(unsupported?[]:current().filter(item=>!sequenceObject(item)).map(item=>item.id));
  for(const node of copy.querySelectorAll('.obj'))if(excluded.has(node.dataset.id))node.remove();
  for(const node of copy.querySelectorAll('.obj')){const source=sources.get(node.dataset.id);if(source){const style=getComputedStyle(source);node.dataset.motionDisplay=style.display;node.dataset.motionOpacity=style.opacity}}
  for(const node of copy.querySelectorAll('.selected,.selected-many,.has-selection-controls,.group-member-selected'))node.classList.remove('selected','selected-many','has-selection-controls','group-member-selected');
  return copy;
 }
 function sizeTimeline(){
  if(!active||!view)return;
  const style=getComputedStyle(view.root),inner=view.root.clientHeight-parseFloat(style.paddingTop)-parseFloat(style.paddingBottom),max=Math.max(120,inner-160-2*parseFloat(style.rowGap)-view.resize.offsetHeight),min=120;
  const standard=view.timelineHeader.previousElementSibling.offsetHeight+252+2+view.root.querySelector('.motion-horizontal-scroll').offsetHeight;
  const height=Math.round(Math.max(min,Math.min(max,preferredTimelineHeight??standard)));
  if(view.root.style.getPropertyValue('--motion-timeline-height')!==height+'px')view.root.style.setProperty('--motion-timeline-height',height+'px');
  view.resize.setAttribute('aria-valuemin',String(min));view.resize.setAttribute('aria-valuemax',String(Math.floor(max)));view.resize.setAttribute('aria-valuenow',String(height));
 }
 function finishTimelineResize(cancel=false){
  const gesture=timelineResize;if(!gesture)return;timelineResize=null;
  if(cancel)preferredTimelineHeight=gesture.preferred;
  else rememberViewSetting('motionTimelineHeight',preferredTimelineHeight);
  view.resize.classList.remove('resizing');
  if(view.resize.hasPointerCapture(gesture.id))view.resize.releasePointerCapture(gesture.id);
  sizeTimeline();
 }
 function fit(){
  if(!active)return;
  const scroller=view.root.querySelector('.motion-timeline-scroll'),horizontal=view.root.querySelector('.motion-horizontal-scroll'),gutter=horizontal.offsetHeight+'px';
  if(view.root.style.getPropertyValue('--motion-scrollbar-height')!==gutter)view.root.style.setProperty('--motion-scrollbar-height',gutter);
  sizeTimeline();
  const verticalGutter=(scroller.offsetWidth-scroller.clientWidth)+'px';
  if(view.root.style.getPropertyValue('--motion-vertical-scrollbar')!==verticalGutter)view.root.style.setProperty('--motion-vertical-scrollbar',verticalGutter);
  view.playbackViewportWidth=Math.max(1,scroller.clientWidth-178);view.horizontalWidth=horizontal.clientWidth;
  const visibleTimeWidth=Math.max(1,scroller.clientWidth-162)+'px';
  if(view.root.style.getPropertyValue('--motion-visible-time-width')!==visibleTimeWidth)view.root.style.setProperty('--motion-visible-time-width',visibleTimeWidth);
  syncTimelineExtent();
  if(!preview)return;
  const scale=Math.max(.05,Math.min((view.viewport.clientWidth-24)/640,(view.viewport.clientHeight-24)/640,1));
  view.preview.style.width=view.preview.style.height=640*scale+'px';preview.style.transformOrigin='0 0';preview.style.transform='scale('+scale+')';
 }
 function appendTimelineRow(id,title,item=null){
  const row=document.createElement('div');row.className='motion-track-row';row.dataset.id=id;
   const button=document.createElement('button');button.type='button';button.className='motion-track-label';configureListRow(button);const icon=document.createElement(item?'img':'span');icon.className='motion-object-icon'+(item?'':' motion-cast-icon');if(item){icon.draggable=false;icon.src=layerObjectIcon(item);icon.alt=''}else icon.setAttribute('aria-hidden','true');const label=document.createElement('span');label.textContent=title;button.append(icon,label);button.title=label.textContent;button.setAttribute('aria-pressed','false');
   if(item)bindRowReorder(button,id);
   button.onclick=event=>selectObjectRow(id,event);const track=document.createElement('div');track.className='motion-track';track.setAttribute('aria-label',button.textContent+'の時間軸');track.onpointerdown=event=>{if(event.target.closest('.motion-keyframe,.motion-row-clip'))return;selectObject(id);chooseTime(event,track)};const trackViewport=document.createElement('div');trackViewport.className='motion-track-viewport';trackViewport.append(track);row.append(button,trackViewport);view.rows.append(row);rows.set(id,{id,track,label:title,markers:new Map()});
 }
 function refresh(){
  if(active){lockContentEdits();renderPlaylist()}
  const enabled=modeAvailable();view.button.hidden=!desktop.matches;view.separator.hidden=!desktop.matches;view.button.disabled=!enabled;if(storageFailure)view.button.title='シーケンスの保存先を読み込めません。再読み込みしてください';
  if(!enabled){leave();return}
  if(!active)return;
  const nextGroup=data.activePhaseGroup||null,nextUnsupported=!targetSupported();
  if(owner===data&&page===current()&&ownerGroup===nextGroup&&unsupported===nextUnsupported){if(preview){preview.classList.toggle('grid-hidden',!gridVisible);const step=stage.style.getPropertyValue('--grid-step');if(preview.style.getPropertyValue('--grid-step')!==step)preview.style.setProperty('--grid-step',step)}return;}
  const nextPhaseId=playlistSelected()?data.pageSequenceIds?.[data.page]:null,phaseChanged=mountedPhaseId!==nextPhaseId;viewRestoreToken++;
  view.clearConfirmation.close();closeSequenceMenu();pausePlayback();finishScrub(null,true);finishMove(null,true);if(phaseChanged)rememberEditorView();mountedPhaseId=nextPhaseId;clearKeySelection();selectedObjects.clear();objectAnchor=null;selectedClips.clear();recordingBand=selectedBand=null;view.root.style.removeProperty('--motion-cursor-color');owner=data;page=current();ownerGroup=nextGroup;unsupported=nextUnsupported;picked=null;activeKey=null;pickedItem=null;rows.clear();objects.clear();
  view.play.disabled=view.rewind.disabled=unsupported;view.scale.inert=unsupported;view.scale.setAttribute('aria-disabled',String(unsupported));view.root.querySelector('.motion-playhead-line-viewport').inert=unsupported;view.clearButton.disabled=unsupported;
  if(unsupported){timelineDurationMs=10000;syncTimelineExtent();draft={time:0,bases:new Map(),tracks:new Map(),starts:[],motions:new Map(),activeMotions:new Map()};view.rows.replaceChildren();reportStartError();renderStarts();selectObject(null);if(playlistSelected())snapshot();else{view.preview.replaceChildren();preview=null}setTime(0,{snap:false});fit();syncTimelineScroll(0);updateHistoryButtons();return}
  const sequenceId=data.pageSequenceIds[data.page];draft=drafts.get(sequenceId);
  if(!draft){try{draft=storedSequences.has(sequenceId)?decodeDraft(storedSequences.get(sequenceId)):{time:0,bases:new Map(),tracks:new Map(),starts:[],motions:new Map(),activeMotions:new Map()};drafts.set(sequenceId,draft)}catch(error){storageFailure=error;leave();view.button.disabled=true;view.button.title=error.message;reportStorageFailure(error);return}}
  timelineDurationMs=timelineExtentForClips();syncTimelineExtent();
  recordingBand=null;view.root.style.removeProperty('--motion-cursor-color');
  const ids=new Set(current().map(item=>item.id)),missing=new Set();let pruned=false;for(const map of [draft.tracks,draft.bases,draft.motions,draft.activeMotions])for(const id of map.keys())if(!ids.has(id))missing.add(id);for(const clip of draft.starts)if(!castClip(clip)&&clip.objectId&&!ids.has(clip.objectId))missing.add(clip.objectId);archiveRemovedObjects(sequenceId,draft,missing);for(const id of missing){for(const map of [draft.tracks,draft.bases,draft.motions,draft.activeMotions])map.delete(id);pruned=true}
  const keptStarts=draft.starts.filter(group=>castClip(group)||!group.objectId||ids.has(group.objectId));if(keptStarts.length!==draft.starts.length){draft.starts=keptStarts;pruned=true}
  normalizeClipGroups();
  const front=layoutRowOrder();
  if(draft.order){const seen=new Set(draft.order.filter(id=>ids.has(id))),next=[...seen,...front.filter(id=>!seen.has(id))];if(next.length!==draft.order.length||next.some((id,i)=>id!==draft.order[i])){draft.order=next;pruned=true}}
  view.rows.replaceChildren();
  reportStartError();
  const items=new Map(current().map(item=>[item.id,item])),editable=(draft.order||front).map(id=>items.get(id)).filter(item=>sequenceObject(item)&&!item.locked);
  for(const item of editable)if(!draft.motions.has(item.id))draft.motions.set(item.id,[]);
  appendTimelineRow(castRowId,'キャストバー');
  for(const item of editable){
   appendTimelineRow(item.id,objectTitle(item),item);
   for(const frame of draft.tracks.get(item.id)||[])renderMarker(item.id,frame.time);
  }
  renderStarts();selectObject(null);snapshot();if(phaseChanged&&!skipPhaseRestore)restoreEditorView(phaseViewStates.get(nextPhaseId)||{time:draft.time});else{setTime(draft.time,{snap:false});if(phaseChanged){syncTimelineScroll(0);view.timelineScroll.scrollTop=0;view.root.querySelector('.motion-properties-body').scrollTop=0}}
  if(pruned)sequenceHistories.delete(draft);sequenceHistory();updateHistoryButtons();if(pruned||draft.migrated){draft.migrated=false;persistDraft()}
 }
 function enter({preservePhase=false}={}){
  if(!modeAvailable())return;historyTarget='sequence';
  closeObjectContextMenu();closeColorPopovers();document.dispatchEvent(new Event('menu-context-changing'));
  layoutGridBefore={visible:gridVisible,spacing:gridSpacing};const saved=viewSettings.sequenceGrid;
  gridVisible=typeof saved?.visible==='boolean'?saved.visible:true;gridSpacing=[8,16,32,64,128].includes(saved?.spacing)?saved.spacing:32;updateGridToggle();stage.classList.toggle('grid-hidden',!gridVisible);stage.style.setProperty('--grid-step',gridSpacing+'px');
  active=true;for(const panel of [playlistView.section,playlistView.playbackPanel]){panel.hidden=false;panel.style.removeProperty('display')}const first=playlistIds()[0];if(!preservePhase&&!playlistSelected()&&first){data.activePhaseGroup=null;data.page=data.pageSequenceIds.indexOf(first);selectedIds=[];selected=null;render()}view.root.hidden=false;view.button.setAttribute('aria-pressed','true');view.button.title='レイアウトに戻る';view.buttonLabel.textContent='シーケンス';
  document.querySelector('.layout').classList.add('motion-layout-active');
  document.dispatchEvent(new Event('sequence-mode-changed'));
  for(const node of [view.source,document.getElementById('toggleObjectList')])lock(node);
  for(const node of view.button.parentElement.querySelectorAll('button:not(#motionToggle):not(#gridToggle):not(#clearBtn)')){lock(node);toolbarLocks.set(node,node.getAttribute('aria-disabled'));node.setAttribute('aria-disabled','true');node.classList.add('motion-toolbar-disabled')}
  view.clearButtonState={title:view.clearButton.getAttribute('title'),'aria-label':view.clearButton.getAttribute('aria-label')};view.clearButton.title='表示中フェーズのタイムラインをすべて削除';view.clearButton.setAttribute('aria-label',view.clearButton.title);
  owner=page=null;refresh();
 }
 function install(){
  if(view||!desktop.matches)return;
  const source=document.getElementById('objectLayerPanel'),heading=document.querySelector('.right>.layer-group>.board-title-row'),toolbar=heading.querySelector('.board-display-toolbar'),clear=document.getElementById('clearBtn');
  const button=document.createElement('button');button.id='motionToggle';button.type='button';button.className='board-grid-toggle';button.title='シーケンスに切り替え';button.setAttribute('aria-label','レイアウトとシーケンスを切り替え');button.setAttribute('aria-pressed','false');button.setAttribute('aria-controls','motionWorkspace');
  button.innerHTML='<svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 4h2v2H3zM3 10h2v2H3zM8 5h9M8 11h3M12 9l5 4-5 4Z"/></svg>';
  const separator=document.createElement('span');separator.className='board-toolbar-separator motion-entry-separator';separator.setAttribute('aria-hidden','true');toolbar.insertBefore(button,clear);toolbar.insertBefore(separator,clear);
  const buttonLabel=document.createElement('span');buttonLabel.textContent='レイアウト';button.append(buttonLabel);
  const root=document.createElement('section');root.id='motionWorkspace';root.className='motion-workspace';root.hidden=true;root.setAttribute('aria-label','シーケンス編集');
  root.innerHTML='<div class="motion-canvas-area"><div class="motion-canvas-viewport"><div class="motion-preview"></div></div><div class="motion-navigation-slot"></div><div class="motion-sidebar"><section class="motion-properties motion-card property-control-surface workspace-theme-ui workspace-theme-properties workspace-theme-scroll"><h3>キーフレームプロパティ</h3><div class="motion-properties-body"><p class="hint motion-empty">タイムラインからクリップまたはオブジェクトを選択してください。</p><div class="motion-fields" hidden><strong class="motion-object-name"></strong><label>時刻（秒）<input data-motion-time type="number" min="0" max="300" step="0.1" value="0" disabled title="選択したキーフレームの時刻（複数選択時はまとめて移動）"></label><div class="field coordinate-fields motion-position-fields"></div><label class="motion-visibility">表示<select data-motion-visible>'+appearanceOptionsMarkup()+'</select></label></div><p class="hint">追加ボタンをオブジェクトの時間軸へドラッグすると、1秒のクリップを作成できます。クリップはゴミ箱へドラッグして削除します。</p><p class="hint">位置や表示を変更するとキーフレーム（◆）が作成され、クリップと一緒に移動します。</p><p class="hint">シーケンスはブラウザー内に自動保存します。JSON書き出し・Google Drive同期は未対応です。</p></div></section></div></div><div class="motion-bottom"><div class="motion-playback"><div class="motion-playback-buttons"><button type="button" class="btn canvas-navigation-action" data-motion-rewind title="先頭へ戻る" aria-label="先頭へ戻る"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 3h2v14H3zM16 3v14L6 10z"/></svg></button><button type="button" class="btn canvas-navigation-action" data-motion-play title="再生" aria-label="再生" aria-pressed="false">'+playbackButtonMarkup(false)+'</button><button type="button" class="btn canvas-navigation-action" data-motion-speed title="再生速度" aria-label="再生速度" aria-haspopup="menu" aria-controls="motionSpeedMenu" aria-expanded="false">1×</button><select class="property-select-control" data-motion-scope aria-label="再生範囲" title="再生範囲"><option value="phase">このフェーズ</option><option value="playlist">プレイリスト</option><option value="group">このグループ</option></select></div><input data-motion-seek type="range" min="0" max="0" step="100" value="0" aria-label="再生位置" title="ドラッグして再生位置を変更"><output aria-label="再生位置と全体の長さ">0.0 / 0.0 秒</output></div><section class="motion-timeline motion-card"><h3><span class="motion-timeline-caption">タイムライン</span><span class="motion-time-scale" aria-label="タイムルーラー" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="10" aria-valuenow="0"><span>0秒</span><span>2秒</span><span>4秒</span><span>6秒</span><span>8秒</span><span>10秒</span><span class="motion-playhead" aria-hidden="true" title="ドラッグして再生位置を変更"></span></span></h3><div class="motion-timeline-scroll"><div class="motion-track-rows motion-object-list"></div><p class="hint motion-timeline-hint" hidden></p></div></section></div>';
  const resize=document.createElement('div');resize.className='pane-height-resize motion-timeline-resize';resize.tabIndex=0;resize.setAttribute('role','separator');resize.setAttribute('aria-orientation','horizontal');resize.setAttribute('aria-label','時間軸とキャンバスの高さ調整');resize.title='ドラッグまたは上下キーで高さ調整';root.querySelector('.motion-bottom').before(resize);
  const timeline=root.querySelector('.motion-timeline'),timelineScroll=timeline.querySelector('.motion-timeline-scroll');timeline.append(timeline.querySelector('.motion-timeline-hint'));
  const timelineTitle=timeline.querySelector('h3');timelineTitle.classList.add('motion-timeline-title');const ruler=timelineTitle.querySelector('.motion-time-scale'),rulerContent=document.createElement('div'),rulerSpacer=document.createElement('span');rulerContent.className='motion-ruler-content';rulerSpacer.className='motion-ruler-spacer';rulerSpacer.setAttribute('aria-hidden','true');rulerContent.append(rulerSpacer,ruler);const timelineHeader=document.createElement('div');timelineHeader.className='motion-timeline-header';timelineHeader.append(rulerContent);timelineTitle.after(timelineHeader);
  const startActions=document.createElement('div');startActions.className='motion-clip-tools workspace-theme-properties';startActions.setAttribute('aria-label','クリップの追加・削除');timelineTitle.append(startActions);
  const startError=document.createElement('p');startError.className='motion-start-error hint';startError.setAttribute('role','status');root.querySelector('.motion-properties-body').append(startError);
  const horizontal=document.createElement('div');horizontal.className='motion-horizontal-scroll';horizontal.setAttribute('aria-label','時間軸の横スクロール');horizontal.innerHTML='<div></div>';timeline.append(horizontal);
  timeline.dataset.atStart='true';
  for(const scroller of [timelineScroll,horizontal,timelineHeader])scroller.addEventListener('scroll',()=>syncTimelineScroll(scroller.scrollLeft),{passive:true});
  const scale= root.querySelector('.motion-time-scale');
  scale.querySelectorAll('span:not(.motion-playhead)').forEach(tick=>tick.remove());
  for(let time=0;time<=10000;time+=1000){const tick=document.createElement('span');tick.dataset.rulerTime=String(time);tick.textContent=(time/1000)+'秒';if(time===10000)tick.className='motion-last-tick';placeMarker(tick,time);scale.insertBefore(tick,scale.querySelector('.motion-playhead'))}
  const headLineViewport=document.createElement('div');headLineViewport.className='motion-playhead-line-viewport';headLineViewport.setAttribute('aria-hidden','true');headLineViewport.innerHTML='<div class="motion-playhead-line-track"><span class="motion-playhead-line"></span></div>';timeline.append(headLineViewport);headLineViewport.querySelector('.motion-playhead-line').onpointerdown=event=>{const key=keyAtPointer(event),clip=document.elementsFromPoint(event.clientX,event.clientY).map(node=>node.closest?.('.motion-row-clip')).find(node=>node&&view.rows.contains(node));if(key)key.onpointerdown(event);else if(clip)clip.onpointerdown(event);else chooseTime(event,scale)};
  const headLine=headLineViewport.querySelector('.motion-playhead-line');headLine.onpointermove=event=>{if(!timeDrag)headLine.style.cursor=keyAtPointer(event)||document.elementsFromPoint(event.clientX,event.clientY).some(node=>node.closest?.('.motion-row-clip'))?'grab':''};headLine.onpointerleave=()=>headLine.style.removeProperty('cursor');
  source.before(root);
  installPlaylist();
  view={root,source,button,separator,buttonLabel,horizontal,timelineScroll,timelineHeader,propertiesTitle:root.querySelector('.motion-properties h3'),play:root.querySelector('[data-motion-play]'),rewind:root.querySelector('[data-motion-rewind]'),scale:root.querySelector('.motion-time-scale'),elapsed:root.querySelector('.motion-playback output'),timeInput:root.querySelector('[data-motion-time]'),navigationSlot:root.querySelector('.motion-navigation-slot'),preview:root.querySelector('.motion-preview'),viewport:root.querySelector('.motion-canvas-viewport'),rows:root.querySelector('.motion-track-rows'),timelineHint:root.querySelector('.motion-timeline-hint'),empty:root.querySelector('.motion-empty'),fields:root.querySelector('.motion-fields'),name:root.querySelector('.motion-object-name'),visible:root.querySelector('[data-motion-visible]')};
  // Move the existing control DOM once; references and playback handlers stay shared.
  const {section:playbackPanel,box:playbackBody}=createStaticPanel({id:'sequencePlaybackPanel',title:'プレイコントロール',titleId:'sequencePlaybackTitle',bodyId:'sequencePlaybackBody'});
  playbackPanel.classList.add('sequence-playback-panel','workspace-theme-ui');playbackPanel.hidden=true;playbackPanel.style.setProperty('display','none','important');
  playbackPanel.classList.remove('page-controls','static-phase-list-panel');playbackPanel.classList.add('motion-card');const playbackTitle=document.createElement('h3');playbackTitle.id='sequencePlaybackTitle';const playbackCaption=document.createElement('span');playbackCaption.textContent='プレイコントロール';playbackTitle.append(playbackCaption,view.elapsed);view.elapsed.setAttribute('aria-label','現在のフェーズの再生位置と長さ');playbackPanel.firstElementChild.replaceWith(playbackTitle);
  playbackBody.append(root.querySelector('.motion-playback'));const sidebar=root.querySelector('.motion-sidebar');root.append(sidebar);sidebar.prepend(playbackPanel);window.Bolxiv.workspaceBackground?.refreshScopes(playbackPanel);playlistView.playbackPanel=playbackPanel;
  for(const axis of ['x','y']){const control=createPropertyNumberField({label:axis.toUpperCase()+'座標',rangeId:'motionPosition'+axis.toUpperCase(),numberId:'motionPosition'+axis.toUpperCase()+'Spin',valueId:'motionPosition'+axis.toUpperCase()+'Value',value:0,unit:' px',min:0,max:640,step:1,className:'motion-position-axis',linkLabel:true});view.fields.querySelector('.motion-position-fields').append(control.field);control.number.setAttribute('data-motion-'+axis,'');control.range.setAttribute('data-motion-'+axis+'-range','');view[axis]=control.number;view[axis+'Range']=control.range;view[axis+'Value']=control.value;control.number.disabled=control.range.disabled=true;
   bindPropertyEditSession([control.range],{onInput:input=>previewCoordinate(axis,input),onFinish:finishCoordinatePreview,onCancel:cancelCoordinatePreview,keyboard:true});}
  view.clearButton=clear;view.clearConfirmation=createConfirmationView({id:'motionClearTimelineDialog',messageId:'motionClearTimelineMessage',cancelId:'motionClearTimelineCancel',confirmId:'motionClearTimelineConfirm',autofocus:true,captureEscape:true,onConfirm:clearTimeline});
  clear.addEventListener('click',event=>{if(!active)return;event.preventDefault();event.stopImmediatePropagation();requestClearTimeline()},true);
  button.onclick=()=>active?leave():enter();
  Object.assign(view,{startActions,clipToolsRow:timelineTitle,startError,startControls:[],startButtons:new Map()});
  const bandFields=document.createElement('div');bandFields.className='motion-band-fields';bandFields.hidden=true;bandFields.innerHTML='<label>名前<input type="text" maxlength="80" data-motion-band-name></label><div class="motion-coordinates"><label>開始（秒）<input type="number" min="0" max="300" step="0.1" data-motion-band-start></label><label>終了（秒）<input type="number" min="0" max="300" step="0.1" data-motion-band-end></label></div>';view.fields.after(bandFields);
  const groupColorRow=document.createElement('div');groupColorRow.className='motion-group-color';groupColorRow.hidden=true;groupColorRow.innerHTML='<label>グループ色</label><div class="motion-coordinates motion-group-color-controls"><div data-motion-group-color></div><button type="button" class="btn" data-motion-group-color-reset>標準に戻す</button></div>';bandFields.append(groupColorRow);view.groupColorRow=groupColorRow;view.groupColor=groupColorRow.querySelector('[data-motion-group-color]');view.groupColorReset=groupColorRow.querySelector('[data-motion-group-color-reset]');view.groupColorReset.onclick=()=>setClipGroupColor(null);
  Object.assign(view,{bandFields,bandName:bandFields.querySelector('[data-motion-band-name]'),bandStart:bandFields.querySelector('[data-motion-band-start]'),bandEnd:bandFields.querySelector('[data-motion-band-end]')});
  const castPositionRow=document.createElement('label');castPositionRow.className='property-control-label motion-cast-position';castPositionRow.hidden=true;castPositionRow.innerHTML='表示位置<select class="property-select-control" data-motion-cast-position><option value="mixed" disabled hidden>混在</option><option value="top">上</option><option value="middle">中央</option><option value="bottom">下</option></select>';bandFields.append(castPositionRow);view.castPositionRow=castPositionRow;view.castPosition=castPositionRow.querySelector('select');view.castPosition.onchange=changeCastPosition;
  const appearanceFields=document.createElement('div');appearanceFields.className='motion-appearance';appearanceFields.hidden=true;appearanceFields.innerHTML='<label>所要時間（秒）<input data-motion-appearance-duration type="number"></label>';view.visible.closest('label').after(appearanceFields);
  Object.assign(view,{appearanceFields,appearanceDuration:appearanceFields.querySelector('input'),appearanceDurationRow:appearanceFields.querySelector('label')});for(const [name,value]of Object.entries({min:appearanceDurationParameter.min,max:appearanceDurationParameter.max,step:appearanceDurationParameter.step,value:appearanceDurationParameter.defaultValue}))view.appearanceDuration[name]=String(value/1000);view.appearanceDuration.onchange=changeVisibility;
  root.querySelectorAll('.motion-properties label').forEach(label=>label.classList.add('property-control-label'));
  view.bandName.onchange=()=>changeBandProperty('name');view.bandStart.onchange=()=>changeBandProperty('start');view.bandEnd.onchange=()=>changeBandProperty('end');
  view.resize=resize;preferredTimelineHeight=Number.isFinite(viewSettings.motionTimelineHeight)?viewSettings.motionTimelineHeight:null;
  resize.onpointerdown=event=>{if(!active||event.button!==0||pointerDrag||timeDrag||timelineResize)return;event.preventDefault();event.stopPropagation();pausePlayback();resize.focus({preventScroll:true});timelineResize={id:event.pointerId,y:event.clientY,height:root.querySelector('.motion-bottom').getBoundingClientRect().height,preferred:preferredTimelineHeight};resize.setPointerCapture(event.pointerId);resize.classList.add('resizing')};
  resize.onpointermove=event=>{if(!timelineResize||event.pointerId!==timelineResize.id)return;event.preventDefault();preferredTimelineHeight=timelineResize.height+timelineResize.y-event.clientY;sizeTimeline();preferredTimelineHeight=Number(resize.getAttribute('aria-valuenow'))};
  resize.onpointerup=event=>{if(timelineResize?.id===event.pointerId)finishTimelineResize()};
  for(const type of ['pointercancel','lostpointercapture'])resize.addEventListener(type,event=>{if(timelineResize?.id===event.pointerId)finishTimelineResize(true)});
  resize.onkeydown=event=>{if(event.key==='Escape'){if(timelineResize){event.preventDefault();finishTimelineResize(true)}return}if(!active||timelineResize||pointerDrag||timeDrag||!['ArrowUp','ArrowDown','Home','End'].includes(event.key))return;event.preventDefault();pausePlayback();preferredTimelineHeight=event.key==='Home'?Number(resize.getAttribute('aria-valuemin')):event.key==='End'?Number(resize.getAttribute('aria-valuemax')):Number(resize.getAttribute('aria-valuenow'))+(event.key==='ArrowUp'?1:-1)*(event.shiftKey?30:10);sizeTimeline();preferredTimelineHeight=Number(resize.getAttribute('aria-valuenow'));rememberViewSetting('motionTimelineHeight',preferredTimelineHeight)};
  for(const [input,commit]of [[view.timeInput,changeKeyTime],[view.x,()=>changePositionProperty('x')],[view.y,()=>changePositionProperty('y')]]){
   let context=null;input.addEventListener('focus',()=>context={board:data,page:current(),id:picked,time:draft.time});
   bindPropertyTextCommit(input,{onCommit:()=>{if(active&&context?.board===data&&context.page===current()&&context.id===picked&&context.time===draft.time&&!input.disabled){commit();context.time=draft.time}else if(active)setTime(draft.time,{snap:false})}});
  }
  view.visible.onchange=changeVisibility;
  installSequenceMenu();
  view.scope=root.querySelector('[data-motion-scope]');view.seek=root.querySelector('[data-motion-seek]');const seekContainer=document.createElement('div');seekContainer.className='motion-seek-container';view.seek.before(seekContainer);view.seekBoundaries=document.createElement('div');view.seekBoundaries.className='motion-seek-boundaries';view.seekBoundaries.setAttribute('aria-hidden','true');seekContainer.append(view.seek,view.seekBoundaries);view.scope.value=['playlist','group'].includes(viewSettings.motionPlaybackScope)?viewSettings.motionPlaybackScope:'phase';
  installPlaybackSpeed();installTimelineZoom();
  view.scope.onchange=()=>{pausePlayback();rememberViewSetting('motionPlaybackScope',view.scope.value);syncPlaybackPosition()};view.seek.oninput=()=>seekPlayback(view.seek.value);
  view.play.onclick=()=>play();view.rewind.onclick=()=>{finishScrub(null);finishMove(null,true);const first=playbackRange()[0];if(first)visitPlaybackPhase(first,0);else setTime(0);syncTimelineScroll(0)};
  view.scale.onpointerdown=event=>{chooseTime(event,view.scale);view.scale.focus({preventScroll:true})};
  view.scale.onkeydown=event=>{const change=event.key==='ArrowLeft'?-stepMs:event.key==='ArrowRight'?stepMs:null;if(change!==null||['Home','End'].includes(event.key)){event.preventDefault();event.stopPropagation();setTime(event.key==='Home'?0:event.key==='End'?timelineDurationMs:draft.time+change)}};
  view.root.addEventListener('pointermove',scrubPointer,true);
  view.root.addEventListener('pointerup',event=>{if(timeDrag&&event.pointerId===timeDrag.pointerId){event.preventDefault();event.stopPropagation();finishScrub(event)}},true);
  for(const type of ['pointercancel','lostpointercapture'])view.root.addEventListener(type,event=>finishScrub(event,true),true);
  view.preview.addEventListener('pointerdown',startMove,true);view.preview.addEventListener('pointermove',movePointer,true);
  view.preview.addEventListener('dragover',moveFromList,true);
  view.preview.addEventListener('drop',event=>{if(!moveFromList(event))return;finishMove(null);endRowReorder();markActiveKey()},true);
  view.preview.addEventListener('dragleave',event=>{if(!pointerDrag?.fromList||view.preview.contains(event.relatedTarget))return;const r=pointerDrag.bounds;if(!event.relatedTarget&&event.clientX>=r.left&&event.clientX<=r.right&&event.clientY>=r.top&&event.clientY<=r.bottom)return;finishMove(null,true);view.preview.classList.remove('motion-list-drop-target');markActiveKey()},true);
  view.preview.addEventListener('pointerup',event=>{if(pointerDrag){event.preventDefault();event.stopPropagation();finishMove(event)}});
  for(const type of ['pointercancel','lostpointercapture'])view.preview.addEventListener(type,event=>finishMove(event,true));
  view.preview.addEventListener('dragstart',event=>event.preventDefault());view.preview.addEventListener('contextmenu',event=>event.preventDefault());
  window.addEventListener('blur',()=>{endRowReorder();finishTimelineResize(true);pausePlayback();finishScrub(null,true);if(pointerDrag)finishMove(null,true)});
  document.addEventListener('visibilitychange',()=>{if(document.hidden){endRowReorder();finishTimelineResize(true);pausePlayback();finishScrub(null,true);finishMove(null,true)}});
  let lastViewportWidth=view.viewport.clientWidth;
  new ResizeObserver(()=>{const width=view.viewport.clientWidth;if(width!==lastViewportWidth){finishScrub(null,true);lastViewportWidth=width}if(pointerDrag)finishMove(null,true);if(active)fit()}).observe(view.viewport);
  document.addEventListener('board-view-mode-changed',()=>{leave();scheduleRefresh()});document.addEventListener('menu-context-changing',event=>{if(active&&event.detail?.source!=='sequence')leave()});
  for(const type of ['pointerdown','focusin'])document.addEventListener(type,event=>{if(!active||!(event.target instanceof Element))return;const node=event.target;if(node.closest('#sequencePlaylist,#sequencePlaylistAddMenu'))setHistoryTarget('playlist');else if(node.closest('#motionWorkspace')&&!node.closest('#sequencePlaybackPanel'))setHistoryTarget('sequence')},true);
  // The prototype cannot execute normal object editing through a retained canvas selection.
  window.addEventListener('keydown',event=>{if(!active)return;if(view.timelineZoomMenu&&!view.timelineZoomMenu.hidden&&event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();closeTimelineZoomMenu();view.timelineZoomValue.focus({preventScroll:true});return}if(view.speedMenu&&!view.speedMenu.hidden&&event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();closeSpeedMenu();view.speed.focus({preventScroll:true});return}if(event.key==='Escape'&&(pointerDrag||timeDrag)){finishScrub(null,true);finishMove(null,true);event.preventDefault();event.stopImmediatePropagation();return}if(event.target.closest?.('input,textarea,select,[contenteditable="true"]'))return;if((event.ctrlKey||event.metaKey)&&['z','y'].includes(event.key.toLowerCase())){event.preventDefault();event.stopImmediatePropagation();motionHistory(event.key.toLowerCase()==='y'||event.shiftKey);return}if(event.target.closest?.('#contentPanel'))return;if(event.key==='Escape'&&(pointerDrag||timeDrag)){finishScrub(null,true);finishMove(null,true);event.preventDefault();event.stopImmediatePropagation();return}if(event.key==='Escape'&&selectedKeys.size){clearKeySelection();markActiveKey();event.preventDefault();event.stopImmediatePropagation();return}if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='g'){event.preventDefault();event.stopImmediatePropagation();groupClips(event.shiftKey);return}if(event.key==='F2'&&selectedBand){event.preventDefault();event.stopImmediatePropagation();renameClip();return}if(event.key==='Delete'){if(selectedBand)deleteBand();else deleteKey();event.preventDefault();event.stopImmediatePropagation();return}if(['Backspace','F2'].includes(event.key)||(event.ctrlKey||event.metaKey)&&['v','x','d','z','y','g'].includes(event.key.toLowerCase())){event.preventDefault();event.stopImmediatePropagation()}},true);
  // Keep navigation and pane disclosure live, but block row editing and reordering
  // before their delegated handlers can change ordinary content data.
  for(const type of ['pointerdown','click','dblclick','contextmenu','dragstart','dragover','drop','input','change','keydown'])window.addEventListener(type,event=>{
   if(!active||!(event.target instanceof Element))return;
   const target=event.target;if(target.closest('#sequencePlaylist,#sequencePlaylistAddMenu'))return;const inContent=target.closest('#contentPanel,#contentOptions');
   if(target.closest(contentEdits)||inContent&&['dblclick','contextmenu','dragstart','dragover','drop'].includes(type)||inContent&&type==='keydown'&&(['Delete','Backspace','F2','ContextMenu'].includes(event.key)||event.shiftKey&&event.key==='F10'||(event.ctrlKey||event.metaKey)&&['x','v','d','z','y'].includes(event.key.toLowerCase()))){event.preventDefault();event.stopImmediatePropagation()}
  },true);
  refresh();
 }
 desktop.addEventListener('change',()=>{if(!desktop.matches){leave();if(view){view.button.hidden=true;view.separator.hidden=true}}else{install();scheduleRefresh()}});
 window.addEventListener('beforeunload',event=>{flushSequences();if(pendingSequences.size||storageWorker){event.preventDefault();event.returnValue=''}});
 window.addEventListener('blur',()=>flushSequences());document.addEventListener('visibilitychange',()=>{if(document.hidden)flushSequences()});
 window.Bolxiv.motion={layoutHistoryState,restoreLayoutHistory,prepareObjectPositionSwap,applyObjectPositionSwap,suspendForField,resumeFromField,transferPlaylistHistory,restoreLayoutObjects,get historyLabel(){return historyTarget==='playlist'?'プレイリスト':'シーケンス'},navigationIndex(step){if(!active)return undefined;const ids=playlistIds(),at=ids.indexOf(data.pageSequenceIds[data.page]),id=ids[at+step];return id?data.pageSequenceIds.indexOf(id):step<0?-1:data.pages.length},setClipGroupColor,scheduleRefresh,leave,history:motionHistory,get canUndo(){return historyTarget==='playlist'?playlistCanHistory(false):!!sequenceCanHistory(false)},get canRedo(){return historyTarget==='playlist'?playlistCanHistory(true):!!sequenceCanHistory(true)},get active(){return active},get navigationHost(){return active&&modeAvailable()?view.navigationSlot:null},flush:flushSequences,get saving(){return !!(pendingSequences.size||storageWorker)},async prepareClear(){storageClearing=true;clearTimeout(storageTimer);pendingSequences.clear();if(storageWorker)await storageWorker;leave()},finishClear(success){if(success){drafts.clear();storedSequences.clear();identitySaved.clear();phaseViewStates.clear();removedSequenceObjects.clear();layoutSwapStates=new WeakMap();playlistHistories=new WeakMap();sequenceStatus('保存済み')}storageClearing=false}};install();initializeSequences();
})();

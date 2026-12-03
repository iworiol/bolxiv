// PC-only sequence editor. Records persist separately from normal content and Drive data.
(()=>{
 const desktop=matchMedia('(min-width:851px)');
 let view=null,active=false,queued=false,owner=null,page=null,picked=null,preview=null;
 const locks=new Map();
 const toolbarLocks=new Map();
 const drafts=new Map(),rows=new Map(),objects=new Map(),storedSequences=new Map(),pendingSequences=new Map(),identitySaved=new Set();
 let sequenceDb=null,storageReady=false,storageFailure=null,storageTimer=0,storageWorker=null,storageClearing=false,storageWarned=false;
 const sequencePrefix='bolxiv-sequence:';
 const sequenceHistories=new WeakMap();
 function sequenceHistory(){let state=sequenceHistories.get(draft);if(!state){state={current:JSON.stringify(encodeDraft(draft)),undo:[],redo:[]};sequenceHistories.set(draft,state)}return state}
 function rememberSequenceEdit(value){const state=sequenceHistory(),next=JSON.stringify(value);if(next!==state.current){state.undo.push(state.current);if(state.undo.length>100)state.undo.shift();state.redo=[];state.current=next}updateHistoryButtons()}
 function sequenceCanHistory(forward){return active&&draft&&!pointerDrag&&!timeDrag&&!reorderSource&&(forward?sequenceHistory().redo:sequenceHistory().undo).length>0}
 function sequenceHistoryAction(forward){
  if(!sequenceCanHistory(forward))return;closeSequenceMenu();pausePlayback();
  const state=sequenceHistory(),from=forward?state.redo:state.undo,to=forward?state.undo:state.redo,time=draft.time,id=picked,band=selectedBand,recording=recordingBand,clips=[...selectedClips],activeMotions=new Map(draft.activeMotions);
  const scroll=[...view.root.querySelectorAll('.motion-timeline-scroll,.motion-horizontal-scroll,.motion-properties-body')].map(node=>({node,top:node.scrollTop,left:node.scrollLeft}));
  const keys=[...selectedKeys.values()].map(key=>({id:key.id,time:key.frame.time}));
  to.push(state.current);state.current=from.pop();Object.assign(draft,decodeDraft(JSON.parse(state.current)),{time});
  for(const [id,motion]of activeMotions)if(draft.motions.get(id)?.some(item=>item.id===motion))draft.activeMotions.set(id,motion);
  owner=page=null;refresh();
  selectRecordingBand(draft.starts.find(group=>group.id===recording));
  const selectedGroup=draft.starts.find(group=>group.id===band);if(selectedGroup)selectRecordingBand(selectedGroup,{inspect:true});else if(id&&rows.has(id))selectObject(id);
  for(const key of keys){const frame=draft.tracks.get(key.id)?.find(frame=>frame.time===key.time),node=rows.get(key.id)?.markers.get(key.time);if(frame&&node)pickKey(key.id,frame,node,true)}
  for(const clip of clips)if(draft.starts.some(group=>group.id===clip))selectedClips.add(clip);updateClipSelection();setTime(time,{snap:false});for(const saved of scroll){saved.node.scrollTop=saved.top;saved.node.scrollLeft=saved.left}
  persistDraft();notify(forward?'シーケンスの操作をやり直しました':'シーケンスの操作を元に戻しました');
 }
 const supportsGrow=item=>item?.type==='circle'||item?.type==='icon'&&item.iconName==='AoE 円範囲';
 const sequenceObject=item=>item&&item.type!=='text';
 const effectDuration=frame=>['grow','fade-in','fade-out'].includes(frame.appearance?.type)?frame.appearance.duration:0;
 function sequenceStatus(text){window.BolxivSaveStatus.set('sequence',text)}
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
  copy.starts=copy.starts.filter(group=>!(group.id==='start-0'&&!group.objectId&&!usedStarts.has(group.id)));
  if(copy.order!=null&&(!Array.isArray(copy.order)||copy.order.some(id=>typeof id!=='string')||new Set(copy.order).size!==copy.order.length))throw Error('シーケンスの行順が不正です');
  if(copy.starts.some(group=>typeof group.id!=='string'||!Number.isFinite(group.time)||!Number.isFinite(group.end)||group.time<0||group.end>60000||group.end-group.time<100||(group.clipGroupColor!==undefined&&!validGroupColor(group.clipGroupColor))||(group.clipGroupId!==undefined&&(typeof group.clipGroupId!=='string'||!group.clipGroupId))))throw Error('シーケンスの期間が不正です');
  const bases=new Map(copy.bases),tracks=new Map(copy.tracks),motions=new Map(copy.motions),groups=new Map(copy.starts.map(group=>[group.id,group]));
  if(groups.size!==copy.starts.length)throw Error('開始タイミングの識別情報が重複しています');
  for(const [id,items]of motions)if(typeof id!=='string'||!Array.isArray(items)||items.some(item=>typeof item.id!=='string'||!groups.has(item.startId)||groups.get(item.startId).objectId!==id)||new Set(items.map(item=>item.id)).size!==items.length)throw Error('動きの保存データが不正です');
  for(const [id,frames]of tracks){if(!Array.isArray(frames)||!motions.has(id)||new Set(frames.map(frame=>frame.time)).size!==frames.length)throw Error('時刻の保存データが不正です');for(const frame of frames){const motion=motions.get(id).find(motion=>motion.id===frame.motionId),group=motion&&groups.get(motion.startId);if(!group||!Number.isFinite(frame.time)||frame.time<group.time||frame.time>group.end||('x'in frame&&(!Number.isFinite(frame.x)||!Number.isFinite(frame.y)))||('visible'in frame&&typeof frame.visible!=='boolean'))throw Error('時刻の保存データが不正です')}frames.sort((a,b)=>a.time-b.time)}
  for(const [id,frames]of tracks)for(const frame of frames)if(frame.appearance){const group=groups.get(motions.get(id).find(motion=>motion.id===frame.motionId).startId);if(!['grow','fade-in','fade-out'].includes(frame.appearance.type)||frame.visible!==(frame.appearance.type!=='fade-out')||!Number.isInteger(frame.appearance.duration)||frame.appearance.duration<100||frame.time+frame.appearance.duration>group.end)throw Error('表示エフェクトの保存データが不正です')}
  return {time:0,starts:copy.starts,bases,tracks,motions,activeMotions:new Map(),order:copy.order??null,migrated:value.schema===1||copy.starts.length!==beforeCount};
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
 function persistDraft(){if(!active||!draft||storageClearing)return;const id=owner?.pageSequenceIds?.[owner.pages.indexOf(page)];if(!id)return;const value=encodeDraft(draft);rememberSequenceEdit(value);if(JSON.stringify(value)===JSON.stringify(pendingSequences.get(id)||storedSequences.get(id)))return;pendingSequences.set(id,value);sequenceStatus('未保存の変更あり');clearTimeout(storageTimer);storageTimer=setTimeout(flushSequences,180)}
 async function initializeSequences(){try{
  sequenceDb=await new Promise((resolve,reject)=>{const request=indexedDB.open('tactica-board-storage',2);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);request.onblocked=()=>reject(Error('シーケンスの保存先を開けません'))});
  sequenceDb.onversionchange=()=>{sequenceDb.close();storageFailure=Error('保存先が更新されました。再読み込みしてください')};
  await sequenceTransaction('readonly',store=>{const request=store.openCursor(IDBKeyRange.bound(sequencePrefix,sequencePrefix+'\uffff'));request.onsuccess=()=>{const entry=request.result;if(entry){const id=String(entry.key).slice(sequencePrefix.length);storedSequences.set(id,entry.value);identitySaved.add(id);entry.continue()}}});storageReady=true;sequenceStatus('保存済み');
 }catch(error){storageFailure=error;console.warn('Sequence storage initialization failed',error)}scheduleRefresh()}
 const durationMs=60000,stepMs=100,pixelsPerSecond=100;
 let recordingBand=null,selectedBand=null;
 const selectedClips=new Set();
 let layoutGridBefore=null;
 let timelineResize=null,preferredTimelineHeight=null;
 let reorderSource=null,reorderTarget=null,rowDragOwner=null;
 const reorderType='application/x-bolxiv-sequence-row';
 function clearReorderTarget(){if(reorderTarget){clearListDropState(reorderTarget);reorderTarget=null}}
 function endRowReorder(){if(pointerDrag?.fromList){finishMove(null,true);markActiveKey()}view?.preview.classList.remove('motion-list-drop-target');clearReorderTarget();reorderSource=null;rowDragOwner=null;if(active)updateHistoryButtons()}
 const canReorderRows=()=>active&&!playback&&!pointerDrag&&!timeDrag&&!timelineResize;
 function layoutRowOrder(){return objectLayerBlocks(current().slice().reverse()).flat().map(item=>item.id)}
 function reorderRows(from,to,after){
  const order=draft.order?.slice()||layoutRowOrder(),previous=order.slice(),index=order.indexOf(from);if(index<0||from===to)return;
  order.splice(index,1);const target=order.indexOf(to);if(target<0)return;order.splice(target+(after?1:0),0,from);
  if(order.every((id,i)=>id===previous[i]))return;
  draft.order=order;const nodes=new Map([...view.rows.children].map(row=>[row.dataset.id,row]));
  const scroller=view.rows.closest('.motion-timeline-scroll'),top=scroller.scrollTop,left=scroller.scrollLeft,focused=view.rows.contains(document.activeElement)?document.activeElement:null;
  // Moving all rows through append(...rows) empties the list temporarily and clamps scrollTop to zero.
  order.filter(id=>nodes.has(id)).forEach((id,index)=>{const node=nodes.get(id);if(view.rows.children[index]!==node)view.rows.insertBefore(node,view.rows.children[index]||null)});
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
 let draft=null,pointerDrag=null,timeDrag=null,activeKey=null,pickedItem=null,playback=null,animationFrame=0;
 const selectedKeys=new Map();
 function clearKeySelection(){for(const item of selectedKeys.values())item.key.classList.remove('motion-key-selected');selectedKeys.clear()}
 function pickKey(id,frame,key,additive=false){
  if(additive&&selectedKeys.has(frame)){selectedKeys.delete(frame);key.classList.remove('motion-key-selected');return false}
  if(!additive&&!selectedKeys.has(frame))clearKeySelection();
  selectedKeys.set(frame,{id,frame,key});key.classList.add('motion-key-selected');return true;
 }
 const seconds=time=>(time/1000).toFixed(1),rounded=value=>Math.round(value*100)/100;
 const validGroupColor=value=>typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value);
 const bandColor=()=> 'var(--workspace-content-ink,var(--blue,#4769b3))';
 function clipRangesValid(changes){const changed=new Map(changes.map(group=>[group.id,group])),next=draft.starts.map(group=>changed.get(group.id)||group);for(const group of changes)if(next.some(other=>other.id!==group.id&&other.objectId===group.objectId&&group.time<other.end&&other.time<group.end))return false;return true}
 function reportClipOverlap(){const message='同じオブジェクトの区間は重ねられません。空いている時間を指定してください。';reportStartError(message);return message}
 function keyAtPointer(event){return document.elementsFromPoint(event.clientX,event.clientY).map(node=>node.closest?.('.motion-keyframe')).find(node=>node&&view.rows.contains(node))}
 function keyMoveProposal(gesture){
  const delta=gesture.targetTime-gesture.originalTime,keys=gesture.keys||[{id:gesture.id,frame:gesture.frame,key:gesture.key,originalTime:gesture.originalTime}],moving=new Set(keys.map(item=>item.frame));
  const records=keys.map(item=>({...item,time:item.originalTime+delta,group:groupFor(frameMotion(item.id,item.frame))}));let reason='';
  for(const item of records){if(!inBand(item.group,item.time)){reason='キーが区間範囲外です';break}if(!inBand(item.group,item.time+effectDuration(item.frame))){reason='効果が区間内に収まりません';break}if(gesture.fixedTimes?gesture.fixedTimes.get(item.id)?.has(item.time):(draft.tracks.get(item.id)||[]).some(frame=>!moving.has(frame)&&frame.time===item.time)){reason='同じ時刻にキーがあります';break}}
  return {time:gesture.originalTime+delta,valid:!reason,reason,records};
 }
 function clearKeyDragFeedback(gesture){view.root.classList.remove('motion-key-dragging');for(const item of gesture.keys||[{key:gesture.key}])item.key?.classList.remove('motion-key-drag-source');gesture.ghost?.remove()}
 function showKeyDragFeedback(gesture,event){
  if(!gesture.ghost){const ghost=document.createElement('div');ghost.className='motion-key-drag-ghost';ghost.setAttribute('aria-hidden','true');ghost.append(gesture.key.querySelector('svg').cloneNode(true));const caption=document.createElement('span');ghost.append(caption);document.body.append(ghost);gesture.ghost=ghost;gesture.ghostCaption=caption;gesture.sourceColor=getComputedStyle(gesture.key).color;for(const item of gesture.keys)item.key.classList.add('motion-key-drag-source')}
  const proposal=keyMoveProposal(gesture),ghost=gesture.ghost;ghost.style.color=gesture.sourceColor;ghost.style.left=Math.min(event.clientX+12,innerWidth-224)+'px';ghost.style.top=Math.max(18,Math.min(event.clientY,innerHeight-18))+'px';ghost.classList.toggle('motion-key-drop-invalid',!proposal.valid);
  gesture.ghostCaption.textContent=proposal.valid?((gesture.keys.length>1?gesture.keys.length+'個 · ':'')+seconds(proposal.time)+'秒'):proposal.reason;
  return proposal;
 }
 const motionFor=id=>draft?.motions.get(id)?.find(motion=>motion.id===draft.activeMotions.get(id))||draft?.motions.get(id)?.[0];
 const groupFor=motion=>motion?draft?.starts.find(group=>group.id===motion.startId):null;
 const frameMotion=(id,frame)=>draft.motions.get(id)?.find(motion=>motion.id===frame.motionId);
 const startGroup=id=>groupFor(motionFor(id));
 function nextMotionId(motions){let index=0;while(motions.some(motion=>motion.id==='motion-'+index))index++;return 'motion-'+index}
 function ensureMotion(id,group){const motions=draft.motions.get(id);let motion=motions.find(motion=>motion.startId===group.id);if(!motion){motion={id:nextMotionId(motions),name:'動き'+(motions.length+1),startId:group.id};motions.push(motion)}return motion}
 function clipUnit(group){return group.clipGroupId?draft.starts.filter(item=>item.clipGroupId===group.clipGroupId):[group]}
 function normalizeClipGroups(){const counts=new Map();for(const group of draft.starts)if(group.clipGroupId)counts.set(group.clipGroupId,(counts.get(group.clipGroupId)||0)+1);for(const group of draft.starts)if(group.clipGroupId&&counts.get(group.clipGroupId)<2){delete group.clipGroupId;delete group.clipGroupColor}}
 function selectedClipRecords(){return draft.starts.filter(group=>selectedClips.has(group.id))}
 function groupClips(ungroup=false){
  if(!active||playback||pointerDrag||timeDrag)return;closeSequenceMenu();const clips=selectedClipRecords();
  if(ungroup){const ids=new Set(clips.map(group=>group.clipGroupId).filter(Boolean));if(!ids.size)return;for(const group of draft.starts)if(ids.has(group.clipGroupId)){delete group.clipGroupId;delete group.clipGroupColor}}
  else{if(clips.length<2||clips[0].clipGroupId&&clips.every(group=>group.clipGroupId===clips[0].clipGroupId))return;const id=createObjectId();for(const group of clips){group.clipGroupId=id;delete group.clipGroupColor}}
  renderStarts();updateClipSelection();updateBandProperties(true);persistDraft();notify(ungroup?'クリップのグループを解除しました':'クリップをグループ化しました');
 }
 function renameClip(){const group=draft?.starts.find(group=>group.id===selectedBand);if(!group||playback||pointerDrag||timeDrag)return;closeSequenceMenu();view.bandName.focus({preventScroll:true});view.bandName.select()}
 function selectRecordingBand(group,{inspect=false,additive=false,preserveSelection=false}={}){
  if(!group)return;recordingBand=group.id;view.root.style.setProperty('--motion-cursor-color',bandColor(group));
  if(inspect){selectObject(null,{preserveClips:true});if(!additive&&!preserveSelection)selectedClips.clear();const unit=clipUnit(group),remove=additive&&unit.every(item=>selectedClips.has(item.id));for(const item of unit)if(remove)selectedClips.delete(item.id);else selectedClips.add(item.id);selectedBand=selectedClips.has(group.id)?group.id:[...selectedClips].at(-1)||null;view.empty.hidden=!!selectedBand;updateBandProperties()}
  updateClipSelection();reportStartError();markActiveKey();
 }
 function updateClipSelection(){for(const [id,node]of view?.startButtons||[]){node.classList.toggle('motion-clip-selected',selectedClips.has(id));node.setAttribute('aria-pressed',String(selectedClips.has(id)))}if(view?.bandAddAction)view.bandAddAction.disabled=!!playback||!!pointerDrag||!!timeDrag&&!timeDrag.placement;if(view?.bandDeleteAction)view.bandDeleteAction.disabled=!selectedClips.size||!!playback||!!pointerDrag||!!timeDrag&&!timeDrag.group}
 function createObjectClip(id,time=0,end=time+1000,name='動き'){let index=1;while(draft.starts.some(group=>group.id==='start-'+index))index++;const group={id:'start-'+index,objectId:id,name,time,end};if(time<0||end>durationMs||end-time<stepMs)return null;if(!clipRangesValid([group])){notify(reportClipOverlap());return null}draft.starts.push(group);const motions=draft.motions.get(id)||[];if(!draft.motions.has(id))draft.motions.set(id,motions);const motion={id:nextMotionId(motions),name,startId:group.id};motions.push(motion);draft.activeMotions.set(id,motion.id);return group}
 function pointInside(event,bounds){return !!event&&event.clientX>=bounds.left&&event.clientX<=bounds.right&&event.clientY>=bounds.top&&event.clientY<=bounds.bottom}
 function clipPlacementProposal(event){
  const viewport=document.elementsFromPoint(event.clientX,event.clientY).map(node=>node.closest?.('.motion-track-viewport')).find(node=>node&&view.rows.contains(node));if(!viewport)return {valid:false,reason:'オブジェクトの時間軸へドラッグしてください。'};
  const id=viewport.parentElement.dataset.id,row=rows.get(id),bounds=row.track.getBoundingClientRect(),time=Math.round((event.clientX-bounds.left)/bounds.width*durationMs/stepMs)*stepMs,group={id:'clip-placement-preview',objectId:id,time,end:time+1000};
  const reason=time<0||group.end>durationMs?'1秒の区間が60秒以内に収まる場所へ配置してください。':!clipRangesValid([group])?'同じオブジェクトの区間には重ねられません。':'';return {id,row,group,time,valid:!reason,reason};
 }
 function clearClipDragFeedback(gesture){gesture.transportGhost?.remove();gesture.placementGhost?.remove();view.bandDeleteAction?.classList.remove('motion-clip-trash-target')}
 function previewClipPlacement(gesture,event){
  const proposal=clipPlacementProposal(event),inTools=pointInside(event,view.startActions.getBoundingClientRect());gesture.proposal=proposal;view.root.classList.toggle('motion-clip-drop-forbidden',inTools||!!proposal.row&&!proposal.valid);
  if(proposal.row){if(!gesture.placementGhost){const node=document.createElement('div');node.className='motion-row-clip motion-clip-placement';node.style.setProperty('--motion-band-color',bandColor());node.setAttribute('aria-hidden','true');node.innerHTML='<span class="motion-clip-name">クリップ</span>';gesture.placementGhost=node}const node=gesture.placementGhost;if(node.parentElement!==proposal.row.track)proposal.row.track.append(node);placeMarker(node,proposal.time);node.style.width=1000/durationMs*100+'%';node.style.top='calc(50% - 12px)';node.classList.toggle('motion-clip-placement-invalid',!proposal.valid)}else gesture.placementGhost?.remove();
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
 function startClipPlacement(event){if(!active||playback||pointerDrag||timeDrag||event.button!==0||event.isPrimary===false)return;event.preventDefault();event.stopPropagation();event.currentTarget._clipDragConsumed=false;timeDrag={placement:true,errorBefore:view.startError.textContent,pointerId:event.pointerId,surface:event.currentTarget,startX:event.clientX,startY:event.clientY,startTime:draft.time,owner:data,page:current(),moved:false};event.currentTarget.setPointerCapture(event.pointerId);markActiveKey()}
 function clipDragInsideRow(gesture,event){return pointInside(event,gesture.surface.parentElement.getBoundingClientRect())&&pointInside(event,view.rows.closest('.motion-timeline-scroll').getBoundingClientRect())}
 function restoreClipGesture(gesture){if(gesture.edge==='move'){moveClipSet(gesture.groups,-gesture.applied,{restore:true});gesture.applied=0}else if(gesture.edge==='right')gesture.group.end=gesture.originalEnd;else moveStart(gesture.group,gesture.originalStart,gesture.originalEnd,{restore:true})}
 function moveClipSet(groups,delta,{restore=false}={}){if(!delta)return true;const ids=new Set(groups.map(group=>group.id)),next=groups.map(group=>({...group,time:group.time+delta,end:group.end+delta}));if(!restore&&!clipRangesValid(next)){reportClipOverlap();return false}if(groups.some(group=>group.time+delta<0||group.end+delta>durationMs)||!shiftRecords((id,frame)=>ids.has(groupFor(frameMotion(id,frame))?.id),delta))return false;for(const group of groups){group.time+=delta;group.end+=delta}return true}
 function setClipGroupColor(value,picker=null){
  if(!active||playback||pointerDrag||timeDrag)return;
  const group=draft?.starts.find(group=>group.id===selectedBand);
  if(!group?.clipGroupId||picker&&(!view.groupColor.contains(picker)||picker.dataset.objectId!==group.id)||value!==null&&!validGroupColor(value))return;
  for(const clip of clipUnit(group))if(value===null)delete clip.clipGroupColor;else clip.clipGroupColor=value.toLowerCase();
  rebuildRegions();updateBandProperties(true);persistDraft();
 }
 function paintClipGroupColor(button,group){
  const value=group.clipGroupId&&validGroupColor(group.clipGroupColor)?group.clipGroupColor:null;
  if(value)button.style.setProperty('--motion-clip-tint',value);else button.style.removeProperty('--motion-clip-tint');
  button.classList.toggle('motion-clip-tinted',!!value);
 }
 function updateBandProperties(force=false){
  const group=draft?.starts.find(group=>group.id===selectedBand);view.bandFields.hidden=!group;const title=group?'クリッププロパティ':'キーフレームプロパティ';if(view.propertiesTitle.textContent!==title)view.propertiesTitle.textContent=title;
  if(!group)return;
  const blocked=!!playback||!!pointerDrag||!!timeDrag;
  for(const [input,value]of [[view.bandName,group.name],[view.bandStart,seconds(group.time)],[view.bandEnd,seconds(group.end)]]){if((force||document.activeElement!==input)&&input.value!==value)input.value=value;input.disabled=blocked}
  view.bandStart.readOnly=view.bandEnd.readOnly=false;
  view.groupColorRow.hidden=!group.clipGroupId;
  if(group.clipGroupId){const color=validGroupColor(group.clipGroupColor)?group.clipGroupColor:null,key=group.id+':'+(color||'default');if(view.groupColor.dataset.key!==key){view.groupColor.innerHTML=colorPickerMarkup('sequenceClipGroup',color||'#4769b3',group.id);view.groupColor.dataset.key=key;const trigger=view.groupColor.querySelector('[data-color-trigger]');trigger.setAttribute('aria-label','グループ色を選択');if(!color){trigger.querySelector('span:last-child').textContent='標準';trigger.querySelector('.color-preview').style.backgroundColor=bandColor()}}view.groupColor.querySelector('[data-color-trigger]').disabled=blocked;view.groupColorReset.disabled=blocked||!color}

 }
 function changeBandProperty(kind){
  const group=draft?.starts.find(group=>group.id===selectedBand);if(!group||playback||pointerDrag||timeDrag)return;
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
 function deleteBand(){
  if(playback||pointerDrag||timeDrag||!selectedClips.size)return;closeSequenceMenu();
  const removedGroups=new Set(selectedClips),ids=new Set(draft.starts.filter(group=>removedGroups.has(group.id)).map(group=>group.objectId));
  for(const id of ids){const motions=draft.motions.get(id)||[],removed=new Set(motions.filter(motion=>removedGroups.has(motion.startId)).map(motion=>motion.id)),frames=draft.tracks.get(id)||[],remaining=frames.filter(frame=>!removed.has(frame.motionId));
   for(const frame of frames)if(removed.has(frame.motionId)){rows.get(id)?.markers.get(frame.time)?.remove();rows.get(id)?.markers.delete(frame.time)}
   if(remaining.length)draft.tracks.set(id,remaining);else{draft.tracks.delete(id);draft.bases.delete(id)}draft.motions.set(id,motions.filter(motion=>!removed.has(motion.id)));draft.activeMotions.delete(id);
  }
  draft.starts=draft.starts.filter(group=>!removedGroups.has(group.id));normalizeClipGroups();selectedClips.clear();selectedBand=null;recordingBand=null;renderStarts();selectObject(ids.values().next().value);updateStartViews(true);notify('クリップと中のキーを削除しました');
 }
 function rebuildRegions(objectIds=null){
  for(const [id,row]of rows){if(objectIds&&!objectIds.has(id))continue;for(const group of draft.starts.filter(group=>group.objectId===id).sort((a,b)=>a.time-b.time||a.id.localeCompare(b.id))){const button=view.startButtons.get(group.id);if(button){paintClipGroupColor(button,group);placeMarker(button,group.time);button.style.setProperty('--motion-band-color',bandColor(group));button.style.width=(group.end-group.time)/durationMs*100+'%';button.style.top='calc(50% - 12px)';button.title=group.name+'：'+seconds(group.time)+'〜'+seconds(group.end)+'秒'+(group.clipGroupId?'／グループ':'')+'（中央：キーごと移動／左端：開始変更／右端：終了変更）';button.setAttribute('aria-label',button.title);button.querySelector('.motion-clip-name').textContent=group.name}}
   for(const key of row.markers.values())if(key.style.top!=='50%')key.style.top='50%';
  }
  updateClipSelection();
 }
 function reportStartError(message=''){view.startError.textContent=message}
 function updateStartViews(save=false){
  for(const row of rows.values())for(const [time,button]of row.markers)describeMarker(button,row,time);

  rebuildRegions();
  setTime(draft.time,{snap:false});
  updateBandProperties();
  if(save)persistDraft();
 }

 function shiftRecords(matches,delta){
  const changed=[];
  for(const [id,frames]of draft.tracks){if(!frames.some(frame=>matches(id,frame)))continue;const times=new Set();for(const frame of frames){const time=frame.time+(matches(id,frame)?delta:0);if(time<0||time+effectDuration(frame)>durationMs||times.has(time)){reportStartError('◆が重なるか60秒を超えるため変更できません。');return false}times.add(time);if(matches(id,frame))changed.push({id,frame,old:frame.time,time,button:rows.get(id)?.markers.get(frame.time)})}}
  for(const record of changed)rows.get(record.id)?.markers.delete(record.old);
  for(const {id,frame,time,button}of changed){frame.time=time;if(button)rows.get(id).markers.set(time,button)}
  for(const id of new Set(changed.map(record=>record.id)))draft.tracks.get(id).sort((a,b)=>a.time-b.time);reportStartError();return true;
 }
 function lastBandKey(group){let last=group.time;for(const [id,frames]of draft.tracks)for(const frame of frames)if(groupFor(frameMotion(id,frame))===group)last=Math.max(last,frame.time+effectDuration(frame));return last}
 function moveStart(group,time,end=group.end,{restore=false}={}){if(!restore&&!clipRangesValid([{...group,time,end}])){reportClipOverlap();return false}if(time<0||end>durationMs||end-time<stepMs||lastBandKey(group)+time-group.time>end)return false;if(!shiftRecords((id,frame)=>groupFor(frameMotion(id,frame))===group,time-group.time))return false;group.time=time;group.end=end;return true}
 function chooseFrameMotion(id,time){const frame=draft.tracks.get(id)?.find(frame=>frame.time===time);if(frame){draft.activeMotions.set(id,frame.motionId);selectRecordingBand(groupFor(frameMotion(id,frame)))}}
 function inBand(group,time){return time>=group.time&&time<=group.end}
 function reportOutsideBand(){const message='区間の範囲外には設定できません。区間の範囲内の時刻を選んでください。';reportStartError(message);notify(message)}
 function recordAt(id,time,requiredDuration=null){
  let target=draft.starts.find(group=>group.id===recordingBand&&group.objectId===id);const existing=draft.tracks.get(id)?.find(frame=>frame.time===time);if(existing)target=groupFor(frameMotion(id,existing));
  if(!target)target=draft.starts.find(group=>group.objectId===id&&inBand(group,time))||null;
  if(!target){target=createObjectClip(id,Math.min(time,durationMs-stepMs),Math.min(durationMs,Math.max(time+1000,time+(requiredDuration||0))));if(!target)return null;renderStarts()}
  if(!inBand(target,time)||!inBand(target,time+(requiredDuration??(existing?effectDuration(existing):0)))){reportOutsideBand();return null}
  let frames=draft.tracks.get(id);if(!frames){frames=[];draft.tracks.set(id,frames)}let frame=frames.find(frame=>frame.time===time);const motion=ensureMotion(id,target);draft.activeMotions.set(id,motion.id);recordingBand=target.id;
  if(!frame){frame={time,motionId:motion.id};frames.push(frame);frames.sort((a,b)=>a.time-b.time)}reportStartError();return frame;
 }
 function renderStarts(){
  for(const node of view.startButtons?.values()||[])node.remove();view.startControls=[];view.startButtons=new Map();view.startActions.replaceChildren();
  for(const group of draft.starts){const row=rows.get(group.objectId);if(!row)continue;
   const button=document.createElement('button');button.type='button';button.className='motion-start-handle motion-row-clip';button.dataset.startId=group.id;button.classList.toggle('motion-clip-grouped',!!group.clipGroupId);button.innerHTML='<span class="motion-clip-name"></span><span data-band-edge="left" aria-hidden="true"></span><span data-band-edge="right" aria-hidden="true"></span>';
   if(group.clipGroupId){const mark=document.createElement('span');mark.className='motion-clip-group-mark';mark.setAttribute('aria-hidden','true');mark.innerHTML='<svg viewBox="0 0 20 20"><path d="M2 3h10v9H2zM8 8h10v9H8z"/></svg>';button.append(mark)}
   button.onpointerdown=event=>{if(!active||playback||pointerDrag||timeDrag||event.button!==0||event.isPrimary===false)return;event.preventDefault();event.stopPropagation();const additive=event.ctrlKey||event.metaKey||event.shiftKey,edge=event.target.dataset.bandEdge||'move';if(additive){selectRecordingBand(group,{inspect:true,additive:true});return}selectRecordingBand(group,{inspect:true,preserveSelection:selectedClips.has(group.id)});const bounds=row.track.getBoundingClientRect(),groups=edge==='move'?draft.starts.filter(item=>selectedClips.has(item.id)):[group];timeDrag={pointerId:event.pointerId,surface:row.track,left:bounds.left,width:bounds.width,startX:event.clientX,startY:event.clientY,startTime:draft.time,owner:data,page:current(),moved:false,group,groups,edge,startScroll:view.horizontal.scrollLeft,applied:0,originalStart:group.time,originalEnd:group.end};const ghostBounds=button.getBoundingClientRect(),ghostStyle=getComputedStyle(button);Object.assign(timeDrag,{ghostOffsetX:event.clientX-ghostBounds.left,ghostOffsetY:event.clientY-ghostBounds.top,ghostPaint:{width:ghostBounds.width+'px',height:ghostBounds.height+'px',background:ghostStyle.backgroundColor,borderColor:ghostStyle.borderColor,color:ghostStyle.color,font:ghostStyle.font}});for(const item of groups)view.startButtons.get(item.id)?.classList.add('motion-band-dragging');row.track.setPointerCapture(event.pointerId)};
   button.onclick=event=>{if(event.detail===0&&!playback&&!pointerDrag&&!timeDrag)selectRecordingBand(group,{inspect:true,additive:event.ctrlKey||event.metaKey||event.shiftKey})};
   button.onkeydown=event=>{if(!['ArrowLeft','ArrowRight'].includes(event.key)||playback||pointerDrag||timeDrag)return;event.preventDefault();event.stopPropagation();if(!selectedClips.has(group.id))selectRecordingBand(group,{inspect:true});if(moveClipSet(draft.starts.filter(item=>selectedClips.has(item.id)),event.key==='ArrowLeft'?-stepMs:stepMs))updateStartViews(true)};
   row.track.append(button);view.startButtons.set(group.id,button);view.startControls.push(button);
  }
  const add=document.createElement('button');add.type='button';add.className='btn motion-clip-tool';add.dataset.motionBandAdd='';add.innerHTML='<span class="motion-clip-tool-shape" aria-hidden="true"></span><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4v12M4 10h12"/></svg>';add.title='時間軸へドラッグして1秒のクリップを配置（クリック：選択行の現在時刻へ追加）';add.setAttribute('aria-label','クリップを追加');add.onpointerdown=startClipPlacement;add.onclick=event=>{if(event.detail>0&&add._clipDragConsumed){add._clipDragConsumed=false;return}const id=picked||draft.starts.find(group=>group.id===selectedBand)?.objectId;if(!rows.has(id)||playback||pointerDrag||timeDrag)return;const time=Math.round(draft.time/stepMs)*stepMs,group=createObjectClip(id,time,time+1000);if(!group){if(time+1000>durationMs)notify('1秒の区間が60秒以内に収まる場所を指定してください。');return}renderStarts();selectRecordingBand(group,{inspect:true});updateStartViews(true)};view.startActions.append(add);view.startControls.push(add);view.bandAddAction=add;
  const remove=document.createElement('button');remove.type='button';remove.className='btn motion-clip-tool';remove.dataset.motionBandDelete='';remove.title='クリップをここへドラッグして削除（選択してDeleteでも削除）';remove.setAttribute('aria-label','クリップを削除');const shape=document.createElement('span');shape.className='motion-clip-tool-shape';shape.setAttribute('aria-hidden','true');remove.append(shape,document.querySelector('#clearBtn svg').cloneNode(true));remove.disabled=true;remove.onclick=deleteBand;view.bandDeleteAction=remove;view.startActions.append(remove);rebuildRegions();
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
  if(type==='fade-in')return {visible:progress>0,scale:1,opacity:progress};
  if(type==='fade-out')return {visible:progress<1,scale:1,opacity:1-progress};
  return {visible:frame.visible,scale:type==='grow'&&supportsGrow(item)?Math.round(progress*10000)/10000:1,opacity:1};
 }
 function visibleAt(item,time=draft?.time||0){return appearanceAt(item,time).visible}
 function updateAppearanceControls(force=false){
  if(!pickedItem){view.appearanceFields.hidden=true;view.appearanceContext=null;return}
  let frame=null,latest=null;for(const key of draft.tracks.get(picked)||[]){if(key.time>draft.time)break;if(key.time===draft.time)frame=key;if(typeof key.visible==='boolean')latest=key}
  const running=latest?.appearance&&draft.time<latest.time+effectDuration(latest)?latest:null,type=frame?.appearance?.type||running?.appearance?.type;
  view.visible.querySelector('[value="grow"]').hidden=!supportsGrow(pickedItem);view.visible.querySelector('[value="grow"]').disabled=!supportsGrow(pickedItem);
  view.visible.value=type||((typeof frame?.visible==='boolean'?frame.visible:visibleAt(pickedItem))?'show':'hide');
  const timed=['grow','fade-in','fade-out'].includes(type);view.appearanceFields.hidden=!timed;view.appearanceDurationRow.hidden=!timed;view.appearanceDuration.disabled=!frame?.appearance||!!playback||!!pointerDrag||!!timeDrag;
  const group=frame?groupFor(frameMotion(picked,frame)):draft.starts.find(group=>group.id===recordingBand),initial=Math.max(100,Math.min(1000,(group?.end||durationMs)-draft.time));
  const context=picked+':'+draft.time;
  if(force||view.appearanceContext!==context||document.activeElement!==view.appearanceDuration)view.appearanceDuration.value=String((frame?.appearance?.duration||running?.appearance?.duration||initial)/1000);
  view.appearanceContext=context;
 }
 function paintState(item){paintPosition(item.id,positionAt(item));const node=objects.get(item.id);if(node){const state=appearanceAt(item),display=state.visible?node.dataset.motionDisplay:'none';if(node.style.display!==display)node.style.setProperty('display',display,'important');const scale=String(state.scale);if(node.dataset.motionScale!==scale){node.style.transform=node.dataset.motionTransform+(state.scale===1?'':' scale('+scale+')');node.dataset.motionScale=scale}const opacity=String(Math.round(state.opacity*10000)/10000);if(node.dataset.motionFade!==opacity){if(state.opacity===1){if(node.dataset.motionOpacityStyle)node.style.opacity=node.dataset.motionOpacityStyle;else node.style.removeProperty('opacity')}else node.style.opacity=String(Number(node.dataset.motionOpacity)*state.opacity);node.dataset.motionFade=opacity}}}
 function changeVisibility(){
  if(!active||!pickedItem||playback||pointerDrag||timeDrag)return;
  const action=view.visible.value,timed=['grow','fade-in','fade-out'].includes(action),duration=timed?Math.round(Number(view.appearanceDuration.value)*10)*100:0;
  if(!['show','hide','grow','fade-in','fade-out'].includes(action)||action==='grow'&&!supportsGrow(pickedItem))return;
  setTime(draft.time);
  const group=draft.starts.find(group=>group.id===recordingBand)||startGroup(picked);
  if(timed&&(view.appearanceDuration.value===''||!Number.isFinite(duration)||duration<100||draft.time+duration>(group?.end??durationMs))){const message='エフェクトが区間内に収まる時間を指定してください。';reportStartError(message);notify(message);updateAppearanceControls(true);return}
  const frame=recordAt(picked,draft.time,duration);if(!frame){setTime(draft.time);updateAppearanceControls(true);return}frame.visible=action!=='hide'&&action!=='fade-out';
  if(timed)frame.appearance={type:action,duration};else delete frame.appearance;
  reportStartError();renderMarker(picked,draft.time);describeMarker(rows.get(picked).markers.get(draft.time),rows.get(picked),draft.time);setTime(draft.time,{snap:false});updateAppearanceControls(true);rebuildRegions();persistDraft();
 }
 function moveKeyRecords(gesture,proposal){
  for(const item of proposal.records)rows.get(item.id).markers.delete(item.originalTime);
  for(const item of proposal.records){item.frame.time=item.time;rows.get(item.id).markers.set(item.time,item.key)}
  for(const id of new Set(proposal.records.map(item=>item.id)))draft.tracks.get(id).sort((a,b)=>a.time-b.time);
  draft.activeMotions.set(gesture.id,gesture.frame.motionId);for(const item of proposal.records)describeMarker(item.key,rows.get(item.id),item.time);rebuildRegions();setTime(proposal.time,{snap:false});persistDraft();
 }
 function changeKeyTime(){
  if(!active||!pickedItem||!activeKey||playback||pointerDrag||timeDrag)return;
  const frame=draft.tracks.get(picked)?.find(item=>item.time===draft.time),value=view.timeInput.value,next=Math.round(Number(value)*1000/stepMs)*stepMs;
  if(!frame)return;if(value===''||!Number.isFinite(next)||next<0||next>durationMs){notify('0～60秒の時刻を指定してください。');setTime(draft.time,{snap:false});return}if(next===frame.time)return;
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
  for(const {id,frame}of targets){const frames=draft.tracks.get(id),index=frames.indexOf(frame);if(index<0)continue;frames.splice(index,1);rows.get(id)?.markers.get(frame.time)?.remove();rows.get(id)?.markers.delete(frame.time);if(!frames.length){draft.tracks.delete(id);draft.bases.delete(id)}}
  clearKeySelection();activeKey=null;setTime(draft.time,{snap:false});persistDraft();
 }
 function markActiveKey(){
  const next=rows.get(picked)?.markers.get(draft.time)||null;
  if(activeKey!==next){activeKey?.setAttribute('aria-pressed','false');next?.setAttribute('aria-pressed','true');activeKey=next}
  updateBandProperties();updateAppearanceControls();const blocked=!!playback||!!pointerDrag||!!timeDrag;view.visible.disabled=!pickedItem||blocked||(!recordingBand&&draft.time<(groupFor(motionFor(picked))?.time??0));view.timeInput.disabled=!next||blocked;view.x.disabled=view.y.disabled=view.xRange.disabled=view.yRange.disabled=blocked||!canEditPosition();for(const control of view.startControls){const disabled=blocked&&!(control===view.bandAddAction&&timeDrag?.placement);if(control.disabled!==disabled)control.disabled=disabled;}updateClipSelection();
 }
 function playbackButtonMarkup(paused){return '<svg viewBox="0 0 20 20" aria-hidden="true">'+(paused?'<path d="M5 3h4v14H5zM12 3h4v14h-4z"/>':'<path d="M5 3l12 7-12 7z"/>')+'</svg><span>'+(paused?'一時停止':'再生')+'</span>'}
 function closeSequenceMenu(){if(sequenceMenu)setMenuOpen(sequenceMenu,false);menuOwner=menuPage=null}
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
   add('rename','名前の変更','F2',false,renameClip);sequenceMenu.append(createMenuSeparator());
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
  playback=null;if(animationFrame)cancelAnimationFrame(animationFrame);animationFrame=0;
  view.play.innerHTML=playbackButtonMarkup(false);view.play.title='再生';view.play.setAttribute('aria-label','再生');view.play.setAttribute('aria-pressed','false');view.preview.inert=false;view.root.classList.remove('motion-playing');
  markActiveKey();
 }
 function sequenceEnd(){return Math.max(0,...draft.starts.filter(group=>rows.has(group.objectId)).map(group=>group.end))}
 function play(){
  closeSequenceMenu();
  if(!active||!available())return;
  if(playback){pausePlayback();return}
  finishScrub(null);finishMove(null,true);
  const endTime=sequenceEnd();if(!endTime)return;
  if(draft.time>=endTime)setTime(0);
  const session={owner:data,page:current(),endTime,startTime:draft.time,startedAt:performance.now(),items:current().filter(item=>!item.locked&&draft.tracks.has(item.id)&&objects.has(item.id))};
  playback=session;view.play.innerHTML=playbackButtonMarkup(true);view.play.title='一時停止';view.play.setAttribute('aria-label','一時停止');view.play.setAttribute('aria-pressed','true');view.preview.inert=true;view.root.classList.add('motion-playing');
  markActiveKey();
  const tick=now=>{
   animationFrame=0;if(playback!==session)return;
   if(!active||!desktop.matches||data!==session.owner||current()!==session.page||document.hidden){pausePlayback();return}
   setTime(Math.min(session.endTime,session.startTime+Math.max(0,now-session.startedAt)),{snap:false,fromPlayback:true});
   if(draft.time>=session.endTime){pausePlayback();return}
   animationFrame=requestAnimationFrame(tick);
  };
  animationFrame=requestAnimationFrame(tick);
 }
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
  const time=Math.max(0,Math.min(durationMs,snap?Math.round(value/stepMs)*stepMs:value));draft.time=time;
  const ratio=time/durationMs;view.root.style.setProperty('--motion-time-progress',ratio*100+'%');
  if(fromPlayback)followPlaybackTime();
  const display=seconds(time);
  if(!fromPlayback)view.playbackEnd=sequenceEnd();
  const elapsedText=display+' / '+((view.playbackEnd||0)/1000).toFixed(1)+' 秒';if(view.elapsed.textContent!==elapsedText)view.elapsed.textContent=elapsedText;if(view.timeInput.value!==display)view.timeInput.value=display;
  if(view.scale.getAttribute('aria-valuenow')!==display){view.scale.setAttribute('aria-valuenow',display);view.scale.setAttribute('aria-valuetext',display+'秒')}
  for(const item of fromPlayback?playback.items:current())paintState(item);
  paintConnections();
  if(pickedItem){showPosition(positionAt(pickedItem));updateAppearanceControls()}markActiveKey();
 }
 function chooseTime(event,surface){
  if(!active||event.button!==0||event.isPrimary===false||pointerDrag||timeDrag)return;
  const bounds=surface.getBoundingClientRect();event.preventDefault();event.stopPropagation();
  const startTime=draft.time;
  setTime((event.clientX-bounds.left)/Math.max(1,bounds.width)*durationMs);
  timeDrag={pointerId:event.pointerId,surface,left:bounds.left,width:bounds.width,startX:event.clientX,startY:event.clientY,startTime,owner:data,page:current(),moved:false};surface.setPointerCapture(event.pointerId);
 }
 function stopClipEdgeScroll(gesture){if(gesture.edgeScrollFrame)cancelAnimationFrame(gesture.edgeScrollFrame);gesture.edgeScrollFrame=0;gesture.edgeScrollSpeed=0}
 function updateClipEdgeScroll(gesture,event){
  const bounds=gesture.surface.parentElement.getBoundingClientRect(),viewport=view.timelineScroll.getBoundingClientRect(),left=bounds.left+12,right=Math.min(bounds.right,viewport.right-16),margin=28;
  gesture.edgePointer={pointerId:event.pointerId,clientX:event.clientX,clientY:event.clientY,preventDefault(){},stopPropagation(){}};
  gesture.edgeScrollSpeed=event.clientY<viewport.top-24||event.clientY>viewport.bottom+24?0:event.clientX<left+margin?-Math.min(1,(left+margin-event.clientX)/margin)*700:event.clientX>right-margin?Math.min(1,(event.clientX-right+margin)/margin)*700:0;
  if(!gesture.edgeScrollSpeed){stopClipEdgeScroll(gesture);return}if(gesture.edgeScrollFrame)return;
  let last=performance.now();const tick=now=>{
   gesture.edgeScrollFrame=0;if(timeDrag!==gesture||!gesture.edgeScrollSpeed)return;
   const old=view.horizontal.scrollLeft,next=Math.max(0,Math.min(view.playbackScrollMax,old+gesture.edgeScrollSpeed*Math.max(1,Math.min(32,now-last))/1000));last=now;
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
  if(gesture.placement){previewClipPlacement(gesture,event);return}
  view.root.classList.add('motion-time-dragging');
  if(!gesture.group&&!gesture.key){view.root.classList.add('motion-axis-dragging');if(!gesture.highlightBand){gesture.highlightBand=view.startButtons.get(recordingBand);gesture.highlightBand?.classList.add('motion-band-dragging')}}
  const value=(event.clientX-gesture.left)/Math.max(1,gesture.width)*durationMs;
  if(gesture.group){
   if(gesture.edge!=='move'&&!fromAuto)updateClipEdgeScroll(gesture,event);
   if(gesture.edge==='move'){
    const trash=pointInside(event,view.bandDeleteAction.getBoundingClientRect()),inside=clipDragInsideRow(gesture,event);view.bandDeleteAction.classList.toggle('motion-clip-trash-target',trash);view.root.classList.toggle('motion-clip-drop-forbidden',!trash&&pointInside(event,view.startActions.getBoundingClientRect()));
    showClipTransportGhost(gesture,event,!inside);
    if(trash||!inside){const changed=gesture.applied!==0;restoreClipGesture(gesture);if(changed){const ids=new Set(gesture.groups.map(group=>group.objectId));for(const id of ids){const row=rows.get(id);if(row)for(const [time,key]of row.markers)describeMarker(key,row,time)}rebuildRegions(ids);setTime(draft.time,{snap:false})}return}
   }
   const delta=Math.round((event.clientX-gesture.startX+view.horizontal.scrollLeft-gesture.startScroll)/Math.max(1,gesture.width)*durationMs/stepMs)*stepMs,group=gesture.group;
   if(gesture.edge==='right'){const end=Math.max(lastBandKey(group),group.time+stepMs,Math.min(durationMs,gesture.originalEnd+delta));if(clipRangesValid([{...group,end}]))group.end=end;else reportClipOverlap()}
   else if(gesture.edge==='left'){const desired=Math.max(0,Math.min(gesture.originalEnd-stepMs,gesture.originalStart+delta));moveStart(group,desired,gesture.originalEnd)}
   else{const groups=gesture.groups,lower=-Math.min(...groups.map(item=>item.time))+gesture.applied,upper=durationMs-Math.max(...groups.map(item=>item.end))+gesture.applied,target=Math.max(lower,Math.min(upper,delta));if(moveClipSet(groups,target-gesture.applied))gesture.applied=target}
   const affected=new Set(gesture.groups.map(group=>group.objectId));for(const id of affected){const row=rows.get(id);if(row)for(const [time,key]of row.markers)describeMarker(key,row,time)}rebuildRegions(affected);setTime(draft.time,{snap:false});return;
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
   if(cancel&&gesture.owner===data&&gesture.page===current())reportStartError(gesture.errorBefore);if(proposal?.valid){const group=createObjectClip(proposal.id,proposal.time,proposal.time+1000);if(group){renderStarts();selectRecordingBand(group,{inspect:true});setTime(proposal.time);updateStartViews(true)}}else if(proposal?.reason&&!pointInside(event,view.startActions.getBoundingClientRect())){reportStartError(proposal.reason);notify(proposal.reason)}markActiveKey();return;
  }
  if(gesture.group){const currentOwner=gesture.owner===data&&gesture.page===current(),trash=!cancel&&currentOwner&&gesture.moved&&gesture.edge==='move'&&pointInside(event,view.bandDeleteAction.getBoundingClientRect());if(gesture.moved&&(!currentOwner||gesture.edge==='move'&&!clipDragInsideRow(gesture,event))&&!trash)cancel=true;clearClipDragFeedback(gesture);if(!cancel&&!gesture.moved)selectRecordingBand(gesture.group,{inspect:true});for(const group of gesture.groups)view.startButtons.get(group.id)?.classList.remove('motion-band-dragging');if(cancel||trash)restoreClipGesture(gesture);if(trash){deleteBand();markActiveKey();return}updateStartViews(!cancel&&gesture.moved)}
  if(gesture.key){
   const currentOwner=gesture.owner===data&&gesture.page===current(),proposal=currentOwner?keyMoveProposal(gesture):null;
   if(!cancel&&gesture.moved&&proposal?.valid){
    moveKeyRecords(gesture,proposal);
   }else{for(const item of gesture.keys)placeMarker(item.key,item.originalTime);if(!cancel&&currentOwner){if(gesture.moved&&proposal?.reason){reportStartError(proposal.reason);notify(proposal.reason)}setTime(gesture.originalTime)}}
  }
  if(cancel&&active&&gesture.owner===data&&gesture.page===current())setTime(gesture.startTime,{snap:false});
  markActiveKey();
 }
 function placeMarker(button,time){const ratio=time/durationMs;button.style.left=ratio*100+'%'}
 function describeMarker(button,row,time){const frame=draft.tracks.get(row.id)?.find(frame=>frame.time===time),motion=frame&&frameMotion(row.id,frame);button.dataset.time=String(time);button.dataset.motionId=motion?.id||'';if(motion)button.style.setProperty('--motion-band-color',bandColor(groupFor(motion)));button.setAttribute('aria-label',row.label+'・'+seconds(time)+'秒の設定');button.title=(motion?.name||'')+'／'+(motion?groupFor(motion).name:'')+'・'+seconds(time)+'秒（ドラッグで時刻変更／Ctrl・Shift＋クリックで複数選択）'+(frame?.appearance?'／'+({grow:'中心から拡大して表示','fade-in':'フェードイン','fade-out':'フェードアウト'}[frame.appearance.type]||'')+' '+seconds(frame.appearance.duration)+'秒':'');placeMarker(button,time)}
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
    timeDrag={fixedTimes,pointerId:event.pointerId,surface:row.track,left:bounds.left,width:bounds.width,startX:event.clientX,startY:event.clientY,startTime,owner:data,page:current(),moved:false,key:button,id,frame,keys,originalTime,targetTime:originalTime};row.track.setPointerCapture(event.pointerId);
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
 function listPreviewItem(event){if(!active||playback||timeDrag||timelineResize||pointerDrag&&!pointerDrag.fromList||!reorderSource||rowDragOwner?.owner!==data||rowDragOwner?.page!==current()||!Array.from(event.dataTransfer?.types||[]).includes(reorderType))return null;return current().find(item=>item.id===reorderSource&&!item.locked&&sequenceObject(item))}
 function moveFromList(event){
  const item=listPreviewItem(event);if(!item)return false;event.preventDefault();event.stopPropagation();clearReorderTarget();
  if(!pointerDrag){setTime(draft.time);selectObject(item.id);pointerDrag={fromList:true,item,owner:data,page:current(),time:draft.time,before:positionAt(item),position:positionAt(item),bounds:view.preview.getBoundingClientRect(),moved:false};markActiveKey()}
  const gesture=pointerDrag,r=gesture.bounds;gesture.moved=true;event.dataTransfer.dropEffect='move';view.preview.classList.add('motion-list-drop-target');previewMovingObject(gesture,{x:rounded(Math.max(0,Math.min(100,(event.clientX-r.left)/r.width*100))),y:rounded(Math.max(0,Math.min(100,(event.clientY-r.top)/r.height*100)))});return true;
 }
 function startMove(event){
  if(!active||playback||event.button!==0||event.isPrimary===false||pointerDrag||timeDrag)return;
  event.preventDefault();event.stopPropagation();
  // Editing keys use the 0.1-second grid; playback itself uses continuous time.
  setTime(draft.time);
  const node=event.target.closest('.motion-object'),item=node&&current().find(object=>object.id===node.dataset.motionObjectId);
  selectObject(item?.id||null);if(!item||item.locked||(!recordingBand&&draft.time<(groupFor(motionFor(picked))?.time??0)))return;
  const bounds=preview.getBoundingClientRect(),before=positionAt(item);
  pointerDrag={pointerId:event.pointerId,item,owner:data,page:current(),time:draft.time,before,position:before,startX:event.clientX,startY:event.clientY,width:bounds.width,height:bounds.height,moved:false};
  view.preview.setPointerCapture(event.pointerId);
 }
 function movePointer(event){
  const gesture=pointerDrag;if(!gesture||event.pointerId!==gesture.pointerId)return;
  event.preventDefault();event.stopPropagation();
  const dx=event.clientX-gesture.startX,dy=event.clientY-gesture.startY;
  if(!gesture.moved&&Math.hypot(dx,dy)<3)return;
  gesture.moved=true;previewMovingObject(gesture,{x:rounded(Math.max(0,Math.min(100,gesture.before.x+dx/gesture.width*100))),y:rounded(Math.max(0,Math.min(100,gesture.before.y+dy/gesture.height*100)))});
 }
 const available=()=>storageReady&&!storageFailure&&desktop.matches&&!boardReadOnly&&!phaseComparisonActive()&&!data.activePhaseGroup&&!Bolxiv.phaseMasters?.active&&!Bolxiv.pngPreview?.active&&activeBoardShape()!=='image4';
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
  for(const node of document.querySelectorAll(contentEdits)){if(!contentLocks.has(node))contentLocks.set(node,{inert:node.inert,aria:node.getAttribute('aria-disabled')});node.inert=true;node.setAttribute('aria-disabled','true');node.classList.add('motion-content-disabled')}
 }
 function leave(){
  cancelCoordinatePreview();
  closeSequenceMenu();if(!active)return;

  endRowReorder();
  finishTimelineResize(true);
  pausePlayback();
  finishScrub(null,true);
  finishMove(null,true);
  clearKeySelection();selectedClips.clear();active=false;document.querySelector('.layout').classList.remove('motion-layout-active');
  document.dispatchEvent(new Event('sequence-mode-changed'));
  unlockContentEdits();
  if(layoutGridBefore){gridVisible=layoutGridBefore.visible;gridSpacing=layoutGridBefore.spacing;layoutGridBefore=null;updateGridToggle();stage.classList.toggle('grid-hidden',!gridVisible);stage.style.setProperty('--grid-step',(activeBoardShape()==='image4'&&gridSpacing===128?64:gridSpacing)+'px')}
  view.root.hidden=true;view.button.setAttribute('aria-pressed','false');view.button.title='シーケンスに切り替え';view.buttonLabel.textContent='レイアウト';
  for(const [node,inert] of locks)node.inert=inert;locks.clear();
  for(const [node,aria]of toolbarLocks){node.classList.remove('motion-toolbar-disabled');if(aria===null)node.removeAttribute('aria-disabled');else node.setAttribute('aria-disabled',aria)}toolbarLocks.clear();
  view.preview.replaceChildren();preview=null;owner=page=null;picked=null;selectedBand=null;draft=null;activeKey=null;pickedItem=null;rows.clear();objects.clear();updateHistoryButtons();
 }
 function selectObject(id,{preserveKeys=false,preserveClips=false}={}){
  cancelCoordinatePreview();
  if(!preserveClips){selectedClips.clear();updateClipSelection()}
  if(!preserveKeys)clearKeySelection();

  selectedBand=null;view.bandFields.hidden=true;
  const item=current().find(object=>object.id===id&&!object.locked&&sequenceObject(object));pickedItem=item||null;picked=item?.id||null;id=picked;
  for(const row of view.rows.children){const label=row.querySelector('button'),selected=row.dataset.id===id;label?.setAttribute('aria-pressed',String(selected));label?.classList.toggle('selected',selected);row.classList.toggle('selected',selected)}
  view.empty.hidden=!!item;view.fields.hidden=!item;
  for(const [objectId,node]of objects)node.classList.toggle('motion-object-selected',objectId===id);
  if(item){const recorded=draft.starts.find(group=>group.id===recordingBand&&group.objectId===id),motion=recorded?ensureMotion(id,recorded):motionFor(id);if(motion)draft.activeMotions.set(id,motion.id);recordingBand=motion?.startId||null;view.name.textContent=objectTitle(item);showPosition(positionAt(item));updateAppearanceControls()}
  updateClipSelection();markActiveKey();
 }
 function snapshot(){
  // Live preview shares canvas CSS; only exports need computed styles on every descendant.
  const fixedIds=new Set(current().filter(item=>item.locked).map(item=>item.id));let copy;
  if(current().some(item=>item.visible===false)){
   const original=data,hidden=new Set(current().filter(item=>item.visible===false).map(item=>item.id));
   // Add only missing visuals for the snapshot. Keep the ordinary list, field,
   // controls and visible nodes intact; restoring data needs no full render.
   try{data=JSON.parse(JSON.stringify(original));for(const item of current())item.visible=true;renderSingle(hidden,{canvasOnly:true});copy=cloneMotionStage()}
   finally{data=original;for(const node of [...layer.children])if(hidden.has(node.dataset.id))node.remove()}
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
   if(node instanceof HTMLElement){node.inert=false;node.style.setProperty('interactivity','auto','important')}
   if(node.classList.contains('obj')){node.classList.remove('obj');node.classList.add('motion-object');node.dataset.motionObjectId=node.dataset.id;node.dataset.motionOpacityStyle=node.style.opacity;node.dataset.motionTransform=node.style.transform||'translate(-50%,-50%)';node.dataset.motionDisplay=node.dataset.motionDisplay||node.style.display||'block';node.removeAttribute('data-id');objects.set(node.dataset.motionObjectId,node);if(fixedIds.has(node.dataset.motionObjectId))node.classList.add('motion-object-fixed')}
   if(node instanceof HTMLImageElement)node.draggable=false;
  }
  view.connectionLookup=new Map(current().map(item=>[item.id,item]));view.connectedFollowers=current().filter(item=>supportsCenterFollow(item)&&item.followTargetId&&objects.has(item.id));view.connectedLines=current().filter(item=>item.type==='segment'&&item.lineConnections&&objects.has(item.id));
  view.preview.replaceChildren(copy);preview=copy;fit();
 }
 function cloneMotionStage(){
  const copy=stage.cloneNode(true);copyPngStyle(stage,copy);
  // A resolved stage text-fill would override every child's own text color.
  copy.style.setProperty('-webkit-text-fill-color','currentColor');
  copy.querySelectorAll('#objectControls,.selection-marquee,.guide-selection-controls,.guide-editor-overlay').forEach(node=>node.remove());
  copy.querySelector('#objects')?.classList.add('motion-objects');
  const sources=new Map([...layer.children].map(node=>[node.dataset.id,node]));
  const excluded=new Set(current().filter(item=>!sequenceObject(item)).map(item=>item.id));
  for(const node of copy.querySelectorAll('.obj'))if(excluded.has(node.dataset.id))node.remove();
  for(const node of copy.querySelectorAll('.obj')){const source=sources.get(node.dataset.id);if(source){const style=getComputedStyle(source);node.dataset.motionDisplay=style.display;node.dataset.motionOpacity=style.opacity}}
  for(const node of copy.querySelectorAll('.selected,.selected-many,.has-selection-controls,.group-member-selected'))node.classList.remove('selected','selected-many','has-selection-controls','group-member-selected');
  return copy;
 }
 function sizeTimeline(){
  if(!active||!view)return;
  const style=getComputedStyle(view.root),inner=view.root.clientHeight-parseFloat(style.paddingTop)-parseFloat(style.paddingBottom),max=Math.max(120,inner-160-2*parseFloat(style.rowGap)-view.resize.offsetHeight),min=120;
  const standard=view.scale.parentElement.offsetHeight+252+2+view.root.querySelector('.motion-horizontal-scroll').offsetHeight;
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
  if(!active||!preview)return;
  const scroller=view.root.querySelector('.motion-timeline-scroll'),horizontal=view.root.querySelector('.motion-horizontal-scroll'),gutter=horizontal.offsetHeight+'px';
  if(view.root.style.getPropertyValue('--motion-scrollbar-height')!==gutter)view.root.style.setProperty('--motion-scrollbar-height',gutter);
  sizeTimeline();
  const verticalGutter=(scroller.offsetWidth-scroller.clientWidth)+'px';
  if(view.root.style.getPropertyValue('--motion-vertical-scrollbar')!==verticalGutter)view.root.style.setProperty('--motion-vertical-scrollbar',verticalGutter);
  view.playbackViewportWidth=Math.max(1,scroller.clientWidth-178);view.playbackScrollMax=Math.max(0,durationMs/1000*pixelsPerSecond+16-horizontal.clientWidth);
  const visibleTimeWidth=Math.max(1,scroller.clientWidth-162)+'px';
  if(view.root.style.getPropertyValue('--motion-visible-time-width')!==visibleTimeWidth)view.root.style.setProperty('--motion-visible-time-width',visibleTimeWidth);
  const timeWidth=durationMs/1000*pixelsPerSecond+'px';
  if(view.root.style.getPropertyValue('--motion-time-width')!==timeWidth)view.root.style.setProperty('--motion-time-width',timeWidth);
  const scale=Math.max(.05,Math.min((view.viewport.clientWidth-24)/640,(view.viewport.clientHeight-24)/640,1));
  view.preview.style.width=view.preview.style.height=640*scale+'px';preview.style.transformOrigin='0 0';preview.style.transform='scale('+scale+')';
 }
 function refresh(){
  if(active)lockContentEdits();
  const enabled=available();view.button.hidden=!desktop.matches;view.separator.hidden=!desktop.matches;view.button.disabled=!enabled;if(storageFailure)view.button.title='シーケンスの保存先を読み込めません。再読み込みしてください';
  if(!enabled){leave();return}
  if(!active)return;
  if(owner===data&&page===current()){if(preview){preview.classList.toggle('grid-hidden',!gridVisible);const step=stage.style.getPropertyValue('--grid-step');if(preview.style.getPropertyValue('--grid-step')!==step)preview.style.setProperty('--grid-step',step)}return;}
  closeSequenceMenu();pausePlayback();finishScrub(null,true);finishMove(null,true);clearKeySelection();selectedClips.clear();recordingBand=selectedBand=null;view.root.style.removeProperty('--motion-cursor-color');owner=data;page=current();picked=null;activeKey=null;pickedItem=null;rows.clear();objects.clear();
  const sequenceId=data.pageSequenceIds[data.page];draft=drafts.get(sequenceId);
  if(!draft){try{draft=storedSequences.has(sequenceId)?decodeDraft(storedSequences.get(sequenceId)):{time:0,bases:new Map(),tracks:new Map(),starts:[],motions:new Map(),activeMotions:new Map()};drafts.set(sequenceId,draft)}catch(error){storageFailure=error;leave();view.button.disabled=true;view.button.title=error.message;reportStorageFailure(error);return}}
  recordingBand=null;view.root.style.removeProperty('--motion-cursor-color');
  const ids=new Set(current().map(item=>item.id));let pruned=false;for(const map of [draft.tracks,draft.bases,draft.motions,draft.activeMotions])for(const id of map.keys())if(!ids.has(id)){map.delete(id);pruned=true}
  const keptStarts=draft.starts.filter(group=>!group.objectId||ids.has(group.objectId));if(keptStarts.length!==draft.starts.length){draft.starts=keptStarts;pruned=true}
  normalizeClipGroups();
  const front=layoutRowOrder();
  if(draft.order){const seen=new Set(draft.order.filter(id=>ids.has(id))),next=[...seen,...front.filter(id=>!seen.has(id))];if(next.length!==draft.order.length||next.some((id,i)=>id!==draft.order[i])){draft.order=next;pruned=true}}
  view.rows.replaceChildren();
  reportStartError();
  const items=new Map(current().map(item=>[item.id,item])),editable=(draft.order||front).map(id=>items.get(id)).filter(item=>sequenceObject(item)&&!item.locked);
  for(const item of editable)if(!draft.motions.has(item.id))createObjectClip(item.id,0,5000,'動き1');
  for(const item of editable){
   const row=document.createElement('div');row.className='motion-track-row';row.dataset.id=item.id;
   const button=document.createElement('button');button.type='button';button.className='motion-track-label';configureListRow(button);const icon=document.createElement('img');icon.className='motion-object-icon';icon.draggable=false;icon.src=layerObjectIcon(item);icon.alt='';const label=document.createElement('span');label.textContent=objectTitle(item);button.append(icon,label);button.title=label.textContent;button.setAttribute('aria-pressed','false');
   bindRowReorder(button,item.id);
   button.onclick=()=>selectObject(item.id);const track=document.createElement('div');track.className='motion-track';track.setAttribute('aria-label',button.textContent+'の時間軸');track.onpointerdown=event=>{if(event.target.closest('.motion-keyframe,.motion-row-clip'))return;selectObject(item.id);chooseTime(event,track)};const trackViewport=document.createElement('div');trackViewport.className='motion-track-viewport';trackViewport.append(track);row.append(button,trackViewport);view.rows.append(row);rows.set(item.id,{id:item.id,track,label:objectTitle(item),markers:new Map()});
   for(const frame of draft.tracks.get(item.id)||[])renderMarker(item.id,frame.time);
  }
  renderStarts();view.noObjects.hidden=!!editable.length;updateStartViews();selectObject(null);snapshot();setTime(draft.time,{snap:false});
  if(pruned)sequenceHistories.delete(draft);sequenceHistory();updateHistoryButtons();if(pruned||draft.migrated){draft.migrated=false;persistDraft()}
 }
 function enter(){
  if(!available())return;
  closeObjectContextMenu();closeColorPopovers();document.dispatchEvent(new Event('menu-context-changing'));
  layoutGridBefore={visible:gridVisible,spacing:gridSpacing};const saved=viewSettings.sequenceGrid;
  gridVisible=typeof saved?.visible==='boolean'?saved.visible:true;gridSpacing=[8,16,32,64,128].includes(saved?.spacing)?saved.spacing:32;updateGridToggle();stage.classList.toggle('grid-hidden',!gridVisible);stage.style.setProperty('--grid-step',gridSpacing+'px');
  active=true;view.root.hidden=false;view.button.setAttribute('aria-pressed','true');view.button.title='レイアウトに戻る';view.buttonLabel.textContent='シーケンス';
  document.querySelector('.layout').classList.add('motion-layout-active');
  document.dispatchEvent(new Event('sequence-mode-changed'));
  for(const node of [view.source,document.getElementById('toggleObjectList')])lock(node);
  for(const node of view.button.parentElement.querySelectorAll('button:not(#motionToggle):not(#gridToggle)')){lock(node);toolbarLocks.set(node,node.getAttribute('aria-disabled'));node.setAttribute('aria-disabled','true');node.classList.add('motion-toolbar-disabled')}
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
  root.innerHTML='<div class="motion-canvas-area"><div class="motion-canvas-viewport"><div class="motion-preview"></div></div><div class="motion-navigation-slot"></div><div class="motion-sidebar"><section class="motion-properties motion-card property-control-surface workspace-theme-ui workspace-theme-properties workspace-theme-scroll"><h3>キーフレームプロパティ</h3><div class="motion-properties-body"><p class="hint motion-empty">タイムラインからクリップまたはオブジェクトを選択してください。</p><div class="motion-fields" hidden><strong class="motion-object-name"></strong><label>時刻（秒）<input data-motion-time type="number" min="0" max="60" step="0.1" value="0" disabled title="選択したキーフレームの時刻（複数選択時はまとめて移動）"></label><div class="field coordinate-fields motion-position-fields"></div><label class="motion-visibility">表示<select data-motion-visible><option value="show">表示</option><option value="hide">非表示</option><option value="grow">中心から拡大して表示</option><option value="fade-in">フェードイン</option><option value="fade-out">フェードアウト</option></select></label></div><p class="hint">追加ボタンをオブジェクトの時間軸へドラッグすると、1秒のクリップを作成できます。クリップはゴミ箱へドラッグして削除します。</p><p class="hint">位置や表示を変更するとキーフレーム（◆）が作成され、クリップと一緒に移動します。</p><p class="hint">シーケンスはブラウザー内に自動保存します。JSON書き出し・Google Drive同期は未対応です。</p></div></section></div></div><div class="motion-bottom"><div class="motion-playback"><div class="motion-playback-buttons"><button type="button" class="btn canvas-navigation-action" data-motion-rewind title="先頭へ戻る" aria-label="先頭へ戻る"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 3h2v14H3zM16 3v14L6 10z"/></svg></button><button type="button" class="btn canvas-navigation-action" data-motion-play title="再生" aria-label="再生" aria-pressed="false">'+playbackButtonMarkup(false)+'</button></div><output aria-label="再生位置と全体の長さ">0.0 / 0.0 秒</output></div><section class="motion-timeline motion-card"><h3><span class="motion-timeline-caption">タイムライン</span><span class="motion-time-scale" aria-label="タイムルーラー" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="60" aria-valuenow="0"><span>0秒</span><span>2秒</span><span>4秒</span><span>6秒</span><span>8秒</span><span>10秒</span><span class="motion-playhead" aria-hidden="true" title="ドラッグして再生位置を変更"></span></span></h3><div class="motion-timeline-scroll"><div class="motion-track-rows motion-object-list"></div><p class="hint motion-no-objects">このフェーズには編集できるオブジェクトがありません。</p></div></section></div>';
  const resize=document.createElement('div');resize.className='pane-height-resize motion-timeline-resize';resize.tabIndex=0;resize.setAttribute('role','separator');resize.setAttribute('aria-orientation','horizontal');resize.setAttribute('aria-label','時間軸とキャンバス・プロパティの高さ調整');resize.title='ドラッグまたは上下キーで高さ調整';root.querySelector('.motion-bottom').before(resize);
  const timeline=root.querySelector('.motion-timeline'),timelineScroll=timeline.querySelector('.motion-timeline-scroll');
  const timelineHeader=document.createElement('div');timelineHeader.className='motion-timeline-header';timelineHeader.append(timeline.querySelector('h3'));timeline.prepend(timelineHeader);
  const headingLine=document.createElement('div');headingLine.className='motion-timeline-heading-line';headingLine.setAttribute('aria-hidden','true');timeline.append(headingLine);
  const startActions=document.createElement('div');startActions.className='motion-clip-tools workspace-theme-properties';startActions.setAttribute('aria-label','クリップの追加・削除');timelineHeader.after(startActions);
  const startError=document.createElement('p');startError.className='motion-start-error hint';startError.setAttribute('role','status');root.querySelector('.motion-properties-body').append(startError);
  const horizontal=document.createElement('div');horizontal.className='motion-horizontal-scroll';horizontal.setAttribute('aria-label','時間軸の横スクロール');horizontal.innerHTML='<div></div>';timeline.append(horizontal);
  timeline.dataset.atStart='true';
  for(const scroller of [timelineScroll,horizontal,timelineHeader])scroller.addEventListener('scroll',()=>syncTimelineScroll(scroller.scrollLeft),{passive:true});
  const scale= root.querySelector('.motion-time-scale');
  startActions.onpointerdown=event=>{if(event.target.closest('button'))return;const caption=timelineHeader.querySelector('.motion-timeline-caption').getBoundingClientRect(),inset=parseFloat(getComputedStyle(scale).marginLeft)||0;if(event.clientX<caption.right+inset)return;chooseTime(event,scale);scale.focus({preventScroll:true})};
  startActions.onpointermove=event=>{if(timeDrag)return;const line=timeline.querySelector('.motion-playhead-line').getBoundingClientRect();startActions.style.cursor=!event.target.closest('button')&&Math.abs(event.clientX-(line.left+line.width/2))<=7?'ew-resize':''};startActions.onpointerleave=()=>startActions.style.removeProperty('cursor');
  scale.querySelectorAll('span:not(.motion-playhead)').forEach(tick=>tick.remove());
  for(let time=0;time<=durationMs;time+=1000){const tick=document.createElement('span');tick.textContent=(time/1000)+'秒';if(time===durationMs)tick.className='motion-last-tick';placeMarker(tick,time);scale.insertBefore(tick,scale.querySelector('.motion-playhead'))}
  const headLineViewport=document.createElement('div');headLineViewport.className='motion-playhead-line-viewport';headLineViewport.setAttribute('aria-hidden','true');headLineViewport.innerHTML='<div class="motion-playhead-line-track"><span class="motion-playhead-line"></span></div>';timeline.append(headLineViewport);headLineViewport.querySelector('.motion-playhead-line').onpointerdown=event=>{const key=keyAtPointer(event),clip=document.elementsFromPoint(event.clientX,event.clientY).map(node=>node.closest?.('.motion-row-clip')).find(node=>node&&view.rows.contains(node));if(key)key.onpointerdown(event);else if(clip)clip.onpointerdown(event);else chooseTime(event,scale)};
  const headLine=headLineViewport.querySelector('.motion-playhead-line');headLine.onpointermove=event=>{if(!timeDrag)headLine.style.cursor=keyAtPointer(event)||document.elementsFromPoint(event.clientX,event.clientY).some(node=>node.closest?.('.motion-row-clip'))?'grab':''};headLine.onpointerleave=()=>headLine.style.removeProperty('cursor');
  source.before(root);
  view={root,source,button,separator,buttonLabel,horizontal,timelineScroll,timelineHeader,propertiesTitle:root.querySelector('.motion-properties h3'),play:root.querySelector('[data-motion-play]'),rewind:root.querySelector('[data-motion-rewind]'),scale:root.querySelector('.motion-time-scale'),elapsed:root.querySelector('.motion-playback output'),timeInput:root.querySelector('[data-motion-time]'),navigationSlot:root.querySelector('.motion-navigation-slot'),preview:root.querySelector('.motion-preview'),viewport:root.querySelector('.motion-canvas-viewport'),rows:root.querySelector('.motion-track-rows'),noObjects:root.querySelector('.motion-no-objects'),empty:root.querySelector('.motion-empty'),fields:root.querySelector('.motion-fields'),name:root.querySelector('.motion-object-name'),visible:root.querySelector('[data-motion-visible]')};
  for(const axis of ['x','y']){const control=createPropertyNumberField({label:axis.toUpperCase()+'座標',rangeId:'motionPosition'+axis.toUpperCase(),numberId:'motionPosition'+axis.toUpperCase()+'Spin',valueId:'motionPosition'+axis.toUpperCase()+'Value',value:0,unit:' px',min:0,max:640,step:1,className:'motion-position-axis',linkLabel:true});view.fields.querySelector('.motion-position-fields').append(control.field);control.number.setAttribute('data-motion-'+axis,'');control.range.setAttribute('data-motion-'+axis+'-range','');view[axis]=control.number;view[axis+'Range']=control.range;view[axis+'Value']=control.value;control.number.disabled=control.range.disabled=true;
   bindPropertyEditSession([control.range],{onInput:input=>previewCoordinate(axis,input),onFinish:finishCoordinatePreview,onCancel:cancelCoordinatePreview,keyboard:true});}
  button.onclick=()=>active?leave():enter();
  Object.assign(view,{startActions,startError,startControls:[],startButtons:new Map()});
  const bandFields=document.createElement('div');bandFields.className='motion-band-fields';bandFields.hidden=true;bandFields.innerHTML='<label>名前<input type="text" maxlength="80" data-motion-band-name></label><div class="motion-coordinates"><label>開始（秒）<input type="number" min="0" max="60" step="0.1" data-motion-band-start></label><label>終了（秒）<input type="number" min="0" max="60" step="0.1" data-motion-band-end></label></div>';view.fields.after(bandFields);
  const groupColorRow=document.createElement('div');groupColorRow.className='motion-group-color';groupColorRow.hidden=true;groupColorRow.innerHTML='<label>グループ色</label><div class="motion-coordinates motion-group-color-controls"><div data-motion-group-color></div><button type="button" class="btn" data-motion-group-color-reset>標準に戻す</button></div>';bandFields.append(groupColorRow);view.groupColorRow=groupColorRow;view.groupColor=groupColorRow.querySelector('[data-motion-group-color]');view.groupColorReset=groupColorRow.querySelector('[data-motion-group-color-reset]');view.groupColorReset.onclick=()=>setClipGroupColor(null);
  Object.assign(view,{bandFields,bandName:bandFields.querySelector('[data-motion-band-name]'),bandStart:bandFields.querySelector('[data-motion-band-start]'),bandEnd:bandFields.querySelector('[data-motion-band-end]')});
  const appearanceFields=document.createElement('div');appearanceFields.className='motion-appearance';appearanceFields.hidden=true;appearanceFields.innerHTML='<label>所要時間（秒）<input data-motion-appearance-duration type="number" min="0.1" max="60" step="0.1" value="1"></label>';view.visible.closest('label').after(appearanceFields);
  Object.assign(view,{appearanceFields,appearanceDuration:appearanceFields.querySelector('input'),appearanceDurationRow:appearanceFields.querySelector('label')});view.appearanceDuration.onchange=changeVisibility;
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
  view.play.onclick=play;view.rewind.onclick=()=>{finishScrub(null);finishMove(null,true);setTime(0);syncTimelineScroll(0)};
  view.scale.onpointerdown=event=>{chooseTime(event,view.scale);view.scale.focus({preventScroll:true})};
  view.scale.onkeydown=event=>{const change=event.key==='ArrowLeft'?-stepMs:event.key==='ArrowRight'?stepMs:null;if(change!==null||['Home','End'].includes(event.key)){event.preventDefault();event.stopPropagation();setTime(event.key==='Home'?0:event.key==='End'?durationMs:draft.time+change)}};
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
  // The prototype cannot execute normal object editing through a retained canvas selection.
  window.addEventListener('keydown',event=>{if(!active)return;if(event.key==='Escape'&&(pointerDrag||timeDrag)){finishScrub(null,true);finishMove(null,true);event.preventDefault();event.stopImmediatePropagation();return}if(event.target.closest?.('#contentPanel')||event.target.closest?.('input,textarea,select,[contenteditable="true"]'))return;if((event.ctrlKey||event.metaKey)&&['z','y'].includes(event.key.toLowerCase())){event.preventDefault();event.stopImmediatePropagation();sequenceHistoryAction(event.key.toLowerCase()==='y'||event.shiftKey);return}if(event.key==='Escape'&&(pointerDrag||timeDrag)){finishScrub(null,true);finishMove(null,true);event.preventDefault();event.stopImmediatePropagation();return}if(event.key==='Escape'&&selectedKeys.size){clearKeySelection();event.preventDefault();event.stopImmediatePropagation();return}if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='g'){event.preventDefault();event.stopImmediatePropagation();groupClips(event.shiftKey);return}if(event.key==='F2'&&selectedBand){event.preventDefault();event.stopImmediatePropagation();renameClip();return}if(event.key==='Delete'){if(selectedBand)deleteBand();else deleteKey();event.preventDefault();event.stopImmediatePropagation();return}if(['Backspace','F2'].includes(event.key)||(event.ctrlKey||event.metaKey)&&['v','x','d','z','y','g'].includes(event.key.toLowerCase())){event.preventDefault();event.stopImmediatePropagation()}},true);
  // Keep navigation and pane disclosure live, but block row editing and reordering
  // before their delegated handlers can change ordinary content data.
  for(const type of ['pointerdown','click','dblclick','contextmenu','dragstart','dragover','drop','input','change','keydown'])window.addEventListener(type,event=>{
   if(!active||!(event.target instanceof Element))return;
   const target=event.target,inContent=target.closest('#contentPanel,#contentOptions');
   if(target.closest(contentEdits)||inContent&&['dblclick','contextmenu','dragstart','dragover','drop'].includes(type)||inContent&&type==='keydown'&&(['Delete','Backspace','F2','ContextMenu'].includes(event.key)||event.shiftKey&&event.key==='F10'||(event.ctrlKey||event.metaKey)&&['x','v','d','z','y'].includes(event.key.toLowerCase()))){event.preventDefault();event.stopImmediatePropagation()}
  },true);
  refresh();
 }
 desktop.addEventListener('change',()=>{if(!desktop.matches){leave();if(view){view.button.hidden=true;view.separator.hidden=true}}else{install();scheduleRefresh()}});
 window.addEventListener('beforeunload',event=>{flushSequences();if(pendingSequences.size||storageWorker){event.preventDefault();event.returnValue=''}});
 window.addEventListener('blur',()=>flushSequences());document.addEventListener('visibilitychange',()=>{if(document.hidden)flushSequences()});
 window.Bolxiv.motion={setClipGroupColor,scheduleRefresh,leave,history:sequenceHistoryAction,get canUndo(){return !!sequenceCanHistory(false)},get canRedo(){return !!sequenceCanHistory(true)},get active(){return active},get navigationHost(){return active&&available()?view.navigationSlot:null},flush:flushSequences,get saving(){return !!(pendingSequences.size||storageWorker)},async prepareClear(){storageClearing=true;clearTimeout(storageTimer);pendingSequences.clear();if(storageWorker)await storageWorker;leave()},finishClear(success){if(success){drafts.clear();storedSequences.clear();identitySaved.clear();sequenceStatus('保存済み')}storageClearing=false}};install();initializeSequences();
})();

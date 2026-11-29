// PC-only sequence editor. Records persist separately from normal content and Drive data.
(()=>{
 const desktop=matchMedia('(min-width:851px)');
 let view=null,active=false,queued=false,owner=null,page=null,picked=null,preview=null;
 const locks=new Map();
 const toolbarLocks=new Map();
 const drafts=new Map(),rows=new Map(),objects=new Map(),storedSequences=new Map(),pendingSequences=new Map(),identitySaved=new Set();
 let sequenceDb=null,storageReady=false,storageFailure=null,storageTimer=0,storageWorker=null,storageClearing=false,storageWarned=false;
 const sequencePrefix='bolxiv-sequence:';
 const supportsGrow=item=>item?.type==='circle'||item?.type==='icon'&&item.iconName==='AoE 円範囲';
 const sequenceObject=item=>item&&item.type!=='text';
 const effectDuration=frame=>['grow','fade-in','fade-out'].includes(frame.appearance?.type)?frame.appearance.duration:0;
 function sequenceStatus(text){window.BolxivSaveStatus.set('sequence',text)}
 function encodeDraft(value){return JSON.parse(JSON.stringify({schema:1,starts:value.starts,bases:[...value.bases],tracks:[...value.tracks],motions:[...value.motions],order:value.order??null}))}
 function decodeDraft(value){
  if(value?.schema!==1||!Array.isArray(value.starts)||!value.starts.length)throw Error('シーケンス保存データの形式が不正です');
  const copy=JSON.parse(JSON.stringify(value));
  if(copy.order!=null&&(!Array.isArray(copy.order)||copy.order.some(id=>typeof id!=='string')||new Set(copy.order).size!==copy.order.length))throw Error('シーケンスの行順が不正です');
  if(copy.starts.some(group=>typeof group.id!=='string'||!Number.isFinite(group.time)||!Number.isFinite(group.end)||group.time<0||group.end>30000||group.end-group.time<100))throw Error('シーケンスの期間が不正です');
  const bases=new Map(copy.bases),tracks=new Map(copy.tracks),motions=new Map(copy.motions),groups=new Map(copy.starts.map(group=>[group.id,group]));
  if(groups.size!==copy.starts.length)throw Error('開始タイミングの識別情報が重複しています');
  for(const [id,items]of motions)if(typeof id!=='string'||!Array.isArray(items)||items.some(item=>typeof item.id!=='string'||!groups.has(item.startId))||new Set(items.map(item=>item.id)).size!==items.length)throw Error('動きの保存データが不正です');
  for(const [id,frames]of tracks){if(!Array.isArray(frames)||!motions.has(id)||new Set(frames.map(frame=>frame.time)).size!==frames.length)throw Error('時刻の保存データが不正です');for(const frame of frames){const motion=motions.get(id).find(motion=>motion.id===frame.motionId),group=motion&&groups.get(motion.startId);if(!group||!Number.isFinite(frame.time)||frame.time<group.time||frame.time>group.end||('x'in frame&&(!Number.isFinite(frame.x)||!Number.isFinite(frame.y)))||('visible'in frame&&typeof frame.visible!=='boolean'))throw Error('時刻の保存データが不正です')}frames.sort((a,b)=>a.time-b.time)}
  for(const [id,frames]of tracks)for(const frame of frames)if(frame.appearance){const group=groups.get(motions.get(id).find(motion=>motion.id===frame.motionId).startId);if(!['grow','fade-in','fade-out'].includes(frame.appearance.type)||frame.visible!==(frame.appearance.type!=='fade-out')||!Number.isInteger(frame.appearance.duration)||frame.appearance.duration<100||frame.time+frame.appearance.duration>group.end)throw Error('表示エフェクトの保存データが不正です')}
  return {time:0,starts:copy.starts,bases,tracks,motions,activeMotions:new Map(),order:copy.order??null};
 }
 function sequenceTransaction(mode,action){return new Promise((resolve,reject)=>{let tx;try{if(storageFailure)throw storageFailure;tx=sequenceDb.transaction('boards',mode);tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error||Error('シーケンスの保存が中断されました'));tx.onerror=()=>{};const store=tx.objectStore('boards');if(mode==='readwrite')window.BolxivSession.guardWrite(store,tx,()=>action(store));else action(store)}catch(error){if(tx)try{tx.abort()}catch{}reject(error)}})}
 function reportStorageFailure(error){sequenceStatus('未保存');console.warn('Sequence persistence failed',error);if(!storageWarned){storageWarned=true;notifyFailure('シーケンスを自動保存できませんでした',{error,retained:'編集内容はこの画面に残っています',action:'この画面を閉じずに、ブラウザーの保存容量・設定を確認してください。次の編集時に再試行します。'})}}
 async function flushSequences(){
  clearTimeout(storageTimer);storageTimer=0;if(storageWorker)return storageWorker;if(storageClearing||!pendingSequences.size)return;
  storageWorker=(async()=>{while(pendingSequences.size&&!storageClearing){const [id,value]=pendingSequences.entries().next().value;try{
   if(!window.BolxivSession.owned)throw Error('保存先を使用する権限がありません');
   if(!identitySaved.has(id)){if(!persistBoardSafely(JSON.stringify(boardSaveState()),true))throw Error('フェーズの識別情報を保存できません');await window.boardStorage.flush();identitySaved.add(id)}
   sequenceStatus('保存中…');await sequenceTransaction('readwrite',store=>store.put(value,sequencePrefix+id));storedSequences.set(id,value);if(pendingSequences.get(id)===value)pendingSequences.delete(id);
  }catch(error){reportStorageFailure(error);break}}
  if(!pendingSequences.size&&!storageClearing){storageWarned=false;sequenceStatus('保存済み')}
  })().finally(()=>{storageWorker=null});return storageWorker;
 }
 function persistDraft(){if(!active||!draft||storageClearing)return;const id=owner?.pageSequenceIds?.[owner.pages.indexOf(page)];if(!id)return;const value=encodeDraft(draft);if(JSON.stringify(value)===JSON.stringify(pendingSequences.get(id)||storedSequences.get(id)))return;pendingSequences.set(id,value);sequenceStatus('未保存の変更あり');clearTimeout(storageTimer);storageTimer=setTimeout(flushSequences,180)}
 async function initializeSequences(){try{
  sequenceDb=await new Promise((resolve,reject)=>{const request=indexedDB.open('tactica-board-storage',2);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);request.onblocked=()=>reject(Error('シーケンスの保存先を開けません'))});
  sequenceDb.onversionchange=()=>{sequenceDb.close();storageFailure=Error('保存先が更新されました。再読み込みしてください')};
  await sequenceTransaction('readonly',store=>{const request=store.openCursor(IDBKeyRange.bound(sequencePrefix,sequencePrefix+'\uffff'));request.onsuccess=()=>{const entry=request.result;if(entry){const id=String(entry.key).slice(sequencePrefix.length);storedSequences.set(id,entry.value);identitySaved.add(id);entry.continue()}}});storageReady=true;sequenceStatus('保存済み');
 }catch(error){storageFailure=error;console.warn('Sequence storage initialization failed',error)}scheduleRefresh()}
 const durationMs=30000,stepMs=100;
 let recordingBand=null,selectedBand=null;
 let layoutGridBefore=null;
 let timelineResize=null,preferredTimelineHeight=null;
 let reorderSource=null,reorderTarget=null,rowDragOwner=null;
 const reorderType='application/x-bolxiv-sequence-row';
 function clearReorderTarget(){if(reorderTarget){clearListDropState(reorderTarget);reorderTarget=null}}
 function endRowReorder(){if(pointerDrag?.fromList){finishMove(null,true);markActiveKey()}view?.preview.classList.remove('motion-list-drop-target');clearReorderTarget();reorderSource=null;rowDragOwner=null}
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
  button.ondragstart=event=>{if(!canReorderRows()){event.preventDefault();return}reorderSource=id;rowDragOwner={owner:data,page:current()};event.dataTransfer.setData(reorderType,id);event.dataTransfer.effectAllowed='move'};
  button.ondragover=event=>{if(!reorderSource||reorderSource===id||!canReorderRows()||!Array.from(event.dataTransfer.types).includes(reorderType))return;event.preventDefault();event.stopPropagation();const after=event.clientY>button.getBoundingClientRect().top+button.offsetHeight/2;if(reorderTarget!==button){clearReorderTarget();reorderTarget=button}setListDropState(button,{over:true,before:!after,after});event.dataTransfer.dropEffect='move'};
  button.ondragleave=event=>{if(!button.contains(event.relatedTarget)&&reorderTarget===button)clearReorderTarget()};
  button.ondrop=event=>{if(!reorderSource||!canReorderRows()||!Array.from(event.dataTransfer.types).includes(reorderType))return;event.preventDefault();event.stopPropagation();reorderRows(reorderSource,id,event.clientY>button.getBoundingClientRect().top+button.offsetHeight/2);endRowReorder()};
  button.ondragend=endRowReorder;
 }
 let draft=null,pointerDrag=null,timeDrag=null,activeKey=null,pickedItem=null,playback=null,animationFrame=0;
 const selectedKeys=new Map();
 function clearKeySelection(){for(const item of selectedKeys.values())item.key.classList.remove('motion-key-selected');selectedKeys.clear()}
 function pickKey(id,frame,key,additive=false){
  if(additive&&selectedKeys.has(frame)){selectedKeys.delete(frame);key.classList.remove('motion-key-selected');return false}
  if(!additive&&!selectedKeys.has(frame))clearKeySelection();
  selectedKeys.set(frame,{id,frame,key});key.classList.add('motion-key-selected');return true;
 }
 const seconds=time=>(time/1000).toFixed(1),rounded=value=>Math.round(value*100)/100;
 const bandColors=['#3578c8','#ca7424','#32845d','#8858b5','#bd537d','#20878e','#9b8227','#c65349'];
 const fixedBand=group=>group===draft.starts[0];
 const bandColor=group=>fixedBand(group)?'var(--workspace-content-ink,var(--blue,#4769b3))':bandColors[(Number(group.id.replace('start-',''))||draft.starts.indexOf(group))%bandColors.length];
 function dropBand(event){if(!event)return null;for(const node of document.elementsFromPoint(event.clientX,event.clientY)){const button=node.closest?.('.motion-start-handle');if(button&&view.starts.contains(button))return draft.starts.find(group=>group.id===button.dataset.startId)||null}return null}
 function keyAtPointer(event){return document.elementsFromPoint(event.clientX,event.clientY).map(node=>node.closest?.('.motion-keyframe')).find(node=>node&&view.rows.contains(node))}
 function keyMoveProposal(gesture,group=null){
  const original=groupFor(frameMotion(gesture.id,gesture.frame)),delta=group?group.time-original.time:gesture.targetTime-gesture.originalTime,keys=gesture.keys||[{id:gesture.id,frame:gesture.frame,key:gesture.key,originalTime:gesture.originalTime}],moving=new Set(keys.map(item=>item.frame));
  const records=keys.map(item=>({...item,time:item.originalTime+delta,group:group||groupFor(frameMotion(item.id,item.frame))}));let reason='';
  for(const item of records){if(!inBand(item.group,item.time)){reason='キーがクリップ範囲外です';break}if(!inBand(item.group,item.time+effectDuration(item.frame))){reason='効果がクリップ内に収まりません';break}if(gesture.fixedTimes?gesture.fixedTimes.get(item.id)?.has(item.time):(draft.tracks.get(item.id)||[]).some(frame=>!moving.has(frame)&&frame.time===item.time)){reason='同じ時刻にキーがあります';break}}
  return {time:gesture.originalTime+delta,valid:!reason,reason,records};
 }
 function clearKeyDragFeedback(gesture){view.root.classList.remove('motion-key-dragging');for(const item of gesture.keys||[{key:gesture.key}])item.key?.classList.remove('motion-key-drag-source');gesture.dropButton?.classList.remove('motion-key-drop-target','motion-key-drop-invalid');gesture.ghost?.remove()}
 function showKeyDragFeedback(gesture,event){
  if(!gesture.ghost){const ghost=document.createElement('div');ghost.className='motion-key-drag-ghost';ghost.setAttribute('aria-hidden','true');ghost.append(gesture.key.querySelector('svg').cloneNode(true));const caption=document.createElement('span');ghost.append(caption);document.body.append(ghost);gesture.ghost=ghost;gesture.ghostCaption=caption;gesture.sourceColor=getComputedStyle(gesture.key).color;for(const item of gesture.keys)item.key.classList.add('motion-key-drag-source')}
  const group=dropBand(event),button=group&&view.startButtons.get(group.id),proposal=keyMoveProposal(gesture,group);
  if(gesture.dropButton!==button){gesture.dropButton?.classList.remove('motion-key-drop-target','motion-key-drop-invalid');gesture.dropButton=button;gesture.dropColor=button?getComputedStyle(button).backgroundColor:gesture.sourceColor}
  button?.classList.add('motion-key-drop-target');button?.classList.toggle('motion-key-drop-invalid',!proposal.valid);
  const ghost=gesture.ghost;ghost.style.color=gesture.dropColor||gesture.sourceColor;ghost.style.left=Math.min(event.clientX+12,innerWidth-224)+'px';ghost.style.top=Math.max(18,Math.min(event.clientY,innerHeight-18))+'px';ghost.classList.toggle('motion-key-drop-invalid',!!proposal&&!proposal.valid);
  gesture.ghostCaption.textContent=proposal.valid?((gesture.keys.length>1?gesture.keys.length+'個 · ':'')+(group?group.name+' · ':'')+seconds(proposal.time)+'秒'):proposal.reason;
  return proposal;
 }
 const motionFor=id=>draft?.motions.get(id)?.find(motion=>motion.id===draft.activeMotions.get(id))||draft?.motions.get(id)?.[0];
 const groupFor=motion=>draft?.starts.find(group=>group.id===(motion?.startId||draft.starts[0].id));
 const frameMotion=(id,frame)=>draft.motions.get(id)?.find(motion=>motion.id===frame.motionId);
 const startGroup=id=>groupFor(motionFor(id));
 function nextMotionId(motions){let index=0;while(motions.some(motion=>motion.id==='motion-'+index))index++;return 'motion-'+index}
 function ensureMotion(id,group){const motions=draft.motions.get(id);let motion=motions.find(motion=>motion.startId===group.id);if(!motion){motion={id:nextMotionId(motions),name:'動き'+(motions.length+1),startId:group.id};motions.push(motion)}return motion}
 function selectRecordingBand(group,{inspect=false}={}){recordingBand=group.id;view.root.style.setProperty('--motion-cursor-color',bandColor(group));if(inspect){selectObject(null);selectedBand=group.id;view.empty.hidden=true;updateBandProperties()}reportStartError();markActiveKey()}
 function updateBandProperties(force=false){
  const group=draft?.starts.find(group=>group.id===selectedBand);view.bandFields.hidden=!group;
  if(view.bandDeleteAction)view.bandDeleteAction.disabled=!group||fixedBand(group)||!!playback||!!pointerDrag||!!timeDrag;
  if(!group)return;
  const color=bandColor(group);if(view.bandFields.style.getPropertyValue('--motion-band-color')!==color)view.bandFields.style.setProperty('--motion-band-color',color);
  const blocked=!!playback||!!pointerDrag||!!timeDrag;
  for(const [input,value]of [[view.bandName,group.name],[view.bandStart,seconds(group.time)],[view.bandEnd,seconds(group.end)]]){if((force||document.activeElement!==input)&&input.value!==value)input.value=value;input.disabled=blocked}
  view.bandStart.readOnly=view.bandEnd.readOnly=fixedBand(group);view.bandRemove.disabled=blocked||fixedBand(group);
 }
 function changeBandProperty(kind){
  const group=draft?.starts.find(group=>group.id===selectedBand);if(!group||playback||pointerDrag||timeDrag)return;
  if(kind==='name'){const name=view.bandName.value.trim();if(!name){updateBandProperties(true);return}group.name=name}
  else{
   if(fixedBand(group)){updateBandProperties(true);return}
   const input=kind==='start'?view.bandStart:view.bandEnd,time=Math.round(Number(input.value)*1000/stepMs)*stepMs;
   const valid=input.value!==''&&Number.isFinite(time)&&time>=0&&time<=durationMs;
   if(!valid||(kind==='start'?!moveStart(group,time):time<group.time+stepMs||time<lastBandKey(group))){const message='クリップの範囲や設定済みの◆が不正になるため変更できません。';reportStartError(message);notify(message);updateBandProperties(true);return}
   if(kind==='end')group.end=time;
  }
  reportStartError();updateStartViews(true);updateBandProperties(true);
 }
 function deleteBand(){
  const group=draft?.starts.find(group=>group.id===selectedBand);if(!group||fixedBand(group)||playback||pointerDrag||timeDrag)return;
  for(const [id,motions]of draft.motions){
   const removed=new Set(motions.filter(motion=>motion.startId===group.id).map(motion=>motion.id));if(!removed.size)continue;
   const frames=draft.tracks.get(id)||[],remaining=frames.filter(frame=>!removed.has(frame.motionId)),row=rows.get(id);
   for(const frame of frames)if(removed.has(frame.motionId)){row?.markers.get(frame.time)?.remove();row?.markers.delete(frame.time)}
   if(remaining.length)draft.tracks.set(id,remaining);else{draft.tracks.delete(id);draft.bases.delete(id)}
   const kept=motions.filter(motion=>!removed.has(motion.id));if(!kept.length)kept.push({id:'motion-0',name:'動き1',startId:draft.starts[0].id});draft.motions.set(id,kept);
   if(!kept.some(motion=>motion.id===draft.activeMotions.get(id)))draft.activeMotions.set(id,kept[0].id);
  }
  draft.starts.splice(draft.starts.indexOf(group),1);renderStarts();selectRecordingBand(draft.starts[0],{inspect:true});updateStartViews(true);notify('クリップと所属する時刻設定を削除しました');
 }
 function rebuildRegions(){
  const ends=[];
  for(const group of [draft.starts[0],...draft.starts.slice(1).sort((a,b)=>a.time-b.time||a.id.localeCompare(b.id))]){let lane=ends.findIndex(end=>end<=group.time);if(lane<0)lane=ends.length;ends[lane]=group.end;const button=view.startButtons.get(group.id);if(button){placeMarker(button,group.time);button.style.setProperty('--motion-band-color',bandColor(group));button.style.width=(group.end-group.time)/durationMs*100+'%';button.style.top=(4+lane*14)+'px';button.dataset.lane=String(lane);button.title=group.name+'：'+seconds(group.time)+'〜'+seconds(group.end)+(fixedBand(group)?'秒（固定・クリックで記録先に選択）':'秒（中央で移動・左右端で期間変更）');button.setAttribute('aria-label',button.title)}}
  const height=Math.max(36,ends.length*14+8)+'px';if(view.root.style.getPropertyValue('--motion-start-height')!==height)view.root.style.setProperty('--motion-start-height',height);
 }
 function reportStartError(message=''){view.startError.textContent=message}
 function updateClipPicker(){
  const group=picked?startGroup(picked):draft?.starts.find(group=>group.id===recordingBand);if(!group)return;
  view.startSelect.value=group.id;view.startSelect.style.setProperty('--motion-band-color',bandColor(group));const name=group.name+'（'+seconds(group.time)+'〜'+seconds(group.end)+'秒）';view.startSelect.title=name;view.startSelect.setAttribute('aria-label','開始タイミング：'+name);
 }
 function closeClipPicker(focus=false){if(view?.clipMenu)setMenuOpen(view.clipMenu,false,{trigger:view.startSelect,restoreFocus:focus})}
 function openClipPicker(){
  if(!active||!pickedItem||view.startSelect.disabled)return;if(!view.clipMenu.hidden){closeClipPicker(true);return}
  closeColorPopovers();const menu=view.clipMenu;menu.replaceChildren();
  for(const group of draft.starts){const option=document.createElement('button');option.type='button';option.className='motion-clip-option';option.dataset.clipId=group.id;option.setAttribute('role','menuitemradio');option.setAttribute('aria-label',group.name+'（'+seconds(group.time)+'〜'+seconds(group.end)+'秒）');option.title=option.getAttribute('aria-label');setMenuChecked(option,group.id===startGroup(picked).id);const bar=document.createElement('span');bar.className='motion-clip-color';bar.setAttribute('aria-hidden','true');bar.style.setProperty('--motion-band-color',getComputedStyle(view.startButtons.get(group.id)).backgroundColor);option.append(bar);option.onclick=()=>{view.startSelect.value=group.id;changeStartGroup();updateClipPicker();closeClipPicker(true)};menu.append(option)}
  prepareMenuPresentation(menu);setMenuOpen(menu,true,{trigger:view.startSelect});const bounds=view.startSelect.getBoundingClientRect();menu.style.width=bounds.width+'px';menu.style.maxHeight=Math.max(40,innerHeight-16)+'px';menu.style.left=Math.max(8,Math.min(bounds.left,innerWidth-menu.offsetWidth-8))+'px';menu.style.top=Math.max(8,Math.min(bounds.bottom+4,innerHeight-menu.offsetHeight-8))+'px';(menu.querySelector('[aria-checked="true"]')||menu.firstElementChild)?.focus({preventScroll:true});
 }
 function updateStartViews(save=false){
  for(const row of rows.values())for(const [time,button]of row.markers)describeMarker(button,row,time);
  updateClipPicker();
  rebuildRegions();
  setTime(draft.time,{snap:false});
  updateBandProperties();
  if(save)persistDraft();
 }
 function latestStart(group){let latest=durationMs;for(const [id,frames]of draft.tracks)for(const frame of frames)if(groupFor(frameMotion(id,frame)).id===group.id)latest=Math.min(latest,group.time+durationMs-frame.time-effectDuration(frame));return latest}
 function shiftRecords(matches,delta){
  const changed=[];
  for(const [id,frames]of draft.tracks){if(!frames.some(frame=>matches(id,frame)))continue;const times=new Set();for(const frame of frames){const time=frame.time+(matches(id,frame)?delta:0);if(time<0||time+effectDuration(frame)>durationMs||times.has(time)){reportStartError('◆が重なるか30秒を超えるため変更できません。');return false}times.add(time);if(matches(id,frame))changed.push({id,frame,old:frame.time,time,button:rows.get(id)?.markers.get(frame.time)})}}
  for(const record of changed)rows.get(record.id)?.markers.delete(record.old);
  for(const {id,frame,time,button}of changed){frame.time=time;if(button)rows.get(id).markers.set(time,button)}
  for(const id of new Set(changed.map(record=>record.id)))draft.tracks.get(id).sort((a,b)=>a.time-b.time);reportStartError();return true;
 }
 function lastBandKey(group){let last=group.time;for(const [id,frames]of draft.tracks)for(const frame of frames)if(groupFor(frameMotion(id,frame))===group)last=Math.max(last,frame.time+effectDuration(frame));return last}
 function moveStart(group,time,end=group.end){if(fixedBand(group))return false;if(time<0||end>durationMs||end-time<stepMs||lastBandKey(group)+time-group.time>end)return false;if(!shiftRecords((id,frame)=>groupFor(frameMotion(id,frame))===group,time-group.time))return false;group.time=time;group.end=end;return true}
 function chooseFrameMotion(id,time){const frame=draft.tracks.get(id)?.find(frame=>frame.time===time);if(frame){draft.activeMotions.set(id,frame.motionId);selectRecordingBand(groupFor(frameMotion(id,frame)));updateClipPicker()}}
 function inBand(group,time){return time>=group.time&&time<=group.end}
 function reportOutsideBand(){const message='クリップの範囲外には設定できません。クリップの範囲内の時刻を選んでください。';reportStartError(message);notify(message)}
 function recordAt(id,time,requiredDuration=null){
  const target=recordingBand?draft.starts.find(group=>group.id===recordingBand):startGroup(id);
  const existing=draft.tracks.get(id)?.find(frame=>frame.time===time);if(!inBand(target,time)||!inBand(target,time+(requiredDuration??(existing?effectDuration(existing):0)))){reportOutsideBand();return null}
  let frames=draft.tracks.get(id);if(!frames){frames=[];draft.tracks.set(id,frames)}let frame=frames.find(frame=>frame.time===time);
  const motion=motionFor(id);if(recordingBand){const chosen=motion.startId===target.id?motion:ensureMotion(id,target);draft.activeMotions.set(id,chosen.id);if(frame)frame.motionId=chosen.id;return finishRecord(chosen)}if(frame&&frame.motionId!==motion.id){reportStartError('この時刻には別の動きの◆があります。');return null}
  return finishRecord(motion);function finishRecord(chosen){if(!frame){frame={time,motionId:chosen.id};frames.push(frame);frames.sort((a,b)=>a.time-b.time)}reportStartError();updateClipPicker();return frame}
 }
 function renderStarts(){
  view.startControls=[];view.startButtons=new Map();view.startRegions=new Map();view.starts.replaceChildren();view.startActions.replaceChildren();
  for(const group of draft.starts){
   const button=document.createElement('button');button.type='button';button.className='motion-start-handle';button.dataset.startId=group.id;button.dataset.fixed=String(fixedBand(group));button.innerHTML=fixedBand(group)?'':'<span data-band-edge="left" aria-hidden="true"></span><span data-band-edge="right" aria-hidden="true"></span>';
   button.onpointerdown=event=>{if(!active||playback||pointerDrag||timeDrag||event.button!==0||event.isPrimary===false)return;event.preventDefault();event.stopPropagation();if(fixedBand(group)){selectRecordingBand(group,{inspect:true});return}const bounds=view.starts.getBoundingClientRect();timeDrag={pointerId:event.pointerId,surface:view.starts,left:bounds.left,width:bounds.width,startX:event.clientX,startY:event.clientY,startTime:draft.time,owner:data,page:current(),moved:false,group,edge:event.target.dataset.bandEdge||'move',originalStart:group.time,originalEnd:group.end};button.classList.add('motion-band-dragging');view.starts.setPointerCapture(event.pointerId)};
   button.onclick=event=>{if(event.detail===0&&!playback&&!pointerDrag&&!timeDrag)selectRecordingBand(group,{inspect:true})};
   button.onkeydown=event=>{if(fixedBand(group)||!['ArrowLeft','ArrowRight'].includes(event.key)||playback||pointerDrag||timeDrag)return;event.preventDefault();event.stopPropagation();const width=group.end-group.time,time=Math.max(0,Math.min(durationMs-width,latestStart(group),group.time+(event.key==='ArrowLeft'?-stepMs:stepMs)));moveStart(group,time,time+width);updateStartViews(true)};view.starts.append(button);view.startButtons.set(group.id,button);view.startControls.push(button);
  }
  const add=document.createElement('button');add.type='button';add.className='heading-icon-action';add.dataset.motionBandAdd='';add.innerHTML='<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4v12M4 10h12"/></svg>';add.title='動きのクリップを追加';add.setAttribute('aria-label',add.title);add.onclick=()=>{if(playback||pointerDrag||timeDrag)return;let index=draft.starts.length;while(draft.starts.some(group=>group.id==='start-'+index))index++;const time=Math.min(durationMs-stepMs,Math.round(draft.time/stepMs)*stepMs);draft.starts.push({id:'start-'+index,name:index<26?String.fromCharCode(65+index):String(index+1),time,end:Math.min(durationMs,time+5000)});renderStarts();updateStartViews(true)};view.startActions.append(add);view.startControls.push(add);
  const remove=document.createElement('button');remove.type='button';remove.className='heading-icon-action';remove.dataset.motionBandDelete='';remove.title='選択したクリップを削除';remove.setAttribute('aria-label',remove.title);remove.append(document.querySelector('#clearBtn svg').cloneNode(true));remove.disabled=true;remove.onclick=deleteBand;view.bandDeleteAction=remove;view.startActions.append(remove);
 }
 function changeStartGroup(){
  if(!pickedItem||playback||pointerDrag||timeDrag)return;
  const group=draft.starts.find(group=>group.id===view.startSelect.value);if(!group)return;
  const motion=motionFor(picked),delta=group.time-groupFor(motion).time;
  if((draft.tracks.get(picked)||[]).some(frame=>frame.motionId===motion.id&&(!inBand(group,frame.time+delta)||!inBand(group,frame.time+delta+effectDuration(frame))))){reportOutsideBand();view.startSelect.value=startGroup(picked).id;return}
  if(!shiftRecords((id,frame)=>id===picked&&frame.motionId===motion.id,delta)){view.startSelect.value=startGroup(picked).id;return}
  motion.startId=group.id;group.end=Math.max(group.end,...(draft.tracks.get(picked)||[]).filter(frame=>frame.motionId===motion.id).map(frame=>frame.time));reportStartError();selectRecordingBand(group);updateStartViews(true);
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
 function showPosition(position){view.x.value=String(rounded(position.x));view.y.value=String(rounded(position.y))}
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
  if(timed&&(view.appearanceDuration.value===''||!Number.isFinite(duration)||duration<100||draft.time+duration>group.end)){const message='エフェクトがクリップ内に収まる時間を指定してください。';reportStartError(message);notify(message);updateAppearanceControls(true);return}
  const frame=recordAt(picked,draft.time,duration);if(!frame){setTime(draft.time);updateAppearanceControls(true);return}frame.visible=action!=='hide'&&action!=='fade-out';
  if(timed)frame.appearance={type:action,duration};else delete frame.appearance;
  reportStartError();renderMarker(picked,draft.time);describeMarker(rows.get(picked).markers.get(draft.time),rows.get(picked),draft.time);setTime(draft.time,{snap:false});updateAppearanceControls(true);persistDraft();
 }
 function deleteKey(){
  if(!active||!activeKey||playback||pointerDrag||timeDrag)return;
  const frames=draft.tracks.get(picked),time=draft.time,index=frames?.findIndex(frame=>frame.time===time);if(index==null||index<0)return;
  selectedKeys.delete(frames[index]);frames.splice(index,1);if(!frames.length){draft.tracks.delete(picked);draft.bases.delete(picked)}
  activeKey.remove();rows.get(picked).markers.delete(time);activeKey=null;setTime(draft.time,{snap:false});persistDraft();
 }
 function markActiveKey(){
  const next=rows.get(picked)?.markers.get(draft.time)||null;
  if(activeKey!==next){activeKey?.setAttribute('aria-pressed','false');next?.setAttribute('aria-pressed','true');activeKey=next}
  updateBandProperties();updateAppearanceControls();const blocked=!!playback||!!pointerDrag||!!timeDrag;view.removeKey.disabled=!next||blocked;view.visible.disabled=!pickedItem||blocked||(!recordingBand&&draft.time<groupFor(motionFor(picked)).time);view.startSelect.disabled=!pickedItem||blocked;for(const control of view.startControls)if(control.disabled!==blocked)control.disabled=blocked;
 }
 function pausePlayback(){
  if(!playback)return;
  playback=null;if(animationFrame)cancelAnimationFrame(animationFrame);animationFrame=0;
  view.play.textContent='▶ 再生';view.play.setAttribute('aria-label','再生');view.play.setAttribute('aria-pressed','false');view.preview.inert=false;view.root.classList.remove('motion-playing');
  markActiveKey();
 }
 function play(){
  if(!active||!available())return;
  if(playback){pausePlayback();return}
  finishScrub(null);finishMove(null,true);
  if(draft.time>=durationMs)setTime(0);
  const session={owner:data,page:current(),startTime:draft.time,startedAt:performance.now(),items:current().filter(item=>!item.locked&&draft.tracks.has(item.id)&&objects.has(item.id))};
  playback=session;view.play.textContent='⏸ 一時停止';view.play.setAttribute('aria-label','一時停止');view.play.setAttribute('aria-pressed','true');view.preview.inert=true;view.root.classList.add('motion-playing');
  markActiveKey();
  const tick=now=>{
   animationFrame=0;if(playback!==session)return;
   if(!active||!desktop.matches||data!==session.owner||current()!==session.page||document.hidden){pausePlayback();return}
   setTime(session.startTime+Math.max(0,now-session.startedAt),{snap:false,fromPlayback:true});
   if(draft.time>=durationMs){pausePlayback();return}
   animationFrame=requestAnimationFrame(tick);
  };
  animationFrame=requestAnimationFrame(tick);
 }
 function setTime(value,{snap=true,fromPlayback=false}={}){
  if(!active||pointerDrag)return;
  if(!fromPlayback)pausePlayback();
  const time=Math.max(0,Math.min(durationMs,snap?Math.round(value/stepMs)*stepMs:value));draft.time=time;
  const ratio=time/durationMs;view.root.style.setProperty('--motion-time-progress',ratio*100+'%');
  const display=seconds(time);
  if(view.elapsed.textContent!==display+' 秒')view.elapsed.textContent=display+' 秒';if(view.timeInput.value!==display)view.timeInput.value=display;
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
 function scrubPointer(event){
  const gesture=timeDrag;if(!gesture||event.pointerId!==gesture.pointerId)return;
  event.preventDefault();event.stopPropagation();
  if(!gesture.moved&&Math.hypot(event.clientX-gesture.startX,event.clientY-(gesture.startY??event.clientY))<2)return;
  gesture.moved=true;
  view.root.classList.add('motion-time-dragging');
  if(!gesture.group&&!gesture.key){view.root.classList.add('motion-axis-dragging');if(!gesture.highlightBand){gesture.highlightBand=view.startButtons.get(recordingBand);gesture.highlightBand?.classList.add('motion-band-dragging')}}
  const value=(event.clientX-gesture.left)/Math.max(1,gesture.width)*durationMs;
  if(gesture.group){
   const delta=Math.round((event.clientX-gesture.startX)/Math.max(1,gesture.width)*durationMs/stepMs)*stepMs,group=gesture.group;
   if(gesture.edge==='right'){group.end=Math.max(lastBandKey(group),group.time+stepMs,Math.min(durationMs,gesture.originalEnd+delta))}
   else if(gesture.edge==='left'){const latest=Math.min(gesture.originalEnd-stepMs,group.time+gesture.originalEnd-lastBandKey(group));moveStart(group,Math.max(0,Math.min(latest,gesture.originalStart+delta)),gesture.originalEnd)}
   else{const width=gesture.originalEnd-gesture.originalStart,start=Math.max(0,Math.min(durationMs-width,latestStart(group),gesture.originalStart+delta));moveStart(group,start,start+width)}
   for(const row of rows.values())for(const [time,key]of row.markers)describeMarker(key,row,time);rebuildRegions();setTime(draft.time,{snap:false});return;
  }
  if(gesture.key){
   gesture.targetTime=Math.max(0,Math.min(durationMs,Math.round(value/stepMs)*stepMs));
   const proposal=showKeyDragFeedback(gesture,event);
   for(const item of proposal.records)placeMarker(item.key,item.time);setTime(proposal.time);
  }else setTime(value,{snap:false});
 }
 function finishScrub(event,cancel=false){
  const gesture=timeDrag;if(!gesture||event&&event.pointerId!==gesture.pointerId)return;
  if(gesture.key)clearKeyDragFeedback(gesture);
  timeDrag=null;view.root.classList.remove('motion-time-dragging','motion-axis-dragging');gesture.highlightBand?.classList.remove('motion-band-dragging');if(gesture.surface.hasPointerCapture(gesture.pointerId))gesture.surface.releasePointerCapture(gesture.pointerId);
  if(gesture.group){view.startButtons.get(gesture.group.id)?.classList.remove('motion-band-dragging');if(!cancel&&!gesture.moved)selectRecordingBand(gesture.group,{inspect:true});if(cancel)moveStart(gesture.group,gesture.originalStart,gesture.originalEnd);updateStartViews(!cancel&&gesture.moved)}
  if(gesture.key){
   const currentOwner=gesture.owner===data&&gesture.page===current(),dropped=currentOwner?dropBand(event):null,proposal=currentOwner?keyMoveProposal(gesture,dropped):null;
   if(!cancel&&gesture.moved&&proposal?.valid){
    for(const item of proposal.records)rows.get(item.id).markers.delete(item.originalTime);
    for(const item of proposal.records){item.frame.time=item.time;if(dropped)item.frame.motionId=ensureMotion(item.id,item.group).id;rows.get(item.id).markers.set(item.time,item.key)}
    for(const id of new Set(proposal.records.map(item=>item.id)))draft.tracks.get(id).sort((a,b)=>a.time-b.time);
    draft.activeMotions.set(gesture.id,gesture.frame.motionId);for(const item of proposal.records)describeMarker(item.key,rows.get(item.id),item.time);updateClipPicker();rebuildRegions();setTime(proposal.time);persistDraft();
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
  renderMarker(gesture.item.id,gesture.time);paintConnections();persistDraft();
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
  selectObject(item?.id||null);if(!item||item.locked||(!recordingBand&&draft.time<groupFor(motionFor(picked)).time))return;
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
  if(!active)return;
  closeClipPicker();
  endRowReorder();
  finishTimelineResize(true);
  pausePlayback();
  finishScrub(null,true);
  finishMove(null,true);
  clearKeySelection();active=false;document.querySelector('.layout').classList.remove('motion-layout-active');
  unlockContentEdits();
  if(layoutGridBefore){gridVisible=layoutGridBefore.visible;gridSpacing=layoutGridBefore.spacing;layoutGridBefore=null;updateGridToggle();stage.classList.toggle('grid-hidden',!gridVisible);stage.style.setProperty('--grid-step',(activeBoardShape()==='image4'&&gridSpacing===128?64:gridSpacing)+'px')}
  view.root.hidden=true;view.button.setAttribute('aria-pressed','false');view.button.title='シーケンスに切り替え';view.buttonLabel.textContent='レイアウト';
  for(const [node,inert] of locks)node.inert=inert;locks.clear();
  for(const [node,aria]of toolbarLocks){node.classList.remove('motion-toolbar-disabled');if(aria===null)node.removeAttribute('aria-disabled');else node.setAttribute('aria-disabled',aria)}toolbarLocks.clear();
  view.preview.replaceChildren();preview=null;owner=page=null;picked=null;selectedBand=null;draft=null;activeKey=null;pickedItem=null;rows.clear();objects.clear();
 }
 function selectObject(id,{preserveKeys=false}={}){
  if(!preserveKeys)clearKeySelection();
  closeClipPicker();
  selectedBand=null;view.bandFields.hidden=true;
  const item=current().find(object=>object.id===id&&!object.locked&&sequenceObject(object));pickedItem=item||null;picked=item?.id||null;id=picked;
  for(const row of view.rows.children){const label=row.querySelector('button'),selected=row.dataset.id===id;label?.setAttribute('aria-pressed',String(selected));label?.classList.toggle('selected',selected);row.classList.toggle('selected',selected)}
  view.empty.hidden=!!item;view.fields.hidden=!item;
  for(const [objectId,node]of objects)node.classList.toggle('motion-object-selected',objectId===id);
  if(item){view.name.textContent=objectTitle(item);showPosition(positionAt(item));updateAppearanceControls()}updateClipPicker();
  markActiveKey();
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
  const standard=view.scale.parentElement.offsetHeight+252+36+2+view.root.querySelector('.motion-horizontal-scroll').offsetHeight;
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
  const visibleTimeWidth=Math.max(1,scroller.clientWidth-162)+'px';
  if(view.root.style.getPropertyValue('--motion-visible-time-width')!==visibleTimeWidth)view.root.style.setProperty('--motion-visible-time-width',visibleTimeWidth);
  const timeWidth=Math.max(1,scroller.clientWidth-162)*durationMs/10000+'px';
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
  closeClipPicker();pausePlayback();finishScrub(null,true);finishMove(null,true);clearKeySelection();recordingBand=selectedBand=null;view.root.style.removeProperty('--motion-cursor-color');owner=data;page=current();picked=null;activeKey=null;pickedItem=null;rows.clear();objects.clear();
  const sequenceId=data.pageSequenceIds[data.page];draft=drafts.get(sequenceId);
  if(!draft){try{draft=storedSequences.has(sequenceId)?decodeDraft(storedSequences.get(sequenceId)):{time:0,bases:new Map(),tracks:new Map(),starts:[{id:'start-0',name:'基準',time:0,end:30000}],motions:new Map(),activeMotions:new Map()};drafts.set(sequenceId,draft)}catch(error){storageFailure=error;leave();view.button.disabled=true;view.button.title=error.message;reportStorageFailure(error);return}}
  Object.assign(draft.starts[0],{time:0,end:durationMs});recordingBand=draft.starts[0].id;view.root.style.setProperty('--motion-cursor-color',bandColor(draft.starts[0]));
  const ids=new Set(current().map(item=>item.id));let pruned=false;for(const map of [draft.tracks,draft.bases,draft.motions,draft.activeMotions])for(const id of map.keys())if(!ids.has(id)){map.delete(id);pruned=true}
  const front=layoutRowOrder();
  if(draft.order){const seen=new Set(draft.order.filter(id=>ids.has(id))),next=[...seen,...front.filter(id=>!seen.has(id))];if(next.length!==draft.order.length||next.some((id,i)=>id!==draft.order[i])){draft.order=next;pruned=true}}
  view.rows.replaceChildren();
  renderStarts();reportStartError();
  const items=new Map(current().map(item=>[item.id,item])),editable=(draft.order||front).map(id=>items.get(id)).filter(item=>sequenceObject(item)&&!item.locked);
  for(const item of editable)if(!draft.motions.has(item.id))draft.motions.set(item.id,[{id:'motion-0',name:'動き1',startId:draft.starts[0].id}]);
  for(const item of editable){
   const row=document.createElement('div');row.className='motion-track-row';row.dataset.id=item.id;
   const button=document.createElement('button');button.type='button';button.className='motion-track-label';configureListRow(button);const icon=document.createElement('img');icon.className='motion-object-icon';icon.draggable=false;icon.src=layerObjectIcon(item);icon.alt='';const label=document.createElement('span');label.textContent=objectTitle(item);button.append(icon,label);button.title=label.textContent;button.setAttribute('aria-pressed','false');
   bindRowReorder(button,item.id);
   button.onclick=()=>selectObject(item.id);const track=document.createElement('div');track.className='motion-track';track.setAttribute('aria-label',button.textContent+'の時間軸');track.onpointerdown=event=>{if(event.target.closest('.motion-keyframe'))return;selectObject(item.id);chooseTime(event,track)};const trackViewport=document.createElement('div');trackViewport.className='motion-track-viewport';trackViewport.append(track);row.append(button,trackViewport);view.rows.append(row);rows.set(item.id,{id:item.id,track,label:objectTitle(item),markers:new Map(),regions:new Map()});
   for(const frame of draft.tracks.get(item.id)||[])renderMarker(item.id,frame.time);
  }
  view.noObjects.hidden=!!editable.length;updateStartViews();selectObject(null);snapshot();setTime(draft.time,{snap:false});
  if(pruned)persistDraft();
 }
 function enter(){
  if(!available())return;
  closeObjectContextMenu();closeColorPopovers();document.dispatchEvent(new Event('menu-context-changing'));
  layoutGridBefore={visible:gridVisible,spacing:gridSpacing};const saved=viewSettings.sequenceGrid;
  gridVisible=typeof saved?.visible==='boolean'?saved.visible:true;gridSpacing=[8,16,32,64,128].includes(saved?.spacing)?saved.spacing:32;updateGridToggle();stage.classList.toggle('grid-hidden',!gridVisible);stage.style.setProperty('--grid-step',gridSpacing+'px');
  active=true;view.root.hidden=false;view.button.setAttribute('aria-pressed','true');view.button.title='レイアウトに戻る';view.buttonLabel.textContent='シーケンス';
  document.querySelector('.layout').classList.add('motion-layout-active');
  for(const node of [view.source,document.querySelector('.layout>.left'),document.getElementById('toggleObjectList'),document.getElementById('undo'),document.getElementById('redo')])lock(node);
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
  root.innerHTML='<div class="motion-canvas-area"><div class="motion-canvas-viewport"><div class="motion-preview"></div></div><div class="motion-navigation-slot"></div><div class="motion-sidebar"><section class="motion-properties motion-card"><h3>シーケンスプロパティ</h3><div class="motion-properties-body"><p class="hint motion-empty">クリップまたはオブジェクトを選択してください。</p><div class="motion-fields" hidden><strong class="motion-object-name"></strong><label>開始タイミング<span class="workspace-theme-ui motion-clip-picker-host"><button type="button" class="color-trigger motion-clip-picker" data-motion-start-group aria-haspopup="menu" aria-expanded="false" aria-controls="motionClipPickerMenu"><span class="motion-clip-color" aria-hidden="true"></span><span aria-hidden="true">▾</span></button></span></label><label>時刻（秒）<input data-motion-time type="number" value="0" disabled></label><div class="motion-coordinates"><label>X<input data-motion-x type="number" disabled></label><label>Y<input data-motion-y type="number" disabled></label></div><label class="motion-visibility">表示<select data-motion-visible><option value="show">表示</option><option value="hide">非表示</option><option value="grow">中心から拡大して表示</option><option value="fade-in">フェードイン</option><option value="fade-out">フェードアウト</option></select></label><button type="button" class="btn" data-motion-delete-key disabled title="選択中の時刻の設定を削除（Delete）">この時刻の設定を削除</button></div><p class="hint">位置や表示を変えると選択時刻に◆が付きます。ブラウザー内に自動保存します。JSON・Driveへの保存は未対応です。</p></div></section></div></div><div class="motion-bottom"><div class="motion-playback"><output aria-label="再生位置">0.0 秒</output><div class="motion-playback-buttons"><button type="button" class="btn" data-motion-rewind aria-label="先頭へ戻る">|◀</button><button type="button" class="btn" data-motion-play aria-label="再生" aria-pressed="false">▶ 再生</button></div></div><section class="motion-timeline motion-card"><h3><span class="motion-timeline-caption">タイムルーラー</span><span class="motion-time-scale" aria-label="タイムルーラー" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="30" aria-valuenow="0"><span>0秒</span><span>2秒</span><span>4秒</span><span>6秒</span><span>8秒</span><span>10秒</span><span class="motion-playhead" aria-hidden="true" title="ドラッグして再生位置を変更"></span></span></h3><div class="motion-timeline-scroll"><div class="motion-track-rows motion-object-list"></div><p class="hint motion-no-objects">このフェーズには編集できるオブジェクトがありません。</p></div></section></div>';
  const resize=document.createElement('div');resize.className='pane-height-resize motion-timeline-resize';resize.tabIndex=0;resize.setAttribute('role','separator');resize.setAttribute('aria-orientation','horizontal');resize.setAttribute('aria-label','時間軸とキャンバス・プロパティの高さ調整');resize.title='ドラッグまたは上下キーで高さ調整';root.querySelector('.motion-bottom').before(resize);
  const timeline=root.querySelector('.motion-timeline'),timelineScroll=timeline.querySelector('.motion-timeline-scroll');
  const timelineHeader=document.createElement('div');timelineHeader.className='motion-timeline-header';timelineHeader.append(timeline.querySelector('h3'));timeline.prepend(timelineHeader);
  const headingLine=document.createElement('div');headingLine.className='motion-timeline-heading-line';headingLine.setAttribute('aria-hidden','true');timeline.append(headingLine);
  const startBar=document.createElement('div');startBar.className='motion-start-bar';const startCaption=document.createElement('span');startCaption.className='motion-start-caption';startCaption.textContent='クリップ';const startActions=document.createElement('span');startActions.className='phase-heading-actions';startCaption.append(startActions);const startViewport=document.createElement('div');startViewport.className='motion-start-viewport';const startOptions=document.createElement('div');startOptions.className='motion-start-options';startViewport.append(startOptions);startBar.append(startCaption,startViewport);timelineHeader.after(startBar);
  const startError=document.createElement('p');startError.className='motion-start-error hint';startError.setAttribute('role','status');root.querySelector('.motion-properties-body').append(startError);
  const horizontal=document.createElement('div');horizontal.className='motion-horizontal-scroll';horizontal.setAttribute('aria-label','時間軸の横スクロール');horizontal.innerHTML='<div></div>';timeline.append(horizontal);
  timeline.dataset.atStart='true';
  timelineScroll.addEventListener('scroll',()=>{const x=timelineScroll.scrollLeft,atStart=String(x<.5);if(timeline.dataset.atStart!==atStart)timeline.dataset.atStart=atStart;const value=x+'px';if(timeline.style.getPropertyValue('--motion-scroll-x')!==value)timeline.style.setProperty('--motion-scroll-x',value);if(timelineHeader.scrollLeft!==x)timelineHeader.scrollLeft=x;if(horizontal.scrollLeft!==x)horizontal.scrollLeft=x},{passive:true});
  horizontal.addEventListener('scroll',()=>{if(timelineScroll.scrollLeft!==horizontal.scrollLeft)timelineScroll.scrollLeft=horizontal.scrollLeft},{passive:true});
  timelineHeader.addEventListener('scroll',()=>{if(horizontal.scrollLeft!==timelineHeader.scrollLeft)horizontal.scrollLeft=timelineHeader.scrollLeft},{passive:true});
  const scale= root.querySelector('.motion-time-scale');
  scale.querySelectorAll('span:not(.motion-playhead)').forEach(tick=>tick.remove());
  for(let time=0;time<=durationMs;time+=1000){const tick=document.createElement('span');tick.textContent=(time/1000)+'秒';if(time===durationMs)tick.className='motion-last-tick';placeMarker(tick,time);scale.insertBefore(tick,scale.querySelector('.motion-playhead'))}
  const headLineViewport=document.createElement('div');headLineViewport.className='motion-playhead-line-viewport';headLineViewport.setAttribute('aria-hidden','true');headLineViewport.innerHTML='<div class="motion-playhead-line-track"><span class="motion-playhead-line"></span></div>';timeline.append(headLineViewport);headLineViewport.querySelector('.motion-playhead-line').onpointerdown=event=>{const key=keyAtPointer(event);if(key)key.onpointerdown(event);else chooseTime(event,scale)};
  const headLine=headLineViewport.querySelector('.motion-playhead-line');headLine.onpointermove=event=>{if(!timeDrag)headLine.style.cursor=keyAtPointer(event)?'grab':''};headLine.onpointerleave=()=>headLine.style.removeProperty('cursor');
  source.before(root);
  view={root,source,button,separator,buttonLabel,play:root.querySelector('[data-motion-play]'),rewind:root.querySelector('[data-motion-rewind]'),scale:root.querySelector('.motion-time-scale'),elapsed:root.querySelector('.motion-playback output'),timeInput:root.querySelector('[data-motion-time]'),navigationSlot:root.querySelector('.motion-navigation-slot'),preview:root.querySelector('.motion-preview'),viewport:root.querySelector('.motion-canvas-viewport'),rows:root.querySelector('.motion-track-rows'),noObjects:root.querySelector('.motion-no-objects'),empty:root.querySelector('.motion-empty'),fields:root.querySelector('.motion-fields'),name:root.querySelector('.motion-object-name'),x:root.querySelector('[data-motion-x]'),y:root.querySelector('[data-motion-y]'),visible:root.querySelector('[data-motion-visible]'),removeKey:root.querySelector('[data-motion-delete-key]')};
  button.onclick=()=>active?leave():enter();
  Object.assign(view,{starts:startOptions,startActions,startError,startControls:[],startButtons:new Map(),startSelect:root.querySelector('[data-motion-start-group]')});
  const bandFields=document.createElement('div');bandFields.className='motion-band-fields';bandFields.hidden=true;bandFields.innerHTML='<strong class="motion-clip-heading">クリップ<span class="motion-clip-color" aria-hidden="true"></span></strong><label>名前<input type="text" maxlength="80" data-motion-band-name></label><label>開始（秒）<input type="number" min="0" max="30" step="0.1" data-motion-band-start></label><label>終了（秒）<input type="number" min="0" max="30" step="0.1" data-motion-band-end></label><button type="button" class="btn" data-motion-band-remove>このクリップを削除</button>';view.fields.after(bandFields);
  Object.assign(view,{bandFields,bandName:bandFields.querySelector('[data-motion-band-name]'),bandStart:bandFields.querySelector('[data-motion-band-start]'),bandEnd:bandFields.querySelector('[data-motion-band-end]'),bandRemove:bandFields.querySelector('[data-motion-band-remove]')});
  const appearanceFields=document.createElement('div');appearanceFields.className='motion-appearance';appearanceFields.hidden=true;appearanceFields.innerHTML='<label>所要時間（秒）<input data-motion-appearance-duration type="number" min="0.1" max="30" step="0.1" value="1"></label>';view.visible.closest('label').after(appearanceFields);
  Object.assign(view,{appearanceFields,appearanceDuration:appearanceFields.querySelector('input'),appearanceDurationRow:appearanceFields.querySelector('label')});view.appearanceDuration.onchange=changeVisibility;
  view.bandName.onchange=()=>changeBandProperty('name');view.bandStart.onchange=()=>changeBandProperty('start');view.bandEnd.onchange=()=>changeBandProperty('end');view.bandRemove.onclick=deleteBand;
  view.resize=resize;preferredTimelineHeight=Number.isFinite(viewSettings.motionTimelineHeight)?viewSettings.motionTimelineHeight:null;
  resize.onpointerdown=event=>{if(!active||event.button!==0||pointerDrag||timeDrag||timelineResize)return;event.preventDefault();event.stopPropagation();pausePlayback();resize.focus({preventScroll:true});timelineResize={id:event.pointerId,y:event.clientY,height:root.querySelector('.motion-bottom').getBoundingClientRect().height,preferred:preferredTimelineHeight};resize.setPointerCapture(event.pointerId);resize.classList.add('resizing')};
  resize.onpointermove=event=>{if(!timelineResize||event.pointerId!==timelineResize.id)return;event.preventDefault();preferredTimelineHeight=timelineResize.height+timelineResize.y-event.clientY;sizeTimeline();preferredTimelineHeight=Number(resize.getAttribute('aria-valuenow'))};
  resize.onpointerup=event=>{if(timelineResize?.id===event.pointerId)finishTimelineResize()};
  for(const type of ['pointercancel','lostpointercapture'])resize.addEventListener(type,event=>{if(timelineResize?.id===event.pointerId)finishTimelineResize(true)});
  resize.onkeydown=event=>{if(event.key==='Escape'){if(timelineResize){event.preventDefault();finishTimelineResize(true)}return}if(!active||timelineResize||pointerDrag||timeDrag||!['ArrowUp','ArrowDown','Home','End'].includes(event.key))return;event.preventDefault();pausePlayback();preferredTimelineHeight=event.key==='Home'?Number(resize.getAttribute('aria-valuemin')):event.key==='End'?Number(resize.getAttribute('aria-valuemax')):Number(resize.getAttribute('aria-valuenow'))+(event.key==='ArrowUp'?1:-1)*(event.shiftKey?30:10);sizeTimeline();preferredTimelineHeight=Number(resize.getAttribute('aria-valuenow'));rememberViewSetting('motionTimelineHeight',preferredTimelineHeight)};
  const clipMenu=document.createElement('div');clipMenu.id='motionClipPickerMenu';clipMenu.className='board-zoom-menu motion-clip-menu';clipMenu.setAttribute('role','menu');clipMenu.setAttribute('aria-label','開始タイミングのクリップ');setMenuOpen(clipMenu,false);document.body.append(clipMenu);view.clipMenu=clipMenu;
  view.startSelect.onclick=openClipPicker;view.startSelect.onkeydown=event=>{if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();openClipPicker()}};
  bindMenuNavigation(clipMenu,{onClose:restore=>closeClipPicker(restore)});bindMenuOutsideDismiss({menu:clipMenu,inside:[view.startSelect],onDismiss:()=>closeClipPicker()});
  view.visible.onchange=changeVisibility;view.removeKey.onclick=deleteKey;
  view.play.onclick=play;view.rewind.onclick=()=>{finishScrub(null);finishMove(null,true);setTime(0)};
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
  document.addEventListener('board-view-mode-changed',()=>{leave();scheduleRefresh()});document.addEventListener('menu-context-changing',()=>{if(active)leave()});
  // The prototype cannot execute normal object editing through a retained canvas selection.
  window.addEventListener('keydown',event=>{if(!active||view.clipMenu.contains(event.target)||event.target.closest?.('#contentPanel')||event.target.closest?.('input,textarea,select,[contenteditable="true"]'))return;if(event.key==='Escape'&&(pointerDrag||timeDrag)){finishScrub(null,true);finishMove(null,true);event.preventDefault();event.stopImmediatePropagation();return}if(event.key==='Escape'&&selectedKeys.size){clearKeySelection();event.preventDefault();event.stopImmediatePropagation();return}if(event.key==='Delete'){if(selectedBand)deleteBand();else deleteKey();event.preventDefault();event.stopImmediatePropagation();return}if(['Backspace','F2'].includes(event.key)||(event.ctrlKey||event.metaKey)&&['v','x','d','z','y','g'].includes(event.key.toLowerCase())){event.preventDefault();event.stopImmediatePropagation()}},true);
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
 window.Bolxiv.motion={scheduleRefresh,leave,get active(){return active},get navigationHost(){return active&&available()?view.navigationSlot:null},flush:flushSequences,get saving(){return !!(pendingSequences.size||storageWorker)},async prepareClear(){storageClearing=true;clearTimeout(storageTimer);pendingSequences.clear();if(storageWorker)await storageWorker;leave()},finishClear(success){if(success){drafts.clear();storedSequences.clear();identitySaved.clear();sequenceStatus('保存済み')}storageClearing=false}};install();initializeSequences();
})();

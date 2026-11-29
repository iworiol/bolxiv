// PC-only motion workspace. Position drafts stay in this tab, separate from board data.
(()=>{
 const desktop=matchMedia('(min-width:851px)');
 let view=null,active=false,queued=false,owner=null,page=null,picked=null,preview=null;
 const locks=new Map();
 const drafts=new WeakMap(),rows=new Map(),objects=new Map();
 const durationMs=30000,stepMs=100;
 let draft=null,pointerDrag=null,timeDrag=null,activeKey=null,pickedItem=null,playback=null,animationFrame=0;
 const seconds=time=>(time/1000).toFixed(1),rounded=value=>Math.round(value*100)/100;
 const bandColors=['#3578c8','#ca7424','#32845d','#8858b5','#bd537d','#20878e','#9b8227','#c65349'];
 const bandColor=group=>bandColors[draft.starts.indexOf(group)%bandColors.length];
 function dropBand(event){if(!event)return null;const viewport=view.starts.parentElement.getBoundingClientRect();if(event.clientX<viewport.left||event.clientX>viewport.right||event.clientY<viewport.top||event.clientY>viewport.bottom)return null;for(const group of draft.starts){const r=view.startButtons.get(group.id)?.getBoundingClientRect();if(r&&event.clientX>=r.left-1&&event.clientX<=r.right+1&&event.clientY>=r.top-1&&event.clientY<=r.bottom+1)return group}return null}
 const motionFor=id=>draft?.motions.get(id)?.find(motion=>motion.id===draft.activeMotions.get(id))||draft?.motions.get(id)?.[0];
 const groupFor=motion=>draft?.starts.find(group=>group.id===(motion?.startId||draft.starts[0].id));
 const frameMotion=(id,frame)=>draft.motions.get(id)?.find(motion=>motion.id===frame.motionId);
 const startGroup=id=>groupFor(motionFor(id));
 function ensureMotion(id,group){const motions=draft.motions.get(id);let motion=motions.find(motion=>motion.startId===group.id);if(!motion){motion={id:'motion-'+motions.length,name:'動き'+(motions.length+1),startId:group.id};motions.push(motion)}return motion}
 function rebuildRegions(){
  const ends=[];
  for(const group of [...draft.starts].sort((a,b)=>a.time-b.time||a.id.localeCompare(b.id))){let lane=ends.findIndex(end=>end<=group.time);if(lane<0)lane=ends.length;ends[lane]=group.end;const button=view.startButtons.get(group.id);if(button){placeMarker(button,group.time);button.style.setProperty('--motion-band-color',bandColor(group));button.style.width=(group.end-group.time)/durationMs*100+'%';button.style.top=(4+lane*14)+'px';button.dataset.lane=String(lane);button.title=group.name+'：'+seconds(group.time)+'〜'+seconds(group.end)+'秒（中央で移動・左右端で期間変更）';button.setAttribute('aria-label',button.title)}}
  const height=Math.max(36,ends.length*14+8)+'px';if(view.root.style.getPropertyValue('--motion-start-height')!==height)view.root.style.setProperty('--motion-start-height',height);
 }
 function reportStartError(message=''){view.startError.textContent=message}
 function updateMotionSelect(){
  view.motionSelect.replaceChildren(...(draft.motions.get(picked)||[]).map(motion=>{const option=document.createElement('option');option.value=motion.id;option.textContent=motion.name+'（'+groupFor(motion).name+'）';return option}));
  if(picked){view.motionSelect.value=motionFor(picked).id;view.startSelect.value=startGroup(picked).id}
 }
 function updateStartViews(){
  for(const row of rows.values())for(const [time,button]of row.markers)describeMarker(button,row,time);
  view.startSelect.replaceChildren(...draft.starts.map(group=>{const option=document.createElement('option');option.value=group.id;option.textContent=group.name+'（'+seconds(group.time)+'秒）';return option}));
  updateMotionSelect();
  rebuildRegions();
  setTime(draft.time,{snap:false});
 }
 function latestStart(group){let latest=durationMs;for(const [id,frames]of draft.tracks)for(const frame of frames)if(groupFor(frameMotion(id,frame)).id===group.id)latest=Math.min(latest,group.time+durationMs-frame.time);return latest}
 function shiftRecords(matches,delta){
  const changed=[];
  for(const [id,frames]of draft.tracks){if(!frames.some(frame=>matches(id,frame)))continue;const times=new Set();for(const frame of frames){const time=frame.time+(matches(id,frame)?delta:0);if(time<0||time>durationMs||times.has(time)){reportStartError('◆が重なるか30秒を超えるため変更できません。');return false}times.add(time);if(matches(id,frame))changed.push({id,frame,old:frame.time,time,button:rows.get(id)?.markers.get(frame.time)})}}
  for(const record of changed)rows.get(record.id)?.markers.delete(record.old);
  for(const {id,frame,time,button}of changed){frame.time=time;if(button)rows.get(id).markers.set(time,button)}
  for(const id of new Set(changed.map(record=>record.id)))draft.tracks.get(id).sort((a,b)=>a.time-b.time);reportStartError();return true;
 }
 function lastBandKey(group){let last=group.time;for(const [id,frames]of draft.tracks)for(const frame of frames)if(groupFor(frameMotion(id,frame))===group)last=Math.max(last,frame.time);return last}
 function moveStart(group,time,end=group.end){if(time<0||end>durationMs||end-time<stepMs||lastBandKey(group)+time-group.time>end)return false;if(!shiftRecords((id,frame)=>groupFor(frameMotion(id,frame))===group,time-group.time))return false;group.time=time;group.end=end;return true}
 function chooseFrameMotion(id,time){const frame=draft.tracks.get(id)?.find(frame=>frame.time===time);if(frame){draft.activeMotions.set(id,frame.motionId);updateMotionSelect()}}
 function recordAt(id,time){
  let frames=draft.tracks.get(id);if(!frames){frames=[];draft.tracks.set(id,frames)}let frame=frames.find(frame=>frame.time===time);
  const motion=motionFor(id),group=groupFor(motion);if(time<group.time)return null;if(frame&&frame.motionId!==motion.id){reportStartError('この時刻には別の動きの◆があります。');return null}
  if(time>group.end){group.end=time;rebuildRegions()}
  if(!frame){frame={time,motionId:motion.id};frames.push(frame);frames.sort((a,b)=>a.time-b.time)}reportStartError();return frame;
 }
 function renderStarts(){
  view.startControls=[];view.startButtons=new Map();view.startRegions=new Map();view.starts.replaceChildren();view.startActions.replaceChildren();
  for(const group of draft.starts){
   const button=document.createElement('button');button.type='button';button.className='motion-start-handle';button.dataset.startId=group.id;button.innerHTML='<span data-band-edge="left" aria-hidden="true"></span><span data-band-edge="right" aria-hidden="true"></span>';
   button.onpointerdown=event=>{if(!active||playback||pointerDrag||timeDrag||event.button!==0||event.isPrimary===false)return;event.preventDefault();event.stopPropagation();const bounds=view.starts.getBoundingClientRect();timeDrag={pointerId:event.pointerId,surface:view.starts,left:bounds.left,width:bounds.width,startX:event.clientX,startY:event.clientY,startTime:draft.time,owner:data,page:current(),moved:false,group,edge:event.target.dataset.bandEdge||'move',originalStart:group.time,originalEnd:group.end};view.starts.setPointerCapture(event.pointerId)};
   button.onkeydown=event=>{if(!['ArrowLeft','ArrowRight'].includes(event.key)||playback||pointerDrag||timeDrag)return;event.preventDefault();event.stopPropagation();const width=group.end-group.time,time=Math.max(0,Math.min(durationMs-width,latestStart(group),group.time+(event.key==='ArrowLeft'?-stepMs:stepMs)));moveStart(group,time,time+width);updateStartViews()};view.starts.append(button);view.startButtons.set(group.id,button);view.startControls.push(button);
  }
  const add=document.createElement('button');add.type='button';add.className='heading-icon-action';add.innerHTML='<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4v12M4 10h12"/></svg>';add.title='動きの帯を追加';add.setAttribute('aria-label',add.title);add.onclick=()=>{if(playback||pointerDrag||timeDrag)return;const index=draft.starts.length,time=Math.min(durationMs-stepMs,Math.round(draft.time/stepMs)*stepMs);draft.starts.push({id:'start-'+index,name:index<26?String.fromCharCode(65+index):String(index+1),time,end:Math.min(durationMs,time+5000)});renderStarts();updateStartViews()};view.startActions.append(add);view.startControls.push(add);
 }
 function changeStartGroup(){
  if(!pickedItem||playback||pointerDrag||timeDrag)return;
  const group=draft.starts.find(group=>group.id===view.startSelect.value);if(!group)return;
  const motion=motionFor(picked),delta=group.time-groupFor(motion).time;
  if(!shiftRecords((id,frame)=>id===picked&&frame.motionId===motion.id,delta)){view.startSelect.value=startGroup(picked).id;return}
  motion.startId=group.id;group.end=Math.max(group.end,...(draft.tracks.get(picked)||[]).filter(frame=>frame.motionId===motion.id).map(frame=>frame.time));reportStartError();updateStartViews();
 }
 function positionAt(item,time=draft?.time||0){
  if(item.locked)return {x:item.x,y:item.y};
  const base=draft?.bases.get(item.id)||item;
  let before={time:0,x:base.x,y:base.y},after=null;
  for(const frame of draft?.tracks.get(item.id)||[]){if(!Number.isFinite(frame.x)||!Number.isFinite(frame.y))continue;if(frame.time<=time)before=frame;else{after=frame;break}}
  if(!after)return {x:before.x,y:before.y};
  const begin=Math.max(before.time,groupFor(frameMotion(item.id,after)).time);if(time<begin)return {x:before.x,y:before.y};
  const fraction=(time-begin)/(after.time-begin);
  return {x:rounded(before.x+(after.x-before.x)*fraction),y:rounded(before.y+(after.y-before.y)*fraction)};
 }
 function paintPosition(id,position){
  const node=objects.get(id);if(!node)return;
  const left=position.x+'%',top=position.y+'%';
  if(node.style.left!==left)node.style.left=left;if(node.style.top!==top)node.style.top=top;
 }
 function showPosition(position){view.x.value=String(rounded(position.x));view.y.value=String(rounded(position.y))}
 function visibleAt(item,time=draft?.time||0){let visible=item.visible!==false;if(item.locked)return visible;for(const frame of draft?.tracks.get(item.id)||[]){if(frame.time>time)break;if(typeof frame.visible==='boolean')visible=frame.visible}return visible}
 function paintState(item){paintPosition(item.id,positionAt(item));const node=objects.get(item.id);if(node){const display=visibleAt(item)?node.dataset.motionDisplay:'none';if(node.style.display!==display)node.style.setProperty('display',display,'important')}}
 function changeVisibility(){
  if(!active||!pickedItem||playback||pointerDrag||timeDrag||draft.time<groupFor(motionFor(picked)).time)return;
  const visible=view.visible.checked;setTime(draft.time);
  const time=draft.time,frame=recordAt(picked,time);if(!frame){setTime(draft.time);return}frame.visible=visible;
  renderMarker(picked,time);setTime(draft.time);
 }
 function deleteKey(){
  if(!active||!activeKey||playback||pointerDrag||timeDrag)return;
  const frames=draft.tracks.get(picked),time=draft.time,index=frames?.findIndex(frame=>frame.time===time);if(index==null||index<0)return;
  frames.splice(index,1);if(!frames.length){draft.tracks.delete(picked);draft.bases.delete(picked)}
  activeKey.remove();rows.get(picked).markers.delete(time);activeKey=null;setTime(draft.time,{snap:false});
 }
 function markActiveKey(){
  const next=rows.get(picked)?.markers.get(draft.time)||null;
  if(activeKey!==next){activeKey?.setAttribute('aria-pressed','false');next?.setAttribute('aria-pressed','true');activeKey=next}
  const blocked=!!playback||!!pointerDrag||!!timeDrag;view.removeKey.disabled=!next||blocked;view.visible.disabled=!pickedItem||blocked||draft.time<groupFor(motionFor(picked)).time;view.startSelect.disabled=!pickedItem||blocked;view.motionSelect.disabled=!pickedItem||blocked;view.addMotion.disabled=!pickedItem||blocked;for(const control of view.startControls)if(control.disabled!==blocked)control.disabled=blocked;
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
  if(pickedItem){showPosition(positionAt(pickedItem));view.visible.checked=visibleAt(pickedItem)}markActiveKey();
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
   placeMarker(gesture.key,gesture.targetTime);setTime(gesture.targetTime);
  }else setTime(value,{snap:false});
 }
 function finishScrub(event,cancel=false){
  const gesture=timeDrag;if(!gesture||event&&event.pointerId!==gesture.pointerId)return;
  timeDrag=null;view.root.classList.remove('motion-time-dragging');if(gesture.surface.hasPointerCapture(gesture.pointerId))gesture.surface.releasePointerCapture(gesture.pointerId);
  if(gesture.group){if(cancel)moveStart(gesture.group,gesture.originalStart,gesture.originalEnd);updateStartViews()}
  if(gesture.key){
   const frames=draft?.tracks.get(gesture.id),row=rows.get(gesture.id),originalGroup=groupFor(frameMotion(gesture.id,gesture.frame)),dropped=dropBand(event),group=dropped||originalGroup;
   const target=dropped?gesture.originalTime-originalGroup.time+group.time:Math.max(group.time,gesture.targetTime);
   if(!cancel&&gesture.owner===data&&gesture.page===current()&&gesture.moved&&target<=durationMs&&(target!==gesture.originalTime||group!==originalGroup)&&!frames.some(frame=>frame!==gesture.frame&&frame.time===target)){
    const frame=frames.find(frame=>frame.time===gesture.originalTime);frame.time=target;frame.motionId=ensureMotion(gesture.id,group).id;group.end=Math.max(group.end,target);draft.activeMotions.set(gesture.id,frame.motionId);updateMotionSelect();rebuildRegions();frames.sort((a,b)=>a.time-b.time);
    row.markers.delete(gesture.originalTime);row.markers.set(target,gesture.key);describeMarker(gesture.key,row,target);setTime(target);
   }else{placeMarker(gesture.key,gesture.originalTime);if(!cancel)setTime(gesture.originalTime)}
  }
  if(cancel&&active&&gesture.owner===data&&gesture.page===current())setTime(gesture.startTime,{snap:false});
 }
 function placeMarker(button,time){const ratio=time/durationMs;button.style.left=ratio*100+'%'}
 function describeMarker(button,row,time){const frame=draft.tracks.get(row.id)?.find(frame=>frame.time===time),motion=frame&&frameMotion(row.id,frame);button.dataset.time=String(time);button.dataset.motionId=motion?.id||'';if(motion)button.style.setProperty('--motion-band-color',bandColor(groupFor(motion)));button.setAttribute('aria-label',row.label+'・'+seconds(time)+'秒の設定');button.title=(motion?.name||'')+'／'+(motion?groupFor(motion).name:'')+'・'+seconds(time)+'秒（ドラッグで時刻変更）';placeMarker(button,time)}
 function renderMarker(id,time){
  const row=rows.get(id);if(!row)return;
  let button=row.markers.get(time);
  if(!button){
   button=document.createElement('button');button.type='button';button.className='motion-keyframe';button.dataset.time=String(time);button.setAttribute('aria-label',row.label+'・'+seconds(time)+'秒の位置');button.setAttribute('aria-pressed','false');button.title=seconds(time)+'秒の位置';
   button.innerHTML='<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1 15 8 8 15 1 8Z"/></svg>';
   describeMarker(button,row,time);
   button.onpointerdown=event=>{
    event.preventDefault();event.stopPropagation();if(!active||event.button!==0||event.isPrimary===false||pointerDrag||timeDrag)return;
    const originalTime=Number(button.dataset.time),startTime=draft.time,bounds=row.track.getBoundingClientRect();selectObject(id);chooseFrameMotion(id,originalTime);setTime(originalTime);
    timeDrag={pointerId:event.pointerId,surface:row.track,left:bounds.left,width:bounds.width,startX:event.clientX,startY:event.clientY,startTime,owner:data,page:current(),moved:false,key:button,id,frame:draft.tracks.get(id).find(frame=>frame.time===originalTime),originalTime,targetTime:originalTime};row.track.setPointerCapture(event.pointerId);
   };button.onclick=event=>{if(event.detail===0){selectObject(id);chooseFrameMotion(id,Number(button.dataset.time));setTime(Number(button.dataset.time))}};
   row.track.append(button);row.markers.set(time,button);
  }
  markActiveKey();
 }
 function finishMove(event,cancel=false){
  const gesture=pointerDrag;if(!gesture||event&&event.pointerId!==gesture.pointerId)return;
  pointerDrag=null;
  if(view.preview.hasPointerCapture(gesture.pointerId))view.preview.releasePointerCapture(gesture.pointerId);
  if(cancel||gesture.owner!==data||gesture.page!==current()||!gesture.moved){paintPosition(gesture.item.id,gesture.before);if(picked===gesture.item.id)showPosition(gesture.before);return}
  const position=gesture.position;
  if(position.x===gesture.before.x&&position.y===gesture.before.y)return;
  if(!draft.bases.has(gesture.item.id))draft.bases.set(gesture.item.id,{x:gesture.item.x,y:gesture.item.y});
  const frame=recordAt(gesture.item.id,gesture.time);if(!frame){paintState(gesture.item);showPosition(positionAt(gesture.item));return}Object.assign(frame,position);
  renderMarker(gesture.item.id,gesture.time);
 }
 function startMove(event){
  if(!active||playback||event.button!==0||event.isPrimary===false||pointerDrag||timeDrag)return;
  event.preventDefault();event.stopPropagation();
  // Editing keys use the 0.1-second grid; playback itself uses continuous time.
  setTime(draft.time);
  const node=event.target.closest('.motion-object'),item=node&&current().find(object=>object.id===node.dataset.motionObjectId);
  selectObject(item?.id||null);if(!item||item.locked||draft.time<groupFor(motionFor(picked)).time)return;
  const bounds=preview.getBoundingClientRect(),before=positionAt(item);
  pointerDrag={pointerId:event.pointerId,item,owner:data,page:current(),time:draft.time,before,position:before,startX:event.clientX,startY:event.clientY,width:bounds.width,height:bounds.height,moved:false};
  view.preview.setPointerCapture(event.pointerId);
 }
 function movePointer(event){
  const gesture=pointerDrag;if(!gesture||event.pointerId!==gesture.pointerId)return;
  event.preventDefault();event.stopPropagation();
  const dx=event.clientX-gesture.startX,dy=event.clientY-gesture.startY;
  if(!gesture.moved&&Math.hypot(dx,dy)<3)return;
  gesture.moved=true;gesture.position={x:rounded(Math.max(0,Math.min(100,gesture.before.x+dx/gesture.width*100))),y:rounded(Math.max(0,Math.min(100,gesture.before.y+dy/gesture.height*100)))};
  paintPosition(gesture.item.id,gesture.position);showPosition(gesture.position);
 }
 const available=()=>desktop.matches&&!boardReadOnly&&!phaseComparisonActive()&&!data.activePhaseGroup&&!Bolxiv.phaseMasters?.active&&!Bolxiv.pngPreview?.active&&activeBoardShape()!=='image4';
 function scheduleRefresh(){
  if(!view||!desktop.matches||queued)return;
  queued=true;queueMicrotask(()=>{queued=false;refresh()});
 }
 function lock(node){if(node&&!locks.has(node)){locks.set(node,node.inert);node.inert=true}}
 function leave(){
  if(!active)return;
  pausePlayback();
  finishScrub(null,true);
  finishMove(null,true);
  active=false;document.querySelector('.layout').classList.remove('motion-layout-active');
  view.root.hidden=true;view.button.setAttribute('aria-pressed','false');view.button.title='シーケンスに切り替え';view.buttonLabel.textContent='レイアウト';
  for(const [node,inert] of locks)node.inert=inert;locks.clear();
  view.preview.replaceChildren();preview=null;owner=page=null;picked=null;draft=null;activeKey=null;pickedItem=null;rows.clear();objects.clear();
 }
 function selectObject(id){
  const item=current().find(object=>object.id===id&&!object.locked);pickedItem=item||null;picked=item?.id||null;id=picked;
  for(const row of view.rows.children){const label=row.querySelector('button'),selected=row.dataset.id===id;label?.setAttribute('aria-pressed',String(selected));label?.classList.toggle('selected',selected);row.classList.toggle('selected',selected)}
  view.empty.hidden=!!item;view.fields.hidden=!item;
  for(const [objectId,node]of objects)node.classList.toggle('motion-object-selected',objectId===id);
  if(item){view.name.textContent=objectTitle(item);showPosition(positionAt(item));view.visible.checked=visibleAt(item)}updateMotionSelect();
  markActiveKey();
 }
 function snapshot(){
  // Reuse the existing export clone only on entering/changing phase, never on scrolling or pointermove.
  const fixedIds=new Set(current().filter(item=>item.locked).map(item=>item.id));let copy;
  if(current().some(item=>item.visible===false)){
   const original=data,selection=selected,selectionIds=selectedIds;
   try{data=JSON.parse(JSON.stringify(original));for(const item of current())item.visible=true;selected=null;selectedIds=[];renderSingle();copy=clonePngStage({preserveDisplay:true})}
   finally{data=original;selected=selection;selectedIds=selectionIds;renderSingle()}
  }else copy=clonePngStage({preserveDisplay:true});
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
   if(node.classList.contains('obj')){node.classList.remove('obj');node.classList.add('motion-object');node.dataset.motionObjectId=node.dataset.id;node.dataset.motionDisplay=node.style.display||'block';node.removeAttribute('data-id');objects.set(node.dataset.motionObjectId,node);if(fixedIds.has(node.dataset.motionObjectId))node.classList.add('motion-object-fixed')}
   if(node instanceof HTMLImageElement)node.draggable=false;
  }
  view.preview.replaceChildren(copy);preview=copy;fit();
 }
 function fit(){
  if(!active||!preview)return;
  const scroller=view.root.querySelector('.motion-timeline-scroll'),horizontal=view.root.querySelector('.motion-horizontal-scroll'),gutter=horizontal.offsetHeight+'px';
  if(view.root.style.getPropertyValue('--motion-scrollbar-height')!==gutter)view.root.style.setProperty('--motion-scrollbar-height',gutter);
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
  const enabled=available();view.button.hidden=!desktop.matches;view.separator.hidden=!desktop.matches;view.button.disabled=!enabled;
  if(!enabled){leave();return}
  if(!active)return;
  if(owner===data&&page===current())return;
  pausePlayback();finishScrub(null,true);finishMove(null,true);owner=data;page=current();picked=null;activeKey=null;pickedItem=null;rows.clear();objects.clear();
  draft=drafts.get(page);if(!draft){draft={time:0,bases:new Map(),tracks:new Map(),starts:[{id:'start-0',name:'A',time:0,end:10000}],motions:new Map(),activeMotions:new Map()};drafts.set(page,draft)}
  const ids=new Set(current().map(item=>item.id));for(const id of draft.tracks.keys())if(!ids.has(id)){draft.tracks.delete(id);draft.bases.delete(id)}
  view.rows.replaceChildren();
  renderStarts();reportStartError();
  const editable=current().filter(item=>!item.locked);
  for(const item of editable)if(!draft.motions.has(item.id))draft.motions.set(item.id,[{id:'motion-0',name:'動き1',startId:draft.starts[0].id}]);
  for(const item of editable){
   const row=document.createElement('div');row.className='motion-track-row';row.dataset.id=item.id;
   const button=document.createElement('button');button.type='button';button.className='motion-track-label';configureListRow(button);const icon=document.createElement('img');icon.className='motion-object-icon';icon.src=layerObjectIcon(item);icon.alt='';const label=document.createElement('span');label.textContent=objectTitle(item);button.append(icon,label);button.title=label.textContent;button.setAttribute('aria-pressed','false');
   button.onclick=()=>selectObject(item.id);const track=document.createElement('div');track.className='motion-track';track.setAttribute('aria-label',button.textContent+'の時間軸');track.onpointerdown=event=>{if(event.target.closest('.motion-keyframe'))return;selectObject(item.id);chooseTime(event,track)};const trackViewport=document.createElement('div');trackViewport.className='motion-track-viewport';trackViewport.append(track);row.append(button,trackViewport);view.rows.append(row);rows.set(item.id,{id:item.id,track,label:objectTitle(item),markers:new Map(),regions:new Map()});
   for(const frame of draft.tracks.get(item.id)||[])renderMarker(item.id,frame.time);
  }
  view.noObjects.hidden=!!editable.length;updateStartViews();selectObject(null);snapshot();setTime(draft.time,{snap:false});
 }
 function enter(){
  if(!available())return;
  closeObjectContextMenu();closeColorPopovers();document.dispatchEvent(new Event('menu-context-changing'));
  active=true;view.root.hidden=false;view.button.setAttribute('aria-pressed','true');view.button.title='レイアウトに戻る';view.buttonLabel.textContent='シーケンス';
  document.querySelector('.layout').classList.add('motion-layout-active');
  for(const node of [view.source,document.querySelector('.layout>.left'),document.getElementById('clearBtn'),document.getElementById('toggleObjectList'),document.getElementById('undo'),document.getElementById('redo'),...view.button.parentElement.querySelectorAll('button:not(#motionToggle)')])lock(node);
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
  root.innerHTML='<div class="motion-canvas-area"><div class="motion-canvas-viewport"><div class="motion-preview"></div></div><div class="motion-navigation-slot"></div><div class="motion-sidebar"><section class="motion-properties motion-card"><h3>シーケンスプロパティ</h3><div class="motion-properties-body"><p class="hint motion-empty">時間軸のオブジェクトを選択してください。</p><div class="motion-fields" hidden><strong class="motion-object-name"></strong><label>開始タイミング<select data-motion-start-group></select></label><label>時刻（秒）<input data-motion-time type="number" value="0" disabled></label><div class="motion-coordinates"><label>X<input data-motion-x type="number" disabled></label><label>Y<input data-motion-y type="number" disabled></label></div><label class="motion-visibility"><input type="checkbox" data-motion-visible> 表示</label><button type="button" class="btn" data-motion-delete-key disabled title="選択中の時刻の設定を削除（Delete）">この時刻の設定を削除</button></div><p class="hint">位置や表示を変えると選択時刻に◆が付きます。記録はこのタブ内のみで、再読み込みすると消えます。</p></div></section></div></div><div class="motion-bottom"><div class="motion-playback"><output aria-label="再生位置">0.0 秒</output><div class="motion-playback-buttons"><button type="button" class="btn" data-motion-rewind aria-label="先頭へ戻る">|◀</button><button type="button" class="btn" data-motion-play aria-label="再生" aria-pressed="false">▶ 再生</button></div></div><section class="motion-timeline motion-card"><h3><span class="motion-timeline-caption">時間軸</span><span class="motion-time-scale" aria-label="時間目盛り" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="30" aria-valuenow="0"><span>0秒</span><span>2秒</span><span>4秒</span><span>6秒</span><span>8秒</span><span>10秒</span><span class="motion-playhead" aria-hidden="true" title="ドラッグして再生位置を変更"></span></span></h3><div class="motion-timeline-scroll"><div class="motion-track-rows motion-object-list"></div><p class="hint motion-no-objects">このフェーズには編集できるオブジェクトがありません。</p></div></section></div>';
  const timeline=root.querySelector('.motion-timeline'),timelineScroll=timeline.querySelector('.motion-timeline-scroll');
  const timelineHeader=document.createElement('div');timelineHeader.className='motion-timeline-header';timelineHeader.append(timeline.querySelector('h3'));timeline.prepend(timelineHeader);
  const startBar=document.createElement('div');startBar.className='motion-start-bar';const startCaption=document.createElement('span');startCaption.className='motion-start-caption';startCaption.textContent='開始';const startActions=document.createElement('span');startActions.className='phase-heading-actions';startCaption.append(startActions);const startViewport=document.createElement('div');startViewport.className='motion-start-viewport';const startOptions=document.createElement('div');startOptions.className='motion-start-options';startViewport.append(startOptions);startBar.append(startCaption,startViewport);timelineHeader.after(startBar);
  const startError=document.createElement('p');startError.className='motion-start-error hint';startError.setAttribute('role','status');root.querySelector('.motion-properties-body').append(startError);
  const motionField=document.createElement('div');motionField.className='motion-movement-field';const motionLabel=document.createElement('label');motionLabel.textContent='動き';const motionSelect=document.createElement('select');motionSelect.dataset.motionMovement='';motionLabel.append(motionSelect);const motionActions=document.createElement('span');motionActions.className='phase-heading-actions';const addMotion=document.createElement('button');addMotion.type='button';addMotion.className='heading-icon-action';addMotion.title='このオブジェクトに動きを追加';addMotion.setAttribute('aria-label',addMotion.title);addMotion.innerHTML='<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4v12M4 10h12"/></svg>';motionActions.append(addMotion);motionField.append(motionLabel,motionActions);const fields=root.querySelector('.motion-fields');fields.insertBefore(motionField,fields.querySelector('label'));
  const horizontal=document.createElement('div');horizontal.className='motion-horizontal-scroll';horizontal.setAttribute('aria-label','時間軸の横スクロール');horizontal.innerHTML='<div></div>';timeline.append(horizontal);
  timeline.dataset.atStart='true';
  timelineScroll.addEventListener('scroll',()=>{const x=timelineScroll.scrollLeft,atStart=String(x<.5);if(timeline.dataset.atStart!==atStart)timeline.dataset.atStart=atStart;const value=x+'px';if(timeline.style.getPropertyValue('--motion-scroll-x')!==value)timeline.style.setProperty('--motion-scroll-x',value);if(timelineHeader.scrollLeft!==x)timelineHeader.scrollLeft=x;if(horizontal.scrollLeft!==x)horizontal.scrollLeft=x},{passive:true});
  horizontal.addEventListener('scroll',()=>{if(timelineScroll.scrollLeft!==horizontal.scrollLeft)timelineScroll.scrollLeft=horizontal.scrollLeft},{passive:true});
  timelineHeader.addEventListener('scroll',()=>{if(horizontal.scrollLeft!==timelineHeader.scrollLeft)horizontal.scrollLeft=timelineHeader.scrollLeft},{passive:true});
  const scale= root.querySelector('.motion-time-scale');
  scale.querySelectorAll('span:not(.motion-playhead)').forEach(tick=>tick.remove());
  for(let time=0;time<=durationMs;time+=1000){const tick=document.createElement('span');tick.textContent=(time/1000)+'秒';if(time===durationMs)tick.className='motion-last-tick';placeMarker(tick,time);scale.insertBefore(tick,scale.querySelector('.motion-playhead'))}
  source.before(root);
  view={root,source,button,separator,buttonLabel,play:root.querySelector('[data-motion-play]'),rewind:root.querySelector('[data-motion-rewind]'),scale:root.querySelector('.motion-time-scale'),elapsed:root.querySelector('.motion-playback output'),timeInput:root.querySelector('[data-motion-time]'),navigationSlot:root.querySelector('.motion-navigation-slot'),preview:root.querySelector('.motion-preview'),viewport:root.querySelector('.motion-canvas-viewport'),rows:root.querySelector('.motion-track-rows'),noObjects:root.querySelector('.motion-no-objects'),empty:root.querySelector('.motion-empty'),fields:root.querySelector('.motion-fields'),name:root.querySelector('.motion-object-name'),x:root.querySelector('[data-motion-x]'),y:root.querySelector('[data-motion-y]'),visible:root.querySelector('[data-motion-visible]'),removeKey:root.querySelector('[data-motion-delete-key]')};
  button.onclick=()=>active?leave():enter();
  Object.assign(view,{starts:startOptions,startActions,startError,startControls:[],startButtons:new Map(),motionSelect,addMotion,startSelect:root.querySelector('[data-motion-start-group]')});
  motionSelect.onchange=()=>{if(!pickedItem||playback||pointerDrag||timeDrag)return;draft.activeMotions.set(picked,motionSelect.value);reportStartError();updateMotionSelect();markActiveKey()};
  addMotion.onclick=()=>{if(!pickedItem||playback||pointerDrag||timeDrag)return;const motions=draft.motions.get(picked),motion={id:'motion-'+motions.length,name:'動き'+(motions.length+1),startId:draft.starts.at(-1).id};motions.push(motion);draft.activeMotions.set(picked,motion.id);reportStartError();updateMotionSelect();markActiveKey()};
  view.startSelect.onchange=changeStartGroup;
  view.visible.onchange=changeVisibility;view.removeKey.onclick=deleteKey;
  view.play.onclick=play;view.rewind.onclick=()=>{finishScrub(null);finishMove(null,true);setTime(0)};
  view.scale.onpointerdown=event=>{chooseTime(event,view.scale);view.scale.focus({preventScroll:true})};
  view.scale.onkeydown=event=>{const change=event.key==='ArrowLeft'?-stepMs:event.key==='ArrowRight'?stepMs:null;if(change!==null||['Home','End'].includes(event.key)){event.preventDefault();event.stopPropagation();setTime(event.key==='Home'?0:event.key==='End'?durationMs:draft.time+change)}};
  view.root.addEventListener('pointermove',scrubPointer,true);
  view.root.addEventListener('pointerup',event=>{if(timeDrag&&event.pointerId===timeDrag.pointerId){event.preventDefault();event.stopPropagation();finishScrub(event)}},true);
  for(const type of ['pointercancel','lostpointercapture'])view.root.addEventListener(type,event=>finishScrub(event,true),true);
  view.preview.addEventListener('pointerdown',startMove,true);view.preview.addEventListener('pointermove',movePointer,true);
  view.preview.addEventListener('pointerup',event=>{if(pointerDrag){event.preventDefault();event.stopPropagation();finishMove(event)}});
  for(const type of ['pointercancel','lostpointercapture'])view.preview.addEventListener(type,event=>finishMove(event,true));
  view.preview.addEventListener('dragstart',event=>event.preventDefault());view.preview.addEventListener('contextmenu',event=>event.preventDefault());
  window.addEventListener('blur',()=>{pausePlayback();finishScrub(null,true);if(pointerDrag)finishMove(null,true)});
  document.addEventListener('visibilitychange',()=>{if(document.hidden){pausePlayback();finishScrub(null,true);finishMove(null,true)}});
  let lastViewportWidth=view.viewport.clientWidth;
  new ResizeObserver(()=>{const width=view.viewport.clientWidth;if(width!==lastViewportWidth){finishScrub(null,true);lastViewportWidth=width}if(pointerDrag)finishMove(null,true);if(active)fit()}).observe(view.viewport);
  document.addEventListener('board-view-mode-changed',()=>{leave();scheduleRefresh()});document.addEventListener('menu-context-changing',()=>{if(active)leave()});
  // The prototype cannot execute normal object editing through a retained canvas selection.
  window.addEventListener('keydown',event=>{if(!active||event.target.closest?.('input,textarea,select,[contenteditable="true"]'))return;if(event.key==='Escape'&&(pointerDrag||timeDrag)){finishScrub(null,true);finishMove(null,true);event.preventDefault();event.stopImmediatePropagation();return}if(event.key==='Delete'){deleteKey();event.preventDefault();event.stopImmediatePropagation();return}if(['Backspace','F2'].includes(event.key)||(event.ctrlKey||event.metaKey)&&['v','x','d','z','y','g'].includes(event.key.toLowerCase())){event.preventDefault();event.stopImmediatePropagation()}},true);
  refresh();
 }
 desktop.addEventListener('change',()=>{if(!desktop.matches){leave();if(view){view.button.hidden=true;view.separator.hidden=true}}else{install();scheduleRefresh()}});
 window.Bolxiv.motion={scheduleRefresh,get active(){return active},get navigationHost(){return active&&available()?view.navigationSlot:null}};install();
})();

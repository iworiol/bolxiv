// Shared sequence playback with desktop editing. Records persist separately from normal content and Drive data.
(()=>{
 const desktop=matchMedia('(min-width:851px)');
 // A sequence-owned lane, never a layout object or position/appearance track.
 const castRowId='@sequence/cast';
 const castClip=clip=>clip?.kind==='cast'&&clip.objectId===castRowId;
 const castPositions=Object.freeze(['top','middle','bottom']);
 let view=null,active=false,unsupported=false,ownerGroup=null,queued=false,owner=null,page=null,picked=null,preview=null;
 const locks=new Map();
 const toolbarLocks=new Map();
 const phaseViewStates=new Map(),groupPhaseSelections=new WeakMap();
 let mountedPhaseId=null,viewRestoreToken=0,skipPhaseRestore=false;
 const drafts=new Map(),rows=new Map(),objects=new Map(),storedSequences=new Map(),pendingSequences=new Map(),identitySaved=new Set();
 let sequenceDb=null,storageReady=false,storageFailure=null,storageTimer=0,storageWorker=null,storageClearing=false,storageWarned=false;
 const sequencePrefix='bolxiv-sequence:';
 const sequenceHistories=new WeakMap(),removedSequenceObjects=new Map(),clipMembershipEpochs=new WeakMap();
 // Group editing composes phase-local drafts; it never turns layout objects into shared objects.
 let groupEditor=null,groupContext=null,groupSwitch=false,groupRebuilding=false;
 let referenceSelection=null,clipNameEdit=null;
 const ghostFrames=new Map();
 const groupPreviewCache=new Map();let groupLayoutDirty=false,playbackRangeRevision=0,playbackRangeCache=null;
 const groupRecords=new Map(),groupHistories=new Map(),groupViews=new Map(),groupStructures=new Map();
 const groupRecordKey=id=>'group-editor:'+id;
 function pendingSequenceRecord(id){return pendingSequences.has(id)?pendingSequences.get(id):storedSequences.get(id)}
 const memberKey=(phaseId,objectId)=>JSON.stringify([phaseId,objectId]);
 const objectKind=item=>JSON.stringify([item.type,item.iconName||'',item.lineStyle?.startsWith('tether-')?item.lineStyle:'',item.svgPreset?item.svgPresetName:'']);
 const groupOffset=()=>groupContext?.spans.find(span=>span.id===data.pageSequenceIds[data.page])?.offset||0;
 const groupTime=()=>groupOffset()+(draft?.time||0);
 function groupRecord(){
  if(!groupEditor)return null;const key=groupRecordKey(groupEditor.id);let record=groupRecords.get(key);
  if(!record){const saved=pendingSequenceRecord(key);record=saved?.schema==='group1'&&Array.isArray(saved.links)&&saved.links.every(link=>Array.isArray(link)&&link.every(key=>typeof key==='string'))&&Array.isArray(saved.order)&&saved.order.every(key=>typeof key==='string')?structuredClone(saved):{schema:'group1',links:[],order:[]};groupRecords.set(key,record)}return record;
 }
 function groupSpans(){
  let offset=0;return groupMembers(groupEditor.id).filter(id=>data.pageBoardShapes[data.pageSequenceIds.indexOf(id)]!=='image4').map(id=>{
   const index=data.pageSequenceIds.indexOf(id),items=sequenceObjects(data.pages[index]),valid=new Set(items.filter(item=>sequenceTarget(item)&&!item.locked).map(item=>item.id));let value=editableSequence(id);
   if(!value){value={time:0,starts:[],bases:new Map(),tracks:new Map(),motions:new Map(),activeMotions:new Map()};drafts.set(id,value)}
   const end=Math.max(0,...value.starts.filter(clip=>castClip(clip)||valid.has(clip.objectId)).map(clip=>clip.end)),span={id,index,items,value,end,length:Math.max(1000,end),offset,name:data.pageNames[index]||'フェーズ'};offset+=span.length;return span;
  });
 }
 const individualIconNames=new Set(Object.values(iconFiles).flat().flatMap(entry=>[entry[0],entry[2]]));
 const canGroupObjectKind=item=>item.type!=='marker'&&!(item.type==='icon'&&individualIconNames.has(item.iconName));
 const groupRowBucket=unit=>unit.lower?1:0;
 const groupRowDragType=unit=>'application/x-bolxiv-group-bucket-'+groupRowBucket(unit);
 function buildGroupContext(){
  invalidatePlaybackRange();
  if(!groupEditor||groupEditor.board!==data||!playlistEntries().includes(groupKey(groupEditor.id))){groupEditor=null;groupContext=null;return}
  const spans=groupSpans(),members=new Map();
  for(const span of spans){const ids=objectLayerBlocks(span.items.slice().reverse()).flat().map(item=>item.id);for(const id of ids){const item=span.items.find(item=>item.id===id);if(!sequenceObject(item)||item.locked)continue;const key=memberKey(span.id,id);members.set(key,{key,span,item})}}
  const structureKey=groupRecordKey(groupEditor.id),signature=JSON.stringify([spans.map(span=>span.id),[...members].map(([key,ref])=>[key,objectKind(ref.item),ref.item.sequenceExcluded===true]).sort(([a],[b])=>a.localeCompare(b))]);if(groupStructures.has(structureKey)&&groupStructures.get(structureKey)!==signature)groupHistories.delete(structureKey);groupStructures.set(structureKey,signature);
  const record=groupRecord(),units=[],byKind=new Map();
  const phaseCounts=new Map();for(const ref of members.values()){if(!sequenceTarget(ref.item))continue;let counts=phaseCounts.get(ref.span.id);if(!counts)phaseCounts.set(ref.span.id,counts=new Map());const kind=objectKind(ref.item),ordinal=counts.get(kind)||0;counts.set(kind,ordinal+1);let slots=byKind.get(kind);if(!slots)byKind.set(kind,slots=[]);let unit=slots[ordinal];if(!unit){unit={key:ref.key,refs:[]};slots[ordinal]=unit;units.push(unit)}unit.refs.push(ref)}
  const typeGroups=new Map();for(const [kind,slots]of byKind)if(slots.length>=2&&canGroupObjectKind(slots[0].refs[0].item)){const compact=(record.typePlacement?.[kind]||'lower')==='lower',separate=compact?spans.map(span=>{const refs=slots.flatMap(unit=>unit.refs.filter(ref=>ref.span.id===span.id));return refs.length?{key:refs[0].key,refs,compact:true}:null}).filter(Boolean):slots.flatMap(unit=>unit.refs.map(ref=>({key:ref.key,refs:[ref]})));if(compact)typeGroups.set(kind,separate);for(const unit of slots)units.splice(units.indexOf(unit),1);units.push(...separate)}
  // Manual associations compose whole automatic rows, without modifying phase-local objects.
  for(const link of record.manualLinks||[]){
   if(!Array.isArray(link))continue;const keys=new Set(link),parts=units.filter(unit=>unit.refs.some(ref=>keys.has(ref.key)));
   const refs=parts.flatMap(unit=>unit.refs);
   if(parts.length<2||parts.some(unit=>typeGroups.has(objectKind(unit.refs[0].item))))continue;
   const merged={key:parts[0].key,refs:refs.sort((a,b)=>a.span.index-b.span.index||link.indexOf(a.key)-link.indexOf(b.key)),manualLink:link,labelGroups:parts.slice().sort((a,b)=>Math.min(...a.refs.map(ref=>link.indexOf(ref.key)))-Math.min(...b.refs.map(ref=>link.indexOf(ref.key)))).map(part=>part.refs)};
   for(const part of parts)units.splice(units.indexOf(part),1);units.push(merged);
  }
  const ordinal=new Map([...members.keys()].map((key,i)=>[key,i])),rank=new Map((record.order||[]).map((key,i)=>[key,i])),manual=record.orderMode==='manual',compare=(a,b)=>manual?(rank.get(a.key)??100000+(ordinal.get(a.key)||0))-(rank.get(b.key)??100000+(ordinal.get(b.key)||0)):(ordinal.get(a.key)||0)-(ordinal.get(b.key)||0),blocks=[],seen=new Set();
  for(const unit of units){const kind=objectKind(unit.refs[0].item),siblings=unit.manualLink?null:typeGroups.get(kind);unit.typeGroup=siblings?kind:null;unit.lower=siblings?(record.typePlacement?.[kind]||'lower')==='lower':record.rowPlacement?.[unit.key]?record.rowPlacement[unit.key]==='lower':Array.isArray(record.lowerRows)&&record.lowerRows.includes(unit.key);if(siblings){if(!seen.has(kind)){seen.add(kind);siblings.sort((a,b)=>a.refs[0].span.index-b.refs[0].span.index||compare(a,b));blocks.push(siblings)}}else blocks.push([unit])}
  blocks.sort((a,b)=>groupRowBucket(a[0])-groupRowBucket(b[0])||(manual?compare(a[0],b[0]):Math.max(...b.map(unit=>unit.refs.length))-Math.max(...a.map(unit=>unit.refs.length))||compare(a[0],b[0])));
  units.splice(0,units.length,...blocks.flat());for(const siblings of typeGroups.values())siblings.forEach((unit,index)=>{unit.groupHead=index===0});
  for(const unit of units){const counts=new Map();for(const ref of unit.refs){ref.lane=counts.get(ref.span.id)||0;counts.set(ref.span.id,ref.lane+1)}for(const ref of unit.refs){ref.lanes=counts.get(ref.span.id);ref.compact=!!unit.compact;if(unit.labelGroups?.length>2){ref.manualLane=unit.labelGroups.findIndex(group=>group.includes(ref));ref.manualLanes=unit.labelGroups.length}}}
  const previous=new Map((groupContext?.units||[]).map(unit=>[unit.key,unit]));for(const unit of units){const old=previous.get(unit.key);if(old){unit.track=old.track;unit.row=old.row;unit.toggle=old.toggle}}const order=units.map(unit=>unit.key),visibleUnits=units.map(unit=>({...unit,allRefs:unit.refs,refs:unit.refs.filter(ref=>sequenceTarget(ref.item))})).filter(unit=>unit.refs.length);groupContext={spans,members,typeGroups,order,units:visibleUnits,total:spans.reduce((sum,span)=>sum+span.length,0)};
 }
 function groupRecordProjection(record,context=groupContext){return {...structuredClone(record),...(context?{links:[],order:context.order.slice()}:{})}}
 function readGroupRecord(key,board){const record=groupRecords.get(key)||pendingSequenceRecord(key);return record&&groupEditor?.board===board&&groupRecordKey(groupEditor.id)===key&&groupContext?groupRecordProjection(record):record}
 function groupSnapshot(){const record=groupRecordProjection(groupRecord());delete record.collapsedTypes;return {record,phases:groupContext.spans.map(span=>[span.id,encodeDraft(span.value)])}}
 function groupHistory(){const key=groupRecordKey(groupEditor.id);let state=groupHistories.get(key);if(!state){state={current:JSON.stringify(groupSnapshot())};groupHistories.set(key,state)}return state}
 function performGroupEditCommit(){
  buildGroupContext();const state=groupHistory(),next=JSON.stringify(groupSnapshot());
  if(next!==state.current){rememberCrossPhaseEdit(JSON.parse(state.current),JSON.parse(next));state.current=next}
  const record=groupRecord();record.links=[];record.order=groupContext.order.slice();
  return reserveSequenceWrite(groupRecordKey(groupEditor.id),structuredClone(record));
 }
 function saveGroupEdit(){publishSequenceWrite(performGroupEditCommit());updateHistoryButtons()}
 function rememberGroupView(){if(groupEditor&&groupContext&&draft&&!unsupported)groupViews.set(groupRecordKey(groupEditor.id),{...captureEditorView(),phaseId:data.pageSequenceIds[data.page]})}
 function rememberGroupPreview(){
  clearReferenceSelection();
  if(!groupContext||!preview||unsupported)return;const id=data.pageSequenceIds[data.page];groupPreviewCache.delete(id);groupPreviewCache.set(id,{owner:data,page:current(),node:preview,objects:new Map(objects),lookup:view.connectionLookup,followers:view.connectedFollowers,lines:view.connectedLines,cast:view.castPreview});while(groupPreviewCache.size>6)groupPreviewCache.delete(groupPreviewCache.keys().next().value);
 }
 function restoreGroupPreview(){
  const id=data.pageSequenceIds[data.page],saved=groupPreviewCache.get(id);if(!saved||saved.owner!==data||saved.page!==current())return false;
  groupPreviewCache.delete(id);groupPreviewCache.set(id,saved);objects.clear();for(const [key,node]of saved.objects)objects.set(key,node);preview=saved.node;view.connectionLookup=saved.lookup;view.connectedFollowers=saved.followers;view.connectedLines=saved.lines;view.castPreview=saved.cast;
  preview.classList.toggle('grid-hidden',!gridVisible);preview.style.setProperty('--grid-step',stage.style.getPropertyValue('--grid-step'));preview.style.transform='scale('+(view.previewScale||1)+')';view.preview.replaceChildren(preview);view.preview.inert=false;return true;
 }
 function groupRefAt(unit,event,phaseId=data.pageSequenceIds[data.page]){
  const refs=unit.refs.filter(ref=>ref.span.id===phaseId);if(refs.length<2)return refs[0];const bounds=unit.row.getBoundingClientRect();if(unit.labelGroups?.length>2){const slot=Math.max(0,Math.min(unit.labelGroups.length-1,Math.floor(((event?.clientY??bounds.top)-bounds.top)/15)));return unit.labelGroups[slot].find(ref=>ref.span.id===phaseId)}if(unit.compact)return refs[Math.max(0,Math.min(refs.length-1,Math.floor(((event?.clientY??bounds.top)-bounds.top)/15)))];return refs[event&&event.clientY>=bounds.top+bounds.height/2?1:0];
 }
 function paintGroupLane(node,ref,key=false){
  const stacked=ref?.manualLanes>2,split=stacked||ref?.lanes===2||ref?.compact===true;node.classList.toggle('motion-half-lane',split);node.classList.toggle('motion-compact-secondary',!!ref?.compact&&ref.lane>0);const objectId=ref?.item?.id||node.dataset.objectId||'';if(node.dataset.objectId!==objectId)node.dataset.objectId=objectId;
  const top=stacked?((ref.manualLane*15+(key?7.5:1.5))+'px'):ref?.compact?(key?(ref.lane*15+7.5)+'px':(ref.lane*15+1.5)+'px'):split?(key?(ref.lane?75:25)+'%':'calc('+(ref.lane?75:25)+'% - 6px)'):(key?'50%':'calc(50% - 12px)');if(node.style.top!==top)node.style.top=top;
 }
 function registerGroupRow(unit,phaseId){
  if(!desktop.matches)return;
  const refs=unit.refs.filter(ref=>ref.span.id===phaseId);unit.row.dataset.id=refs[0]?.item.id||'@group-row:'+unit.key;
  for(const ref of refs){rows.set(ref.item.id,{id:ref.item.id,track:unit.track,label:ref.item.label||objectTitle(ref.item),markers:new Map(),ref});if(!draft.motions.has(ref.item.id))draft.motions.set(ref.item.id,[]);for(const frame of draft.tracks.get(ref.item.id)||[])renderMarker(ref.item.id,frame.time)}
 }
 function updateGroupRowPresence(){
  if(!desktop.matches)return;
  if(!groupContext)return;const id=data.pageSequenceIds[data.page];for(const unit of groupContext.units){unit.row?.classList.toggle('motion-phase-absent',!unit.refs.some(ref=>ref.span.id===id));if(!unit.manualLink||!unit.row)continue;
   const present=unit.refs.filter(ref=>ref.span.id===id),fallback=unit.refs.filter(ref=>ref.span.index<data.page).at(-1)||unit.refs[0],refs=unit.labelGroups?unit.labelGroups.map(group=>group.find(ref=>ref.span.id===id)||group.filter(ref=>ref.span.index<data.page).at(-1)||group[0]):present.length?present:unit.refs.filter(ref=>ref.span.id===fallback.span.id),label=unit.row.querySelector('.motion-track-label'),signature=JSON.stringify(refs.map(ref=>[ref.key,ref.span.id!==id,ref.item.label,layerObjectIcon(ref.item)]));
   if(label.dataset.memberSignature===signature)continue;label.dataset.memberSignature=signature;label.replaceChildren();label.classList.toggle('motion-paired-label',refs.length>=2);
   for(const [slot,ref]of refs.entries()){const member=document.createElement('span');member.className='motion-row-member';member.classList.toggle('motion-member-absent',ref.span.id!==id);if(unit.labelGroups)member.dataset.labelSlot=String(slot);member.dataset.memberId=ref.item.id;member.title=ref.span.name+'：'+(ref.item.label||objectTitle(ref.item))+(ref.span.id!==id?'（このフェーズにはありません）':'');const icon=document.createElement('img');icon.className='motion-object-icon';icon.src=layerObjectIcon(ref.item);icon.alt='';icon.draggable=false;const name=document.createElement('span');name.textContent=ref.item.label||objectTitle(ref.item);member.append(icon,name);label.append(member)}
  }
 }
 function updateGroupPhaseCaption(){
  if(!desktop.matches)return;
  updateGroupRowVisibility();updateGroupRowPresence();const id=data.pageSequenceIds[data.page];for(const node of view.groupBoundaries.children)node.classList.toggle('active',node.dataset.phaseId===id);
  updateSelectionLabel();
 }
 function updateGroupRowVisibility(){
  if(!desktop.matches)return;
  if(!groupContext)return;const phaseId=data.pageSequenceIds[data.page],editId=groupEditor.editPhaseId||phaseId,collapsed=new Set(groupRecord().collapsedTypes||[]),groups=new Map();
  for(const unit of groupContext.units){if(unit.typeGroup){if(!groups.has(unit.typeGroup))groups.set(unit.typeGroup,[]);groups.get(unit.typeGroup).push(unit)}else if(unit.row)unit.row.style.display=unit.refs.length>1||unit.refs.some(ref=>ref.span.id===editId)?'':'none'}
  for(const [kind,units]of groups){const present=units.filter(unit=>unit.refs.some(ref=>ref.span.id===phaseId)),head=present[0]||units[0],expanded=present.length>0&&!collapsed.has(kind);for(const unit of units){unit.groupHead=unit===head;unit.placeholder=!present.length&&unit===head;unit.row.style.display=present.length?(unit.refs.some(ref=>ref.span.id===phaseId)&&(expanded||unit===head)?'':'none'):(unit===head?'':'none');unit.row.classList.toggle('motion-type-empty',unit.placeholder);if(unit.compact){unit.row.style.height=Math.max(30,present.length&&expanded?unit.refs.length*15:30)+'px';unit.row.classList.toggle('motion-compact-collapsed',!expanded)}decorateGroupTypeRow(unit);const label=unit.row.querySelector('.motion-track-label');if(unit.placeholder){label.setAttribute('aria-disabled','true');label.title='このフェーズには対象がありません'}else{label.removeAttribute('aria-disabled');label.title=unit.refs.map(ref=>ref.span.name+'：'+(ref.item.label||objectTitle(ref.item))).join('\n')}}if(head.toggle){head.toggle.disabled=!present.length;head.toggle.title=present.length?'同じ種類のオブジェクトを開閉':'このフェーズには対象がありません';updateDisclosureControl(head.toggle,expanded,head.toggle);head.row.querySelector('.motion-type-count').textContent=String(present.reduce((count,unit)=>count+unit.refs.filter(ref=>ref.span.id===phaseId).length,0))}}
 }
 function activateGroupPhase(id,time=0,{editing=true}={}){
  clipNameEdit?.finish(false);
  const span=groupContext?.spans.find(span=>span.id===id);if(!span)return;
  if(editing)groupEditor.editPhaseId=id;
  if(span.index===data.page&&owner===data&&page===current()&&ownerGroup===groupKey(groupEditor.id)){if(editing)updateGroupRowVisibility();setTime(time,{snap:false});return}
  // The group row layout and scroll extent are unchanged at a phase boundary.
  pausePlayback();cancelCoordinatePreview();closeSequenceMenu();rememberGroupPreview();viewRestoreToken++;clearKeySelection();selectedObjects.clear();selectedClips.clear();objectAnchor=null;recordingBand=selectedBand=null;view.root.style.removeProperty('--motion-cursor-color');
  data.page=span.index;data.activePhaseGroup=null;selected=null;selectedIds=[];individualGroupSelection=null;selectedPhaseIndexes=[];phaseSelectionOwner=data;owner=data;page=current();ownerGroup=groupKey(groupEditor.id);mountedPhaseId=id;draft=span.value;unsupported=false;groupLayoutDirty=true;picked=null;pickedItem=null;activeKey=null;
  // Prepare the cold canvas before replacing timeline markers. Snapshot style reads
  // must not force layout of newly rebuilt timeline rows twice at this boundary.
  if(!restoreGroupPreview()){objects.clear();paintCanvasSnapshot(data,data.page);snapshot()}
  if(desktop.matches){
  for(const row of rows.values())for(const node of row.markers.values())node.remove();
  const castTrack=view.castRows.querySelector('.motion-track');rows.clear();rows.set(castRowId,{id:castRowId,track:castTrack,label:'キャストバー',markers:new Map()});view.buildingTracks=true;
  try{for(const unit of groupContext.units)registerGroupRow(unit,id);renderStarts()}finally{view.buildingTracks=false}
  }
  if(!desktop.matches)renderStarts();
  selectObject(null);setTime(time,{snap:false});updateGroupPhaseCaption();document.dispatchEvent(new Event('sequence-phase-changed'));scheduleBoardSave(true);
 }
 function seekGroupTime(time){
  if(!groupContext)return setTime(time,{snap:false});const total=groupContext.total,value=Math.max(0,Math.min(total,time)),span=groupContext.spans.find(span=>value<span.offset+span.length)||groupContext.spans.at(-1);if(!span)return;
  activateGroupPhase(span.id,value-span.offset,{editing:false});
 }
 // Explicit one-shot handoff: association itself never changes either phase's data.
 function groupPositionHandoff(unit,edge='start',objectId=picked){
  const at=groupContext?.spans.findIndex(span=>span.id===data.pageSequenceIds[data.page])??-1,target=unit?.refs.find(ref=>ref.span.id===data.pageSequenceIds[data.page]&&ref.item.id===objectId),end=edge==='end',adjacent=groupContext?.spans[at+(end?1:-1)],source=adjacent&&unit?.refs.find(ref=>ref.span.id===adjacent.id&&ref.lane===target?.lane),neighbor=end?'次':'前';
  const label=(adjacent&&target?adjacent.name:neighbor+'フェーズ')+'の'+(end?'開始':'終了')+'位置に合わせる',frames=(target?.span.value.tracks.get(target.item.id)||[]).filter(positionFrame),frame=end?frames.at(-1):frames[0];
  const error=!target?'現在のフェーズに対応するオブジェクトがありません。':!adjacent?(end?'グループの最終フェーズには次フェーズがありません。':'グループの先頭フェーズには前フェーズがありません。'):!source?neighbor+'フェーズに同じ行のオブジェクトがありません。':target.item.locked?'ロック中のオブジェクトの位置は変更できません。':(supportsCenterFollow(target.item)&&target.item.followTargetId)||(target.item.type==='segment'&&(target.item.lineConnections?.start||target.item.lineConnections?.end))?'接続先に位置が従うため、接続先のオブジェクトで位置を合わせてください。':!frame?'このオブジェクトには位置キーがありません。':null;
  return {target,source,label,error,frame,time:frame?.time,sourceTime:end?0:source?.span.end};
 }
 function alignGroupPosition(unit,edge='start',keyFrame=null){
  if(!groupContext||!canReorderRows())return;const plan=groupPositionHandoff(unit,edge);if(plan.error){notify(plan.error);return}if(keyFrame!==plan.frame||selectedKeyRecords().length!==1)return;
  const {target,source,frame,time,sourceTime}=plan,end=edge==='end',lookup=new Map(source.span.items.map(item=>[item.id,item])),followContext=createFollowPositionContext(lookup,item=>followVisualAt(item,sourceTime,source.span.value)),read=item=>followObjectPosition(item,lookup,other=>rawPositionAt(other,sourceTime,source.span.value),followContext),point=segmentConnectionPose(source.item,lookup,read)||read(source.item),position={x:rounded(point.x),y:rounded(point.y)};
  if(!Number.isFinite(position.x)||!Number.isFinite(position.y))return;
  if(frame.x===position.x&&frame.y===position.y){notify((end?'最後':'最初')+'の位置キーは'+(end?'次':'前')+'フェーズの'+(end?'開始':'終了')+'位置と一致しています。');return}
  groupHistory();Object.assign(frame,position);
  persistDraft();selectObject(target.item.id);setTime(time,{snap:false});notify(source.span.name+'の'+(end?'開始':'終了')+'位置を、'+(end?'最後':'最初')+'の位置キーに反映しました。');
 }
 function positionPasteTarget(id){
  const item=sequenceObjects(current()).find(item=>item.id===id&&sequenceTarget(item)),error=!item?'対象のオブジェクトが見つかりません。':item.locked?'ロック中のオブジェクトの位置は変更できません。':(supportsCenterFollow(item)&&item.followTargetId)||(item.type==='segment'&&(item.lineConnections?.start||item.lineConnections?.end))?'接続先に位置が従うため、接続先のオブジェクトで位置を合わせてください。':null;
  return {item,error};
 }
 function keyLayoutPosition(id,frame){const target=positionPasteTarget(id);return {...target,error:!target.item||!draft.tracks.get(id)?.includes(frame)?'対象のキーが見つかりません。':target.error}}
 let copiedPosition=null;
 function copyHeadPosition(id){
  const item=sequenceObjects(current()).find(item=>item.id===id);if(!item)return;
  const position=positionAt(item);copiedPosition={x:position.x,y:position.y};notify('ヘッド位置の座標をコピーしました。');
 }
 function pasteHeadPosition(id){
  if(!active||!desktop.matches||unsupported||!copiedPosition||playback||pointerDrag||timeDrag)return;
  const {item,error}=positionPasteTarget(id);if(error){notify(error);return}
  const time=Math.round(draft.time/stepMs)*stepMs,position=positionAt(item,time);if(position.x===copiedPosition.x&&position.y===copiedPosition.y)return;const plan=recordingPlan(id,time);if(plan.error){reportStartError(plan.error);notify(plan.error);return}
  setHistoryTarget('sequence');sequenceHistory();const clipCount=draft.starts.length,frame=recordAt(id,time);if(!frame)return;
  Object.assign(frame,copiedPosition);if(!draft.bases.has(id))draft.bases.set(id,{x:item.x,y:item.y});
  persistDraft();if(draft.starts.length!==clipCount)renderStarts(new Set([id]));reportStartError();selectObject(id);renderMarker(id,time,{syncSelection:false});setTime(time,{snap:false});notify('ヘッド位置へ座標を貼り付けました。');
 }
 function appendRowPositionActions(id){
  const target=positionPasteTarget(id),missing=!target.item?'現在のフェーズに対象のオブジェクトがありません。':'';
  appendSequenceMenuSection('copy',[
   sequenceMenuAction('copy-position','位置をコピー',()=>copyHeadPosition(id),{reason:missing,title:'ヘッド位置の座標だけをコピーします。'}),
   sequenceMenuAction('paste-position','位置を貼り付け',()=>pasteHeadPosition(id),{reason:missing||(!copiedPosition?'先に位置をコピーしてください。':target.error),title:'ヘッド位置へ貼り付けます。必要なクリップとキーは自動作成します。'})
  ]);
 }
 // Menu targets stay independent; section order and command presentation are shared.
 function sequenceMenuAction(action,label,invoke,{reason='',title='',shortcut=null,destructive=false,close=true}={}){
  const board=data,items=current(),value=draft;
  const button=createMenuAction({label,shortcut,disabled:!!reason,destructive,onInvoke:()=>{if(!active||data!==board||current()!==items||draft!==value||playback||pointerDrag||timeDrag)return;if(close)closeSequenceMenu();invoke()}});
  button.dataset.action=action;button.title=reason||title;return button;
 }
 function appendSequenceMenuSection(name,items){
  if(!items.length)return;if(sequenceMenu.childElementCount)sequenceMenu.append(createMenuSeparator());
  for(const item of items){item.dataset.menuSection=name;sequenceMenu.append(item)}
 }
 function sequenceSubmenu(action,label,items){
  const child=document.createElement('div');child.id='motion-'+action+'-menu';child.className='object-context-menu';child.setAttribute('role','menu');child.setAttribute('aria-label',label);child.hidden=true;child.append(...items);
  const close=()=>setMenuOpen(child,false,{trigger:toggle});
  const open=(hover=false)=>{
   if(!child.hidden){if(hover!==true)close();return}for(const entry of sequenceMenu._submenuHover?.items||[])if(entry.submenu!==child)entry.close();
   addPhoneMenuClose(child,()=>{close();toggle.focus({preventScroll:true})});setMenuOpen(child,true,{trigger:toggle});child.style.left='4px';const r=toggle.getBoundingClientRect(),parent=sequenceMenu.getBoundingClientRect(),bounds=child.getBoundingClientRect();
   const overlap=3;child.style.left=Math.max(4,Math.min(parent.right-overlap+bounds.width>innerWidth-4?parent.left-bounds.width+overlap:parent.right-overlap,innerWidth-bounds.width-4))+'px';child.style.top=Math.max(4,Math.min(r.top,innerHeight-bounds.height-4))+'px';
   if(hover!==true)child.querySelector('button:enabled')?.focus({preventScroll:true});
  };
  const toggle=createMenuAction({label:label+' ▸',onInvoke:()=>open()});toggle.dataset.action=action;toggle.setAttribute('aria-haspopup','menu');toggle.setAttribute('aria-expanded','false');toggle.setAttribute('aria-controls',child.id);
  sequenceMenu.append(toggle,child);bindSubmenuHover(toggle,child,open,close,{immediateSiblingClose:true,focusOnHover:true,closeDelay:140});
  toggle.onkeydown=event=>{if(event.key==='ArrowRight'){event.preventDefault();event.stopPropagation();open(true);child.querySelector('button:enabled')?.focus({preventScroll:true})}};
  child.onkeydown=event=>{if(['Escape','ArrowLeft'].includes(event.key)){event.preventDefault();event.stopPropagation();close();toggle.focus({preventScroll:true})}};
  return toggle;
 }
 function appendRowOrganizationActions(unit,event){
  const unavailable=!groupContext?'グループ全体の編集中のみ使えます。':!unit?'対象の行がありません。':'',candidates=unavailable?[]:groupMergeCandidates(unit),ids=unit?.compact?unit.refs.filter(ref=>ref.span.index===data.page&&!ref.item.locked&&sequenceTarget(ref.item)&&rows.has(ref.item.id)).map(ref=>ref.item.id):[],time=Math.round(draft.time/stepMs)*stepMs;
  const addError=unavailable||(!unit.compact?'種類ごとに自動でまとめた行で使えます。':clipAdditionError(ids,time));
  appendSequenceMenuSection('edit',[sequenceMenuAction('add-all-clips','全対象にクリップを追加',()=>addClipsAtHead(ids,ids[0],new Set(ids)),{reason:addError,title:'現在フェーズの'+ids.length+'個に、現在時刻から1秒のクリップを追加します。'})]);
  appendSequenceMenuSection('organize',[
   sequenceMenuAction('row-upper','上側へ戻す',()=>moveGroupRowsLower(unit,false),{reason:unavailable||(!unit.lower?'すでに上側にあります。':'')}),
   sequenceMenuAction('row-lower','下側へ移動',()=>moveGroupRowsLower(unit,true),{reason:unavailable||(unit.lower?'すでに下側にあります。':'')}),
   sequenceMenuAction('sort-presence','登場フェーズ数で整列',sortGroupRowsByPresence,{reason:unavailable}),
   sequenceMenuAction('sort-kind','種類で整列',sortGroupRows,{reason:unavailable})
  ]);
  appendSequenceMenuSection('merge',[
   sequenceMenuAction('merge-rows','同じ行にまとめる…',()=>showGroupMergeMenu(event,unit),{reason:unavailable||(unit.lower||unit.typeGroup?'上側の個別行で使えます。':!candidates.length?'まとめられる行がありません。':''),close:false}),
   sequenceMenuAction('separate-rows','行のまとめを解除',()=>separateGroupRow(unit),{reason:unavailable||(!unit.manualLink?'手動でまとめた行ではありません。':'')})
  ]);
 }
 function pasteKeyPosition(id,frame){
  if(!copiedPosition||playback||pointerDrag||timeDrag)return;
  const {item,error}=keyLayoutPosition(id,frame);if(error){notify(error);return}
  const position=positionAt(item,frame.time);if(position.x===copiedPosition.x&&position.y===copiedPosition.y)return;
  sequenceHistory();Object.assign(frame,copiedPosition);if(!draft.bases.has(id))draft.bases.set(id,{x:item.x,y:item.y});
  persistDraft();setTime(draft.time,{snap:false});notify('選択したキーへ位置を貼り付けました。');
 }
 function alignKeyToLayout(id,frame){
  if(!active||playback||pointerDrag||timeDrag||selectedKeyRecords().length!==1)return;const {item,error}=keyLayoutPosition(id,frame);if(error){notify(error);return}
  const position={x:rounded(item.x),y:rounded(item.y)};if(frame.x===position.x&&frame.y===position.y){notify('このキーはレイアウトの位置と一致しています。');return}
  sequenceHistory();Object.assign(frame,position);if(!draft.bases.has(id))draft.bases.set(id,{x:item.x,y:item.y});persistDraft();selectObject(id);setTime(frame.time,{snap:false});notify('選択したキーをレイアウトの位置に合わせました。');
 }
 function sortGroupRows(){
  if(!groupContext||!canReorderRows())return;groupHistory();const record=groupRecord(),units=groupContext.units.slice(),kinds=new Map();for(const unit of units){const kind=objectKind(unit.refs[0].item);if(!kinds.has(kind))kinds.set(kind,kinds.size)}
  units.sort((a,b)=>kinds.get(objectKind(a.refs[0].item))-kinds.get(objectKind(b.refs[0].item))||a.refs[0].span.index-b.refs[0].span.index);record.orderMode='manual';record.order=units.map(unit=>unit.key);saveGroupEdit();rebuildGroupView();
 }
 function sortGroupRowsByPresence(){
  if(!groupContext||!canReorderRows())return;groupHistory();groupRecord().orderMode='auto';saveGroupEdit();rebuildGroupView();
 }
 function rebuildGroupView(){
  if(!groupContext||groupRebuilding)return;const saved=captureEditorView();groupRebuilding=true;try{buildGroupContext();timelineDurationMs=groupContext.total;view.rulerEnd=null;syncTimelineExtent();rows.clear();view.rows.replaceChildren();view.castRows.replaceChildren();renderGroupRows();renderGroupBoundaries();renderStarts();setTime(draft.time,{snap:false});restoreEditorView(saved);groupHistory()}finally{groupRebuilding=false}
 }
 function updateGhostFrame(node){
  let frame=ghostFrames.get(node);if(!node.isConnected||!node.classList.contains('motion-object-ghost')){frame?.remove();ghostFrames.delete(node);return}
  if(!frame){frame=document.createElement('div');frame.className='motion-ghost-frame';frame.setAttribute('aria-hidden','true');const style=getComputedStyle(node);frame.dataset.fallbackWidth=style.width;frame.dataset.fallbackHeight=style.height;frame.dataset.fallbackTransform=style.transform;node.after(frame);ghostFrames.set(node,frame)}
  const values={left:node.style.left,top:node.style.top,width:node.style.width||frame.dataset.fallbackWidth,height:node.style.height||frame.dataset.fallbackHeight,transform:node.style.transform||frame.dataset.fallbackTransform,display:node.style.display==='none'?'none':'block'};for(const [name,value]of Object.entries(values))if(frame.style[name]!==value)frame.style[name]=value;
 }
 function updateGhostFrames(){for(const node of [...ghostFrames.keys()])updateGhostFrame(node)}
 function clearReferenceSelection(){
  if(!referenceSelection)return;referenceSelection.node?.remove();updateGhostFrames();referenceSelection.caption?.remove();referenceSelection=null;
 }
 function selectReferenceUnit(unit){
  if(!groupContext||playback||pointerDrag||timeDrag)return;
  const at=groupContext.spans.findIndex(span=>span.id===data.pageSequenceIds[data.page]),before=unit.refs.filter(ref=>groupContext.spans.indexOf(ref.span)<at).at(-1),ref=before||unit.refs.find(ref=>groupContext.spans.indexOf(ref.span)>at);if(!ref)return;
  selectObject(null);const time=before?ref.span.length:0,lookup=new Map(ref.span.items.map(item=>[item.id,item])),followContext=createFollowPositionContext(lookup,item=>followVisualAt(item,time,ref.span.value)),read=item=>followObjectPosition(item,lookup,target=>rawPositionAt(target,time,ref.span.value),followContext),pose=segmentConnectionPose(ref.item,lookup,read)||read(ref.item),state=appearanceAt(ref.item,time,ref.span.value),transform=transformAt(ref.item,time,ref.span.value);
  const visual={...ref.item,id:'sequence-reference-ghost',x:pose.x,y:pose.y,visible:true,...(Number.isFinite(pose.width)?{width:pose.width,rotation:pose.rotation}:{})},node=createCanvasObjectVisual(visual,ref.span.items.indexOf(ref.item),[]),label=ref.span.name+'の'+(before?'終了':'開始')+'状態（参照専用）';
  node.classList.remove('obj');node.classList.add('motion-object','motion-object-ghost','motion-reference-ghost');node.removeAttribute('data-id');node.style.setProperty('display','block','important');const combined=state.scale*transform.scale,scale=combined>.001?combined:1;node.style.transform=(node.style.transform||'translate(-50%,-50%)')+(transform.rotation?' rotate('+transform.rotation+'deg)':'')+(scale!==1?' scale('+scale+')':'');node.title=label;node.setAttribute('aria-label',label);node.inert=true;
  (preview.querySelector('.motion-objects')||preview).append(node);updateGhostFrame(node);const caption=document.createElement('div');caption.className='motion-reference-label';caption.textContent=ref.span.name+'｜'+(before?'終了':'開始')+'状態';view.preview.append(caption);referenceSelection={unitKey:unit.key,node,caption};unit.row.classList.add('selected');unit.row.querySelector('.motion-track-label').classList.add('selected');unit.row.querySelector('.motion-track-label').setAttribute('aria-pressed','true');view.empty.hidden=false;view.empty.textContent='このフェーズにはありません。'+label+'を確認表示しています。';
 }
 function canDropGroupRows(unit){
  if(!reorderSources?.length||reorderSources.includes(unit.key))return false;const sources=groupContext.units.filter(candidate=>reorderSources.includes(candidate.key));return sources.every(candidate=>groupRowBucket(candidate)===groupRowBucket(unit))&&(reorderGroupScope?sources.every(candidate=>candidate.typeGroup===reorderGroupScope&&candidate.refs[0].span.id===unit.refs[0].span.id)&&unit.typeGroup===reorderGroupScope:!unit.typeGroup||unit.groupHead);
 }
 function toggleGroupType(kind){
  if(!groupContext||!canReorderRows())return;const record=groupRecord(),collapsed=new Set(record.collapsedTypes||[]);if(collapsed.has(kind))collapsed.delete(kind);else collapsed.add(kind);record.collapsedTypes=[...collapsed];queueSequenceWrite(groupRecordKey(groupEditor.id),groupRecordProjection(record));updateGroupRowVisibility();updateClipSelection();
 }
 function decorateGroupTypeRow(unit){
  if(!unit.typeGroup)return;unit.row.classList.add('motion-type-member');unit.row.dataset.typeGroup=unit.typeGroup;unit.row.classList.toggle('motion-type-head',!!unit.groupHead);
  if(!unit.groupHead){unit.row.querySelector('.motion-type-toggle-slot')?.remove();unit.row.querySelector('.motion-type-toggle')?.remove();unit.row.querySelector('.motion-type-count')?.remove();unit.toggle=null;return}
  let button=unit.row.querySelector('.motion-type-toggle');if(!button){button=document.createElement('button');button.type='button';button.className='heading-disclosure-control motion-type-toggle';button.setAttribute('aria-label','同じ種類のオブジェクトを開閉');button.onclick=event=>{event.stopPropagation();toggleGroupType(unit.typeGroup)};const slot=document.createElement('span');slot.className='motion-type-toggle-slot';slot.append(button);unit.row.append(slot)}unit.toggle=button;
  if(!unit.row.querySelector('.motion-type-count')){const count=document.createElement('span');count.className='motion-type-count';count.setAttribute('aria-hidden','true');unit.row.querySelector('.motion-track-label').append(count)}
 }
 function groupLabelTargets(unit,event){
  const slot=event.target.closest('[data-label-slot]')?.dataset.labelSlot;return slot!==undefined&&unit.labelGroups?unit.labelGroups[Number(slot)]:null;
 }
 function bindGroupRow(label,unit){
  const first=unit.refs[0],activeRef=()=>unit.refs.find(ref=>ref.span.id===data.pageSequenceIds[data.page]);label.title=unit.refs.map(ref=>ref.span.name+'：'+(ref.item.label||objectTitle(ref.item))).join('\n');label.querySelector('span:last-child').textContent=unit.compact?objectTitle(first.item):first.item.label||objectTitle(first.item);
  label.onclick=event=>{if(unit.row.classList.contains('motion-type-empty'))return;if(unit.compact){const ids=unit.refs.filter(ref=>ref.span.index===data.page).map(ref=>ref.item.id);if(ids.length)selectObjectRow(ids[0],event,ids);return}const targets=groupLabelTargets(unit,event),ref=targets?targets.find(ref=>ref.span.index===data.page):groupRefAt(unit,event);if(!ref){selectReferenceUnit(targets?{...unit,refs:targets}:unit);return}selectObjectRow(ref.item.id,event)};
  label.ondragover=event=>{if(!event.dataTransfer.types.includes('application/x-bolxiv-group-row')||!canReorderRows())return;event.preventDefault();event.stopPropagation();if(!canDropGroupRows(unit)){clearReorderTarget();event.dataTransfer.dropEffect='none';return}showReorderTarget(label,event.clientY>label.getBoundingClientRect().top+label.offsetHeight/2);event.dataTransfer.dropEffect='move'};
  label.ondragstart=event=>{event.stopPropagation();if(!canReorderRows()){event.preventDefault();return}const targets=groupLabelTargets(unit,event),ref=targets?targets.find(ref=>ref.span.index===data.page):groupRefAt(unit,event),selected=ref&&selectedObjects.has(ref.item.id)?groupContext.units.filter(candidate=>candidate.refs.some(member=>member.span.id===data.pageSequenceIds[data.page]&&selectedObjects.has(member.item.id))):[unit];reorderGroupScope=unit.typeGroup&&!unit.groupHead?unit.typeGroup:null;const keys=new Set(selected.map(candidate=>candidate.key));if(!reorderGroupScope)for(const candidate of selected)if(candidate.typeGroup)for(const sibling of groupContext.typeGroups.get(candidate.typeGroup))keys.add(sibling.key);reorderSources=groupContext.units.filter(candidate=>keys.has(candidate.key)).map(candidate=>candidate.key);event.dataTransfer.setData('application/x-bolxiv-group-row',unit.key);event.dataTransfer.setData(groupRowDragType(unit),'1');if(ref){reorderSource=ref.item.id;rowDragOwner={owner:data,page:current()};event.dataTransfer.setData(reorderType,reorderSource)}event.dataTransfer.effectAllowed='move';beginCanvasRowGhost(event,label,view.preview)};
  label.ondrop=event=>{event.preventDefault();event.stopPropagation();clearReorderTarget();if(!canDropGroupRows(unit))return;groupHistory();const record=groupRecord(),keys=new Set(reorderSources),moving=groupContext.order.filter(key=>keys.has(key)),next=groupContext.order.filter(key=>!keys.has(key)),after=event.clientY>label.getBoundingClientRect().top+label.offsetHeight/2,target=!reorderGroupScope&&unit.typeGroup?groupContext.typeGroups.get(unit.typeGroup)[after?groupContext.typeGroups.get(unit.typeGroup).length-1:0].key:unit.key,at=next.indexOf(target);next.splice(at+(after?1:0),0,...moving);record.orderMode='manual';record.order=next;saveGroupEdit();rebuildGroupView()};
  label.ondragleave=event=>{if(!label.contains(event.relatedTarget)&&reorderTarget===label)clearReorderTarget()};label.ondragend=endRowReorder;
  label.oncontextmenu=event=>{event.preventDefault();event.stopPropagation();openGroupRowMenu(event,unit)};
 }
 function moveGroupRowsLower(unit,lower){
  if(!groupContext||!canReorderRows())return;const phaseId=data.pageSequenceIds[data.page],ref=unit.refs.find(ref=>ref.span.id===phaseId),targets=ref&&selectedObjects.has(ref.item.id)?groupContext.units.filter(candidate=>candidate.refs.some(member=>member.span.id===phaseId&&selectedObjects.has(member.item.id))):[unit];groupHistory();const record=groupRecord();record.typePlacement??={};record.rowPlacement??={};for(const candidate of targets)if(candidate.typeGroup)record.typePlacement[candidate.typeGroup]=lower?'lower':'upper';else{const kind=objectKind(candidate.refs[0].item);if(lower&&record.typePlacement[kind]==='upper'&&canGroupObjectKind(candidate.refs[0].item))record.typePlacement[kind]='lower';else record.rowPlacement[candidate.key]=lower?'lower':'upper'}saveGroupEdit();rebuildGroupView();
 }
 function groupMergeCandidates(unit){
  if(!unit||unit.lower||unit.typeGroup)return [];return groupContext.units.filter(other=>other!==unit&&!other.lower&&!other.typeGroup);
 }
 function mergeGroupRows(unit,other){
  if(!groupMergeCandidates(unit).includes(other))return;groupHistory();const record=groupRecord(),refs=[...new Set([...(unit.manualLink||unit.refs.map(ref=>ref.key)),...(other.manualLink||other.refs.map(ref=>ref.key))])],keys=new Set(refs);
  record.manualLinks=(record.manualLinks||[]).filter(link=>!link.some(key=>keys.has(key)));record.manualLinks.push(refs);saveGroupEdit();rebuildGroupView();
 }
 function separateGroupRow(unit){
  if(!unit.manualLink)return;groupHistory();const record=groupRecord();record.manualLinks=(record.manualLinks||[]).filter(link=>link!==unit.manualLink);saveGroupEdit();rebuildGroupView();
 }
 function showGroupMergeMenu(event,unit){
  sequenceMenu.replaceChildren(createMenuAction({label:'← 戻る',onInvoke:()=>openGroupRowMenu(event,unit)}),createMenuSeparator());
  for(const other of groupMergeCandidates(unit))sequenceMenu.append(createMenuAction({label:other.refs.map(ref=>ref.span.name+'：'+(ref.item.label||objectTitle(ref.item))).join(' ／ '),onInvoke:()=>{closeSequenceMenu();mergeGroupRows(unit,other)}}));
  prepareMenuPresentation(sequenceMenu);sequenceMenu.style.top=Math.max(8,Math.min(event.clientY,innerHeight-sequenceMenu.offsetHeight-8))+'px';
 }
 function openGroupRowMenu(event,unit){
  if(!groupContext||!canReorderRows())return;
  closeSequenceMenu();sequenceMenu.setAttribute('aria-label',unit?'オブジェクト行の操作':'グループタイムラインの操作');sequenceMenu._opener=unit?.row?.querySelector('.motion-track-label')||view.root.querySelector('.motion-timeline-caption');sequenceMenu.replaceChildren();
  if(unit){const memberId=event.target?.closest('[data-member-id]')?.dataset.memberId,ref=unit.refs.find(ref=>ref.span.index===data.page&&ref.item.id===memberId)||unit.refs.find(ref=>ref.span.index===data.page);appendRowPositionActions(ref?.item.id);appendRowOrganizationActions(unit,event)}
  else appendSequenceMenuSection('organize',[sequenceMenuAction('sort-presence','登場フェーズ数で整列',sortGroupRowsByPresence),sequenceMenuAction('sort-kind','種類で整列',sortGroupRows)]);
  prepareMenuPresentation(sequenceMenu);setMenuOpen(sequenceMenu,true);sequenceMenu.style.left=Math.max(8,Math.min(event.clientX,innerWidth-sequenceMenu.offsetWidth-8))+'px';sequenceMenu.style.top=Math.max(8,Math.min(event.clientY,innerHeight-sequenceMenu.offsetHeight-8))+'px';
 }
 function applyGroupRowRatio(){
  const shared=view.rows.querySelector('[data-row-section=shared]'),single=view.rows.querySelector('[data-row-section=single]'),bar=view.rows.querySelector('.motion-row-section-resize');
  if(shared)shared.style.flexGrow=String(groupRowRatio);if(single)single.style.flexGrow=String(1-groupRowRatio);if(bar)bar.setAttribute('aria-valuenow',String(Math.round(groupRowRatio*100)));
 }
 function createGroupRowResize(){
  const bar=document.createElement('div');bar.className='pane-height-resize motion-row-section-resize';bar.tabIndex=0;bar.setAttribute('role','separator');bar.setAttribute('aria-orientation','horizontal');bar.setAttribute('aria-label','上側と下側の行の高さ調整');bar.setAttribute('aria-valuemin','10');bar.setAttribute('aria-valuemax','90');bar.title='ドラッグまたは上下キーで高さ調整';
  bar.onpointerdown=event=>{if(!active||event.button!==0||pointerDrag||timeDrag||timelineResize)return;event.preventDefault();event.stopPropagation();pausePlayback();bar.focus({preventScroll:true});timelineResize={kind:'sections',id:event.pointerId,node:bar,y:event.clientY,ratio:groupRowRatio,height:Math.max(1,view.rows.clientHeight-bar.offsetHeight-8)};bar.setPointerCapture(event.pointerId);bar.classList.add('resizing')};
  bar.onpointermove=event=>{const gesture=timelineResize;if(gesture?.kind!=='sections'||gesture.id!==event.pointerId)return;event.preventDefault();groupRowRatio=Math.max(.1,Math.min(.9,gesture.ratio+(event.clientY-gesture.y)/gesture.height));applyGroupRowRatio()};
  bar.onpointerup=event=>{if(timelineResize?.kind==='sections'&&timelineResize.id===event.pointerId)finishTimelineResize()};
  for(const type of ['pointercancel','lostpointercapture'])bar.addEventListener(type,event=>{if(timelineResize?.kind==='sections'&&timelineResize.id===event.pointerId)finishTimelineResize(true)});
  bar.onkeydown=event=>{if(event.key==='Escape'&&timelineResize?.kind==='sections'){event.preventDefault();event.stopPropagation();finishTimelineResize(true);return}if(!active||timelineResize||pointerDrag||timeDrag||!['ArrowUp','ArrowDown','Home','End'].includes(event.key))return;event.preventDefault();event.stopPropagation();pausePlayback();groupRowRatio=event.key==='Home'?.1:event.key==='End'?.9:Math.max(.1,Math.min(.9,groupRowRatio+(event.key==='ArrowDown'?1:-1)*(event.shiftKey?.1:.05)));applyGroupRowRatio();rememberViewSetting('motionGroupRowRatio',groupRowRatio)};
  return bar;
 }
 function renderGroupRows(){
  if(!desktop.matches)return;
  view.groupForeignCache?.clear();view.buildingTracks=true;appendTimelineRow(castRowId,'キャストバー');
  for(const kind of ['shared','single']){if(kind==='single')view.rows.append(createGroupRowResize());const section=document.createElement('div');section.className='motion-row-section';section.dataset.rowSection=kind;section.setAttribute('role','region');section.setAttribute('aria-label',kind==='shared'?'上側のオブジェクト':'下側のオブジェクト');view.rows.append(section)}
  for(const unit of groupContext.units){const kind=groupRowBucket(unit)===0?'shared':'single';const ref=unit.refs.find(ref=>ref.span.id===data.pageSequenceIds[data.page]),id=ref?.item.id||'@group-row:'+unit.key,first=unit.refs[0];appendTimelineRow(id,first.item.label||objectTitle(first.item),first.item);const row=rows.get(id);unit.track=row.track;unit.row=row.track.closest('.motion-track-row');unit.row.classList.toggle('motion-compact-type',!!unit.compact);if(unit.labelGroups?.length>2){unit.row.classList.add('motion-manual-stacked');unit.row.style.height=unit.labelGroups.length*15+'px'}view.rows.querySelector('[data-row-section='+kind+']').append(unit.row);unit.row.dataset.groupMembers=JSON.stringify(unit.refs.map(ref=>[ref.span.id,ref.item.id]));bindGroupRow(unit.row.querySelector('.motion-track-label'),unit);decorateGroupTypeRow(unit);
   row.track.onpointerdown=event=>{if(event.target.closest('button'))return;if(unit.row.classList.contains('motion-type-empty')){chooseTime(event,view.scale);return}const time=Math.max(0,Math.min(groupContext.total,(event.clientX-row.track.getBoundingClientRect().left)/pixelsPerSecond*1000)),span=groupContext.spans.find(span=>time>=span.offset&&time<span.offset+span.length)||groupContext.spans.at(-1);if(!span)return;const member=groupRefAt(unit,event,span.id);activateGroupPhase(span.id,time-span.offset);if(member)selectObject(member.item.id);chooseTime(event,view.scale)};
   registerGroupRow(unit,data.pageSequenceIds[data.page]);
  }
  view.buildingTracks=false;applyGroupRowRatio();updateGroupRowVisibility();updateGroupRowPresence();
 }
 function foreignGroupAction(event,ref,clip,frame,context=false){
  if(playback||timeDrag||pointerDrag||!context&&event.button!==0)return;event.preventDefault();event.stopImmediatePropagation();activateGroupPhase(ref.span.id,frame?.time??clip.time);const row=rows.get(ref.item?.id||castRowId),node=frame?row?.markers.get(frame.time):view.startButtons.get(clip.id);if(!node)return;if(context)openSequenceMenu(event,node,frame?'key':'clip');else node.onpointerdown(event);
 }
 function renderGroupForeign(){
  const cache=view.groupForeignCache||(view.groupForeignCache=new Map()),activeId=data.pageSequenceIds[data.page];
  for(const [id,entry]of cache){if(!groupContext||!groupContext.spans.some(span=>span.id===id)){for(const node of entry.nodes)node.remove();cache.delete(id)}else if(id===activeId)for(const node of entry.nodes)node.remove()}
  if(!groupContext||unsupported||!rows.size)return;const castTrack=rows.get(castRowId)?.track;let created=[];
  function append(ref,clip,frame,track){const node=document.createElement('button');node.type='button';node.className=(frame?'motion-keyframe':'motion-row-clip')+' motion-group-foreign';node.dataset.groupPhase=ref.span.id;node.dataset.groupObject=ref.item?.id||castRowId;node.dataset.groupClip=clip.id;if(frame){node.dataset.groupTime=String(frame.time);node.innerHTML='<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1 15 8 8 15 1 8Z"/></svg>'}else{node.innerHTML='<span class="motion-clip-name"></span>';node.firstChild.textContent=clip.name;node.style.width='calc(var(--motion-second-width) * '+(clip.end-clip.time)/1000+')';node.style.top='calc(50% - 12px)';paintClipGroupColor(node,clip)}node.style.left='calc(var(--motion-second-width) * '+(ref.span.offset+(frame?.time??clip.time))/1000+')';node.title=(frame?keyRecordedContent(frame)+'\n':'')+ref.span.name+'／'+(ref.item?.label|| (ref.item?objectTitle(ref.item):'キャストバー'))+'／'+clip.name+'：'+seconds(frame?.time??clip.time)+'秒';paintGroupLane(node,ref,!!frame);node.onpointerdown=event=>foreignGroupAction(event,ref,clip,frame);node._motionForeignTrack=track;track.append(node);created.push(node)}
  for(const span of groupContext.spans){if(span.id===activeId)continue;const saved=cache.get(span.id);if(saved?.value===span.value&&saved.nodes.every(node=>node._motionForeignTrack?.isConnected)){for(const node of saved.nodes)if(!node.isConnected)node._motionForeignTrack.append(node);continue;}for(const node of saved?.nodes||[])node.remove();created=[];
   for(const clip of span.value.starts.filter(castClip))append({span},clip,null,castTrack);
   for(const unit of groupContext.units)for(const ref of unit.refs){if(ref.span.id!==span.id)continue;for(const clip of span.value.starts.filter(clip=>clip.objectId===ref.item.id))append(ref,clip,null,unit.track);for(const frame of span.value.tracks.get(ref.item.id)||[]){const motion=span.value.motions.get(ref.item.id)?.find(motion=>motion.id===frame.motionId),clip=span.value.starts.find(clip=>clip.id===motion?.startId);if(clip)append(ref,clip,frame,unit.track)}}cache.set(span.id,{value:span.value,nodes:created});
  }
 }
 function closePhaseJump(){if(view?.phaseJumpMenu)setMenuOpen(view.phaseJumpMenu,false,{trigger:view.phaseJump})}
 function installGroupPhaseJump(){
  const button=view.groupPhaseHeader.querySelector('.motion-phase-jump'),menu=document.createElement('div');menu.id='motionPhaseJumpMenu';menu.className='object-context-menu sequence-playlist-add-menu';menu.setAttribute('role','menu');menu.hidden=true;document.body.append(menu);view.phaseJump=button;view.phaseJumpMenu=menu;
  button.onclick=()=>{
   if(!menu.hidden){closePhaseJump();return}if(!active||!groupContext||pointerDrag||timeDrag||timelineResize)return;
   closeSequenceMenu();closeSpeedMenu();closePlaylistMenu();document.dispatchEvent(new CustomEvent('menu-context-changing',{detail:{source:'sequence'}}));const editor=groupEditor,board=data;menu.replaceChildren();
   groupContext.spans.forEach((span,index)=>{const item=createMenuAction({label:String(index+1).padStart(2,'0')+' '+span.name+(span.end?'':'（空・編集用1秒）'),onInvoke:()=>{closePhaseJump();if(!active||data!==board||groupEditor!==editor||pointerDrag||timeDrag)return;const next=groupContext?.spans.find(next=>next.id===span.id);if(!next)return;clearKeysForTime();activateGroupPhase(next.id,0);syncTimelineScroll(next.offset/1000*pixelsPerSecond)}});item.dataset.phaseId=span.id;item.setAttribute('role','menuitemradio');setMenuChecked(item,span.id===data.pageSequenceIds[data.page]);menu.append(item)});
   addPhoneMenuClose(menu,closePhaseJump);setMenuOpen(menu,true,{trigger:button});const bounds=button.getBoundingClientRect();menu.style.left=Math.max(8,Math.min(bounds.left,innerWidth-menu.offsetWidth-8))+'px';menu.style.top=Math.max(8,Math.min(bounds.bottom+menu.offsetHeight<=innerHeight-8?bounds.bottom:bounds.top-menu.offsetHeight,innerHeight-menu.offsetHeight-8))+'px';
  };
  button.onkeydown=event=>{if(event.key==='ArrowDown'){event.preventDefault();if(menu.hidden)button.click();menu.querySelector('[aria-checked=true]')?.focus({preventScroll:true})}};
  bindMenuOutsideDismiss({menu,inside:[button],closeOnScroll:'user',onDismiss:closePhaseJump});
 }
 function paintPhaseNames(left=view.timelineScrollX||0){
  if(!groupContext||!view.phaseLabelViewportWidth)return;const right=left+view.phaseLabelViewportWidth;
  for(const mark of view.groupBoundaries.children){const span=mark._phaseSpan,label=mark.firstElementChild;if(!span||!label)continue;const start=span.offset/1000*pixelsPerSecond,end=(span.offset+span.length)/1000*pixelsPerSecond,visibleStart=Math.max(start,left),visibleEnd=Math.min(end,right),width=Math.max(0,visibleEnd-visibleStart),blend=128,anchor=.5+.5*Math.min(1,Math.max(0,left-start)/blend)-.5*Math.min(1,Math.max(0,end-right)/blend),x=Math.max(0,visibleStart-start)+'px',size=width+'px',position='calc('+anchor*100+'% + '+(5-10*anchor)+'px)',shift='translate('+(-anchor*100)+'%,-50%)';
   if(label.style.left!==x)label.style.left=x;if(label.style.width!==size)label.style.width=size;const text=label.firstElementChild;if(text.style.left!==position)text.style.left=position;if(text.style.transform!==shift)text.style.transform=shift;
  }
 }
 function renderGroupBoundaries(){
  if(!desktop.matches)return;
  closePhaseJump();view.groupBoundaries.replaceChildren();view.groupLines.replaceChildren();view.groupPhaseHeader.hidden=!groupContext;view.root.classList.toggle('motion-group-editing',!!groupContext);if(!groupContext)return;
  for(const span of groupContext.spans){const mark=document.createElement('button');mark.type='button';mark.dataset.phaseId=span.id;mark.className='motion-phase-span'+(span.id===data.pageSequenceIds[data.page]?' active':'');mark.style.left='calc(var(--motion-second-width) * '+span.offset/1000+')';mark.style.width='calc(var(--motion-second-width) * '+span.length/1000+')';mark._phaseSpan=span;const label=document.createElement('span');label.className='motion-phase-name-window';const text=document.createElement('span');text.className='motion-phase-name';text.textContent=span.name+(span.end?'':'（空・編集用1秒）');label.append(text);mark.append(label);mark.title=span.name+'／'+seconds(span.offset)+'〜'+seconds(span.offset+span.length)+'秒';mark.onclick=()=>activateGroupPhase(span.id,0);view.groupBoundaries.append(mark);if(span.offset){const line=document.createElement('span');line.style.left='calc(var(--motion-second-width) * '+span.offset/1000+')';view.groupLines.append(line)}}
  paintPhaseNames();
 }
 let layoutSwapStates=new WeakMap();
 function layoutHistoryState(board){return layoutSwapStates.get(board)||null}
 function editableSequence(id){
  let value=drafts.get(id);if(!value){const saved=pendingSequenceRecord(id);if(!saved)return null;value=decodeDraft(saved);drafts.set(id,value)}return value;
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
  groupHistories.clear();sequenceHistories.delete(value);queueSequenceWrite(sequenceId,encodeDraft(value));
 }
 function applyObjectPositionSwap(prepared){
  if(!prepared||prepared.error||prepared.board!==data)return;
  swapSequenceObjects(prepared.sequenceId,prepared.ids,prepared.value);
  const next={previous:layoutHistoryState(data),operation:{sequenceId:prepared.sequenceId,ids:prepared.ids.slice()}};layoutSwapStates.set(data,next);
  // The layout stack holds at most 100 operations. Older transpositions are not needed.
  let oldest=next;for(let i=0;i<100&&oldest.previous;i++)oldest=oldest.previous;oldest.previous=null;
 }
 function applyLayoutSequenceOperation(operation,forward){
  if(operation.kind!=='group-mode'){swapSequenceObjects(operation.sequenceId,operation.ids);return}
  const value=editableSequence(operation.sequenceId)||decodeDraft(operation.before),ids=new Set(operation.ids),source=forward?null:decodeDraft(operation.before);
  value.starts=value.starts.filter(clip=>!ids.has(clip.objectId));if(source)value.starts.push(...source.starts.filter(clip=>ids.has(clip.objectId)));
  if(source){const groups=new Set(source.starts.filter(c=>ids.has(c.objectId)).map(c=>c.clipGroupId).filter(Boolean)),originals=new Map(source.starts.map(c=>[c.id,c]));for(const clip of value.starts){const old=originals.get(clip.id);if(!clip.clipGroupId&&old&&groups.has(old.clipGroupId)){clip.clipGroupId=old.clipGroupId;if(old.clipGroupColor)clip.clipGroupColor=old.clipGroupColor}}}
  for(const key of ['bases','tracks','motions','activeMotions'])for(const id of ids){value[key].delete(id);if(source?.[key].has(id))value[key].set(id,source[key].get(id))}
  if(value.order)value.order=value.order.filter(id=>!ids.has(id));if(source?.order){value.order=value.order||[];for(const [i,id]of source.order.entries())if(ids.has(id)){const next=source.order.slice(i+1).find(id=>value.order.includes(id)),at=next?value.order.indexOf(next):value.order.length;value.order.splice(at,0,id)}}
  drafts.set(operation.sequenceId,value);sequenceHistories.delete(value);groupHistories.clear();groupPreviewCache.clear();phaseViewStates.delete(operation.sequenceId);invalidatePlaybackRange();queueSequenceWrite(operation.sequenceId,encodeDraft(value));
 }
 function prepareGroupMode(members,next){
  assertSequenceReady();const changing=members.some(o=>o.sequenceUnified) !== next,id=data.pageSequenceIds[data.page],value=editableSequence(id),ids=[...members.map(o=>o.id),...members.map(o=>o.sequenceGroupId).filter(Boolean)],set=new Set(ids),hasData=!!(changing&&value&&(value.starts.some(c=>set.has(c.objectId))||ids.some(id=>value.bases.has(id)||(value.tracks.get(id)||[]).length)));
  const operation=changing&&value?{kind:'group-mode',sequenceId:id,ids,before:structuredClone(encodeDraft(value))}:null;
  return {hasData,apply(){if(!operation)return;applyLayoutSequenceOperation(operation,true);layoutSwapStates.set(data,{previous:layoutHistoryState(data),operation});let oldest=layoutHistoryState(data);for(let i=0;i<100&&oldest.previous;i++)oldest=oldest.previous;oldest.previous=null}};
 }
 function restoreLayoutHistory(previous,next,target){
  const source=layoutHistoryState(previous);if(source!==target){const ancestors=new Set([null]);for(let at=source;at;at=at.previous)ancestors.add(at);const forward=[];let common=target;while(!ancestors.has(common)){forward.push(common);common=common.previous}for(let at=source;at!==common;at=at.previous)applyLayoutSequenceOperation(at.operation,false);for(const at of forward.reverse())applyLayoutSequenceOperation(at.operation,true)}
  if(target)layoutSwapStates.set(next,target);else layoutSwapStates.delete(next);
 }
 function sequenceHistory(){if(groupContext)return groupHistory();let state=sequenceHistories.get(draft);if(!state){state={current:JSON.stringify(encodeDraft(draft))};sequenceHistories.set(draft,state)}return state}
 let crossPhaseHistories=new WeakMap();
 function crossPhaseHistory(){let state=crossPhaseHistories.get(data);if(!state){state={undo:[],redo:[]};crossPhaseHistories.set(data,state)}return state}
 function sequenceHistoryLabel(forward){
  if(historyTarget==='playlist')return 'プレイリスト';
  const entry=(forward?crossPhaseHistory().redo:crossPhaseHistory().undo).at(-1);if(!entry)return 'シーケンス';
  const index=data.pageSequenceIds.indexOf(entry.phaseId),phase=data.pageNames[index]||'フェーズ',group=data.phaseGroups.find(group=>group.id===entry.groupId);
  return group?group.name+' ／ '+phase:phase;
 }
 function rememberCrossPhaseEdit(before,after){
  const phaseId=data.pageSequenceIds[data.page],groupId=groupEditor?.id||null;
  const old=groupId?new Map(before.phases):new Map([[phaseId,before]]),next=groupId?new Map(after.phases):new Map([[phaseId,after]]);
  const phases=[...next].filter(([id,value])=>JSON.stringify(old.get(id))!==JSON.stringify(value)).map(([id,value])=>({id,before:old.get(id),after:value}));
  const state=crossPhaseHistory();state.undo.push({phaseId,groupId,phases,beforeGroup:groupId?before.record:null,afterGroup:groupId?after.record:null});if(state.undo.length>100)state.undo.shift();state.redo=[];
 }
 function rememberSequenceEdit(value){if(groupContext)return performGroupEditCommit();groupHistories.clear();const state=sequenceHistory(),next=JSON.stringify(value);if(next!==state.current){rememberCrossPhaseEdit(JSON.parse(state.current),value);state.current=next}}
 function sequenceCanHistory(forward){return desktop.matches&&active&&!pointerDrag&&!timeDrag&&!reorderSource&&!playback&&(forward?crossPhaseHistory().redo:crossPhaseHistory().undo).length>0}
 function sequenceHistoryAction(forward){
  if(!sequenceCanHistory(forward))return;
  const journal=crossPhaseHistory(),from=forward?journal.redo:journal.undo,to=forward?journal.undo:journal.redo,entry=from.at(-1);
  const index=data.pageSequenceIds.indexOf(entry.phaseId);if(index<0){from.pop();updateHistoryButtons();notify('対象フェーズが削除されているため履歴を適用できません。');return}
  closeSequenceMenu();pausePlayback();rememberEditorView();rememberGroupView();const saved=mountedPhaseId===entry.phaseId&&groupEditor?.id===(entry.groupId||undefined)?captureEditorView():null;
  for(const phase of entry.phases){if(!data.pageSequenceIds.includes(phase.id))continue;const record=forward?phase.after:phase.before;if(!record)continue;const value=decodeDraft(record);drafts.set(phase.id,value);queueSequenceWrite(phase.id,record)}
  if(entry.groupId){const key=groupRecordKey(entry.groupId),record=structuredClone(forward?entry.afterGroup:entry.beforeGroup);record.collapsedTypes=(groupRecords.get(key)?.collapsedTypes||[]).slice();groupRecords.set(key,record);queueSequenceWrite(key,record)}
  from.pop();to.push(entry);groupHistories.clear();groupPreviewCache.clear();invalidatePlaybackRange();groupEditor=entry.groupId&&data.phaseGroups.some(group=>group.id===entry.groupId)?{id:entry.groupId,board:data,editPhaseId:entry.phaseId}:null;
  data.page=index;data.activePhaseGroup=null;selected=null;selectedIds=[];individualGroupSelection=null;prepareLayoutCurrentPage(data);pickedItem=null;owner=page=null;refresh();if(saved)restoreEditorView(saved);updateHistoryButtons();scheduleBoardSave(true);notify((data.pageNames[index]||'フェーズ')+'の変更を'+(forward?'やり直しました':'元に戻しました'));return;
 }
 const sequenceObject=item=>!!item;
 const sequenceTarget=item=>sequenceObject(item)&&item.sequenceExcluded!==true;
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
 const appearanceEffectDuration=frame=>appearanceAction(frame.appearance?.type)?.duration?frame.appearance.duration:0;
 const transformActions=Object.freeze({scale:Object.freeze({label:'拡大・縮小',parameter:'サイズ',unit:'％',min:0,max:400,step:1,initial:100,minimumDuration:0}),rotate:Object.freeze({label:'回転',parameter:'回転量',unit:'°',min:-720,max:720,step:1,initial:0,minimumDuration:0})});
 const transformSupported=item=>!!item&&!(item.type==='segment'&&(item.lineConnections?.start||item.lineConnections?.end));
 const effectDuration=frame=>Math.max(appearanceEffectDuration(frame),...(frame.effects||[]).map(effect=>effect.duration));
 function transformAt(item,time=draft?.time||0,value=draft){
  const state={scale:1,rotation:0};if(item.locked||item.sequenceExcluded===true||!transformSupported(item))return state;
  let scale=null,rotation=null;const sample=(channel,at)=>channel.duration===0?channel.to:channel.from+(channel.to-channel.from)*Math.max(0,Math.min(1,(at-channel.time)/channel.duration));
  for(const frame of value?.tracks.get(item.id)||[]){if(frame.time>time)break;for(const effect of frame.effects||[]){const previous=effect.type==='scale'?scale:rotation,from=effect.from??(previous?sample(previous,frame.time):effect.type==='scale'?1:0),to=effect.type==='scale'?effect.value/100:from+effect.value,channel={from,to,time:frame.time,duration:effect.duration};if(effect.type==='scale')scale=channel;else rotation=channel}}
  if(scale)state.scale=Math.round(sample(scale,time)*10000)/10000;if(rotation)state.rotation=Math.round(sample(rotation,time)*10000)/10000;return state;
 }
 function validateTransformEffects(frame,end){
  if(frame.moveMethod!==undefined&&!['linear','in','out','in-out'].includes(frame.moveMethod))throw Error('移動方法が不正です');
  if(frame.effects===undefined)return;
  if(!Array.isArray(frame.effects)||frame.effects.length>1||new Set(frame.effects.map(effect=>effect?.type)).size!==frame.effects.length)throw Error('エフェクトの種類が重複または不正です');
  for(const effect of frame.effects){const action=transformActions[effect?.type];if(!action||!Number.isFinite(effect.value)||effect.value<action.min||effect.value>action.max||!Number.isInteger(effect.duration)||effect.duration<action.minimumDuration||effect.duration>60000||frame.time+effect.duration>end||effect.from!==undefined&&(effect.type!=='scale'||!Number.isFinite(effect.from)||effect.from<0||effect.from>4))throw Error('エフェクトの設定値または所要時間が不正です')}
 }

 function readAppearanceDuration(input){return Math.round(Number(input.value)*1000/appearanceDurationParameter.step)*appearanceDurationParameter.step}
 function validAppearanceDuration(action,duration,time,end){return !!action?.duration&&Number.isInteger(duration)&&duration>=action.duration.min&&duration<=action.duration.max&&time+duration<=end}
 function appearanceOptionsMarkup(){return '<option value="mixed" disabled hidden>混在</option>'+Object.entries(appearanceActions).filter(([type])=>type!=='grow').map(([type,action])=>'<option value="'+type+'">'+action.label+'</option>').join('')}
 function updateAppearanceOptions(items,multiple=false){for(const option of view.visible.options){const action=appearanceAction(option.value),available=action&&items.every(item=>action.supports(item));setControlFlag(option,'hidden',option.value==='mixed'?!multiple:!available);setControlFlag(option,'disabled',!available)}}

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
  for(const [sequenceId,archive]of removedSequenceObjects){if(!archive.records.size)continue;const page=newPages.get(sequenceId);if(!page)continue;const present=new Set(sequenceObjects(page).map(item=>item.id)),before=new Set(sequenceObjects(oldPages.get(sequenceId)||[]).map(item=>item.id)),restored=[...archive.records].filter(([id])=>present.has(id)&&!before.has(id));if(!restored.length)continue;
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
   normalizeClipGroups(value);groupHistories.clear();sequenceHistories.delete(value);queueSequenceWrite(sequenceId,encodeDraft(value));if(!archive.records.size&&!archive.repairs.size)removedSequenceObjects.delete(sequenceId);
  }
 }
 function encodeDraft(value){return JSON.parse(JSON.stringify({schema:3,starts:value.starts,bases:[...value.bases],tracks:[...value.tracks],motions:[...value.motions],order:value.order??null}))}
 function migrateSequence(value){
  const copy=JSON.parse(JSON.stringify(value));if(copy.schema!==1)return copy;
  const old=new Map(copy.starts.map(group=>[group.id,group]));let index=1;
  copy.starts=[];
  for(const [objectId,motions]of copy.motions)for(const motion of motions){const source=old.get(motion.startId);if(!source)throw Error('変換元の区間が見つかりません');const group={...source,id:'start-'+index++,objectId,name:source.name==='基準'?motion.name:source.name};copy.starts.push(group);motion.startId=group.id}
  copy.schema=2;return copy;
 }
 function decodeDraft(value){
  if(![1,2,3].includes(value?.schema)||!Array.isArray(value.starts)||(value.schema===1&&!value.starts.length))throw Error('シーケンス保存データの形式が不正です');
  const copy=migrateSequence(value);let migratedGrow=false;for(const [,frames]of copy.tracks||[])for(const frame of frames)if(frame.appearance?.type==='grow'){frame.effects=[...(frame.effects||[]).filter(effect=>effect.type!=='scale'),{type:'scale',value:100,from:0,duration:frame.appearance.duration}];delete frame.appearance;frame.visible=true;migratedGrow=true}const beforeCount=copy.starts.length,usedStarts=new Set((copy.motions||[]).flatMap(([,items])=>items.map(item=>item.startId)));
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
  for(const [id,frames]of tracks)for(const frame of frames){const group=groups.get(motions.get(id).find(motion=>motion.id===frame.motionId).startId);validateTransformEffects(frame,group.end)}
  let releasedBase=false;for(const id of [...bases.keys()])if(releaseUnusedBase({bases,tracks},id))releasedBase=true;
  return {time:0,starts:copy.starts,bases,tracks,motions,activeMotions:new Map(),order:copy.order??null,migrated:releasedBase||value.schema!==3||migratedGrow||copy.starts.length!==beforeCount};
 }
 // JSON is a content snapshot; local records and Drive remain independent.
 let sequenceReady;
 function assertSequenceReady(){if(!storageReady||storageFailure||storageClearing)throw Error('シーケンスの保存データを読み込めません。再読み込みしてからJSON操作をやり直してください。')}
 function jsonSequenceRecord(record,items){
  for(const field of ['bases','tracks','motions']){const entries=record?.[field];if(!Array.isArray(entries)||entries.some(pair=>!Array.isArray(pair)||pair.length!==2||typeof pair[0]!=='string')||new Set(entries.map(pair=>pair[0])).size!==entries.length)throw Error('シーケンスの'+field+'の識別情報が不正です')}
  validateSequenceGroups(items);items=sequenceObjects(items);const ids=new Set(items.map(item=>item.id));if(ids.size!==items.length||items.some(item=>typeof item.id!=='string'))throw Error('オブジェクトの識別情報が重複または不正です');
  const value=decodeDraft(record),valid=id=>ids.has(id);
  if(value.starts.some(clip=>!castClip(clip)&&(!valid(clip.objectId)||typeof clip.name!=='string'))||[...value.bases.keys(),...value.tracks.keys(),...value.motions.keys(),...(value.order||[])].some(id=>!valid(id)))throw Error('シーケンスが参照するオブジェクトがありません');
  for(const [id,base]of value.bases)if(!base||!Number.isFinite(base.x)||!Number.isFinite(base.y))throw Error('シーケンスの基準位置が不正です');
  const ends=new Map();for(const clip of value.starts.slice().sort((a,b)=>a.time-b.time)){if((ends.get(clip.objectId)??-1)>clip.time)throw Error('同じオブジェクトのクリップが重複しています');ends.set(clip.objectId,clip.end)}
  for(const [id,frames]of value.tracks)for(const frame of frames){if(frame.effects?.length&&!transformSupported(items.find(item=>item.id===id)))throw Error('接続中の線には拡縮・回転を設定できません');if(('y'in frame)&&!('x'in frame))throw Error('シーケンスの座標が不正です');if(frame.appearance&&!appearanceAction(frame.appearance.type)?.supports(items.find(item=>item.id===id)))throw Error('このオブジェクトでは使えない表示エフェクトがあります')}
  return encodeDraft(value);
 }
 function jsonGroupRecord(record,board,phaseMap=null){
  if(record?.schema!=='group1'||!Array.isArray(record.links)||!Array.isArray(record.order))throw Error('グループタイムラインの保存形式が不正です');
  const available=new Map(board.pageSequenceIds.map((id,i)=>[id,new Set(sequenceObjects(board.pages[i]).map(item=>item.id))]));
  const remap=key=>{let pair;try{pair=JSON.parse(key)}catch{throw Error('グループ行の参照が不正です')}if(!Array.isArray(pair)||pair.length!==2||!available.get(pair[0])?.has(pair[1]))throw Error('グループ行が参照するフェーズまたはオブジェクトがありません');return memberKey(phaseMap?.get(pair[0])||pair[0],pair[1])};
  const list=value=>{if(!Array.isArray(value)||value.some(key=>typeof key!=='string')||new Set(value).size!==value.length)throw Error('グループ行の一覧が不正です');return value.map(remap)};
  const result={schema:'group1',links:record.links.map(list),order:list(record.order)};
  if(record.manualLinks!==undefined){if(!Array.isArray(record.manualLinks))throw Error('行のまとめ設定が不正です');result.manualLinks=record.manualLinks.map(list)}
  if(record.lowerRows!==undefined)result.lowerRows=list(record.lowerRows);
  if(record.orderMode!==undefined){if(!['auto','manual'].includes(record.orderMode))throw Error('グループの行順が不正です');result.orderMode=record.orderMode}
  if(record.collapsedTypes!==undefined){if(!Array.isArray(record.collapsedTypes)||record.collapsedTypes.some(kind=>typeof kind!=='string'))throw Error('種類グループの開閉設定が不正です');result.collapsedTypes=record.collapsedTypes.slice()}
  for(const field of ['typePlacement','rowPlacement'])if(record[field]!==undefined){if(!record[field]||typeof record[field]!=='object'||Array.isArray(record[field])||Object.values(record[field]).some(value=>!['upper','lower'].includes(value)))throw Error('行の配置設定が不正です');result[field]=Object.fromEntries(Object.entries(record[field]).map(([key,value])=>[field==='rowPlacement'?remap(key):key,value]))}
  return result;
 }
 function phaseSequenceRecord(board,index){
  const id=board.pageSequenceIds?.[index],value=drafts.has(id)?encodeDraft(drafts.get(id)):pendingSequenceRecord(id);if(!value)return null;
  const copy=structuredClone(value),ids=new Set(sequenceObjects(board.pages[index]).map(item=>item.id));copy.starts=copy.starts.filter(clip=>castClip(clip)||ids.has(clip.objectId));for(const key of ['bases','tracks','motions'])copy[key]=(copy[key]||[]).filter(([id])=>ids.has(id));if(copy.order)copy.order=copy.order.filter(id=>ids.has(id));
  return jsonSequenceRecord(copy,board.pages[index]);
 }
 // Prepare all records before touching layout data; apply only after destination IDs exist.
 function preparePhaseCopy(source,entries,sourceGroup=null,targetGroup=null){
  if(!storageReady||storageFailure||storageClearing)throw Error('シーケンスの保存データを読み込めません。再読み込みしてからフェーズをコピーしてください。');
  const records=[],members=new Map();
  for(const entry of entries){const originals=source.pages[entry.index],ids=new Map(originals.map((item,i)=>[item.id,entry.items[i].id]));for(let i=0;i<originals.length;i++)if(originals[i].sequenceGroupId)ids.set(originals[i].sequenceGroupId,entry.items[i].sequenceGroupId);for(const [id,next]of ids)members.set(memberKey(source.pageSequenceIds[entry.index],id),memberKey(entry.id,next));
   const record=phaseSequenceRecord(source,entry.index);if(!record)continue;
   for(const clip of record.starts)if(!castClip(clip))clip.objectId=ids.get(clip.objectId);
   for(const key of ['bases','tracks','motions'])record[key]=record[key].map(([id,value])=>[ids.get(id),value]);if(record.order)record.order=record.order.map(id=>ids.get(id));
   records.push([entry.id,jsonSequenceRecord(record,entry.items)]);
  }
  let group=null;
  if(sourceGroup&&targetGroup){const key=groupRecordKey(sourceGroup),value=groupRecords.get(key)||pendingSequenceRecord(key);if(value){group=structuredClone(value);const remap=list=>(list||[]).map(key=>members.get(key)).filter(Boolean);for(const key of ['links','manualLinks'])if(group[key])group[key]=group[key].map(remap).filter(list=>list.length>1);for(const key of ['order','lowerRows'])if(group[key])group[key]=remap(group[key]);if(group.rowPlacement)group.rowPlacement=Object.fromEntries(Object.entries(group.rowPlacement).filter(([key])=>members.has(key)).map(([key,value])=>[members.get(key),value]));}}
  return ()=>{for(const [id,record]of records){drafts.set(id,decodeDraft(record));queueSequenceWrite(id,record)}if(group){const key=groupRecordKey(targetGroup);groupRecords.set(key,group);queueSequenceWrite(key,group)}};
 }
 function exportJsonContent(board){
  assertSequenceReady();if(!Array.isArray(board.pageSequenceIds)||board.pageSequenceIds.length!==board.pages.length){const {pageSequenceIds,sequencePlaylist,...layout}=board;return layout}const phases=[],groups=[];
  for(const [i,id]of board.pageSequenceIds.entries()){const record=phaseSequenceRecord(board,i);if(record)phases.push([id,record])}
  const groupIds=new Set((board.phaseGroups||[]).map(group=>group.id));
  for(const id of groupIds){const key=groupRecordKey(id),value=readGroupRecord(key,board);if(!value)continue;
   const copy=structuredClone(value),allowed=new Set((board.pageSequenceIds||[]).flatMap((phase,i)=>board.pageGroupIds?.[i]===id?sequenceObjects(board.pages[i]).map(item=>memberKey(phase,item.id)):[])),filter=list=>(list||[]).filter(key=>allowed.has(key));copy.links=(copy.links||[]).map(filter).filter(list=>list.length>1);copy.order=filter(copy.order);if(copy.manualLinks)copy.manualLinks=copy.manualLinks.map(filter).filter(list=>list.length>1);if(copy.lowerRows)copy.lowerRows=filter(copy.lowerRows);if(copy.rowPlacement)copy.rowPlacement=Object.fromEntries(Object.entries(copy.rowPlacement).filter(([key])=>allowed.has(key)));
   groups.push([id,jsonGroupRecord(copy,board)]);
  }
  return {...board,sequenceData:{schema:1,phases,groups}};
 }
 function prepareJsonImport(boards,sources,{preserveIds=false}={}){
  const records=[],phaseIds=new Set(),groupIds=new Set();
  boards.forEach((board,index)=>{
   const source=sources[index],bundle=source.sequenceData,phaseMap=new Map(),groupMap=new Map();for(const items of board.pages)validateSequenceGroups(items);
   if(bundle!==undefined&&(bundle?.schema!==1||!Array.isArray(bundle.phases)||!Array.isArray(bundle.groups)))throw Error('このシーケンスJSONの保存形式には対応していません');
   if((bundle||preserveIds&&source.pageSequenceIds!==undefined)&&(!Array.isArray(source.pageSequenceIds)||source.pageSequenceIds.length!==board.pages.length||source.pageSequenceIds.some(id=>typeof id!=='string'||!id.startsWith('seq-'))||new Set(source.pageSequenceIds).size!==source.pageSequenceIds.length))throw Error('シーケンスのフェーズ識別情報が不正です');
   board.pageSequenceIds=board.pages.map((_,i)=>{const id=preserveIds&&source.pageSequenceIds?.[i]||'seq-'+createObjectId();if(preserveIds&&(typeof id!=='string'||!id.startsWith('seq-')||phaseIds.has(id)))throw Error('同期するフェーズIDが不正または重複しています');phaseIds.add(id);if(bundle)phaseMap.set(source.pageSequenceIds[i],id);return id});
   board.phaseGroups=(board.phaseGroups||[]).map(group=>{if(typeof group?.id!=='string'||!group.id||groupMap.has(group.id))throw Error('フェーズグループの識別情報が不正です');const id=preserveIds?group.id:createObjectId();if(preserveIds&&groupIds.has(id))throw Error('同期するグループIDが重複しています');groupIds.add(id);groupMap.set(group.id,id);return {...group,id}});
   board.pageGroupIds=board.pages.map((_,i)=>groupMap.get(source.pageGroupIds?.[i])||null);board.activePhaseGroup=null;board.sequencePlaylist=[];
   if(!bundle)return;
   const oldBoard={...board,pageSequenceIds:source.pageSequenceIds};
   const seen=new Set();for(const pair of bundle.phases){if(!Array.isArray(pair)||pair.length!==2||!phaseMap.has(pair[0])||seen.has(pair[0]))throw Error('シーケンスの参照フェーズが不正です');seen.add(pair[0]);const i=source.pageSequenceIds.indexOf(pair[0]);records.push([phaseMap.get(pair[0]),jsonSequenceRecord(pair[1],board.pages[i])])}
   const seenGroups=new Set();for(const pair of bundle.groups){if(!Array.isArray(pair)||pair.length!==2||!groupMap.has(pair[0])||seenGroups.has(pair[0]))throw Error('シーケンスの参照グループが不正です');seenGroups.add(pair[0]);const record=jsonGroupRecord(pair[1],oldBoard,phaseMap),members=new Set(source.pageSequenceIds.filter((id,i)=>source.pageGroupIds?.[i]===pair[0]));for(const key of [...pair[1].order,...pair[1].links.flat(),...(pair[1].manualLinks||[]).flat(),...(pair[1].lowerRows||[]),...Object.keys(pair[1].rowPlacement||{})])if(!members.has(JSON.parse(key)[0]))throw Error('グループ外のフェーズを参照しています');records.push([groupRecordKey(groupMap.get(pair[0])),record])}
   if(source.sequencePlaylist!==undefined&&!Array.isArray(source.sequencePlaylist))throw Error('プレイリストの形式が不正です');
   board.sequencePlaylist=(source.sequencePlaylist||[]).map(id=>{if(typeof id!=='string')throw Error('プレイリストの参照が不正です');const next=id.startsWith('group:')?groupMap.has(id.slice(6))?'group:'+groupMap.get(id.slice(6)):null:phaseMap.get(id);if(!next)throw Error('プレイリストの参照先がありません');return next});
  });
  Object.defineProperty(boards,'sequenceImport',{value:records});if(preserveIds)Object.defineProperty(boards,'sequencePreserveIds',{value:true});return boards;
 }
 function checkJsonImport(boards){if(boards.sequenceImport?.length)assertSequenceReady()}
 function acceptJsonImport(boards){
  if(boards.sequencePreserveIds){const incoming=new Map(boards.sequenceImport||[]);for(const board of boards){for(const id of board.pageSequenceIds||[])if(!incoming.has(id))incoming.set(id,{schema:3,starts:[],bases:[],tracks:[],motions:[],order:null});for(const group of board.phaseGroups||[]){const key=groupRecordKey(group.id);if(!incoming.has(key))incoming.set(key,{schema:'group1',links:[],order:[]})}}restoreSyncState([...incoming],boards,{paint:false});return}
  for(const [id,value]of boards.sequenceImport||[]){if(value.schema==='group1')groupRecords.set(id,structuredClone(value));else drafts.set(id,decodeDraft(value));queueSequenceWrite(id,value)}
 }
 // The import transaction retains existing owners and only the records it can replace.
 function captureImportState(boards){
  assertSequenceReady();const ids=new Set((boards.sequenceImport||[]).map(([id])=>id));
  if(boards.sequencePreserveIds)for(const board of boards){for(const id of board.pageSequenceIds||[])ids.add(id);for(const group of board.phaseGroups||[])ids.add(groupRecordKey(group.id))}
  const entries=[...ids].map(id=>{const value=drafts.get(id);return {id,stored:storedSequences.get(id),draft:value,history:value&&sequenceHistories.get(value),group:groupRecords.get(id),view:phaseViewStates.get(id),removed:removedSequenceObjects.get(id),identity:identitySaved.has(id)}});
  return {entries,groupHistories:[...groupHistories],groupEditor};
 }
 async function quiesceImportWrites(){clearTimeout(storageTimer);storageTimer=0;if(storageWorker)await storageWorker}
 function restoreImportState(state){
  const restore=(map,key,value)=>{if(value===undefined)map.delete(key);else map.set(key,value)};
  for(const entry of state.entries){const {id}=entry;
   pendingSequences.delete(id);const current=storedSequences.get(id);
   // A failed apply may already have written a prefix of the incoming records.
   // Compensate even IDs that did not exist on this device before installation.
   if(JSON.stringify(current)!==JSON.stringify(entry.stored))pendingSequences.set(id,entry.stored??null);
   restore(drafts,id,entry.draft);if(entry.draft)restore(sequenceHistories,entry.draft,entry.history);restore(groupRecords,id,entry.group);restore(phaseViewStates,id,entry.view);restore(removedSequenceObjects,id,entry.removed);
   if(entry.identity)identitySaved.add(id);else identitySaved.delete(id);
  }
  groupHistories.clear();for(const [id,value]of state.groupHistories)groupHistories.set(id,value);groupEditor=state.groupEditor;groupContext=null;groupPreviewCache.clear();owner=page=null;viewRestoreToken++;invalidatePlaybackRange();
  if(!pendingSequences.size)storageWarned=false;return {saveNotice:window.BolxivSaveStatus.update('sequence',pendingSequences.size?'未保存の変更あり':'保存済み')};
 }
 // Sync uses the JSON validators, but keeps identity and excludes generated/view-only state.
 function syncRecord(value){
  if(!value)return null;const copy=structuredClone(value);
  if(copy.schema==='group1'){
   delete copy.collapsedTypes;if(copy.orderMode!=='manual'){copy.order=[];delete copy.orderMode}
   for(const key of ['manualLinks','lowerRows','typePlacement','rowPlacement'])if(copy[key]&&Object.keys(copy[key]).length===0)delete copy[key];
   if(!copy.links?.length&&!copy.order.length&&!copy.manualLinks?.length&&!copy.lowerRows?.length&&!Object.keys(copy.typePlacement||{}).length&&!Object.keys(copy.rowPlacement||{}).length)return null;
  }else{copy.motions=(copy.motions||[]).filter(([,entries])=>entries.length);if(!copy.starts?.length&&!copy.bases?.length&&!copy.tracks?.some(([,keys])=>keys.length)&&!copy.order?.length)return null}
  return copy;
 }
 function exportSyncContent(board){const copy=exportJsonContent(board);if(copy.sequenceData)for(const field of ['phases','groups'])copy.sequenceData[field]=copy.sequenceData[field].map(([id,record])=>[id,syncRecord(record)]).filter(([,record])=>record);return copy}
 function captureSyncState(boards){assertSequenceReady();const records=[];for(const board of boards){for(const [i,id]of (board.pageSequenceIds||[]).entries())records.push([id,phaseSequenceRecord(board,i)||{schema:3,starts:[],bases:[],tracks:[],motions:[],order:null}]);for(const group of board.phaseGroups||[]){const key=groupRecordKey(group.id);records.push([key,structuredClone(readGroupRecord(key,board)||{schema:'group1',links:[],order:[]})])}}return records}
 function restoreSyncState(records,boards,{paint=true}={}){
  assertSequenceReady();if(active)leave();groupEditor=groupContext=null;groupHistories.clear();groupPreviewCache.clear();owner=page=null;viewRestoreToken++;
  for(const board of boards){crossPhaseHistories.delete(board);playlistHistories.delete(board)}
  for(const [id,record]of records){let value=structuredClone(record);if(value.schema==='group1'){value.collapsedTypes=((groupRecords.get(id)||pendingSequenceRecord(id))?.collapsedTypes||[]).slice();groupRecords.set(id,value)}else{const old=drafts.get(id);if(old)sequenceHistories.delete(old);drafts.set(id,decodeDraft(value));phaseViewStates.delete(id);removedSequenceObjects.delete(id)}queueSequenceWrite(id,value)}invalidatePlaybackRange();if(paint)updateHistoryButtons();
 }

 function sequenceTransaction(mode,action){return new Promise((resolve,reject)=>{let tx;try{if(storageFailure)throw storageFailure;tx=sequenceDb.transaction('boards',mode);tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error||Error('シーケンスの保存が中断されました'));tx.onerror=()=>{};const store=tx.objectStore('boards');if(mode==='readwrite')window.BolxivSession.guardWrite(store,tx,()=>action(store));else action(store)}catch(error){if(tx)try{tx.abort()}catch{}reject(error)}})}
 function reportStorageFailure(error){sequenceStatus('未保存');console.warn('Sequence persistence failed',error);if(!storageWarned){storageWarned=true;notifyFailure('シーケンスを自動保存できませんでした',{error,retained:'編集内容はこの画面に残っています',action:'この画面を閉じずに、ブラウザーの保存容量・設定を確認してください。次の編集時に再試行します。'})}}
 async function flushSequences(){
  clearTimeout(storageTimer);storageTimer=0;if(storageWorker)return storageWorker;if(storageClearing||!pendingSequences.size)return;
  storageWorker=(async()=>{while(pendingSequences.size&&!storageClearing){const [id,value]=pendingSequences.entries().next().value;try{
   if(!window.BolxivSession.owned)throw Error('保存先を使用する権限がありません');
   if(value!==null&&!identitySaved.has(id)){if(!persistBoardSafely(JSON.stringify(boardSaveState()),true))throw Error('フェーズの識別情報を保存できません');await window.boardStorage.flush();if(window.BolxivSaveStatus.get('content')==='未保存')throw Error('フェーズの識別情報を保存できません');identitySaved.add(id)}
   sequenceStatus('保存中…');const original=storedSequences.get(id);await sequenceTransaction('readwrite',store=>{if(value===null){store.delete(sequencePrefix+id);return}if([1,2].includes(original?.schema)){const key='bolxiv-sequence-v'+original.schema+'-backup:'+id,request=store.getKey(key);request.onsuccess=()=>{if(request.result===undefined)store.put(original,key)}}store.put(value,sequencePrefix+id)});if(value===null){storedSequences.delete(id);identitySaved.delete(id)}else storedSequences.set(id,value);if(pendingSequences.get(id)===value)pendingSequences.delete(id);
  }catch(error){reportStorageFailure(error);break}}
  if(!pendingSequences.size&&!storageClearing){storageWarned=false;sequenceStatus('保存済み')}
  })().finally(()=>{storageWorker=null});return storageWorker;
 }
 function reserveSequenceWrite(id,value){
  if(data?.tutorialPracticeId)return null;
  const previous=pendingSequenceRecord(id),same=JSON.stringify(value)===JSON.stringify(previous);
  if(same&&(!pendingSequences.has(id)||window.BolxivSaveStatus.get('sequence')!=='未保存'))return null;
  if(!same)pendingSequences.set(id,value);
  clearTimeout(storageTimer);storageTimer=setTimeout(flushSequences,180);
  return {changed:!same&&JSON.stringify(syncRecord(value))!==JSON.stringify(syncRecord(previous)),saveNotice:window.BolxivSaveStatus.update('sequence','未保存の変更あり')};
 }
 function publishSequenceWrite(result){
  if(!result)return;
  try{if(result.changed)document.dispatchEvent(new Event('sequence-data-changed'))}
  finally{publishEditSaveNotice(result)}
 }
 function queueSequenceWrite(id,value){publishSequenceWrite(reserveSequenceWrite(id,value))}
 function performSequenceDraftCommit(){
  invalidatePlaybackRange();if(!active||unsupported||!draft||storageClearing)return null;
  const id=owner?.pageSequenceIds?.[owner.pages.indexOf(page)];if(!id)return null;
  const value=encodeDraft(draft),groupNotice=rememberSequenceEdit(value),notice=reserveSequenceWrite(id,value);
  if(groupContext)sequenceHistories.delete(draft);
  return {id,owner,page,groupNotice,notice};
 }
 function presentSequenceDraftCommit(result){
  if(!result)return;
  try{publishSequenceWrite(result.groupNotice)}finally{publishSequenceWrite(result.notice)}
  if(result.owner!==owner||result.page!==page)return;
  const foreign=view.groupForeignCache?.get(result.id);
  if(foreign){for(const node of foreign.nodes)node.remove();view.groupForeignCache.delete(result.id)}
  reconcileTimelineExtent();updateHistoryButtons();
  if(groupContext){timelineDurationMs=groupContext.total;syncTimelineExtent();renderGroupBoundaries();for(const node of [...(view.groupForeignCache?.values()||[])].flatMap(entry=>entry.nodes)){const span=groupContext.spans.find(span=>span.id===node.dataset.groupPhase),clip=span?.value.starts.find(clip=>clip.id===node.dataset.groupClip);if(span&&clip)node.style.left='calc(var(--motion-second-width) * '+(span.offset+Number(node.dataset.groupTime??clip.time))/1000+')'}syncTimelineScroll(view.horizontal.scrollLeft)}
 }
 // Accept the model and reserve history/storage before publishing or painting any edit result.
 function persistDraft(){presentSequenceDraftCommit(performSequenceDraftCommit())}
 async function initializeSequences(){try{
  sequenceDb=await new Promise((resolve,reject)=>{const request=indexedDB.open('tactica-board-storage',2);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);request.onblocked=()=>reject(Error('シーケンスの保存先を開けません'))});
  sequenceDb.onversionchange=()=>{sequenceDb.close();storageFailure=Error('保存先が更新されました。再読み込みしてください')};
  await sequenceTransaction('readonly',store=>{const request=store.openCursor(IDBKeyRange.bound(sequencePrefix,sequencePrefix+'\uffff'));request.onsuccess=()=>{const entry=request.result;if(entry){const id=String(entry.key).slice(sequencePrefix.length);storedSequences.set(id,entry.value);identitySaved.add(id);entry.continue()}}});storageReady=true;sequenceStatus('保存済み');
 }catch(error){storageFailure=error;console.warn('Sequence storage initialization failed',error)}scheduleRefresh()}
 const timelineZoomLevels=Object.freeze([.25,.5,.75,1,1.25,1.5,1.75,2]);let pixelsPerSecond=100;
 const durationMs=300000,stepMs=100,playbackRates=Object.freeze([.5,1,1.5,2]);
 let timelineDurationMs=10000;
 let recordingBand=null,selectedBand=null;
 const selectedClips=new Set();
 let layoutGridBefore=null;
 let timelineResize=null,preferredTimelineHeight=null;
 let groupRowRatio=Number.isFinite(viewSettings.motionGroupRowRatio)?Math.max(.1,Math.min(.9,viewSettings.motionGroupRowRatio)):.5;
 let reorderSource=null,reorderTarget=null,rowDragOwner=null,reorderSources=null,reorderGroupScope=null;
 const reorderType='application/x-bolxiv-sequence-row';
 function clearReorderTarget(){if(reorderTarget){clearListDropState(reorderTarget);reorderTarget=null}}
 function showReorderTarget(button,after){if(reorderTarget!==button){clearReorderTarget();reorderTarget=button}setListDropState(button,{over:true,before:!after,after})}
 function endRowReorder(){if(pointerDrag?.fromList){finishMove(null,true);markActiveKey()}view?.preview.classList.remove('motion-list-drop-target');clearReorderTarget();reorderSource=null;rowDragOwner=null;reorderSources=null;reorderGroupScope=null;if(active)updateHistoryButtons()}
 const canReorderRows=()=>active&&!unsupported&&!playback&&!pointerDrag&&!timeDrag&&!timelineResize;
 function layoutRowOrder(){return objectLayerBlocks(sequenceObjects(current()).slice().reverse()).flat().map(item=>item.id)}
 function reorderRows(from,to,after){
  const order=draft.order?.slice()||layoutRowOrder(),previous=order.slice(),moving=order.filter(id=>(reorderSources||[from]).includes(id));if(!moving.length||moving.includes(to))return;
  for(const id of moving)order.splice(order.indexOf(id),1);const target=order.indexOf(to);if(target<0)return;order.splice(target+(after?1:0),0,...moving);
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
  button.ondragstart=event=>{if(!canReorderRows()){event.preventDefault();return}reorderSource=id;reorderSources=selectedObjects.has(id)?layoutRowOrder().filter(value=>selectedObjects.has(value)):[id];rowDragOwner={owner:data,page:current()};event.dataTransfer.setData(reorderType,id);event.dataTransfer.effectAllowed='move';beginCanvasRowGhost(event,button,view.preview)};
  button.ondragover=event=>{if(!Array.from(event.dataTransfer.types).includes(reorderType))return;event.preventDefault();event.stopPropagation();if(!reorderSource||(reorderSources||[reorderSource]).includes(id)||!canReorderRows()){clearReorderTarget();event.dataTransfer.dropEffect='none';return}const after=event.clientY>button.getBoundingClientRect().top+button.offsetHeight/2;showReorderTarget(button,after);event.dataTransfer.dropEffect='move'};
  button.ondragleave=event=>{if(!button.contains(event.relatedTarget)&&reorderTarget===button)clearReorderTarget()};
  button.ondrop=event=>{if(!reorderSource||!canReorderRows()||!Array.from(event.dataTransfer.types).includes(reorderType))return;event.preventDefault();event.stopPropagation();reorderRows(reorderSource,id,event.clientY>button.getBoundingClientRect().top+button.offsetHeight/2);endRowReorder()};
  button.ondragend=endRowReorder;
 }
 let sequenceMenu=null,menuOwner=null,menuPage=null;
 let coordinateGesture=null;
 let draft=null,pointerDrag=null,timeDrag=null,activeKey=null,pickedItem=null,playback=null,animationFrame=0,playbackRate=1;
 const selectedObjects=new Set();let objectAnchor=null;
 const selectedKeys=new Map();let keyAnchor=null;
 function clearKeySelection(){for(const item of selectedKeys.values())item.key.classList.remove('motion-key-selected');selectedKeys.clear();keyAnchor=null}
 function pickKey(id,frame,key,additive=false){
  if(additive&&selectedKeys.has(frame)){selectedKeys.delete(frame);key.classList.remove('motion-key-selected');if(keyAnchor?.frame===frame)keyAnchor=[...selectedKeys.values()].at(-1)||null;return false}
  if(!additive&&!selectedKeys.has(frame))clearKeySelection();
  const entry={id,frame,key};selectedKeys.set(frame,entry);key.classList.add('motion-key-selected');keyAnchor=entry;return true;
 }
 // Selection belongs to keys; the head is a separate preview time. Only explicit
 // time navigation clears keys, never internal repaint/commit/drag-follow calls.
 function primaryKey(){return selectedKeyRecords().at(-1)||null}
 function propertyTime(){return primaryKey()?.frame.time??draft.time}
 function syncKeySelection(id=primaryKey()?.id){
  if(!selectedKeys.size){if(pickedItem)showPosition(positionAt(pickedItem));markActiveKey();return}
  selectObject(id,{preserveKeys:true,objectIds:new Set([...selectedKeys.values()].map(key=>key.id))});
 }
 function selectKeyInput(id,frame,key,event,{preserve=false}={}){
  const additive=event.ctrlKey||event.metaKey;
  if(event.shiftKey&&keyAnchor){
   const anchor=keyAnchor,entries=objectSelectionEntries(),a=entries.findIndex(ids=>ids.includes(anchor.id)),b=entries.findIndex(ids=>ids.includes(id));
   if(a>=0&&b>=0){
    const ids=new Set(entries.slice(Math.min(a,b),Math.max(a,b)+1).flat()),lo=Math.min(anchor.frame.time,frame.time),hi=Math.max(anchor.frame.time,frame.time);
    if(!additive)clearKeySelection();
    for(const objectId of ids)for(const candidate of draft.tracks.get(objectId)||[]){const node=rows.get(objectId)?.markers.get(candidate.time);if(node&&!(node.classList.contains('motion-compact-secondary')&&node.closest('.motion-compact-collapsed'))&&candidate.time>=lo&&candidate.time<=hi){selectedKeys.set(candidate,{id:objectId,frame:candidate,key:node});node.classList.add('motion-key-selected')}}
    // Keep the endpoint last as the property/time reference, but retain origin.
    if(selectedKeys.has(frame)){const entry=selectedKeys.get(frame);selectedKeys.delete(frame);selectedKeys.set(frame,entry)}keyAnchor=anchor;syncKeySelection(id);return;
   }
  }
  if(event.shiftKey&&!keyAnchor){if(!additive)clearKeySelection();pickKey(id,frame,key,true)}
  else if(additive)pickKey(id,frame,key,true);
  else if(!preserve){clearKeySelection();pickKey(id,frame,key)}
  else{const entry=selectedKeys.get(frame);selectedKeys.delete(frame);selectedKeys.set(frame,entry)}
  syncKeySelection(selectedKeys.has(frame)?id:undefined);
  if(!additive&&!event.shiftKey){chooseFrameMotion(id,frame.time);setTime(frame.time)}
 }
 function clearKeysForTime(){if(selectedKeys.size){clearKeySelection();markActiveKey()}}
 const seconds=time=>(time/1000).toFixed(1),rounded=value=>Math.round(value*100)/100;
 const validGroupColor=value=>typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value);
 const bandColor=()=> 'var(--workspace-content-ink,var(--blue,#4769b3))';
 function clipRangesValid(changes){const changed=new Map(changes.map(group=>[group.id,group])),next=draft.starts.map(group=>changed.get(group.id)||group);for(const group of changes)if(next.some(other=>other.id!==group.id&&other.objectId===group.objectId&&group.time<other.end&&other.time<group.end))return false;return true}
 function reportClipOverlap(){const message='同じ行の区間は重ねられません。空いている時間を指定してください。';reportStartError(message);return message}
 function keyAtPointer(event){return document.elementsFromPoint(event.clientX,event.clientY).map(node=>node.closest?.('.motion-keyframe')).find(node=>node&&view.root.contains(node))}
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
  markClipMembershipChanges(draft,membershipBefore);const affected=new Set(draft.starts.filter(clip=>membershipBefore.get(clip.id)!==(clip.clipGroupId||null)).map(clip=>clip.objectId));persistDraft();rebuildRegions(affected);updateClipSelection();updateBandProperties(true);notify(ungroup?'クリップのグループを解除しました':'クリップをグループ化しました');
 }
 function renameClip(){
  const group=draft?.starts.find(group=>group.id===selectedBand);if(selectedClipRecords().length!==1||!group||playback||pointerDrag||timeDrag)return;closeSequenceMenu();
  clipNameEdit?.finish(false);const button=view.startButtons.get(group.id);if(!button)return;
  const context=draft,board=data,list=button.closest('.motion-track-viewport'),bounds=button.getBoundingClientRect(),viewport=list.getBoundingClientRect(),width=Math.min(240,viewport.width-8);
  button.classList.add('motion-clip-renaming');
  const edit=beginListNameEdit({row:button,list,value:group.name,label:castClip(group)?'技名':'クリップ名',inputClass:'motion-clip-name-input',onFinish(commit,name){
   clipNameEdit=null;button.classList.remove('renaming','motion-clip-renaming');
   if(commit&&active&&board===data&&context===draft&&draft.starts.includes(group)&&name&&name!==group.name){group.name=name;persistDraft();updateStartViews(draft.time,new Set([group.objectId]));updateBandProperties(true)}
   if(button.isConnected)button.focus({preventScroll:true});
  }});
  edit.input.maxLength=80;edit.input.style.width=width+'px';edit.input.style.left=Math.min(0,viewport.right-bounds.left-width-4)+'px';
  const height=edit.input.getBoundingClientRect().height,center=Math.max(viewport.top+height/2,Math.min(viewport.bottom-height/2,bounds.top+bounds.height/2));edit.input.style.top=(center-bounds.top-button.clientTop)+'px';clipNameEdit=edit;
 }
 function selectRecordingBand(group,{inspect=false,additive=false,preserveSelection=false}={}){
  if(!group)return;recordingBand=group.id;view.root.style.setProperty('--motion-cursor-color',bandColor(group));
  if(inspect){selectObject(null,{preserveClips:true});if(!additive&&!preserveSelection)selectedClips.clear();const unit=clipUnit(group),remove=additive&&unit.every(item=>selectedClips.has(item.id));for(const item of unit)if(remove)selectedClips.delete(item.id);else selectedClips.add(item.id);selectedBand=selectedClips.has(group.id)?group.id:[...selectedClips].at(-1)||null;view.empty.hidden=!!selectedBand;updateBandProperties()}
  updateClipSelection();reportStartError();markActiveKey();
 }
 function clipAddTargets(id){return rows.get(id)?.ref?.compact?[id]:selectedObjects.has(id)?[...selectedObjects].filter(value=>rows.has(value)):[id]}
 function clipAdditionError(ids,time){if(!ids.length)return '現在フェーズに追加できる対象がありません。';if(time+1000>durationMs)return '1秒のクリップが5分以内に収まりません。';if(draft.starts.some(clip=>ids.includes(clip.objectId)&&time<clip.end&&time+1000>clip.time))return '既存のクリップと重なるため追加できません。';return null}
 function addClipsAtHead(ids,id=ids[0],selection=null){
  if(!active||unsupported||playback||pointerDrag||timeDrag||ids.some(value=>!rows.has(value)))return;
  const time=Math.round(draft.time/stepMs)*stepMs,error=clipAdditionError(ids,time);if(error){notify(error);return}
  setHistoryTarget('sequence');sequenceHistory();const groups=ids.map(value=>createObjectClip(value,time,time+1000));persistDraft();renderStarts(new Set(ids));selectObject(id,{objectIds:selection});selectRecordingBand(groups[ids.indexOf(id)]);setTime(time,{snap:false});
 }
 function createClipAddButton(index){
  const add=document.createElement('button');add.type='button';add.className='btn motion-row-add motion-clip-tool';if(index===0){add.dataset.motionBandAdd='';view.bandAddAction=add}else{add.dataset.motionBandAddPaired='';add.dataset.addIndex=String(index)}add.textContent='＋';add.setAttribute('aria-label','現在時刻にクリップを追加');add.hidden=true;view.bandAddActions.push(add);view.addSlot.append(add);
   add.onpointerdown=event=>event.stopPropagation();add.onclick=event=>{event.stopPropagation();const id=add.dataset.objectId;if(add.disabled||!id||!rows.has(id))return;addClipsAtHead(clipAddTargets(id),id,selectedObjects.has(id)?new Set(selectedObjects):null)};
 }
 function updateClipSelection(){
  const signature=[...selectedClips].join('|');if(view.clipSelectionNodes!==view.startButtons||view.clipSelectionSignature!==signature){view.clipSelectionNodes=view.startButtons;view.clipSelectionSignature=signature;for(const [id,node]of view?.startButtons||[]){node.classList.toggle('motion-clip-selected',selectedClips.has(id));if(node.getAttribute('aria-pressed')!==String(selectedClips.has(id)))node.setAttribute('aria-pressed',String(selectedClips.has(id)))}}
  if(!view?.bandAddActions)return;const row=!unsupported&&rows.get(picked),unit=row?.ref&&(row.ref.lanes>=2||row.ref.manualLanes>2||row.ref.compact)?groupContext?.units.find(unit=>unit.refs.some(ref=>ref.span.index===data.page&&ref.item.id===picked)):null,refs=unit?.refs.filter(ref=>ref.span.index===data.page).sort((a,b)=>a.lane-b.lane),targets=(row?.ref?.compact&&unit?.row.classList.contains('motion-compact-collapsed')?refs?.slice(0,1):refs)?.map(ref=>ref.item.id)|| (row?[picked]:[]);
  while(view.bandAddActions.length<targets.length)createClipAddButton(view.bandAddActions.length);view.addSlot.classList.toggle('motion-paired-add',targets.length>=2);view.addSlot.classList.toggle('motion-stacked-add',row?.ref?.manualLanes>2);view.addSlot.classList.toggle('motion-compact-add',!!row?.ref?.compact);setControlFlag(view.addSlot.style,'top',row?.ref?.compact?(targets.length*15/2)+'px':'50%');
  const time=Math.round(draft.time/stepMs)*stepMs,limit=time+1000>durationMs,occupied=new Set(targets.length?draft.starts.filter(clip=>time<clip.end&&time+1000>clip.time).map(clip=>clip.objectId):[]),selectedCount=selectedObjects.size,selectedOverlap=[...selectedObjects].some(id=>occupied.has(id));
  for(let i=0;i<view.bandAddActions.length;i++){const add=view.bandAddActions[i],id=targets[i];setControlFlag(add.style,'top',row?.ref?.manualLanes>2?((refs?.find(ref=>ref.item.id===id)?.manualLane||0)*15)+'px':'');setControlFlag(add,'hidden',!id);if(add.dataset.objectId!==(id||''))add.dataset.objectId=id||'';if(!id)continue;
   const multiple=!row?.ref?.compact&&selectedObjects.has(id)&&selectedCount>1,overlap=multiple?selectedOverlap:occupied.has(id);setControlFlag(add,'disabled',!!playback||!!pointerDrag||!!timeDrag||overlap||limit);
   const name=rows.get(id).label,label=multiple?'選択した'+selectedCount+'個にクリップを追加':targets.length>1?name+'に現在時刻のクリップを追加':'現在時刻にクリップを追加';if(add.getAttribute('aria-label')!==label)add.setAttribute('aria-label',label);const title=(multiple?'選択した'+selectedCount+'個：':targets.length>1?name+'：':'')+(overlap?'既存のクリップと重なるため追加できません。':limit?'1秒のクリップが5分以内に収まりません。':'現在時刻に1秒のクリップを追加');if(add.title!==title)add.title=title;
  }
  if(!row){view.addSlot.remove();return}if(view.addSlot.parentElement!==row.track)row.track.append(view.addSlot);

 }
 function selectAddedClip(group){selectRecordingBand(group,{inspect:castClip(group)||!selectedObjects.size})}
 function createObjectClip(id,time=0,end=time+1000,name=id===castRowId?'キャストバー':'動き'){let index=1;while(draft.starts.some(group=>group.id==='start-'+index))index++;const group={id:'start-'+index,objectId:id,name,time,end};if(id===castRowId)group.kind='cast';if(time<0||end>durationMs||end-time<stepMs)return null;if(!clipRangesValid([group])){notify(reportClipOverlap());return null}draft.starts.push(group);if(castClip(group))return group;const motions=draft.motions.get(id)||[];if(!draft.motions.has(id))draft.motions.set(id,motions);const motion={id:nextMotionId(motions),name,startId:group.id};motions.push(motion);draft.activeMotions.set(id,motion.id);return group}
 function pointInside(event,bounds){return !!event&&event.clientX>=bounds.left&&event.clientX<=bounds.right&&event.clientY>=bounds.top&&event.clientY<=bounds.bottom}
 function clipDragInsideRow(gesture,event){const row=gesture.surface.parentElement.getBoundingClientRect(),list=(gesture.group&&castClip(gesture.group)?view.castRows:(gesture.surface.closest('.motion-row-section')||view.timelineScroll)).getBoundingClientRect();return !!event&&event.clientX>=row.left&&event.clientY>=Math.max(row.top,list.top)&&event.clientY<=Math.min(row.bottom,list.bottom)}
 function restoreClipGesture(gesture){if(gesture.edge==='move')moveClipSet(gesture.groups,-gesture.applied,{restore:true});else resizeClipSet(gesture.groups,gesture.edge,-gesture.applied,{restore:true});gesture.applied=0}
 function resizeClipSet(groups,edge,delta,{restore=false,end=null,validateOnly=false}={}){
  const changes=groups.map(group=>({...group,time:edge==='left'?group.time+delta:group.time,end:edge==='right'?(end??group.end+delta):group.end}));
  if(changes.some((next,i)=>next.time<0||next.end>durationMs||next.end-next.time<stepMs||lastBandKey(groups[i])+(edge==='left'?delta:0)>next.end))return false;
  if(!restore&&!clipRangesValid(changes)){if(!validateOnly)reportClipOverlap();return false}
  const ids=new Set(groups.map(group=>group.id));if(edge==='left'&&!shiftRecords((id,frame)=>ids.has(groupFor(frameMotion(id,frame))?.id),delta,{validateOnly}))return false;if(validateOnly)return true;
  for(let i=0;i<groups.length;i++){groups[i].time=changes[i].time;groups[i].end=changes[i].end}return true;
 }
 function moveClipSet(groups,delta,{restore=false,validateOnly=false}={}){if(!delta)return true;const ids=new Set(groups.map(group=>group.id)),next=groups.map(group=>({...group,time:group.time+delta,end:group.end+delta}));if(!restore&&!clipRangesValid(next)){if(!validateOnly)reportClipOverlap();return false}if(groups.some(group=>group.time+delta<0||group.end+delta>(groupContext?.spans.find(span=>span.index===data.page)?.length??durationMs))||!shiftRecords((id,frame)=>ids.has(groupFor(frameMotion(id,frame))?.id),delta,{validateOnly}))return false;if(validateOnly)return true;for(const group of groups){group.time+=delta;group.end+=delta}return true}
 function setClipGroupColor(value,picker=null){
  if(!active||playback||pointerDrag||timeDrag)return;
  const selection=clipPropertySelection(),group=selection?.primary;
  if(!selection?.sameGroup||!group?.clipGroupId||picker&&(!view.groupColor.contains(picker)||picker.dataset.objectId!==group.id)||value!==null&&!validGroupColor(value))return;
  for(const clip of clipUnit(group))if(value===null)delete clip.clipGroupColor;else clip.clipGroupColor=value.toLowerCase();
  persistDraft();rebuildRegions(new Set(clipUnit(group).map(clip=>clip.objectId)));updateBandProperties(true);
 }
 function paintClipGroupColor(button,group){
  const value=group.clipGroupId&&validGroupColor(group.clipGroupColor)?group.clipGroupColor:castClip(group)?'var(--motion-cast-edge)':null;
  if(value)button.style.setProperty('--motion-clip-tint',value);else button.style.removeProperty('--motion-clip-tint');
  button.classList.toggle('motion-clip-tinted',!!value);
 }
 function clipPropertySelection(){
  const primary=draft?.starts.find(group=>group.id===selectedBand);if(!primary)return null;
  const selected=selectedClipRecords(),clips=selected.length?selected:[primary],multiple=clips.length>1,sameGroup=multiple&&!!primary.clipGroupId&&clips.every(clip=>clip.clipGroupId===primary.clipGroupId)&&clipUnit(primary).every(clip=>selectedClips.has(clip.id));
  return {primary,clips,multiple,sameGroup,start:Math.min(...clips.map(clip=>clip.time)),end:Math.max(...clips.map(clip=>clip.end)),mixed:multiple&&!sameGroup&&clips.some(clip=>clip.clipGroupId)};
 }
 function updateBandProperties(force=false){
  const selection=clipPropertySelection();setControlFlag(view.bandFields,'hidden',!selection);
  setControlFlag(view.castPositionRow,'hidden',!selection||!selection.clips.every(castClip));
  const title=!selection?(selectedKeys.size>1?'キーフレームプロパティ（'+selectedKeys.size+'個）':selectedObjects.size>1?'オブジェクトプロパティ（'+selectedObjects.size+'個）':'キーフレームプロパティ'):selection.multiple?'クリッププロパティ（'+selection.clips.length+'個）':'クリッププロパティ';if(view.propertiesTitle.textContent!==title)view.propertiesTitle.textContent=title;
  if(!selection)return;
  const {primary:group,multiple,sameGroup,start,end,clips}=selection,mixedEnd=multiple&&clips.some(clip=>clip.end!==end),blocked=!!playback||!!pointerDrag||!!timeDrag;
  if(!view.castPositionRow.hidden){const position=group.castPosition||'top',mixed=clips.some(clip=>(clip.castPosition||'top')!==position),value=mixed?'mixed':position;if(view.castPosition.value!==value)view.castPosition.value=value;view.castPosition.querySelector('[value="mixed"]').hidden=!mixed;view.castPosition.disabled=blocked}
  setControlFlag(view.bandName.parentElement.firstChild,'nodeValue',!multiple&&castClip(group)?'技名':'クリップ名');
  for(const [input,value]of [[view.bandName,multiple?'複数のクリップ':group.name],[view.bandStart,seconds(start)],[view.bandEnd,mixedEnd?'':seconds(end)]]){if((force||document.activeElement!==input||input===view.bandName&&multiple)&&input.value!==value)input.value=value;const disabled=blocked||input===view.bandName&&multiple;if(input.disabled!==disabled)input.disabled=disabled}
  setControlFlag(view.bandEnd,'placeholder',mixedEnd?'混在':'');if(view.bandStart.readOnly)view.bandStart.readOnly=false;if(view.bandEnd.readOnly)view.bandEnd.readOnly=false;
  for(const [input,label]of [[view.bandStart,multiple?'開始（全体・秒）':'開始（秒）'],[view.bandEnd,multiple?'終了（共通・秒）':'終了（秒）']])if(input.parentElement.firstChild.nodeValue!==label)input.parentElement.firstChild.nodeValue=label;
  setControlFlag(view.bandStart,'title',multiple?'選択全体を同じ時間だけ移動します。長さと間隔は維持します。':'');setControlFlag(view.bandEnd,'title',multiple?'選択したすべてのクリップの終了を指定時刻に揃えます。':'');setControlFlag(view.bandName,'title',multiple?'複数選択時は名称を一括変更しません。':'');
  setControlFlag(view.groupColorRow,'hidden',!sameGroup);
  if(sameGroup){const color=validGroupColor(group.clipGroupColor)?group.clipGroupColor:null,key=group.id+':'+(color||'default');if(view.groupColor.dataset.key!==key){view.groupColor.innerHTML=colorPickerMarkup('sequenceClipGroup',color||'#4769b3',group.id);view.groupColor.dataset.key=key;const trigger=view.groupColor.querySelector('[data-color-trigger]');trigger.setAttribute('aria-label','グループ色を選択');if(!color){trigger.querySelector('span:last-child').textContent='標準';trigger.querySelector('.color-preview').style.backgroundColor=bandColor()}}view.groupColor.querySelector('[data-color-trigger]').disabled=blocked;view.groupColorReset.disabled=blocked||!color}
 }
 function changeBandProperty(kind){
  const selection=clipPropertySelection();if(!selection||playback||pointerDrag||timeDrag)return;const {primary:group,multiple,clips,start}=selection;
  if(multiple){if(!['start','end'].includes(kind)){updateBandProperties(true);return}const input=kind==='start'?view.bandStart:view.bandEnd,time=Math.round(Number(input.value)*1000/stepMs)*stepMs;if(input.value===''||!Number.isFinite(time)||time<0||time>durationMs||!(kind==='start'?moveClipSet(clips,time-start):resizeClipSet(clips,'right',0,{end:time}))){const message='選択したクリップやキー・エフェクトが範囲外になるか、ほかのクリップと重なるため変更できません。';reportStartError(message);notify(message);updateBandProperties(true);return}persistDraft();reportStartError();updateStartViews(draft.time,new Set(clips.map(clip=>clip.objectId)));updateBandProperties(true);return}
  if(kind==='name'){const name=view.bandName.value.trim();if(!name){updateBandProperties(true);return}group.name=name}
  else{
   const input=kind==='start'?view.bandStart:view.bandEnd,time=Math.round(Number(input.value)*1000/stepMs)*stepMs;
   if(kind==='end'&&!clipRangesValid([{...group,end:time}])){notify(reportClipOverlap());updateBandProperties(true);return}
   const valid=input.value!==''&&Number.isFinite(time)&&time>=0&&time<=durationMs;
   if(!valid||(kind==='start'?!moveStart(group,time):time<group.time+stepMs||time<lastBandKey(group))){const message='区間の範囲や設定済みの◆が不正になるため変更できません。';reportStartError(message);notify(message);updateBandProperties(true);return}
   if(kind==='end')group.end=time;
  }
  persistDraft();reportStartError();updateStartViews(draft.time,new Set([group.objectId]));updateBandProperties(true);
 }
 function changeCastPosition(){
  const selection=clipPropertySelection(),position=view.castPosition.value;if(!active||!selection||!selection.clips.every(castClip)||!castPositions.includes(position)||playback||pointerDrag||timeDrag)return;
  for(const clip of selection.clips)clip.castPosition=position;persistDraft();paintCast();updateBandProperties(true);
 }
 function clearTimeline(context){
  if(!active||context.board!==data||context.page!==current()||context.draft!==draft||pointerDrag||timeDrag)return;
  setHistoryTarget('sequence');
  pausePlayback();cancelCoordinatePreview();closeSequenceMenu();sequenceHistory();
  discardClipRepairs(new Set(draft.starts.map(clip=>clip.id)));draft.starts=[];draft.bases.clear();draft.tracks.clear();draft.activeMotions.clear();draft.motions=new Map(sequenceObjects(current()).map(item=>[item.id,[]]));draft.order=null;draft.time=0;timelineDurationMs=10000;
  persistDraft();owner=page=null;refresh();syncTimelineScroll(0);notify('表示中フェーズのタイムラインを削除しました');
 }
 function requestClearTimeline(){
  if(!active||!draft||!available()||pointerDrag||timeDrag)return;
  pausePlayback();cancelCoordinatePreview();closeSequenceMenu();
  const name=data.pageNames[data.page]||'フェーズ'+(data.page+1);
  view.clearConfirmation.show('コンテンツ「'+(data.title||'新規コンテンツ')+'」のフェーズ「'+name+'」のタイムライン（クリップ・キー・グループ設定・並び順）をすべて削除しますか？ レイアウトのオブジェクトは削除しません。',{board:data,page:current(),draft});
 }
 function deleteBand(){
  if(playback||pointerDrag||timeDrag||!selectedClips.size)return;closeSequenceMenu();
  const removedGroups=new Set(selectedClips),ids=new Set(draft.starts.filter(group=>removedGroups.has(group.id)).map(group=>group.objectId)),removedKeys=[];
  for(const id of ids){const motions=draft.motions.get(id)||[],removed=new Set(motions.filter(motion=>removedGroups.has(motion.startId)).map(motion=>motion.id)),frames=draft.tracks.get(id)||[],remaining=frames.filter(frame=>!removed.has(frame.motionId));
   if(id===castRowId)continue;
   for(const frame of frames)if(removed.has(frame.motionId))removedKeys.push({id,time:frame.time});
   if(remaining.length)draft.tracks.set(id,remaining);else{draft.tracks.delete(id);draft.bases.delete(id)}draft.motions.set(id,motions.filter(motion=>!removed.has(motion.id)));draft.activeMotions.delete(id);releaseUnusedBase(draft,id);
  }
  discardClipRepairs(removedGroups);draft.starts=draft.starts.filter(group=>!removedGroups.has(group.id));normalizeClipGroups();persistDraft();for(const {id,time}of removedKeys){rows.get(id)?.markers.get(time)?.remove();rows.get(id)?.markers.delete(time)}selectedClips.clear();selectedBand=null;recordingBand=null;renderStarts();selectObject(ids.values().next().value);setTime(draft.time,{snap:false});notify('クリップと中のキーを削除しました');
 }
 function rebuildRegions(objectIds=null){
  invalidatePlaybackRange();
  for(const [id,row]of rows){if(objectIds&&!objectIds.has(id))continue;for(const group of draft.starts.filter(group=>group.objectId===id).sort((a,b)=>a.time-b.time||a.id.localeCompare(b.id))){const button=view.startButtons.get(group.id);if(button){
    const mark=button.querySelector('.motion-clip-group-mark');button.classList.toggle('motion-clip-grouped',!!group.clipGroupId);
    if(group.clipGroupId&&!mark){const node=document.createElement('span');node.className='motion-clip-group-mark';node.setAttribute('aria-hidden','true');node.innerHTML='<svg viewBox="0 0 20 20"><path d="M2 3h10v9H2zM8 8h10v9H8z"/></svg>';button.append(node)}else if(!group.clipGroupId&&mark)mark.remove();
    paintClipGroupColor(button,group);placeMarker(button,group.time);if(button.style.getPropertyValue('--motion-band-color')!==bandColor(group))button.style.setProperty('--motion-band-color',bandColor(group));const width='calc(var(--motion-second-width,100px) * '+((group.end-group.time)/1000)+')';if(button.style.width!==width)button.style.width=width;paintGroupLane(button,row.ref);const title=(groupContext?(data.pageNames[data.page]+'／'):'')+group.name+'：'+seconds(group.time)+'〜'+seconds(group.end)+'秒'+(group.clipGroupId?'／グループ':'')+'（中央：キーごと移動／左端：開始変更／右端：終了変更／Alt：吸着解除）';if(button.title!==title)button.title=title;if(button.getAttribute('aria-label')!==title)button.setAttribute('aria-label',title);setSequenceText(button.querySelector('.motion-clip-name'),group.name)}}
  }
  updateClipSelection();
 }
 function reportStartError(message=''){view.startError.textContent=message}
 function updateStartViews(time=draft.time,objectIds=null){
  growTimelineToClips();
  for(const [id,row]of rows)if(!objectIds||objectIds.has(id))for(const [time,button]of row.markers)describeMarker(button,row,time);
  rebuildRegions(objectIds);
  setTime(time,{snap:false});
 }

 function shiftRecords(matches,delta,{validateOnly=false}={}){
  const changed=[];
  for(const [id,frames]of draft.tracks){if(!frames.some(frame=>matches(id,frame)))continue;const times=new Set();for(const frame of frames){const time=frame.time+(matches(id,frame)?delta:0);if(time<0||time+effectDuration(frame)>durationMs||times.has(time)){if(!validateOnly)reportStartError('◆が重なるか5分を超えるため変更できません。');return false}times.add(time);if(matches(id,frame))changed.push({id,frame,old:frame.time,time,button:rows.get(id)?.markers.get(frame.time)})}}
  if(validateOnly)return true;
  for(const record of changed)rows.get(record.id)?.markers.delete(record.old);
  for(const {id,frame,time,button}of changed){frame.time=time;if(button)rows.get(id).markers.set(time,button)}
  for(const id of new Set(changed.map(record=>record.id)))draft.tracks.get(id).sort((a,b)=>a.time-b.time);return true;
 }
 function lastBandKey(group){let last=group.time;for(const [id,frames]of draft.tracks)for(const frame of frames)if(groupFor(frameMotion(id,frame))===group)last=Math.max(last,frame.time+effectDuration(frame));return last}
 function moveStart(group,time,end=group.end,{restore=false}={}){if(!restore&&groupContext&&time+end-group.end>(groupContext.spans.find(span=>span.index===data.page)?.length??durationMs))return false;if(!restore&&!clipRangesValid([{...group,time,end}])){reportClipOverlap();return false}if(time<0||end>durationMs||end-time<stepMs||lastBandKey(group)+time-group.time>end)return false;if(!shiftRecords((id,frame)=>groupFor(frameMotion(id,frame))===group,time-group.time))return false;group.time=time;group.end=end;return true}
 function chooseFrameMotion(id,time){const frame=draft.tracks.get(id)?.find(frame=>frame.time===time);if(frame){draft.activeMotions.set(id,frame.motionId);selectRecordingBand(groupFor(frameMotion(id,frame)))}}
 function inBand(group,time){return time>=group.time&&time<=group.end}
 function recordingClipAt(id,time){
  const preferred=draft.starts.find(group=>group.id===recordingBand&&group.objectId===id);
  return preferred&&inBand(preferred,time)?preferred:draft.starts.find(group=>group.objectId===id&&inBand(group,time))||null;
 }
 // Pure preflight, shared by individual edits and atomic multi-object edits.
 function recordingPlan(id,time,requiredDuration=0){
  const existing=draft.tracks.get(id)?.find(frame=>frame.time===time),target=existing?groupFor(frameMotion(id,existing)):recordingClipAt(id,time),needed=Math.max(requiredDuration||0,existing?effectDuration(existing):0),clip=target||{objectId:id,time,end:time+Math.max(1000,Math.ceil(needed/stepMs)*stepMs)};
  let error=null;
  if(time<0||clip.end>durationMs)error='必要な長さのクリップが0～300秒の範囲に収まらないため、変更できません。';
  else if(!target&&draft.starts.some(other=>other.objectId===id&&clip.time<other.end&&other.time<clip.end))error='必要な長さのクリップが既存のクリップと重なるため、変更できません。時刻を変えるか、既存のクリップを調整してください。';
  else if(!inBand(clip,time)||time+needed>clip.end)error='エフェクトの所要時間がクリップに収まりません。先にクリップを追加・延長するか、所要時間を短くしてください。';
  return {target,clip,error};
 }
 function recordAt(id,time,requiredDuration=null){
  const plan=recordingPlan(id,time,requiredDuration);if(plan.error){reportStartError(plan.error);notify(plan.error);return null}
  let target=plan.target;if(!target){target=createObjectClip(id,time,plan.clip.end);if(!target)return null}
  let frames=draft.tracks.get(id);if(!frames){frames=[];draft.tracks.set(id,frames)}let frame=frames.find(frame=>frame.time===time);const motion=ensureMotion(id,target);draft.activeMotions.set(id,motion.id);recordingBand=target.id;
  if(!frame){frame={time,motionId:motion.id};frames.push(frame);frames.sort((a,b)=>a.time-b.time)}return frame;
 }
 // Validate the complete edit before creating clips or writing any key attributes.
 function commitKeyChanges(changes){
  if(!changes.length){markActiveKey();return false}
  for(const change of changes){const existing=draft.tracks.get(change.id)?.find(frame=>frame.time===change.time),proposal={...existing,time:change.time,...change.patch};change.needed=effectDuration(proposal);const plan=recordingPlan(change.id,change.time,change.needed);change.createsClip=!plan.target;if(plan.error){reportStartError(plan.error);notify(plan.error);markActiveKey();return false}}
  historyTarget='sequence';sequenceHistory();
  for(const change of changes){const frame=recordAt(change.id,change.time,change.needed);for(const [key,value]of Object.entries(change.patch)){if(value===undefined)delete frame[key];else frame[key]=value}if(positionFrame(frame)&&!draft.bases.has(change.id)){const item=sequenceObjects(current()).find(item=>item.id===change.id);draft.bases.set(change.id,{x:item.x,y:item.y})}}
  persistDraft();
  if(changes.some(change=>change.createsClip))renderStarts(new Set(changes.filter(change=>change.createsClip).map(change=>change.id)));
  for(const change of changes)renderMarker(change.id,change.time,{syncSelection:false});
  reportStartError();setTime(draft.time,{snap:false});return true;
 }
 function renderStarts(objectIds=null){
  clipNameEdit?.finish(false);
  view.playbackEndDirty=true;
  view.castClips=draft.starts.filter(castClip);
  if(!desktop.matches)return;
  view.timelineHint.hidden=!unsupported&&!!rows.size&&!!draft.starts.length;view.timelineHint.textContent=unsupported?(!playlistSelected()?'プレイリストにフェーズ・グループを追加・選択してください。':'この対象はシーケンス編集に対応していません。'):rows.size?'行を選択し、プレイヘッド右の＋でクリップを追加してください。':'このフェーズには編集できるオブジェクトがありません。';
  growTimelineToClips();
  const previous=view.startButtons,next=new Map();
  for(const group of draft.starts){
   const row=rows.get(group.objectId),button=previous.get(group.id);
   if(row&&button&&button._motionClip===group&&button._motionRow===row&&button.parentNode===row.track)next.set(group.id,button);
  }
  for(const [id,node]of previous)if(!next.has(id))node.remove();
  view.startButtons=next;view.startControls=[];
  for(const group of draft.starts){const row=rows.get(group.objectId);if(!row)continue;
   // The event handlers retain this exact model record and row. Rebuild when either is replaced (e.g. history/phase restore).
   const retained=next.get(group.id);
   if(retained){view.startControls.push(retained);continue}
   const button=document.createElement('button');button.type='button';button.className='motion-start-handle motion-row-clip';button.dataset.startId=group.id;button._motionClip=group;button._motionRow=row;button.innerHTML='<span class="motion-clip-name"></span><span data-band-edge="left" aria-hidden="true"></span><span data-band-edge="right" aria-hidden="true"></span>';
   button.onpointerdown=event=>{if(!active||playback||pointerDrag||timeDrag||event.button!==0||event.isPrimary===false)return;event.preventDefault();event.stopPropagation();const additive=event.ctrlKey||event.metaKey||event.shiftKey,edge=event.target.dataset.bandEdge||'move';if(additive){selectRecordingBand(group,{inspect:true,additive:true});return}selectRecordingBand(group,{inspect:true,preserveSelection:selectedClips.has(group.id)});const bounds=row.track.getBoundingClientRect(),groups=draft.starts.filter(item=>selectedClips.has(item.id));timeDrag={pointerId:event.pointerId,surface:row.track,left:bounds.left,width:bounds.width,startX:event.clientX,startY:event.clientY,startTime:draft.time,owner:data,page:current(),moved:false,group,groups,edge,startScroll:view.horizontal.scrollLeft,applied:0,originalStart:group.time,originalEnd:group.end};for(const item of groups)view.startButtons.get(item.id)?.classList.add('motion-band-dragging');row.track.setPointerCapture(event.pointerId)};
   button.onclick=event=>{if(event.detail===0&&!playback&&!pointerDrag&&!timeDrag)selectRecordingBand(group,{inspect:true,additive:event.ctrlKey||event.metaKey||event.shiftKey})};

   row.track.append(button);view.startButtons.set(group.id,button);view.startControls.push(button);
  }
  rebuildRegions(objectIds);renderGroupForeign();

 }
 function rawPositionAt(item,time=draft?.time||0,value=draft){
  if(item.locked||item.sequenceExcluded===true)return {x:item.x,y:item.y};
  const base=value?.bases.get(item.id)||item;
  let before={time:0,x:base.x,y:base.y},after=null;
  for(const frame of value?.tracks.get(item.id)||[]){if(!Number.isFinite(frame.x)||!Number.isFinite(frame.y))continue;if(frame.time<=time)before=frame;else{after=frame;break}}
  if(!after)return {x:before.x,y:before.y};
  const motion=value.motions.get(item.id)?.find(motion=>motion.id===after.motionId),clip=value.starts.find(clip=>clip.id===motion?.startId),begin=Math.max(before.time,clip?.time??0);if(time<begin)return {x:before.x,y:before.y};
  let fraction=(time-begin)/(after.time-begin);
  if(!before.motionId||before.motionId===after.motionId){if(after.moveMethod==='in')fraction*=fraction;else if(after.moveMethod==='out')fraction=1-(1-fraction)*(1-fraction);else if(after.moveMethod==='in-out')fraction=fraction<.5?2*fraction*fraction:1-Math.pow(-2*fraction+2,2)/2}
  return {x:rounded(before.x+(after.x-before.x)*fraction),y:rounded(before.y+(after.y-before.y)*fraction)};
 }
 function followVisualAt(item,time=draft?.time||0,value=draft,evaluation=null){const {state,transform}=evaluation?evaluation.visual(item):{state:appearanceAt(item,time,value),transform:transformAt(item,time,value)},scale=state.scale*transform.scale;return {visible:state.visible&&state.opacity>.001&&scale>.001,width:(item.width||item.size||44)*scale,height:(item.height||item.width||44)*scale,rotation:(item.rotation||0)+transform.rotation}}
 function positionAt(item,time=draft?.time||0){if(!supportsCenterFollow(item)||!item.followTargetId)return rawPositionAt(item,time);if(view.connectionLookup?.get(item.id)!==item)view.connectionLookup=new Map(sequenceObjects(current()).map(item=>[item.id,item]));return followObjectPosition(item,view.connectionLookup,target=>rawPositionAt(target,time),createFollowPositionContext(view.connectionLookup,target=>followVisualAt(target,time)))}
 function paintPosition(id,position){
  const node=objects.get(id);if(!node)return;
  if(desktop.matches){const left=position.x+'%',top=position.y+'%';if(node.style.left!==left)node.style.left=left;if(node.style.top!==top)node.style.top=top;return}
  // Cache the logical content size once when mounting the preview. Independent
  // translate preserves the object's existing centering/rotation/scale transform.
  const width=Number(preview.dataset.motionPositionWidth),height=Number(preview.dataset.motionPositionHeight);
  const translation=position.x*width/100+'px '+position.y*height/100+'px';
  if(node.style.left!=='0px')node.style.left='0px';if(node.style.top!=='0px')node.style.top='0px';
  if(node.style.translate!==translation)node.style.translate=translation;
 }
 function createTimePaintEvaluation(){
  const positions=new Map(),visuals=new Map();
  return {
   position(item){if(!positions.has(item))positions.set(item,rawPositionAt(item));return positions.get(item)},
   visual(item){if(!visuals.has(item))visuals.set(item,{state:appearanceAt(item),transform:transformAt(item)});return visuals.get(item)}
  };
 }
 function paintConnections(moving=null,evaluation=null){
  if(!view.connectedFollowers?.length&&!view.connectedLines?.length){updateGhostFrames();return}
  const context=createFollowPositionContext(view.connectionLookup,item=>followVisualAt(item,draft.time,draft,evaluation)),resolve=target=>followObjectPosition(target,view.connectionLookup,item=>moving?.id===item.id?moving.position:evaluation?evaluation.position(item):rawPositionAt(item),context);
  for(const item of view.connectedFollowers||[])paintPosition(item.id,resolve(item));
  for(const item of view.connectedLines||[]){const node=objects.get(item.id),pose=segmentConnectionPose(item,view.connectionLookup,resolve);if(!node||!pose)continue;
   paintPosition(item.id,pose);const width=pose.width+'px';if(node.style.width!==width){node.style.width=width;renderSegmentVisual(node,{...item,...pose})}
   setControlFlag(node.style,'transform','translate(-50%,-50%) rotate('+pose.rotation+'deg)'+(node.dataset.motionScale==='1'?'':' scale('+node.dataset.motionScale+')'));
  }
  updateGhostFrames();
  return resolve;
 }
 function showPosition(position){for(const axis of ['x','y']){const px=String(Math.round(position[axis]*6.4));setControlFlag(view[axis],'value',px);setControlFlag(view[axis+'Range'],'value',px);setSequenceText(view[axis+'Value'],px)}}
 function appearanceAt(item,time=draft?.time||0,value=draft){
  if(item.locked||item.sequenceExcluded===true)return {visible:item.sequenceExcluded!==true&&item.visible!==false,scale:1,opacity:1};
  let frame=null;for(const key of value?.tracks.get(item.id)||[]){if(key.time>time)break;if(typeof key.visible==='boolean')frame=key}
  if(!frame)return {visible:item.visible!==false,scale:1,opacity:1};
  const effect=frame.appearance,type=effect?.type,duration=appearanceEffectDuration(frame),progress=duration?Math.max(0,Math.min(1,(time-frame.time)/duration)):1;
  const action=appearanceAction(type);return action?.sample&&action.supports(item)?action.sample(progress,frame):{visible:frame.visible,scale:1,opacity:1};
 }
 function visibleAt(item,time=draft?.time||0){return appearanceAt(item,time).visible}
 function selectedKeyRecords(){return [...selectedKeys.values()].filter(item=>draft.tracks.get(item.id)?.includes(item.frame))}
 function keyAppearance(frame){return frame.appearance?.type||(typeof frame.visible==='boolean'?(frame.visible?'show':'hide'):'mixed')}
 function setObjectPropertyName(item){
  setSequenceText(view.name,item.label||objectTitle(item));const track=rows.get(item.id)?.track;
  if(view.nameItem!==item||view.nameTrack!==track){view.nameItem=item;view.nameTrack=track;view.nameSource=layerObjectIcon(item);if(view.nameSource&&view.nameIcon.getAttribute('src')!==view.nameSource)view.nameIcon.setAttribute('src',view.nameSource)}
  setControlFlag(view.nameIcon,'hidden',!view.nameSource);
 }
 function updateSelectedKeyControls(keys,force,objectSelection=false){
  setControlFlag(view.nameIcon,'hidden',true);setSequenceText(view.name,keys.length+(objectSelection?'個のオブジェクト':'個のキーフレーム'));setControlFlag(view.root.querySelector('.motion-position-fields'),'hidden',true);
  const items=new Map(sequenceObjects(current()).map(item=>[item.id,item])),types=keys.map(key=>keyAppearance(key.frame)),type=types.every(value=>value===types[0])?types[0]:'mixed';
  updateAppearanceOptions(keys.map(key=>items.get(key.id)),true);setControlFlag(view.visible,'value',type);
  const effects=keys.filter(key=>appearanceEffectDuration(key.frame)>0),allTimed=effects.length===keys.length;
  setControlFlag(view.appearanceFields,'hidden',false);setControlFlag(view.appearanceDurationRow,'hidden',false);setControlFlag(view.appearanceDuration,'disabled',!allTimed||!!playback||!!pointerDrag||!!timeDrag);
  const durations=effects.map(key=>key.frame.appearance.duration),same=allTimed&&durations.every(value=>value===durations[0]),context=(objectSelection?'objects:':'keys:')+keys.map(key=>key.id+':'+key.frame.time).join('|');
  setControlFlag(view.appearanceDuration,'placeholder',!effects.length?'—':same?'':'混在');
  if(force||view.appearanceContext!==context||document.activeElement!==view.appearanceDuration)setControlFlag(view.appearanceDuration,'value',same?String(durations[0]/1000):'');
  view.appearanceContext=context;
 }
 function updateAppearanceControls(force=false){
  setSequenceText(view.timeLabel,groupContext?'時刻（フェーズ内・秒）':'時刻（秒）');
  const keys=selectedKeyRecords();if(keys.length>1){setControlFlag(view.timeInput.parentElement,'hidden',false);updateSelectedKeyControls(keys,force);return}
  const multiple=selectedObjects.size>1;
  setControlFlag(view.timeInput.parentElement,'hidden',multiple);setControlFlag(view.root.querySelector('.motion-position-fields'),'hidden',multiple);
  if(multiple){updateSelectedKeyControls(objectAppearanceRecords(),force,true);return}
  updateAppearanceOptions(pickedItem?[pickedItem]:[]);
  if(pickedItem)setObjectPropertyName(pickedItem);
  if(!pickedItem){setControlFlag(view.appearanceFields,'hidden',true);view.appearanceContext=null;return}
  const time=propertyTime();let frame=null,latest=null;for(const key of draft.tracks.get(picked)||[]){if(key.time>time)break;if(key.time===time)frame=key;if(typeof key.visible==='boolean')latest=key}
  const running=latest?.appearance&&time<latest.time+appearanceEffectDuration(latest)?latest:null,type=frame?.appearance?.type||running?.appearance?.type;
  setControlFlag(view.visible,'value',type||((typeof frame?.visible==='boolean'?frame.visible:visibleAt(pickedItem,time))?'show':'hide'));
  const timed=!!appearanceAction(type)?.duration;setControlFlag(view.appearanceFields,'hidden',false);setControlFlag(view.appearanceDurationRow,'hidden',false);setControlFlag(view.appearanceDuration,'placeholder',timed?'':'—');setControlFlag(view.appearanceDuration,'disabled',!timed||!!playback||!!pointerDrag||!!timeDrag);
  view.appearanceDefault=!frame?.appearance&&!running?.appearance;
  const group=frame?groupFor(frameMotion(picked,frame)):draft.starts.find(group=>group.id===recordingBand),initial=Math.max(appearanceDurationParameter.min,Math.min(appearanceDurationParameter.defaultValue,(group?.end||durationMs)-time));
  const context=picked+':'+time;
  if(force||view.appearanceContext!==context||document.activeElement!==view.appearanceDuration)setControlFlag(view.appearanceDuration,'value',timed?String((frame?.appearance?.duration||running?.appearance?.duration||initial)/1000):'');
  view.appearanceContext=context;
 }
 function installSequenceNumber(parent,key,label,unit,min,max,step,onCommit){
  const control=createPropertyNumberField({label,unit,rangeId:'motion'+key+'Range',numberId:'motion'+key+'Spin',valueId:'motion'+key+'Value',value:min,min,max,step,className:'field motion-sequence-number',linkLabel:true});parent.append(control.field);control.unitNode=control.label.lastChild;if(control.unitNode.nodeType!==Node.TEXT_NODE){control.unitNode=document.createTextNode('');control.label.append(control.unitNode)}
  const mirror=input=>{if(input.disabled)return;if(input===control.range)setControlFlag(control.number,'value',input.value);else if(input.value!=='')setControlFlag(control.range,'value',input.value);setSequenceText(control.value,input.value||'—')};
  control.range.addEventListener('input',()=>mirror(control.range));control.number.addEventListener('input',()=>mirror(control.number));
  const cancel=()=>{updateAppearanceControls(true);updateTransformControls(true);markActiveKey()};
  bindPropertyEditSession([control.range],{onInput:()=>{},onFinish:()=>{if(!control.range.disabled)onCommit()},onCancel:cancel,keyboard:true});
  bindPropertyTextCommit(control.number,{onCommit:()=>{if(!control.number.disabled)onCommit()},restoreOnEscape:()=>{cancel();return control.number.value}});return control;
 }
 function syncSequenceNumber(control){
  const input=control.number;setControlFlag(control.range,'disabled',input.disabled);for(const key of ['min','max','step'])setControlFlag(control.range,key,key==='max'&&control.rangeMaximum!==undefined?String(control.rangeMaximum):input[key]);setControlFlag(control.range,'value',input.value||input.min);setSequenceText(control.value,input.value||input.placeholder||'—');
 }
 function transformRecords(){
  const keys=selectedKeyRecords();if(keys.length)return keys;
  return [...selectedObjects].map(id=>{const frames=draft.tracks.get(id)||[],exact=frames.find(frame=>frame.time===draft.time),latest=frames.filter(frame=>frame.time<=draft.time&&frame.effects?.length).at(-1);return {id,frame:exact||{time:draft.time,...(latest?{effects:latest.effects}:{})}}});
 }
 function updateTransformControls(force=false){
  if(!view.effectType)return;const records=transformRecords(),items=new Map(sequenceObjects(current()).map(item=>[item.id,item])),blocked=!!playback||!!pointerDrag||!!timeDrag,types=records.map(record=>record.frame.effects?.[0]?.type||'none'),type=types.every(type=>type===types[0])?types[0]||'none':'mixed',action=transformActions[type],allEditable=records.length>0&&records.every(record=>transformSupported(items.get(record.id)));
  setControlFlag(view.effectType,'value',type);setControlFlag(view.effectType,'disabled',blocked||!allEditable);setControlFlag(view.effectType.querySelector('[value=mixed]'),'hidden',type!=='mixed');setControlFlag(view.effectType,'title',allEditable?'':'接続中の線の大きさと向きは接続先で決まります。');
  const effects=records.map(record=>record.frame.effects?.find(effect=>effect.type===type)),same=field=>effects.length&&effects.every(effect=>effect&&effect[field]===effects[0]?.[field]),disabled=blocked||!allEditable||!action;
  const label=action?.parameter||'設定値',unit=action?.unit||'';if(view.effectValueControl.label.firstChild.nodeValue!==label+'：')view.effectValueControl.label.firstChild.nodeValue=label+'：';if(view.effectValueControl.unitNode.nodeValue!==unit)view.effectValueControl.unitNode.nodeValue=unit;
  for(const control of [view.effectValueControl.range,view.effectValue]){for(const [key,value]of Object.entries({min:action?.min??0,max:action?.max??400,step:1}))setControlFlag(control,key,String(value));if(control.getAttribute('aria-label')!==label)control.setAttribute('aria-label',label)}
  setControlFlag(view.effectDuration,'min',String((action?.minimumDuration??100)/1000));
  for(const [input,field]of [[view.effectValue,'value'],[view.effectDuration,'duration']]){setControlFlag(input,'disabled',disabled);setControlFlag(input,'placeholder',!action?'—':same(field)?'':'混在');if(force||document.activeElement!==input||disabled)setControlFlag(input,'value',action&&same(field)?String(field==='duration'?effects[0][field]/1000:effects[0][field]):'')}
  const ends=records.map(({id,frame})=>{const clip=frameMotion(id,frame)?groupFor(frameMotion(id,frame)):recordingClipAt(id,frame.time);return (clip?.end??durationMs)-frame.time});view.effectDurationControl.rangeMaximum=Math.max((action?.minimumDuration??100)/1000,Math.min(60,...ends.map(end=>end/1000)));view.appearanceDurationControl.rangeMaximum=Math.max(.1,view.effectDurationControl.rangeMaximum);
  syncSequenceNumber(view.effectValueControl);syncSequenceNumber(view.effectDurationControl);syncSequenceNumber(view.appearanceDurationControl);
 }
 function changeTransform(kind='type'){
  if(!active||playback||pointerDrag||timeDrag||view.effectType.disabled||kind!=='type'&&(kind==='value'?view.effectValue:view.effectDuration).disabled)return;
  const type=view.effectType.value,action=transformActions[type],records=transformRecords(),items=new Map(sequenceObjects(current()).map(item=>[item.id,item])),changes=[];if(type!=='none'&&!action)return;
  for(const {id,frame:source}of records){if(!transformSupported(items.get(id)))return;const existing=draft.tracks.get(id)?.find(frame=>frame.time===source.time),old=existing?.effects?.[0]||source.effects?.[0];if(type==='none'&&!existing?.effects?.length||kind==='type'&&(old?.type||'none')===type||kind==='value'&&old?.value===Number(view.effectValue.value)||kind==='duration'&&old?.duration===Math.round(Number(view.effectDuration.value)*1000))continue;
   let group=existing?groupFor(frameMotion(id,existing)):recordingClipAt(id,source.time);const duration=kind==='type'?Math.max(action?.minimumDuration??100,Math.min(1000,(group?.end??source.time+1000)-source.time)):kind==='duration'?Math.round(Number(view.effectDuration.value)*1000):old?.duration,value=kind==='type'?action?.initial:kind==='value'?Number(view.effectValue.value):old?.value,effect=action?{type,value,duration,...(old?.type===type&&old.from!==undefined?{from:old.from}:{})}:null;
   const proposal={...existing,time:source.time};if(effect)proposal.effects=[effect];else delete proposal.effects;
   const needed=effectDuration(proposal),plan=recordingPlan(id,source.time,needed);if(plan.error){reportStartError(plan.error);notify(plan.error);markActiveKey();return}group=plan.clip;
   try{if(kind==='duration'&&view.effectDuration.value===''||kind==='value'&&view.effectValue.value==='')throw Error('設定値と所要時間を入力してください。');validateTransformEffects(proposal,group.end);if(!inBand(group,source.time)||source.time+needed>group.end||source.time<0||group.end>durationMs)throw Error('エフェクトがクリップ内に収まる所要時間を指定してください。')}catch(error){notify(error.message);markActiveKey();return}
   changes.push({id,time:source.time,patch:{effects:effect?[effect]:undefined}});
  }
  commitKeyChanges(changes);
 }
 function paintState(item,evaluation=null){
  if(!supportsCenterFollow(item)||!item.followTargetId)paintPosition(item.id,evaluation?evaluation.position(item):rawPositionAt(item));const node=objects.get(item.id);if(!node)return;
  const {state,transform}=evaluation?evaluation.visual(item):{state:appearanceAt(item),transform:transformAt(item)},ghost=!playback&&(selectedKeys.size?item.id===picked:selectedObjects.has(item.id))&&(!state.visible||state.opacity<=.001||state.scale*transform.scale<=.001),wasGhost=node.classList.contains('motion-object-ghost');
  if(ghost!==wasGhost){node.classList.toggle('motion-object-ghost',ghost);if(ghost){node.dataset.motionGhostTitle=node.getAttribute('title')||'';node.title='非表示中（編集用の確認表示）'}else{if(node.dataset.motionGhostTitle)node.title=node.dataset.motionGhostTitle;else node.removeAttribute('title');delete node.dataset.motionGhostTitle}}
  const display=ghost?(node.dataset.motionDisplay==='none'?'block':node.dataset.motionDisplay):state.visible?node.dataset.motionDisplay:'none';if(node.style.display!==display)node.style.setProperty('display',display,'important');
  const combined=state.scale*transform.scale,sampleScale=ghost&&combined<=.001?1:combined,scale=String(sampleScale),rotation=String(transform.rotation);if(node.dataset.motionScale!==scale||node.dataset.motionRotation!==rotation){node.style.transform=node.dataset.motionTransform+(transform.rotation?' rotate('+rotation+'deg)':'')+(sampleScale===1?'':' scale('+scale+')');node.dataset.motionScale=scale;node.dataset.motionRotation=rotation}
  const opacity=String(Math.round(state.opacity*10000)/10000);if(node.dataset.motionFade!==opacity){if(state.opacity===1){if(node.dataset.motionOpacityStyle)node.style.opacity=node.dataset.motionOpacityStyle;else node.style.removeProperty('opacity')}else node.style.opacity=String(Number(node.dataset.motionOpacity)*state.opacity);node.dataset.motionFade=opacity}
  updateGhostFrame(node);
 }
 function paintSelectedGhosts(){
  if(referenceSelection){referenceSelection.node.style.setProperty('display',playback?'none':'block','important');referenceSelection.caption.hidden=!!playback;}
  for(const item of sequenceObjects(current())){const node=objects.get(item.id);if(node&&(selectedObjects.has(item.id)||node.classList.contains('motion-object-ghost')))paintState(item)}paintConnections();
 }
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
  const time=Math.round(draft.time/stepMs)*stepMs,items=new Map(sequenceObjects(current()).map(item=>[item.id,item]));
  return [...selectedObjects].map(id=>{let exact=null,latest=null;for(const frame of draft.tracks.get(id)||[]){if(frame.time>time)break;if(frame.time===time)exact=frame;if(typeof frame.visible==='boolean')latest=frame}const running=latest?.appearance&&time<latest.time+appearanceEffectDuration(latest)?latest.appearance:null;return {id,frame:exact&&typeof exact.visible==='boolean'?exact:{...exact,time,visible:visibleAt(items.get(id),time),...(running?{appearance:running}:{})}}});
 }
 function changeAppearanceRecords(records,durationOnly=false,createKeys=false){
  const action=view.visible.value,input=view.appearanceDuration.value,explicit=input!==''&&Number.isFinite(Number(input)),duration=readAppearanceDuration(view.appearanceDuration);
  const items=new Map(sequenceObjects(current()).map(item=>[item.id,item])),changes=[];
  for(const {id,frame}of records){
   const type=durationOnly?frame.appearance?.type:action,definition=appearanceAction(type),timed=!!definition?.duration;
   if(!definition||!definition.supports(items.get(id)))return;
   const nextDuration=timed?(durationOnly?duration:explicit?duration:appearanceEffectDuration(frame)||defaultEffectDuration(type)):0;
   if(keyAppearance(frame)===type&&(!timed||frame.appearance?.duration===nextDuration))continue;
   const existing=draft.tracks.get(id)?.find(key=>key.time===frame.time);
   let group=existing?groupFor(frameMotion(id,existing)):createKeys?draft.starts.find(clip=>clip.objectId===id&&inBand(clip,frame.time)):groupFor(frameMotion(id,frame));
   if(createKeys){const plan=recordingPlan(id,frame.time,nextDuration);if(plan.error){reportStartError(plan.error);notify(plan.error);updateAppearanceControls(true);return}group=plan.clip;}
   if(!group||timed&&(durationOnly&&!explicit||!validAppearanceDuration(definition,nextDuration,frame.time,group.end))||!inBand(group,frame.time+nextDuration)){const message='選択した対象のエフェクトがクリップ内に収まる所要時間を指定してください。';reportStartError(message);notify(message);updateAppearanceControls(true);return}
   changes.push({id,time:frame.time,patch:{visible:definition.visible,appearance:timed?{type,duration:nextDuration}:undefined}});
  }
  commitKeyChanges(changes);updateAppearanceControls(true);
 }
 function changeVisibility(event){
  if(!active||!pickedItem||playback||pointerDrag||timeDrag||event?.target===view.appearanceDuration&&view.appearanceDuration.disabled)return;
  const keys=selectedKeyRecords();if(keys.length){changeAppearanceRecords(keys,event?.target===view.appearanceDuration);return}
  if(selectedObjects.size>1){changeAppearanceRecords(objectAppearanceRecords(),event?.target===view.appearanceDuration,true);return}
  changeAppearanceRecords(objectAppearanceRecords(),event?.target===view.appearanceDuration,true);
 }
 function moveMethodRecords(){
  const keys=selectedKeyRecords();if(keys.length)return keys;
  return [...selectedObjects].map(id=>({id,frame:draft.tracks.get(id)?.find(frame=>frame.time===draft.time)||{time:draft.time}}));
 }
 function changeMoveMethod(){
  if(!active||view.moveMethod.disabled||playback||pointerDrag||timeDrag)return;
  const method=view.moveMethod.value,records=moveMethodRecords(),changes=[];if(!['linear','in','out','in-out'].includes(method))return;
  for(const {id,frame}of records){const item=sequenceObjects(current()).find(item=>item.id===id);if(positionPasteTarget(id).error)return;if((frame.moveMethod||'linear')===method)continue;const point=positionFrame(frame)?{x:frame.x,y:frame.y}:positionAt(item,frame.time);changes.push({id,time:frame.time,patch:{x:point.x,y:point.y,moveMethod:method==='linear'?undefined:method}})}
  commitKeyChanges(changes);
 }
 function moveKeyRecords(gesture,proposal){
  for(const item of proposal.records){item.frame.time=item.time;item.frame.motionId=ensureMotion(item.id,item.group).id}
  for(const id of new Set(proposal.records.map(item=>item.id)))draft.tracks.get(id).sort((a,b)=>a.time-b.time);
  draft.activeMotions.set(gesture.id,gesture.frame.motionId);recordingBand=groupFor(frameMotion(gesture.id,gesture.frame))?.id||null;
  persistDraft();for(const item of proposal.records)rows.get(item.id).markers.delete(item.originalTime);
  for(const item of proposal.records){rows.get(item.id).markers.set(item.time,item.key);describeMarker(item.key,rows.get(item.id),item.time)}setTime(proposal.time,{snap:false});
 }
 function changeKeyTime(){
  if(!active||!pickedItem||!activeKey||playback||pointerDrag||timeDrag)return;
  const frame=primaryKey()?.frame||draft.tracks.get(picked)?.find(item=>item.time===draft.time),value=view.timeInput.value,next=Math.round(Number(value)*1000/stepMs)*stepMs;
  if(!frame)return;if(value===''||!Number.isFinite(next)||next<0||next>durationMs){notify('0～300秒の時刻を指定してください。');setTime(draft.time,{snap:false});return}if(next===frame.time)return;
  const entries=selectedKeys.has(frame)?[...selectedKeys.values()]:[{id:picked,frame,key:activeKey}],keys=entries.map(item=>({...item,originalTime:item.frame.time})),gesture={id:picked,frame,keys,originalTime:frame.time,targetTime:next},proposal=keyMoveProposal(gesture);
  if(!proposal.valid){reportStartError(proposal.reason);notify(proposal.reason);setTime(draft.time,{snap:false});return}moveKeyRecords(gesture,proposal);
 }
 function handleTimelineArrow(event){
  if(!['ArrowLeft','ArrowRight'].includes(event.key)||event.ctrlKey||event.metaKey||event.altKey||event.isComposing||event.target.closest?.('[role="menu"],dialog,[role="separator"]'))return false;
  if(unsupported||playback||pointerDrag||timeDrag||timelineResize)return false;
  event.preventDefault();event.stopImmediatePropagation();const delta=event.key==='ArrowLeft'?-stepMs:stepMs,keys=selectedKeyRecords(),clips=selectedClipRecords();
  if(keys.length){
   const primary=keys.at(-1),gesture={id:primary.id,frame:primary.frame,keys:keys.map(key=>({...key,originalTime:key.frame.time})),originalTime:primary.frame.time,targetTime:primary.frame.time+delta},proposal=keyMoveProposal(gesture);
   if(!proposal.valid){reportStartError(proposal.reason);notify(proposal.reason);return true}
   setHistoryTarget('sequence');sequenceHistory();reportStartError();moveKeyRecords(gesture,proposal);
  }else if(clips.length){
   const primary=clips.find(clip=>clip.id===selectedBand)||clips[0],time=(inBand(primary,draft.time)?draft.time:primary.time)+delta;
   sequenceHistory();reportStartError();if(!moveClipSet(clips,delta)){const reason=view.startError.textContent||'クリップが範囲外になるか、ほかのクリップやキーと重なるため移動できません。';reportStartError(reason);notify(reason);return true}
   historyTarget='sequence';persistDraft();updateStartViews(time,new Set(clips.map(clip=>clip.objectId)));
  }else if(groupContext)seekGroupTime(groupTime()+delta);else setTime(draft.time+delta);
  followPlaybackTime();return true;
 }
 function canEditPosition(){return !!pickedItem&&!(supportsCenterFollow(pickedItem)&&pickedItem.followTargetId)&&!(pickedItem.type==='segment'&&(pickedItem.lineConnections?.start||pickedItem.lineConnections?.end))}
 function changePositionProperty(axis){
  if(!active||!canEditPosition()||selectedKeys.size>1||playback||pointerDrag||timeDrag)return;
  const time=propertyTime(),input=view[axis],value=input.value,next=Number(value),position=positionAt(pickedItem,time);
  if(value===''||!Number.isFinite(next)||next<0||next>640){notify('位置は0～640 pxで指定してください。');showPosition(position);return}
  if(Math.round(next)===Math.round(position[axis]*6.4))return;const snappedPosition=positionAt(pickedItem,time),clipCount=draft.starts.length,frame=recordAt(picked,time);if(!frame){showPosition(snappedPosition);return}
  Object.assign(frame,snappedPosition,{[axis]:Math.round(next)/6.4});if(!draft.bases.has(picked))draft.bases.set(picked,{x:pickedItem.x,y:pickedItem.y});
  persistDraft();if(draft.starts.length!==clipCount)renderStarts(new Set([picked]));reportStartError();renderMarker(picked,time,{syncSelection:false});setTime(draft.time,{snap:false});
 }
 function previewCoordinate(axis,input){
  if(!active||input.disabled||!canEditPosition()||playback||pointerDrag||timeDrag)return;
  const value=Number(input.value);if(!Number.isFinite(value))return;
  if(!coordinateGesture)coordinateGesture={axis,item:pickedItem,board:data,page:current(),time:propertyTime(),before:positionAt(pickedItem,propertyTime())};
  const gesture=coordinateGesture;if(gesture.axis!==axis||gesture.item!==pickedItem||gesture.board!==data||gesture.page!==current()||gesture.time!==propertyTime()){cancelCoordinatePreview();return}
  const position={...gesture.before,[axis]:Math.max(0,Math.min(640,Math.round(value)))/6.4};previewMovingObject(gesture,position);
 }
 function finishCoordinatePreview(){
  const gesture=coordinateGesture;if(!gesture)return;coordinateGesture=null;
  if(active&&gesture.board===data&&gesture.page===current()&&gesture.item===pickedItem&&gesture.time===propertyTime()){if(Number(view[gesture.axis].value)===Math.round(gesture.before[gesture.axis]*6.4)){paintState(gesture.item);paintConnections();showPosition(positionAt(pickedItem,propertyTime()))}else changePositionProperty(gesture.axis)}
 }
 function cancelCoordinatePreview(){
  const gesture=coordinateGesture;coordinateGesture=null;if(!gesture||!active||gesture.board!==data||gesture.page!==current())return;
  paintState(gesture.item);paintConnections();if(pickedItem)showPosition(positionAt(pickedItem,propertyTime()));
 }
 function deleteKey(){
  if(!active||playback||pointerDrag||timeDrag)return;closeSequenceMenu();
  const targets=[...selectedKeys.values()].filter(item=>draft.tracks.get(item.id)?.includes(item.frame));
  if(!targets.length){const frame=draft.tracks.get(picked)?.find(frame=>frame.time===draft.time);if(frame)targets.push({id:picked,frame})}if(!targets.length)return;
  for(const {id,frame}of targets){const frames=draft.tracks.get(id),index=frames.indexOf(frame);if(index<0)continue;frames.splice(index,1);if(!frames.length){draft.tracks.delete(id);draft.bases.delete(id)}else releaseUnusedBase(draft,id)}
  persistDraft();for(const {id,frame}of targets){rows.get(id)?.markers.get(frame.time)?.remove();rows.get(id)?.markers.delete(frame.time)}
  clearKeySelection();activeKey=null;setTime(draft.time,{snap:false});
 }
 const keySettingFields=Object.freeze({position:['x','y','moveMethod'],display:['visible','appearance'],effect:['effects']});
 function keySettingRemovalError(kind,targets=selectedKeyRecords()){
  if(!targets.length)return 'キーを選択してください。';
  for(const {id,frame}of targets){
   const item=sequenceObjects(current()).find(item=>item.id===id);if(!item||item.locked)return '編集できない対象が含まれています。';
   if(kind==='position'&&positionPasteTarget(id).error)return positionPasteTarget(id).error;
   if(kind==='effect'&&!transformSupported(item))return 'このオブジェクトではエフェクトを設定できません。';
   const present=kind==='position'?positionFrame(frame)||frame.moveMethod!==undefined:kind==='display'?typeof frame.visible==='boolean'||!!frame.appearance:!!frame.effects?.length;
   if(!present)return '選択したすべてのキーに、この設定が記録されている場合に削除できます。';
  }return '';
 }
 function deleteKeySetting(kind){
  if(!active||playback||pointerDrag||timeDrag||!keySettingFields[kind])return;const targets=selectedKeyRecords(),error=keySettingRemovalError(kind,targets);if(error){notify(error);return}
  setHistoryTarget('sequence');sequenceHistory();
  for(const {id,frame}of targets){
   for(const field of keySettingFields[kind])delete frame[field];
   if(!positionFrame(frame)&&typeof frame.visible!=='boolean'&&!frame.appearance&&!frame.effects?.length){
    const frames=draft.tracks.get(id);frames.splice(frames.indexOf(frame),1);if(!frames.length)draft.tracks.delete(id);
   }
   releaseUnusedBase(draft,id);
  }
  persistDraft();for(const {id,frame,key}of targets){if(draft.tracks.get(id)?.includes(frame))describeMarker(key,rows.get(id),frame.time);else{selectedKeys.delete(frame);key.classList.remove('motion-key-selected');key.remove();rows.get(id)?.markers.delete(frame.time)}}
  if(keyAnchor&&!selectedKeys.has(keyAnchor.frame))keyAnchor=primaryKey();
  if(selectedKeys.size)syncKeySelection();else selectObject(picked,{objectIds:new Set(selectedObjects)});
  setTime(draft.time,{snap:false});
 }
 function setSequenceText(node,value){const text=String(value),first=node.firstChild;if(first?.nodeType===Node.TEXT_NODE&&node.childNodes.length===1){if(first.nodeValue!==text)first.nodeValue=text}else if(node.textContent!==text)node.textContent=text}
 function setControlFlag(node,property,value){if(node[property]!==value)node[property]=value}
 function markActiveKey(playbackTick=false){
  if(!desktop.matches)return;
  if(view?.buildingTracks)return;
  if(view.moveMethod){const records=moveMethodRecords(),values=records.map(key=>key.frame.moveMethod||'linear');setControlFlag(view.moveMethod,'value',values.length&&values.every(value=>value===values[0])?values[0]:'mixed');setControlFlag(view.moveMethod,'disabled',!records.length||records.some(key=>!!positionPasteTarget(key.id).error)||!!playback||!!pointerDrag||!!timeDrag)}
  const selected=primaryKey(),next=selected?.key||rows.get(picked)?.markers.get(draft.time)||null;
  if(view.timeInput.value!==seconds(propertyTime()))view.timeInput.value=seconds(propertyTime());
  if(activeKey!==next){activeKey?.setAttribute('aria-pressed','false');next?.setAttribute('aria-pressed','true');activeKey=next}
  if(!playbackTick){updateTimelineZoomControls();updateBandProperties()}updateAppearanceControls();updateTransformControls();const blocked=unsupported||!!playback||!!pointerDrag||!!timeDrag;setControlFlag(view.visible,'disabled',!pickedItem||blocked);setControlFlag(view.timeInput,'disabled',!next||blocked||selectedObjects.size>1&&!selectedKeys.size);for(const control of [view.x,view.y,view.xRange,view.yRange])setControlFlag(control,'disabled',blocked||!canEditPosition()||selectedKeys.size>1);if(!playbackTick)for(const control of view.startControls){const disabled=blocked;if(control.disabled!==disabled)control.disabled=disabled;}updateClipSelection();
 }
 function playbackButtonMarkup(paused){return '<svg viewBox="0 0 20 20" aria-hidden="true">'+(paused?'<path d="M5 3h4v14H5zM12 3h4v14h-4z"/>':'<path d="M5 3l12 7-12 7z"/>')+'</svg>'}
 function closeSequenceMenu(){if(sequenceMenu){for(const entry of sequenceMenu._submenuHover?.items||[])entry.close();setMenuOpen(sequenceMenu,false);if(sequenceMenu._submenuHover)sequenceMenu._submenuHover.items.length=0}menuOwner=menuPage=null}
 function openSequenceMenu(event,target,kind){
  if(target.classList.contains('motion-group-foreign')){const span=groupContext?.spans.find(span=>span.id===target.dataset.groupPhase),clip=span?.value.starts.find(clip=>clip.id===target.dataset.groupClip),item=span?.items.find(item=>item.id===target.dataset.groupObject),frame=target.dataset.groupTime===undefined?null:span?.value.tracks.get(item?.id)?.find(frame=>frame.time===Number(target.dataset.groupTime));if(span&&clip)foreignGroupAction(event,{span,item},clip,frame,true);return}
  event.preventDefault();event.stopImmediatePropagation();if(!active||playback||pointerDrag||timeDrag)return;
  closeSequenceMenu();document.dispatchEvent(new CustomEvent('menu-context-changing',{detail:{source:'sequence'}}));closeObjectContextMenu();closeColorPopovers();
  let clip=null,keyId=null,keyFrame=null;
  if(kind==='key'){
   const id=target.dataset.objectId||target.closest('.motion-track-row').dataset.id,frame=draft.tracks.get(id)?.find(item=>item.time===Number(target.dataset.time));if(!frame)return;keyId=id;keyFrame=frame;
   if(!selectedKeys.has(frame)){clearKeySelection();pickKey(id,frame,target)}syncKeySelection();
  }else{clip=draft.starts.find(item=>item.id===target.dataset.startId);if(!clip)return;selectRecordingBand(clip,{inspect:true,preserveSelection:selectedClips.has(clip.id)})}
  menuOwner=data;menuPage=current();sequenceMenu.replaceChildren();sequenceMenu._opener=target;sequenceMenu.setAttribute('aria-label',kind==='key'?'キーフレームの操作':'クリップの操作');
  if(kind==='key'){
   const sourceItem=sequenceObjects(current()).find(item=>item.id===keyId),sourcePosition=sourceItem?positionAt(sourceItem,keyFrame.time):null,single=selectedKeyRecords().length===1,layout=keyLayoutPosition(keyId,keyFrame);
   appendSequenceMenuSection('copy',[
    sequenceMenuAction('copy-position','位置をコピー',()=>{copiedPosition={x:sourcePosition.x,y:sourcePosition.y};notify('選択したキーの座標をコピーしました。')},{reason:!sourcePosition?'対象の位置を取得できません。':'',title:'選択したキーの座標だけをコピーします。'}),
    sequenceMenuAction('paste-position','位置を貼り付け',()=>pasteKeyPosition(keyId,keyFrame),{reason:!copiedPosition?'先に位置をコピーしてください。':!single?'位置の貼り付けはキーを1個だけ選択してください。':layout.error,title:'選択したキーの座標だけを変更します。'})
   ]);
   const alignment=[sequenceMenuAction('align-layout','レイアウトの位置',()=>alignKeyToLayout(keyId,keyFrame),{reason:!single?'位置合わせはキーを1個だけ選択してください。':layout.error,title:'選択したキーの座標だけをレイアウトからコピーします。'})];
   const unit=groupContext?.units.find(unit=>unit.refs.some(ref=>ref.span.id===data.pageSequenceIds[data.page]&&ref.item.id===keyId));
   for(const edge of ['start','end']){const plan=groupContext?groupPositionHandoff(unit,edge,keyId):null,reason=!groupContext?'グループ全体の編集中のみ使えます。':!single?'位置合わせはキーを1個だけ選択してください。':plan.error||(plan.frame!==keyFrame?(edge==='start'?'最初の位置キーでのみ使えます。':'最後の位置キーでのみ使えます。'):null);alignment.push(sequenceMenuAction('align-'+edge,edge==='start'?'前フェーズの終了位置':'次フェーズの開始位置',()=>alignGroupPosition(unit,edge,keyFrame),{reason,title:plan?.label||''}))}
   sequenceMenu.append(createMenuSeparator());
   sequenceSubmenu('align-position','位置合わせ',alignment).dataset.menuSection='edit';
   const removal=[['position','位置'],['display','表示'],['effect','エフェクト']].map(([kind,label])=>sequenceMenuAction('remove-'+kind,label,()=>deleteKeySetting(kind),{reason:keySettingRemovalError(kind),title:kind==='position'?'位置と移動方法の指定を削除します。前の位置キーからの補間に従います。':'このキーの指定を削除し、前のキーの状態を引き継ぎます。前の指定がなければレイアウトの状態を使います。'}));
   sequenceSubmenu('remove-settings','設定を削除',removal).dataset.menuSection='edit';
  }else{
   const clips=selectedClipRecords(),same=clips.length>1&&!!clips[0].clipGroupId&&clips.every(item=>item.clipGroupId===clips[0].clipGroupId);
   appendSequenceMenuSection('edit',[sequenceMenuAction('rename','名前の変更',renameClip,{reason:clips.length!==1?'クリップを1個だけ選択してください。':'',shortcut:'F2'})]);
   appendSequenceMenuSection('organize',[
    sequenceMenuAction('group','グループ化',()=>groupClips(),{reason:clips.length<2?'クリップを2個以上選択してください。':same?'すでに同じグループです。':'',shortcut:'Ctrl+G'}),
    sequenceMenuAction('ungroup','グループ解除',()=>groupClips(true),{reason:!clips.some(item=>item.clipGroupId)?'グループ化されたクリップが選択されていません。':'',shortcut:'Ctrl+Shift+G'})
   ]);
  }
  appendSequenceMenuSection('delete',[sequenceMenuAction('delete',kind==='key'?'キーを削除':'削除',kind==='key'?deleteKey:deleteBand,{shortcut:'Delete',destructive:true})]);
  addPhoneMenuClose(sequenceMenu,closeSequenceMenu);
  setMenuOpen(sequenceMenu,true);sequenceMenu.style.left=Math.max(8,Math.min(event.clientX,innerWidth-sequenceMenu.offsetWidth-8))+'px';sequenceMenu.style.top=Math.max(8,Math.min(event.clientY,innerHeight-sequenceMenu.offsetHeight-8))+'px';

 }
 function openCanvasKeyMenu(event){
  event.preventDefault();if(!desktop.matches||!active||unsupported||playback||pointerDrag||timeDrag)return;
  const node=event.target.closest('[data-motion-object-id]'),id=node?.dataset.motionObjectId;
  if(!id||!sequenceObjects(current()).some(item=>item.id===id))return;
  event.stopImmediatePropagation();closeSequenceMenu();document.dispatchEvent(new CustomEvent('menu-context-changing',{detail:{source:'sequence'}}));closeObjectContextMenu();closeColorPopovers();
  if(rows.has(id))selectObject(id);
  menuOwner=data;menuPage=current();sequenceMenu.replaceChildren();sequenceMenu._opener=node;sequenceMenu.setAttribute('aria-label','オブジェクトのキーフレーム');
  const frames=(draft.tracks.get(id)||[]).slice().sort((a,b)=>a.time-b.time);
  if(!frames.length||!rows.has(id))sequenceMenu.append(sequenceMenuAction('keyframes','キーフレーム',()=>{},{reason:'現在のフェーズに選択できるキーフレームがありません。'}));
  else sequenceSubmenu('keyframes','キーフレーム',frames.map(frame=>sequenceMenuAction('select-key-'+frame.time,seconds(frame.time)+'秒　'+keyRecordedContent(frame).replace(/^記録内容：/,''),()=>{
   const unit=groupContext?.units.find(unit=>unit.refs.some(ref=>ref.span.index===data.page&&ref.item.id===id));
   if(unit?.typeGroup&&groupRecord().collapsedTypes?.includes(unit.typeGroup))toggleGroupType(unit.typeGroup);
   const key=rows.get(id)?.markers.get(frame.time);if(!key)return;
   selectKeyInput(id,frame,key,{ctrlKey:false,metaKey:false,shiftKey:false});revealTimelineObject(id);followPlaybackTime();key.focus({preventScroll:true});
  })));
  setMenuOpen(sequenceMenu,true,{trigger:node});sequenceMenu.style.left=Math.max(8,Math.min(event.clientX,innerWidth-sequenceMenu.offsetWidth-8))+'px';sequenceMenu.style.top=Math.max(8,Math.min(event.clientY,innerHeight-sequenceMenu.offsetHeight-8))+'px';
 }
 function installSequenceMenu(){
  sequenceMenu=document.createElement('div');sequenceMenu.id='motionContextMenu';sequenceMenu.className='object-context-menu';sequenceMenu.setAttribute('role','menu');setMenuOpen(sequenceMenu,false);document.body.append(sequenceMenu);
  bindMenuOutsideDismiss({menu:sequenceMenu,onDismiss:closeSequenceMenu,eventRoot:window,closeOnScroll:'user'});
  view.root.addEventListener('contextmenu',event=>{
   const label=event.target.closest('.motion-track-label');if(groupContext||!label||playback||pointerDrag||timeDrag)return;
   const id=event.target.closest('[data-member-id]')?.dataset.memberId||label.closest('.motion-track-row')?.dataset.id;
   if(!sequenceObjects(current()).some(item=>item.id===id))return;
   event.preventDefault();event.stopImmediatePropagation();closeSequenceMenu();
   sequenceMenu.replaceChildren();sequenceMenu.setAttribute('aria-label','オブジェクト行の操作');appendRowPositionActions(id);appendRowOrganizationActions(null,event);
   addPhoneMenuClose(sequenceMenu,closeSequenceMenu);setMenuOpen(sequenceMenu,true,{trigger:label});
   sequenceMenu.style.left=Math.max(8,Math.min(event.clientX,innerWidth-sequenceMenu.offsetWidth-8))+'px';sequenceMenu.style.top=Math.max(8,Math.min(event.clientY,innerHeight-sequenceMenu.offsetHeight-8))+'px';
  },true);
  view.root.addEventListener('contextmenu',event=>{let target=event.target.closest('.motion-keyframe,.motion-row-clip');if(!target&&event.target.closest('.motion-playhead-line,.motion-range-edge'))target=keyAtPointer(event)||document.elementsFromPoint(event.clientX,event.clientY).map(node=>node.closest?.('.motion-row-clip')).find(Boolean);if(target)openSequenceMenu(event,target,target.matches('.motion-keyframe')?'key':'clip');else openTimeRangeMenu(event)},true);
  view.root.addEventListener('keydown',event=>{if(event.key!=='ContextMenu'&&!(event.shiftKey&&event.key==='F10'))return;const target=event.target.closest('.motion-keyframe,.motion-row-clip');if(!target)return;const r=target.getBoundingClientRect();openSequenceMenu({clientX:r.left+r.width/2,clientY:r.bottom,preventDefault:()=>event.preventDefault(),stopImmediatePropagation:()=>event.stopImmediatePropagation()},target,target.matches('.motion-keyframe')?'key':'clip')});
 }
 function pausePlayback(){
  if(!playback)return;
  playback=null;syncPlaylistPlayback();if(animationFrame)cancelAnimationFrame(animationFrame);animationFrame=0;
  view.play.innerHTML=playbackButtonMarkup(false);view.play.title='再生';view.play.setAttribute('aria-label','再生');view.play.setAttribute('aria-pressed','false');view.preview.inert=!desktop.matches;view.root.classList.remove('motion-playing');
  paintSelectedGhosts();markActiveKey();
 }
 // Playback duration is a data property, independent of whether editor rows exist.
 function sequenceEnd(){const ids=new Set(sequenceObjects(current()).filter(item=>sequenceTarget(item)&&!item.locked).map(item=>item.id));return Math.max(0,...draft.starts.filter(clip=>castClip(clip)||ids.has(clip.objectId)).map(clip=>clip.end))}
 function invalidatePlaybackRange(){playbackRangeRevision++;playbackRangeCache=null;if(view)view.playbackEndDirty=true}
 function playbackRange(){
  const scope=view.scope.value,group=scope==='group'?playlistCurrentGroup():null,phase=scope==='phase'?data.page:null,key=playbackRangeRevision+':'+scope+':'+group+':'+phase;
  if(playbackRangeCache?.owner===data&&playbackRangeCache.key===key)return playbackRangeCache.range;
  const range=buildPlaybackRange();playbackRangeCache={owner:data,key,range};return range;
 }
 function buildPlaybackRange(){
  if(view.scope.value==='phase')return [{id:data.pageSequenceIds[data.page],index:data.page,end:unsupported?0:sequenceEnd()}];
  const ids=view.scope.value==='group'?groupMembers(playlistCurrentGroup()?.slice(6)):playlistIds();
  return ids.map(id=>{const index=data.pageSequenceIds.indexOf(id),items=sequenceObjects(data.pages[index]||[]),ids=new Set(items.filter(item=>sequenceTarget(item)&&!item.locked).map(item=>item.id));const value=drafts.get(id)||storedSequences.get(id);return {id,index,end:data.pageBoardShapes[index]==='image4'?0:Math.max(0,...(value?.starts||[]).filter(clip=>castClip(clip)||ids.has(clip.objectId)).map(clip=>clip.end))}}).filter(entry=>entry.end>0);
 }
 function syncPlaybackPosition(range=playback?.range||playbackRange()){
  if(!playback){const group=playlistCurrentGroup();setControlFlag(view.scope.querySelector('[value=group]'),'disabled',!group);if(!group&&view.scope.value==='group'){view.scope.value='phase';range=playbackRange()}}
  const at=range.findIndex(entry=>entry.index===data.page),offset=range.slice(0,Math.max(0,at)).reduce((sum,entry)=>sum+entry.end,0),total=range.reduce((sum,entry)=>sum+entry.end,0),value=at<0?0:offset+Math.min(draft.time,range[at].end);
  if(view.seekBoundaryRange!==range){view.seekBoundaryRange=range;let end=0;const boundaries=view.scope.value!=='phase'&&total?range.slice(0,-1).map(entry=>(end+=entry.end)/total):[],signature=boundaries.join(',');
  if(view.seekBoundarySignature!==signature){view.seekBoundarySignature=signature;view.seekBoundaries.replaceChildren(...boundaries.map(position=>{const mark=document.createElement('span');mark.className='motion-seek-boundary';mark.style.left=position*100+'%';return mark}))}}
  // textContentで子ノードを作り直すと祖先の:has()判定が全タイムラインへ波及する。時刻は既存Textを更新する。
  if(view.seek.max!==String(total))view.seek.max=String(total);if(view.seek.value!==String(value))view.seek.value=String(value);if(view.seek.disabled!==(!total||unsupported))view.seek.disabled=!total||unsupported;const elapsedText=seconds(draft.time)+' / '+((view.playbackEnd||0)/1000).toFixed(1)+' 秒';if(view.elapsed.firstChild?.nodeType===Node.TEXT_NODE){if(view.elapsed.firstChild.nodeValue!==elapsedText)view.elapsed.firstChild.nodeValue=elapsedText}else view.elapsed.textContent=elapsedText;
 }
 function visitPlaybackPhase(entry,time){
  const phaseChanged=data.page!==entry.index||!!data.activePhaseGroup;
  pausePlayback();if(groupContext){if(groupContext.spans.some(span=>span.id===entry.id)){activateGroupPhase(entry.id,time,{editing:false});return}choosePlaylistPhase(entry.id);refresh()}if(data.page!==entry.index||data.activePhaseGroup){skipPhaseRestore=true;try{selectPhase(entry.index);refresh()}finally{skipPhaseRestore=false}}
  setTime(time,{snap:false});if(phaseChanged&&!groupContext)syncTimelineScroll(0);
 }
 function seekPlayback(value){
  clearKeysForTime();
  const range=playbackRange();let remaining=Number(value);for(let i=0;i<range.length;i++){const entry=range[i];if(remaining<=entry.end||i===range.length-1){visitPlaybackPhase(entry,Math.min(entry.end,remaining));followPlaybackTime();return}remaining-=entry.end}
 }
 function play(rangeOverride){
  closeSequenceMenu();
  if(!active||!available())return;
  if(playback){pausePlayback();return}
  finishScrub(null);finishMove(null,true);clearKeysForTime();
  const range=Array.isArray(rangeOverride)?rangeOverride:playbackRange(),at=range.findIndex(entry=>entry.index===data.page),endTime=range[at]?.end||0;if(!endTime){if(!range.length)return;const ids=view.scope.value==='group'?groupMembers(playlistCurrentGroup()?.slice(6)):playlistIds(),current=ids.indexOf(data.pageSequenceIds[data.page]),next=range.find(entry=>ids.indexOf(entry.id)>current)||range[0];visitPlaybackPhase(next,0);play(range);return}
  if(draft.time>=endTime)setTime(0);
  const session={owner:data,page:current(),range,at,endTime,startTime:draft.time,startedAt:performance.now(),rate:playbackRate,items:sequenceObjects(current()).filter(item=>!item.locked&&draft.tracks.has(item.id)&&objects.has(item.id))};
  playback=session;closePlaylistMenu();syncPlaylistPlayback();view.play.innerHTML=playbackButtonMarkup(true);view.play.title='一時停止';view.play.setAttribute('aria-label','一時停止');view.play.setAttribute('aria-pressed','true');view.preview.inert=true;view.root.classList.add('motion-playing');
  paintSelectedGhosts();markActiveKey();
  const tick=now=>{
   animationFrame=0;if(playback!==session)return;
   if(!active||data!==session.owner||current()!==session.page||document.hidden){pausePlayback();return}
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
 function updateTimelineZoomControls(){
  if(!view?.timelineZoomOut)return;const blocked=unsupported||!!pointerDrag||!!timeDrag||!!timelineResize,zoom=pixelsPerSecond/100;
  for(const [node,disabled,action]of [[view.timelineZoomOut,blocked||zoom===timelineZoomLevels[0],'縮小'],[view.timelineZoomIn,blocked||zoom===timelineZoomLevels.at(-1),'拡大']]){if(node.disabled!==disabled)node.disabled=disabled;const title='時間軸を'+action+'（現在：'+Math.round(zoom*100)+'%）';if(node.title!==title){node.title=title;node.setAttribute('aria-label',title)}}
 }
 function changeTimelineZoom(zoom){
  if(!active||unsupported||pointerDrag||timeDrag||timelineResize||!timelineZoomLevels.includes(zoom))return;
  const width=view.playbackViewportWidth,head=groupTime()/1000*pixelsPerSecond-view.horizontal.scrollLeft,anchor=head>=0&&head<width?head:width/2;
  pixelsPerSecond=100*zoom;fit();syncTimelineScroll(groupTime()/1000*pixelsPerSecond-anchor);updateTimelineZoomControls();rememberViewSetting('motionTimelineZoom',zoom);
 }
 function installTimelineWidthToggle(){
  const timeline=view.root.querySelector('.motion-timeline'),title=timeline.querySelector('h3'),button=document.createElement('button');
  title.classList.add('panel-surface-controls');timeline.id='motionTimelinePanel';button.type='button';button.className='content-object-pin heading-icon-action motion-timeline-width-toggle';button.setAttribute('aria-controls',timeline.id);button.append(document.querySelector('#contentObjectPin svg').cloneNode(true));
  const sync=()=>{const wide=viewSettings.motionTimelineWide===true;view.root.classList.toggle('motion-timeline-wide',wide);button.setAttribute('aria-pressed',String(wide));button.title=wide?'タイムラインを元の幅に戻す':'タイムラインを右端まで広げる';button.setAttribute('aria-label',button.title)};
  sync();title.append(button);
  button.onclick=()=>{if(!active||!desktop.matches||pointerDrag||timeDrag||timelineResize)return;const horizontal=view.horizontal.scrollLeft;rememberViewSetting('motionTimelineWide',!view.root.classList.contains('motion-timeline-wide'));sync();fit();syncTimelineScroll(horizontal)};
 }
 function installTimelineZoom(){
  const group=document.createElement('span');group.className='motion-timeline-zoom panel-surface-controls';group.setAttribute('aria-label','タイムラインの拡大・縮小');
  for(const [name,label,text]of [['out','時間軸を縮小','−'],['in','時間軸を拡大','＋']]){const button=document.createElement('button');button.type='button';button.className='btn motion-clip-tool';button.dataset.timelineZoom=name;button.title=label;button.setAttribute('aria-label',label);button.textContent=text;group.append(button);view[name==='out'?'timelineZoomOut':'timelineZoomIn']=button}
  view.timelineZoomOut.onclick=()=>changeTimelineZoom(timelineZoomLevels[timelineZoomLevels.indexOf(pixelsPerSecond/100)-1]);view.timelineZoomIn.onclick=()=>changeTimelineZoom(timelineZoomLevels[timelineZoomLevels.indexOf(pixelsPerSecond/100)+1]);
  view.root.querySelector('.motion-timeline-caption').append(group);pixelsPerSecond=100*(timelineZoomLevels.includes(viewSettings.motionTimelineZoom)?viewSettings.motionTimelineZoom:1);updateTimelineZoomControls();
 }
 function syncTimelineExtent(){
  if(!desktop.matches)return;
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
  if(groupContext)return false;
  const next=Math.min(durationMs,Math.max(10000,Math.ceil((time+1000)/10000)*10000));if(next<=timelineDurationMs)return false;
  timelineDurationMs=next;syncTimelineExtent();return true;
 }
 function timelineExtentForClips(){const ids=new Set(sequenceObjects(current()).filter(item=>sequenceTarget(item)&&!item.locked).map(item=>item.id));return Math.min(durationMs,Math.max(10000,Math.ceil((Math.max(0,...(draft?.starts||[]).filter(clip=>castClip(clip)||ids.has(clip.objectId)).map(clip=>clip.end))+1000)/10000)*10000))}
 function reconcileTimelineExtent(){
  if(groupContext)return;if(!draft||unsupported||pointerDrag||timeDrag)return;const next=timelineExtentForClips();if(next===timelineDurationMs)return;
  timelineDurationMs=next;syncTimelineExtent();syncTimelineScroll(view.horizontal.scrollLeft);if(draft.time>next)setTime(next,{snap:false});
 }
 function growTimelineToClips(){if(!unsupported&&draft)growTimeline(Math.max(0,...draft.starts.map(clip=>clip.end)))}
 function syncTimelineScroll(value){
  if(!desktop.matches)return;
  const x=Math.max(0,Math.min(view.playbackScrollMax||0,value)),targets=[view.horizontal,view.timelineScroll,view.timelineHeader,view.castRows,...view.rows.querySelectorAll('.motion-row-section')],surfaces=[...view.root.querySelectorAll('.motion-track,.motion-phase-strip,.motion-playhead-line-track')],signature=x+':'+view.playbackScrollMax+':'+view.horizontalWidth+':'+pixelsPerSecond,previous=view.scrollSync;
  const sameNodes=(a,b)=>!!b&&a.length===b.length&&a.every((node,index)=>node===b[index]);
  // Native scroll notifications echo our own writes. Reuse the completed sync,
  // but always include newly mounted rows and changed widths in the next update.
  if(previous?.signature===signature&&sameNodes(targets,previous.targets)&&sameNodes(surfaces,previous.surfaces))return;
  view.scrollSync={signature,targets,surfaces};view.timelineScrollX=x;
  for(const node of targets)if(node._motionScrollX!==x||previous?.signature!==signature){node.scrollLeft=x;node._motionScrollX=x}
  // These properties do not inherit: changing a timeline-wide custom property
  // needlessly recalculates the style of every key/clip descendant.
  const transform='translateX('+(-x)+'px)';for(const node of surfaces)if(node.style.transform!==transform)node.style.transform=transform;
  const clip='inset(0px -16px 0px '+(x<.5?-12:x)+'px)';if(view.scale.style.clipPath!==clip)view.scale.style.clipPath=clip;
  paintPhaseNames(x);const timeline=view.timelineScroll.parentElement,start=String(x<.5);if(timeline.dataset.atStart!==start)timeline.dataset.atStart=start;
 }
 function followPlaybackTime(){
  if(!desktop.matches)return;
  const horizontal=view.horizontal,width=view.playbackViewportWidth;if(!horizontal||!width)return;
  const x=groupTime()/1000*pixelsPerSecond,left=view.timelineScrollX||0;
  if(x>=left&&x<left+width-8)return;
  const page=Math.max(1,width-16),next=Math.min(view.playbackScrollMax,Math.max(0,Math.floor(x/page)*page));
  if(Math.abs(next-left)>.5){syncTimelineScroll(next)}
 }
 function scrubPaintItems(){
  const items=sequenceObjects(current()),plan=view.scrubPaintPlan;
  if(plan?.items===items&&plan.draft===draft&&plan.preview===preview&&plan.revision===playbackRangeRevision)return plan.animated;
  view.scrubPaintPlan={items,draft,preview,revision:playbackRangeRevision,animated:items.filter(item=>draft.tracks.has(item.id)&&!item.locked&&objects.has(item.id))};return items;
 }
 function setTime(value,{snap=true,fromPlayback=false}={}){
  if(!active||pointerDrag)return;coordinateGesture=null;
  if(!fromPlayback)paintTimeRange();
  if(!fromPlayback)pausePlayback();
  const localMax=groupContext?.spans.find(span=>span.index===data.page)?.length??timelineDurationMs;const time=unsupported?0:Math.max(0,Math.min(localMax,snap?Math.round(value/stepMs)*stepMs:value));draft.time=time;
  if(desktop.matches){const progress='calc(var(--motion-second-width,100px) * '+(time+groupOffset())/1000+')';
  // 時刻はヘッドと追加ボタンだけに渡す。ワークスペース全体へ継承すると全行のスタイル計算が走る。
  view.timePositionNodes??=[view.scale.querySelector('.motion-playhead'),view.root.querySelector('.motion-playhead-line'),view.addSlot];
  for(const node of view.timePositionNodes)if(node.style.getPropertyValue('--motion-time-progress')!==progress)node.style.setProperty('--motion-time-progress',progress);
  }
  if(fromPlayback)followPlaybackTime();
  const display=seconds(propertyTime());
  if(!fromPlayback&&view.playbackEndDirty){view.playbackEnd=sequenceEnd();view.playbackEndDirty=false}
  if(desktop.matches&&view.timeInput.value!==display)view.timeInput.value=display;syncPlaybackPosition();
  if(desktop.matches&&view.scale.getAttribute('aria-valuenow')!==seconds(groupTime())){view.scale.setAttribute('aria-valuenow',seconds(groupTime()));view.scale.setAttribute('aria-valuetext',seconds(groupTime())+'秒')}
  // The evaluation belongs only to this time update; draft edits and previews never reuse it.
  const evaluation=view.connectedFollowers?.length||view.connectedLines?.length?createTimePaintEvaluation():null;let resolve;
  if(!unsupported){for(const item of fromPlayback?playback.items:scrubPaintItems())paintState(item,evaluation);resolve=paintConnections(null,evaluation)}paintCast();
  if(desktop.matches){if(pickedItem){const at=propertyTime();showPosition(at===time&&evaluation?(supportsCenterFollow(pickedItem)&&pickedItem.followTargetId&&resolve?resolve(pickedItem):evaluation.position(pickedItem)):positionAt(pickedItem,at))}markActiveKey(fromPlayback)}
 }
 // A range is editor state scoped to one phase, not persisted sequence data.
 let timeRange=null;
 function paintTimeRange(){
  if(!desktop.matches)return;
  if(timeRange&&(timeRange.owner!==data||timeRange.draft!==draft))timeRange=null;
  for(const band of view.rangeBands||[]){setControlFlag(band,'hidden',!timeRange);if(timeRange){band.style.left=((timeRange.start+groupOffset())/1000*pixelsPerSecond)+'px';band.style.width=((timeRange.end-timeRange.start)/1000*pixelsPerSecond)+'px'}}
 }
 function rangePointerTime(event){const value=(event.clientX-view.scale.getBoundingClientRect().left)/pixelsPerSecond*1000-groupOffset();return Math.max(0,Math.min(groupContext?.spans.find(span=>span.index===data.page)?.length??timelineDurationMs,Math.round(value/stepMs)*stepMs))}
 function beginTimeRange(event,edge=null){
  if(!active||unsupported||playback||pointerDrag||timeDrag||event.button!==0||event.isPrimary===false)return;
  event.preventDefault();event.stopImmediatePropagation();closeSequenceMenu();
  const before=timeRange?{...timeRange}:null,at=rangePointerTime(event),anchor=edge?(edge==='start'?timeRange.end:timeRange.start):at;
  timeRange={owner:data,draft,start:Math.min(anchor,at),end:Math.max(anchor,at)};paintTimeRange();
  timeDrag={range:true,pointerId:event.pointerId,surface:view.scale,anchor,before,owner:data,page:current()};view.scale.setPointerCapture(event.pointerId);
 }
 function planTimeShift(boundary,delta){
  const record=encodeDraft(draft),fail=message=>({error:message});let changed=false;
  for(const clip of record.starts){const oldStart=clip.time,oldEnd=clip.end;if(oldStart>=boundary){clip.time+=delta;clip.end+=delta;changed=true}else if(oldEnd>boundary){clip.end+=delta;changed=true}if(clip.time<0||clip.end>durationMs||clip.end-clip.time<stepMs)return fail('移動後のクリップが0～300秒の範囲外になるか、短すぎるため変更できません。')}
  for(const clip of record.starts)if(record.starts.some(other=>other.id!==clip.id&&other.objectId===clip.objectId&&clip.time<other.end&&other.time<clip.end))return fail('移動後にクリップが重なるため変更できません。');
  for(const [,frames]of record.tracks){let previous=-1;for(const frame of frames.slice().sort((a,b)=>a.time-b.time)){if(frame.time>=boundary){frame.time+=delta;changed=true}if(frame.time<=previous)return fail('移動後にキーが同時刻で重なるか、順序が逆転するため変更できません。');previous=frame.time}}
  if(!changed)return fail('この範囲より後ろに移動できるクリップやキーがありません。');
  try{decodeDraft(record)}catch{return fail('移動後にキーや表示・エフェクトがクリップ内に収まらないため変更できません。')}
  return {record};
 }
 function applyTimeShift(range,insert){
  if(!active||range.owner!==data||range.draft!==draft||playback||pointerDrag||timeDrag)return;
  const delta=(range.end-range.start)*(insert?1:-1),plan=planTimeShift(insert?range.start:range.end,delta);if(plan.error){reportStartError(plan.error);notify(plan.error);return}
  const saved=captureEditorView(),next=decodeDraft(plan.record),activeMotions=draft.activeMotions,boundary=insert?range.start:range.end;for(const key of saved.keys)if(key.time>=boundary)key.time+=delta;
  sequenceHistory();Object.assign(draft,next,{time:saved.time,activeMotions});persistDraft();timeRange=null;owner=page=null;refresh();restoreEditorView(saved);paintTimeRange();notify(seconds(Math.abs(delta))+'秒'+(insert?'挿入しました':'短縮しました'));
 }
 function openTimeRangeMenu(event){
  if(!timeRange||timeRange.owner!==data||timeRange.draft!==draft||timeRange.end<=timeRange.start||!active||playback||pointerDrag||timeDrag)return false;
  const inTimeline=event.target.closest('.motion-time-scale,.motion-track,.motion-playhead-line,.motion-range-band,.motion-timeline-scroll,.motion-row-section,.motion-cast-rows');if(!inTimeline)return false;
  const time=(event.clientX-view.scale.getBoundingClientRect().left)/pixelsPerSecond*1000-groupOffset();if(time<timeRange.start||time>timeRange.end)return false;
  event.preventDefault();event.stopImmediatePropagation();closeSequenceMenu();document.dispatchEvent(new CustomEvent('menu-context-changing',{detail:{source:'sequence'}}));closeObjectContextMenu();closeColorPopovers();
  const range={...timeRange};menuOwner=data;menuPage=current();sequenceMenu.replaceChildren();sequenceMenu._opener=view.scale;sequenceMenu.setAttribute('aria-label','時間範囲の操作');
  for(const insert of [true,false]){const plan=planTimeShift(insert?range.start:range.end,(range.end-range.start)*(insert?1:-1)),button=createMenuAction({label:seconds(range.end-range.start)+'秒'+(insert?'挿入':'短縮'),onInvoke:()=>{const valid=menuOwner===data&&menuPage===current();closeSequenceMenu();if(valid)applyTimeShift(range,insert)}});button.dataset.action=insert?'time-insert':'time-close';if(plan.error)button.title=plan.error;sequenceMenu.append(button)}
  addPhoneMenuClose(sequenceMenu,closeSequenceMenu);setMenuOpen(sequenceMenu,true);sequenceMenu.style.left=Math.max(8,Math.min(event.clientX,innerWidth-sequenceMenu.offsetWidth-8))+'px';sequenceMenu.style.top=Math.max(8,Math.min(event.clientY,innerHeight-sequenceMenu.offsetHeight-8))+'px';return true;
 }
 function installTimeRange(){
  view.rangeBands=[];
  for(const parent of [view.scale,view.root.querySelector('.motion-playhead-line-track')]){const band=document.createElement('div');band.className='motion-range-band';band.hidden=true;for(const edge of ['start','end']){const handle=document.createElement('span');handle.className='motion-range-edge';handle.dataset.edge=edge;handle.title='ドラッグして範囲の'+(edge==='start'?'開始':'終了')+'を変更';handle.onpointerdown=event=>beginTimeRange(event,edge);band.append(handle)}parent.append(band);view.rangeBands.push(band)}
  for(const head of [view.scale.querySelector('.motion-playhead'),view.root.querySelector('.motion-playhead-line')])head.title='ドラッグして再生位置を変更／Shift＋ドラッグで時間範囲を選択';
  view.root.addEventListener('pointerdown',event=>{if(event.shiftKey&&event.target.closest('.motion-time-scale,.motion-playhead-line,.motion-range-edge'))beginTimeRange(event)},true);
  document.addEventListener('pointerdown',event=>{
   if(!active||!timeRange||timeDrag||event.button!==0||event.shiftKey||event.target.closest?.('[role="menu"],.motion-range-edge'))return;
   const timeline=event.target.closest?.('.motion-time-scale,.motion-track,.motion-playhead-line,.motion-timeline-scroll,.motion-row-section,.motion-cast-rows'),time=(event.clientX-view.scale.getBoundingClientRect().left)/pixelsPerSecond*1000-groupOffset();
   if(!timeline||time<timeRange.start||time>timeRange.end){timeRange=null;paintTimeRange()}
  },true);
  window.addEventListener('keydown',event=>{if(active&&timeRange&&!timeDrag&&event.key==='Escape'&&sequenceMenu.hidden&&!event.target.closest?.('input,textarea,select,[contenteditable="true"]')){timeRange=null;paintTimeRange();event.preventDefault();event.stopImmediatePropagation()}},true);
 }
 function chooseTime(event,surface){
  if(!active||unsupported||event.button!==0||event.isPrimary===false||pointerDrag||timeDrag)return;
  // Pointer capture prevents native focus transfer. Move focus with the time
  // interaction so a previous Shift-range endpoint cannot retain row feedback.
  if(document.activeElement!==view.scale)view.scale.focus({preventScroll:true});
  clearKeysForTime();
  const groupStartPhase=groupContext?data.pageSequenceIds[data.page]:null;if(groupContext)surface=view.scale;const startScroll=view.horizontal.scrollLeft;
  const bounds=surface.getBoundingClientRect(),axisScrollBounds=readAxisScrollBounds();event.preventDefault();event.stopPropagation();
  const startTime=draft.time;
  const target=(event.clientX-bounds.left)/pixelsPerSecond*1000,snapped=Math.round(target/stepMs)*stepMs;
  // Grabbing the current head does not change time; avoid repainting before the first move.
  if(snapped===groupTime())pausePlayback();else if(groupContext)seekGroupTime(snapped);else setTime(target);
  timeDrag={pointerId:event.pointerId,surface,left:bounds.left,width:bounds.width,startScroll:view.horizontal.scrollLeft,startX:event.clientX,startY:event.clientY,startTime,groupStartPhase,axisScrollBounds,owner:data,page:current(),moved:false};timeDrag.startScroll=startScroll;surface.setPointerCapture(event.pointerId);
 }
 function readAxisScrollBounds(){const viewport=view.timelineScroll.getBoundingClientRect();return {left:viewport.left+162,right:viewport.left+view.timelineScroll.clientWidth-1,top:view.timelineHeader.getBoundingClientRect().top,bottom:viewport.bottom}}
 function snapTargets(gesture){
  if(gesture.snapTargets)return gesture.snapTargets;
  const movingKeys=new Set((gesture.keys||[]).map(key=>key.frame)),movingClips=new Set((gesture.groups||[]).map(clip=>clip.id)),times=new Set([0,gesture.startTime,groupContext?.spans.find(span=>span.index===data.page)?.length??Math.max(1000,sequenceEnd())]);
  for(const [id,frames]of draft.tracks)if(rows.has(id))for(const frame of frames)if(!movingKeys.has(frame)&&(!movingClips.size||!movingClips.has(groupFor(frameMotion(id,frame))?.id)))times.add(frame.time);
  for(const clip of draft.starts)if((rows.has(clip.objectId)||castClip(clip))&&!movingClips.has(clip.id)){times.add(clip.time);times.add(clip.end)}
  return gesture.snapTargets=[...times].filter(Number.isFinite).sort((a,b)=>a-b);
 }
 function paintSnapGuide(gesture,time=null){
  gesture.snapTime=time;const guide=view.snapGuide;if(!guide)return;setControlFlag(guide,'hidden',time===null);
  if(time!==null){const left=(time+groupOffset())/1000*pixelsPerSecond+'px';if(guide.style.left!==left)guide.style.left=left}
 }
 // Capture targets once; only nearby times and pure validity checks run while dragging.
 function snapDragTime(gesture,raw,anchors,valid){
  const times=snapTargets(gesture);if(gesture.snapAlt){paintSnapGuide(gesture);return raw}
  const distance=6000/pixelsPerSecond,candidates=[];
  for(const anchor of anchors){let lo=0,hi=times.length;while(lo<hi){const mid=(lo+hi)>>1;if(times[mid]<anchor-distance)lo=mid+1;else hi=mid}
   for(let i=lo;i<times.length&&times[i]<=anchor+distance+.00001;i++){const time=times[i],value=raw+time-anchor;candidates.push({time,value,distance:Math.abs(time-anchor)})}
  }
  const previous=gesture.snapTime;candidates.sort((a,b)=>Math.abs(a.distance-b.distance)>.000001?a.distance-b.distance:(a.time===previous?-1:b.time===previous?1:0)||a.time-b.time);
  for(const candidate of candidates)if(valid(candidate.value)){paintSnapGuide(gesture,candidate.time);return candidate.value}
  paintSnapGuide(gesture);return raw;
 }
 function changeDragSnapAlt(event){
  const gesture=timeDrag;if(event.key!=='Alt'||!gesture)return;
  // Alt must not activate the browser menu and blur/cancel a head drag.
  event.preventDefault();if(!gesture.moved||!gesture.key&&!gesture.group)return;
  gesture.snapAlt=event.type==='keydown';if(gesture.edgePointer)gesture.edgePointer.altKey=gesture.snapAlt;
  if(gesture.snapPointer)scrubPointer({...gesture.snapPointer,altKey:gesture.snapAlt},true);
 }
 function stopClipEdgeScroll(gesture){if(gesture.edgeScrollFrame)cancelAnimationFrame(gesture.edgeScrollFrame);gesture.edgeScrollFrame=0;gesture.edgeScrollSpeed=0}
 function updateClipEdgeScroll(gesture,event){
  const axis=!gesture.group&&!gesture.key,margin=28;let left,right,top,bottom;
  if(axis){const box=gesture.axisScrollBounds||(gesture.axisScrollBounds=readAxisScrollBounds());({left,right,top,bottom}=box)}
  else{const bounds=gesture.surface.parentElement.getBoundingClientRect(),viewport=(gesture.surface.closest('.motion-row-section')||view.timelineScroll).getBoundingClientRect();left=bounds.left+12;right=Math.min(bounds.right,viewport.right-16);top=gesture.group&&castClip(gesture.group)?view.castRows.getBoundingClientRect().top:viewport.top;bottom=viewport.bottom}
  if(axis||gesture.key)gesture.scrollBounds={left,right};
  gesture.edgePointer={pointerId:event.pointerId,clientX:event.clientX,clientY:event.clientY,altKey:event.altKey??gesture.snapAlt??false,preventDefault(){},stopPropagation(){}};
  gesture.edgeScrollSpeed=event.clientY<top-24||event.clientY>bottom+24?0:event.clientX<left+margin?-Math.min(1,(left+margin-event.clientX)/margin)*700:event.clientX>right-margin?Math.min(1,(event.clientX-right+margin)/margin)*700:0;
  if(!gesture.edgeScrollSpeed){stopClipEdgeScroll(gesture);return}if(gesture.edgeScrollFrame)return;
  let last=performance.now();const tick=now=>{
   gesture.edgeScrollFrame=0;if(timeDrag!==gesture||!gesture.edgeScrollSpeed)return;
   const old=view.horizontal.scrollLeft,delta=gesture.edgeScrollSpeed*Math.max(1,Math.min(32,now-last))/1000;last=now;
   if(delta>0&&old+delta>=view.playbackScrollMax-1&&(gesture.group&&gesture.edge!=='left'))growTimeline(timelineDurationMs);
   const next=Math.max(0,Math.min(view.playbackScrollMax,old+delta));
   if(Math.abs(next-old)<.1)return;
   syncTimelineScroll(next);
   scrubPointer(gesture.edgePointer,true);if(timeDrag===gesture&&gesture.edgeScrollSpeed)gesture.edgeScrollFrame=requestAnimationFrame(tick);
  };gesture.edgeScrollFrame=requestAnimationFrame(tick);
 }
 // Head input is coalesced only while scrubbing; key/clip drags keep their existing path.
 function queueScrubPointer(event){
  const gesture=timeDrag;if(!gesture||event.pointerId!==gesture.pointerId)return;
  if(gesture.range){event.preventDefault();event.stopPropagation();const at=rangePointerTime(event);timeRange.start=Math.min(gesture.anchor,at);timeRange.end=Math.max(gesture.anchor,at);paintTimeRange();return}
  if(gesture.key||gesture.group){scrubPointer(event);return}event.preventDefault();event.stopPropagation();
  gesture.pendingScrub={pointerId:event.pointerId,clientX:event.clientX,clientY:event.clientY,preventDefault(){},stopPropagation(){}};
  if(gesture.scrubFrame)return;gesture.scrubFrame=requestAnimationFrame(()=>{gesture.scrubFrame=0;if(timeDrag!==gesture)return;const latest=gesture.pendingScrub;gesture.pendingScrub=null;if(latest)scrubPointer(latest)});
 }
 function scrubPointer(event,fromAuto=false){
  const gesture=timeDrag;if(!gesture||event.pointerId!==gesture.pointerId)return;
  event.preventDefault();event.stopPropagation();
  if(!gesture.moved&&Math.hypot(event.clientX-gesture.startX,event.clientY-(gesture.startY??event.clientY))<2)return;
  gesture.moved=true;
  if(gesture.key||gesture.group){gesture.snapAlt=event.altKey??gesture.snapAlt??false;gesture.snapPointer={pointerId:event.pointerId,clientX:event.clientX,clientY:event.clientY,preventDefault(){},stopPropagation(){}}}
  if(gesture.group&&gesture.edge==='move')view.root.classList.add('motion-clip-pointer-drag');
  if(gesture.group||gesture.key)view.root.classList.add('motion-time-dragging');else gesture.surface.style.cursor='ew-resize';
  if(!gesture.group&&!gesture.key){view.root.classList.add('motion-axis-dragging');if(!gesture.highlightBand){gesture.highlightBand=view.startButtons.get(recordingBand);gesture.highlightBand?.classList.add('motion-band-dragging')}}
  const axis=!gesture.group&&!gesture.key;if((axis||gesture.key)&&!fromAuto)updateClipEdgeScroll(gesture,event);
  const x=(axis||gesture.key)&&gesture.scrollBounds?Math.max(gesture.scrollBounds.left,Math.min(gesture.scrollBounds.right,event.clientX)):event.clientX,scrollDelta=axis||gesture.key?view.horizontal.scrollLeft-gesture.startScroll:0;
  const value=(x-gesture.left+scrollDelta)/pixelsPerSecond*1000-(groupContext&&gesture.key?groupOffset():0);
  if(gesture.group){
   if(!fromAuto)updateClipEdgeScroll(gesture,event);
   if(gesture.edge==='move'){
    const inside=clipDragInsideRow(gesture,event);view.root.classList.toggle('motion-clip-drop-forbidden',!inside);
    if(!inside){paintSnapGuide(gesture);const changed=gesture.applied!==0;restoreClipGesture(gesture);if(changed){const ids=new Set(gesture.groups.map(group=>group.objectId));for(const id of ids){const row=rows.get(id);if(row)for(const [time,key]of row.markers)describeMarker(key,row,time)}rebuildRegions(ids);setTime(draft.time,{snap:false})}return}
   }
   const rawDelta=(event.clientX-gesture.startX+view.horizontal.scrollLeft-gesture.startScroll)/pixelsPerSecond*1000,anchors=gesture.edge==='left'?[gesture.originalStart+rawDelta]:gesture.edge==='right'?[gesture.originalEnd+rawDelta]:[gesture.originalStart+rawDelta,gesture.originalEnd+rawDelta];
   const snapped=snapDragTime(gesture,rawDelta,anchors,target=>gesture.edge==='move'?moveClipSet(gesture.groups,Math.round(target/stepMs)*stepMs-gesture.applied,{validateOnly:true}):resizeClipSet(gesture.groups,gesture.edge,Math.round(target/stepMs)*stepMs-gesture.applied,{validateOnly:true}));
   const delta=Math.round(snapped/stepMs)*stepMs,group=gesture.group;
   if(gesture.edge!=='move'){const groups=gesture.groups,lower=gesture.edge==='left'?-Math.min(...groups.map(item=>item.time))+gesture.applied:Math.max(...groups.map(item=>Math.max(lastBandKey(item),item.time+stepMs)-item.end))+gesture.applied,upper=gesture.edge==='left'?Math.min(...groups.map(item=>item.end-Math.max(lastBandKey(item),item.time+stepMs)))+gesture.applied:durationMs-Math.max(...groups.map(item=>item.end))+gesture.applied,target=Math.max(lower,Math.min(upper,delta));if(resizeClipSet(groups,gesture.edge,target-gesture.applied)){gesture.applied=target;reportStartError()}}
   else{const groups=gesture.groups,lower=-Math.min(...groups.map(item=>item.time))+gesture.applied,upper=durationMs-Math.max(...groups.map(item=>item.end))+gesture.applied,target=Math.max(lower,Math.min(upper,delta));if(moveClipSet(groups,target-gesture.applied)){gesture.applied=target;reportStartError()}}
   growTimelineToClips();const affected=new Set(gesture.groups.map(group=>group.objectId));for(const id of affected){const row=rows.get(id);if(row)for(const [time,key]of row.markers)describeMarker(key,row,time)}rebuildRegions(affected);setTime(draft.time,{snap:false});return;
  }
  if(gesture.key){
   const snapped=snapDragTime(gesture,value,[value],target=>keyMoveProposal({...gesture,targetTime:Math.round(target/stepMs)*stepMs}).valid);
   gesture.targetTime=Math.max(0,Math.min(durationMs,Math.round(snapped/stepMs)*stepMs));
   const proposal=showKeyDragFeedback(gesture,event);
   for(const item of proposal.records)placeMarker(item.key,item.time);setTime(proposal.time,{snap:false});
  }else if(groupContext)seekGroupTime(Math.round(value/stepMs)*stepMs);else setTime(value);
 }
 function finishScrub(event,cancel=false){
  const gesture=timeDrag;if(!gesture||event&&event.pointerId!==gesture.pointerId)return;
  if(gesture.range){timeDrag=null;if(gesture.surface.hasPointerCapture(gesture.pointerId))gesture.surface.releasePointerCapture(gesture.pointerId);if(cancel)timeRange=gesture.before;else if(timeRange?.start===timeRange?.end)timeRange=null;paintTimeRange();return}
  if(gesture.scrubFrame)cancelAnimationFrame(gesture.scrubFrame);gesture.scrubFrame=0;const pending=gesture.pendingScrub;gesture.pendingScrub=null;if(!cancel&&pending)scrubPointer(pending);if(timeDrag!==gesture)return;
  stopClipEdgeScroll(gesture);
  if(gesture.group){const currentOwner=gesture.owner===data&&gesture.page===current();if(gesture.moved&&(!currentOwner||gesture.edge==='move'&&!clipDragInsideRow(gesture,event)))cancel=true;if(cancel)restoreClipGesture(gesture)}
  const clipCommit=gesture.group&&!cancel&&gesture.moved?performSequenceDraftCommit():null;
  timeDrag=null;presentSequenceDraftCommit(clipCommit);
  if(gesture.key||gesture.group)paintSnapGuide(gesture);
  if(gesture.key)clearKeyDragFeedback(gesture);
  if(!gesture.group&&!gesture.key)gesture.surface.style.removeProperty('cursor');
  view.root.classList.remove('motion-time-dragging','motion-axis-dragging','motion-clip-pointer-drag','motion-clip-drop-forbidden');gesture.highlightBand?.classList.remove('motion-band-dragging');if(gesture.surface.hasPointerCapture(gesture.pointerId))gesture.surface.releasePointerCapture(gesture.pointerId);
  if(gesture.group){if(!cancel&&!gesture.moved)selectRecordingBand(gesture.group,{inspect:true,preserveSelection:true});for(const group of gesture.groups)view.startButtons.get(group.id)?.classList.remove('motion-band-dragging');updateStartViews(draft.time,new Set(gesture.groups.map(group=>group.objectId)))}
  if(gesture.key){
   const currentOwner=gesture.owner===data&&gesture.page===current(),proposal=currentOwner?keyMoveProposal(gesture):null;
   if(!cancel&&!gesture.moved&&gesture.collapse){clearKeySelection();pickKey(gesture.id,gesture.frame,gesture.key);syncKeySelection(gesture.id)}
   else if(!cancel&&gesture.moved)keyAnchor=selectedKeys.get(gesture.frame)||keyAnchor;
   if(!cancel&&gesture.moved&&proposal?.valid){
    moveKeyRecords(gesture,proposal);
   }else{for(const item of gesture.keys)placeMarker(item.key,item.originalTime);if(!cancel&&currentOwner){if(gesture.moved&&proposal?.reason){reportStartError(proposal.reason);notify(proposal.reason)}setTime(gesture.originalTime)}}
  }
  if(cancel&&active&&gesture.groupStartPhase&&groupContext){activateGroupPhase(gesture.groupStartPhase,gesture.startTime);syncTimelineScroll(gesture.startScroll)}
  if(cancel&&active&&gesture.owner===data&&gesture.page===current()){if(!gesture.group)syncTimelineScroll(gesture.startScroll);setTime(gesture.startTime,{snap:false})}
  reconcileTimelineExtent();markActiveKey();
 }
 function placeMarker(button,time){button.style.left='calc(var(--motion-second-width,100px) * '+(time+(groupContext&&button.dataset.rulerTime===undefined?groupOffset():0))/1000+')'}
 function keyRecordedContent(frame){
  if(!frame)return '';const parts=[];
  if(positionFrame(frame))parts.push('位置');
  if(typeof frame.visible==='boolean')parts.push('表示：'+(frame.appearance?appearanceAction(frame.appearance.type)?.label||(frame.visible?'表示':'非表示'):(frame.visible?'表示':'非表示')));
  for(const effect of frame.effects||[])if(transformActions[effect.type])parts.push('エフェクト：'+transformActions[effect.type].label);
  return '記録内容：'+(parts.join('／')||'なし');
 }
 function describeMarker(button,row,time){const frame=draft.tracks.get(row.id)?.find(frame=>frame.time===time),motion=frame&&frameMotion(row.id,frame);paintGroupLane(button,row.ref,true);button.dataset.objectId=row.id;button.dataset.time=String(time);button.dataset.motionId=motion?.id||'';if(motion)button.style.setProperty('--motion-band-color',bandColor(groupFor(motion)));button.setAttribute('aria-label',row.label+'・'+seconds(time)+'秒の設定');button.title=keyRecordedContent(frame)+'\n'+(groupContext?(data.pageNames[data.page]+'／'):'')+(motion?.name||'')+'／'+(motion?groupFor(motion).name:'')+'・'+seconds(time)+'秒（ドラッグで時刻・所属クリップ変更／Ctrl＋クリックで追加・解除／Shift＋クリックで範囲選択／Alt：吸着解除）'+(frame?.appearance?'／'+(appearanceAction(frame.appearance.type)?.label||'')+' '+seconds(frame.appearance.duration)+'秒':'')+(frame?.effects||[]).map(effect=>'／'+transformActions[effect.type].label+' '+effect.value+transformActions[effect.type].unit+'・'+seconds(effect.duration)+'秒').join('');placeMarker(button,time)}
 function renderMarker(id,time,{syncSelection=true}={}){
  if(!desktop.matches)return;
  const row=rows.get(id);if(!row)return;
  let button=row.markers.get(time);
  if(!button){
   button=document.createElement('button');button.type='button';button.className='motion-keyframe';button.dataset.time=String(time);button.setAttribute('aria-label',row.label+'・'+seconds(time)+'秒の位置');button.setAttribute('aria-pressed','false');button.title=seconds(time)+'秒の位置';
   button.innerHTML='<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1 15 8 8 15 1 8Z"/></svg>';
   button.onpointerdown=event=>{
    event.preventDefault();event.stopPropagation();if(!active||event.button!==0||event.isPrimary===false||pointerDrag||timeDrag)return;
    const originalTime=Number(button.dataset.time),frame=draft.tracks.get(id).find(frame=>frame.time===originalTime),startTime=draft.time,bounds=row.track.getBoundingClientRect();
    const modified=event.ctrlKey||event.metaKey||event.shiftKey,collapse=!modified&&selectedKeys.has(frame)&&selectedKeys.size>1;
    selectKeyInput(id,frame,button,event,{preserve:!modified&&selectedKeys.has(frame)});button.focus({preventScroll:true});if(modified)return;
    view.root.classList.add('motion-key-dragging');
    const keys=[...selectedKeys.values()].filter(item=>draft.tracks.get(item.id)?.includes(item.frame)).map(item=>({...item,originalTime:item.frame.time}));
    const movingFrames=new Set(keys.map(item=>item.frame)),fixedTimes=new Map([...new Set(keys.map(item=>item.id))].map(id=>[id,new Set((draft.tracks.get(id)||[]).filter(frame=>!movingFrames.has(frame)).map(frame=>frame.time))]));
    timeDrag={fixedTimes,collapse,pointerId:event.pointerId,surface:row.track,left:bounds.left,width:bounds.width,startScroll:view.horizontal.scrollLeft,startX:event.clientX,startY:event.clientY,startTime,owner:data,page:current(),moved:false,key:button,id,frame,keys,originalTime,targetTime:originalTime};row.track.setPointerCapture(event.pointerId);
   };button.onclick=event=>{if(event.detail===0){const time=Number(button.dataset.time),frame=draft.tracks.get(id).find(frame=>frame.time===time);selectKeyInput(id,frame,button,event)}};   row.track.append(button);row.markers.set(time,button);
  }
  describeMarker(button,row,time);if(syncSelection)markActiveKey();
 }
 function finishMove(event,cancel=false){
  const gesture=pointerDrag;if(!gesture||event&&event.pointerId!==gesture.pointerId)return;
  pointerDrag=null;
  if(gesture.fromList)view.preview.classList.remove('motion-list-drop-target');
  if(view.preview.hasPointerCapture(gesture.pointerId))view.preview.releasePointerCapture(gesture.pointerId);
  if(cancel||gesture.owner!==data||gesture.page!==current()||!gesture.moved){paintPosition(gesture.item.id,gesture.before);paintConnections();if(picked===gesture.item.id)showPosition(gesture.before);return}
  const position=gesture.position;
  if(position.x===gesture.before.x&&position.y===gesture.before.y)return;
  const clipCount=draft.starts.length,frame=recordAt(gesture.item.id,gesture.time);if(!frame){paintState(gesture.item);paintConnections();showPosition(positionAt(gesture.item));return}Object.assign(frame,position);
  if(!draft.bases.has(gesture.item.id))draft.bases.set(gesture.item.id,{x:gesture.item.x,y:gesture.item.y});
  persistDraft();if(draft.starts.length!==clipCount)renderStarts(new Set([gesture.item.id]));reportStartError();renderMarker(gesture.item.id,gesture.time);paintConnections();
 }
 function movementItem(item){const target=followMovementTarget(item,new Map(sequenceObjects(current()).map(item=>[item.id,item])));return target&&sequenceTarget(target)?target:null}
 function previewMovingObject(gesture,position){gesture.position=position;paintPosition(gesture.item.id,position);showPosition(position);paintConnections({id:gesture.item.id,position})}
 function listPreviewItem(event){if(!active||unsupported||playback||timeDrag||timelineResize||pointerDrag&&!pointerDrag.fromList||!reorderSource||rowDragOwner?.owner!==data||rowDragOwner?.page!==current()||!Array.from(event.dataTransfer?.types||[]).includes(reorderType))return null;return sequenceObjects(current()).find(item=>item.id===reorderSource&&!item.locked&&sequenceTarget(item))}
 function moveFromList(event){
  const source=listPreviewItem(event),item=source&&movementItem(source);if(!item)return false;event.preventDefault();event.stopPropagation();clearReorderTarget();
  if(!pointerDrag){setTime(draft.time);selectObject(source.id);pointerDrag={fromList:true,item,source,owner:data,page:current(),time:draft.time,before:positionAt(item),position:positionAt(item),bounds:view.preview.getBoundingClientRect(),moved:false};markActiveKey()}
  const gesture=pointerDrag,r=gesture.bounds,anchor=positionAt(source),offset={x:gesture.before.x-anchor.x,y:gesture.before.y-anchor.y};gesture.moved=true;event.dataTransfer.dropEffect='move';view.preview.classList.add('motion-list-drop-target');previewMovingObject(gesture,{x:rounded(Math.max(0,Math.min(100,(event.clientX-r.left)/r.width*100+offset.x))),y:rounded(Math.max(0,Math.min(100,(event.clientY-r.top)/r.height*100+offset.y)))});return true;
 }
 function startMove(event){
  if(!desktop.matches||!active||unsupported||playback||event.button!==0||event.isPrimary===false||pointerDrag||timeDrag)return;
  event.preventDefault();event.stopPropagation();
  // Canvas selection itself does not move or snap the preview head.
  const node=event.target.closest('.motion-object'),item=node&&sequenceObjects(current()).find(object=>object.id===node.dataset.motionObjectId);
  selectObject(item?.id||null);if(item&&!item.locked)revealTimelineObject(item.id);if(!item||item.locked||(!recordingBand&&draft.time<(groupFor(motionFor(picked))?.time??0)))return;
  const target=movementItem(item);if(!target)return;const bounds=preview.getBoundingClientRect(),before=positionAt(target);
  pointerDrag={pointerId:event.pointerId,item:target,source:item,owner:data,page:current(),time:draft.time,before,position:before,startX:event.clientX,startY:event.clientY,width:bounds.width,height:bounds.height,moved:false};
  view.preview.setPointerCapture(event.pointerId);
 }
 function revealTimelineObject(id){
  const row=rows.get(id)?.track.parentElement.parentElement;if(!row)return;
  const scroller=row.closest('.motion-row-section')||view.timelineScroll,bounds=scroller.getBoundingClientRect(),item=row.getBoundingClientRect(),top=bounds.top+scroller.clientTop,bottom=top+scroller.clientHeight;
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
 const sequencePhaseSupported=id=>{const i=data.pageSequenceIds?.indexOf(id);return i>=0&&data.pageBoardShapes[i]!=='image4'};
 const sequenceGroupMembers=id=>groupMembers(id).filter(sequencePhaseSupported);
 const visiblePlaylistEntries=()=>playlistEntries().filter(key=>key.startsWith('group:')?sequenceGroupMembers(key.slice(6)).length:sequencePhaseSupported(key));
 function playlistEntries(values=data.sequencePlaylist){
  const phases=new Set(data.pageSequenceIds||[]),groups=new Map((data.phaseGroups||[]).map(group=>[groupKey(group.id),group])),raw=[...new Set((Array.isArray(values)?values:[]).filter(key=>phases.has(key)||groups.has(key)))],covered=new Set(raw.flatMap(key=>groups.has(key)?groupMembers(groups.get(key).id):[]));
  return raw.filter(key=>groups.has(key)||!covered.has(key));
 }
 function playlistIds(){return visiblePlaylistEntries().flatMap(key=>key.startsWith('group:')?sequenceGroupMembers(key.slice(6)):[key])}
 function playlistCurrentGroup(){return playlistEntries().find(key=>key.startsWith('group:')&&groupMembers(key.slice(6)).includes(data.pageSequenceIds?.[data.page]))||null}
 function playlistSelected(){return !data.activePhaseGroup&&playlistIds().includes(data.pageSequenceIds?.[data.page])}
 function playlistHistory(){let state=playlistHistories.get(data);if(!state){state={undo:[],redo:[]};playlistHistories.set(data,state)}return state}
 function playlistSnapshot(){return {entries:playlistEntries(),phaseId:data.pageSequenceIds?.[data.page],scope:view.scope.value,scroll:playlistView.list.scrollTop}}
 function playlistCanHistory(forward){return desktop.matches&&active&&!pointerDrag&&!timeDrag&&!playlistDrag&&!timelineResize&&(forward?playlistHistory().redo:playlistHistory().undo).length>0}
 function applyPlaylistHistory(forward){
  if(!playlistCanHistory(forward))return;pausePlayback();closeSequenceMenu();closePlaylistMenu();
  const state=playlistHistory(),from=forward?state.redo:state.undo,to=forward?state.undo:state.redo,current=playlistSnapshot();let restored;
  while(from.length){const candidate=from.pop(),entries=playlistEntries(candidate.entries);if(JSON.stringify(entries)!==JSON.stringify(current.entries)){restored={...candidate,entries};break}}
  if(!restored){updateHistoryButtons();return}to.push(current);const notice=commitPlaylistEntries(restored.entries);publishEditSaveNotice(notice);
  const ids=playlistIds(),phaseId=ids.includes(restored.phaseId)?restored.phaseId:ids.includes(current.phaseId)?current.phaseId:ids[0];
  if(phaseId){data.page=data.pageSequenceIds.indexOf(phaseId);data.activePhaseGroup=null}view.scope.value=restored.scope;owner=page=null;refresh();playlistView.list.scrollTop=restored.scroll;
  document.dispatchEvent(new Event('sequence-playlist-changed'));updateHistoryButtons();notify(forward?'プレイリストの操作をやり直しました':'プレイリストの操作を元に戻しました');
 }
 function motionHistory(forward){if(!desktop.matches)return;if(historyTarget==='playlist')applyPlaylistHistory(forward);else sequenceHistoryAction(forward)}
 function setHistoryTarget(target){if(historyTarget===target)return;historyTarget=target;updateHistoryButtons()}
 function transferPlaylistHistory(previous,next){const state=playlistHistories.get(previous);if(state)playlistHistories.set(next,state);const edits=crossPhaseHistories.get(previous);if(edits)crossPhaseHistories.set(next,edits)}
 function commitPlaylistEntries(entries){data.sequencePlaylist=entries;return {saveNotice:scheduleBoardSave(false,{deferStatus:true})}}
 function preparePlaylistEntries(){const entries=playlistEntries();if(JSON.stringify(data.sequencePlaylist||[])!==JSON.stringify(entries))publishEditSaveNotice(commitPlaylistEntries(entries))}
 function savePlaylist(ids){invalidatePlaybackRange();const entries=playlistEntries(ids);if(JSON.stringify(entries)===JSON.stringify(playlistEntries()))return;const state=playlistHistory();state.undo.push(playlistSnapshot());if(state.undo.length>100)state.undo.shift();state.redo=[];historyTarget='playlist';const notice=commitPlaylistEntries(entries);publishEditSaveNotice(notice);renderPlaylist();document.dispatchEvent(new Event('sequence-playlist-changed'));updateHistoryButtons()}
 function syncPlaylistPlayback(){if(!playlistView)return;playlistView.add.disabled=!!playback;for(const action of playlistView.list.querySelectorAll('.page-tab-x,.phase-group-ungroup'))action.disabled=!!playback}
 function closePlaylistMenu(){if(playlistView)setMenuOpen(playlistView.menu,false,{trigger:playlistView.add})}
 function choosePlaylistPhase(id){
  const index=data.pageSequenceIds.indexOf(id);if(index<0||!playlistIds().includes(id))return;closePlaylistMenu();
  if(view.scope.value!=='playlist'){view.scope.value='phase';rememberViewSetting('motionPlaybackScope','phase')}
  rememberGroupView();groupEditor=null;groupContext=null;selectPhase(index);if(view.scope.value!=='playlist'){refresh();alignScopeDisplay()}
 }
 function choosePlaylistGroup(key){
  rememberGroupView();const id=key.slice(6),first=sequenceGroupMembers(id)[0];if(!first){notify('このグループにはシーケンス対象のフェーズがありません。');return}
  groupEditor={id,board:data,editPhaseId:null};data.activePhaseGroup=null;buildGroupContext();const saved=groupViews.get(groupRecordKey(id)),phaseId=groupContext.spans.some(span=>span.id===saved?.phaseId)?saved.phaseId:first;groupEditor.editPhaseId=phaseId;if(view.scope.value!=='playlist'){view.scope.value='group';rememberViewSetting('motionPlaybackScope','group')}closePlaylistMenu();groupSwitch=true;try{selectPhase(data.pageSequenceIds.indexOf(phaseId));owner=page=null;refresh()}finally{groupSwitch=false}if(saved)restoreEditorView(saved);syncPlaybackPosition();
 }
 function removePlaylistPhase(key){if(!desktop.matches||playback||pointerDrag||timeDrag)return;const entries=playlistEntries(),at=entries.indexOf(key);if(at<0)return;entries.splice(at,1);savePlaylist(entries);if(!playlistSelected()&&playlistIds().length)choosePlaylistPhase(playlistIds()[0]);else{owner=page=null;refresh()}}
 function bindPlaylistReorder(row,key){
  if(!desktop.matches){row.draggable=false;return}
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
  if(!playlistCollapsed.has(data))playlistCollapsed.set(data,new Set());const collapsed=playlistCollapsed.get(data);
  const visibleEntries=visiblePlaylistEntries(),signature=JSON.stringify([visibleEntries.map(key=>key.startsWith('group:')?[key,data.phaseGroups.find(group=>group.id===key.slice(6))?.name,collapsed.has(key),sequenceGroupMembers(key.slice(6)).map(id=>{const i=data.pageSequenceIds.indexOf(id);return [id,data.pageNames[i],data.pageBoardShapes[i]]})]:[key,data.pageNames[data.pageSequenceIds.indexOf(key)]])]);
  if(playlistOwner===data&&playlistSignature===signature){syncPlaylistSelection();return}
  if(playlistOwner!==data){closePlaylistMenu();historyTarget='sequence'}playlistOwner=data;playlistSignature=signature;
  const list=playlistView.list,scroll=list.scrollTop,fragment=document.createDocumentFragment();let number=0;
  function phaseRow(id,parent){const i=data.pageSequenceIds.indexOf(id),selected=!groupEditor&&i===data.page&&!data.activePhaseGroup;
   const {row,action}=createListItemView({model:{name:data.pageNames[i]||'フェーズ'+(i+1),number:++number,active:selected,selected},select:()=>choosePlaylistPhase(id),action:parent?undefined:()=>removePlaylistPhase(id)});
   row.dataset.phaseId=id;row.title=parent?'クリックしてシーケンスを編集。所属と順番はレイアウト側で変更します。':'クリックしてシーケンスを編集。ドラッグで再生順を変更';
   if(parent){row.classList.add('group-member');row.dataset.playlistGroup=parent;row.hidden=collapsed.has(parent);action.remove();row.draggable=false}else{action.title='プレイリストから外す（フェーズとタイムラインは残します）';action.setAttribute('aria-label',action.title);bindPlaylistReorder(row,id)}if(!desktop.matches){action.remove();row.title='タップしてシーケンスを再生';row.draggable=false}return row;
  }
  for(const key of visibleEntries){if(!key.startsWith('group:')){fragment.append(phaseRow(key));continue}
   const group=data.phaseGroups.find(group=>group.id===key.slice(6)),members=sequenceGroupMembers(group.id),isCollapsed=collapsed.has(key);
   const {row,grip,remove}=createListGroupView({name:group.name,active:groupEditor?.id===group.id,collapsed:isCollapsed,onToggle:()=>{if(collapsed.has(key))collapsed.delete(key);else collapsed.add(key);renderPlaylist()},onSelect:()=>choosePlaylistGroup(key),onUngroup:()=>removePlaylistPhase(key),ungroupTitle:'プレイリストから外す（元のグループとフェーズは残します）',ungroupLabel:group.name+'をプレイリストから外す'});
   row.dataset.playlistEntry=key;row.classList.toggle('group-expanded',!isCollapsed&&members.length>0);row.classList.toggle('contains-active-phase',members.includes(data.pageSequenceIds[data.page])&&!data.activePhaseGroup);row.tabIndex=0;row.setAttribute('role','button');row.addEventListener('keydown',event=>{if(event.target===row&&['Enter',' '].includes(event.key)){event.preventDefault();choosePlaylistGroup(key)}});bindPlaylistReorder(row,key);grip.draggable=desktop.matches;remove.hidden=!desktop.matches;remove.disabled=!!playback;fragment.append(row,...members.map(id=>phaseRow(id,key)));
  }
  list.replaceChildren(fragment);list.scrollTop=scroll;playlistView.hint.hidden=visibleEntries.length>0;syncPlaylistPlayback();
  schedulePlaylistGeometry();
 }
 function syncPlaylistSelection(){
  const selectedId=!groupEditor&&!data.activePhaseGroup?data.pageSequenceIds[data.page]:null;
  for(const row of playlistView.list.querySelectorAll('.page-tab')){const selected=row.dataset.phaseId===selectedId;row.classList.toggle('active',selected);row.classList.toggle('selected',selected)}
  for(const row of playlistView.list.querySelectorAll('.phase-group-heading')){const id=row.dataset.playlistEntry.slice(6);row.classList.toggle('active',groupEditor?.id===id);row.classList.toggle('contains-active-phase',!data.activePhaseGroup&&sequenceGroupMembers(id).includes(data.pageSequenceIds[data.page]))}
  syncPlaylistPlayback();
 }
 let playlistGeometryFrame=0;
 function schedulePlaylistGeometry(){if(playlistGeometryFrame)return;playlistGeometryFrame=requestAnimationFrame(()=>{playlistGeometryFrame=0;syncPlaylistGeometry()})}
 function syncPlaylistGeometry(){
  if(!active||playlistOwner!==data)return;const list=playlistView.list;if(!list.getClientRects().length||!list.clientWidth)return;
  const sample=list.querySelector('.page-tab:not([hidden])'),heading=list.querySelector('.phase-group-heading'),writes=[];
  if(sample&&heading){const style=getComputedStyle(heading),offset=Math.max(0,sample.querySelector('.page-tab-name').getBoundingClientRect().left-sample.getBoundingClientRect().left-parseFloat(style.paddingLeft)-parseFloat(style.borderLeftWidth))+'px';writes.push([list,'--group-name-offset',offset])}
  for(const header of list.querySelectorAll('.phase-group-heading.group-expanded')){const members=[...list.querySelectorAll('.group-member')].filter(row=>row.dataset.playlistGroup===header.dataset.playlistEntry),last=members.at(-1);if(last)writes.push([header,'--group-header-height',header.offsetHeight+'px'],[header,'--group-frame-height',(last.getBoundingClientRect().bottom-header.getBoundingClientRect().top)+'px'])}
  for(const [node,name,value]of writes)if(node.style.getPropertyValue(name)!==value)node.style.setProperty(name,value);
 }
 function installPlaylist(){
  const {section,heading,list}=createStaticPanel({id:'sequencePlaylist',title:'プレイリスト',titleId:'sequencePlaylistTitle',bodyId:'sequencePlaylistBody',listId:'sequencePlaylistRows',actions:[{id:'addPlaylistPhase',label:'プレイリストにフェーズ・グループを追加',text:'＋'}]});
  new ResizeObserver(schedulePlaylistGeometry).observe(list);
  section.classList.add('sequence-playlist','workspace-theme-ui','workspace-theme-scroll','workspace-theme-lists');section.hidden=true;section.style.setProperty('display','none','important');
  const hint=document.createElement('p');hint.className='hint sequence-playlist-hint';hint.textContent='＋からフェーズまたはグループを追加してください。';section.querySelector('.page-list-box').prepend(hint);
  const add=section.querySelector('#addPlaylistPhase');const menu=document.createElement('div');menu.id='sequencePlaylistAddMenu';menu.className='object-context-menu sequence-playlist-add-menu';menu.setAttribute('role','menu');menu.hidden=true;add.setAttribute('aria-haspopup','menu');add.setAttribute('aria-controls',menu.id);add.setAttribute('aria-expanded','false');document.body.append(menu);document.getElementById('contentPanel').append(section);window.Bolxiv.workspaceBackground?.refreshScopes(section);
  playlistView={section,add,menu,list:list,hint:section.querySelector('.sequence-playlist-hint')};
  add.onclick=()=>{if(!desktop.matches)return;if(!menu.hidden){closePlaylistMenu();return}const board=data,ids=new Set(playlistIds()),entries=new Set(playlistEntries());menu.replaceChildren();
   for(const group of data.phaseGroups||[]){const members=sequenceGroupMembers(group.id);if(!members.length)continue;const key=groupKey(group.id),included=entries.has(key),overlap=members.some(id=>ids.has(id));menu.append(createMenuAction({label:group.name+'（グループ）'+(included?'（追加済み）':overlap?'（配下のフェーズが追加済み）':''),disabled:included||overlap,onInvoke:()=>{if(data!==board)return;savePlaylist([...playlistEntries(),key]);choosePlaylistGroup(key)}}))}
   data.pages.forEach((_,i)=>{const id=data.pageSequenceIds[i];if(!sequencePhaseSupported(id))return;const included=ids.has(id);menu.append(createMenuAction({label:String(i+1).padStart(2,'0')+' '+data.pageNames[i]+(included?'（追加済み）':''),disabled:included,onInvoke:()=>{if(data!==board)return;savePlaylist([...playlistEntries(),id]);choosePlaylistPhase(id)}}))});addPhoneMenuClose(menu,closePlaylistMenu);setMenuOpen(menu,true,{trigger:add});const rect=add.getBoundingClientRect();menu.style.left=Math.max(8,Math.min(rect.left,innerWidth-menu.offsetWidth-8))+'px';menu.style.top=Math.max(8,Math.min(rect.bottom+4,innerHeight-menu.offsetHeight-8))+'px'};
  add.onkeydown=event=>{if(event.key==='ArrowDown'){event.preventDefault();if(menu.hidden)add.click();menu.querySelector('button:not(:disabled)')?.focus({preventScroll:true})}};
  bindMenuOutsideDismiss({menu,inside:[add],closeOnScroll:'user',onDismiss:closePlaylistMenu});
 }
 const modeAvailable=()=>storageReady&&!storageFailure&&!boardReadOnly&&!phaseComparisonActive()&&!Bolxiv.phaseMasters?.active&&!Bolxiv.pngPreview?.active;
 const targetSupported=()=>playlistSelected()&&activeBoardShape()!=='image4';
 const available=()=>modeAvailable()&&targetSupported();
 function placeSequenceEntry(){
  if(!view)return;const clear=view.clearButton,toolbar=view.button.parentElement;
  toolbar.insertBefore(view.button,clear);toolbar.insertBefore(view.separator,clear);
  view.root.setAttribute('aria-label',desktop.matches?'シーケンス編集':'シーケンス再生');
  view.root.querySelector('.motion-bottom').inert=!desktop.matches;view.root.querySelector('.motion-properties').inert=!desktop.matches;
  playlistView.addHome??=playlistView.add.parentElement;if(desktop.matches){if(playlistView.add.parentElement!==playlistView.addHome)playlistView.addHome.append(playlistView.add)}else playlistView.add.remove();
  playlistView.hint.textContent=desktop.matches?'＋からフェーズまたはグループを追加してください。':'PCでプレイリストにフェーズまたはグループを追加してください。';
 }
 function scheduleRefresh(){
  if(!view||queued)return;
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
 // Explicit phase/group scope switches change views, never sequence data/history.
 function alignScopeDisplay(){
  if(!active||!draft||view.scope.value==='playlist')return;
  const key=playlistCurrentGroup();if(view.scope.value==='group'&&!key){view.scope.value='phase';rememberViewSetting('motionPlaybackScope','phase')}
  if(!desktop.matches){syncPlaybackPosition();return}
  const id=view.scope.value==='group'?key?.slice(6):null;
  if((groupEditor?.id||null)===id)return;
  pausePlayback();finishScrub(null,true);finishMove(null,true);cancelCoordinatePreview();
  const state=captureEditorView(),phaseId=data.pageSequenceIds[data.page],board=data;
  rememberEditorView();
  const destination=id?groupViews.get(groupRecordKey(id)):phaseViewStates.get(phaseId);
  groupEditor=id?{id,board:data,editPhaseId:phaseId}:null;groupContext=null;data.activePhaseGroup=null;
  groupSwitch=true;try{owner=page=null;refresh()}finally{groupSwitch=false}
  const restored={...state,vertical:destination?.vertical||0,sectionScroll:destination?.sectionScroll||{},propertiesTop:destination?.propertiesTop||0};restoreEditorView(restored);
  requestAnimationFrame(()=>{if(active&&data===board&&mountedPhaseId===phaseId){followPlaybackTime();syncPlaybackPosition()}});
 }
 function captureEditorView(){return {time:draft.time,picked,objectIds:[...selectedObjects],band:selectedBand,recording:recordingBand,clips:[...selectedClips],keys:[...selectedKeys.values()].map(key=>({id:key.id,time:key.frame.time})),keyAnchor:keyAnchor?{id:keyAnchor.id,time:keyAnchor.frame.time}:null,horizontal:view.horizontal.scrollLeft,pixelsPerSecond,vertical:view.timelineScroll.scrollTop,sectionScroll:Object.fromEntries([...view.rows.querySelectorAll('.motion-row-section')].map(n=>[n.dataset.rowSection,n.scrollTop])),propertiesTop:view.root.querySelector('.motion-properties-body').scrollTop}}
 function rememberEditorView(){if(groupContext){rememberGroupView();return}if(active&&mountedPhaseId&&draft&&!unsupported)phaseViewStates.set(mountedPhaseId,captureEditorView())}
 function restoreEditorView(state){
  if(!state)return;
  const token=++viewRestoreToken,phaseId=mountedPhaseId,board=data;
  const band=draft.starts.find(group=>group.id===state.band),recording=draft.starts.find(group=>group.id===state.recording);if(recording)selectRecordingBand(recording);if(band)selectRecordingBand(band,{inspect:true});else if(state.picked&&rows.has(state.picked))selectObject(state.picked,{objectIds:state.objectIds});
  for(const id of state.clips||[])if(draft.starts.some(group=>group.id===id))selectedClips.add(id);updateClipSelection();
  for(const key of state.keys||[]){const frame=draft.tracks.get(key.id)?.find(frame=>frame.time===key.time),node=rows.get(key.id)?.markers.get(key.time);if(frame&&node)pickKey(key.id,frame,node,true)}
  if(state.keyAnchor)keyAnchor=selectedKeyRecords().find(key=>key.id===state.keyAnchor.id&&key.frame.time===state.keyAnchor.time)||keyAnchor;
  if(selectedKeys.size)syncKeySelection();
  setTime(state.time,{snap:false});
  requestAnimationFrame(()=>{if(token!==viewRestoreToken||!active||data!==board||mountedPhaseId!==phaseId)return;fit();syncTimelineScroll((state.horizontal||0)*pixelsPerSecond/(state.pixelsPerSecond||100));view.timelineScroll.scrollTop=state.vertical||0;for(const node of view.rows.querySelectorAll('.motion-row-section'))node.scrollTop=state.sectionScroll?.[node.dataset.rowSection]||0;view.root.querySelector('.motion-properties-body').scrollTop=state.propertiesTop||0;if(Number.isFinite(state.playlistTop))playlistView.list.scrollTop=state.playlistTop});
 }
 // Field editing is a temporary excursion; keep its return state out of saved data.
 function suspendForField(){
  if(!active)return null;pausePlayback();finishScrub(null,true);finishMove(null,true);cancelCoordinatePreview();
  const state={...captureEditorView(),groupEditorId:groupEditor?.id,board:data,phaseId:data.pageSequenceIds?.[data.page],phaseGroup:data.activePhaseGroup||null,scope:view.scope.value,historyTarget,playlistTop:playlistView.list.scrollTop};
  leave();return state;
 }
 function resumeFromField(state){
  if(!state||state.board!==data||!modeAvailable())return;
  const index=data.pageSequenceIds?.indexOf(state.phaseId);if(index<0)return;
  data.page=index;data.activePhaseGroup=state.phaseGroup&&data.phaseGroups?.some(group=>group.id===state.phaseGroup)?state.phaseGroup:null;
  if(state.groupEditorId)groupEditor={id:state.groupEditorId,board:data};view.scope.value=state.scope;enter({preservePhase:true});if(!active)return;
  restoreEditorView(state);historyTarget=state.historyTarget||'sequence';updateHistoryButtons();
 }
 function leave(){
  timeRange=null;if(view)paintTimeRange();
  clipNameEdit?.finish(false);
  view?.clearConfirmation?.close();closePlaylistMenu();closeSpeedMenu();closePhaseJump();
  cancelCoordinatePreview();
  closeSequenceMenu();if(!active)return;

  endRowReorder();
  finishTimelineResize(true);
  pausePlayback();
  finishScrub(null,true);
  finishMove(null,true);
  clearReferenceSelection();for(const frame of ghostFrames.values())frame.remove();ghostFrames.clear();rememberEditorView();mountedPhaseId=null;viewRestoreToken++;clearKeySelection();selectedObjects.clear();objectAnchor=null;selectedClips.clear();active=false;document.querySelector('.layout').classList.remove('motion-layout-active');
  document.dispatchEvent(new Event('sequence-mode-changed'));
  unlockContentEdits();if(playlistView)for(const panel of [playlistView.section,playlistView.playbackPanel]){panel.hidden=true;panel.style.setProperty('display','none','important')}
  if(layoutGridBefore){gridVisible=layoutGridBefore.visible;gridSpacing=layoutGridBefore.spacing;layoutGridBefore=null;updateGridToggle();stage.classList.toggle('grid-hidden',!gridVisible);stage.style.setProperty('--grid-step',(activeBoardShape()==='image4'&&gridSpacing===128?64:gridSpacing)+'px')}
  view.root.hidden=true;view.button.setAttribute('aria-pressed','false');view.button.title='シーケンスに切り替え';view.buttonLabel.textContent='レイアウト';
  for(const [node,inert] of locks)node.inert=inert;locks.clear();
  if(view.clearButtonState){for(const [key,value]of Object.entries(view.clearButtonState))if(value===null)view.clearButton.removeAttribute(key);else view.clearButton.setAttribute(key,value);view.clearButtonState=null}
  for(const [node,aria]of toolbarLocks){node.classList.remove('motion-toolbar-disabled');if(aria===null)node.removeAttribute('aria-disabled');else node.setAttribute('aria-disabled',aria)}toolbarLocks.clear();
  view.play.disabled=view.rewind.disabled=false;view.scale.inert=false;view.scale.removeAttribute('aria-disabled');view.root.querySelector('.motion-playhead-line-viewport').inert=false;view.clearButton.disabled=!!data.activePhaseGroup||boardReadOnly||phaseComparisonActive();unsupported=false;ownerGroup=null;
  view.preview.replaceChildren();preview=null;owner=page=null;picked=null;selectedBand=null;draft=null;activeKey=null;pickedItem=null;rows.clear();objects.clear();groupContext=null;groupPreviewCache.clear();if(groupLayoutDirty){groupLayoutDirty=false;prepareLayoutCurrentPage(data);render()}updateHistoryButtons();window.Bolxiv.editorMode?.remember('layout');
 }
 function revealObjectClip(id){
  if(unsupported||playback||pointerDrag||timeDrag)return;const clips=draft.starts.filter(clip=>clip.objectId===id),width=view.playbackViewportWidth;if(!clips.length||!width)return;
  const left=view.horizontal.scrollLeft,right=left+width,offset=groupOffset(),start=clip=>(offset+clip.time)/1000*pixelsPerSecond,end=clip=>(offset+clip.end)/1000*pixelsPerSecond;
  // Selecting a row must not jump away from one of its already visible clips.
  if(clips.some(clip=>end(clip)>left&&start(clip)<right))return;
  const distance=clip=>Math.max(left-end(clip),start(clip)-right,0),clip=clips.reduce((nearest,clip)=>distance(clip)<distance(nearest)?clip:nearest);
  syncTimelineScroll(start(clip)-12);
 }
 // Range selection follows visible list entries, not the insertion order of rows Map.
 function objectSelectionEntries(){
  const byRow=new Map();for(const [id,row]of rows){if(id===castRowId)continue;const node=row.track.closest('.motion-track-row');if(!byRow.has(node))byRow.set(node,[]);byRow.get(node).push(id)}
  const entries=[];for(const node of view.rows.querySelectorAll('.motion-track-row')){
   if(node.hidden||node.style.display==='none')continue;const ids=byRow.get(node)||[];if(!ids.length)continue;
   const members=[...node.querySelectorAll('.motion-row-member:not(.motion-member-absent)')].map(member=>member.dataset.memberId).filter(id=>ids.includes(id));
   if(members.length){for(const id of new Set(members))entries.push([id])}else entries.push(ids);
  }return entries;
 }
 function selectObjectRow(id,event,groupIds=null){
  if(id===castRowId){selectObject(id);revealObjectClip(id);return}
  const entries=objectSelectionEntries(),available=new Set(entries.flat()),targets=(groupIds||[id]).filter(id=>available.has(id)),next=new Set(selectedObjects);if(!targets.length)return;
  const anchorIndex=entries.findIndex(ids=>ids.includes(objectAnchor)),targetIndex=entries.findIndex(ids=>ids.includes(id));
  if(event.shiftKey&&anchorIndex>=0&&targetIndex>=0){if(!event.ctrlKey&&!event.metaKey)next.clear();for(const ids of entries.slice(Math.min(anchorIndex,targetIndex),Math.max(anchorIndex,targetIndex)+1))for(const value of ids)next.add(value)}
  else if(event.ctrlKey||event.metaKey){const remove=targets.every(id=>next.has(id));for(const value of targets)if(remove)next.delete(value);else next.add(value);objectAnchor=id}
  else{next.clear();for(const value of targets)next.add(value);objectAnchor=id}
  selectObject(next.has(id)?id:[...next].at(-1)||null,{objectIds:next});if(!groupIds&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey)revealObjectClip(picked);
 }
 function selectObject(id,{preserveKeys=false,preserveClips=false,objectIds=null}={}){
  if(!desktop.matches){selectedObjects.clear();selectedClips.clear();clearKeySelection();objectAnchor=null;selectedBand=null;pickedItem=null;picked=null;activeKey=null;return}
  clearReferenceSelection();view.empty.textContent='タイムラインからクリップまたはオブジェクトを選択してください。';cancelCoordinatePreview();selectedObjects.clear();for(const value of objectIds||[id])if(value!==castRowId&&rows.has(value)&&(!groupContext||sequenceObjects(current()).some(item=>item.id===value)))selectedObjects.add(value);if(!objectIds)objectAnchor=id;
  if(!preserveClips){selectedClips.clear();updateClipSelection()}
  if(!preserveKeys)clearKeySelection();

  selectedBand=null;view.bandFields.hidden=true;
  const item=unsupported?null:sequenceObjects(current()).find(object=>object.id===id&&!object.locked&&sequenceTarget(object));pickedItem=item||null;picked=item?.id||(!unsupported&&id===castRowId?castRowId:null);id=picked;
  const groupSelectedRows=new Set(groupContext?.units.filter(unit=>unit.refs.some(ref=>ref.span.index===data.page&&selectedObjects.has(ref.item.id))).map(unit=>unit.row));
  for(const row of [...view.rows.querySelectorAll('.motion-track-row'),...view.castRows.children]){const label=row.querySelector('button'),selected=groupSelectedRows.has(row)||selectedObjects.has(row.dataset.id)||picked===castRowId&&row.dataset.id===castRowId;if(label&&label.getAttribute('aria-pressed')!==String(selected))label.setAttribute('aria-pressed',String(selected));label?.classList.toggle('selected',selected);row.classList.toggle('selected',selected)}
  view.empty.hidden=!!item;view.fields.hidden=!item;
  for(const [objectId,node]of objects)node.classList.toggle('motion-object-selected',selectedKeys.size?objectId===picked:selectedObjects.has(objectId));
  paintSelectedGhosts();
  if(item){const recorded=recordingClipAt(id,draft.time),motion=recorded?ensureMotion(id,recorded):motionFor(id);if(motion)draft.activeMotions.set(id,motion.id);recordingBand=motion?.startId||null;showPosition(positionAt(item,propertyTime()));updateAppearanceControls()}
  updateClipSelection();markActiveKey();
 }
 function snapshot(){
  if(groupContext&&restoreGroupPreview())return;
  // Live preview shares canvas CSS; only exports need computed styles on every descendant.
  const fixedIds=new Set(sequenceObjects(current()).filter(item=>item.locked).map(item=>item.id));let copy;
  if(unsupported&&data.activePhaseGroup){copy=document.createElement('div');copy.className='phase-group-overview';Bolxiv.drawGroupPreview(copy,data.phaseGroups.find(group=>group.id===data.activePhaseGroup)?.name||'フェーズグループ')}else if(!unsupported&&sequenceObjects(current()).some(item=>item.visible===false)){
   // Build only missing sequence visuals with the shared object builder. Never
   // copy the whole content or rerender the live canvas to reveal hidden items.
   const temporary=[];
   try{current().forEach((item,index)=>{if(item.visible!==false||!sequenceTarget(item))return;const node=createCanvasObjectVisual(item,index,[]);temporary.push(node);layer.append(node);updateObjectTileClip(item,node)});copy=cloneMotionStage()}
   finally{for(const node of temporary)node.remove()}
  }else copy=cloneMotionStage();
  if(!unsupported){const unified=sequenceObjects(current()).filter(item=>item.sequenceUnifiedMembers),memberIds=new Set(unified.flatMap(item=>item.sequenceUnifiedMembers.map(o=>o.id)));for(const node of copy.querySelectorAll('.obj'))if(memberIds.has(node.dataset.id))node.remove();const target=copy.querySelector('#objects');prepareSequenceGroupVisuals(unified.filter(sequenceTarget));for(const item of unified){if(!sequenceTarget(item))continue;const node=createCanvasObjectVisual(item,0,[]);node.dataset.motionOpacity='1';node.dataset.motionDisplay='block';target.append(node)}}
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
  view.connectionLookup=new Map(sequenceObjects(current()).map(item=>[item.id,item]));view.connectedFollowers=sequenceObjects(current()).filter(item=>supportsCenterFollow(item)&&item.followTargetId&&objects.has(item.id));view.connectedLines=sequenceObjects(current()).filter(item=>item.type==='segment'&&item.lineConnections&&objects.has(item.id));
  copy.inert=unsupported;view.preview.replaceChildren(copy);view.preview.inert=unsupported||!desktop.matches;preview=copy;
  copy.dataset.motionPositionWidth=String(copy.clientWidth);copy.dataset.motionPositionHeight=String(copy.clientHeight);
  installCastPreview();fit();rememberGroupPreview();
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
  const excluded=new Set(sequenceObjects(current()).filter(item=>item.sequenceExcluded===true||!unsupported&&!sequenceObject(item)).map(item=>item.id));
  for(const node of copy.querySelectorAll('.obj'))if(excluded.has(node.dataset.id))node.remove();
  for(const node of copy.querySelectorAll('.obj')){const source=sources.get(node.dataset.id);if(source){const style=getComputedStyle(source);node.dataset.motionDisplay=style.display;node.dataset.motionOpacity=style.opacity}}
  for(const node of copy.querySelectorAll('.selected,.selected-many,.has-selection-controls,.group-member-selected'))node.classList.remove('selected','selected-many','has-selection-controls','group-member-selected');
  return copy;
 }
 function sizeTimeline(){
  if(!active||!view||!desktop.matches)return;
  const style=getComputedStyle(view.root),inner=view.root.clientHeight-parseFloat(style.paddingTop)-parseFloat(style.paddingBottom),max=Math.max(120,inner-160-2*parseFloat(style.rowGap)-view.resize.offsetHeight),min=120;
  const standard=view.root.querySelector('.motion-timeline-title').offsetHeight+252+2+view.root.querySelector('.motion-horizontal-scroll').offsetHeight;
  const height=Math.round(Math.max(min,Math.min(max,preferredTimelineHeight??standard)));
  if(view.root.style.getPropertyValue('--motion-timeline-height')!==height+'px')view.root.style.setProperty('--motion-timeline-height',height+'px');
  view.resize.setAttribute('aria-valuemin',String(min));view.resize.setAttribute('aria-valuemax',String(Math.floor(max)));view.resize.setAttribute('aria-valuenow',String(height));
 }
 function finishTimelineResize(cancel=false){
  const gesture=timelineResize;if(!gesture)return;timelineResize=null;
  if(gesture.kind==='sections'){if(cancel)groupRowRatio=gesture.ratio;else rememberViewSetting('motionGroupRowRatio',groupRowRatio);gesture.node.classList.remove('resizing');if(gesture.node.hasPointerCapture(gesture.id))gesture.node.releasePointerCapture(gesture.id);applyGroupRowRatio();return}
  if(cancel)preferredTimelineHeight=gesture.preferred;
  else rememberViewSetting('motionTimelineHeight',preferredTimelineHeight);
  view.resize.classList.remove('resizing');
  if(view.resize.hasPointerCapture(gesture.id))view.resize.releasePointerCapture(gesture.id);
  sizeTimeline();
 }
 function fit(){
  if(!active)return;
  paintTimeRange();
  if(desktop.matches){const scroller=view.rows.querySelector('.motion-row-section:not([hidden])')||view.root.querySelector('.motion-timeline-scroll'),horizontal=view.root.querySelector('.motion-horizontal-scroll'),gutter=horizontal.offsetHeight+'px';
  if(view.root.style.getPropertyValue('--motion-scrollbar-height')!==gutter)view.root.style.setProperty('--motion-scrollbar-height',gutter);
  sizeTimeline();
  const verticalGutter=(scroller.offsetWidth-scroller.clientWidth)+'px';
  if(view.root.style.getPropertyValue('--motion-vertical-scrollbar')!==verticalGutter)view.root.style.setProperty('--motion-vertical-scrollbar',verticalGutter);
  view.playbackViewportWidth=Math.max(1,scroller.clientWidth-178);view.horizontalWidth=horizontal.clientWidth;view.phaseLabelViewportWidth=Math.max(1,view.groupBoundaries.parentElement.clientWidth-12);paintPhaseNames();
  const visibleTimeWidth=Math.max(1,scroller.clientWidth-162)+'px';
  if(view.root.style.getPropertyValue('--motion-visible-time-width')!==visibleTimeWidth)view.root.style.setProperty('--motion-visible-time-width',visibleTimeWidth);
  syncTimelineExtent();
  }
  if(!preview)return;
  const scale=Math.max(.05,Math.min((view.viewport.clientWidth-24)/640,(view.viewport.clientHeight-24)/640,1));view.previewScale=scale;
  view.preview.style.width=view.preview.style.height=640*scale+'px';preview.style.transformOrigin='0 0';preview.style.transform='scale('+scale+')';
 }
 function appendTimelineRow(id,title,item=null){
  if(!desktop.matches)return;
  const row=document.createElement('div');row.className='motion-track-row';row.dataset.id=id;
   const button=document.createElement('button');button.type='button';button.className='motion-track-label';configureListRow(button);const icon=document.createElement(item?'img':'span');icon.className='motion-object-icon'+(item?'':' motion-cast-icon');if(item){icon.draggable=false;icon.src=layerObjectIcon(item);icon.alt=''}else icon.setAttribute('aria-hidden','true');const label=document.createElement('span');label.textContent=title;button.append(icon,label);button.title=label.textContent;button.setAttribute('aria-pressed','false');
   if(item)bindRowReorder(button,id);
   button.onclick=event=>selectObjectRow(id,event);const track=document.createElement('div');track.className='motion-track';track.setAttribute('aria-label',button.textContent+'の時間軸');track.onpointerdown=event=>{if(event.target.closest('.motion-keyframe,.motion-row-clip'))return;selectObject(id);chooseTime(event,track)};const trackViewport=document.createElement('div');trackViewport.className='motion-track-viewport';trackViewport.append(track);trackViewport.onpointerdown=event=>{if(event.target===trackViewport)track.onpointerdown?.(event)};row.append(button,trackViewport);(id===castRowId?view.castRows:view.rows).append(row);rows.set(id,{id,track,label:title,markers:new Map()});
 }
 function prepareSequenceDraftForLayout(sequenceId,itemsPage){
  const ids=new Set(sequenceObjects(itemsPage).map(item=>item.id)),missing=new Set();let pruned=false;for(const map of [draft.tracks,draft.bases,draft.motions,draft.activeMotions])for(const id of map.keys())if(!ids.has(id))missing.add(id);for(const clip of draft.starts)if(!castClip(clip)&&clip.objectId&&!ids.has(clip.objectId))missing.add(clip.objectId);archiveRemovedObjects(sequenceId,draft,missing);for(const id of missing){for(const map of [draft.tracks,draft.bases,draft.motions,draft.activeMotions])map.delete(id);pruned=true}
  const keptStarts=draft.starts.filter(group=>castClip(group)||!group.objectId||ids.has(group.objectId));if(keptStarts.length!==draft.starts.length){draft.starts=keptStarts;pruned=true}
  normalizeClipGroups();
  const front=objectLayerBlocks(sequenceObjects(itemsPage).slice().reverse()).flat().map(item=>item.id);
  if(draft.order){const seen=new Set(draft.order.filter(id=>ids.has(id))),next=[...seen,...front.filter(id=>!seen.has(id))];if(next.length!==draft.order.length||next.some((id,i)=>id!==draft.order[i])){draft.order=next;pruned=true}}
  const items=new Map(sequenceObjects(itemsPage).map(item=>[item.id,item])),editable=(draft.order||front).map(id=>items.get(id)).filter(item=>sequenceTarget(item)&&!item.locked);
  for(const item of editable)if(!draft.motions.has(item.id))draft.motions.set(item.id,[]);
  return {editable,pruned};
 }
 function refresh(){
  if(active){preparePlaylistEntries();lockContentEdits();renderPlaylist()}
  const enabled=modeAvailable();view.button.hidden=false;view.separator.hidden=false;view.button.disabled=!enabled;if(storageFailure)view.button.title='シーケンスの保存先を読み込めません。再読み込みしてください';
  if(!enabled){leave();return}
  if(!active)return;
  if(!data.activePhaseGroup&&data.pageGroupIds?.[data.page]){let last=groupPhaseSelections.get(data);if(!last){last=new Map();groupPhaseSelections.set(data,last)}last.set(data.pageGroupIds[data.page],data.pageSequenceIds[data.page])}
  if(groupEditor&&(groupEditor.board!==data||!playlistEntries().includes(groupKey(groupEditor.id))))groupEditor=null;const nextGroup=groupEditor?groupKey(groupEditor.id):data.activePhaseGroup||null,nextUnsupported=!targetSupported();
  if(owner===data&&page===current()&&ownerGroup===nextGroup&&unsupported===nextUnsupported){if(preview){preview.classList.toggle('grid-hidden',!gridVisible);const step=stage.style.getPropertyValue('--grid-step');if(preview.style.getPropertyValue('--grid-step')!==step)preview.style.setProperty('--grid-step',step)}return;}
  invalidatePlaybackRange();buildGroupContext();if(!groupContext)groupLayoutDirty=false;const nextPhaseId=playlistSelected()?data.pageSequenceIds?.[data.page]:null,phaseChanged=mountedPhaseId!==nextPhaseId;viewRestoreToken++;
  clearReferenceSelection();view.clearConfirmation.close();closePhaseJump();closeSequenceMenu();pausePlayback();finishScrub(null,true);finishMove(null,true);if(phaseChanged&&!groupSwitch)rememberEditorView();mountedPhaseId=nextPhaseId;clearKeySelection();selectedObjects.clear();objectAnchor=null;selectedClips.clear();recordingBand=selectedBand=null;view.root.style.removeProperty('--motion-cursor-color');owner=data;page=current();ownerGroup=nextGroup;unsupported=nextUnsupported;picked=null;activeKey=null;pickedItem=null;rows.clear();objects.clear();
  view.play.disabled=view.rewind.disabled=unsupported;view.scale.inert=unsupported;view.scale.setAttribute('aria-disabled',String(unsupported));view.root.querySelector('.motion-playhead-line-viewport').inert=unsupported;view.clearButton.disabled=unsupported||!desktop.matches;
  if(unsupported){timelineDurationMs=10000;syncTimelineExtent();draft={time:0,bases:new Map(),tracks:new Map(),starts:[],motions:new Map(),activeMotions:new Map()};view.rows.replaceChildren();view.castRows.replaceChildren();renderGroupBoundaries();reportStartError();renderStarts();selectObject(null);if(playlistSelected())snapshot();else{view.preview.replaceChildren();preview=null}setTime(0,{snap:false});fit();syncTimelineScroll(0);updateHistoryButtons();return}
  const sequenceId=data.pageSequenceIds[data.page];draft=drafts.get(sequenceId);
  if(!draft){try{draft=pendingSequenceRecord(sequenceId)?decodeDraft(pendingSequenceRecord(sequenceId)):{time:0,bases:new Map(),tracks:new Map(),starts:[],motions:new Map(),activeMotions:new Map()};drafts.set(sequenceId,draft)}catch(error){storageFailure=error;leave();view.button.disabled=true;view.button.title=error.message;reportStorageFailure(error);return}}
  timelineDurationMs=groupContext?groupContext.total:timelineExtentForClips();syncTimelineExtent();
  recordingBand=null;view.root.style.removeProperty('--motion-cursor-color');
  const prepared=prepareSequenceDraftForLayout(sequenceId,page);
  const {editable}=prepared;
  if(prepared.pruned)sequenceHistories.delete(draft);
  sequenceHistory();
  if(prepared.pruned||draft.migrated){draft.migrated=false;const result=performSequenceDraftCommit();if(result){try{publishSequenceWrite(result.groupNotice)}finally{publishSequenceWrite(result.notice)}}}
  view.rows.replaceChildren();view.castRows.replaceChildren();
  reportStartError();
  if(groupContext)renderGroupRows();else{appendTimelineRow(castRowId,'キャストバー');
  for(const item of editable){
   appendTimelineRow(item.id,objectTitle(item),item);
   for(const frame of draft.tracks.get(item.id)||[])renderMarker(item.id,frame.time);
  }}
  renderGroupBoundaries();renderStarts();selectObject(null);snapshot();if(phaseChanged&&!skipPhaseRestore&&!groupContext)restoreEditorView(phaseViewStates.get(nextPhaseId)||{time:draft.time});else{setTime(draft.time,{snap:false});if(phaseChanged){syncTimelineScroll(0);view.timelineScroll.scrollTop=0;view.root.querySelector('.motion-properties-body').scrollTop=0}}
  updateHistoryButtons();
 }
 function enter({preservePhase=false}={}){
  resetSequenceObjectViews();
  if(!modeAvailable())return;historyTarget='sequence';
  closeObjectContextMenu();closeColorPopovers();document.dispatchEvent(new Event('menu-context-changing'));
  layoutGridBefore={visible:gridVisible,spacing:gridSpacing};const saved=viewSettings.sequenceGrid;
  gridVisible=typeof saved?.visible==='boolean'?saved.visible:true;gridSpacing=[8,16,32,64,128].includes(saved?.spacing)?saved.spacing:32;updateGridToggle();stage.classList.toggle('grid-hidden',!gridVisible);stage.style.setProperty('--grid-step',gridSpacing+'px');
  active=true;for(const panel of [playlistView.section,playlistView.playbackPanel]){panel.hidden=false;panel.style.removeProperty('display')}const first=playlistIds()[0];if(!preservePhase&&!playlistSelected()&&first){data.activePhaseGroup=null;data.page=data.pageSequenceIds.indexOf(first);selectedIds=[];selected=null;individualGroupSelection=null;prepareLayoutCurrentPage(data);render()}view.root.hidden=false;view.button.setAttribute('aria-pressed','true');view.button.title='レイアウトに戻る';view.buttonLabel.textContent='シーケンス';
  document.querySelector('.layout').classList.add('motion-layout-active');
  document.dispatchEvent(new Event('sequence-mode-changed'));
  for(const node of [view.source,document.getElementById('toggleObjectList')])lock(node);
  for(const node of view.button.parentElement.querySelectorAll('button:not(#motionToggle):not(#gridToggle):not(#clearBtn):not(.phone-content-icon):not(.phone-display-menu-toggle):not(.phone-icon-help-toggle)')){lock(node);toolbarLocks.set(node,node.getAttribute('aria-disabled'));node.setAttribute('aria-disabled','true');node.classList.add('motion-toolbar-disabled')}
  view.clearButtonState={title:view.clearButton.getAttribute('title'),'aria-label':view.clearButton.getAttribute('aria-label')};view.clearButton.title='表示中フェーズのタイムラインをすべて削除';view.clearButton.setAttribute('aria-label',view.clearButton.title);
  owner=page=null;refresh();alignScopeDisplay();if(active)window.Bolxiv.editorMode?.remember('sequence');
 }
 // Tutorial adapters are restricted to the disposable practice content.
 function prepareTutorial(id,display=false){
  if(!data.tutorialPracticeId)return;const phaseId=data.pageSequenceIds[data.page],value={time:0,bases:new Map(),tracks:new Map(),starts:[],motions:new Map(),activeMotions:new Map()};
  if(display){value.starts.push({id:'tutorial-clip',objectId:id,name:'表示の練習',time:0,end:6000});value.motions.set(id,[{id:'tutorial-motion',name:'表示の練習',startId:'tutorial-clip'}]);value.activeMotions.set(id,'tutorial-motion')}
  drafts.set(phaseId,value);data.sequencePlaylist=[phaseId];view.scope.value='phase';owner=page=null;
  if(display){enter({preservePhase:true});selectObject(id)}
 }
 function tutorialState(id){if(!active||!data.tutorialPracticeId)return null;return {time:draft.time,playing:!!playback,end:sequenceEnd(),clips:draft.starts.filter(clip=>clip.objectId===id),keys:draft.tracks.get(id)||[]}}
 function discardTutorial(board){if(!board?.tutorialPracticeId)return;if(active&&data===board)leave();crossPhaseHistories.delete(board);playlistHistories.delete(board);for(const id of board.pageSequenceIds||[]){const value=drafts.get(id);if(value)sequenceHistories.delete(value);drafts.delete(id);phaseViewStates.delete(id);removedSequenceObjects.delete(id)}}
 function install(){
  if(view)return;
  const source=document.getElementById('objectLayerPanel'),heading=document.querySelector('.right>.layer-group>.board-title-row'),toolbar=heading.querySelector('.board-display-toolbar'),clear=document.getElementById('clearBtn');
  const button=document.createElement('button');button.id='motionToggle';button.type='button';button.className='board-grid-toggle';button.title='シーケンスに切り替え';button.setAttribute('aria-label','レイアウトとシーケンスを切り替え');button.setAttribute('aria-pressed','false');button.setAttribute('aria-controls','motionWorkspace');
  button.innerHTML='<svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 4h2v2H3zM3 10h2v2H3zM8 5h9M8 11h3M12 9l5 4-5 4Z"/></svg>';
  const separator=document.createElement('span');separator.className='board-toolbar-separator motion-entry-separator';separator.setAttribute('aria-hidden','true');toolbar.insertBefore(button,clear);toolbar.insertBefore(separator,clear);
  const buttonLabel=document.createElement('span');buttonLabel.textContent='レイアウト';button.append(buttonLabel);
  const root=document.createElement('section');root.id='motionWorkspace';root.className='motion-workspace';root.hidden=true;root.setAttribute('aria-label','シーケンス編集');
  root.innerHTML='<div class="motion-canvas-area"><div class="motion-canvas-viewport"><div class="motion-preview"></div></div><div class="motion-navigation-slot"></div><div class="motion-sidebar"><section class="motion-properties motion-card property-control-surface workspace-theme-ui workspace-theme-properties workspace-theme-scroll"><h3>キーフレームプロパティ</h3><div class="motion-properties-body"><p class="hint motion-empty">タイムラインからクリップまたはオブジェクトを選択してください。</p><div class="motion-fields" hidden><strong class="motion-object-name"><img class="motion-object-icon" alt="" aria-hidden="true" hidden><span></span></strong><label><span class="motion-time-label">時刻（秒）</span><input data-motion-time type="number" min="0" max="300" step="0.1" value="0" disabled title="選択したキーフレームの時刻（複数選択時はまとめて移動）"></label><div class="field coordinate-fields motion-position-fields"></div><label class="motion-visibility">表示<select data-motion-visible>'+appearanceOptionsMarkup()+'</select></label></div><p class="hint">行を選択し、プレイヘッド右の＋で1秒のクリップを追加します。クリップは右クリックメニューまたはDeleteで削除します。</p><p class="hint">位置や表示を変更するとキーフレーム（◆）が作成され、クリップと一緒に移動します。</p><p class="hint">シーケンスはブラウザー内に自動保存します。コンテンツJSONにも保存できます。Google Driveにログインすると、シーケンスとプレイリストも同期します。</p></div></section></div></div><div class="motion-bottom"><div class="motion-playback"><div class="motion-playback-buttons"><button type="button" class="btn canvas-navigation-action" data-motion-rewind title="先頭へ戻る" aria-label="先頭へ戻る"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 3h2v14H3zM16 3v14L6 10z"/></svg></button><button type="button" class="btn canvas-navigation-action" data-motion-play title="再生" aria-label="再生" aria-pressed="false">'+playbackButtonMarkup(false)+'</button><button type="button" class="btn canvas-navigation-action" data-motion-speed title="再生速度" aria-label="再生速度" aria-haspopup="menu" aria-controls="motionSpeedMenu" aria-expanded="false">1×</button><select class="property-select-control" data-motion-scope aria-label="再生範囲" title="再生範囲"><option value="phase">このフェーズ</option><option value="playlist">プレイリスト</option><option value="group">このグループ</option></select></div><input data-motion-seek type="range" min="0" max="0" step="100" value="0" aria-label="再生位置" title="ドラッグして再生位置を変更"><output aria-label="再生位置と全体の長さ">0.0 / 0.0 秒</output></div><section class="motion-timeline motion-card"><h3><span class="motion-timeline-caption">タイムライン</span><span class="motion-time-scale" aria-label="タイムルーラー" role="slider" tabindex="0" aria-valuemin="0" aria-valuemax="10" aria-valuenow="0"><span>0秒</span><span>2秒</span><span>4秒</span><span>6秒</span><span>8秒</span><span>10秒</span><span class="motion-playhead" aria-hidden="true" title="ドラッグして再生位置を変更"></span></span></h3><div class="motion-timeline-scroll"><div class="motion-track-rows motion-object-list"></div><p class="hint motion-timeline-hint" hidden></p></div></section></div>';
  const resize=document.createElement('div');resize.className='pane-height-resize motion-timeline-resize';resize.tabIndex=0;resize.setAttribute('role','separator');resize.setAttribute('aria-orientation','horizontal');resize.setAttribute('aria-label','時間軸とキャンバスの高さ調整');resize.title='ドラッグまたは上下キーで高さ調整';root.querySelector('.motion-bottom').before(resize);
  const timeline=root.querySelector('.motion-timeline'),timelineScroll=timeline.querySelector('.motion-timeline-scroll');timeline.append(timeline.querySelector('.motion-timeline-hint'));
  const timelineTitle=timeline.querySelector('h3');timelineTitle.classList.add('motion-timeline-title');const ruler=timelineTitle.querySelector('.motion-time-scale'),rulerContent=document.createElement('div');rulerContent.className='motion-ruler-content';rulerContent.append(ruler);const timelineHeader=document.createElement('div');timelineHeader.className='motion-timeline-header';timelineHeader.append(rulerContent);timelineTitle.append(timelineHeader);
  const castRows=document.createElement('div');castRows.className='motion-cast-rows motion-object-list';timelineTitle.after(castRows);
  const startError=document.createElement('p');startError.className='motion-start-error hint';startError.setAttribute('role','status');root.querySelector('.motion-properties-body').append(startError);
  const horizontal=document.createElement('div');horizontal.className='motion-horizontal-scroll';horizontal.setAttribute('aria-label','時間軸の横スクロール');horizontal.innerHTML='<div></div>';timeline.append(horizontal);
  timeline.dataset.atStart='true';
  horizontal.addEventListener('scroll',()=>syncTimelineScroll(horizontal.scrollLeft),{passive:true});
  const scale= root.querySelector('.motion-time-scale');
  scale.querySelectorAll('span:not(.motion-playhead)').forEach(tick=>tick.remove());
  for(let time=0;time<=10000;time+=1000){const tick=document.createElement('span');tick.dataset.rulerTime=String(time);tick.textContent=(time/1000)+'秒';if(time===10000)tick.className='motion-last-tick';placeMarker(tick,time);scale.insertBefore(tick,scale.querySelector('.motion-playhead'))}
  const headLineViewport=document.createElement('div');headLineViewport.className='motion-playhead-line-viewport';headLineViewport.setAttribute('aria-hidden','true');headLineViewport.innerHTML='<div class="motion-playhead-line-track"><span class="motion-playhead-line"></span></div>';timeline.append(headLineViewport);headLineViewport.querySelector('.motion-playhead-line').onpointerdown=event=>{const key=keyAtPointer(event),clip=document.elementsFromPoint(event.clientX,event.clientY).map(node=>node.closest?.('.motion-row-clip')).find(node=>node&&view.root.contains(node));if(key)key.onpointerdown(event);else if(clip)clip.onpointerdown(event);else chooseTime(event,scale)};
  const snapGuide=document.createElement('span');snapGuide.className='motion-snap-guide';snapGuide.hidden=true;headLineViewport.querySelector('.motion-playhead-line-track').append(snapGuide);
  const groupLines=document.createElement('div');groupLines.className='motion-phase-lines';const phaseLineViewport=document.createElement('div');phaseLineViewport.className='motion-phase-line-viewport';phaseLineViewport.setAttribute('aria-hidden','true');const phaseLineTrack=document.createElement('div');phaseLineTrack.className='motion-playhead-line-track';phaseLineTrack.append(groupLines);phaseLineViewport.append(phaseLineTrack);timeline.append(phaseLineViewport);const headLine=headLineViewport.querySelector('.motion-playhead-line');headLine.onpointermove=event=>{if(!timeDrag)headLine.style.cursor=keyAtPointer(event)||document.elementsFromPoint(event.clientX,event.clientY).some(node=>node.closest?.('.motion-row-clip'))?'grab':''};headLine.onpointerleave=()=>headLine.style.removeProperty('cursor');
  source.before(root);
  installPlaylist();
  view={root,source,button,separator,buttonLabel,snapGuide,horizontal,timelineScroll,timelineHeader,castRows,groupLines,propertiesTitle:root.querySelector('.motion-properties h3'),play:root.querySelector('[data-motion-play]'),rewind:root.querySelector('[data-motion-rewind]'),scale:root.querySelector('.motion-time-scale'),elapsed:root.querySelector('.motion-playback output'),timeInput:root.querySelector('[data-motion-time]'),navigationSlot:root.querySelector('.motion-navigation-slot'),preview:root.querySelector('.motion-preview'),viewport:root.querySelector('.motion-canvas-viewport'),rows:root.querySelector('.motion-track-rows'),timelineHint:root.querySelector('.motion-timeline-hint'),empty:root.querySelector('.motion-empty'),fields:root.querySelector('.motion-fields'),name:root.querySelector('.motion-object-name>span'),nameIcon:root.querySelector('.motion-object-name>img'),timeLabel:root.querySelector('.motion-time-label'),visible:root.querySelector('[data-motion-visible]')};
  // Move the existing control DOM once; references and playback handlers stay shared.
  const {section:playbackPanel,box:playbackBody}=createStaticPanel({id:'sequencePlaybackPanel',title:'プレイコントロール',titleId:'sequencePlaybackTitle',bodyId:'sequencePlaybackBody'});
  playbackPanel.classList.add('sequence-playback-panel','workspace-theme-ui');playbackPanel.hidden=true;playbackPanel.style.setProperty('display','none','important');
  playbackPanel.classList.remove('page-controls','static-phase-list-panel');playbackPanel.classList.add('motion-card');const playbackTitle=document.createElement('h3');playbackTitle.id='sequencePlaybackTitle';const playbackCaption=document.createElement('span');playbackCaption.textContent='プレイコントロール';playbackTitle.append(playbackCaption,view.elapsed);view.elapsed.setAttribute('aria-label','現在のフェーズの再生位置と長さ');playbackPanel.firstElementChild.replaceWith(playbackTitle);
  playbackBody.append(root.querySelector('.motion-playback'));const sidebar=root.querySelector('.motion-sidebar');root.append(sidebar);sidebar.prepend(playbackPanel);window.Bolxiv.workspaceBackground?.refreshScopes(playbackPanel);playlistView.playbackPanel=playbackPanel;
  for(const axis of ['x','y']){const control=createPropertyNumberField({label:axis.toUpperCase()+'座標',rangeId:'motionPosition'+axis.toUpperCase(),numberId:'motionPosition'+axis.toUpperCase()+'Spin',valueId:'motionPosition'+axis.toUpperCase()+'Value',value:0,unit:' px',min:0,max:640,step:1,className:'motion-position-axis',linkLabel:true});view.fields.querySelector('.motion-position-fields').append(control.field);control.number.setAttribute('data-motion-'+axis,'');control.range.setAttribute('data-motion-'+axis+'-range','');view[axis]=control.number;view[axis+'Range']=control.range;view[axis+'Value']=control.value;control.number.disabled=control.range.disabled=true;
   bindPropertyEditSession([control.range],{onInput:input=>previewCoordinate(axis,input),onFinish:finishCoordinatePreview,onCancel:cancelCoordinatePreview,keyboard:true});}
  const moveRow=document.createElement('label');moveRow.className='property-control-label';moveRow.innerHTML='移動方法<select class="property-select-control" data-motion-move-method><option value="mixed" hidden disabled>混在</option><option value="linear">等速</option><option value="in">加速</option><option value="out">減速</option><option value="in-out">加速・減速</option></select>';view.timeInput.parentElement.after(moveRow);view.moveMethod=moveRow.querySelector('select');view.moveMethod.disabled=true;view.moveMethod.onchange=changeMoveMethod;
  view.clearButton=clear;view.clearConfirmation=createConfirmationView({id:'motionClearTimelineDialog',messageId:'motionClearTimelineMessage',cancelId:'motionClearTimelineCancel',confirmId:'motionClearTimelineConfirm',autofocus:true,captureEscape:true,onConfirm:clearTimeline});
  clear.addEventListener('click',event=>{if(!active)return;event.preventDefault();event.stopImmediatePropagation();requestClearTimeline()},true);
  button.onclick=()=>active?leave():enter();
  Object.assign(view,{startError,startControls:[],startButtons:new Map()});
  const phaseHeader=document.createElement('div');phaseHeader.className='motion-group-phase-header panel-surface-controls';phaseHeader.hidden=true;phaseHeader.innerHTML='<button type="button" class="motion-phase-jump" aria-label="フェーズを選んで移動" title="フェーズを選んで移動" aria-haspopup="menu" aria-controls="motionPhaseJumpMenu" aria-expanded="false"><span class="motion-object-icon" aria-hidden="true"></span><span class="motion-phase-label">フェーズ ▾</span></button><div class="motion-phase-viewport"><div class="motion-phase-strip"></div></div>';timelineTitle.after(phaseHeader);view.groupPhaseHeader=phaseHeader;view.groupBoundaries=phaseHeader.querySelector('.motion-phase-strip');installGroupPhaseJump();
  timelineTitle.oncontextmenu=event=>{if(!groupContext||event.target.closest('.motion-time-scale,button,input,textarea,select'))return;event.preventDefault();openGroupRowMenu(event,null)};

  const addSlot=document.createElement('span');addSlot.className='motion-row-add-slot panel-surface-controls';view.addSlot=addSlot;view.bandAddActions=[];
  for(let index=0;index<2;index++)createClipAddButton(index);
  const bandFields=document.createElement('div');bandFields.className='motion-band-fields';bandFields.hidden=true;bandFields.innerHTML='<label>クリップ名<input type="text" maxlength="80" data-motion-band-name></label><div class="motion-coordinates"><label>開始（秒）<input type="number" min="0" max="300" step="0.1" data-motion-band-start></label><label>終了（秒）<input type="number" min="0" max="300" step="0.1" data-motion-band-end></label></div>';view.fields.after(bandFields);
  const groupColorRow=document.createElement('div');groupColorRow.className='motion-group-color';groupColorRow.hidden=true;groupColorRow.innerHTML='<label>グループ色</label><div class="motion-coordinates motion-group-color-controls"><div data-motion-group-color></div><button type="button" class="btn" data-motion-group-color-reset>標準に戻す</button></div>';bandFields.append(groupColorRow);view.groupColorRow=groupColorRow;view.groupColor=groupColorRow.querySelector('[data-motion-group-color]');view.groupColorReset=groupColorRow.querySelector('[data-motion-group-color-reset]');view.groupColorReset.onclick=()=>setClipGroupColor(null);
  Object.assign(view,{bandFields,bandName:bandFields.querySelector('[data-motion-band-name]'),bandStart:bandFields.querySelector('[data-motion-band-start]'),bandEnd:bandFields.querySelector('[data-motion-band-end]')});
  const castPositionRow=document.createElement('label');castPositionRow.className='property-control-label motion-cast-position';castPositionRow.hidden=true;castPositionRow.innerHTML='表示位置<select class="property-select-control" data-motion-cast-position><option value="mixed" disabled hidden>混在</option><option value="top">上</option><option value="middle">中央</option><option value="bottom">下</option></select>';bandFields.append(castPositionRow);view.castPositionRow=castPositionRow;view.castPosition=castPositionRow.querySelector('select');view.castPosition.onchange=changeCastPosition;
  const appearanceFields=document.createElement('div');appearanceFields.className='motion-appearance';appearanceFields.hidden=true;view.visible.closest('label').after(appearanceFields);
  const appearanceControl=installSequenceNumber(appearanceFields,'AppearanceDuration','所要時間',' 秒',.1,60,.1,()=>changeVisibility({target:view.appearanceDuration}));appearanceControl.number.dataset.motionAppearanceDuration='';appearanceControl.range.dataset.motionAppearanceDurationRange='';Object.assign(view,{appearanceFields,appearanceDurationControl:appearanceControl,appearanceDuration:appearanceControl.number,appearanceDurationRow:appearanceControl.field});
  const effectFields=document.createElement('div');effectFields.className='motion-effect-fields';effectFields.innerHTML='<label class="motion-effect-type">エフェクト<select data-motion-effect><option value="mixed" disabled hidden>混在</option><option value="none">なし</option><option value="scale">拡大・縮小</option><option value="rotate">回転</option></select></label>';appearanceFields.after(effectFields);view.effectType=effectFields.querySelector('select');view.effectType.onchange=()=>changeTransform('type');
  const effectValue=installSequenceNumber(effectFields,'EffectValue','設定値','',0,400,1,()=>changeTransform('value')),effectTime=installSequenceNumber(effectFields,'EffectDuration','所要時間',' 秒',.1,60,.1,()=>changeTransform('duration'));effectValue.number.dataset.motionEffectValue='';effectValue.range.dataset.motionEffectValueRange='';effectTime.number.dataset.motionEffectDuration='';effectTime.range.dataset.motionEffectDurationRange='';Object.assign(view,{effectValueControl:effectValue,effectValue:effectValue.number,effectDurationControl:effectTime,effectDuration:effectTime.number});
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
  installTimeRange();
  view.scope=root.querySelector('[data-motion-scope]');view.seek=root.querySelector('[data-motion-seek]');const seekContainer=document.createElement('div');seekContainer.className='motion-seek-container';view.seek.before(seekContainer);view.seekBoundaries=document.createElement('div');view.seekBoundaries.className='motion-seek-boundaries';view.seekBoundaries.setAttribute('aria-hidden','true');seekContainer.append(view.seek,view.seekBoundaries);view.scope.value=['playlist','group'].includes(viewSettings.motionPlaybackScope)?viewSettings.motionPlaybackScope:'phase';
  installPlaybackSpeed();installTimelineZoom();installTimelineWidthToggle();
  view.scope.onchange=()=>{pausePlayback();alignScopeDisplay();rememberViewSetting('motionPlaybackScope',view.scope.value);syncPlaybackPosition()};view.seek.oninput=()=>seekPlayback(view.seek.value);
  view.play.onclick=()=>play();view.rewind.onclick=()=>{finishScrub(null);finishMove(null,true);clearKeysForTime();const first=playbackRange()[0];if(first)visitPlaybackPhase(first,0);else setTime(0);syncTimelineScroll(0)};
  view.scale.onpointerdown=event=>{if(document.activeElement!==view.scale)view.scale.focus({preventScroll:true});chooseTime(event,view.scale)};
  view.scale.onkeydown=event=>{const change=event.key==='ArrowLeft'?-stepMs:event.key==='ArrowRight'?stepMs:null;if(change!==null||['Home','End'].includes(event.key)){event.preventDefault();event.stopPropagation();clearKeysForTime();groupContext?seekGroupTime(event.key==='Home'?0:event.key==='End'?timelineDurationMs:groupTime()+change):setTime(event.key==='Home'?0:event.key==='End'?timelineDurationMs:draft.time+change)}};
  for(const type of ['keydown','keyup'])window.addEventListener(type,changeDragSnapAlt,true);
  view.root.addEventListener('pointermove',queueScrubPointer,true);
  view.root.addEventListener('pointerup',event=>{if(timeDrag&&event.pointerId===timeDrag.pointerId){event.preventDefault();event.stopPropagation();finishScrub(event)}},true);
  for(const type of ['pointercancel','lostpointercapture'])view.root.addEventListener(type,event=>finishScrub(event,true),true);
  view.preview.addEventListener('pointerdown',startMove,true);view.preview.addEventListener('pointermove',movePointer,true);
  view.preview.addEventListener('dragover',moveFromList,true);
  view.preview.addEventListener('drop',event=>{if(!moveFromList(event))return;finishMove(null);endRowReorder();markActiveKey()},true);
  view.preview.addEventListener('dragleave',event=>{if(!pointerDrag?.fromList||view.preview.contains(event.relatedTarget))return;const r=pointerDrag.bounds;if(!event.relatedTarget&&event.clientX>=r.left&&event.clientX<=r.right&&event.clientY>=r.top&&event.clientY<=r.bottom)return;finishMove(null,true);view.preview.classList.remove('motion-list-drop-target');markActiveKey()},true);
  view.preview.addEventListener('pointerup',event=>{if(pointerDrag){event.preventDefault();event.stopPropagation();finishMove(event)}});
  for(const type of ['pointercancel','lostpointercapture'])view.preview.addEventListener(type,event=>finishMove(event,true));
  view.preview.addEventListener('dragstart',event=>event.preventDefault());view.preview.addEventListener('contextmenu',openCanvasKeyMenu);
  // Cancel only the browser fallback; let target-specific sequence menus run.
  window.addEventListener('contextmenu',event=>{
   if(!active||!(event.target instanceof Element))return;
   if(allowNativeContextMenu(event.target)&&!event.target.matches('input[type="range"],input[type="checkbox"],input[type="radio"]'))return;
   if(event.target.closest('#motionWorkspace,#sequencePlaybackPanel,.object-layout-rect'))event.preventDefault();
  },true);
  window.addEventListener('blur',()=>{endRowReorder();finishTimelineResize(true);pausePlayback();finishScrub(null,true);if(pointerDrag)finishMove(null,true)});
  document.addEventListener('visibilitychange',()=>{if(document.hidden){endRowReorder();finishTimelineResize(true);pausePlayback();finishScrub(null,true);finishMove(null,true)}});
  let lastViewportWidth=view.viewport.clientWidth;
  new ResizeObserver(()=>{const width=view.viewport.clientWidth;if(width!==lastViewportWidth){finishScrub(null,true);lastViewportWidth=width}if(pointerDrag)finishMove(null,true);if(active)fit()}).observe(view.viewport);
  document.addEventListener('board-view-mode-changed',()=>{leave();scheduleRefresh()});document.addEventListener('menu-context-changing',event=>{if(active&&event.detail?.source!=='sequence')leave()});
  for(const type of ['pointerdown','focusin'])document.addEventListener(type,event=>{if(!active||!(event.target instanceof Element))return;const node=event.target;if(node.closest('#sequencePlaylist,#sequencePlaylistAddMenu'))setHistoryTarget('playlist');else if(node.closest('#motionWorkspace')&&!node.closest('#sequencePlaybackPanel'))setHistoryTarget('sequence')},true);
  // The prototype cannot execute normal object editing through a retained canvas selection.
  window.addEventListener('keydown',event=>{if(!active||!desktop.matches)return;if(view.phaseJumpMenu&&!view.phaseJumpMenu.hidden&&event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();closePhaseJump();view.phaseJump.focus({preventScroll:true});return}if(view.speedMenu&&!view.speedMenu.hidden&&event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();closeSpeedMenu();view.speed.focus({preventScroll:true});return}if(event.key==='Escape'&&(pointerDrag||timeDrag)){finishScrub(null,true);finishMove(null,true);event.preventDefault();event.stopImmediatePropagation();return}if(event.target.closest?.('input,textarea,select,[contenteditable="true"]'))return;if((event.ctrlKey||event.metaKey)&&['z','y'].includes(event.key.toLowerCase())){event.preventDefault();event.stopImmediatePropagation();motionHistory(event.key.toLowerCase()==='y'||event.shiftKey);return}if(event.target.closest?.('#contentPanel'))return;if(handleTimelineArrow(event))return;if(event.key==='Escape'&&(pointerDrag||timeDrag)){finishScrub(null,true);finishMove(null,true);event.preventDefault();event.stopImmediatePropagation();return}if(event.key==='Escape'&&selectedKeys.size){clearKeySelection();if(pickedItem)showPosition(positionAt(pickedItem));markActiveKey();event.preventDefault();event.stopImmediatePropagation();return}if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='g'){event.preventDefault();event.stopImmediatePropagation();groupClips(event.shiftKey);return}if(event.key==='F2'&&selectedBand){event.preventDefault();event.stopImmediatePropagation();renameClip();return}if(event.key==='Delete'){if(selectedBand)deleteBand();else deleteKey();event.preventDefault();event.stopImmediatePropagation();return}if(['Backspace','F2'].includes(event.key)||(event.ctrlKey||event.metaKey)&&['v','x','d','z','y','g'].includes(event.key.toLowerCase())){event.preventDefault();event.stopImmediatePropagation()}},true);
  // Keep navigation and pane disclosure live, but block row editing and reordering
  // before their delegated handlers can change ordinary content data.
  for(const type of ['pointerdown','click','dblclick','contextmenu','dragstart','dragover','drop','input','change','keydown'])window.addEventListener(type,event=>{
   if(!active||!(event.target instanceof Element))return;
   const target=event.target;if(target.closest('#sequencePlaylist,#sequencePlaylistAddMenu'))return;const inContent=target.closest('#contentPanel,#contentOptions');
   if(target.closest(contentEdits)||inContent&&['dblclick','contextmenu','dragstart','dragover','drop'].includes(type)||inContent&&type==='keydown'&&(['Delete','Backspace','F2','ContextMenu'].includes(event.key)||event.shiftKey&&event.key==='F10'||(event.ctrlKey||event.metaKey)&&['x','v','d','z','y'].includes(event.key.toLowerCase()))){event.preventDefault();event.stopImmediatePropagation()}
  },true);
  placeSequenceEntry();refresh();
 }
 desktop.addEventListener('change',()=>{leave();playlistSignature=null;install();placeSequenceEntry();scheduleRefresh()});
 window.addEventListener('beforeunload',event=>{flushSequences();if(pendingSequences.size||storageWorker){event.preventDefault();event.returnValue=''}});
 window.addEventListener('blur',()=>flushSequences());document.addEventListener('visibilitychange',()=>{if(document.hidden)flushSequences()});
 window.Bolxiv.motion={exportSyncContent,captureSyncState,restoreSyncState,get syncBusy(){return !!(playback||pointerDrag||timeDrag||coordinateGesture||clipNameEdit||timelineResize)},prepareTutorial,tutorialState,discardTutorial,restoreEditorMode(){enter()},sequenceHistoryLabel,prepareGroupMode,preparePhaseCopy,exportJsonContent,prepareJsonImport,checkJsonImport,acceptJsonImport,captureImportState,quiesceImportWrites,restoreImportState,async whenReady(){await sequenceReady;assertSequenceReady()},layoutHistoryState,restoreLayoutHistory,prepareObjectPositionSwap,applyObjectPositionSwap,suspendForField,resumeFromField,transferPlaylistHistory,restoreLayoutObjects,get historyLabel(){return historyTarget==='playlist'?'プレイリスト':'シーケンス'},navigatePhase(index){if(!active||!groupContext)return false;const span=groupContext.spans.find(span=>span.index===index);if(!span)return false;activateGroupPhase(span.id,0);syncTimelineScroll(span.offset/1000*pixelsPerSecond);return true},navigationIndex(step){if(!active)return undefined;const ids=groupContext?groupContext.spans.map(span=>span.id):playlistIds(),at=ids.indexOf(data.pageSequenceIds[data.page]),id=ids[at+step];return id?data.pageSequenceIds.indexOf(id):step<0?-1:data.pages.length},setClipGroupColor,scheduleRefresh,leave,history:motionHistory,get canUndo(){return historyTarget==='playlist'?playlistCanHistory(false):!!sequenceCanHistory(false)},get canRedo(){return historyTarget==='playlist'?playlistCanHistory(true):!!sequenceCanHistory(true)},get active(){return active},get navigationHost(){return active&&modeAvailable()?view.navigationSlot:null},flush:flushSequences,get saving(){return !!(pendingSequences.size||storageWorker)},async prepareClear(){storageClearing=true;clearTimeout(storageTimer);pendingSequences.clear();if(storageWorker)await storageWorker;leave()},finishClear(success){if(success){drafts.clear();storedSequences.clear();identitySaved.clear();phaseViewStates.clear();removedSequenceObjects.clear();layoutSwapStates=new WeakMap();groupPreviewCache.clear();groupRecords.clear();groupHistories.clear();groupViews.clear();groupStructures.clear();groupEditor=groupContext=null;playlistHistories=new WeakMap();crossPhaseHistories=new WeakMap();sequenceStatus('保存済み')}storageClearing=false}};install();sequenceReady=initializeSequences();
})();

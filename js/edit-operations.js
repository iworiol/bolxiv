// Controllers for the migrated edit operations.
// Use explicit model inputs and the existing history/save owners. The result
// describes the change and saved state; the UI consumes it separately.

let phaseListSelectionAnchor=null;

// Collect live state only at execution time.
function currentBoardContext(){
 return resolveBoardContext({contents:contentBoards,contentIndex:activeContent,board:data,readOnly:boardReadOnly,comparisonRendering:phaseComparisonRendering,fieldEditing:!!window.Bolxiv?.phaseMasters?.active,outputEditing:!!window.Bolxiv?.pngPreview?.active,motionEditing:!!window.Bolxiv?.motion?.active,selectionOwner:phaseSelectionOwner,phaseIndexes:selectedPhaseIndexes,objectIds:selectedIds,anchor:phaseListSelectionAnchor});
}

function finishLayoutHistoryBeforePhaseSelection(){
 if(window.Bolxiv?.motion?.active||window.Bolxiv?.phaseMasters?.active||phaseComparisonRendering)return;
 commitPendingHistory();
 // A pending snapshot with no edit belongs to the departing selection. Do not
 // let a group deselection or legacy view normalization turn it into an edit.
 pendingHistoryState=null;pendingHistoryOwner=null;
}

function editOperationResult(change,saveNotice){
 const context=currentBoardContext(),board=context.board;
 return {...change,context,displayPage:board.page,displayPhase:board.pages[board.page],displayGroup:board.activePhaseGroup,saveNotice};
}

// Navigation uses the existing save queue without the edit save()/renderAndSave()
// pipeline. The selection and drag state belong to the operation.
function performPhaseSelection(request){
 const context=currentBoardContext(),board=context.board,change=preparePhaseSelection(board,{owner:context.selectionOwner,indexes:context.phaseIndexes,anchor:context.anchor},request);
 if(change.status==='invalid')return change;
 if(change.status==='limit'){
  phaseListSelectionAnchor=change.anchor;
  return editOperationResult(change);
 }
 finishLayoutHistoryBeforePhaseSelection();
 if(!applyPhaseSelection(board,change))return {status:'stale'};
 phaseSelectionOwner=board;selectedPhaseIndexes=change.indexes;phaseListSelectionAnchor=change.anchor;
 selected=null;selectedIds=[];individualGroupSelection=null;drag=null;
 const shown=currentBoardContext(),prepared=shown.kind==='content';if(prepared)prepareLayoutCurrentPage(board);
 const saveNotice=change.page!==change.previousPage&&!context.fieldEditing?scheduleBoardSave(true,{deferStatus:true}):undefined;
 return editOperationResult({...change,prepared},saveNotice);
}

function editablePhaseNameBoard(context=currentBoardContext()){
 return resolveEditablePhaseNameBoard(context);
}

// Operation control: the addition already owns its history entry. Ordinary
// renames commit one layout-history entry before requesting the usual save.
function performPhaseNameChange(target,raw,{addition=false}={}){
 const context=currentBoardContext(),board=editablePhaseNameBoard(context),change=preparePhaseNameChange(board,target,raw);
 if(change.status==='stale')return change;
 let saveNotice;
 if(change.status==='changed'){
  if(!addition)stageLayoutHistory();
  if(!applyPhaseNameChange(board,change))return {status:'stale'};
  commitPendingHistory();
  saveNotice=scheduleBoardSave(false,{deferStatus:true});
 }else if(change.status==='same'&&window.BolxivSaveStatus.get('content')==='未保存')saveNotice=scheduleBoardSave(false,{deferStatus:true});
 return editOperationResult(change,saveNotice);
}

function editableStatusContentModeBoard(target,context=currentBoardContext()){
 return resolveEditableStatusContentModeBoard(target,context);
}
function performStatusContentModeChange(target,mode){
 const context=currentBoardContext(),board=editableStatusContentModeBoard(target,context),change=prepareStatusContentModeChange(board,target,mode);
 if(change.status==='same'&&window.BolxivSaveStatus.get('content')==='未保存')return editOperationResult(change,scheduleBoardSave(false,{deferStatus:true}));
 if(change.status!=='changed')return change;
 stageLayoutHistory();
 if(!applyStatusContentModeChange(board,change))return {status:'stale'};
 commitPendingHistory();
 return editOperationResult(change,scheduleBoardSave(false,{deferStatus:true}));
}

function objectPropertyTarget(items,context=currentBoardContext(),options={}){
 return createObjectPropertyTarget(items,context,options);
}

function startObjectPropertyHistory(target,session){
 if(session?.recorded||!resolveObjectPropertyTarget(currentBoardContext(),target))return;
 stageObjectPropertyHistory(session);if(session)session.recorded=true;
}

function performObjectPropertyChange(target,rule,input,{session=null,propertySave=false}={}){
 const context=currentBoardContext(),result=prepareObjectPropertyChange(context,target,rule,input);
 if(result.status!=='changed'&&result.status!=='same')return result;
 if(result.status==='changed'){
  startObjectPropertyHistory(target,session);
  applyObjectPropertyChange(result,rule);
  if(target.explicit||result.changes.some(({patch})=>Object.hasOwn(patch,'visible')))prepareLayoutCurrentPage(context.board);
 }
 result.propertySave=propertySave;
 if(!propertySave)commitPendingHistory();
 const saveNotice=result.status==='changed'||window.BolxivSaveStatus.get('content')==='未保存'?(propertySave?scheduleObjectPropertySave({deferStatus:true}):scheduleBoardSave(false,{deferStatus:true})):undefined;
 return editOperationResult(result,saveNotice);
}

// Canvas operations keep their initial target and one cancellation snapshot.
// Pointer coordinates and measured bounds are supplied by the view.
function beginCanvasGesture(gesture){
 const ids=gesture.ids||gesture.items?.map(item=>item.id)||[gesture.id];
 gesture.target=createCanvasGestureTarget(data,ids);gesture.selectionIds=selectedIds.slice();return gesture;
}
function canvasGestureItems(gesture){
 if(gesture?.selectionIds&&(gesture.selectionIds.length!==selectedIds.length||gesture.selectionIds.some((id,i)=>id!==selectedIds[i])))return null;
 return resolveCanvasGestureTarget(currentBoardContext(),gesture?.target);
}
function rememberCanvasGesture(gesture){
 if(gesture.cancelState)return;
 gesture.beforeData??=JSON.stringify(data);
 commitPendingHistory(gesture.beforeData);pendingHistoryState=null;pendingHistoryOwner=null;
 gesture.cancelState={board:data,history:history.slice(),future:future.slice()};
}
function canvasGestureResult(gesture,items,connected=[],saveNotice){
 return {status:'changed',target:gesture.target,items,connected,saveNotice};
}
function performCanvasMove(gesture,input){
 const items=canvasGestureItems(gesture);if(!items)return {status:'stale'};
 if(gesture.moveBlocked)return {status:'same'};
 rememberCanvasGesture(gesture);applyCanvasMove(planCanvasMove(items,gesture.starts,input));
 const connected=reconcileCanvasMove(gesture,gesture.ids);
 return canvasGestureResult(gesture,items,connected,scheduleBoardSave(false,{deferStatus:true}));
}
// Only the movement owners and dependents changed by its connection correction
// need to be restored when a normal move becomes a duplicate preview.
function reconcileCanvasMove(gesture,ids){
 const connected=reconcileObjectConnections(gesture.target.page,ids);
 if(!gesture.ctrlAtStart){gesture.moveTouchedIds??=new Set();for(const id of [...ids,...connected])gesture.moveTouchedIds.add(id)}
 return connected;
}
function performCanvasResize(gesture,input){
 const items=canvasGestureItems(gesture);if(!items)return {status:'stale'};
 rememberCanvasGesture(gesture);applyCanvasResize(items[0],gesture,input);
 const connected=reconcileObjectConnections(gesture.target.page,[gesture.id]);
 return canvasGestureResult(gesture,items,connected,currentBoardContext().editable?scheduleBoardSave(false,{deferStatus:true}):undefined);
}
function completeCanvasResizeUpdate(gesture,offset){
 const items=canvasGestureItems(gesture);if(!items)return {status:'stale'};
 if(offset)Object.assign(items[0],textPropertyPosition(items[0],new Map([[items[0].id,offset]])));
 const connected=offset?reconcileObjectConnections(gesture.target.page,[gesture.id]):[];
 return canvasGestureResult(gesture,items,connected);
}
function applyCanvasTextMeasurements(gesture,offsets){
 const items=canvasGestureItems(gesture);if(!items)return {status:'stale'};
 for(const item of items)if(offsets.has(item.id))Object.assign(item,textPropertyPosition(item,offsets));
 return canvasGestureResult(gesture,items,reconcileObjectConnections(gesture.target.page,items.map(item=>item.id)));
}
function performCanvasGroupScale(gesture,factor,spacing){
 const items=canvasGestureItems(gesture);if(!items)return {status:'stale'};
 rememberCanvasGesture(gesture);gesture.spacing=spacing;
 factor=applyGroupScaleToPage(gesture.target.page,gesture.items,gesture.cx,gesture.cy,factor,spacing,gesture.geometry);
 gesture.moved=gesture.moved||Math.abs(factor-1)>.0001;
 return canvasGestureResult(gesture,items,reconcileObjectConnections(gesture.target.page,items.map(item=>item.id)));
}
function performCanvasGroupRotation(gesture,angle,shift,width,height){
 if(!canvasGestureItems(gesture))return {status:'stale'};
 let delta=angle-gesture.lastAngle;
 while(delta>Math.PI)delta-=2*Math.PI;while(delta<-Math.PI)delta+=2*Math.PI;
 gesture.degrees+=delta*180/Math.PI;gesture.lastAngle=angle;const degrees=Math.round(gesture.degrees);
 gesture.rotateContents=shift;gesture.orientationOnly=shift;
 return performCanvasGroupAngle(gesture,degrees,shift,shift,width,height);
}
function performCanvasGroupAngle(gesture,degrees,rotateContents,orientationOnly,width,height){
 const items=canvasGestureItems(gesture);if(!items)return {status:'stale'};
 rememberCanvasGesture(gesture);gesture.moved=normalizedObjectRotation(degrees)!==0;
 applyGroupRotationToPage(gesture.target.page,gesture.items,gesture.cx,gesture.cy,degrees,rotateContents,orientationOnly,width,height);
 return canvasGestureResult(gesture,items,reconcileObjectConnections(gesture.target.page,items.map(item=>item.id)));
}
function performCanvasGroupOffset(gesture,dx,dy){
 const items=canvasGestureItems(gesture);if(!items)return {status:'stale'};
 rememberCanvasGesture(gesture);translateCanvasGroup(items,dx,dy);
 return canvasGestureResult(gesture,items,reconcileObjectConnections(gesture.target.page,items.map(item=>item.id)));
}
function finishCanvasGroupProperty(gesture,cancel){
 const context=currentBoardContext(),items=resolveCanvasGestureTarget(context,gesture.target);if(!items)return {status:'stale'};
 if(cancel)restoreCanvasGroupProperty(items,gesture.items,gesture.mode);
 const connected=reconcileObjectConnections(gesture.target.page),changed=!cancel&&JSON.stringify(data)!==gesture.beforeData;
 if(!context.editable)return {...canvasGestureResult(gesture,items,connected),legacy:true,changed};
 if(changed){stageLayoutHistory(gesture.beforeData);commitPendingHistory()}
 return {...canvasGestureResult(gesture,items,connected,scheduleBoardSave(false,{deferStatus:true})),changed};
}
function performCanvasConnectionPreview(gesture,point,candidate){
 const items=canvasGestureItems(gesture);if(!items)return {status:'stale'};
 rememberCanvasGesture(gesture);gesture.moved=true;gesture.candidate=candidate;
 applyCanvasConnectionPreview(items[0],gesture,point,candidate);return canvasGestureResult(gesture,items);
}
function finishCanvasGesture(gesture){
 const items=canvasGestureItems(gesture);if(!items)return {status:'stale'};
 if(!gesture.moved||gesture.moveBlocked)return {status:'same',target:gesture.target};
 if(gesture.mode==='object-connection'){
  const error=applyCanvasConnection(items[0],gesture);if(error)return {status:'invalid',error};
 }
 const connected=reconcileObjectConnections(gesture.target.page);
 if(!currentBoardContext().editable)return {...canvasGestureResult(gesture,items,connected),legacy:true};
 stageLayoutHistory(gesture.beforeData);commitPendingHistory();
 return canvasGestureResult(gesture,items,connected,scheduleBoardSave(false,{deferStatus:true}));
}
function cancelCanvasGesture(gesture,{clearSelection=false}={}){
 if(!canvasGestureItems(gesture))return {status:'stale'};
 rememberCanvasGesture(gesture);Object.assign(data,JSON.parse(gesture.beforeData));
 history=gesture.cancelState.history;future=gesture.cancelState.future;pendingHistoryState=null;pendingHistoryOwner=null;
 const ids=gesture.originalIds||gesture.ids||(gesture.id?[gesture.id]:selectedIds);
 selectedIds=clearSelection?[]:ids.filter(id=>data.pages[data.page].some(item=>item.id===id));selected=selectedIds.includes(selected)?selected:selectedIds.at(-1)||null;
 if(!clearSelection&&gesture.originalIndividualGroupSelection)individualGroupSelection={...gesture.originalIndividualGroupSelection,page:data.pages[data.page]};
 normalizeObjectSelection();if(clearSelection&&currentBoardContext().editable)prepareLayoutCurrentPage(data);
 return {status:'changed',saveNotice:currentBoardContext().editable?scheduleBoardSave(false,{deferStatus:true}):undefined};
}
function performKeyboardNudge(session,direction,step){
 const items=canvasGestureItems(session);if(!items)return {status:'stale'};
 const {dx,dy}=keyboardNudgeDelta(items,direction,step,session.width,session.height);if(!dx&&!dy)return {status:'same'};
 if(!session.started){stageLayoutHistory();session.started=true}
 for(const item of items){item.x+=dx;item.y+=dy}
 return canvasGestureResult(session,items,[],scheduleObjectPropertySave({deferStatus:true}));
}

// Normal structural edits own the history boundary and prepare the board before
// exposing it to a view. Other owners keep their established adapters.
function beginLayoutStructureEdit(state){
 const context=currentBoardContext();if(!context.editable){stageLegacyEditHistory(state);return {board:data,legacy:true}}
 stageLayoutHistory(state);return {board:data};
}
function normalizeObjectSelection(){
 const page=data.pages[data.page];
 if(!layoutIndividualGroupSelectionActive(data,page,individualGroupSelection,selectedIds)){
  individualGroupSelection=null;selectedIds=expandLayoutObjectGroups(page,selectedIds);
 }
}
function recoverPhaseComparisonSelection(){
 phaseComparisonRendering=false;selectedPhaseIndexes=[];phaseSelectionOwner=data;
}
function prepareLayoutCurrentPage(board){
 window.Bolxiv?.phaseMasters?.ensure(board,false,true);
 const page=board.pages[board.page];normalizeLayoutPageObjects(page);return reconcileObjectConnections(page,null,{rebuild:true});
}
function prepareLayoutStructureBoard(board=data,{connected=null}={}){
 normalizeLayoutFields(board);migrateBoardImages(board);
 const indexes=arrangeLayoutPhaseGroups(board,board===data&&phaseSelectionOwner===board?selectedPhaseIndexes.filter(i=>i>=0&&i<board.pages.length):[]);
 if(board===data){selectedPhaseIndexes=indexes;phaseSelectionOwner=board;normalizeObjectSelection()}
 const changes=prepareLayoutCurrentPage(board);if(connected)connected.push(...changes);
 return board;
}
function finishLayoutStructureEdit(edit={board:data},options={}){
 if(edit.board!==data)return {status:'stale'};
 const context=currentBoardContext();if(edit.legacy||context.fieldEditing||context.motionEditing||context.outputEditing||context.comparisonRendering)return {status:'changed',legacy:true};
 prepareLayoutStructureBoard(data);contentBoards[activeContent]=data;
 if(options.history!==false)commitPendingHistory();
 const saveNotice=options.propertySave?scheduleObjectPropertySave({deferStatus:true}):scheduleBoardSave(!!options.navigationOnly,{deferStatus:true});
 return editOperationResult({status:'changed'},saveNotice);
}
// A field edit targets its installed editor board and commits the shared owner.
function fieldEditTarget(){return {board:data,page:data.page,phase:data.pages[data.page]}}
function validFieldEditTarget(target){
 const pm=window.Bolxiv?.phaseMasters;
 return !!pm?.active&&!pm.locked&&!boardReadOnly&&!phaseComparisonActive()&&target.board===data&&target.board===pm.editorBoard&&target.page===data.page&&target.phase===data.pages[data.page];
}
function performFieldSettingsChange(patch,target=fieldEditTarget()){
 if(!validFieldEditTarget(target))return {status:'stale'};
 const {board,page}=target,pm=window.Bolxiv.phaseMasters;
 if(Object.entries(patch).some(([key,value])=>JSON.stringify(board[key][page])!==JSON.stringify(value))){
  pm.record();for(const [key,value] of Object.entries(patch))board[key][page]=value;
 }
 return {...pm.performCommit(),target};
}
function performFieldDimensionChange(axis,value){
 const target=fieldEditTarget(),size=fieldDimensionSize(activeBoardShape(),data.pageFieldSizes[data.page]||{width:538,height:538},axis,value);
 data.pageFieldSizes[data.page]=size;
 return {size,committed:commitFieldEditorDraft(),target};
}
function performLayoutSequenceGroupMode(context,members,mode,next,plan){
 if(context.board!==data||context.page!==current()||boardReadOnly||phaseComparisonActive()||!members.every(item=>current().includes(item)&&item.objectGroupId===context.groupId))return {status:'stale'};
 const edit=beginLayoutStructureEdit(),id=members.find(item=>item.sequenceGroupId)?.sequenceGroupId||'unified-'+createObjectId();
 for(const item of members){item.sequenceExcluded=mode==='excluded';if(next){item.sequenceUnified=true;item.sequenceGroupId=id}else{delete item.sequenceUnified;delete item.sequenceGroupId}}
 plan.apply();resetSequenceObjectViews();return finishLayoutStructureEdit(edit);
}
function commitFieldEditorDraft(){
 const pm=window.Bolxiv?.phaseMasters;
 if(pm?.active)return pm.performCommit();
 if(phaseComparisonRendering)return {status:'stale',legacy:true};
 return {...performLegacyLayoutCommit({propertySave:objectPropertyInputActive}),legacy:true};
}
function performLayoutColorChange(value){
 const board=data,index=board.page;
 if(board.pageColors[index]===value)return editOperationResult({status:'same'},window.BolxivSaveStatus.get('content')==='未保存'?scheduleBoardSave(false,{deferStatus:true}):undefined);
 const edit=beginLayoutStructureEdit();board.pageColors[index]=value;
 return finishLayoutStructureEdit(edit);
}
// Compatibility entry for explicit legacy edits that have already applied their change.
function performLegacyLayoutCommit({navigationOnly=false,propertySave=false,structure=false}={}){
 const context=currentBoardContext(),connected=[];
 if(context.kind!=='content')return {status:'stale',connected};
 if(!context.motionEditing){
  if(structure)prepareLayoutStructureBoard(context.board,{connected})
  else connected.push(...reconcileObjectConnections(context.board.pages[context.board.page]));
  if(structure||!propertySave)commitPendingHistory();
 }
 const saveNotice=propertySave?scheduleObjectPropertySave({deferStatus:true}):scheduleBoardSave(navigationOnly,{deferStatus:true});
 return editOperationResult({status:'changed',connected,navigationOnly,propertySave},saveNotice);
}
function finishLayoutTutorialTransition(){
 prepareLayoutStructureBoard(data);contentBoards[activeContent]=data;commitPendingHistory();
 return editOperationResult({status:'changed'},scheduleBoardSave(false,{deferStatus:true}));
}
function installLayoutTutorialBoard(board){
 contentBoards[activeContent]=data;contentBoards.push(board);activeContent=contentBoards.length-1;data=board;restoreContentHistory();
 selected=null;selectedIds=[];individualGroupSelection=null;selectedPhaseIndexes=[];phaseSelectionOwner=data;drag=null;
 return finishLayoutTutorialTransition();
}
function restoreLayoutTutorialBoard(previous){
 cancelScheduledBoardSave();contentBoards[activeContent]=data;storeContentHistory();contentBoards=contentBoards.filter(board=>board.tutorialPracticeId!==previous.id);
 const at=contentBoards.indexOf(previous.home);activeContent=at>=0?at:Math.max(0,Math.min(previous.homeIndex,contentBoards.length-1));data=contentBoards[activeContent];restoreContentHistory();
 selected=previous.selected;selectedIds=previous.selectedIds.filter(id=>data.pages[data.page].some(item=>item.id===id));selectedPhaseIndexes=previous.phases.filter(i=>i<data.pages.length);phaseSelectionOwner=data;drag=null;
}
function completeLayoutTutorialRestore(){boardSaveSuspended=false;return finishLayoutTutorialTransition()}
function restoreLegacyPointerSnapshot(gesture){
 const context=currentBoardContext();if(!gesture?.beforeData||!['content','field'].includes(context.kind))return false;
 Object.assign(context.board,JSON.parse(gesture.beforeData));return true;
}
function performLayoutPointerCancellation(gesture){
 const context=currentBoardContext();
 if(!context.editable)return {status:'changed',legacy:true};
 if(gesture.target){
  const result=cancelCanvasGesture(gesture,{clearSelection:true});
  return result.status==='changed'?editOperationResult(result,result.saveNotice):result;
 }else if(gesture.beforeData){
  Object.assign(data,JSON.parse(gesture.beforeData));
 }else{selected=null;selectedIds=[];individualGroupSelection=null;prepareLayoutCurrentPage(data);return editOperationResult({status:'changed'})}
 selected=null;selectedIds=[];
 return finishLayoutStructureEdit({board:data});
}
function performLayoutObjectPositionSwap(ids){
 if(ids.length!==2||new Set(ids).size!==2)return {status:'same'};
 const page=data.pages[data.page],items=ids.map(id=>page.find(o=>o.id===id));
 if(boardReadOnly||phaseComparisonActive()||items.some(item=>!item||item.locked))return {status:'rejected'};
 const proposal=objectConnectionSwapProposal(page,items);if(proposal?.error)return {status:'rejected',reason:proposal.error};
 const sequence=window.Bolxiv?.motion?.prepareObjectPositionSwap(items);if(sequence?.error)return {status:'rejected',reason:sequence.error};
 const edit=beginLayoutStructureEdit();
 if(proposal){items.forEach((item,i)=>{for(const [key,value] of Object.entries(proposal.values[i]))if(value===undefined)delete item[key];else item[key]=value})}
 else{const {x,y}=items[0];items[0].x=items[1].x;items[0].y=items[1].y;items[1].x=x;items[1].y=y}
 window.Bolxiv?.motion?.applyObjectPositionSwap(sequence);objectConnectionIndexes.delete(page);
 return finishLayoutStructureEdit(edit);
}
function performLayoutListCanvasDrop(state){
 if(state.owner!==data||state.page!==data.pages[data.page]||state.items.some(item=>!state.page.includes(item)||item.locked))return {status:'stale'};
 if(!state.items.some(item=>{const point=state.positions.get(item.id);return point.x!==item.x||point.y!==item.y}))return {status:'same'};
 const edit=beginLayoutStructureEdit(state.before);
 for(const item of state.items)Object.assign(item,state.positions.get(item.id));
 reconcileObjectConnections(state.page,state.ids);
 selectedIds=state.selectionIds.slice();selected=selectedIds.at(-1);
 individualGroupSelection=state.individual&&state.sourceItems[0].objectGroupId?{board:data,page:state.page,id:selected}:null;
 return finishLayoutStructureEdit(edit);
}
function performLayoutObjectOrder(ordered,{individualId}={}){
 if(!ordered)return {status:'same'};
 const edit=beginLayoutStructureEdit();data.pages[data.page]=ordered;
 if(individualId){selected=individualId;selectedIds=[individualId];individualGroupSelection={board:data,page:ordered,id:individualId}}
 return finishLayoutStructureEdit(edit);
}
function performLayoutObjectInsert(copies,{selectFirst=false,clearIndividual=false}={}){
 if(!copies.length)return {status:'same'};
 const edit=beginLayoutStructureEdit();data.pages[data.page].push(...copies);selectedIds=copies.map(item=>item.id);selected=(selectFirst?selectedIds[0]:selectedIds.at(-1))||null;
 if(clearIndividual)individualGroupSelection=null;
 return finishLayoutStructureEdit(edit);
}
function performLayoutObjectDeletion(ids){
 const ordered=planLayoutObjectDeletion(data.pages[data.page],ids);if(!ordered)return {status:'same'};
 const edit=beginLayoutStructureEdit();data.pages[data.page]=ordered;selectedIds=selectedIds.filter(id=>!ids.includes(id));selected=selectedIds.at(-1)||null;
 return finishLayoutStructureEdit(edit);
}
function performLayoutObjectGrouping(items,groupId,{name='グループ',individual=false,selectionIds=items.map(item=>item.id)}={}){
 if(!items.length)return {status:'same'};
 const edit=beginLayoutStructureEdit();setLayoutObjectGrouping(items,groupId,name);individualGroupSelection=individual?individualGroupSelection:null;selectedIds=selectionIds;selected=selectedIds.at(-1)||null;
 return finishLayoutStructureEdit(edit);
}
function performLayoutLayerOrderPlan(plan){
 if(!plan)return {status:'same'};
 return {...performLayoutObjectOrder(plan.ordered,{individualId:plan.individualId}),revealIds:plan.ids,individualId:plan.individualId};
}
function performLayoutLayerBlockMove(from,to,after){return performLayoutLayerOrderPlan(planLayerBlockMove(data.pages[data.page],from,to,after))}
function performLayoutGroupMemberMove(from,to,after){return performLayoutLayerOrderPlan(planLayoutGroupMemberMove(data.pages[data.page],from,to,after))}
function performLayoutLayerPriority(ids,action){
 const page=data.pages[data.page],individual=layoutIndividualGroupSelectionActive(data,page,individualGroupSelection,selectedIds)?individualGroupSelection.id:null;
 return performLayoutLayerOrderPlan(planLayoutLayerPriority(page,ids,action,individual));
}
function performLayoutMembershipChange(id,groupId,targetId,after){
 const page=data.pages[data.page],plan=planLayoutMembership(page,id,groupId,targetId,after);if(!plan)return {status:'same'};
 const {source,members,ordered}=plan;
 // Sequence group constraints use the same dedicated owner and messages.
 if(source.sequenceUnified&&source.objectGroupId!==groupId&&sequenceGroupMutationGuard([source]))return {status:'invalid'};
 if(members.some(item=>item.sequenceUnified)){
  if(source.objectGroupId!==groupId){try{if(Bolxiv.motion.prepareGroupMode([source],true).hasData)return {status:'invalid',error:'追加するオブジェクトのシーケンス設定を削除してから、一体扱いのグループへ追加してください。'}}catch(error){return {status:'invalid',error:error.message}}}
  if(sequenceGroupConnectionError([source,...members],page))return {status:'invalid',error:'接続・追従のあるオブジェクトは一体扱いのグループへ追加できません。'};
 }
 if(!ordered)return {status:'same'};
 const edit=beginLayoutStructureEdit();data.pages[data.page]=ordered;selected=id;selectedIds=[id];individualGroupSelection=groupId?{board:data,page:ordered,id}:null;
 return {...finishLayoutStructureEdit(edit),membershipId:id,groupId};
}
function performLayoutMembershipDrop(input){
 const plan=planLayoutMembershipDrop(data.pages[data.page],input);if(!plan)return {status:'same'};
 return plan.kind==='membership'?performLayoutMembershipChange(plan.id,plan.groupId,plan.targetId,plan.after):performLayoutLayerBlockMove(plan.from,plan.to,plan.after);
}
function performLayoutObjectDuplicate(ids){return performLayoutObjectInsert(planLayoutObjectDuplicate(data.pages[data.page],ids))}
function performLayoutClipboardCopy(ids){
 const page=data.pages[data.page],copies=planLayoutClipboardSnapshot(page,ids);if(!copies.length)return {status:'same'};
 clipboardObjects=copies;clipboardSourcePage=page;return {status:'copied',count:copies.length};
}
function performLayoutClipboardPaste(){return performLayoutObjectInsert(planClipboardCopies(clipboardObjects,data.pages[data.page]===clipboardSourcePage))}
function performLayoutGroupOperation(ids,ungroup){
 const page=data.pages[data.page],individual=layoutIndividualGroupSelectionActive(data,page,individualGroupSelection,selectedIds);if(individual)return {status:'invalid'};
 const expanded=expandLayoutObjectGroups(page,ids),items=page.filter(o=>expanded.includes(o.id));
 if(ungroup?!items.some(o=>o.objectGroupId):items.length<2||selectedLayoutObjectGroup(page,selectedIds,individual).length>0)return {status:'same'};
 if(sequenceGroupMutationGuard(items))return {status:'invalid'};const groupId=ungroup?null:createObjectId();
 return {...performLayoutObjectGrouping(items,groupId,{selectionIds:expanded}),groupId};
}
function performLayoutUngroup(groupId){
 const items=data.pages[data.page].filter(o=>o.objectGroupId===groupId);if(!items.length||sequenceGroupMutationGuard(items))return {status:'invalid'};
 return performLayoutObjectGrouping(items,null);
}
function performLayoutGroupDetach(ids){
 const page=data.pages[data.page];if(!layoutIndividualGroupSelectionActive(data,page,individualGroupSelection,selectedIds))return {status:'invalid'};
 const items=page.filter(item=>ids.includes(item.id)&&selectedIds.includes(item.id)&&item.objectGroupId);if(!items.length||sequenceGroupMutationGuard(items))return {status:'invalid'};
 return {...performLayoutObjectGrouping(items,null),detached:items.length};
}
function performLayoutGroupRename(items,value){
 if(!value||!items.length||items.every(item=>item.objectGroupName===value))return {status:'same'};
 const edit=beginLayoutStructureEdit();for(const item of items)item.objectGroupName=value;return finishLayoutStructureEdit(edit);
}
function performLayoutPhaseAddition(entry,index){
 const edit=beginLayoutStructureEdit();if(!insertLayoutPhase(data,index,entry))return {status:'invalid'};
 data.page=index;selectedPhaseIndexes=[];selected=null;selectedIds=[];const group=data.phaseGroups?.find(item=>item.id===entry.pageGroupIds);if(group)group.collapsed=false;data.activePhaseGroup=null;
 return finishLayoutStructureEdit(edit);
}
function startLayoutPhaseAddition(fieldBackground){
 commitPendingHistory();
 const addition={board:data,before:JSON.parse(JSON.stringify(data)),history:history.slice(),future:future.slice(),selected,selectedIds:selectedIds.slice(),phases:selectedPhaseIndexes.slice()};
 const result=performLayoutPhaseAddition(emptyLayoutPhase({groupId:data.activePhaseGroup||null,sequenceId:'seq-'+createObjectId(),fieldBackground}),data.pages.length);
 addition.page=data.pages[data.page];return {...result,addition};
}
function cancelLayoutPhaseAddition(addition){
 if(addition.board!==data||!data.pages.includes(addition.page))return {status:'stale'};
 Object.assign(data,addition.before);history=addition.history;future=addition.future;pendingHistoryState=null;pendingHistoryOwner=null;selected=addition.selected;selectedIds=addition.selectedIds;selectedPhaseIndexes=addition.phases;
 return finishLayoutStructureEdit({board:data},{history:false});
}
function performLayoutPhaseCopy(from){
 if(!Number.isInteger(from)||!data.pages[from])return {status:'invalid'};
 const copied=cloneConnectedObjects(data.pages[from]),sequenceId='seq-'+createObjectId();let copySequence;
 try{copySequence=window.Bolxiv.motion.preparePhaseCopy(data,[{index:from,items:copied,id:sequenceId}])}catch(error){return {status:'invalid',error:error.message}}
 const edit=beginLayoutStructureEdit(),at=from+1,entry=copyLayoutPhase(data,from,copied,sequenceId);insertLayoutPhase(data,at,entry);copySequence();
 data.page=at;selected=null;selectedIds=[];selectedPhaseIndexes=[];
 const group=data.phaseGroups?.find(item=>item.id===entry.pageGroupIds);if(group)group.collapsed=false;
 return finishLayoutStructureEdit(edit);
}
function performLayoutPhaseCopyToContent(sourceBoard,sourcePage,sourceGroup,destination){
 if(sourceBoard!==data||destination===data||!contentBoards.includes(destination))return {status:'invalid'};
 const selectedGroup=sourceGroup?sourceBoard.phaseGroups?.find(group=>group.id===sourceGroup):null;
 if(sourceGroup&&(!selectedGroup||data.activePhaseGroup!==sourceGroup)||!sourceGroup&&!sourceBoard.pages[sourcePage])return {status:'invalid'};
 const indexes=selectedGroup?sourceBoard.pages.flatMap((_,i)=>sourceBoard.pageGroupIds[i]===sourceGroup?[i]:[]):[sourcePage];
 const groupId=selectedGroup?createObjectId():null,entries=indexes.map(index=>({index,items:cloneConnectedObjects(sourceBoard.pages[index]),id:'seq-'+createObjectId()}));let copySequence;
 try{copySequence=window.Bolxiv.motion.preparePhaseCopy(sourceBoard,entries,sourceGroup,groupId)}catch(error){return {status:'invalid',error:error.message}}
 const before=JSON.stringify(destination);normalizeLayoutFields(destination);
 if(selectedGroup){const copied=JSON.parse(JSON.stringify(selectedGroup));copied.id=groupId;copied.position=destination.pages.length;destination.phaseGroups.push(copied)}
 for(const entry of entries){const phase=copyLayoutPhase(sourceBoard,entry.index,entry.items,entry.id);phase.pageNames=sourceBoard.pageNames[entry.index];phase.pageGroupIds=groupId;insertLayoutPhase(destination,destination.pages.length,phase)}
 copySequence();prepareLayoutStructureBoard(destination);
 const historyEntry=contentHistoryStore.get(destination)||{history:[],future:[]};if(!historyEntry.history.length||!sameHistoryState(historyEntry.history.at(-1),before))historyEntry.history.push(before);
 if(historyEntry.history.length>100)historyEntry.history.shift();historyEntry.future=[];contentHistoryStore.set(destination,historyEntry);
 const destinationName=destination.title||'名称未設定のコンテンツ';return {status:'changed',destinationName,message:destinationName+'へ'+(selectedGroup?'フェーズグループ':'フェーズ')+'を複製しました',saveNotice:scheduleBoardSave(false,{deferStatus:true})};
}
function performLayoutPhaseReorder(order,groupIds){
 if(!Array.isArray(order)||order.length!==data.pages.length||new Set(order).size!==order.length||order.some(i=>!Number.isInteger(i)||i<0||i>=data.pages.length))return {status:'invalid'};
 if(order.every((value,i)=>value===i)&&!groupIds)return {status:'same'};
 const edit=beginLayoutStructureEdit();if(groupIds)data.pageGroupIds=groupIds;
 selectedPhaseIndexes=reorderLayoutPhases(data,order,selectedPhaseIndexes);return finishLayoutStructureEdit(edit);
}
function performLayoutPhaseMenuMove(from,to){
 if(!data.pages[from]||((to<0||to>=data.pages.length)&&!data.pageGroupIds[from]))return {status:'invalid'};
 const edit=beginLayoutStructureEdit(),change=moveLayoutPhaseByMenu(data,from,to,selectedPhaseIndexes);selectedPhaseIndexes=change.indexes;return {...finishLayoutStructureEdit(edit),at:change.at};
}
function performLayoutPhaseGroupMove(movingGroup,groupId,position,beforeEmpty){
 if(!data.phaseGroups.some(group=>group.id===movingGroup)||movingGroup===groupId)return {status:'invalid'};
 const edit=beginLayoutStructureEdit(),change=moveLayoutPhaseGroup(data,movingGroup,groupId,position,beforeEmpty,selectedPhaseIndexes);selectedPhaseIndexes=change.indexes;return finishLayoutStructureEdit(edit);
}
function performLayoutPhaseMembershipMove(from,groupId,position,targetHeading){
 if(!Number.isInteger(from)||!data.pages[from])return {status:'invalid'};
 const edit=beginLayoutStructureEdit(),change=moveLayoutPhaseToGroup(data,from,groupId,position,targetHeading,selectedPhaseIndexes);selectedPhaseIndexes=change.indexes;return {...finishLayoutStructureEdit(edit),page:change.page};
}
function startLayoutGroupAddition(){
 commitPendingHistory();const addition={board:data,before:JSON.parse(JSON.stringify(data)),history:history.slice(),future:future.slice()};const edit=beginLayoutStructureEdit();
 const item={id:createObjectId(),name:'新規グループ',note:'',collapsed:false};data.phaseGroups.push(item);addition.id=item.id;return {...finishLayoutStructureEdit(edit),addition};
}
function cancelLayoutGroupAddition(addition){
 if(addition.board!==data||!data.phaseGroups.some(group=>group.id===addition.id))return {status:'stale'};
 Object.assign(data,addition.before);history=addition.history;future=addition.future;pendingHistoryState=null;pendingHistoryOwner=null;return finishLayoutStructureEdit({board:data},{history:false});
}
function performLayoutPhaseGroupName(id,value,addition=false){
 const item=data.phaseGroups.find(group=>group.id===id);if(!item||!value||item.name===value)return {status:'same'};
 const edit=addition?{board:data}:beginLayoutStructureEdit();item.name=value;return finishLayoutStructureEdit(edit,{history:!addition});
}
function performLayoutPhaseGroupToggle(id){
 const item=data.phaseGroups.find(group=>group.id===id);if(!item)return {status:'invalid'};item.collapsed=!item.collapsed;return finishLayoutStructureEdit({board:data});
}
function performLayoutPhaseGroupSelection(id){
 if(!data.phaseGroups.some(group=>group.id===id))return {status:'invalid'};
 finishLayoutHistoryBeforePhaseSelection();data.activePhaseGroup=id;selectedPhaseIndexes=[];phaseSelectionOwner=data;selected=null;selectedIds=[];individualGroupSelection=null;drag=null;
 return finishLayoutStructureEdit({board:data},{history:false});
}

function performLayoutHistoryStep(redo){
 const context=currentBoardContext();if(!context.editable)return {status:'invalid'};
 commitPendingHistory();pendingHistoryState=null;pendingHistoryOwner=null;
 const previousState=captureHistoryState(),source=redo?future:history,target=redo?history:future;
 if(!redo)while(source.length&&source.at(-1)===previousState)source.pop();if(!source.length)return {status:'same'};
 const restoredState=source.pop(),message=redo?historyResultMessage(previousState,restoredState,'やり直しました'):historyResultMessage(restoredState,previousState,'元に戻しました');target.push(previousState);
 const previousBoard=data,wasIndividual=layoutIndividualGroupSelectionActive(data,data.pages[data.page],individualGroupSelection,selectedIds),next=restoreLayoutBoard(historySnapshot(restoredState),previousBoard);
 data=next;window.Bolxiv?.motion?.restoreLayoutHistory(previousBoard,next,historySequenceState(restoredState));replaceContentHistoryBoard(previousBoard,next);
 data.page=layoutHistoryDisplayPage(previousState,restoredState,historySnapshot(restoredState).page);
 const selection=planRestoredLayoutSelection(data.pages[data.page],selectedIds,selected,wasIndividual);selectedIds=selection.ids;selected=selection.selected;individualGroupSelection=selection.individual?{board:data,page:data.pages[data.page],id:selection.individual}:null;
 const pointerId=drag?.pointerId;drag=null;selectedPhaseIndexes=[];phaseSelectionOwner=data;
 return {...finishLayoutStructureEdit({board:data},{history:false,propertySave:true}),message,pointerId};
}

function installLayoutContent(index){
 activeContent=index;data=contentBoards[index];restoreContentHistory();selected=null;selectedIds=[];individualGroupSelection=null;drag=null;selectedPhaseIndexes=[];phaseSelectionOwner=data;
}
function performLayoutContentSwitch(index){
 if(!Number.isInteger(index)||index<0||index>=contentBoards.length||index===activeContent||editingContentIndex>=0)return {status:'invalid'};
 storeContentHistory();contentBoards[activeContent]=data;installLayoutContent(index);return finishLayoutStructureEdit({board:data},{history:false,navigationOnly:true});
}
function performLayoutContentMove(from,to,after){
 if(editingContentIndex>=0||!Number.isInteger(from)||!Number.isInteger(to)||from<0||to<0||from>=contentBoards.length||to>=contentBoards.length||from===to)return {status:'invalid'};
 contentBoards[activeContent]=data;const before=captureContentList();moveLayoutContent(contentBoards,from,to,after);activeContent=contentBoards.indexOf(data);recordContentListChange('並べ替え',before);
 return editOperationResult({status:'changed'},scheduleBoardSave(false,{deferStatus:true}));
}
function performLayoutContentDelete(index){
 if(!Number.isInteger(index)||index<0||index>=contentBoards.length)return {status:'invalid'};
 storeContentHistory();contentBoards[activeContent]=data;const before=captureContentList();contentBoards.splice(index,1);if(!contentBoards.length)contentBoards=[newLayoutContent('新規コンテンツ1')];
 if(index<activeContent)activeContent--;else if(index===activeContent)activeContent=Math.min(index,contentBoards.length-1);
 installLayoutContent(activeContent);editingContentIndex=-1;recordContentListChange('削除',before);return finishLayoutStructureEdit({board:data},{history:false});
}
function startLayoutContentAddition(){
 const before=captureContentList(),previousIndex=activeContent,previousSelected=selected,previousSelectedIds=selectedIds.slice(),previousPhases=selectedPhaseIndexes.slice();storeContentHistory();contentBoards[activeContent]=data;
 const board=newLayoutContent('新規コンテンツ'+(contentBoards.length+1));contentBoards.push(board);installLayoutContent(contentBoards.length-1);
 pendingContentAddition={before,index:activeContent,board,previousIndex,selected:previousSelected,selectedIds:previousSelectedIds,phases:previousPhases};editingContentIndex=activeContent;contentEditDraft=board.title;
 return finishLayoutStructureEdit({board:data},{history:false});
}
function cancelLayoutContentAddition(addition){
 if(pendingContentAddition!==addition||contentBoards[addition.index]!==addition.board)return {status:'stale'};
 editingContentIndex=-1;contentEditDraft='';pendingContentAddition=null;contentHistoryStore.delete(addition.board);contentBoards.splice(addition.index,1);installLayoutContent(addition.previousIndex);selected=addition.selected;selectedIds=addition.selectedIds;selectedPhaseIndexes=addition.phases;
 return finishLayoutStructureEdit({board:data},{history:false});
}
function performLayoutContentRename(index,name,addition){
 if(!contentBoards[index]||!name)return {status:'invalid'};
 if(!addition&&contentBoards[index].title!==name)recordContentListChange('名称変更',captureContentList(),{board:contentBoards[index],before:contentBoards[index].title,after:name});
 contentBoards[index].title=name;if(index===activeContent)data.title=name;editingContentIndex=-1;contentEditDraft='';
 if(addition){recordContentListChange('追加',addition.before);pendingContentAddition=null;return finishLayoutStructureEdit({board:data},{history:false})}
 return editOperationResult({status:'changed'},scheduleBoardSave(false,{deferStatus:true}));
}
function performLayoutContentListRestore(redo){
 if(boardReadOnly||phaseComparisonActive()||editingContentIndex>=0)return {status:'invalid'};
 const source=redo?contentListFuture:contentListHistory,target=redo?contentListHistory:contentListFuture,entry=source.pop();if(!entry)return {status:'same'};
 storeContentHistory();contentBoards[activeContent]=data;const state=redo?entry.after:entry.before,active=data;
 contentBoards=state.boards.slice();if(state.phaseMasters&&(entry.label.startsWith('JSON')||entry.label==='Driveによる置換'))window.Bolxiv?.phaseMasters?.restoreRecords(state.phaseMasters,state.phaseMasterGroups);
 if(entry.rename)entry.rename.board.title=redo?entry.rename.after:entry.rename.before;
 let index=contentBoards.indexOf(active);if(index<0)index=Math.max(0,contentBoards.indexOf(state.active));installLayoutContent(index);
 if(state.sequenceState)window.Bolxiv.motion.restoreSyncState(state.sequenceState,contentBoards);
 target.push(entry);contentSelectorCache=null;return {...finishLayoutStructureEdit({board:data},{history:false}),message:'コンテンツ一覧：'+entry.label+'を'+(redo?'やり直しました':'元に戻しました')};
}
function performLayoutPhaseRemoval(index){
 if(!Number.isInteger(index)||index<0||index>=data.pages.length)return {status:'invalid'};
 const edit=beginLayoutStructureEdit();removeLayoutPhase(data,index,emptyLayoutPhase({sequenceId:'seq-'+createObjectId()}));selectedPhaseIndexes=[];selected=null;selectedIds=[];
 return finishLayoutStructureEdit(edit);
}
function performLayoutPhaseUngroup(id){
 if(!data.phaseGroups.some(g=>g.id===id))return {status:'same'};
 const edit=beginLayoutStructureEdit();removeLayoutPhaseGroup(data,id);return finishLayoutStructureEdit(edit);
}

function performLayoutDragCopyToggle(gesture,enabled){
 if(gesture?.mode!=='move'||!!gesture.ctrlAtStart===enabled||!canvasGestureItems(gesture)||enabled&&!gesture.moved)return {status:'same'};
 rememberCanvasGesture(gesture);const page=gesture.target.page;
 const lookup=new Map(page.map(item=>[item.id,item])),before=new Map(JSON.parse(gesture.beforeData).pages[data.page].map(item=>[item.id,item]));
 const originals=gesture.originalIds.map(id=>lookup.get(id));
 if(originals.some(item=>!item||item.locked||!before.has(item.id)))return {status:'same'};
 const owners=originals.map(item=>gesture.moveFollowTargets?followMovementTarget(item,lookup):item);
 if(enabled){
  const starts=new Map(gesture.starts.map(p=>[p.id,p])),saved=originals.map(o=>before.get(o.id));
  // Connection reconciliation may have stretched or rotated a moved segment.
  // Copy initial geometry with the current displayed positions of the selected
  // objects, and restore the movement owners and any affected dependents.
  const copies=cloneLayoutObjects(saved);
  gesture.starts=copies.map((copy,i)=>{
   const original=originals[i],owner=owners[i]||original,start=starts.get(owner.id)||before.get(owner.id),base=before.get(owner.id);
   copy.x=original.x;copy.y=original.y;
   return {id:copy.id,x:saved[i].x+(start.x-base.x),y:saved[i].y+(start.y-base.y)};
  });
  const sourceIds=new Set(gesture.originalIds);
  for(const id of new Set([...sourceIds,...(gesture.moveTouchedIds||[])])){
   const item=lookup.get(id),saved=before.get(id);if(!item||!saved)continue;
   // Keep the source reference and initial source properties. Dependent poses
   // only change through the geometry/connection reconciliation above.
   const keys=sourceIds.has(id)?new Set([...Object.keys(item),...Object.keys(saved)]):['x','y','width','rotation','followTargetId','lineConnections'];
   for(const key of keys){if(Object.hasOwn(saved,key))item[key]=saved[key];else delete item[key]}
  }
  gesture.moveTouchedIds?.clear();page.push(...copies);gesture.ids=copies.map(o=>o.id);gesture.ctrlAtStart=true;gesture.moveBlocked=false;
 }else{
  const copies=gesture.ids.map(id=>lookup.get(id));
  gesture.moveBlocked=owners.some(item=>!item);const moving=gesture.moveBlocked?originals:[...new Set(owners)];
  if(!gesture.moveBlocked)for(const owner of moving){
   // Prefer its own copy when a selection includes both the follower and its
   // movement owner. Otherwise transfer the copied follower's displacement.
   const direct=originals.indexOf(owner),i=direct>=0?direct:owners.indexOf(owner),original=originals[i],copy=copies[i];
   if(direct>=0){owner.x=copy.x;owner.y=copy.y}else{owner.x+=copy.x-original.x;owner.y+=copy.y-original.y}
  }
  page.splice(0,page.length,...page.filter(o=>!gesture.ids.includes(o.id)));gesture.ids=moving.map(item=>item.id);
  gesture.starts=moving.map(o=>({id:o.id,x:o.x,y:o.y}));gesture.startX=gesture.lastX;gesture.startY=gesture.lastY;gesture.ctrlAtStart=false;
  if(!gesture.moveBlocked)reconcileCanvasMove(gesture,gesture.ids);
 }
 gesture.target=createCanvasGestureTarget(data,gesture.ids);selectedIds=(enabled?gesture.ids:gesture.originalIds).slice();gesture.selectionIds=selectedIds.slice();selected=selectedIds.at(-1)||null;
 if(!enabled&&gesture.originalIndividualGroupSelection)individualGroupSelection=gesture.originalIndividualGroupSelection;
 return finishLayoutDragPreview(gesture);
}
function startLayoutDragCopies(originalIds){
 const page=data.pages[data.page],copies=cloneLayoutObjects(originalIds.map(id=>page.find(item=>item.id===id)));page.push(...copies);selectedIds=copies.map(item=>item.id);selected=selectedIds.at(-1)||null;return selectedIds;
}
function finishLayoutDragPreview(gesture){
 const result=finishLayoutStructureEdit({board:data},{history:false});gesture.target=createCanvasGestureTarget(data,gesture.ids);return result;
}
function withdrawLayoutDragCopies(gesture){
 if(!canvasGestureItems(gesture))return {status:'stale'};
 const page=gesture.target.page,ordered=planLayoutObjectDeletion(page,gesture.ids);if(ordered)page.splice(0,page.length,...ordered);
 selectedIds=gesture.originalIds;selected=selectedIds.at(-1)||null;if(gesture.originalIndividualGroupSelection)individualGroupSelection=gesture.originalIndividualGroupSelection;return finishLayoutStructureEdit({board:data},{history:false});
}

function performPhaseNoteChange(session,value,index){
 const board=session?.board;
 if(board!==data||session.page!==index||!board.pages[index])return {status:'stale'};
 if(value===(board.pageNotes?.[index]||''))return {status:'same'};
 const startsHistory=!session.started;
 if(startsHistory){stageLayoutHistory(session.before);session.started=true}
 board.pageNotes??=board.pages.map(()=>'');board.pageNotes[index]=value;
 if(startsHistory)commitPendingHistory();
 return {...editOperationResult({status:'changed'},scheduleNoteSave({deferStatus:true})),startsHistory};
}

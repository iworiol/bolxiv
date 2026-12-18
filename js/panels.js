// ===== js/canvas/number-input-commit.js =====
(()=>{
 const states=new WeakMap(),pointerSpins=new Map();let applying=false;
 const spinSelector='.coordinate-control input[type="number"],#printWidth,.print-page-fields fieldset label>input[type="number"]';
 const isSpin=node=>node?.matches?.(spinSelector);
 function state(spin){if(!states.has(spin))states.set(spin,{saved:spin.value,dirty:false,stepping:false});return states.get(spin)}
 function restore(spin){const current=state(spin);spin.value=current.saved;current.dirty=false}
 function releasePointer(id){const spin=pointerSpins.get(id);if(!spin)return;pointerSpins.delete(id);for(const owner of pointerSpins.values())if(owner===spin)return;states.get(spin).stepping=false}
 function releasePointers(){for(const id of pointerSpins.keys())releasePointer(id)}
 function commit(spin){
  const current=state(spin);if(!current.dirty)return;
  if(!spin.value.trim()||!Number.isFinite(Number(spin.value))){restore(spin);return}
  let value=Number(spin.value);
  if(spin.min!=='')value=Math.max(Number(spin.min),value);
  if(spin.max!=='')value=Math.min(Number(spin.max),value);
  spin.value=String(value);current.dirty=false;
  if(!['groupScaleNumber','groupSpacingNumber'].includes(spin.id)&&spin.closest('#inspector')&&spin.value!==current.saved&&!spin.dataset.historyPushed){recordHistory();spin.dataset.historyPushed='true'}
  applying=true;
  try{spin.dispatchEvent(new Event('input',{bubbles:true}));spin.dispatchEvent(new Event('change',{bubbles:true}))}
  finally{applying=false;current.saved=spin.value}
 }
 document.addEventListener('focusin',event=>{if(isSpin(event.target)){const current=state(event.target);current.saved=event.target.value;current.dirty=false}},true);
 document.addEventListener('pointerdown',event=>{
  releasePointer(event.pointerId);
  if(!isSpin(event.target))return;
  const spin=event.target,current=state(spin),rect=spin.getBoundingClientRect();
  if(event.clientX>=rect.right-20){current.stepping=true;pointerSpins.set(event.pointerId,spin)}
 },true);
 for(const type of ['pointerup','pointercancel','lostpointercapture'])document.addEventListener(type,event=>releasePointer(event.pointerId),true);
 window.addEventListener('blur',releasePointers);
 document.addEventListener('input',event=>{
  if(applying||!isSpin(event.target))return;
  // Hidden desktop fields also receive programmatic updates from phone controls.
  if(!event.isTrusted&&document.activeElement!==event.target&&event.target.matches('#printWidth,.print-page-fields fieldset label>input[type="number"]'))return;
  const current=state(event.target);current.dirty=true;
  event.stopImmediatePropagation();
  if(current.stepping)commit(event.target);
 },true);
 document.addEventListener('change',event=>{
  if(applying||!isSpin(event.target))return;
  event.stopImmediatePropagation();commit(event.target);
 },true);
 document.addEventListener('blur',event=>{if(isSpin(event.target)&&!applying)commit(event.target)},true);
 document.addEventListener('keydown',event=>{
  if(event.isComposing||event.keyCode===229||!isSpin(event.target)||!['Enter','Escape','ArrowUp','ArrowDown'].includes(event.key))return;
  const spin=event.target,current=state(spin);
  event.preventDefault();event.stopImmediatePropagation();
  if(event.key==='Escape'){restore(spin);return}
  if(event.key==='Enter'){commit(spin);return}
  if(!spin.value.trim()||!Number.isFinite(Number(spin.value)))restore(spin);
  if(spin.step==='any')spin.value=String(Number(spin.value)+(event.key==='ArrowUp'?1:-1));
  else if(event.key==='ArrowUp')spin.stepUp();else spin.stepDown();
  current.dirty=true;commit(spin);
 },true);
})();

;
// ===== js/desktop/desktop-header-phase-alignment.js =====
(()=>{
 const desktop=matchMedia('(min-width:851px)'),header=document.querySelector('.app>.top'),layout=document.querySelector('.layout'),phasePane=layout.querySelector(':scope>.right>.layer-group');
 let frame=0;
 function update(){frame=0;if(!desktop.matches)return;const left=Math.max(0,phasePane.getBoundingClientRect().left-header.getBoundingClientRect().left+header.scrollLeft)+'px';if(header.style.getPropertyValue('--phase-pane-header-left')!==left)header.style.setProperty('--phase-pane-header-left',left);const right=Math.max(0,header.getBoundingClientRect().right-phasePane.getBoundingClientRect().right)+'px';if(header.style.getPropertyValue('--phase-pane-header-right')!==right)header.style.setProperty('--phase-pane-header-right',right);const menu=header.querySelector('.phone-menu-toggle');if(menu){const menuRight=header.getBoundingClientRect().right-menu.getBoundingClientRect().right+'px';if(header.style.getPropertyValue('--header-menu-right')!==menuRight)header.style.setProperty('--header-menu-right',menuRight)}}
 function schedule(){if(!frame)frame=requestAnimationFrame(update)}
 const resize=new ResizeObserver(schedule);for(const node of [layout,phasePane,layout.querySelector(':scope>.battle'),layout.querySelector(':scope>.left')])if(node)resize.observe(node);
 new MutationObserver(schedule).observe(layout,{attributes:true,attributeFilter:['class','style']});
 window.addEventListener('resize',schedule);desktop.addEventListener('change',schedule);schedule();
})();

;
// ===== js/desktop/desktop-scroll-clearance.js =====
(()=>{
 const desktop=matchMedia('(min-width:851px)');
 function update(){
  if(!desktop.matches)return;
  for(const panel of document.querySelectorAll('.battle #pages,.right #objectList,.battle #layoutPropertiesPanel,.right #inspector')){
   const probe=document.createElement('div');
   probe.style.cssText='position:fixed;left:-10000px;width:100px;height:100px;overflow:scroll;visibility:hidden;border:0;padding:0;box-sizing:border-box';
   probe.style.scrollbarWidth=getComputedStyle(panel).scrollbarWidth;
   document.body.append(probe);const width=probe.offsetWidth-probe.clientWidth;probe.remove();
   panel.style.setProperty('--desktop-scroll-clearance',width>0?'8px':'16px');
  }
  const properties=document.getElementById('layoutPropertiesPanel'),layout=document.querySelector('.layout');
  // The memo body is created later; inherit the same clearance from its layout.
  if(properties&&layout)layout.style.setProperty('--desktop-scroll-clearance',getComputedStyle(properties).getPropertyValue('--desktop-scroll-clearance'));
 }
 desktop.addEventListener('change',update);window.addEventListener('resize',update);update();
})();

;
// ===== js/mobile/phone-number-step.js =====
(()=>{
 const selector='.coordinate-control input[type="number"],.output-phase-gap';
 function sync(root=document){
  const inputs=root instanceof Element&&root.matches(selector)?[root]:[...root.querySelectorAll(selector)];
  inputs.forEach(spin=>{
   let group=spin.parentElement.querySelector('.phone-number-step-buttons');
   if(!group){
    const control=createNumberStepButtons({label:spin.getAttribute('aria-label')||'数値',keepFocus:true,onStep(direction){if(spin.disabled)return;if(spin.matches('.output-phase-gap')){if(direction>0)spin.stepUp();else spin.stepDown();spin.dispatchEvent(new Event('input',{bubbles:true}));spin.dispatchEvent(new Event('change',{bubbles:true}))}else spin.dispatchEvent(new KeyboardEvent('keydown',{key:direction>0?'ArrowUp':'ArrowDown',bubbles:true,cancelable:true}))}});group=control.element;
    if(spin.matches('.output-phase-gap'))spin.addEventListener('input',()=>sync(spin));
    if(spin.matches('.output-phase-gap'))spin.parentElement.append(group);else spin.after(group);
   }
   if(spin.matches('.output-phase-gap')){let value=spin.parentElement.querySelector('.output-phase-gap-value');if(!value){value=document.createElement('output');value.className='output-phase-gap-value';value.htmlFor=spin.id;spin.before(value)}if(value.textContent!==spin.value)value.textContent=spin.value}
   group._numberStepControl.syncDisabled(spin.disabled);
  });
 }
 sync();
 const originalRenderInspector=renderInspector;
 const selectionKey=()=>JSON.stringify([activeContent,data.page,selectedIds]);
 let previousSelection=selectionKey(),inspectorCache=null;
 renderInspector=function(){
  const host=document.getElementById('inspector'),items=current().filter(o=>selectedIds.includes(o.id)),viewKey=JSON.stringify([selected,selectedIds,items,boardReadOnly,phaseComparisonActive(),data.activePhaseGroup,!!window.Bolxiv?.pngPreview?.active,individualGroupSelectionActive(),items.length?stage.clientWidth:0,items.length?stage.clientHeight:0]);
  if(document.getElementById('userPresetManager')?.hidden!==false&&!individualGroupSelectionActive()&&inspectorCache?.owner===data&&inspectorCache.page===current()&&inspectorCache.key===viewKey&&items.every((o,i)=>inspectorCache.items[i]===o)&&!host.contains(document.activeElement)&&host.innerHTML===inspectorCache.html&&inspectorCache.inputs.every(({node,value,checked})=>node.value===value&&node.checked===checked)){sync(host);return}
  const key=selectionKey(),preserve=key===previousSelection,positions=[];
  if(preserve){for(let node=document.getElementById('inspector');node;node=node.parentElement)positions.push({node,top:node.scrollTop,left:node.scrollLeft})}
  const result=originalRenderInspector.apply(this,arguments);
  sync(host);
  for(const position of positions){position.node.scrollTop=position.top;position.node.scrollLeft=position.left}
  previousSelection=key;
  inspectorCache={owner:data,page:current(),key:viewKey,items,html:host.innerHTML,inputs:[...host.querySelectorAll('input,select,textarea')].map(node=>({node,value:node.value,checked:node.checked}))};
  return result;
 };
 new MutationObserver(records=>{
  const ownerSelector='#inspector,#layoutPropertiesPanel,#fieldGuideEditor,.png-preview-settings,.coordinate-control',roots=new Set();
  for(const record of records){if(record.type==='attributes'){if(record.target.matches(selector))roots.add(record.target)}else{const owned=record.target instanceof Element&&!!record.target.closest(ownerSelector);for(const node of record.addedNodes)if(node instanceof HTMLElement&&node.isConnected&&(owned||node.matches(ownerSelector)))roots.add(node)}}
  for(const root of roots)sync(root);
 }).observe(document.querySelector('.layout'),{childList:true,subtree:true,attributes:true,attributeFilter:['disabled']});
})();

;
// ===== js/mobile/phone-canvas-height.js =====
function phoneCanvasDisplayHeight(panel,zoom=boardDisplayZoom,reserved=230,contentHeight=null,displayPadding=60){
 const style=getComputedStyle(panel),pixels=value=>parseFloat(value)||0;
 const remaining=Math.max(0,panel.clientHeight-pixels(style.paddingTop)-pixels(style.paddingBottom)-pixels(style.rowGap)-reserved);
 const surface=document.querySelector('.phase-comparison-grid')||document.getElementById('stage');
 const desired=(contentHeight??(surface.offsetHeight||640))*zoom/100+displayPadding;
 return Math.min(remaining,desired);
}
(()=>{
 const panel=document.getElementById('objectLayerPanel'),mobile=matchMedia('(max-width:850px)');
 function update(){
  if(!mobile.matches)return;
  const height=phoneCanvasDisplayHeight(panel)+'px';
  if(panel.style.getPropertyValue('--phone-canvas-height')!==height)panel.style.setProperty('--phone-canvas-height',height);
 }
 new ResizeObserver(update).observe(panel);
 new MutationObserver(update).observe(document.getElementById('boardZoomSpace'),{childList:true,attributes:true,attributeFilter:['style']});
 mobile.addEventListener('change',update);
 update();
})();

function phoneReaderLayoutMetrics(panel,footerHeight,rowHeight,zoom=boardDisplayZoom,contentHeight=null,displayPadding=60){const controlsMinHeight=230+footerHeight;return {canvasHeight:phoneCanvasDisplayHeight(panel,zoom,controlsMinHeight,contentHeight,displayPadding),controlsMinHeight,closedControlsHeight:rowHeight+8+38+footerHeight}}

;
// ===== js/desktop/desktop-phase-memo.js =====
(()=>{
 const desktop=matchMedia('(min-width:851px)'),host=document.getElementById('contentPanel'),properties=document.getElementById('toggleLayoutProperties');
 const memo=document.createElement('details');memo.className='phase-memo';memo.id='phaseMemo';
 memo.innerHTML='<summary><span class="phase-memo-caption">フェーズノート</span><span class="phase-memo-preview"></span></summary><div class="phase-memo-body"><div class="phase-memo-phase"></div><textarea aria-label="フェーズノート" placeholder="対象者・移動先・注意点などを自由に記入"></textarea></div>';
 host.append(memo);
 const input=memo.querySelector('textarea'),preview=memo.querySelector('.phase-memo-preview'),phase=memo.querySelector('.phase-memo-phase');
 const notePhase=document.createElement('select');notePhase.id='outputNotePhase';notePhase.setAttribute('aria-label','ノートを編集するフェーズ');notePhase.hidden=true;phase.before(notePhase);
 let outputNoteBoard=null,outputNoteIndex=null;
 function outputNoteEditing(){return !!window.Bolxiv?.pngPreview?.active&&phaseComparisonActive()&&!data.activePhaseGroup}
 function noteIndex(){return outputNoteEditing()&&selectedPhaseIndexes.includes(outputNoteIndex)?outputNoteIndex:data.page}
 notePhase.addEventListener('change',()=>{window.Bolxiv?.pngPreview?.flushNoteRefresh();session=null;outputNoteIndex=Number(notePhase.value);sync();input.scrollTop=0});
 const reading=document.createElement('div');reading.className='phase-memo-reading';reading.hidden=true;input.after(reading);
 let session=null,restorePropertiesAfterMemo=false,phoneReading=false,phoneNoteOpen=false,noteScrollFrame=0;
 let lastNoteContent=activeContent,lastNotePage=data.page,lastNoteGroup=data.activePhaseGroup,groupMemoState=null;
 function sync(){
  const phaseChanged=lastNoteContent!==activeContent||lastNotePage!==data.page||lastNoteGroup!==data.activePhaseGroup;
  lastNoteContent=activeContent;lastNotePage=data.page;lastNoteGroup=data.activePhaseGroup;
  const groupSelected=!!data.activePhaseGroup,enteringGroup=groupSelected&&groupMemoState===null;
  if(enteringGroup)groupMemoState={open:memo.open,phoneNoteOpen};
  if(groupSelected){memo.hidden=true;return}
  const outputEditing=outputNoteEditing();notePhase.hidden=!outputEditing;phase.hidden=outputEditing;
  if(outputEditing){
   if(outputNoteBoard!==data||!selectedPhaseIndexes.includes(outputNoteIndex))outputNoteIndex=selectedPhaseIndexes.includes(data.page)?data.page:selectedPhaseIndexes[0];
   outputNoteBoard=data;
   const key=JSON.stringify(selectedPhaseIndexes.map(index=>[index,data.pageNames[index]]));
   if(notePhase.dataset.optionsKey!==key){notePhase.replaceChildren(...selectedPhaseIndexes.map(index=>{const option=document.createElement('option');option.value=String(index);option.textContent=String(index+1).padStart(2,'0')+' '+(data.pageNames[index]||'');return option}));notePhase.dataset.optionsKey=key}
   notePhase.value=String(outputNoteIndex);
  }else{outputNoteBoard=null;outputNoteIndex=null}
  const index=noteIndex(),value=data.pageNotes?.[index]||'';
  const phone=!desktop.matches;
  const nextPhoneReading=phone&&boardReadOnly&&!window.Bolxiv?.pngPreview?.active;
  if(nextPhoneReading!==phoneReading){
   if(phoneReading)phoneNoteOpen=memo.open;
   phoneReading=nextPhoneReading;
   if(phoneReading)memo.open=phoneNoteOpen;
  }

  memo.hidden=false;
  const readingOnly=groupSelected||(boardReadOnly&&!window.Bolxiv?.pngPreview?.active)||(desktop.matches&&phaseComparisonActive()&&!outputEditing);
  input.hidden=readingOnly;reading.hidden=!readingOnly;
  const compareMemos=desktop.matches&&phaseComparisonActive()&&!outputEditing;
  const memoKey=JSON.stringify(compareMemos?selectedPhaseIndexes.map(index=>[index,data.pageNames[index],data.pageNotes?.[index]||'']):[value]);
  if(readingOnly&&reading.dataset.memoKey!==memoKey){
   const scroll=reading.scrollTop;reading.replaceChildren();reading.classList.toggle('memo-empty',!compareMemos&&!value.trim());
   if(compareMemos){
    for(const index of selectedPhaseIndexes){
     const section=document.createElement('section'),heading=document.createElement('div'),text=document.createElement('div');
     section.className='phase-memo-entry';heading.className='phase-memo-entry-title';text.className='phase-memo-entry-text';
     heading.textContent=String(index+1).padStart(2,'0')+' '+(data.pageNames[index]||'');
     const note=data.pageNotes?.[index]||'';text.textContent=note.trim()?note:'ノートはありません';text.classList.toggle('memo-empty',!note.trim());
     section.append(heading,text);reading.append(section);
    }
   }else reading.textContent=value.trim()?value:'ノートはありません';
   reading.dataset.memoKey=memoKey;reading.scrollTop=scroll;
  }
  if(input.value!==value)input.value=value;
  if(phaseChanged){cancelAnimationFrame(noteScrollFrame);noteScrollFrame=requestAnimationFrame(()=>{noteScrollFrame=0;(reading.hidden?input:reading).scrollTop=0})}
  input.readOnly=groupSelected||(boardReadOnly&&!window.Bolxiv?.pngPreview?.active)||(phaseComparisonActive()&&!outputEditing);
  input.setAttribute('aria-label','フェーズ'+String(index+1).padStart(2,'0')+'のノート');
  phase.textContent=String(index+1).padStart(2,'0')+' '+(data.pageNames[index]||'');phase.title=phase.textContent;
  preview.textContent=value.trim().replace(/\s+/g,' ')||'未記入';const summary=memo.querySelector('summary');summary.title=phase.textContent+'\nフェーズノートを開閉'+(value?'\n'+value:'\nノートは未記入です');preview.title=summary.title;
  if(groupMemoState!==null){memo.open=groupMemoState.open;phoneNoteOpen=groupMemoState.phoneNoteOpen;groupMemoState=null}
  if(session&&(session.board!==data||session.page!==noteIndex()))session=null;
 }
 function closeProperties(){if(memo.dataset.sidebarManaged==='true')return;if(desktop.matches&&memo.open&&properties.getAttribute('aria-expanded')==='true'){restorePropertiesAfterMemo=true;properties.onclick({currentTarget:properties})}}
 memo.open=desktop.matches&&viewSettings.phaseMemoExpanded===true;
 memo.addEventListener('toggle',()=>{
  if(phoneReading){phoneNoteOpen=memo.open;return}
  if(!desktop.matches)return;
  if(memo.dataset.sidebarManaged==='true')return;
  if(memo.open)closeProperties();
  else{
   if(restorePropertiesAfterMemo&&properties.getAttribute('aria-expanded')!=='true')properties.onclick({currentTarget:properties});
   restorePropertiesAfterMemo=false;
  }
  rememberViewSetting('phaseMemoExpanded',memo.open);
 });
 properties.addEventListener('click',()=>{if(desktop.matches&&properties.getAttribute('aria-expanded')==='true')memo.open=false});
 input.addEventListener('focus',()=>{session={board:data,page:noteIndex(),before:JSON.stringify(data),started:false}});
 input.addEventListener('blur',()=>{session=null;sync();window.Bolxiv?.pngPreview?.flushNoteRefresh()});
 input.addEventListener('compositionstart',()=>window.Bolxiv?.pngPreview?.cancelNoteRefresh());
 input.addEventListener('compositionend',()=>window.Bolxiv?.pngPreview?.scheduleNoteRefresh());
 input.addEventListener('input',event=>{
  if(data.activePhaseGroup||(boardReadOnly&&!window.Bolxiv?.pngPreview?.active)||window.Bolxiv?.pngPreview?.saving||(phaseComparisonActive()&&!outputNoteEditing())){sync();return}
  if(input.value===(data.pageNotes?.[noteIndex()]||''))return;
  if(!session||session.board!==data||session.page!==noteIndex())session={board:data,page:noteIndex(),before:JSON.stringify(data),started:false};
  const startsHistory=!session.started;
  if(startsHistory){recordHistory(session.before);session.started=true}
  data.pageNotes??=data.pages.map(()=>'');data.pageNotes[noteIndex()]=input.value;
  if(startsHistory)updateHistoryButtons();
  scheduleNoteSave();
  if(!event.isComposing)window.Bolxiv?.pngPreview?.scheduleNoteRefresh();
 });
 const renderBeforeMemo=render;render=function(){renderBeforeMemo();sync()};
 new MutationObserver(sync).observe(document.body,{attributes:true,attributeFilter:['class']});
 desktop.addEventListener('change',()=>{
  if(memo.dataset.sidebarManaged==='true'){sync();return}
  if(desktop.matches)closeProperties();
  else if(memo.open&&properties.getAttribute('aria-expanded')!=='true')properties.onclick({currentTarget:properties});
  sync();
 });
 closeProperties();sync();
})();

;
// ===== js/desktop/desktop-phase-tools.js =====
(()=>{
 const desktop=matchMedia('(min-width:851px)'),layout=document.querySelector('.layout'),panel=document.getElementById('objectLayerPanel');
 const listButton=document.getElementById('toggleLayers'),objectButton=document.getElementById('toggleInspector'),phaseButton=document.getElementById('toggleLayoutProperties');
 const list=listButton.closest('.property-group'),object=objectButton.closest('.property-group'),phase=phaseButton.closest('.content-properties'),memo=document.getElementById('phaseMemo');
 const objectBody=document.getElementById('propertyPanel'),phaseBody=document.getElementById('layoutPropertiesPanel');
 const rail=document.createElement('div');rail.className='desktop-phase-sidebar';rail.hidden=true;rail.setAttribute('aria-label','選択中フェーズの一覧・設定');panel.append(rail);
 const resizeHandle=document.getElementById('layerPropertyResize');
 const phaseListButton=document.getElementById('toggleBattlePages'),phaseListBody=document.getElementById('pageListPanel');
 function setPhaseList(open){
  setDisclosure(phaseListButton,phaseListBody,open);
  const controls=phaseListButton.closest('.page-controls');
  controls.style.flex=open?'1 1 0':'0 0 36px';controls.style.minHeight=open?'0':'36px';controls.style.height=open?'auto':'36px';
 }
 // The note belongs to the phase properties in both layouts.
 const homes=[list,resizeHandle,object,phase].map(node=>{const anchor=document.createComment('desktop phase tool home');node.before(anchor);return {node,anchor}});
 let resizeGesture=null;
 if(Number.isFinite(viewSettings.desktopObjectListHeight)&&viewSettings.desktopObjectListHeight>=80)rail.style.setProperty('--desktop-list-height',viewSettings.desktopObjectListHeight+'px');
 function resizeList(height){
  const openTool=[object,phase,memo].find(node=>node.classList.contains('is-open'));if(!openTool||readingMode)return;
  if(twoColumns)return;
  const next=Math.max(80,Math.min(rail.clientHeight-240,height));
  rail.style.setProperty('--desktop-list-height',next+'px');rememberViewSetting('desktopObjectListHeight',next);
 }
 resizeHandle.addEventListener('pointerdown',event=>{
  if(!active||event.button!==0)return;
  event.preventDefault();resizeGesture={id:event.pointerId,y:event.clientY,height:list.getBoundingClientRect().height};
  resizeHandle.setPointerCapture(event.pointerId);resizeHandle.classList.add('resizing');
 });
 resizeHandle.addEventListener('pointermove',event=>{if(resizeGesture&&event.pointerId===resizeGesture.id)resizeList(resizeGesture.height+event.clientY-resizeGesture.y)});
 for(const name of ['pointerup','pointercancel','lostpointercapture'])resizeHandle.addEventListener(name,()=>{resizeGesture=null;resizeHandle.classList.remove('resizing')});
 resizeHandle.addEventListener('keydown',event=>{if(active&&['ArrowUp','ArrowDown'].includes(event.key)){event.preventDefault();resizeList(list.getBoundingClientRect().height+(event.key==='ArrowDown'?10:-10))}});
 memo.dataset.sidebarManaged='true';
 let active=false,mobileState=null;
 let groupWasSelected=false,columnsBeforeGroup=null;
 let currentTool=['object','phase','memo',''].includes(viewSettings.desktopPhaseTool)?viewSettings.desktopPhaseTool:'object';
 let readingMode=false,editingTool=currentTool,editingListOpen=true;
 let selectedPhaseTool=['phase','memo'].includes(currentTool)?currentTool:viewSettings.desktopPhasePanelTab==='memo'?'memo':'phase';
 const phaseHeading=document.createElement('div');phaseHeading.className='desktop-phase-shared-heading';phaseHeading.hidden=true;
 const contentPhasePanel=document.createElement('section');contentPhasePanel.className='desktop-content-phase-panel';contentPhasePanel.hidden=true;document.getElementById('contentPanel').append(contentPhasePanel);
 let phasePanelOpen=viewSettings.desktopContentPhaseExpanded!==false,groupPanelOpen=true;
 if(currentTool==='phase'||currentTool==='memo')currentTool='object';
 const contentResize=document.getElementById('phasePropertyResize'),contentList=phaseListButton.closest('.page-controls');contentResize.classList.add('pane-height-resize');
 let contentShare=Number.isFinite(viewSettings.desktopContentPhaseShare)?Math.max(.1,Math.min(.9,viewSettings.desktopContentPhaseShare)):.5,contentGesture=null;
 let contentSplitFrame=0,lastContentSplitState=null;
 function scheduleContentSplit(){if(contentSplitFrame)return;contentSplitFrame=requestAnimationFrame(()=>{contentSplitFrame=0;updateContentSplit()})}
 function updateContentSplit(){if(!active)return;const open=(data.activePhaseGroup?(document.querySelector('#phaseMasterGroupProperties>.accordion-toggle')?.getAttribute('aria-expanded')!=='false'&&groupPanelOpen):(document.querySelector('#phaseMasterAssignment>.accordion-toggle')?.getAttribute('aria-expanded')!=='false'&&phasePanelOpen))&&phaseListButton.getAttribute('aria-expanded')==='true';contentResize.setAttribute('aria-disabled',String(!open));if(!open){contentList.style.removeProperty('flex');return}const available=contentList.getBoundingClientRect().height+(document.getElementById(data.activePhaseGroup?'phaseMasterGroupProperties':'phaseMasterAssignment')||contentPhasePanel).getBoundingClientRect().height;if(available<=0)return;const height=Math.max(100,Math.min(available-180,available*contentShare));const flex='0 0 '+height+'px';if(contentList.style.getPropertyValue('flex')!==flex)contentList.style.setProperty('flex',flex,'important');contentResize.setAttribute('aria-valuemin','10');contentResize.setAttribute('aria-valuemax','90');contentResize.setAttribute('aria-valuenow',String(Math.round(contentShare*100)))}
 contentResize.addEventListener('pointerdown',event=>{if(!active||phaseListButton.getAttribute('aria-expanded')!=='true'||!(data.activePhaseGroup?groupPanelOpen:phasePanelOpen)||event.button!==0)return;event.preventDefault();contentGesture={id:event.pointerId,y:event.clientY,height:contentList.getBoundingClientRect().height,total:contentList.getBoundingClientRect().height+(document.getElementById(data.activePhaseGroup?'phaseMasterGroupProperties':'phaseMasterAssignment')||contentPhasePanel).getBoundingClientRect().height};contentResize.setPointerCapture(event.pointerId);contentResize.classList.add('resizing')});
 contentResize.addEventListener('pointermove',event=>{if(!contentGesture||event.pointerId!==contentGesture.id)return;contentShare=Math.max(.1,Math.min(.9,(contentGesture.height+event.clientY-contentGesture.y)/contentGesture.total));rememberViewSetting('desktopContentPhaseShare',contentShare);updateContentSplit()});
 for(const name of ['pointerup','pointercancel','lostpointercapture'])contentResize.addEventListener(name,()=>{contentGesture=null;contentResize.classList.remove('resizing')});
 contentResize.addEventListener('keydown',event=>{if(!active||phaseListButton.getAttribute('aria-expanded')!=='true'||!(data.activePhaseGroup?groupPanelOpen:phasePanelOpen)||!['ArrowUp','ArrowDown'].includes(event.key))return;event.preventDefault();contentShare=Math.max(.1,Math.min(.9,contentShare+(event.key==='ArrowDown'?.02:-.02)));rememberViewSetting('desktopContentPhaseShare',contentShare);updateContentSplit()});
 window.addEventListener('phase-properties-toggle',scheduleContentSplit);
 new ResizeObserver(scheduleContentSplit).observe(document.getElementById('contentPanel'));
 new MutationObserver(scheduleContentSplit).observe(phaseListButton,{attributes:true,attributeFilter:['aria-expanded']});
 const phaseTitle=document.createElement('button');phaseTitle.type='button';phaseTitle.id='desktopPhasePanelTitle';phaseTitle.className='desktop-phase-panel-title';
 const phaseSwitch=document.createElement('button');phaseSwitch.type='button';phaseSwitch.id='desktopPhaseSwitch';phaseSwitch.className='desktop-phase-switch';phaseSwitch.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h16l-4-4M20 16H4l4 4"/></svg>';
 const phaseCollapse=document.createElement('button');phaseCollapse.type='button';phaseCollapse.id='desktopPhaseSectionToggle';phaseCollapse.className='desktop-phase-collapse';
 for(const button of [phaseTitle,phaseSwitch,phaseCollapse])button.setAttribute('aria-controls',phaseBody.id+' '+memo.id);
 phaseHeading.append(phaseTitle,phaseSwitch,phaseCollapse);
 function syncPhaseHeading(){
  const group=!!data.activePhaseGroup;rail.classList.toggle('desktop-group-tools',group);phaseHeading.hidden=!active||group;contentPhasePanel.classList.toggle('desktop-group-tools',group);
  const open=group?groupPanelOpen:phasePanelOpen;phaseHeading.dataset.expanded=String(open);contentPhasePanel.classList.toggle('group-properties-collapsed',group&&!open);
  const phaseLabel='<strong>フェーズ プロパティ</strong> / ノート',memoLabel='<strong>フェーズ</strong> プロパティ / <strong>ノート</strong>';
  const markup='<span class="desktop-phase-label">'+(selectedPhaseTool==='phase'?phaseLabel:memoLabel)+'</span><span class="desktop-phase-label-measure" aria-hidden="true">'+phaseLabel+'</span><span class="desktop-phase-label-measure" aria-hidden="true">'+memoLabel+'</span>';
  if(phaseTitle.innerHTML!==markup)phaseTitle.innerHTML=markup;
  phaseTitle.setAttribute('aria-expanded',String(open));phaseTitle.setAttribute('aria-label',(selectedPhaseTool==='phase'?'フェーズプロパティ':'フェーズノート')+'を選択中。設定・ノート欄を'+(open?'閉じる':'開く'));
  phaseSwitch.title=selectedPhaseTool==='phase'?'フェーズノートを表示':'フェーズプロパティを表示';phaseSwitch.setAttribute('aria-label',phaseSwitch.title);
  phaseCollapse.textContent=open?'−':'＋';phaseCollapse.title=open?'設定・ノートを閉じる':'設定・ノートを開く';phaseCollapse.setAttribute('aria-label',phaseCollapse.title);phaseCollapse.setAttribute('aria-expanded',String(open));
  for(const button of [phaseTitle,phaseCollapse])button.disabled=false;
  phaseSwitch.disabled=!!window.Bolxiv?.pngPreview?.active;
  if(active){contentPhasePanel.hidden=false;phase.hidden=!group&&(!open||selectedPhaseTool!=='phase'||readingMode);memo.hidden=group||!open||(selectedPhaseTool!=='memo'&&!readingMode);phase.classList.toggle('is-open',!phase.hidden);memo.classList.toggle('is-open',!memo.hidden);phaseBody.hidden=phase.hidden||!open;phaseBody.classList.toggle('hidden',phaseBody.hidden);phaseBody.style.display=phaseBody.hidden?'none':'flex';memo.open=!memo.hidden;phaseButton.setAttribute('aria-expanded',String(!phaseBody.hidden))}
  const splitState=[active,group,open,selectedPhaseTool,readingMode,phaseListButton.getAttribute('aria-expanded')].join('|');
  if(splitState!==lastContentSplitState){lastContentSplitState=splitState;scheduleContentSplit()}
 }
 function togglePhasePanel(){if(active){phasePanelOpen=!phasePanelOpen;rememberViewSetting('desktopContentPhaseExpanded',phasePanelOpen);syncPhaseHeading()}}
 bindPanelHeadingActions({surface:phaseHeading,title:phaseTitle,collapse:phaseCollapse,change:phaseSwitch,propertyClicks:true,onToggle:togglePhasePanel,canSwitch:()=>active,onSwitch:()=>{selectedPhaseTool=selectedPhaseTool==='phase'?'memo':'phase';rememberViewSetting('desktopPhasePanelTab',selectedPhaseTool);syncPhaseHeading()}});

 let twoColumns=viewSettings.desktopToolsTwoColumns===true;
 const columnsButton=document.createElement('button');columnsButton.type='button';columnsButton.className='desktop-columns-toggle';columnsButton.setAttribute('aria-controls',rail.id='desktopPhaseSidebar');list.append(columnsButton);
 columnsButton.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';
 function syncColumns(){
  layout.classList.toggle('desktop-tools-two-columns',active&&twoColumns&&!readingMode);
  columnsButton.disabled=readingMode||!!data.activePhaseGroup;
  list.hidden=active&&readingMode&&twoColumns;
  const countsTitle=listButton.title.replace(/^オブジェクトリストを開閉\n/,'');
  listButton.title=(!listButton.disabled&&!(active&&twoColumns)?'オブジェクトリストを開閉\n':'')+countsTitle;
  columnsButton.title=twoColumns?'オブジェクトリストを元の配置に戻す':'オブジェクトリストを独立表示する';
  columnsButton.setAttribute('aria-label',columnsButton.title);columnsButton.setAttribute('aria-pressed',String(twoColumns));
  if(active&&twoColumns&&!readingMode)setDisclosure(listButton,document.getElementById('layerListPanel'),true);
  syncResizeHandle();syncPhaseHeading();
 }
 function syncResizeHandle(){
  rail.classList.toggle('desktop-resize-enabled',active&&!twoColumns&&!readingMode&&listButton.getAttribute('aria-expanded')==='true'&&!!currentTool);
 }
 columnsButton.addEventListener('click',()=>{
  if(!active||readingMode||data.activePhaseGroup)return;
  twoColumns=!twoColumns;rememberViewSetting('desktopToolsTwoColumns',twoColumns);
  if(!twoColumns){
   setDisclosure(listButton,document.getElementById('layerListPanel'),!readingMode);
   if(!readingMode){rememberViewSetting('desktopObjectListExpanded',true);if(!currentTool)showTool('object')}
  }
  syncColumns();
  requestAnimationFrame(()=>{if(active)setBoardDisplayZoom(boardDisplayZoom,false)});
 });
 listButton.addEventListener('click',event=>{if(active&&twoColumns){event.preventDefault();event.stopImmediatePropagation()}},true);
 function syncReadingMode(){
  const next=active&&(boardReadOnly||phaseComparisonActive());
  if(next===readingMode)return;
  readingMode=next;layout.classList.toggle('desktop-reading-tools',next);
  listButton.disabled=next;objectButton.disabled=next;phaseButton.disabled=next;
  memo.querySelector('summary').setAttribute('tabindex',next?'-1':'0');
  if(next){editingTool=currentTool;editingListOpen=listButton.getAttribute('aria-expanded')==='true';setDisclosure(listButton,document.getElementById('layerListPanel'),false);showTool('memo',false)}
  else{
   setDisclosure(listButton,document.getElementById('layerListPanel'),editingListOpen);
   if(active)showTool(editingTool,false)
   else currentTool=editingTool;
  }
 }
 function syncPropertyHeadings(){
  if(!active){
   objectButton.textContent=objectButton.textContent.replace(/^オブジェクト(?!プロパティ)/,'オブジェクトプロパティ');
   objectButton.title=objectButton.textContent+'\nオブジェクトプロパティを開閉';
   phaseButton.firstChild.textContent=data.activePhaseGroup?'グループプロパティ':'フェーズプロパティ：';phaseButton.title='選択中フェーズのプロパティを開閉';
   return;
  }
  objectButton.textContent='オブジェクトプロパティ';objectButton.title='オブジェクトプロパティを開閉';
  phaseButton.firstChild.textContent=data.activePhaseGroup?'グループプロパティ':'フェーズプロパティ';phaseButton.title=(data.activePhaseGroup?'グループ':'フェーズ')+'プロパティを開閉';
 }
 function setDisclosure(button,body,open){
  setPanelExpanded(button,body,open,{scroll:body.querySelector('#objectList,#inspector,#pages')||body});
  syncResizeHandle();
 }
 function showTool(key,remember=true){
  if(key==='phase'||key==='memo'){selectedPhaseTool=key;phasePanelOpen=true;syncPhaseHeading();return}
  currentTool=key;
  if(!data.activePhaseGroup&&(key==='phase'||key==='memo')){selectedPhaseTool=key;if(remember)rememberViewSetting('desktopPhasePanelTab',key)}
  if(active&&twoColumns&&key&&!readingMode)setDisclosure(listButton,document.getElementById('layerListPanel'),true);
  object.classList.toggle('is-open',key==='object');
  setDisclosure(objectButton,objectBody,key==='object');
  if(remember)rememberViewSetting('desktopPhaseTool',key);
  syncPhaseHeading();
 }
 function selectionChanged(){
  const groupSelected=!!data.activePhaseGroup;
  if(active&&groupSelected&&!groupWasSelected){groupPanelOpen=true;columnsBeforeGroup=twoColumns}
  if(active&&!groupSelected&&groupWasSelected&&columnsBeforeGroup!==null){twoColumns=columnsBeforeGroup;columnsBeforeGroup=null}
  if(active&&groupSelected){twoColumns=false;syncPhaseHeading()}
  listButton.disabled=readingMode||groupSelected;objectButton.disabled=readingMode||groupSelected;phaseButton.disabled=readingMode&&!groupSelected;
  groupWasSelected=groupSelected;
  // Selection updates the inspector content without changing the chosen panel.
 }
 function place(){
  const next=desktop.matches;if(next===active)return;
  if(next){
   mobileState={object:objectButton.getAttribute('aria-expanded')==='true',phase:phaseButton.getAttribute('aria-expanded')==='true',memo:memo.open,phaseList:phaseListButton.getAttribute('aria-expanded')==='true'};
   active=true;layout.classList.add('desktop-phase-tools');rail.hidden=false;
   phaseListButton.disabled=false;phaseListButton.title='フェーズリストを開閉';
   rail.append(list,resizeHandle,object);contentPhasePanel.append(phaseHeading,phase);(document.querySelector('#phaseMasterAssignment .phase-master-phase-body')||contentPhasePanel).append(memo);
   if(typeof viewSettings.desktopObjectListExpanded==='boolean')setDisclosure(listButton,document.getElementById('layerListPanel'),viewSettings.desktopObjectListExpanded);
   showTool(currentTool,false);syncReadingMode();selectionChanged();syncPropertyHeadings();syncColumns();
  }else{
   active=false;contentList.style.removeProperty('flex');
   syncReadingMode();
   objectButton.textContent='オブジェクト';objectButton.title='オブジェクト設定を開閉';
   phaseButton.firstChild.textContent='フェーズ：';phaseButton.title='選択中フェーズの設定を開閉';
   for(const {node,anchor} of homes)anchor.after(node);
   rail.hidden=true;contentPhasePanel.hidden=true;phase.hidden=false;memo.hidden=false;layout.classList.remove('desktop-phase-tools');syncColumns();
   phaseListButton.disabled=false;phaseListButton.title='フェーズリストを開閉';phaseListButton.removeAttribute('role');phaseListButton.removeAttribute('aria-level');setPhaseList(mobileState.phaseList);
   for(const node of [object,phase,memo])node.classList.remove('is-open');
   setDisclosure(objectButton,objectBody,mobileState.object);setDisclosure(phaseButton,phaseBody,mobileState.phase);memo.open=mobileState.memo;

  }
 }
 for(const [button,key] of [[objectButton,'object'],[phaseButton,'phase'],[memo.querySelector('summary'),'memo']]){
  button.addEventListener('click',event=>{
   if(!active||button.closest('#pngPreview'))return;
   event.preventDefault();event.stopImmediatePropagation();if(data.activePhaseGroup&&key==='phase'){groupPanelOpen=!groupPanelOpen;syncPhaseHeading();return}if(boardReadOnly||phaseComparisonActive()||data.activePhaseGroup)return;showTool(currentTool===key?'':key);
  },true);
 }
 listButton.addEventListener('click',()=>{if(active&&!readingMode)rememberViewSetting('desktopObjectListExpanded',listButton.getAttribute('aria-expanded')==='true');syncResizeHandle()});
 const renderBeforeTools=render;render=function(){renderBeforeTools();syncReadingMode();selectionChanged();syncPropertyHeadings();syncColumns()};
 const selectionBeforeTools=renderSelectionOnly;renderSelectionOnly=function(){selectionBeforeTools.apply(this,arguments);selectionChanged();syncPropertyHeadings();syncColumns()};
 new MutationObserver(()=>{syncReadingMode();syncColumns()}).observe(document.body,{attributes:true,attributeFilter:['class']});
 desktop.addEventListener('change',()=>{place();syncPropertyHeadings()});place();syncPropertyHeadings();
})();

;
// ===== js/mobile/phone-canvas-pinch.js =====
(()=>{
 const mobile=matchMedia('(max-width:850px)'),space=document.getElementById('boardZoomSpace'),viewport=space.parentElement;
 let pinch=null,session=false,changed=false;const touchPointers=new Set();
 const enabled=()=>mobile.matches&&!document.querySelector('.layout').classList.contains('phone-content-open')&&!document.querySelector('.layout').classList.contains('phone-materials-open');
 const surface=()=>space.querySelector('.phase-group-overview:not([hidden]) .phase-group-artwork')||space.querySelector('.phase-comparison-grid')||document.getElementById('stage');
 function pair(touches){const a=Array.from(touches).find(touch=>touch.identifier===pinch.ids[0]),b=Array.from(touches).find(touch=>touch.identifier===pinch.ids[1]);return a&&b?{distance:Math.hypot(b.clientX-a.clientX,b.clientY-a.clientY),x:(a.clientX+b.clientX)/2,y:(a.clientY+b.clientY)/2}:null}
 function stop(event){if(event.cancelable)event.preventDefault();event.stopImmediatePropagation()}
 function stopObjectDrag(){
  if(tapPlacementGesture){const id=tapPlacementGesture.id;tapPlacementGesture=null;hideTouchPlacementPreview();if(stage.hasPointerCapture(id))stage.releasePointerCapture(id)}
  const previous=drag,hadSelection=selected!==null||selectedIds.length>0;
  drag=null;selected=null;selectedIds=[];
  previous?.box?.remove();clearAlignmentGuides();stage.classList.remove('ctrl-copy');
  if(previous?.beforeData)data=JSON.parse(previous.beforeData);
  if(previous)renderAndSave();else if(hadSelection)render();
 }
 const canvasTouch=touch=>viewport.contains(touch.target)||!!touch.target.closest?.('.obj,.controlbox,#boardZoomSpace');
 window.addEventListener('touchstart',event=>{
  if(!enabled()||event.touches.length<2||!Array.from(event.touches).every(canvasTouch))return;
  stop(event);session=true;
  if(pinch)return;
  stopObjectDrag();
  pinch={ids:[event.touches[0].identifier,event.touches[1].identifier],zoom:boardDisplayZoom};
  const point=pair(event.touches),rect=surface().getBoundingClientRect();
  if(!point?.distance||!rect.width||!rect.height){pinch=null;return}
  pinch.distance=point.distance;pinch.x=(point.x-rect.left)/rect.width;pinch.y=(point.y-rect.top)/rect.height;
 },{capture:true,passive:false});
 window.addEventListener('touchmove',event=>{
  if(!session)return;stop(event);
  if(!enabled()||!pinch)return;
  const point=pair(event.touches);if(!point)return;
  const before=boardDisplayZoom;
  setBoardDisplayZoom(pinch.zoom*point.distance/pinch.distance,false,false);
  changed=changed||boardDisplayZoom!==before;
  const rect=surface().getBoundingClientRect();
  viewport.scrollLeft+=rect.left+pinch.x*rect.width-point.x;
  viewport.scrollTop+=rect.top+pinch.y*rect.height-point.y;
 },{capture:true,passive:false});
 function finish(event){
  if(!session)return;
  if(event.touches.length<2)pinch=null;
  if(event.touches.length)return;
  session=false;
  if(changed)rememberViewSetting('boardDisplayZoom',boardDisplayZoom);
  changed=false;
 }
 for(const name of ['touchend','touchcancel'])window.addEventListener(name,finish,{capture:true,passive:true});
 window.addEventListener('pointermove',event=>{if(session&&event.pointerType==='touch')stop(event)},{capture:true,passive:false});
 window.addEventListener('pointerdown',event=>{
  if(event.pointerType!=='touch'||!enabled()||!viewport.contains(event.target))return;
  touchPointers.add(event.pointerId);
  if(session||touchPointers.size>1){session=true;stopObjectDrag();stop(event)}
 },{capture:true,passive:false});
 for(const name of ['pointerup','pointercancel'])window.addEventListener(name,event=>touchPointers.delete(event.pointerId),true);
 window.addEventListener('click',event=>{if(session&&viewport.contains(event.target))stop(event)},true);
})();

;
// Header lifecycle is shared; domain state and body placement belong to callers.
function createPanelView({heading,onSwitch,onToggle=()=>heading.click(),group:parentGroup,body:panelBody=null,scroll:scrollNode=null}){
 const group=parentGroup||heading.closest('.page-controls')||heading.parentElement;
 const header=createPanelHeader({barClass:'phone-object-tabs panel-view-header',titleClass:'phone-object-tabs-title',switchClass:'phone-list-property-change',collapseClass:'phone-object-collapse'}),{bar,title,change,collapse}=header;
 const controls=heading.getAttribute('aria-controls'),body=panelBody||document.getElementById(controls),scrollBody=scrollNode||body;if(body){group.classList.add('panel-view-frame');body.classList.add('panel-view-body');scrollBody.dataset.panelScroll='true'}if(controls){collapse.setAttribute('aria-controls',controls);title.setAttribute('aria-controls',controls)}group.prepend(bar);
 let disposed=false,collapsible=true;
 const actions=bindPanelHeadingActions({surface:bar,title,collapse,change,onToggle:()=>onToggle(),onSwitch:()=>onSwitch?.(),canToggle:()=>!disposed&&collapsible&&!collapse.disabled,canSwitch:()=>!disposed&&!change.disabled});title.setAttribute('role','button');title.tabIndex=0;
 return {group,bar,title,change,collapse,heading,
 update({markup,label,nextLabel,expanded=heading.getAttribute('aria-expanded')==='true',disabled=false,collapsible:canCollapse=true,switchable=true}){if(disposed)return;collapsible=canCollapse;change.hidden=!switchable;bar.dataset.collapsible=String(collapsible);collapse.hidden=!collapsible;if(collapsible)title.setAttribute('role','button');else title.removeAttribute('role');updatePanelHeader(header,{markup,label,nextLabel,expanded,collapsible});title.title=heading.textContent.trim();change.disabled=collapse.disabled=disabled;title.tabIndex=disabled||!collapsible?-1:0;title.setAttribute('aria-disabled',String(disabled));bar.dataset.expanded=String(expanded);group.dataset.panelExpanded=String(expanded);},
 setExpanded(open){if(!disposed&&!collapse.disabled&&heading.getAttribute('aria-expanded')!==String(!!open)){onToggle()}},
 captureScroll(){return scrollBody?{left:scrollBody.scrollLeft,top:scrollBody.scrollTop}:null},
 capture(){return {expanded:bar.dataset.expanded==='true',disabled:collapse.disabled}},
 dispose(){if(disposed)return;disposed=true;actions.dispose();bar.remove();if(!group.querySelector(':scope>.panel-view-header')){group.classList.remove('panel-view-frame');delete group.dataset.panelExpanded;body?.classList.remove('panel-view-body');if(scrollBody)delete scrollBody.dataset.panelScroll}}
 };
}
// Compatibility adapter while the existing callers migrate in small units.
function createPhoneListPropertyBar(options){return createPanelView(options)}

// ===== js/mobile/phone-object-tabs.js =====
(()=>{
 const mobile=matchMedia('(max-width:850px)'),panel=document.getElementById('objectLayerPanel');
 const listButton=document.getElementById('toggleLayers'),propertyButton=document.getElementById('toggleInspector');
 let selected=viewSettings.phoneObjectTab==='properties'?'properties':'list';
 const entries=[['list',listButton],['properties',propertyButton]].map(([key,heading])=>{
  const entry=createPhoneListPropertyBar({heading,scroll:document.getElementById(key==='list'?'objectList':'inspector'),onToggle(){heading.click();sync()},onSwitch(){selected=key==='list'?'properties':'list';rememberViewSetting('phoneObjectTab',selected);const target=selected==='list'?listButton:propertyButton;if(target.getAttribute('aria-expanded')!=='true')target.click();sync()}});
  return {key,...entry};
 });
 function sync(){
  const enabled=mobile.matches&&!boardReadOnly;panel.classList.toggle('phone-object-tabbed',enabled);panel.dataset.objectTab=selected;panel.dataset.objectExpanded=(selected==='list'?listButton:propertyButton).getAttribute('aria-expanded');
  for(const entry of entries)entry.update({markup:entry.key==='list'?'<strong>オブジェクト リスト</strong> / プロパティ':'<strong>オブジェクト</strong> リスト / <strong>プロパティ</strong>',label:entry.key==='list'?'オブジェクトリスト':'オブジェクトプロパティ',nextLabel:entry.key==='list'?'オブジェクトプロパティを表示':'オブジェクトリストに戻る'});

 }
 panel.addEventListener('reveal-object-list',()=>{if(!mobile.matches)return;selected='list';rememberViewSetting('phoneObjectTab',selected);if(listButton.getAttribute('aria-expanded')!=='true')listButton.click();sync()});
 for(const heading of [listButton,propertyButton])new MutationObserver(sync).observe(heading,{attributes:true,attributeFilter:['aria-expanded'],childList:true,subtree:true,characterData:true});
 new MutationObserver(sync).observe(document.body,{attributes:true,attributeFilter:['class']});
 const before=render;render=function(){before();sync()};mobile.addEventListener('change',sync);sync();
})();

;
// ===== js/mobile/phone-phase-tabs.js =====
(()=>{
 const mobile=matchMedia('(max-width:850px)'),host=document.getElementById('contentPanel'),memo=document.getElementById('phaseMemo'),properties=document.getElementById('toggleLayoutProperties'),body=document.getElementById('layoutPropertiesPanel');
 const tabs=document.createElement('div');tabs.className='phone-phase-tabs';tabs.setAttribute('role','group');tabs.setAttribute('aria-label','フェーズの設定とノート');tabs.hidden=true;host.append(tabs);
 const shared=document.createElement('div');shared.className='phone-phase-shared';shared.hidden=true;host.append(shared);shared.append(tabs);
 const title=document.createElement('span');title.className='phone-phase-switch-title';title.setAttribute('aria-live','polite');title.setAttribute('role','button');title.tabIndex=0;title.setAttribute('aria-controls',body.id+' '+memo.id);tabs.append(title);
 let selected=viewSettings.phonePhaseTab==='memo'?'memo':'properties';
 const buttons=['toggle'].map(key=>{
  const button=document.createElement('button');button.type='button';button.id='phonePhaseSwitch-'+key;button.setAttribute('aria-controls',body.id+' '+memo.id);button.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h16l-4-4M20 16H4l4 4"/></svg>';
  button.onclick=()=>{selected=selected==='properties'?'memo':'properties';rememberViewSetting('phonePhaseTab',selected);sync()};tabs.append(button);return button;
 });
 let expanded=viewSettings.phonePhaseSectionExpanded!==false;
 const collapse=document.createElement('button');collapse.type='button';collapse.id='phonePhaseSectionToggle';collapse.setAttribute('aria-controls',body.id+' '+memo.id);tabs.append(collapse);
 bindPanelHeadingActions({surface:tabs,title,collapse,propertyClicks:true,onToggle:()=>{expanded=!expanded;rememberViewSetting('phonePhaseSectionExpanded',expanded);sync()}});
 const handle=document.getElementById('phasePropertyResize'),list=host.querySelector('.page-controls'),phaseButton=document.getElementById('toggleBattlePages');let gesture=null,ownsResize=false,resizedHeight=null;
 function canResize(){return !window.Bolxiv?.motion?.active&&!host.classList.contains('phone-phase-list-tabbed')&&mobile.matches&&!boardReadOnly&&expanded&&phaseButton.getAttribute('aria-expanded')==='true'}
 function resizeList(height){const available=list.getBoundingClientRect().height+(document.getElementById(data.activePhaseGroup?'phaseMasterGroupProperties':'phaseMasterAssignment')||shared).getBoundingClientRect().height;const next=Math.max(72,Math.min(available-120,height));resizedHeight=next;list.style.setProperty('flex','0 1 '+next+'px','important');ownsResize=true}
 handle.addEventListener('pointerdown',event=>{if(!canResize()||(event.pointerType!=='touch'&&event.button!==0))return;event.preventDefault();event.stopImmediatePropagation();gesture={id:event.pointerId,y:event.clientY,height:list.getBoundingClientRect().height};handle.classList.add('resizing');handle.setPointerCapture(event.pointerId)},true);
 handle.addEventListener('pointermove',event=>{if(!gesture||gesture.id!==event.pointerId)return;event.preventDefault();event.stopImmediatePropagation();resizeList(gesture.height+event.clientY-gesture.y)},true);
 for(const name of ['pointerup','pointercancel','lostpointercapture'])handle.addEventListener(name,()=>{gesture=null;handle.classList.remove('resizing')},true);
 handle.addEventListener('keydown',event=>{if(!canResize()||!['ArrowUp','ArrowDown'].includes(event.key))return;event.preventDefault();event.stopImmediatePropagation();resizeList(list.getBoundingClientRect().height+(event.key==='ArrowDown'?10:-10))},true);
 new MutationObserver(()=>{if(ownsResize&&phaseButton.getAttribute('aria-expanded')==='false'){list.style.removeProperty('flex');ownsResize=false}sync()}).observe(phaseButton,{attributes:true,attributeFilter:['aria-expanded']});
 function sync(){
  const output=mobile.matches&&!!window.Bolxiv?.pngPreview?.active;if(output&&!data.activePhaseGroup)selected='memo';
  const enabled=mobile.matches&&(!boardReadOnly||!!window.Bolxiv?.pngPreview?.active);tabs.hidden=!enabled;host.classList.toggle('phone-phase-tabbed',enabled);host.dataset.phaseTab=data.activePhaseGroup?'properties':selected;
  shared.hidden=!enabled;
  const open=expanded;collapse.disabled=false;
  shared.classList.toggle('is-collapsed',!open);collapse.textContent=open?'−':'＋';collapse.setAttribute('aria-expanded',String(open));collapse.title=open?'設定・ノートを閉じる':'設定・ノートを開く';collapse.setAttribute('aria-label',collapse.title);
  title.setAttribute('aria-expanded',String(expanded));
  if(enabled&&!canResize()&&ownsResize){list.style.removeProperty('flex');ownsResize=false}
  else if(enabled&&canResize()&&resizedHeight!==null){list.style.setProperty('flex','0 1 '+resizedHeight+'px','important');ownsResize=true}
  if(enabled)handle.style.setProperty('display',canResize()?'block':'none','important');else{handle.style.removeProperty('display');if(ownsResize){list.style.removeProperty('flex');ownsResize=false}}
  const propertyGroup=properties.parentElement;
  if(enabled){if(propertyGroup.parentElement!==shared)shared.append(propertyGroup)}
  else{
   if(propertyGroup.parentElement===shared||propertyGroup.parentElement===document.querySelector('.phone-view-content'))host.append(propertyGroup);
   // The selection surface owns mobile note placement.
  }
  const prefix=data.activePhaseGroup?'グループ':'フェーズ';
  const titleMarkup=data.activePhaseGroup?'<strong>グループプロパティ</strong>':selected==='properties'?'<strong>'+prefix+' プロパティ</strong> / ノート':'<strong>'+prefix+'</strong> プロパティ / <strong>ノート</strong>';
  if(title.innerHTML!==titleMarkup)title.innerHTML=titleMarkup;
  title.setAttribute('aria-label','フェーズ '+(selected==='properties'?'プロパティ':'ノート')+'を表示中。設定・ノート欄を'+(expanded?'閉じる':'開く'));
  buttons.forEach(button=>{button.disabled=output;button.hidden=!!data.activePhaseGroup;button.title=prefix+(selected==='properties'?'ノートを表示':'プロパティを表示');button.setAttribute('aria-label',button.title)});
  if(!enabled)return;
  if(selected==='memo'&&!data.activePhaseGroup&&!memo.closest('#pngPreview'))memo.open=true;
  else{properties.setAttribute('aria-expanded','true');body.hidden=false;body.classList.remove('hidden');body.style.display='flex'}
 }
 window.Bolxiv.phasePanel={
  showOutputNote(){if(!mobile.matches)return;selected='memo';expanded=true;sync()},
  capture:()=>({selected,expanded,memoOpen:memo.open,memoIsOpen:memo.classList.contains('is-open')}),
  restore(state){selected=state.selected;expanded=state.expanded;memo.open=state.memoOpen;memo.classList.toggle('is-open',state.memoIsOpen);rememberViewSetting('phonePhaseTab',selected);rememberViewSetting('phonePhaseSectionExpanded',expanded);sync()}
 };
 const previousRender=render;render=function(){previousRender();sync()};
 document.addEventListener('sequence-mode-changed',sync);
 new MutationObserver(sync).observe(document.body,{attributes:true,attributeFilter:['class']});mobile.addEventListener('change',sync);sync();
})();

;
// ===== js/help/pc-tutorial.js =====
(()=>{
 const desktop=matchMedia('(min-width:851px)');
 const menuButton=document.createElement('button');menuButton.type='button';menuButton.setAttribute('role','menuitem');menuButton.dataset.helpAction='tutorial';menuButton.textContent='チュートリアル';helpMenu.querySelector('[data-help-action="guide"]').after(menuButton);
 const intro=document.createElement('dialog');intro.id='tutorialIntro';intro.setAttribute('aria-labelledby','tutorialIntroTitle');
 intro.innerHTML='<h2 id="tutorialIntroTitle">小さな攻略図を作ってみよう</h2><p>配置・サイズ調整・移動・フェーズ複製・ノート・元に戻すを、約3分で試せます。</p><p>チュートリアル専用のコンテンツを追加します。終了するとサンプルデータを削除し、開始前の画面に戻ります。</p><div class="tutorial-intro-actions"><button type="button" id="tutorialCancel">キャンセル</button><button type="button" id="tutorialStart" class="tutorial-primary">チュートリアルを始める</button></div>';document.body.append(intro);
 const choice=document.createElement('div');choice.className='field';choice.innerHTML='<label for="tutorialKind">チュートリアル</label><select id="tutorialKind"><option value="basic">基本操作</option><option value="sequence">シーケンス</option></select><label for="tutorialLesson" hidden>操作する内容</label><select id="tutorialLesson" hidden><option value="move">移動</option><option value="display">表示切替</option></select>';intro.querySelector('.tutorial-intro-actions').before(choice);
 const kindChoice=choice.querySelector('#tutorialKind'),lessonChoice=choice.querySelector('#tutorialLesson');
 function updateIntro(){const sequence=kindChoice.value==='sequence';lessonChoice.hidden=lessonChoice.previousElementSibling.hidden=!sequence;document.getElementById('tutorialIntroTitle').textContent=sequence?'シーケンスを作ってみよう':'小さな攻略図を作ってみよう';intro.querySelector('p').textContent=sequence?(desktop.matches?'移動と表示切替の操作を、それぞれ約3分で体験できます。':'シーケンスのチュートリアルはPCで利用できます。PCで作成した動きはスマホで再生できます。'):'配置・サイズ調整・移動・フェーズ複製・ノート・元に戻すを、約3分で試せます。';document.getElementById('tutorialStart').disabled=sequence&&!desktop.matches}
 kindChoice.onchange=updateIntro;
 const panel=document.createElement('section');panel.id='pcTutorial';panel.hidden=true;panel.setAttribute('role','region');panel.setAttribute('aria-label','PCチュートリアル');
 panel.innerHTML='<div class="tutorial-progress" id="tutorialProgress"></div><h2 id="tutorialTitle"></h2><p id="tutorialInstruction"></p><p id="tutorialStatus" role="status" aria-live="polite"></p><div class="tutorial-footer"><button type="button" id="tutorialExit">途中で終了</button><button type="button" id="tutorialNext" class="tutorial-primary">次へ</button></div>';document.body.append(panel);
 const restart=document.createElement('button');restart.id='tutorialRestart';restart.textContent='やり直す';restart.hidden=true;panel.querySelector('.tutorial-footer').prepend(restart);const other=document.createElement('button');other.id='tutorialOther';other.hidden=true;panel.querySelector('.tutorial-footer').insertBefore(other,document.getElementById('tutorialNext'));
 const highlight=document.createElement('div');highlight.id='tutorialHighlight';highlight.hidden=true;highlight.setAttribute('aria-hidden','true');document.body.append(highlight);
 const get=id=>document.getElementById(id);let session=null,timer=null,starting=false;
 const practice=()=>session&&data.tutorialPracticeId===session.id;
 const circle=()=>practice()?current().find(item=>item.type==='circle'):null;
 function phaseNoteTarget(){const input=get('phaseMemo').querySelector('textarea'),visible=node=>node?.checkVisibility({checkVisibilityCSS:true})&&node.getBoundingClientRect().height>0;if(visible(input))return input;if(!desktop.matches){if(!document.querySelector('.layout').classList.contains('phone-content-open'))return document.querySelector('.phone-content-icon');const change=[...get('contentPanel').querySelectorAll('.phone-list-property-change')].find(node=>visible(node)&&node.getAttribute('aria-label')==='フェーズプロパティを表示');if(change)return change;return get('phaseMasterAssignment').querySelector('.phone-object-collapse')}return get('phaseMasterAssignment').querySelector('.accordion-toggle')}
 const steps=[
  {title:'円範囲を配置する',text:'左の「AoE」で円範囲をクリックし、キャンバスをクリックして配置してください。',target:()=>document.querySelector('.left .tool[data-tool="circle"] .glyph'),done:()=>!!circle()},
  {title:'サイズを変える',text:'円範囲をクリックして選び、右側のプロパティで「サイズ」を150px以上にしてください。スライダーでも数値入力でも変更できます。',target:()=>get('widthSpin')||document.querySelector('#objects .obj'),done:()=>!!circle()&&circle().width>=150},
  {title:'矢印キーで移動する',text:'キャンバス上の円範囲をクリックして選び、上下左右キーで動かしてください。数値欄を入力中なら、先に円範囲をクリックします。',target:()=>document.querySelector('#objects .obj'),enter:()=>{const item=circle();session.position=item?{x:item.x,y:item.y}:null},done:()=>{const item=circle();return !!item&&!!session.position&&(Math.abs(item.x-session.position.x)>.001||Math.abs(item.y-session.position.y)>.001)}},
  {title:'フェーズを複製する',text:'フェーズリスト見出し右側の複製を押し、「このコンテンツに複製」を選んでください。配置と設定を引き継いだ次のフェーズを作れます。',target:()=>get('copyPage'),enter:()=>{session.sourcePage=data.page;session.sourceId=circle()?.id},done:()=>data.pages.length>=2&&data.page!==session.sourcePage&&!!circle()&&circle().id!==session.sourceId},
  {title:'ノートを残す',text:'コンテンツ管理ペインの「フェーズプロパティ」を開き、下の「フェーズノート」に「ここで集合」など短いメモを入力してください。ノートはフェーズごとに保存されます。',target:phaseNoteTarget,done:()=>!!data.pageNotes?.[data.page]?.trim()},
  {title:'元に戻す・やり直す',text:'ノート欄の外をクリックし、左上の「元に戻す」、続けて「やり直す」を押してください。入力したノートが戻れば完了です。',target:()=>get(session.sawUndo?'redo':'undo'),enter:()=>{session.note=data.pageNotes[data.page];session.notePage=data.page;session.sawUndo=false},done:()=>{const note=data.pageNotes?.[session.notePage]||'';if(note!==session.note)session.sawUndo=true;return session.sawUndo&&note===session.note}}
 ];
 const mobileSteps=[
  {...steps[0],text:'オブジェクト欄の見出し左の図形ボタンを押し、的のアイコン「AoE」から円範囲をタップします。続いてキャンバスをタップして配置してください。',target:()=>document.querySelector('.layout').classList.contains('phone-materials-open')?document.querySelector('.left .tool[data-tool="circle"]'):document.querySelector('.phone-material-pin')},
  {...steps[1],enter:()=>{const item=circle();if(item){selected=item.id;selectedIds=[item.id];renderSelectionOnly()}const host=get('objectLayerPanel');if(host.dataset.objectTab!=='properties')get('toggleLayers').parentElement.querySelector('.phone-list-property-change').click();if(get('toggleInspector').getAttribute('aria-expanded')!=='true')get('toggleInspector').click()},text:'円範囲をタップして選び、画面下の「プロパティ」でサイズのスライダーを右へ動かし、150px以上にします。「リスト」が表示中なら切り替えボタン、「＋」ならそれを押して欄を開いてください。',target:()=>get('widthInput')?.getClientRects().length?get('widthInput'):document.querySelector('#objectLayerPanel .phone-object-tabs .phone-list-property-change')},
  {...steps[2],enter:()=>{steps[2].enter();const item=circle();if(item){selected=item.id;selectedIds=[item.id];renderSelectionOnly()}},title:'指で移動する',text:'選択した円範囲の十字矢印をつかみ、別の場所へ動かしてください。',target:()=>document.querySelector('.move-handle')||document.querySelector('#objects .obj')},
  {...steps[3],text:'キャンバス左側の矢印からコンテンツを開き、フェーズリスト見出しの複製から「このコンテンツに複製」をタップしてください。',target:()=>document.querySelector('.layout').classList.contains('phone-content-open')?get('copyPage'):document.querySelector('.phone-content-icon')},
  {...steps[4],text:'コンテンツを開き、フェーズリスト見出しの切り替えボタンで「プロパティ」を表示し、下の「フェーズノート」に「ここで集合」など短いメモを入力してください。',target:phaseNoteTarget},
  {...steps[5],text:'キーボードを閉じ、コンテンツを開いたまま画面上部の「元に戻す」、続けて「やり直す」をタップしてください。ノートが元どおりになれば完了です。',target:()=>get(session.sawUndo?'redo':'undo')}
 ];
 const lessonState=()=>window.Bolxiv.motion?.tutorialState(session?.actor);
 const actorNode=()=>document.querySelector('.motion-preview [data-motion-object-id="'+session?.actor+'"]');
 const actorRow=()=>document.querySelector('.motion-track-row[data-id="'+session?.actor+'"] .motion-track-label');
 const moveClip=()=>lessonState()?.clips.find(clip=>clip.time===0);
 const insideMoveClip=()=>{const state=lessonState(),clip=moveClip();return !!clip&&state.clips.length===1&&state.time>clip.time&&state.time<clip.end};
 const moveTimeHint=()=>{const state=lessonState(),clip=moveClip();if(!state||!clip)return '最初のクリップがありません。「やり直す」で最初から始められます。';if(state.clips.length>1)return '別のクリップが作られています。「元に戻す」で追加した動きを取り消してから、最初のクリップ内の時刻を選んでください。';return insideMoveClip()?'':'プレイヘッドが対象のクリップ範囲外です。0秒より後、'+(clip.end/1000).toFixed(1)+'秒より前へ戻してください。'};
 const moveTimeTarget=()=>{const clip=moveClip(),scale=document.querySelector('.motion-time-scale'),node=clip&&document.querySelector('.motion-row-clip[data-start-id="'+clip.id+'"]');if(!node||!scale)return scale;return {getBoundingClientRect(){const r=node.getBoundingClientRect(),s=scale.getBoundingClientRect();return {left:Math.max(r.left,s.left),top:s.top,width:Math.max(0,Math.min(r.right,s.right)-Math.max(r.left,s.left)),height:s.height}}}};
 const displayKey=type=>{const state=lessonState(),clip=moveClip();return state?.clips.length===1&&clip?state.keys.find(key=>key.time>0&&key.time<clip.end&&key.time+(key.appearance?.duration||0)<=clip.end&&key.appearance?.type===type):null};
 const displayTimeValid=type=>{if(!insideMoveClip())return false;const state=lessonState(),clip=moveClip(),show=displayKey('fade-in');return state.time+300<=clip.end&&(type!=='fade-out'||!!show&&state.time>=show.time+show.appearance.duration)};
 const displayTimeHint=type=>{const hint=moveTimeHint();if(hint)return hint;if(lessonState().time+300>moveClip().end)return 'フェードの時間がクリップ内に収まるよう、もう少し前の時刻を選んでください。';if(type==='fade-out'&&!displayTimeValid(type))return 'フェードインが終わった後の時刻を選んでください。';return ''};
 const played=()=>{const state=lessonState();if(state?.playing)session.sawPlayback=true;return !!state&&session.sawPlayback&&!state.playing&&state.time>=state.end-1&&state.end>0};
 const rewindStep={title:'先頭へ戻る',text:'プレイコントロールの「先頭へ戻る」を押してください。プレイヘッドを0秒へ戻し、最初から動きを確認する準備をします。',requireRewind:true,target:()=>document.querySelector('[data-motion-rewind]'),enter:()=>{session.sawRewind=false},done:()=>session.sawRewind&&lessonState()?.time===0&&!lessonState()?.playing};
 const playbackStep={title:'再生して確認する',text:'プレイコントロールの「再生」を押してください。最後まで再生すると次へ進めます。',target:()=>document.querySelector('[data-motion-play]'),enter:()=>{session.sawPlayback=false},done:played};
 document.addEventListener('click',event=>{if(session?.kind==='sequence'&&activeSteps[session.step]?.requireRewind&&event.target.closest?.('[data-motion-rewind]'))session.sawRewind=true},true);
 const sequenceSteps={move:[
  {title:'シーケンスへ切り替える',text:'フェーズ見出しの「レイアウト」ボタンを押し、シーケンスへ切り替えてください。レイアウトの配置を残したまま、時間に沿った動きを編集できます。',target:()=>get('motionToggle'),done:()=>!!lessonState()},
  {title:'クリップを追加する',text:'タイムラインの「Paladin（ナイト）」を選び、プレイヘッド右側の＋を押してください。動きを記録する1秒の区間が作られます。',target:()=>document.querySelector('.motion-row-add')||actorRow(),done:()=>!!lessonState()?.clips.length},
  {title:'クリップを伸ばす',text:'クリップ右端をつかみ、3秒あたりまで伸ばしてください。右のクリッププロパティで終了時刻を変えても構いません。',target:()=>document.querySelector('.motion-row-clip'),done:()=>lessonState()?.clips.some(clip=>clip.time===0&&clip.end>=2000)},
  {title:'0秒の開始位置を決める',text:'プレイヘッドを0秒に合わせ、キャンバスのナイトを少し動かしてください。開始位置を記録したキーフレーム（◆）が付きます。',target:actorNode,done:()=>lessonState()?.keys.some(key=>key.time===0&&Number.isFinite(key.x)&&Number.isFinite(key.y))},
  {title:'クリップ内の時刻を選ぶ',text:'強調された秒数の範囲で、クリップの後半の時刻を選んでください。まだナイトは動かしません。0秒とクリップの終了時刻の間にプレイヘッドを置きます。',target:moveTimeTarget,hint:moveTimeHint,done:insideMoveClip},
  {title:'到着位置を決める',text:'選んだ時刻のまま、キャンバスのナイトを別の場所へ動かしてください。同じクリップ内に到着位置の◆を作ると、開始位置から移動するようになります。',target:()=>insideMoveClip()?actorNode():moveTimeTarget(),hint:moveTimeHint,done:()=>{if(!insideMoveClip())return false;const state=lessonState(),clip=moveClip(),first=state.keys.find(key=>key.time===0);return first&&state.keys.some(key=>key.time>0&&key.time<clip.end&&Number.isFinite(key.x)&&(Math.abs(key.x-first.x)>.1||Math.abs(key.y-first.y)>.1))}},
  rewindStep,playbackStep,
  {title:'到着時刻を調整する',text:'到着位置の◆を左右へ少し動かしてください。クリップ内で動かすと、同じ距離を移動する速さが変わります。',target:()=>document.querySelector('.motion-keyframe[data-object-id="'+session.actor+'"][data-time="'+session.arrivalTime+'"]')||actorRow(),enter:()=>{session.arrivalTime=lessonState()?.keys.filter(key=>Number.isFinite(key.x)).at(-1)?.time},done:()=>{const last=lessonState()?.keys.filter(key=>Number.isFinite(key.x)).at(-1);return last&&last.time>0&&last.time!==session.arrivalTime}},
  rewindStep,playbackStep
 ],display:[
  {title:'最初は非表示にする',text:'6秒のクリップを用意しました。0秒で「表示」を「非表示」にしてください。ここでは位置は動かしません。',target:()=>lessonState()?.time===0?document.querySelector('[data-motion-visible]'):document.querySelector('[data-motion-rewind]'),hint:()=>lessonState()?.clips.length>1?moveTimeHint():lessonState()?.time!==0?'「先頭へ戻る」で0秒に戻してから、非表示を設定してください。':'',done:()=>lessonState()?.clips.length===1&&lessonState().time===0&&lessonState().keys.some(key=>key.time===0&&key.visible===false)},
  {title:'表示する時刻を選ぶ',text:'強調されたクリップ内の範囲で、2秒あたりへプレイヘッドを動かしてください。ここではまだ表示設定は変えません。',target:moveTimeTarget,hint:()=>displayTimeHint('fade-in'),done:()=>displayTimeValid('fade-in')},
  {title:'フェードインで表示する',text:'選んだ時刻のまま、「表示」から「フェードイン」を選んでください。同じクリップ内で、非表示の状態から徐々に現れる設定を作ります。',target:()=>displayTimeValid('fade-in')?document.querySelector('[data-motion-visible]'):moveTimeTarget(),hint:()=>displayTimeHint('fade-in'),done:()=>displayTimeValid('fade-in')&&!!displayKey('fade-in')},
  {title:'消す時刻を選ぶ',text:'同じクリップ内で、フェードインが終わった後の4秒あたりへプレイヘッドを動かしてください。ここではまだ表示設定は変えません。',target:moveTimeTarget,hint:()=>displayTimeHint('fade-out'),done:()=>displayTimeValid('fade-out')},
  {title:'フェードアウトで消す',text:'選んだ時刻のまま、「表示」から「フェードアウト」を選んでください。徐々に消え、その後も非表示になります。',target:()=>displayTimeValid('fade-out')?document.querySelector('[data-motion-visible]'):moveTimeTarget(),hint:()=>displayTimeHint('fade-out'),done:()=>{const show=displayKey('fade-in'),hide=displayKey('fade-out');return displayTimeValid('fade-out')&&show&&hide&&hide.time>=show.time+show.appearance.duration}},
  rewindStep,playbackStep
 ]};
 function resetSequenceLesson(){
  const motion=window.Bolxiv.motion;motion.discardTutorial(data);session.step=0;session.sawPlayback=false;
  const boss=createPlacementObject({type:'icon',name:'大ボス',src:''},50,35);boss.label='ボス';boss.locked=true;
  const actor=createPlacementObject({type:'icon',name:'Paladin',src:iconPath('Paladin','01_TANK/Job')},32,65);actor.label='ナイト';session.actor=actor.id;
  data.pages[0]=[boss,actor];data.page=0;selected=null;selectedIds=[];renderAndSave();motion.prepareTutorial(actor.id,session.lesson==='display');activeSteps=sequenceSteps[session.lesson];
 }
 let activeSteps=steps;
 function animateHighlight(){
  if(!session)return;
  tick();timer=requestAnimationFrame(animateHighlight);
 }
 function focusStep(){get('tutorialTitle').focus({preventScroll:true})}
 function showStep(){
  if(!session)return;const step=activeSteps[session.step];highlight.hidden=true;
  restart.hidden=session.kind!=='sequence'||!step;other.hidden=session.kind!=='sequence'||!!step;if(!other.hidden)other.textContent=session.lesson==='move'?'表示切替へ進む':'移動へ進む';
  document.body.classList.toggle('tutorial-content-step',!desktop.matches&&(session.step===3||session.step===4||session.step===5));
  get('tutorialTitle').tabIndex=-1;
  get('tutorialProgress').textContent=step?'ステップ '+(session.step+1)+' / '+activeSteps.length:'チュートリアル完了';
  get('tutorialTitle').textContent=step?step.title:'ひと通り操作できました';
  get('tutorialInstruction').textContent=step?step.text:session.kind==='sequence'?'操作をひと通り体験できました。もう一方のチュートリアルへ進むか、終了して元の画面へ戻れます。サンプルデータは保存されません。':'編集データはブラウザー内に自動保存されます。大切な作戦はメニューの「エクスポート」からJSONでも保存してください。終了するとサンプルデータを削除し、元の作戦へ戻ります。';
  get('tutorialNext').textContent=step?'次へ':'終了して元の作戦へ';get('tutorialNext').disabled=!!step;get('tutorialExit').hidden=!step;get('tutorialStatus').textContent='';
  if(step?.enter)step.enter();focusStep();tick();
 }
 function tick(){
  if(!session)return;const step=activeSteps[session.step];
  if(!practice()){get('tutorialStatus').textContent='チュートリアル専用のコンテンツ以外を表示中です。終了すると元の作戦へ戻ります。';get('tutorialNext').disabled=true;highlight.hidden=true;return}
  if(!step){get('tutorialStatus').textContent='ヘルプから何度でもチュートリアルを開始できます。';return}
  const done=!!step.done();get('tutorialNext').disabled=!done;
  const status=done?'できました。「次へ」で進めます。':step.hint?.()||'オレンジの枠が操作する場所の目印です。';if(get('tutorialStatus').textContent!==status)get('tutorialStatus').textContent=status;
  const target=step.target(),rect=target?.getBoundingClientRect();highlight.hidden=!rect||!rect.width||!rect.height;
  if(!highlight.hidden)Object.assign(highlight.style,{left:(rect.left-3)+'px',top:(rect.top-3)+'px',width:(rect.width+6)+'px',height:(rect.height+6)+'px'});
 }
 async function start(){
  if(session||starting||kindChoice.value==='sequence'&&!desktop.matches)return;
  starting=true;
  try{flushScheduledBoardSave();await window.boardStorage.flush()}finally{starting=false}
  const pm=window.Bolxiv.phaseMasters,fieldState=pm?.active?{id:pm.selectedId,groupId:pm.selectedGroupId}:null;
  if(fieldState)pm.leave();
  const sequenceState=window.Bolxiv.motion?.suspendForField();
  activeSteps=desktop.matches?steps:mobileSteps;panel.setAttribute('aria-label',desktop.matches?'PCチュートリアル':'スマホチュートリアル');intro.close();document.querySelector('.top').classList.remove('phone-menu-open');storeContentHistory();boardSaveSuspended=true;
  const id='tutorial-'+Date.now()+'-'+Math.random().toString(36).slice(2);
  session={id,kind:kindChoice.value,lesson:lessonChoice.value,fieldState,sequenceState,home:data,homeIndex:activeContent,selected,selectedIds:selectedIds.slice(),phases:selectedPhaseIndexes.slice(),wasReadOnly:boardReadOnly,pinned:document.querySelector('.left').classList.contains('pinned'),collapsed:document.querySelector('.layout').classList.contains('content-collapsed'),step:0};
  if(boardReadOnly)window.Bolxiv.setMode('edit');
  if(desktop.matches&&!session.pinned)get('leftRailToggle').click();
  if(desktop.matches&&session.collapsed)get('contentObjectPin').click();
  session.sections=['toggleBattlePages','toggleInspector'].map(id=>({id,open:get(id).getAttribute('aria-expanded')==='true'}));for(const section of session.sections)if(!section.open)get(section.id).click();
  const board=parseImportedBoards(JSON.stringify({title:'チュートリアル：はじめの攻略図',pages:[[]],pageNames:['フェーズ1'],pageNotes:['']}))[0];board.tutorialPracticeId=id;
  contentBoards[activeContent]=data;contentBoards.push(board);activeContent=contentBoards.length-1;data=board;restoreContentHistory();selected=null;selectedIds=[];selectedPhaseIndexes=[];phaseSelectionOwner=data;drag=null;selectPlacementTool('select');
  renderAndSave();if(session.kind==='sequence')resetSequenceLesson();const aoeToggle=document.querySelector('.accordion-toggle[aria-controls="aoePanel"]');if(aoeToggle.getAttribute('aria-expanded')!=='true')aoeToggle.click();document.body.classList.add('tutorial-active');fitBoardDisplayZoom();panel.hidden=false;showStep();timer=requestAnimationFrame(animateHighlight);
 }
 function finish(){
  if(!session)return;const previous=session;if(previous.kind==='sequence')window.Bolxiv.motion?.discardTutorial(data);cancelAnimationFrame(timer);timer=null;session=null;panel.hidden=true;highlight.hidden=true;document.body.classList.remove('tutorial-active','tutorial-content-step');if(!desktop.matches){if(document.querySelector('.layout').classList.contains('phone-materials-open'))document.querySelector('.phone-content-icon').click();if(document.querySelector('.layout').classList.contains('phone-content-open'))document.querySelector('.phone-content-close').click()}
  cancelScheduledBoardSave();contentBoards[activeContent]=data;storeContentHistory();contentBoards=contentBoards.filter(board=>board.tutorialPracticeId!==previous.id);
  const at=contentBoards.indexOf(previous.home);activeContent=at>=0?at:Math.max(0,Math.min(previous.homeIndex,contentBoards.length-1));data=contentBoards[activeContent];restoreContentHistory();
  selected=previous.selected;selectedIds=previous.selectedIds.filter(id=>current().some(item=>item.id===id));selectedPhaseIndexes=previous.phases.filter(i=>i<data.pages.length);phaseSelectionOwner=data;drag=null;selectPlacementTool('select');
  const layout=document.querySelector('.layout');if(document.querySelector('.left').classList.contains('pinned')!==previous.pinned)get('leftRailToggle').click();if(layout.classList.contains('content-collapsed')!==previous.collapsed)get('contentObjectPin').click();if(boardReadOnly!==previous.wasReadOnly)window.Bolxiv.setMode(previous.wasReadOnly?'view':'edit');
  boardSaveSuspended=false;renderAndSave();flushScheduledBoardSave();get('operationGuideBtn').focus({preventScroll:true});
  for(const section of previous.sections)if((get(section.id).getAttribute('aria-expanded')==='true')!==section.open)get(section.id).click();
  window.Bolxiv.motion?.resumeFromField(previous.sequenceState);
  if(previous.fieldState){const pm=window.Bolxiv.phaseMasters;pm.enter();pm.select(previous.fieldState.id);if(previous.fieldState.groupId)pm.selectGroup(previous.fieldState.groupId)}
 }
 window.Bolxiv.tutorial={async launch({kind='basic',lesson='move'}={}){if(session||starting)return;kindChoice.value=kind==='sequence'?'sequence':'basic';lessonChoice.value=lesson==='display'?'display':'move';updateIntro();if(kindChoice.value==='sequence'&&!desktop.matches){intro.showModal();return}await start()}};
 helpMenu.addEventListener('click',event=>{if(!event.target.closest('[data-help-action="tutorial"]'))return;event.preventDefault();event.stopImmediatePropagation();closeHelpMenu();if(!session){updateIntro();intro.showModal()}},true);
 restart.onclick=()=>{if(session?.kind==='sequence'){resetSequenceLesson();showStep()}};other.onclick=()=>{if(session?.kind==='sequence'){session.lesson=session.lesson==='move'?'display':'move';resetSequenceLesson();showStep()}};
 get('tutorialStart').onclick=start;get('tutorialCancel').onclick=()=>intro.close();get('tutorialExit').onclick=finish;
 get('tutorialNext').onclick=()=>{if(!session||get('tutorialNext').disabled)return;if(session.step>=activeSteps.length){finish();return}session.step++;showStep()};
 const overview=document.getElementById('screenOverviewDialog');if(overview){const entry=document.createElement('button');entry.type='button';entry.className='btn';entry.textContent='シーケンスのチュートリアルを始める';entry.dataset.sequenceTutorial='';overview.querySelector('.operation-guide-body').append(entry);entry.onclick=()=>{overview.close();kindChoice.value='sequence';updateIntro();intro.showModal()}}
 desktop.addEventListener('change',()=>{if(intro.open)intro.close();finish()});
})();

;
// ===== js/mobile/phone-pressed-controls.js =====
(()=>{
 const mobile=matchMedia('(max-width:850px)');let pressed=null;
 const selector='.phone-object-tabs,.phone-phase-tabs,.phone-reader-tabs,.phone-object-tabs-title,.accordion-toggle:not(#toggleObjectList):not(#toggleContent),.phase-memo>summary,#contentSelect,.content-object-pin,.content-history-button,.board-grid-toggle,.phone-content-close,.phone-material-toggle,#phonePhaseSectionToggle,.phone-phase-switch-title,button:not(.color-swatch):not([data-color-value]):not(#toggleObjectList):not(#toggleContent):not(.phone-content-backdrop):not(:where(.page-tab,.page-tab *,.object-row,.object-row *,.content-option-row:not(.content-option-add-row),.content-option-row:not(.content-option-add-row) *,.phase-group-heading,.phase-group-heading *))';
 const deferredSelector='.color-trigger,.color-custom-trigger,.phone-number-step-buttons button';
 let flashed=null,flashTimer=null;
 function clearFlash(){clearTimeout(flashTimer);flashed?.classList.remove('phone-control-pressed');flashed=null}
 function clear(){pressed?.node.classList.remove('phone-control-pressed');pressed=null}
 document.addEventListener('pointerdown',event=>{
  if(!mobile.matches||event.pointerType!=='touch')return;
  clear();clearFlash();const node=event.target.closest(selector);if(!node||node.disabled||node.matches('.phone-object-tabs,.phone-object-tabs-title')&&node.closest('[data-collapsible="false"]'))return;
  pressed={node,id:event.pointerId,x:event.clientX,y:event.clientY,deferred:node.matches(deferredSelector)};if(!pressed.deferred)node.classList.add('phone-control-pressed');
 },true);
 document.addEventListener('pointermove',event=>{if(pressed&&event.pointerId===pressed.id&&!pressed.node.matches('#objectControls .handle')&&Math.hypot(event.clientX-pressed.x,event.clientY-pressed.y)>10)clear()},true);
 document.addEventListener('pointerup',event=>{
  const current=pressed;
  if(!current||event.pointerId!==current.id)return;
  clear();
  if(current.deferred&&current.node.isConnected&&!current.node.disabled&&current.node.contains(event.target)){
   flashed=current.node;flashed.classList.add('phone-control-pressed');flashTimer=setTimeout(clearFlash,160);
  }
 },true);
 document.addEventListener('pointercancel',clear,true);
 const reset=()=>{clear();clearFlash()};window.addEventListener('blur',reset);mobile.addEventListener('change',reset);
})();

;
// Defer phone range changes until a tap or horizontal gesture is established.
(()=>{
 const mobile=matchMedia('(max-width:850px)');let gesture=null;
 const eligible=node=>node instanceof HTMLInputElement&&node.matches('#inspector input[type="range"],#layoutPropertiesPanel input[type="range"],#fieldGuideSettings input[type="range"],#guideShapeFields input[type="range"],#printWidthRange,.print-margin-adjustment input[type="range"]')&&!node.disabled;
 function valid(g){return g.input.isConnected&&!g.input.disabled&&!boardReadOnly&&!phaseComparisonActive()}
 function apply(g,x){
  if(!valid(g))return;
  const input=g.input,rect=input.getBoundingClientRect(),min=Number(input.min||0),max=Number(input.max||100),step=input.step==='any'?0:Number(input.step||1),thumb=16;
  let fraction=Math.max(0,Math.min(1,(x-rect.left-thumb/2)/Math.max(1,rect.width-thumb)));
  if(getComputedStyle(input).direction==='rtl')fraction=1-fraction;
  let value=min+fraction*(max-min);if(step)value=min+Math.round((value-min)/step)*step;
  const previous=input.value;input.value=String(Math.max(min,Math.min(max,value)));const next=input.value;input.value=previous;
  if(next===previous)return;
  if(!g.started){g.started=true;input.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerType:'touch',pointerId:g.id,clientX:g.x,clientY:g.y}))}
  input.value=next;g.value=next;input.dispatchEvent(new Event('input',{bubbles:true}));
 }
 window.addEventListener('pointerdown',event=>{
  if(!mobile.matches||event.pointerType!=='touch'||!event.isTrusted)return;
  if(gesture){gesture=null;return}
  if(!eligible(event.target))return;
  const input=event.target;gesture={input,id:event.pointerId,x:event.clientX,y:event.clientY,mode:'pending',value:input.value,started:false};
  event.preventDefault();event.stopImmediatePropagation();
 },true);
 window.addEventListener('pointermove',event=>{
  const g=gesture;if(!g||event.pointerId!==g.id)return;
  if(!valid(g)){gesture=null;return}
  const dx=event.clientX-g.x,dy=event.clientY-g.y;
  if(g.mode==='pending'&&Math.max(Math.abs(dx),Math.abs(dy))>=8)g.mode=Math.abs(dx)>Math.abs(dy)?'horizontal':'vertical';
  if(g.mode==='horizontal'){event.preventDefault();event.stopImmediatePropagation();apply(g,event.clientX)}
 },{capture:true,passive:false});
 window.addEventListener('pointerup',event=>{
  const g=gesture;if(!g||event.pointerId!==g.id)return;
  if(g.mode!=='vertical'){event.preventDefault();event.stopImmediatePropagation();apply(g,event.clientX);if(g.started&&valid(g))g.input.dispatchEvent(new Event('change',{bubbles:true}))}
  gesture=null;
 },true);
 window.addEventListener('pointercancel',event=>{if(gesture?.id===event.pointerId)gesture=null},true);
 window.addEventListener('input',event=>{
  const g=gesture;if(event.isTrusted&&g&&event.target===g.input){g.input.value=g.value;event.stopImmediatePropagation()}
 },true);
 window.addEventListener('blur',()=>{gesture=null});mobile.addEventListener('change',()=>{gesture=null});
})();

// The content panel shares the object-panel switching header, with separate state.
window.Bolxiv.initializePhonePhaseListTabs=function(){
 const host=document.getElementById('contentPanel'),mobile=matchMedia('(max-width:850px)'),listHeading=document.getElementById('toggleBattlePages');let selected=viewSettings.phonePhaseListTab==='properties'?'properties':'list',previousExpansion=null;
 const entries=[['list',listHeading],['properties',document.querySelector('#phaseMasterAssignment>.accordion-toggle')],['properties',document.querySelector('#phaseMasterGroupProperties>.accordion-toggle')]].map(([key,heading])=>{const entry=createPhoneListPropertyBar({heading,scroll:key==='list'?document.getElementById('pages'):null,onSwitch(){selected=key==='list'?'properties':'list';rememberViewSetting('phonePhaseListTab',selected);const target=selected==='list'?listHeading:document.querySelector((data.activePhaseGroup?'#phaseMasterGroupProperties':'#phaseMasterAssignment')+'>.accordion-toggle');if(target.getAttribute('aria-expanded')!=='true')target.click();sync()}});entry.group.classList.add('phone-list-property-group');return {key,...entry}});
 function sync(){const output=!!window.Bolxiv.pngPreview?.active,enabled=mobile.matches&&!window.Bolxiv.phaseMasters.active&&!window.Bolxiv.motion?.active&&(output?document.querySelector('.layout').classList.contains('phone-content-open'):!boardReadOnly);host.classList.toggle('phone-phase-list-tabbed',enabled);host.dataset.phaseListTab=selected;const fixedOpen=enabled&&!output;if(fixedOpen&&!previousExpansion)previousExpansion=entries.map(entry=>entry.heading.getAttribute('aria-expanded')==='true');if(fixedOpen){for(const entry of entries)entry.setExpanded(true)}else if(previousExpansion){const previous=previousExpansion;previousExpansion=null;entries.forEach((entry,index)=>entry.setExpanded(previous[index]))}if(enabled)document.getElementById('phasePropertyResize').style.setProperty('display','none','important');
 for(const entry of entries){const group=entry.group;group.classList.toggle('phone-list-property-inactive',enabled&&entry.key!==selected);entry.update({markup:entry.key==='list'?'<strong>フェーズ リスト</strong> / プロパティ':'<strong>フェーズ</strong> リスト / <strong>プロパティ</strong>',label:entry.key==='list'?'フェーズリスト':data.activePhaseGroup?'グループプロパティ':'フェーズプロパティ',nextLabel:entry.key==='list'?'フェーズプロパティを表示':'フェーズリストに戻る',collapsible:!fixedOpen})} }
 const actions=listHeading.parentElement.querySelector('.phase-heading-actions'),actionsHome=actions.parentElement;
 const previousSync=sync;sync=function(){previousSync();const entry=entries[0];if(host.classList.contains('phone-phase-list-tabbed')){if(actions.parentElement!==entry.bar)entry.bar.insertBefore(actions,entry.collapse)}else if(actions.parentElement!==actionsHome)actionsHome.append(actions)};
 for(const entry of entries)new MutationObserver(sync).observe(entry.heading,{attributes:true,attributeFilter:['aria-expanded']});new MutationObserver(sync).observe(document.body,{attributes:true,attributeFilter:['class']});new MutationObserver(sync).observe(document.querySelector('.layout'),{attributes:true,attributeFilter:['class']});mobile.addEventListener('change',sync);const before=render;render=function(...args){const result=before(...args);sync();return result};host.addEventListener('reveal-phase-list',()=>{selected='list';rememberViewSetting('phonePhaseListTab',selected);if(listHeading.getAttribute('aria-expanded')!=='true')listHeading.click();sync()});sync();
};

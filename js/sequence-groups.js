// Layout groups remain editable parts. Sequence views receive a derived, non-persisted object.
let sequenceObjectViews=new WeakMap();
// Stable IDs survive layout Undo clones. Weak references permit retired groups
// to be collected without making live groups evict one another.
const sequenceGroupWeakRefs=typeof WeakRef==='function';
const sequenceGroupSvgCache=sequenceGroupWeakRefs?new Map():new WeakMap();
function resetSequenceObjectViews(){sequenceObjectViews=new WeakMap()}
function sequenceGroupConnectionError(members,items=current()){
 const ids=new Set(members.map(item=>item.id));
 return items.some(item=>{const targets=[item.followTargetId,...Object.values(item.lineConnections||{})].filter(Boolean);return ids.has(item.id)?targets.length:targets.some(id=>ids.has(id))})?'接続・追従のあるグループは一体扱いにできません。接続を解除してください。':'';
}
function validateSequenceGroups(items){
 const groups=new Map();for(const item of items)if(item.sequenceUnified!==undefined&&typeof item.sequenceUnified!=='boolean')throw Error('一体扱いの設定が不正です');
 for(const item of items)if(item.objectGroupId){if(!groups.has(item.objectGroupId))groups.set(item.objectGroupId,[]);groups.get(item.objectGroupId).push(item)}
 const ids=new Set(items.map(o=>o.id));for(const members of groups.values())if(members.some(o=>o.sequenceUnified)){const id=members[0].sequenceGroupId;if(typeof id!=='string'||!id.startsWith('unified-')||id.length>160||ids.has(id)||members.some(o=>!o.sequenceUnified||o.sequenceGroupId!==id))throw Error('一体扱いのグループ識別情報が不正です');if(sequenceGroupConnectionError(members,items))throw Error('一体扱いのグループには接続・追従を設定できません');ids.add(id)}
 if(items.some(o=>o.sequenceUnified&&!o.objectGroupId))throw Error('一体扱いにはオブジェクトグループが必要です');
}
function sequenceObjects(items){
 const cached=sequenceObjectViews.get(items);if(cached&&window.Bolxiv?.motion?.active)return cached;
 const groups=new Map();for(const item of items)if(item.objectGroupId&&item.sequenceUnified===true&&item.sequenceGroupId){if(!groups.has(item.objectGroupId))groups.set(item.objectGroupId,[]);groups.get(item.objectGroupId).push(item)}
 if(!groups.size){sequenceObjectViews.set(items,items);return items;}
 const result=[],seen=new Set();for(const item of items){const members=groups.get(item.objectGroupId);if(!members){result.push(item);continue}if(seen.has(item.objectGroupId))continue;seen.add(item.objectGroupId);
  const minX=Math.min(...members.map(o=>o.x-(o.width||32)/12.8)),maxX=Math.max(...members.map(o=>o.x+(o.width||32)/12.8)),minY=Math.min(...members.map(o=>o.y-(o.height||32)/12.8)),maxY=Math.max(...members.map(o=>o.y+(o.height||32)/12.8));
  result.push({id:item.sequenceGroupId,type:'icon',iconName:'SVGプリセット',svgPreset:true,svgPresetName:objectGroupName(members),x:(minX+maxX)/2,y:(minY+maxY)/2,width:(maxX-minX)*6.4,height:(maxY-minY)*6.4,rotation:0,opacity:100,visible:members.some(o=>o.visible!==false),locked:members.some(o=>o.locked),sequenceExcluded:members.every(o=>o.sequenceExcluded===true),sequenceUnifiedMembers:members,src:'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="none" stroke="#4769b3" d="M2 2h14v14H2zM8 8h14v14H8z"/></svg>')});
 }
 sequenceObjectViews.set(items,result);return result;
}
function prepareSequenceGroupVisuals(items){
 const pending=[],apply=(item,svg)=>{for(const key of ['src','width','height','x','y'])item[key]=svg[key]};
 for(const item of items){if(!item.sequenceUnifiedMembers)continue;const members=item.sequenceUnifiedMembers,anchor=members[0],key=JSON.stringify(members),saved=sequenceGroupSvgCache.get(sequenceGroupWeakRefs?item.id:anchor);if(saved?.id===item.id&&saved.key===key){if(sequenceGroupWeakRefs)saved.anchor=new WeakRef(anchor);apply(item,saved.svg);continue}const visible=members.some(o=>o.visible!==false);pending.push({item,anchor,key,members:visible?members:members.map(o=>({...o,visible:true}))})}
 if(sequenceGroupWeakRefs)for(const [id,saved]of sequenceGroupSvgCache){const anchor=saved.anchor.deref();if(!anchor||!anchor.sequenceUnified||anchor.sequenceGroupId!==id)sequenceGroupSvgCache.delete(id)}
 if(!pending.length)return;
 const generated=createSvgPresetItems(pending.map(entry=>entry.members),{positioned:true});
 for(const [i,entry]of pending.entries()){const svg=generated[i];sequenceGroupSvgCache.set(sequenceGroupWeakRefs?entry.item.id:entry.anchor,{id:entry.item.id,key:entry.key,svg,...(sequenceGroupWeakRefs?{anchor:new WeakRef(entry.anchor)}:{})});apply(entry.item,svg)}
}
function sequenceGroupMutationGuard(items){if(items.some(item=>item.sequenceUnified)){notify('先にグループのシーケンス設定を「個別に扱う」へ変更してください。');return true}return false}
let sequenceGroupModeMenu=null,sequenceGroupModeTrigger=null,sequenceGroupModeConfirmation=null;
function closeSequenceGroupModeMenu(){if(sequenceGroupModeMenu)setMenuOpen(sequenceGroupModeMenu,false,{trigger:sequenceGroupModeTrigger})}
function bindSequenceGroupMode(input,members){
 const label=input.closest('.property-icon-toggle');input.checked=!members.every(o=>o.sequenceExcluded);input.indeterminate=false;input.title=label.title='シーケンス：'+(members.every(o=>o.sequenceExcluded)?'対象外':members.some(o=>o.sequenceUnified)?'一体として扱う':'個別に扱う')+'（クリックで変更）';input.setAttribute('aria-label',input.title);label.classList.add('sequence-group-mode-toggle');label.setAttribute('aria-haspopup','menu');input.setAttribute('aria-haspopup','menu');
 const mark=document.createElement('span');mark.className='sequence-group-mode-arrow';mark.textContent='▾';mark.setAttribute('aria-hidden','true');label.append(mark);
 label.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();if(input.disabled||boardReadOnly||phaseComparisonActive())return;openSequenceGroupModeMenu(input,members)});
 input.addEventListener('keydown',event=>{if(event.key!=='ArrowDown'&&event.key!=='Enter')return;event.preventDefault();event.stopPropagation();if(sequenceGroupModeMenu?.hidden!==false)openSequenceGroupModeMenu(input,members);sequenceGroupModeMenu?.querySelector('button:not(:disabled)')?.focus({preventScroll:true})});
}
function openSequenceGroupModeMenu(input,members){
 if(!sequenceGroupModeMenu){const menu=sequenceGroupModeMenu=document.createElement('div');menu.id='sequenceGroupModeMenu';menu.className='object-context-menu';menu.setAttribute('role','menu');menu.hidden=true;document.body.append(menu);bindMenuOutsideDismiss({menu,inside:[()=>sequenceGroupModeTrigger?.closest('label')],onDismiss:closeSequenceGroupModeMenu});bindMenuNavigation(menu,{onClose:closeSequenceGroupModeMenu});}
 const menu=sequenceGroupModeMenu;if(!menu.hidden&&sequenceGroupModeTrigger===input){closeSequenceGroupModeMenu();return}closeSequenceGroupModeMenu();document.dispatchEvent(new CustomEvent('menu-context-changing',{detail:{source:'sequence-group'}}));sequenceGroupModeTrigger=input;menu.replaceChildren();
 const unified=members.some(o=>o.sequenceUnified),excluded=members.every(o=>o.sequenceExcluded),mode=excluded?'excluded':unified?'unified':'individual',error=sequenceGroupConnectionError(members),context={board:data,page:current(),groupId:members[0].objectGroupId};
 for(const [value,text]of [['excluded','シーケンス対象外'],['individual','個別に扱う'],['unified','一体として扱う']]){const button=createMenuAction({label:text,disabled:value==='unified'&&!!error,onInvoke:()=>{closeSequenceGroupModeMenu();requestSequenceGroupMode(context,value)}});button.dataset.sequenceGroupMode=value;button.setAttribute('role','menuitemradio');setMenuChecked(button,value===mode);if(value==='unified'&&error)button.title=error;menu.append(button)}
 addPhoneMenuClose(menu,closeSequenceGroupModeMenu);setMenuOpen(menu,true,{trigger:input});const r=input.closest('label').getBoundingClientRect();menu.style.left=Math.max(8,Math.min(r.left,innerWidth-menu.offsetWidth-8))+'px';menu.style.top=Math.max(8,Math.min(r.bottom+4,innerHeight-menu.offsetHeight-8))+'px';
}
function requestSequenceGroupMode(context,mode){
 if(context.board!==data||context.page!==current()||boardReadOnly||phaseComparisonActive())return;const members=current().filter(o=>o.objectGroupId===context.groupId);if(!members.length)return;
 const unified=members.some(o=>o.sequenceUnified),next=mode==='unified'||mode==='excluded'&&unified;if(next&&sequenceGroupConnectionError(members)){notify(sequenceGroupConnectionError(members));return}
 let plan;try{plan=Bolxiv.motion.prepareGroupMode(members,next)}catch(error){notify(error.message);return}
 const apply=()=>{if(context.board!==data||context.page!==current()||boardReadOnly||phaseComparisonActive())return;recordHistory();const id=members.find(o=>o.sequenceGroupId)?.sequenceGroupId||'unified-'+createObjectId();for(const item of members){item.sequenceExcluded=mode==='excluded';if(next){item.sequenceUnified=true;item.sequenceGroupId=id}else{delete item.sequenceUnified;delete item.sequenceGroupId}}plan.apply();resetSequenceObjectViews();renderAndSave()};
 if(!plan.hasData){apply();return}
 if(!sequenceGroupModeConfirmation)sequenceGroupModeConfirmation=createConfirmationView({id:'sequenceGroupModeDialog',messageId:'sequenceGroupModeMessage',cancelId:'sequenceGroupModeCancel',confirmId:'sequenceGroupModeConfirm',autofocus:true,captureEscape:true,onConfirm:fn=>fn()});
 const dialog=sequenceGroupModeConfirmation;dialog.dialog.querySelector('#sequenceGroupModeConfirm').textContent=next?'削除して一体化':'削除して解除';dialog.show('このグループに設定されたシーケンスを削除して、'+(next?'一体扱いに変更':'一体扱いを解除')+'しますか？ レイアウトの配置は維持されます。',apply);
}

window.addEventListener('keydown',event=>{if(sequenceGroupModeMenu&&!sequenceGroupModeMenu.hidden&&event.key==='Escape'){event.preventDefault();event.stopImmediatePropagation();closeSequenceGroupModeMenu();sequenceGroupModeTrigger?.focus({preventScroll:true})}},true);

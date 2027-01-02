// Explicit target reads, change rules and shared model calculations.

// Model preparation and application for the migrated edit operations.
// These functions operate on explicit owners/targets and can run without the UI, history or storage.

// Distinguish the saved content from the current editing/viewing target. Legacy
// rendering can temporarily replace the latter without replacing the content.
function resolveBoardContext({contents,contentIndex,board,readOnly=false,comparisonRendering=false,fieldEditing=false,outputEditing=false,motionEditing=false,selectionOwner=null,phaseIndexes=[],objectIds=[],anchor=null}){
 const contentBoard=contents[contentIndex];
 const kind=comparisonRendering?'comparison':fieldEditing?'field':board===contentBoard?'content':'temporary';
 const comparing=!comparisonRendering&&phaseIndexes.length>1;
 const editable=kind==='content'&&!readOnly&&!comparing&&!outputEditing&&!motionEditing;
 const saveBoard=comparisonRendering||fieldEditing?contentBoard:board;
 return {contents,contentIndex,contentBoard,board,kind,saveBoard,editable,readOnly,comparisonRendering,fieldEditing,outputEditing,motionEditing,comparing,selectionOwner,phaseIndexes,objectIds,anchor};
}

function resolveEditablePhaseNameBoard(context){return context.editable?context.board:null}
function resolveEditableStatusContentModeBoard(target,context){
 if(!context.editable||context.objectIds.length!==1||context.objectIds[0]!==target?.object?.id)return null;
 return context.board;
}

// Selection model: the saved page/group belongs to the board. The comparison
// indexes and the list anchor belong to the current selection, never to storage.
function preparePhaseSelection(board,state,{index,kind,rangeSelection=null}){
 if(!Number.isInteger(index)||index<0||index>=board.pages.length)return {status:'invalid'};
 const previousPage=board.page;
 const currentIndexes=state.owner===board?state.indexes:[];
 let indexes=currentIndexes.slice(),anchor=state.anchor,page=previousPage;
 if(kind==='range'||kind==='add-range'){
  const owner=anchor?.board===board?anchor:null;
  const at=owner?board.pages.indexOf(owner.page):previousPage,start=at>=0?at:index;
  const range=Array.from({length:Math.abs(index-start)+1},(_,i)=>Math.min(start,index)+i);
  indexes=kind==='add-range'?[...new Set([...indexes,...range])]:range;
  if(indexes.length>12)return {status:'limit',indexes:currentIndexes,anchor};
  if(!owner)anchor={board,page:board.pages[start]};
  page=index;
 }else if(kind==='specified-range'){
  indexes=rangeSelection.slice();page=index;
 }else if(kind==='single'){
  indexes=[];anchor={board,page:board.pages[index]};page=index;
 }else{
  if(kind==='list-toggle'){
   if(state.owner===board&&!indexes.length)indexes.push(previousPage);
   anchor={board,page:board.pages[index]};
  }
  if(indexes.includes(index))indexes=indexes.filter(i=>i!==index);
  else{
   if(indexes.length>=12)return {status:'limit',indexes:currentIndexes,anchor};
   indexes.push(index);
  }
 }
 if(indexes.length===1)page=indexes[0];
 return {status:'selected',board,previousPage,page,phase:board.pages[page],indexes,anchor};
}

function applyPhaseSelection(board,change){
 if(change.status!=='selected'||change.board!==board||board.pages[change.page]!==change.phase)return false;
 board.page=change.page;board.activePhaseGroup=null;return true;
}

// Phase-name model: retain the owning content and phase, resolving the current
// index at preparation/application. These functions require no UI or persistence.
function phaseNameTarget(board,index){
 return board?.pages[index]?{board,phase:board.pages[index]}:null;
}
function resolvePhaseNameTarget(board,target){
 return board&&target?.board===board?board.pages.indexOf(target.phase):-1;
}
function preparePhaseNameChange(board,target,raw){
 const index=resolvePhaseNameTarget(board,target);
 if(index<0)return {status:'stale'};
 const before=board.pageNames[index],name=raw.replace(/[\r\n]+/g,' ').trim();
 return {status:!name?'empty':name===before?'same':'changed',target,before,name};
}
function applyPhaseNameChange(board,change){
 if(change.status!=='changed')return false;
 const index=resolvePhaseNameTarget(board,change.target);
 if(index<0||board.pageNames[index]!==change.before)return false;
 board.pageNames[index]=change.name;return true;
}

function isStatusEffect(value){return ['buff','debuff'].includes(typeof value==='string'?value:value?.type)}
// Separate catalogs allow buff/debuff state choices to evolve independently.
const statusContentOptions={buff:[{value:'none',label:'なし'},{value:'text',label:'文字表示'}],debuff:[{value:'none',label:'なし'},{value:'text',label:'文字表示'}]};
function statusContentValue(o){const value=o.statusContent||{};return {mode:statusContentOptions[o.type]?.some(option=>option.value===value.mode)?value.mode:'none',text:typeof value.text==='string'?value.text:'',color:/^#[0-9a-f]{6}$/i.test(value.color)?value.color:'#ffffff'}}

// The mode is a single property of a status object. Resolve the original owner,
// phase and object again at confirmation rather than using a stale inspector.
function statusContentModeTarget(board,object){
 const page=board.pages[board.page];
 return page.includes(object)&&isStatusEffect(object)?{board,page,object}:null;
}
function resolveStatusContentModeTarget(board,target){
 if(!board||target?.board!==board||board.pages[board.page]!==target.page||!target.page.includes(target.object)||!isStatusEffect(target.object))return null;
 return target.object;
}
function prepareStatusContentModeChange(board,target,mode){
 const object=resolveStatusContentModeTarget(board,target);
 if(!object||object.locked)return {status:'stale'};
 if(!statusContentOptions[object.type].some(option=>option.value===mode))return {status:'invalid'};
 const content=statusContentValue(object);
 return {status:content.mode===mode?'same':'changed',target,before:object.statusContent,value:{...content,mode}};
}
function applyStatusContentModeChange(board,change){
 if(change.status!=='changed')return false;
 const object=resolveStatusContentModeTarget(board,change.target);
 if(!object||object.locked||object.statusContent!==change.before)return false;
 object.statusContent=change.value;return true;
}

// Shared pure dimensions and geometry.

const donutMinRingWidth=4;

function minimumShapeDimension(o,key){return key==='fontSize'?4:o.type==='icon'?12:o.type==='line'&&key==='width'?5:10}

function proportionalSizeType(type){return ['image','circle','donut','knockback','lineknockback','targetcircle','stack','linestack','gaze','icon','buff','debuff'].includes(type)}

function proportionalDimensions(o,value){
 const min=o.type==='image'?Math.min(1,o.width,o.height):minimumShapeDimension(o,'width'),max=o.type==='icon'?640:960,width=Number(o.width)||110,height=Number(o.height)||width;
 const factor=Math.max(Math.max(min/width,min/height),Math.min(Math.min(max/width,max/height),(Number(value)||min)/width));return o.type==='image'||o.svgPreset?{width:width*factor,height:height*factor}:{width:Math.round(width*factor),height:Math.round(height*factor)}
}

function donutMaxInnerDiameter(o){return Math.max(0,Math.min(o.width,o.height)-donutMinRingWidth*2)}

function donutInnerDiameter(o){return Math.max(0,Math.min(donutMaxInnerDiameter(o),Math.hypot(o.width,o.height)/Math.sqrt(8)*(Number.isFinite(o.innerSize)?o.innerSize:79)/100))}

function setDonutInnerDiameter(o,value){const diameter=Math.max(0,Math.min(donutMaxInnerDiameter(o),Math.round(Number(value)||0)));o.innerSize=diameter/Math.hypot(o.width,o.height)*Math.sqrt(8)*100;return diameter}

function donutInnerRadius(o){return donutInnerDiameter(o)/2}

// Material capabilities and display values shared with layout, sequence and output.

const tetherNames={'tether-near':'距離減衰線（距離不足）','tether-far':'距離減衰線（距離確保）'};

function iconObjectTitle(o){
 if(o.svgPreset)return o.svgPresetName||'SVGプリセット';
 if(Object.hasOwn(tetherNames,o.lineStyle))return tetherNames[o.lineStyle];
 return ({'ターゲット赤':'ロックオン赤','ターゲット紫':'ロックオン紫','ダイブボム':'ロックオン青','ターゲット青':'ロックオン青'})[o.iconName]||o.iconName||'アイコン';
}

function isTargetMarkerObject(o){return o?.type==='icon'&&(String(o.src||'').includes('/target-marker/')||/^(攻撃[1-8]|バインド[1-3]|無視[12]|円|×|四角|三角)$/.test(o.iconName||''))}

function isBossObject(o){return o.type==='icon'&&['大ボス','中ボス','小ボス'].includes(o.iconName)}

function isTowerObject(o){return o.type==='icon'&&/^(塔踏み[1-4]|塔ふみ1)$/.test(o.iconName||'')}

function isLockOnIcon(object){
 return object.type==='icon'&&['ロックオン赤','ロックオン青','ロックオン緑','ロックオン紫'].includes(iconObjectTitle(object));
}

function lockOnBrightness(object){
 return Number.isFinite(object.brightness)?Math.max(50,Math.min(250,Math.round(object.brightness))):100;
}

function materialAppearanceSpec(o){
 if(!o||o.svgPreset)return null;
 if(o.type==='icon'){
  if(isTargetMarkerObject(o))return {mode:'tint'};
  if(o.iconName==='フレア'||isLockOnIcon(o))return {mode:'tint'};
  if(o.iconName==='強攻撃')return {mode:'color',base:'#ee2028'};
  if(o.iconName==='距離減衰')return {mode:'color',base:'#ffad32'};
 }
 if(['stack','linestack','knockback','lineknockback'].includes(o.type))return {mode:'color',base:'#ff6a00',existing:true};
 if(o.type==='gaze')return {mode:'color',base:'#ed0755'};
 return null;
}

function materialColorValue(o){const spec=materialAppearanceSpec(o);return /^#[0-9a-f]{6}$/i.test(o.color)&&(spec?.existing||o.materialColorInitialized===true)?o.color:spec?.base||'#000000'}

function materialTintValue(o){const value=o.materialTint;return {color:/^#[0-9a-f]{6}$/i.test(value?.color)?value.color:'#000000',strength:Number.isFinite(value?.strength)?Math.max(0,Math.min(100,Math.round(value.strength))):0}}

// These sets describe capabilities; their IDs never become saved object types or IDs.
const materialPropertySets=Object.freeze(Object.fromEntries(Object.entries({
 B:{features:['size','color','opacity']},
 D:{features:['size','opacity']},
 E:{features:['size','opacity','follow'],followAnchor:'center'},
 F:{features:['size','opacity','follow','brightness'],followAnchor:'top'},
 G:{features:['size','color','strokeColor','fill','opacity','follow'],followAnchor:'center'},
 H:{features:['size','color','strokeColor','fill','opacity','innerSize']},
 I:{features:['dimensions','color','strokeColor','fill','opacity','angle']},
 J:{features:['dimensions','color','strokeColor','fill','opacity']},
 K:{features:['length','color','strokeColor','fill','opacity','lineShape','endpoints']},
 L:{features:['length','color','strokeColor','fill','opacity','endpoints']},
 M:{features:['text','fontSize','color','textWidth']},
 N:{features:['size','color','fill','opacity','follow'],followAnchor:'top'}
}).map(([id,set])=>[id,Object.freeze({...set,features:Object.freeze(set.features)})])));

const materialShapeSets=Object.freeze({image:'D',gaze:'D',lineknockback:'D',targetcircle:'B',stack:'E',linestack:'E',knockback:'E',circle:'G',donut:'H',aoe:'I',line:'J',text:'M',buff:'N',debuff:'N'});

function materialPropertySetId(item){
 if(!item)return null;if(item.svgPreset)return 'D';
 if(item.type==='icon'){if(isTargetMarkerObject(item))return 'E';if(isBossObject(item)||isTowerObject(item))return 'B';if(isLockOnIcon(item))return 'F';return ['フレア','強攻撃'].includes(item.iconName)?'E':'D'}
 if(item.type==='segment')return Object.hasOwn(tetherNames,item.lineStyle)?'L':'K';return materialShapeSets[item.type]||null;
}

function materialSupports(item,feature){if(feature==='tint')return materialAppearanceSpec(item)?.mode==='tint';if(feature==='color'&&materialAppearanceSpec(item)?.mode==='color')return true;return materialPropertySets[materialPropertySetId(item)]?.features.includes(feature)||false}

// Retain the established one-time opacity migration. Bosses and the legacy circle
// icon have separate migration flags and must not lose an already edited opacity.
function hasAdditionalOpacity(o){return o.svgPreset||o.type==='gaze'||o.type==='targetcircle'||o.type==='icon'&&!isBossObject(o)&&o.iconName!=='AoE 円範囲'&&materialSupports(o,'opacity')}

function additionalOpacityValue(o){return Math.max(0,Math.min(100,Number.isFinite(o.opacity)?o.opacity:100))}

// Bulk properties must be editable in every member's individual inspector.
function objectSupportsBulkProperty(o,key){if(o.type==='image')return ['opacity','rotation','width'].includes(key);
 const shape=['circle','donut','aoe','line','gaze','segment','targetcircle','stack','linestack','knockback','lineknockback','buff','debuff'].includes(o.type);
 const fixedColor=['gaze','stack','linestack','knockback','lineknockback'].includes(o.type);
 if(key==='color')return o.type==='icon'?isBossObject(o)||isTowerObject(o):!fixedColor;
 if(key==='strokeColor')return ['circle','donut','aoe','line','segment'].includes(o.type);
 if(key==='opacity')return materialSupports(o,'opacity');
 if(key==='rotation')return o.type==='icon'?!!materialPropertySetId(o):shape;
 if(key==='width')return shape||o.type==='icon'||o.type==='image'||o.type==='text';
 if(key==='height')return shape&&o.type!=='segment'&&!proportionalSizeType(o.type);
 if(key==='innerSize')return o.type==='donut';
 if(key==='label'||key==='fontSize')return o.type==='text';
 return false;
}

// Phase-local connection calculation and its single shared index.

const objectConnectionIndexes=new WeakMap();

function supportsCenterFollow(item){return materialSupports(item,'follow')}

function materialFollowAnchor(item){return isTargetMarkerObject(item)?'top':materialPropertySets[materialPropertySetId(item)]?.followAnchor||'center'}

function validFollowTarget(item,target,lookup){
 if(!target||target.type==='segment'||target===item||item.sequenceUnified||target.sequenceUnified)return false;
 const visited=new Set([item.id]);for(let next=target;next;next=supportsCenterFollow(next)?lookup.get(next.followTargetId):null){if(visited.has(next.id))return false;visited.add(next.id)}return true;
}

function topFollowLimitError(item,target,lookup){
 if(!target||materialFollowAnchor(item)!=='top'||item.followTargetId===target.id)return null;
 let count=0;for(const other of lookup.values())if(other.id!==item.id&&supportsCenterFollow(other)&&materialFollowAnchor(other)==='top'&&other.followTargetId===target.id)count++;
 return count>=4?'上側への接続は、同じ対象に4個までです。':null;
}

function createFollowPositionContext(lookup,visual=item=>item){
 const boxes=new Map(),slots=new Map(),groups=new Map(),box=item=>{if(boxes.has(item.id))return boxes.get(item.id);const value=visual(item),angle=(value.rotation??item.rotation??0)*Math.PI/180,c=Math.abs(Math.cos(angle)),sn=Math.abs(Math.sin(angle)),width=value.width??item.width??item.size??44,height=value.height??item.height??item.size??44,result={width:width*c+height*sn,height:width*sn+height*c,visible:value.visible!==false&&width>.001&&height>.001};boxes.set(item.id,result);return result};
 // The object list displays front layers first; keep the same order here.
 for(const item of [...(lookup?.values()||[])].reverse()){if(!supportsCenterFollow(item)||materialFollowAnchor(item)!=='top'||!item.followTargetId||!box(item).visible)continue;if(!groups.has(item.followTargetId))groups.set(item.followTargetId,[]);groups.get(item.followTargetId).push(item)}
 for(const members of groups.values()){const gap=2,total=members.reduce((sum,item)=>sum+box(item).width,0)+gap*Math.max(0,members.length-1);let left=-total/2;for(const item of members){const bounds=box(item);slots.set(item.id,left+bounds.width/2);left+=bounds.width+gap}}
 return {box,slots};
}

function followObjectPosition(item,lookup,read=target=>target,context=null,visited=new Set()){
 if(visited.has(item.id))return read(item);visited.add(item.id);
 const target=supportsCenterFollow(item)&&lookup.get(item.followTargetId);
 if(!target||target.type==='segment'||visited.has(target.id))return read(item);
 context??=createFollowPositionContext(lookup);const point=followObjectPosition(target,lookup,read,context,visited);
 if(materialFollowAnchor(item)!=='top')return point;
 const targetBounds=context.box(target),ownBounds=context.box(item);
 return {x:point.x+(context.slots.get(item.id)||0)/6.4,y:point.y-(targetBounds.height/2+ownBounds.height/2-3)/6.4};
}

function segmentConnectionPose(line,lookup,position=item=>item){
 const links=line.lineConnections;if(line.type!=='segment'||!links)return null;
 const angle=(line.rotation||0)*Math.PI/180,half=(line.width||100)/12.8;
 const ends={start:{x:line.x-Math.cos(angle)*half,y:line.y-Math.sin(angle)*half},end:{x:line.x+Math.cos(angle)*half,y:line.y+Math.sin(angle)*half}};
 for(const edge of ['start','end']){const item=lookup.get(links[edge]);if(item&&item.type!=='segment'&&item.id!==line.id){const point=position(item);ends[edge]={x:point.x,y:point.y}}}
 const dx=(ends.end.x-ends.start.x)*6.4,dy=(ends.end.y-ends.start.y)*6.4;
 return {x:(ends.start.x+ends.end.x)/2,y:(ends.start.y+ends.end.y)/2,width:Math.max(.01,Math.hypot(dx,dy)),rotation:Math.atan2(dy,dx)*180/Math.PI};
}

function objectConnectionDependents(ids,index){const affected=new Set(),visited=new Set(),pending=ids.slice();for(const id of ids){const item=index.lookup.get(id);if(item&&materialFollowAnchor(item)==='top'&&item.followTargetId)pending.push(item.followTargetId)}while(pending.length){const id=pending.pop();if(visited.has(id))continue;visited.add(id);const own=index.lookup.get(id);if(own)affected.add(own);for(const item of index.byTarget.get(id)||[]){affected.add(item);pending.push(item.id)}}return affected}

function reconcileObjectConnections(items,ids=null,{rebuild=false}={}){
 let index=objectConnectionIndexes.get(items);
 if(!index||rebuild||index.size!==items.length){const lookup=new Map(items.map(item=>[item.id,item])),lines=items.filter(item=>item.type==='segment'&&item.lineConnections),followers=items.filter(item=>supportsCenterFollow(item)&&item.followTargetId),byTarget=new Map(),add=(id,item)=>{if(!id)return;if(!byTarget.has(id))byTarget.set(id,new Set());byTarget.get(id).add(item)};for(const line of lines)for(const edge of ['start','end'])add(line.lineConnections[edge],line);for(const item of followers)add(item.followTargetId,item);index={size:items.length,lookup,lines,followers,byTarget};objectConnectionIndexes.set(items,index)}
 const affected=ids?objectConnectionDependents(ids,index):null,followContext=createFollowPositionContext(index.lookup);
 const changed=[];
 for(const item of affected?[...affected].filter(item=>supportsCenterFollow(item)&&item.followTargetId):index.followers){if(!validFollowTarget(item,index.lookup.get(item.followTargetId),index.lookup)){delete item.followTargetId;continue}const position=followObjectPosition(item,index.lookup,undefined,followContext);if(item.x!==position.x||item.y!==position.y){item.x=position.x;item.y=position.y;changed.push(item.id)}}
 for(const line of affected?[...affected].filter(item=>item.type==='segment'&&item.lineConnections):index.lines){const pose=segmentConnectionPose(line,index.lookup,target=>followObjectPosition(target,index.lookup,undefined,followContext));if(!pose)continue;
  for(const edge of ['start','end']){const target=index.lookup.get(line.lineConnections[edge]);if(!target||target.type==='segment'||target===line)delete line.lineConnections[edge]}
  if(!Object.keys(line.lineConnections).length)delete line.lineConnections;
  if(Object.entries(pose).some(([key,value])=>Math.abs((line[key]||0)-value)>1e-8)){Object.assign(line,pose);changed.push(line.id)}
 }
 return changed;
}

// The same equality rules are used by change planning, history and storage.

function sameBoardSaveState(left,right){
 if(Object.is(left,right))return true;
 if(!left||!right||typeof left!=='object'||typeof right!=='object'||Array.isArray(left)!==Array.isArray(right))return false;
 const keys=Object.keys(left);if(keys.length!==Object.keys(right).length)return false;
 return keys.every(key=>Object.hasOwn(right,key)&&sameBoardSaveState(left[key],right[key]));
}

// Ordinary inspector properties. The target is the selection at construction
// time, including locked members which may be excluded by the individual rule.
function createObjectPropertyTarget(items,context,{explicit=false}={}){
 const board=context.board,page=board.pages[board.page];
 return {board,page,items:items.slice(),explicit};
}
function resolveObjectPropertyTarget(context,target){
 if(!context.editable||target?.board!==context.board||target.page!==context.board.pages[context.board.page]||!target.explicit&&target.items.length!==context.objectIds.length)return null;
 return target.items.every(item=>target.page.includes(item)&&(target.explicit||context.objectIds.includes(item.id)))?target.items:null;
}

function propertyNumberValue(raw,min,max,{decimal=false,fallback=0}={}){
 const value=Number(raw);return Math.max(min,Math.min(max,Number.isFinite(value)?(decimal?value:Math.round(value)):fallback));
}
function textPropertyPosition(o,adjustments){const offset=adjustments?.get(o.id);return offset?{x:o.x+offset.x,y:o.y+offset.y}:{}}
function objectCoordinatePatch(o,{axis,value,size}){
 if(!['x','y'].includes(axis)||!(size>0))return null;
 return {[axis]:propertyNumberValue(value,0,size)/size*100};
}
function objectSizePatch(o,{axis='width',value,proportional=false,square=false,adjustments}){
 if(!['width','height'].includes(axis))return null;
 const dimension=propertyNumberValue(value,o.type==='image'?Math.min(1,o.width,o.height):minimumShapeDimension(o,axis),o.type==='icon'?640:960,{decimal:o.type==='image',fallback:o[axis]});
 const size=square?{width:dimension,height:dimension}:proportional?proportionalDimensions(o,axis==='width'?dimension:dimension*o.width/o.height):{[axis]:dimension};
 return o.type==='text'?{...size,...textPropertyPosition(o,adjustments)}:size;
}
function objectNumericPatch(o,{key,value,adjustments}){
 if(key==='opacity')return {opacity:propertyNumberValue(value,0,100),...(o.type==='icon'&&o.iconName==='AoE 円範囲'?{aoeOpacityInitialized:true}:{})};
 if(key==='rotation')return {rotation:propertyNumberValue(value,-180,180)};
 if(key==='fontSize'&&o.type==='text')return {fontSize:propertyNumberValue(value,minimumShapeDimension(o,'fontSize'),640),...textPropertyPosition(o,adjustments)};
 if(key==='brightness'&&isLockOnIcon(o))return {brightness:propertyNumberValue(value,50,250)};
 if(key==='innerSize'&&o.type==='donut'){const diameter=propertyNumberValue(value,0,donutMaxInnerDiameter(o));return {innerSize:diameter/Math.hypot(o.width,o.height)*Math.sqrt(8)*100}}
 return null;
}
function objectTextPatch(o,text){return o.type==='text'&&typeof text==='string'?{label:text}:null}
function statusTextPatch(o,text){return isStatusEffect(o)&&statusContentValue(o).mode==='text'&&typeof text==='string'?{statusContent:{...statusContentValue(o),text}}:null}
function objectFillPatch(o,value){return ['solid','gradient-down','gradient-up','gradient-right-to-left','gradient-left-to-right','gradient-center-vertical','gradient-center-horizontal','gradient-radial','gradient-vertical-center','gradient-horizontal-center','gradient-radial-in'].includes(value)?{fillType:value,gradient:value.startsWith('gradient')}:null}
function objectLineStylePatch(o,{key,value}){
 if(o.type!=='segment'||Object.hasOwn(tetherNames,o.lineStyle))return null;
 if(key==='lineStyle'&&['solid','dashed'].includes(value)||key==='arrowEnds'&&['none','start','end','both'].includes(value))return {[key]:value};
 return null;
}
function objectColorPatch(o,{kind,value}){
 if(!/^#[0-9a-f]{6}$/i.test(value))return null;
 if(kind==='statusText')return isStatusEffect(o)&&statusContentValue(o).mode==='text'?{statusContent:{...statusContentValue(o),color:value}}:null;
 if(kind==='materialColor')return materialAppearanceSpec(o)?.mode==='color'?{color:value,materialColorInitialized:true}:null;
 if(kind==='materialTint')return materialAppearanceSpec(o)?.mode==='tint'?{materialTint:{...materialTintValue(o),color:value}}:null;
 if(kind==='bulkStrokeColor'&&!objectSupportsBulkProperty(o,'strokeColor')||kind==='bulkColor'&&!objectSupportsBulkProperty(o,'color'))return null;
 if(['aoeStroke','bulkStrokeColor'].includes(kind))return {strokeColor:value};
 if(['object','bulkColor'].includes(kind))return {color:value};
 return null;
}
function objectConnectionSwapProposal(page,items){
 const [a,b]=items,kind=a.type==='segment'&&b.type==='segment'&&(a.lineConnections||b.lineConnections)?'segment':a.type===b.type&&supportsCenterFollow(a)&&supportsCenterFollow(b)&&(a.type!=='icon'||iconObjectTitle(a)===iconObjectTitle(b))&&(a.followTargetId||b.followTargetId)?'follow':null;
 if(!kind)return null;const lookup=new Map(page.map(item=>[item.id,item]));
 if(kind==='segment'){
  const poses=items.map(item=>segmentConnectionPose(item,lookup,target=>followObjectPosition(target,lookup))||item);
  return {values:items.map((item,i)=>({x:poses[1-i].x,y:poses[1-i].y,width:poses[1-i].width,rotation:poses[1-i].rotation,lineConnections:items[1-i].lineConnections?{...items[1-i].lineConnections}:undefined}))};
 }
 if(kind==='follow'){
  const points=items.map(item=>followObjectPosition(item,lookup)),next=items.map((item,i)=>({...item,x:points[1-i].x,y:points[1-i].y,followTargetId:items[1-i].followTargetId}));for(const item of next)lookup.set(item.id,item);
  if(next.some(item=>item.followTargetId&&!validFollowTarget(item,lookup.get(item.followTargetId),lookup)))return {error:'接続先を交換すると自分自身への接続や循環ができるため、位置を入れ替えられません。'};
  return {values:next.map(item=>({x:item.x,y:item.y,followTargetId:item.followTargetId}))};
 }
 return null;
}

function objectAppearancePatch(o,{fields,values}){
 const patch=Object.fromEntries(fields.map(key=>[key,values[key]]));
 if(o.type==='image')patch.height=o.height*patch.width/o.width;
 return patch;
}
function objectTintStrengthPatch(o,value){return materialAppearanceSpec(o)?.mode==='tint'?{materialTint:{...materialTintValue(o),strength:propertyNumberValue(value,0,100)}}:null}
function objectStatePatch(o,{key,value}){return ['visible','locked','sequenceExcluded'].includes(key)&&typeof value==='boolean'?{[key]:value}:null}
function objectConnectionPatch(o,{edge,id},page){
 const lookup=new Map(page.map(item=>[item.id,item])),target=lookup.get(id);
 if(edge==='center'){
  if(!supportsCenterFollow(o)||id&&!validFollowTarget(o,target,lookup))return null;
  const error=topFollowLimitError(o,target,lookup);if(error)return {error};
  return {followTargetId:id||undefined};
 }
 if(o.type!=='segment'||!['start','end'].includes(edge)||id&&(!target||target===o||target.type==='segment'||target.sequenceUnified||o.sequenceUnified))return null;
 const links={...o.lineConnections};if(id)links[edge]=id;else delete links[edge];
 return {lineConnections:Object.keys(links).length?links:undefined};
}

function prepareObjectPropertyChange(context,target,rule,input){
 const selection=resolveObjectPropertyTarget(context,target);if(!selection)return {status:'stale'};
 const items=rule===objectStatePatch?selection:selection.filter(o=>!o.locked);
 if(!items.length)return {status:'rejected'};
 const plans=items.map(object=>({object,patch:rule(object,input,target.page)}));
 const error=plans.find(plan=>plan.patch?.error)?.patch.error;if(error)return {status:'rejected',reason:error};
 if(plans.some(plan=>!plan.patch))return {status:'rejected'};
 const changes=plans.filter(({object,patch})=>Object.entries(patch).some(([key,value])=>!sameBoardSaveState(object[key],value)));
 return {status:changes.length?'changed':'same',target,changes};
}

// Apply the prepared plan within the same synchronous operation. Connection
// correction uses the explicit target phase and returns the affected IDs.
function applyObjectPropertyChange(result,rule){
 const target=result.target,ids=result.changes.map(change=>change.object.id),connectionEdit=rule===objectConnectionPatch;
 result.connectionIds=connectionEdit?reconcileObjectConnections(target.page,ids):[];
 for(const {object,patch} of result.changes)for(const [key,value] of Object.entries(patch)){if(value===undefined)delete object[key];else object[key]=value}
 // The old save/render path always rechecked connections, even for a color
 // change. Geometry/visibility affects dependents; replacing a connection also
 // affects members of both the old and new target's following group.
 const geometryIds=result.changes.filter(({patch})=>['x','y','width','height','rotation','visible'].some(key=>Object.hasOwn(patch,key))).map(({object})=>object.id);
 const dependents=connectionEdit?reconcileObjectConnections(target.page,null,{rebuild:true}):geometryIds.length?reconcileObjectConnections(target.page,geometryIds):[];
 for(const id of dependents)if(!result.connectionIds.includes(id))result.connectionIds.push(id);
 for(const change of result.changes)change.patch=Object.fromEntries(Object.keys(change.patch).map(key=>[key,change.object[key]]));
}

// Canvas geometry rules use explicit page and measured inputs.
function createCanvasGestureTarget(board,ids){
 const page=board.pages[board.page],items=ids.map(id=>page.find(item=>item.id===id));
 return {board,page,items};
}
function resolveCanvasGestureTarget(context,target){
 if(!target||context.board!==target.board||context.board.pages[context.board.page]!==target.page||context.readOnly||context.comparing||context.comparisonRendering)return null;
 return target.items.every(item=>item&&target.page.includes(item)&&!item.locked)?target.items:null;
}

function planCanvasMove(items,starts,{dx,dy,width,height,extents,alignment}){
 let loX=-Infinity,hiX=Infinity,loY=-Infinity,hiY=Infinity;
 for(let i=0;i<starts.length;i++){
  const p=starts[i],ex=extents[i],mx=Math.min(12,ex.w),my=Math.min(12,ex.h),px=p.x/100*width,py=p.y/100*height;
  loX=Math.max(loX,mx-ex.w-px);hiX=Math.min(hiX,width-mx+ex.w-px);loY=Math.max(loY,my-ex.h-py);hiY=Math.min(hiY,height-my+ex.h-py);
 }
 dx=steppedObjectMove(dx,loX,hiX);dy=steppedObjectMove(dy,loY,hiY);
 if(alignment){const snapped=snappedObjectMove(alignment,starts,dx,dy,width,height,loX,hiX,loY,hiY);dx=snapped.dx;dy=snapped.dy}
 return items.map((item,i)=>({item,x:starts[i].x+dx/width*100,y:starts[i].y+dy/height*100}));
}

function applyCanvasMove(plan){for(const {item,x,y} of plan){item.x=x;item.y=y}}

function translateCanvasGroup(items,dx,dy){for(const item of items){item.x+=dx;item.y+=dy}}

function restoreCanvasGroupProperty(items,originals,mode){
 for(const original of originals){const item=items.find(o=>o.id===original.id);if(!item)continue;
  if(mode==='group-property-rotation')restoreObjectGroupRotationState(item,original);
  else if(mode==='group-property-position'){item.x=original.x;item.y=original.y}
  else Object.assign(item,original);
 }
}

function applyCanvasResize(o,gesture,{clientX,clientY,rect,stageWidth,stageHeight,boardWidth,boardHeight}){
 const ox=rect.left+gesture.ox/100*rect.width,oy=rect.top+gesture.oy/100*rect.height,dx=clientX-ox,dy=clientY-oy;
 const mdx=clientX-gesture.startX,mdy=clientY-gesture.startY,scaleX=rect.width/stageWidth,scaleY=rect.height/stageHeight,mode=gesture.mode;
 if(mode==='resize-aoe-box'){
  const next=resizedAoeBox(gesture,mdx/scaleX,mdy/scaleY);o.width=next.width;o.height=next.height;o.x=gesture.ox+next.dx/boardWidth*100;o.y=gesture.oy+next.dy/boardHeight*100;
 }else if(mode==='resize-donut-inner'){
  const cx=rect.left+o.x/100*rect.width,cy=rect.top+o.y/100*rect.height;setDonutInnerDiameter(o,Math.hypot((clientX-cx)/scaleX,(clientY-cy)/scaleY)*2);
 }else if(mode==='resize-angle'){
  const rot=(o.rotation||0)*Math.PI/180,cx=rect.left+o.x/100*rect.width,cy=rect.top+o.y/100*rect.height,x=clientX-cx,y=clientY-cy,lx=x*Math.cos(rot)+y*Math.sin(rot),ly=-x*Math.sin(rot)+y*Math.cos(rot),apexY=-(o.height||100)/2+(o.height||100)*.05;
  o.angle=Math.max(5,Math.min(179.5,Math.round(Math.atan2(Math.abs(lx),ly-apexY)*180/Math.PI)));
 }else if(mode==='resize-icon'){
  o.width=o.height=Math.max(minimumShapeDimension(o,'width'),Math.min(640,Math.round(gesture.width+(mdx+mdy)/2)));
 }else if(mode==='resize-x'||mode==='resize-y'){
  const a=(o.rotation||0)*Math.PI/180,axis=mode==='resize-x'?'width':'height';
  if(['aoe','circle','donut','knockback','lineknockback','gaze','stack','linestack','targetcircle'].includes(o.type)||(o.type==='icon'&&['距離減衰','フレア','ロックオン青','ターゲット青','ロックオン赤','ロックオン緑','ロックオン紫','ダイブボム','ターゲット赤','ターゲット紫'].includes(o.iconName))){
   const sign=gesture.resizeSign||1,desired=axis==='width'?gesture.width+2*sign*(mdx*Math.cos(a)+mdy*Math.sin(a)):gesture.height+2*sign*(-mdx*Math.sin(a)+mdy*Math.cos(a)),base=gesture[axis],min=minimumShapeDimension(o,'width'),max=o.type==='icon'?640:960;
   const factor=Math.max(Math.max(min/gesture.width,min/gesture.height),Math.min(Math.min(max/gesture.width,max/gesture.height),desired/base));o.width=Math.round(gesture.width*factor);o.height=Math.round(gesture.height*factor);
  }else if(o.type==='segment'&&axis==='width'){
   const angle=gesture.rotation*Math.PI/180,ux=Math.cos(angle),uy=Math.sin(angle),anchorX=gesture.ox/100*stageWidth-gesture.width/2*ux,anchorY=gesture.oy/100*stageHeight-gesture.width/2*uy;
   const x=gesture.width*ux+mdx/scaleX,y=gesture.width*uy+mdy/scaleY;
   o.width=Math.max(minimumShapeDimension(o,'width'),Math.min(960,Math.round(Math.hypot(x,y))));o.rotation=Math.round(Math.atan2(y,x)*180/Math.PI);
   const nextAngle=o.rotation*Math.PI/180;o.x=(anchorX+o.width/2*Math.cos(nextAngle))/stageWidth*100;o.y=(anchorY+o.width/2*Math.sin(nextAngle))/stageHeight*100;
  }else if(o.type==='line'){
   const localDx=mdx/scaleX,localDy=mdy/scaleY,sign=gesture.resizeSign||1,delta=axis==='width'?localDx*Math.cos(a)+localDy*Math.sin(a):-localDx*Math.sin(a)+localDy*Math.cos(a),base=gesture[axis],next=Math.max(minimumShapeDimension(o,axis),Math.min(960,Math.round(base+sign*delta))),shift=sign*(next-base)/2;
   o[axis]=next;o.x=gesture.ox+(axis==='width'?shift*Math.cos(a):-shift*Math.sin(a))/boardWidth*100;o.y=gesture.oy+(axis==='width'?shift*Math.sin(a):shift*Math.cos(a))/boardHeight*100;
  }else if(o.type==='text'&&axis==='width')o.width=Math.max(minimumShapeDimension(o,'width'),Math.min(960,Math.round(gesture.width+mdx/scaleX)));
  else {const delta=axis==='width'?mdx*Math.cos(a)+mdy*Math.sin(a):-mdx*Math.sin(a)+mdy*Math.cos(a);o[axis]=Math.max(minimumShapeDimension(o,axis),Math.min(960,Math.round(gesture[axis]+2*delta)))}
 }else if(mode==='rotate')o.rotation=Math.round(Math.atan2(dy,dx)*180/Math.PI+90);
}

function applyCanvasConnectionPreview(line,gesture,point,candidate){
 if(gesture.edge==='center')return;
 if(candidate)point={x:candidate.x,y:candidate.y};
 const ends={...gesture.ends,[gesture.edge]:point},dx=(ends.end.x-ends.start.x)*6.4,dy=(ends.end.y-ends.start.y)*6.4;
 if(line.lineConnections){delete line.lineConnections[gesture.edge];if(!Object.keys(line.lineConnections).length)delete line.lineConnections}
 Object.assign(line,{x:(ends.start.x+ends.end.x)/2,y:(ends.start.y+ends.end.y)/2,width:Math.max(.01,Math.hypot(dx,dy)),rotation:Math.atan2(dy,dx)*180/Math.PI});
}
function applyCanvasConnection(line,gesture){
 if(gesture.edge==='center'){
  const error=topFollowLimitError(line,gesture.candidate,gesture.lookup);if(error)return error;
  if(gesture.candidate)line.followTargetId=gesture.candidate.id;else delete line.followTargetId;
 }else if(gesture.candidate)line.lineConnections={...line.lineConnections,[gesture.edge]:gesture.candidate.id};
 objectConnectionIndexes.delete(gesture.target.page);return null;
}

function keyboardNudgeDelta(items,direction,step,width,height){
 let dx=direction[0]*step*100/width,dy=direction[1]*step*100/height;
 dx=Math.max(-Math.min(...items.map(o=>o.x)),Math.min(100-Math.max(...items.map(o=>o.x)),dx));dy=Math.max(-Math.min(...items.map(o=>o.y)),Math.min(100-Math.max(...items.map(o=>o.y)),dy));
 return {dx,dy};
}

function followMovementTarget(item,lookup,{allowLocked=false}={}){
 const visited=new Set();let target=item;
 while(target){if(!allowLocked&&target.locked||visited.has(target.id))return null;visited.add(target.id);const next=supportsCenterFollow(target)&&lookup.get(target.followTargetId);if(!next)return target;if(next.type==='segment')return null;target=next}
 return null;
}

function segmentEndpoints(line){const angle=(line.rotation||0)*Math.PI/180,half=(line.width||100)/12.8;return {start:{x:line.x-Math.cos(angle)*half,y:line.y-Math.sin(angle)*half},end:{x:line.x+Math.cos(angle)*half,y:line.y+Math.sin(angle)*half}}}

function integerTargetCircleSize(value){return Math.max(10,Math.min(960,Math.round(Number(value)||110)))}

function resizedAoeBox(start,dx,dy){
 const a=start.rotation*Math.PI/180,c=Math.cos(a),sn=Math.sin(a),lx=dx*c+dy*sn,ly=-dx*sn+dy*c;let width=start.width,height=start.height;const b=start.bounds||{left:0,top:0,right:1,bottom:1},spanX=b.right-b.left,spanY=b.bottom-b.top,visibleWidth=width*spanX,visibleHeight=height*spanY;
 if(start.sx&&start.sy){let factor=1+(lx*start.sx*visibleWidth+ly*start.sy*visibleHeight)/(visibleWidth*visibleWidth+visibleHeight*visibleHeight);factor=Math.max(Math.max((start.minWidth??start.minSize??10)/width,(start.minSize||10)/height),Math.min(Math.min((start.maxSize||960)/width,(start.maxSize||960)/height),factor));width*=factor;height*=factor}
 else if(start.sx)width=Math.max(10,Math.min(960,start.width+start.sx*lx/spanX));else height=Math.max(10,Math.min(960,start.height+start.sy*ly/spanY));
 if(start.integerSize){width=integerTargetCircleSize(width);height=integerTargetCircleSize(height)}
 const shiftX=start.sx?-(start.sx>0?b.left-.5:b.right-.5)*(width-start.width):0,shiftY=start.sy?-(start.sy>0?b.top-.5:b.bottom-.5)*(height-start.height):0;return {width,height,dx:shiftX*c-shiftY*sn,dy:shiftX*sn+shiftY*c};
}

function movementAlignmentItems(items,movingIds){
 const moving=new Set(movingIds),groups=new Map(),consumed=new Set(),result=[];
 for(const item of items)if(item.objectGroupId){if(!groups.has(item.objectGroupId))groups.set(item.objectGroupId,[]);groups.get(item.objectGroupId).push(item)}
 for(const item of items){const members=groups.get(item.objectGroupId);if(!members||!members.every(o=>moving.has(o.id))){result.push(item);continue}if(consumed.has(item.objectGroupId))continue;consumed.add(item.objectGroupId);
  const bounds=members.map(o=>o.bounds).filter(Boolean);if(!bounds.length)continue;
  result.push({...item,visible:members.some(o=>o.visible!==false),bounds:{left:Math.min(...bounds.map(b=>b.left)),right:Math.max(...bounds.map(b=>b.right)),top:Math.min(...bounds.map(b=>b.top)),bottom:Math.max(...bounds.map(b=>b.bottom))}});
 }
 return result;
}

function snappedObjectMove(items,starts,dx,dy,width,height,minX,maxX,minY,maxY){
 items=movementAlignmentItems(items,starts.map(o=>o.id));const moving=new Map(starts.map(item=>[item.id,item])),best={x:{distance:Infinity,rank:Infinity,value:dx},y:{distance:Infinity,rank:Infinity,value:dy}};
 const consider=(axis,correction,rank)=>{const distance=Math.abs(correction),candidate=(axis==='x'?dx:dy)+correction,previous=best[axis],min=axis==='x'?minX:minY,max=axis==='x'?maxX:maxY;
  if(distance<=3&&candidate>=min&&candidate<=max&&(distance<previous.distance-.000001||Math.abs(distance-previous.distance)<=.000001&&rank<previous.rank))best[axis]={distance,rank,value:candidate};
 };
 for(const item of items){
  const start=moving.get(item.id);if(!start||!item.bounds||item.visible===false)continue;
  const bounds=item.bounds,shiftX=dx-(item.x-start.x)/100*width,shiftY=dy-(item.y-start.y)/100*height,cx=(bounds.left+bounds.right)/2,cy=(bounds.top+bounds.bottom)/2;
  consider('x',width/2-(cx+shiftX),0);consider('y',height/2-(cy+shiftY),0);
  for(const edge of [bounds.left,bounds.right])consider('x',width/2-(edge+shiftX),2);
  for(const edge of [bounds.top,bounds.bottom])consider('y',height/2-(edge+shiftY),2);
  for(const other of items){
   if(moving.has(other.id)||other.visible===false||!other.bounds)continue;const target=other.bounds;
   consider('x',(target.left+target.right)/2-(cx+shiftX),1);consider('y',(target.top+target.bottom)/2-(cy+shiftY),1);
   for(const edge of ['left','right'])for(const targetEdge of ['left','right'])consider('x',target[targetEdge]-(bounds[edge]+shiftX),3);
   for(const edge of ['top','bottom'])for(const targetEdge of ['top','bottom'])consider('y',target[targetEdge]-(bounds[edge]+shiftY),3);
  }
 }
 return {dx:best.x.value,dy:best.y.value};
}

function steppedObjectMove(delta,min,max){return Math.max(Math.ceil(min),Math.min(Math.floor(max),Math.round(delta)))}

function objectGroupSpacingFactor(geometry,width){
 let low=0,high=20;for(let i=0;i<50;i++){const middle=(low+high)/2;if(groupWidthAtSpacing(geometry,middle)<width)low=middle;else high=middle}return (low+high)/2;
}

function objectGroupScaleLimits(items,geometry,spacing){
 // A segment's height is its stroke thickness, not a shape's minimum size.
 // Existing smaller members must also remain valid at the start of a gesture.
 const min=spacing?0:Math.min(1,Math.max(...items.flatMap(o=>[8/o.width,(o.type==='segment'?1:8)/o.height,o.type==='text'?6/(o.fontSize||12):0])));
 const widthLimit=Math.max(960,geometry.width),max=spacing?objectGroupSpacingFactor(geometry,widthLimit):Math.min(widthLimit/geometry.width,...items.flatMap(o=>[960/o.width,960/o.height]));
 return {min,max};
}

function groupWidthAtSpacing(geometry,factor){return Math.max(...geometry.bounds.map(b=>b.x*factor+b.right-b.x))-Math.min(...geometry.bounds.map(b=>b.x*factor+b.left-b.x))}

function objectGroupRotationCenter(items){return {cx:items.reduce((sum,o)=>sum+o.x,0)/items.length,cy:items.reduce((sum,o)=>sum+o.y,0)/items.length}}

function normalizedObjectRotation(degrees){const value=((degrees%360)+360)%360;return value>180?value-360:value}

function objectGroupRotationValue(items,orientationOnly=false){const item=items.find(o=>o.objectGroupRotationOwner===o.objectGroupId);return Number(item?.[orientationOnly?'objectGroupOrientationRotation':'objectGroupPlacementRotation'])||0}

function restoreObjectGroupRotationState(item,original){for(const key of ['x','y','rotation','objectGroupRotationOwner','objectGroupPlacementRotation','objectGroupOrientationRotation']){if(Object.hasOwn(original,key))item[key]=original[key];else delete item[key]}}

function applyGroupScaleToPage(page,items,cx,cy,factor,spacing,geometry){
 const {min,max}=objectGroupScaleLimits(items,geometry,spacing);factor=Math.max(min,Math.min(max,factor));
 for(const original of items){const item=page.find(o=>o.id===original.id);if(!item)continue;item.x=cx+(original.x-cx)*factor;item.y=cy+(original.y-cy)*factor;item.width=original.width*(spacing?1:factor);item.height=original.height*(spacing?1:factor);if(item.type==='text')item.fontSize=(original.fontSize||12)*(spacing?1:factor)}return factor;
}

function applyGroupRotationToPage(page,originals,cx,cy,degrees,rotateContents,orientationOnly,w,h){
 const placement=objectGroupRotationValue(originals),orientation=objectGroupRotationValue(originals,true),angle=normalizedObjectRotation(degrees),radians=angle*Math.PI/180,c=Math.cos(radians),sn=Math.sin(radians);
 if(!angle){for(const original of originals){const item=page.find(o=>o.id===original.id);if(item)restoreObjectGroupRotationState(item,original)}return}
 for(const original of originals){const item=page.find(o=>o.id===original.id);if(!item)continue;const x=(original.x-cx)/100*w,y=(original.y-cy)/100*h;item.x=angle&&!orientationOnly?cx+(x*c-y*sn)/w*100:original.x;item.y=angle&&!orientationOnly?cy+(x*sn+y*c)/h*100:original.y;item.rotation=rotateContents&&angle?normalizedObjectRotation((original.rotation||0)+angle):original.rotation;item.objectGroupRotationOwner=item.objectGroupId;item.objectGroupPlacementRotation=normalizedObjectRotation(placement+(orientationOnly?0:angle));item.objectGroupOrientationRotation=normalizedObjectRotation(orientation+(rotateContents?angle:0))}
}

// Normal board structure and compatibility normalization with an explicit board.
function projectOwnedContentBoards(contents,index,board){const projection=contents.slice();projection[index]=board;return projection}

function fieldMasterUnits(masters,groups){const valid=new Set(groups.map(group=>group.id)),result=masters.filter(item=>!valid.has(item.groupId)).map(item=>({item}));for(const group of groups.slice().sort((a,b)=>(a.position??1e9)-(b.position??1e9)))result.splice(Math.max(0,Math.min(result.length,group.position??result.length)),0,{group,items:masters.filter(item=>item.groupId===group.id)});return result}
function fieldMasterOrder(units){return {masters:units.flatMap(unit=>unit.group?unit.items:[unit.item]),groups:units.flatMap((unit,index)=>unit.group?[{...unit.group,position:index}]:[])}}
function fieldMasterSettings(board,index,keys,defaults){return Object.fromEntries(keys.map(key=>[key,JSON.parse(JSON.stringify(board[key]?.[index]??defaults[key]))]))}
function putFieldMasterSettings(board,index,value,keys,defaults){for(const key of keys){board[key]??=[];board[key][index]=JSON.parse(JSON.stringify(value[key]??defaults[key]))}}
function cleanFieldMasterSettings(value,keys,defaults){
 const result=JSON.parse(JSON.stringify(defaults));for(const key of keys)if(value&&Object.hasOwn(value,key))result[key]=JSON.parse(JSON.stringify(value[key]));
 if(!['none','square','landscape','portrait','circle','image','image4'].includes(result.pageBoardShapes))throw Error('フィールド形状が不正です');
 for(const key of ['pageColors','pageFieldBackgroundColors'])if(!/^#[0-9a-f]{6}$/i.test(result[key]))throw Error('フィールドの色が不正です');
 const size=result.pageFieldSizes;if(!size||!['width','height'].every(key=>Number.isFinite(size[key])&&size[key]>=(result.pageBoardShapes==='image4'?32:64)&&size[key]<=960))throw Error('フィールドの大きさが不正です');
 result.pageFieldGuides=fieldGuides({pageFieldGuides:[result.pageFieldGuides]},0);result.pageFieldImageTints=fieldImageTint({pageFieldImageTints:[result.pageFieldImageTints]},0);
 const tiles=result.pageFieldTileImageIds;if(!Array.isArray(tiles)||tiles.length>4||tiles.some(id=>id!==null&&typeof id!=='string'))throw Error('区画の画像参照が不正です');
 while(tiles.at(-1)==='')tiles.pop();if(typeof result.pageFieldImageIds!=='string')throw Error('フィールドの画像参照が不正です');return result;
}
function fieldShapeSize(shape,size){
 if(shape==='landscape'&&size.width<=size.height)return {width:538,height:320};
 if(shape==='portrait'&&size.height<=size.width)return {width:320,height:538};
 if(['square','circle'].includes(shape)&&size.width!==size.height)return {width:538,height:538};
 return {...size};
}
function fieldDimensionSize(shape,size,axis,value){
 const {width,height}=size,max=shape==='image'?960:640,min=shape==='image4'?32:64,requested=Math.max(min,Math.min(max,Math.round(Number(value)||min)));
 const factor=Math.max(Math.max(min/width,min/height),Math.min(Math.min(max/width,max/height),requested/size[axis]));
 return {width:Math.round(width*factor),height:Math.round(height*factor)};
}
function fieldImageSize(width,height){
 const ratio=width/height;return ratio>=1?{width:538,height:Math.max(64,Math.round(538/ratio))}:{height:538,width:Math.max(64,Math.round(538*ratio))};
}
function fieldTileImages(ids,tile,value){
 const next=(ids||[]).slice();while(next.length<=tile)next.push('');next[tile]=value;return next;
}
function prepareFieldMasterChange(item,editorBoard,initialId,keys,defaults){
 if(item.id===initialId)return {status:'same'};
 const settings=cleanFieldMasterSettings(fieldMasterSettings(editorBoard,0,keys,defaults),keys,defaults);
 return JSON.stringify(item.settings)===JSON.stringify(settings)?{status:'same'}:{status:'changed',settings};
}
const layoutPhaseFields=['pageGroupIds','pages','pageNames','pageNotes','pageColors','pageBoardShapes','pageFieldBackgroundColors','pageFieldImageIds','pageFieldImageTints','pageFieldGuides','pageFieldSizes','pageMasterIds','pageSequenceIds'];

function reorderLayoutPhases(board,order,comparisonIndexes=[]){
 const active=board.page;
 for(const key of layoutPhaseFields)if(Array.isArray(board[key])){const previous=board[key];board[key]=order.map(i=>previous[i])}
 board.page=order.indexOf(active);return comparisonIndexes.map(i=>order.indexOf(i)).filter(i=>i>=0);
}
function arrangeLayoutPhaseGroups(board,comparisonIndexes=[]){
 const order=[],seen=new Set();
 board.pages.forEach((_,i)=>{const id=board.pageGroupIds[i];if(!id)order.push(i);else if(!seen.has(id)){seen.add(id);board.pageGroupIds.forEach((g,j)=>{if(g===id)order.push(j)})}});
 if(order.some((value,i)=>value!==i))comparisonIndexes=reorderLayoutPhases(board,order,comparisonIndexes);
 for(const group of board.phaseGroups){if(board.pageGroupIds.includes(group.id))continue;let slot=Math.max(0,Math.min(board.pages.length,group.position??board.pages.length));const owner=board.pageGroupIds[slot];if(slot>0&&owner&&board.pageGroupIds[slot-1]===owner)slot=board.pageGroupIds.lastIndexOf(owner)+1;group.position=slot}
 return comparisonIndexes;
}
function emptyLayoutPhase({groupId=null,sequenceId,fieldBackground='#17212c'}={}){
 return {pages:[],pageGroupIds:groupId,pageNames:'新規フェーズ',pageNotes:'',pageColors:'#ffffff',pageBoardShapes:'square',pageFieldBackgroundColors:fieldBackground,pageFieldImageIds:'',pageFieldImageTints:{color:'#000000',strength:0},pageFieldGuides:fieldGuides({},0),pageFieldSizes:{width:538,height:538},pageMasterIds:'initial',pageSequenceIds:sequenceId};
}
function copyLayoutPhase(board,from,items,sequenceId){
 if(!board.pages[from])return null;
 const entry={};for(const key of layoutPhaseFields){const value=board[key]?.[from];entry[key]=value&&typeof value==='object'?JSON.parse(JSON.stringify(value)):value}
 return {...entry,pages:items,pageSequenceIds:sequenceId,pageNames:nextCopiedPhaseName(board.pageNames[from],board.pageNames),pageFieldImageTints:fieldImageTint(board,from),pageFieldGuides:fieldGuides(board,from)};
}
function insertLayoutPhase(board,index,entry){
 if(index<0||index>board.pages.length||!entry)return false;
 for(const key of layoutPhaseFields){board[key]??=[];board[key].splice(index,0,entry[key])}
 return true;
}
function removeLayoutPhase(board,index,emptyEntry){
 if(!Number.isInteger(index)||index<0||index>=board.pages.length)return false;
 for(const key of layoutPhaseFields)board[key]?.splice(index,1);
 if(!board.pages.length)insertLayoutPhase(board,0,emptyEntry);
 board.page=Math.min(index,board.pages.length-1);return true;
}
function removeLayoutPhaseGroup(board,id){
 if(!board.phaseGroups.some(g=>g.id===id))return false;
 board.pageGroupIds=board.pageGroupIds.map(groupId=>groupId===id?null:groupId);board.phaseGroups=board.phaseGroups.filter(g=>g.id!==id);if(board.activePhaseGroup===id)board.activePhaseGroup=null;return true;
}
function moveLayoutPhaseByMenu(board,from,to,indexes){
 const ownGroup=board.pageGroupIds[from]||null,direction=to>from?1:-1;if((to<0||to>=board.pages.length)&&!ownGroup)return null;
 const targetGroup=board.pageGroupIds[to]||null;
 if(ownGroup&&targetGroup!==ownGroup){board.pageGroupIds[from]=null;to=from}
 else if(!ownGroup&&targetGroup){const group=board.phaseGroups.find(item=>item.id===targetGroup);if(group?.collapsed)to=direction>0?board.pageGroupIds.lastIndexOf(targetGroup):board.pageGroupIds.indexOf(targetGroup);else board.pageGroupIds[from]=targetGroup}
 const order=board.pages.map((_,i)=>i).filter(i=>i!==from);order.splice(to,0,from);return {indexes:reorderLayoutPhases(board,order,indexes),at:to};
}
function moveLayoutPhaseToGroup(board,from,groupId,position,targetHeading,indexes){
 const moving=board.pages[from];if(!moving)return null;board.pageGroupIds[from]=groupId;
 const at=Math.max(0,Math.min(board.pages.length-1,position-(from<position?1:0)));
 for(const empty of board.phaseGroups.filter(g=>!board.pageGroupIds.includes(g.id))){let slot=Number.isInteger(empty.position)?empty.position:board.pages.length;if(from<slot)slot--;if(at<slot||(at===slot&&groupId===null&&targetHeading===empty.id))slot++;empty.position=slot}
 const order=board.pages.map((_,i)=>i).filter(i=>i!==from);order.splice(at,0,from);const group=board.phaseGroups.find(g=>g.id===groupId);if(group)group.collapsed=false;
 return {indexes:reorderLayoutPhases(board,order,indexes),page:moving};
}
function moveLayoutPhaseGroup(board,movingGroup,groupId,position,beforeEmpty,indexes){
 const group=board.phaseGroups.find(item=>item.id===movingGroup);if(!group||groupId===movingGroup)return null;
 const moving=[],remaining=[];board.pages.forEach((_,i)=>(board.pageGroupIds[i]===movingGroup?moving:remaining).push(i));
 const at=remaining.filter(i=>i<position).length,order=remaining.slice();order.splice(at,0,...moving);
 for(const item of board.phaseGroups){if(!board.pageGroupIds.includes(item.id)){const slot=item.position??board.pages.length,boundary=remaining.filter(i=>i<slot).length;item.position=boundary+(at<boundary||(at===boundary&&item.id===beforeEmpty)?moving.length:0)}}
 group.position=at;if(!moving.length){const target=board.phaseGroups.find(item=>item.id===groupId);board.phaseGroups=board.phaseGroups.filter(item=>item!==group);const index=target?board.phaseGroups.indexOf(target):board.phaseGroups.length;board.phaseGroups.splice(index<0?board.phaseGroups.length:index,0,group)}
 return {indexes:reorderLayoutPhases(board,order,indexes)};
}
function planLayerBlockMove(page,from,to,after=false){
 const blocks=layerBlocksForOrder(page.slice().reverse()),source=blocks.find(b=>b.some(o=>o.id===from)),target=blocks.find(b=>b.some(o=>o.id===to));if(!source||!target||source===target)return null;
 const next=blocks.filter(b=>b!==source);next.splice(next.indexOf(target)+(after?1:0),0,source);const ordered=next.flat().reverse();return ordered.every((o,i)=>o===page[i])?null:{ordered,ids:source.map(o=>o.id)};
}
function planGroupMemberOrder(page,groupId,front){const back=front.slice().reverse();let index=0;const ordered=page.map(o=>o.objectGroupId===groupId?back[index++]:o);return ordered.every((o,i)=>o===page[i])?null:ordered}
function layoutObjectGroupIds(page,id){const item=page.find(o=>o.id===id);return item?.objectGroupId?page.filter(o=>o.objectGroupId===item.objectGroupId).map(o=>o.id):[id]}
function expandLayoutObjectGroups(page,ids){
 if(!ids.length)return [];if(ids.length===1)return [...new Set(layoutObjectGroupIds(page,ids[0]))];
 const objects=new Map(),groups=new Map();for(const item of page){if(!objects.has(item.id))objects.set(item.id,item);if(item.objectGroupId){if(!groups.has(item.objectGroupId))groups.set(item.objectGroupId,[]);groups.get(item.objectGroupId).push(item.id)}}
 const result=new Set(),expanded=new Set();for(const id of ids){const group=objects.get(id)?.objectGroupId;if(group){if(expanded.has(group))continue;expanded.add(group);for(const member of groups.get(group))result.add(member)}else result.add(id)}return [...result];
}
function objectGroupName(items){return items.find(o=>typeof o.objectGroupName==='string'&&o.objectGroupName.trim())?.objectGroupName||'グループ'}
function layoutIndividualGroupSelectionActive(board,page,selection,ids){
 if(!selection||selection.board!==board||selection.page!==page||!ids.length||!ids.includes(selection.id))return false;
 if(ids.length===1)return page.some(item=>item.id===selection.id&&!!item.objectGroupId);
 const groups=new Map();for(const item of page){if(!item.objectGroupId)continue;if(!groups.has(item.objectGroupId))groups.set(item.objectGroupId,new Set());groups.get(item.objectGroupId).add(item.id)}
 return page.some(item=>item.id===selection.id&&item.objectGroupId&&ids.every(id=>groups.get(item.objectGroupId).has(id)));
}
function selectedLayoutObjectGroup(page,ids,individual=false){if(individual)return [];const items=page.filter(o=>ids.includes(o.id));return items.length>1&&items[0].objectGroupId&&items.every(o=>o.objectGroupId===items[0].objectGroupId)&&layoutObjectGroupIds(page,items[0].id).length===items.length?items:[]}
function planLayoutGroupMemberMove(page,from,to,after=false){
 const source=page.find(o=>o.id===from),target=page.find(o=>o.id===to);if(!source?.objectGroupId||source.objectGroupId!==target?.objectGroupId||from===to)return null;
 const front=page.filter(o=>o.objectGroupId===source.objectGroupId).reverse().filter(o=>o.id!==from);front.splice(front.findIndex(o=>o.id===to)+(after?1:0),0,source);
 const ordered=planGroupMemberOrder(page,source.objectGroupId,front);return ordered?{ordered,individualId:from}:null;
}
function planLayoutLayerPriority(page,ids,action,individualId=null){
 if(!['top','bottom','up','down'].includes(action))return null;
 if(individualId&&ids.length===1&&ids[0]===individualId){
  const item=page.find(o=>o.id===individualId);if(!item?.objectGroupId)return null;
  const front=page.filter(o=>o.objectGroupId===item.objectGroupId).reverse(),index=front.indexOf(item);front.splice(index,1);
  const at=action==='top'?0:action==='bottom'?front.length:action==='up'?Math.max(0,index-1):Math.min(front.length,index+1);front.splice(at,0,item);
  const ordered=planGroupMemberOrder(page,item.objectGroupId,front);return ordered?{ordered,individualId}:null;
 }
 const selectedSet=new Set(expandLayoutObjectGroups(page,ids)),blocks=layerBlocksForOrder(page.slice().reverse()),moving=b=>b.some(o=>selectedSet.has(o.id));let next=blocks.slice();
 if(action==='top')next=[...blocks.filter(moving),...blocks.filter(b=>!moving(b))];
 else if(action==='bottom')next=[...blocks.filter(b=>!moving(b)),...blocks.filter(moving)];
 else if(action==='up'){for(let i=1;i<next.length;i++)if(moving(next[i])&&!moving(next[i-1]))[next[i-1],next[i]]=[next[i],next[i-1]]}
 else if(action==='down'){for(let i=next.length-2;i>=0;i--)if(moving(next[i])&&!moving(next[i+1]))[next[i],next[i+1]]=[next[i+1],next[i]]}
 const ordered=next.flat().reverse();return ordered.every((o,i)=>o===page[i])?null:{ordered,ids:[...selectedSet]};
}
function planLayoutMembership(page,id,groupId,targetId,after=false){
 const source=page.find(o=>o.id===id),members=groupId?page.filter(o=>o.objectGroupId===groupId):[];if(!source||id===targetId||(groupId&&!members.length))return null;
 const front=page.slice().reverse().filter(o=>o.id!==id),copy={...source};
 if(members.some(o=>o.sequenceUnified)){copy.sequenceUnified=true;copy.sequenceGroupId=members.find(o=>o.sequenceGroupId).sequenceGroupId}
 if(groupId){copy.objectGroupId=groupId;copy.objectGroupName=objectGroupName(members)}else{delete copy.objectGroupId;delete copy.objectGroupName}
 let at=targetId?front.findIndex(o=>o.id===targetId):front.length;if(groupId&&!targetId)at=front.findIndex(o=>o.objectGroupId===groupId);if(at<0)at=front.length;if(targetId&&after)at++;
 front.splice(at,0,copy);const ordered=front.reverse(),same=ordered.every((o,i)=>o.id===page[i].id&&o.objectGroupId===page[i].objectGroupId);
 return {ordered:same?null:ordered,source,members,id,groupId};
}
function planLayoutMembershipDrop(page,{id,targetId,memberDrag,memberRow,inside,wholeGroup,after}){
 const source=page.find(item=>item.id===id),target=targetId&&page.find(item=>item.id===targetId);if(!source)return null;
 if(target?.objectGroupId&&(inside||memberRow&&!wholeGroup))return {kind:'membership',id,groupId:target.objectGroupId,targetId:memberRow?target.id:null,after};
 if(memberDrag){const block=target?.objectGroupId?layerBlocksForOrder(page.slice().reverse()).find(items=>items.includes(target)):null;const boundary=block?.filter(item=>item.id!==id),anchor=boundary?.length?(after?boundary.at(-1):boundary[0]).id:target?.id;return {kind:'membership',id,groupId:null,targetId:anchor||null,after}}
 return target?{kind:'block',from:id,to:target.id,after}:null;
}
function planLayoutObjectDeletion(page,ids){const deleting=new Set(ids),ordered=page.filter(item=>!deleting.has(item.id));return ordered.length===page.length?null:ordered}
function restoreLayoutBoard(snapshot,previous){
 const board=JSON.parse(JSON.stringify(snapshot));board.title=previous.title;if(Array.isArray(previous.sequencePlaylist))board.sequencePlaylist=previous.sequencePlaylist.slice();else delete board.sequencePlaylist;return board;
}
function planRestoredLayoutSelection(page,ids,selected,wasIndividual){const available=new Set(page.map(item=>item.id)),indexes=ids.filter(id=>available.has(id));const active=indexes.includes(selected)?selected:indexes.at(-1)||null;return {ids:indexes,selected:active,individual:wasIndividual&&active?active:null}}
function newLayoutContent(title){return {title,pageMasterIds:['initial'],layout:'square',boardShape:'square',pageBoardShapes:['square'],layoutColor:'#ffffff',fieldBackgroundColor:'#17212c',pageFieldBackgroundColors:['#17212c'],pageFieldImageIds:[''],pageFieldImageTints:[{color:'#000000',strength:0}],pageFieldSizes:[{width:538,height:538}],pageColors:['#ffffff'],pages:[[]],pageNames:['新規フェーズ'],pageNotes:[''],page:0}}
function moveLayoutContent(boards,from,to,after){if(from===to||!boards[from]||!boards[to])return false;const target=boards[to],moving=boards[from];boards.splice(from,1);boards.splice(boards.indexOf(target)+(after?1:0),0,moving);return true}
function setLayoutObjectGrouping(items,groupId,name='グループ'){for(const item of items){if(groupId){item.objectGroupId=groupId;item.objectGroupName=name}else{delete item.objectGroupId;delete item.objectGroupName}}}
function planClipboardCopies(sources,samePage,makeId=createObjectId){const copies=sources.map(source=>{const copy=JSON.parse(JSON.stringify(source));copy.id=makeId();if(samePage){copy.x=Math.max(0,Math.min(100,copy.x+2));copy.y=Math.max(0,Math.min(100,copy.y+2))}return copy});remapObjectConnections(copies,sources);remapCopiedObjectGroups(copies,makeId);return copies}
function cloneLayoutObjects(sources,makeId=createObjectId){const copies=cloneConnectedObjects(sources,makeId);remapCopiedObjectGroups(copies,makeId);return copies}
function planLayoutObjectDuplicate(page,ids,makeId=createObjectId){return cloneLayoutObjects(page.filter(item=>ids.includes(item.id)),makeId)}
function planLayoutClipboardSnapshot(page,ids){const selectedSet=new Set(expandLayoutObjectGroups(page,ids));return page.filter(item=>selectedSet.has(item.id)).map(item=>JSON.parse(JSON.stringify(item)))}
function layerBlocksForOrder(front){
 const groups=new Map();for(const item of front)if(item.objectGroupId){if(!groups.has(item.objectGroupId))groups.set(item.objectGroupId,[]);groups.get(item.objectGroupId).push(item)}
 const seen=new Set(),blocks=[];for(const item of front){if(!item.objectGroupId){blocks.push([item]);continue}if(seen.has(item.objectGroupId))continue;seen.add(item.objectGroupId);blocks.push(groups.get(item.objectGroupId))}return blocks;
}

function normalizeObjectGroups(board){for(const page of board.pages){const compact=layerBlocksForOrder(page.slice().reverse()).flat().reverse();if(compact.some((o,i)=>o!==page[i]))page.splice(0,page.length,...compact);}}

function fieldGuideReference(board,index){const shape=board.pageBoardShapes?.[index]||board.boardShape,size=board.pageFieldSizes?.[index]||{width:shape==='portrait'?320:538,height:shape==='landscape'?320:538};return {width:size.width,height:size.height,shape:shape==='circle'?'circle':shape==='image4'?'image4':'rect'}}
function fieldGuides(board,index){
 const value=board.pageFieldGuides?.[index]||{},integer=(key,fallback,min,max)=>Number.isFinite(value[key])?Math.max(min,Math.min(max,Math.round(value[key]))):fallback;
 const shapes=[],ids=new Set();
 for(const item of (Array.isArray(value.shapes)?value.shapes:[]).slice(0,500)){
  if(!item||!['line','circle','rect','triangle','diamond'].includes(item.type)||!['x','y','width','height','rotation'].every(key=>Number.isFinite(item[key])))continue;
  const id=typeof item.id==='string'&&/^[\w-]{1,80}$/.test(item.id)?item.id:'guide-'+shapes.length;if(ids.has(id))continue;ids.add(id);
  shapes.push({...(item.appearance&&/^#[0-9a-f]{6}$/i.test(item.appearance.color)&&Number.isFinite(item.appearance.opacity)?{appearance:{color:item.appearance.color.toLowerCase(),opacity:Math.max(0,Math.min(100,Math.round(item.appearance.opacity)))}}:{}),id,type:item.type,x:Math.max(0,Math.min(640,item.x)),y:Math.max(0,Math.min(640,item.y)),width:Math.max(1,Math.min(1280,item.width)),height:Math.max(1,Math.min(1280,item.height)),rotation:((item.rotation%360)+360)%360,...(item.type!=='line'&&(item.fill===true||item.fill==='solid')?{fill:item.fill}:{}),...(typeof item.objectGroupId==='string'&&/^[\w-]{1,80}$/.test(item.objectGroupId)?{objectGroupId:item.objectGroupId}:{})});
 }
 const groupCounts=new Map();for(const item of shapes)if(item.objectGroupId)groupCounts.set(item.objectGroupId,(groupCounts.get(item.objectGroupId)||0)+1);for(const item of shapes)if(item.objectGroupId&&groupCounts.get(item.objectGroupId)<2)delete item.objectGroupId;
 const source=value.reference&&typeof value.reference==='object'?value.reference:value.circles||value.rays||shapes.length?fieldGuideReference(board,index):null;
 const reference=source?{width:Number.isFinite(source.width)?Math.max(64,Math.min(960,source.width)):538,height:Number.isFinite(source.height)?Math.max(64,Math.min(960,source.height)):538,shape:['circle','image4'].includes(source.shape)?source.shape:'rect'}:null;
 return {...(['field','circle'].includes(value.rayMode)?{rayMode:value.rayMode,fieldRayLength:integer('fieldRayLength',100,0,100),circleRayLength:integer('circleRayLength',100,0,3200)}:{}),reference,circles:value.circles===true,outerRing:value.outerRing!==false,rays:value.rays===true,rings:integer('rings',3,2,12),ringScale:integer('ringScale',100,1,200),sectors:integer('sectors',8,2,32),rayLength:integer('rayLength',100,0,100),rayBoundary:value.rayBoundary==='circle'?'circle':'field',rayScale:Number.isFinite(value.rayScale)?Math.max(0,Math.min(32,value.rayScale)):null,rotation:integer('rotation',0,0,359),color:/^#[0-9a-f]{6}$/i.test(value.color)?value.color:'#ffffff',opacity:integer('opacity',50,0,100),shapes};
}

function fieldImageTint(board,index){const value=board.pageFieldImageTints?.[index];return {color:/^#[0-9a-f]{6}$/i.test(value?.color)?value.color:"#000000",strength:typeof value?.strength==="number"&&Number.isFinite(value.strength)?Math.max(0,Math.min(100,value.strength)):0}}

function remapObjectConnections(copies,sources){
 const ids=new Map(sources.map((source,i)=>[typeof source==='string'?source:source.id,copies[i].id]));
 for(const copy of copies)if(copy.followTargetId){const target=ids.get(copy.followTargetId);if(target)copy.followTargetId=target;else delete copy.followTargetId}
 for(const copy of copies)if(copy.lineConnections){for(const edge of ['start','end']){const target=ids.get(copy.lineConnections[edge]);if(target)copy.lineConnections[edge]=target;else delete copy.lineConnections[edge]}if(!Object.keys(copy.lineConnections).length)delete copy.lineConnections}
 return copies;
}
function cloneConnectedObjects(sources,makeId=createObjectId){const copies=remapObjectConnections(sources.map(source=>({...JSON.parse(JSON.stringify(source)),id:makeId()})),sources),groups=new Map();for(const item of copies)if(item.sequenceGroupId){if(!groups.has(item.sequenceGroupId))groups.set(item.sequenceGroupId,'unified-'+makeId());item.sequenceGroupId=groups.get(item.sequenceGroupId)}return copies}

function remapCopiedObjectGroups(items,makeId=createObjectId){const groups=new Map(),sequences=new Map();for(const item of items){if(!item.objectGroupId)continue;if(!groups.has(item.objectGroupId))groups.set(item.objectGroupId,makeId());item.objectGroupId=groups.get(item.objectGroupId);if(item.sequenceGroupId){if(!sequences.has(item.sequenceGroupId))sequences.set(item.sequenceGroupId,'unified-'+makeId());item.sequenceGroupId=sequences.get(item.sequenceGroupId)}}return items}

function normalizePhaseGroups(board,makeId=createObjectId){
 const sequenceIds=new Set();board.pageSequenceIds=board.pages.map((_,i)=>{let id=board.pageSequenceIds?.[i];if(typeof id!=='string'||!id.startsWith('seq-')||sequenceIds.has(id))id='seq-'+makeId();sequenceIds.add(id);return id});
 if(!Array.isArray(board.phaseGroups))board.phaseGroups=[];
 const ids=new Set();board.phaseGroups=board.phaseGroups.filter(group=>group&&typeof group.id==='string'&&!ids.has(group.id)&&ids.add(group.id)).map(group=>({...group,name:String(group.name||'新規グループ'),note:String(group.note||''),collapsed:!!group.collapsed}));
 board.pageGroupIds=board.pages.map((_,i)=>ids.has(board.pageGroupIds?.[i])?board.pageGroupIds[i]:null);
 if(!ids.has(board.activePhaseGroup))board.activePhaseGroup=null;
}

function normalizeLayoutFields(data,makeId=createObjectId){normalizeObjectGroups(data);normalizePhaseGroups(data,makeId);data.pageFieldImageTints=data.pages.map((_,i)=>fieldImageTint(data,i));delete data.pageFieldImageOpacities;data.pageNotes=data.pages.map((_,i)=>typeof data.pageNotes?.[i]==='string'?data.pageNotes[i]:'');let defaults=['メイン','サブ','予備','前半','後半','処理','戻し','練習'];if(!/^#[0-9a-f]{6}$/i.test(data.layoutColor||''))data.layoutColor='#17212c';if(!Array.isArray(data.pageColors))data.pageColors=[];data.pageColors=data.pages.map((_,i)=>/^#[0-9a-f]{6}$/i.test(data.pageColors[i]||'')?data.pageColors[i]:data.layoutColor);if(!Array.isArray(data.pageBoardShapes))data.pageBoardShapes=[];let legacyShape=['none','square','landscape','portrait','circle','image','image4'].includes(data.boardShape)?data.boardShape:'square';data.pageBoardShapes=data.pages.map((_,i)=>['none','square','landscape','portrait','circle','image','image4'].includes(data.pageBoardShapes[i])?data.pageBoardShapes[i]:legacyShape);if(!Array.isArray(data.pageFieldSizes))data.pageFieldSizes=[];data.pageFieldSizes=data.pages.map((_,i)=>{let size=data.pageFieldSizes[i]||{},shape=data.pageBoardShapes[i],width=Math.max(shape==='image4'?32:64,Math.min(['image','image4'].includes(shape)?960:640,Number(size.width)||(shape==='portrait'?320:538))),height=Math.max(shape==='image4'?32:64,Math.min(['image','image4'].includes(shape)?960:640,Number(size.height)||(shape==='landscape'?320:538)));if(shape==='landscape'&&width<=height){width=538;height=320}else if(shape==='portrait'&&height<=width){width=320;height=538}return{width,height}});data.pageFieldGuides=data.pages.map((_,i)=>fieldGuides(data,i));if(!Array.isArray(data.pageFieldBackgroundColors))data.pageFieldBackgroundColors=[];let legacyFieldBackground=/^#[0-9a-f]{6}$/i.test(data.fieldBackgroundColor||'')?data.fieldBackgroundColor:'#17212c';data.pageFieldBackgroundColors=data.pages.map((_,i)=>/^#[0-9a-f]{6}$/i.test(data.pageFieldBackgroundColors[i]||'')?data.pageFieldBackgroundColors[i]:legacyFieldBackground);if(!Array.isArray(data.pageNames))data.pageNames=[];data.pageNames=data.pages.map((_,i)=>typeof data.pageNames[i]==='string'&&data.pageNames[i].trim()?data.pageNames[i].trim():defaults[i]||'新規フェーズ');data.pages.forEach(p=>p.forEach(o=>{if(o.type==='icon'&&/^ヒーラ[12]$/.test(o.iconName||''))o.iconName=o.iconName.replace('ヒーラ','ヒーラー');if(o.type==='icon'&&o.iconName==='塔ふみ1')o.iconName='塔踏み1';if(o.type==='icon'&&typeof o.src==='string')o.src=o.src.replace('assets/field-marker/','assets/field-marker-transparent/')}))}

function nextCopiedPhaseName(name,names){
 const base=(String(name||'フェーズ').replace(/(?:[\s　]+コピー|[\s　]*[（(][0-9]+[）)])+$/u,'').trim()||'フェーズ');
 let number=2;
 for(const existing of names){const match=String(existing).match(/^(.*?)[（(]([0-9]+)[）)]$/u);if(match&&match[1].trim()===base){const used=Number(match[2]);if(Number.isSafeInteger(used)&&used>=2)number=Math.max(number,used+1)}}
 let candidate=base+'（'+number+'）';while(names.includes(candidate)){number++;candidate=base+'（'+number+'）'}return candidate
}

function bossDefaultColor(name){return {'大ボス':'#6b247d','中ボス':'#235b9c','小ボス':'#c8202d'}[name]||'#6b247d'}
const tetherDefaultColors={'tether-near':'#ff626b','tether-far':'#c52bff'};
function normalizeLayoutObjectBasics(o){if(hasAdditionalOpacity(o)&&!o.additionalOpacityInitialized){o.opacity=100;o.additionalOpacityInitialized=true}if(o.type==='targetcircle'){o.width=integerTargetCircleSize(o.width);o.height=integerTargetCircleSize(o.height)}if(o.type==='icon'&&o.iconName==='中ボス'&&o.src!=='assets/enemies/mid-boss.svg'){o.iconName='大ボス';o.src='assets/enemies/mini-boss.svg'}if(isBossObject(o)&&!o.bossColorInitialized){o.color=bossDefaultColor(o.iconName);o.bossColorInitialized=true}if(o.type==='icon'&&['大ボス','中ボス','小ボス'].includes(o.iconName)&&!o.bossOpacityInitialized){o.opacity=100;o.bossOpacityInitialized=true}if(o.type==='icon'&&o.iconName==='AoE 円範囲'&&!o.aoeOpacityInitialized){o.opacity=100;o.aoeOpacityInitialized=true}if(o.type==='icon'&&['距離減衰','フレア','強攻撃','ロックオン青','ターゲット青','ロックオン赤','ロックオン緑','ロックオン紫','ダイブボム','ターゲット赤','ターゲット紫'].includes(o.iconName)&&o.src==='assets/aoe/flare.png')o.src='assets/aoe/flare.svg';if(['stack','linestack'].includes(o.type)){o.width=integerTargetCircleSize(o.width);o.height=integerTargetCircleSize(o.height)}}
function normalizeLayoutVisibleObject(o,legacyRoleCounts){if(o.type==='icon'&&!o.iconBadge&&Object.hasOwn(legacyRoleCounts,o.iconName)){let n=++legacyRoleCounts[o.iconName],max=o.iconName==='DPSRole'?4:2;if(n<=max){o.iconBadge=String(n);o.iconName=(o.iconName==='TankRole'?'タンク':o.iconName==='HealerRole'?'ヒーラー':'DPS')+n}}if(Object.hasOwn(tetherNames,o.lineStyle)&&(!o.color||o.color==='#f39c12')&&!o.tetherColorInitialized){o.color=tetherDefaultColors[o.lineStyle];o.tetherColorInitialized=true}if(['circle','donut','aoe','line','gaze','segment','buff','debuff'].includes(o.type)){o.width=o.width||o.size||(o.type==='line'?100:o.type==='gaze'?48:o.type==='segment'?100:110);o.height=o.height||o.size||(o.type==='line'?200:o.type==='gaze'?31:o.type==='segment'?4:110);o.opacity=Number.isFinite(o.opacity)?o.opacity:50;o.gradient=!!o.gradient;o.fillType=['solid','gradient-down','gradient-up','gradient-right-to-left','gradient-left-to-right','gradient-center-vertical','gradient-center-horizontal','gradient-radial','gradient-vertical-center','gradient-horizontal-center','gradient-radial-in'].includes(o.fillType)?o.fillType:(o.gradient?'gradient-down':'solid');o.gradient=o.fillType.startsWith('gradient');o.rotation=Number(o.rotation)||0}}
function normalizeLayoutPageObjects(page){
 const counts={TankRole:0,HealerRole:0,DPSRole:0},hiddenCounts={...counts};
 // Hidden legacy objects receive editable defaults at preparation.
 // Their role numbering must not consume the visible objects' numbering.
 for(const o of page){normalizeLayoutObjectBasics(o);normalizeLayoutVisibleObject(o,o.visible===false?hiddenCounts:counts)}
}

function createObjectId(){
 if(typeof crypto.randomUUID==='function')return crypto.randomUUID();
 const bytes=crypto.getRandomValues(new Uint8Array(16));
 bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
 const hex=Array.from(bytes,byte=>byte.toString(16).padStart(2,'0')).join('');
 return hex.slice(0,8)+'-'+hex.slice(8,12)+'-'+hex.slice(12,16)+'-'+hex.slice(16,20)+'-'+hex.slice(20);
}

function prepareCanvasSnapshotPage(page){const snapshot=JSON.parse(JSON.stringify(page));normalizeLayoutPageObjects(snapshot);reconcileObjectConnections(snapshot,null,{rebuild:true});return snapshot}

function preparePresetHistoryEntry(before,after,customLabel=null){
 if(before===after)return null;
 const a=JSON.parse(before),b=JSON.parse(after);
 const label=customLabel||(b.length>a.length?'登録':b.length<a.length?'削除':a.some((item,index)=>item.id!==b[index]?.id)?'並べ替え':'名前変更');
 return {before,after,label};
}
function planPresetReorder(presets,id,targetId,after=false){
 if(id===targetId)return null;
 const next=presets.slice(),from=next.findIndex(item=>item.id===id);
 if(from<0)return null;
 const [item]=next.splice(from,1),at=next.findIndex(item=>item.id===targetId);
 if(at<0)return null;
 next.splice(at+(after?1:0),0,item);
 return next;
}
function preparePresetRecord(id,name,items){
 for(const item of items){
  item.locked=false;
  if(!item.svgPreset){item.objectGroupId=id;item.objectGroupName=name}
  else{delete item.objectGroupId;delete item.objectGroupName}
  delete item.objectGroupRotationOwner;delete item.objectGroupPlacementRotation;delete item.objectGroupOrientationRotation;
 }
 return {id,name,items};
}
function planPresetPlacement(preset,x,y,makeId=createObjectId){
 const items=cloneConnectedObjects(preset.items,makeId);
 const cx=(Math.min(...items.map(o=>o.x))+Math.max(...items.map(o=>o.x)))/2,cy=(Math.min(...items.map(o=>o.y))+Math.max(...items.map(o=>o.y)))/2;
 for(const item of items){
  item.x+=x-cx;item.y+=y-cy;
  if(item.objectGroupId)item.objectGroupName=preset.name;
  if(item.svgPreset)item.svgPresetName=preset.name;
 }
 return remapCopiedObjectGroups(items,makeId);
}

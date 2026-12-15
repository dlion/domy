import {rememberOrigin} from './tab-origin.js';
import {earliestReminderMinute,localDateParts,parseReminderDate,reminderKey,reminderTargets,requiresSnoozeConfirmation,saveReminder} from './reminders.js';
import {collectionColor,collectionColors as colors,colorHex,inheritsColor,isCustomColor as customColor} from './collection-colors.js';
import {accentPalette} from './contrast.js';
import {importBookmarks,bookmarkHtml} from './bookmark-files.js';
import {hierarchy,setParent,trashBranch,restoreBranch,moveSibling} from './hierarchy.js';
import {access,onUpdate} from './db.js';
import {collection,makeCard,validate,matches,web,tabTags,byUrl,moveDestinations,moveCards,reorderCard,markCompleted,normalizeWorkspace,completionMonth,undoCompletion,updateLink} from './model.js';
import {el,btn,select,input,notify,ask} from './ui.js';
const $=s=>document.querySelector(s);
const names={home:'Collections',starred:'Starred',completed:'Completed',reminders:'Reminders',dups:'Duplicates',trash:'Trash'};
let state,page='home',query='',color='',tag='',fileMode,tabs=[],chosen=new Set();
let selecting=false, focusedCollection='', searchScope='tabs';
let tree;
let selectedMonth='';
const completedByRef=new Map(), completedByUrl=new Map();
const collectionCopies=new Map();
let activeReminders=new Map();
const reminderDate=new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'});
const getReminder=(kind,targetId)=>{
  const reminder=activeReminders.get(reminderKey(kind,targetId));
  return reminder?.dueAt>Date.now()?reminder:null;
};
let expiryTimer;
const observedDue=new Set();
let observedInitialReminders=false;
function refreshReminderClock(){
  clearTimeout(expiryTimer);
  const now=Date.now(), targets=reminderTargets(state.collections);
  const due=state.reminders.filter(r=>r.dueAt<=now&&targets.has(reminderKey(r.kind,r.targetId)));
  const newDue=due.filter(r=>!observedDue.has(r.id));
  observedDue.clear();
  for(const reminder of due)observedDue.add(reminder.id);
  if(observedInitialReminders&&newDue.length)
    notify(newDue.length===1?'A reminder is overdue. Open Reminders to review it.':newDue.length+' reminders are overdue.');
  observedInitialReminders=true;
  const upcoming=state.reminders.filter(r=>r.dueAt>now&&targets.has(reminderKey(r.kind,r.targetId)));
  if(upcoming.length){
    const next=upcoming.reduce((time,r)=>Math.min(time,r.dueAt),Infinity);
    expiryTimer=setTimeout(()=>{render();syncReminderWorker()},Math.min(next-now+5,2147483647));
  }
  return due.length;
}
const locate=(s,id)=>s.collections.find(c=>c.id===id);
const owner=(s,id)=>s.collections.find(c=>c.cards.some(x=>x.id===id));
const count=s=>s.collections.reduce((n,c)=>n+c.cards.length,0);
const domain=url=>{try{return new URL(url).hostname||url}catch{return url}};
const bar=(...nodes)=>{const b=el('div','','bar');b.append(...nodes);return b};
const requireValue=(v,msg)=>{if(!v)throw Error(msg);return v};
async function change(fn){
  state=await access(fn);render();
  syncReminderWorker();
}
function syncReminderWorker(){
  chrome.runtime.sendMessage({type:'sync-reminders'}).catch(error=>console.warn('DOMY reminder service unavailable',error));
}
async function refresh(){state=await access();render()}
function nav(p){selectedMonth='';filterFolds.clear();focusedCollection='';page=p;selecting=false;query='';tag='';color='';chosen.clear();render()}
function pick(options,value,label,fn){
  const n=select(options,value);n.setAttribute('aria-label',label);n.title=label;n.onchange=()=>Promise.resolve(fn(n.value)).catch(e=>notify(e.message));return n;
}
async function destination(title,groups=state.collections,accent=null,description=null){
  if(accent)applyTint($('#editor'),accent,'--dialog-tint');
  const allowed=new Set(groups.map(c=>c.id));
  groups=tree.ordered.filter(c=>allowed.has(c.id));
  const sel=select([...groups.map(c=>[c.id,tree.path(c)]),['new','＋ New collection']],groups.find(c=>c.id===state.recent)?.id||groups[0]?.id||'new');
  sel.className='destination-picker';sel.setAttribute('aria-label','Destination collection');
  const name=input('New collection name');const update=()=>{name.hidden=sel.value!=='new';name.required=!name.hidden};sel.onchange=update;update();
  if(!await ask(title,...(description?[el('p',description)]:[]),sel,name))return;
  return s=>{
    const c=sel.value==='new'?collection(requireValue(name.value.trim(),'Enter a collection name.')):requireValue(locate(s,sel.value),'Collection was removed.');
    if(sel.value==='new')s.collections.push(c);s.recent=c.id;return c;
  };
}
async function saveTabs(items,close=false,target=null,tags=[]){
  if(!items.length)return notify('No web pages to save.');
  const quantity=items.length===1?'1 tab':items.length+' tabs';
  const dest=target?s=>requireValue(locate(s,target),'Collection was removed.'):await destination(close?'Save links and close tabs?':'Save '+quantity,state.collections,null,close?'Saves links from '+(windowNames.get(items[0].windowId)||'the selected window')+', then closes saved unpinned tabs. At least one tab remains open.':null);if(!dest)return;
  let added=0;
  await change(s=>{const c=dest(s);c.collapsed=false;s.recent=c.id;const urls=new Set(c.cards.map(x=>x.url));for(const t of items){if(!urls.has(t.url)){urls.add(t.url);c.cards.push({...makeCard(t.url,t.title,'',t.favIconUrl),tags:[...tags]});added++}}c.modified=Date.now()});
  let closed=0;
  if(close)for(const t of items.filter(t=>!t.pinned)){
    const current=await chrome.tabs.get(t.id).catch(()=>null);
    if(current?.url===t.url&&!current.pendingUrl&&!current.pinned&&current.windowId===t.windowId){
      const remaining=await chrome.tabs.query({windowId:t.windowId}).catch(()=>[]);
      if(remaining.length<=1)continue;
      try{await chrome.tabs.remove(t.id);closed++}catch(error){if(await chrome.tabs.get(t.id).catch(()=>null))throw error}}
  }
  notify('Saved '+added+' · already saved '+(items.length-added)+(close?' · closed '+closed:''));
}
async function move(ids){
  const candidates=moveDestinations(state.collections,ids);
  const sources=state.collections.filter(c=>c.cards.some(x=>ids.has(x.id)));
  const dest=await destination('Move to collection',candidates,sources.length===1?tint(sources[0]):null);if(!dest)return;
  let result,target;
  await change(s=>{target=dest(s);result=moveCards(s,ids,target);chosen.clear();selecting=false});
  if(result.moved&&!candidates.some(c=>c.id===target.id))await jump(target.id);
  notify(result.moved+' moved'+(result.skipped?' · '+result.skipped+' already saved in destination':''));
}
async function finishLinks(ids){
  let added;
  await change(s=>{added=markCompleted(s,ids)});
  notify(added===0?'Already completed':added===1?'Marked as done':added+' links marked as done');
}
async function trashCollection(id){
  const group=locate(state,id);
  if(!group)return;
  const children=tree.children.get(id)||[];
  const description='Move “'+tree.path(group)+'” and its links'+(children.length?' and subcollections':'')+' to Trash? You can restore it later.';
  if(await ask('Move collection to Trash?',el('p',description)))await change(s=>trashBranch(s,id));
}
async function discard(ids){
  await change(s=>{
    const locations=hierarchy(s.collections);
    for(const c of s.collections)c.cards=c.cards.filter((card,index)=>{
      if(!ids.has(card.id))return true;
      s.trash.push({kind:'card',value:card,parent:c.id,parentName:c.name,sourcePath:locations.path(c),index});
      c.modified=Date.now();
      return false;
    });
    chosen.clear();
  });
}
async function restoreItem(id){await change(s=>{
  const i=s.trash.findIndex(t=>t.value.id===id);if(i<0)return;
  const t=s.trash[i];if(t.kind==='group')restoreBranch(s,t);
  else{let c=locate(s,t.parent);if(!c){const j=s.trash.findIndex(x=>x.kind==='group'&&(x.value.id===t.parent||x.children?.some(child=>child.value.id===t.parent)));
    if(j>=0){const g=s.trash[j];restoreBranch(s,g);c=locate(s,t.parent)}else{c=collection(t.parentName||'Recovered');c.id=t.parent;s.collections.push(c)}}if(c.cards.some(x=>x.url===t.value.url))throw Error('This URL is already in the collection.');c.cards.splice(t.index,0,t.value)}
  s.trash=s.trash.filter(x=>x.value.id!==id);
})}
async function openCards(items){
  const valid=items.filter(x=>web(x.url));if(!valid.length)return notify('No web links to open.');
  if(valid.length>12&&!await ask('Open '+valid.length+' tabs?',el('p','These pages will open in this window.')))return;
  const active=(await chrome.tabs.query({active:true,currentWindow:true}))[0];
  for (const [i,card] of valid.entries()) {
    const tab = await chrome.tabs.create({url:card.url,active:valid.length===1,index:active.index+i+1});
    if (!('ref' in card)) await rememberOrigin(tab.id,card.id);
  }
}
const iconPaths={
 home:'M2 5h5l1-2h6v10H2z',
 subcollection:'M2 5h5l1-2h6v10H2z M8 6.5v5 M5.5 9h5',
 dups:'M6 5h8v9H6z M3 11H2V2h9v1',
 trash:'M2 4h12 M6 4V2h4v2 M4 4l1 10h6l1-10 M7 6v5 M9 6v5',
 starred:'M8 1.5l2 4.1 4.5.7-3.2 3.2.7 4.5-4-2.1-4 2.1.7-4.5-3.2-3.2 4.5-.7z',
 reminders:'M11.5 6a3.5 3.5 0 0 0-7 0v3c0 .9-.6 1.6-1.6 2.5h10.2c-1-.9-1.6-1.6-1.6-2.5z M6.5 13.4a1.6 1.6 0 0 0 3 0 M8 1.4v1.1',
 completed:'M8 1.5a6.5 6.5 0 1 1 0 13 6.5 6.5 0 1 1 0-13z M4.7 8.2l2.2 2.2 4.4-4.6'
};
function glyph(name,filled=false){
  const ns='http://www.w3.org/2000/svg';
  const svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
  svg.setAttribute('viewBox','0 0 16 16');svg.setAttribute('width','15');svg.setAttribute('height','15');
  svg.setAttribute('aria-hidden','true');
  path.setAttribute('d',iconPaths[name]);path.setAttribute('stroke-linejoin','round');path.setAttribute('stroke','currentColor');
  path.setAttribute('fill',filled?'currentColor':'none');svg.append(path);return svg;
}
function iconAction(label,name,fn){
 const button=btn('',fn,'icon-action');
 button.title=label;button.setAttribute('aria-label',label);button.append(glyph(name));return button;
}
function reminderButton(kind,targetId){
  const reminder=getReminder(kind,targetId);
  if(!reminder)return null;
  const control=iconAction('View reminder','reminders',()=>{
    nav('reminders');
    const row=document.getElementById('reminder-'+reminder.id);
    row?.focus({preventScroll:true});
    row?.scrollIntoView({block:'center'});
  });
  control.classList.add('reminder-indicator');
  control.title='Reminder · '+reminderDate.format(reminder.dueAt);
  return control;
}

async function editReminder(kind,targetId,fromList=false){
  const target=reminderTargets(state.collections).get(reminderKey(kind,targetId));
  if(!target)return notify('This item is no longer available.');
  const previous=activeReminders.get(reminderKey(kind,targetId));
  const current=fromList?previous:getReminder(kind,targetId);
  const parts=current?localDateParts(new Date(current.dueAt)):null;
  const day=el('input'),time=el('input');
  day.type='date';time.type='time';day.required=time.required=true;
  const earliest=earliestReminderMinute();
  day.value=parts&&parts.date>=earliest.date?parts.date:'';
  time.value=parts?.time||state.lastReminderTime;
  const hint=el('p','','meta');
  hint.setAttribute('aria-live','polite');
  const clock=new Intl.DateTimeFormat(undefined,{timeStyle:'short'});
  function updateLimits(){
    const minimum=earliestReminderMinute();
    day.min=minimum.date;
    time.min=day.value===minimum.date?minimum.time:'';
    const message=time.min?'Earliest available today: '+clock.format(new Date(day.value+'T'+time.min)):'';
    if(hint.textContent!==message)hint.textContent=message;
  }
  day.addEventListener('input',()=>{
    updateLimits();
    if(time.value&&time.min&&time.value<time.min)time.value='';
  });
  updateLimits();
  if(time.value&&time.min&&time.value<time.min)time.value='';
  const dateFields=bar(labeled('Date',day),labeled('Time',time));
  dateFields.classList.add('reminder-fields');
  const timer=setInterval(updateLimits,1000);
  const zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
  const summary=el('p',target.card?tree.path(target.group)+' · '+target.title:tree.path(target.group),'meta');
  let accepted;
  try{
    accepted=await ask(current?'Edit reminder':'Choose date and time',summary,dateFields,hint,el('p',zone,'meta'));
  }finally{clearInterval(timer)}
  if(!accepted)return;
  const dueAt=parseReminderDate(day.value,time.value);
  const checkCurrent=s=>{
    const actual=s.reminders.find(r=>r.kind===kind&&r.targetId===targetId);
    if(actual?.id!==previous?.id||actual?.dueAt!==previous?.dueAt||actual?.snoozes!==previous?.snoozes)
      throw Error('This reminder changed. Reopen it to try again.');
  };
  let confirmed=false;
  if(requiresSnoozeConfirmation(current,dueAt)){
    let remove=false;
    const no=btn('No, remove reminder',()=>{
      remove=true;
      $('#editor').close('remove');
    },'danger-link');
    confirmed=await ask('Keep this reminder?',el('p','You have postponed this reminder '+current.snoozes+' times. Keep it for '+reminderDate.format(dueAt)+'?'),no);
    if(remove){
      await change(s=>{checkCurrent(s);s.reminders=s.reminders.filter(r=>r.id!==current.id)});
      notify('Reminder removed.');
      return;
    }
    if(!confirmed)return;
  }
  await change(s=>{checkCurrent(s);saveReminder(s,kind,targetId,dueAt,time.value,{confirmed,fresh:!current})});
  notify('Reminder set for '+reminderDate.format(dueAt)+'.');
}

async function openReminder(id){
  const reminder=state.reminders.find(r=>r.id===id);
  const target=reminder&&reminderTargets(state.collections).get(reminderKey(reminder.kind,reminder.targetId));
  if(!target){nav('reminders');return notify('This reminder is unavailable.')}
  if(target.card){
    const position=target.group.cards.indexOf(target.card)+1;
    shown.set(target.group.id,Math.max(shown.get(target.group.id)||24,position));
  }
  await jump(target.group.id);
  if(target.card){
    const row=document.getElementById('bookmark-'+target.card.id);
    row?.querySelector('.bookmark-title')?.focus({preventScroll:true});
    row?.scrollIntoView({block:'center'});
  }
}

function actions(entries,label='Collection actions'){const d=el('details');const sm=el('summary','•••');sm.setAttribute('aria-label',label);const box=el('div','','actions');
  for(const [name,fn] of entries)box.append(btn(name,()=>{d.open=false;return fn()}));d.append(sm,box);return d}
const colorKey=c=>collectionColor(c,tree);
const tint=c=>colorHex(colorKey(c));
function applyTint(node,hex,property='--tint'){
  const palette=accentPalette(hex);
  node.style.setProperty(property,hex);
  node.style.setProperty(property+'-ink','light-dark('+palette.light+', '+palette.dark+')');
  if(property==='--dialog-tint')node.style.setProperty('--dialog-on-tint',palette.onFill);
}
function labeled(label,node){const wrap=el('label',label,'field');wrap.append(node);return wrap}
async function edit(c=null,parentId=c?.parentId||''){
  const parent=select([['','Top level'],...state.collections.filter(g=>!g.parentId&&g.id!==c?.id).map(g=>[g.id,g.name])],parentId);
  parent.disabled=Boolean(c&&tree.children.has(c.id));
  const name=input('Collection name',c?.name||'');name.required=true;
  let selected=c?.color||'';
  let inherit=c?inheritsColor(c):Boolean(parentId);
  const swatches=bar();swatches.classList.add('collection-swatches');
  const inheritButton=btn('',()=>{inherit=true;syncColors()},'swatch inherit-swatch');
  inheritButton.title='Use parent color';inheritButton.setAttribute('aria-label',inheritButton.title);
  function syncColors(){
    const effective=inherit&&parent.value?tint(tree.byId.get(parent.value)):colorHex(selected);
    applyTint($('#editor'),effective,'--dialog-tint');
    custom.value=customColor(selected)?selected:colorHex(selected);
    custom.classList.toggle('has-custom-color',customColor(selected));
    custom.style.setProperty('--swatch',custom.value);
    inheritButton.hidden=!parent.value;
    inheritButton.setAttribute('aria-pressed',String(inherit&&Boolean(parent.value)));
    for(const b of swatches.querySelectorAll('[data-color]'))
      b.setAttribute('aria-pressed',String(!(inherit&&parent.value)&&b.dataset.color===selected));
  }
  parent.onchange=()=>{inherit=Boolean(parent.value);syncColors()};
  swatches.append(inheritButton);
  for(const [key,label,hex] of colors){
    const swatch=btn('',()=>{selected=key;inherit=false;syncColors()},'swatch');
    swatch.style.setProperty('--swatch',hex);swatch.dataset.color=key;swatch.title=label;swatch.setAttribute('aria-label',label);swatch.setAttribute('aria-pressed',String(key===selected));swatches.append(swatch);
  }
  const custom=el('input','','custom-swatch');
  custom.type='color';custom.title='Choose custom color';custom.setAttribute('aria-label',custom.title);
  custom.oninput=()=>{selected=custom.value;inherit=false;syncColors()};
  swatches.append(custom);
  syncColors();
  if(!await ask(c?'Edit collection':parentId?'New subcollection':'New collection',labeled('Name',name),labeled('Parent collection',parent),labeled('Collection color',swatches)))return;
  const title=requireValue(name.value.trim(),'Enter a collection name.');
  const target=c||collection(title);
  await change(s=>{const g=c?requireValue(locate(s,c.id),'Collection removed.'):target;
    setParent(s.collections,g,parent.value);
    if(g.parentId){locate(s,g.parentId).collapsed=false;sideFolds.delete(g.parentId)}
    Object.assign(g,{name:title,inheritColor:Boolean(g.parentId&&inherit),color:selected,modified:Date.now()});
    if(!c){s.collections.unshift(g);s.recent=g.id;page='home';color=tag='';chosen.clear();selecting=false}
  });
  if(!c){
    nav('home');
    const node=document.getElementById('group-'+target.id);
    node?.scrollIntoView({block:'nearest'});
    node?.querySelector('.groupname')?.focus({preventScroll:true});
  }
}
const newGroup=()=>edit();
async function jump(id){
  const c=locate(state,id);
  if(!c)return notify('Collection was removed.');
  page='home';focusedCollection=id;query=color=tag='';selecting=false;chosen.clear();
  if(c.collapsed)await change(s=>{const g=locate(s,id);if(g)g.collapsed=false});
  else render();
  window.scrollTo({top:0});
  document.querySelector('.groupname')?.focus({preventScroll:true});
}
function favicon(url,saved=''){
  const box=el('span',domain(url).replace(/^www\./,'').slice(0,1).toUpperCase(),'favicon');
  if(!web(url))return box;
  const cached=new URL(chrome.runtime.getURL('/_favicon/'));
  cached.searchParams.set('pageUrl',url);cached.searchParams.set('size','32');
  const sources=[];
  if(/^data:image\/(?:png|gif|webp|jpeg|x-icon|vnd.microsoft.icon)[;,]/i.test(saved))sources.push(saved);
  sources.push(cached.href);
  const img=el('img');img.alt='';img.loading='lazy';img.draggable=false;img.referrerPolicy='no-referrer';
  img.onerror=()=>{if(sources.length)img.src=sources.shift();else img.remove()};
  // Lazy images need a mounted box before Brave will schedule the request.
  box.append(img);img.onload=()=>{box.replaceChildren(img)};img.src=sources.shift();
  return box;
}
const dragType='application/x-schedario-';
let draggedBookmark, insertMarker;

function clearInsertMarker(){
  if(!insertMarker)return;
  delete insertMarker.dataset.insert;
  insertMarker=null;
}

function endDrag(){
  draggedBookmark=null;
  clearInsertMarker();
  document.body.classList.remove('dragging');
  document.querySelectorAll('.over').forEach(node=>node.classList.remove('over'));
}

function draggable(node,type,value,source){
  node.draggable=true;
  node.ondragstart=event=>{
    if(source){
      draggedBookmark={id:value,collectionId:source.group.id,url:source.card.url};
      event.dataTransfer.setDragImage(node.closest('.entry'),12,12);
    }
    event.dataTransfer.setData(dragType+type,String(value));
    event.dataTransfer.effectAllowed=type==='open'?'copy':'move';
    document.body.classList.add('dragging');
  };
  node.ondragend=endDrag;
}

function dropTarget(node,c){
  node.ondragover=event=>{
    const types=event.dataTransfer.types;
    const saved=types.includes(dragType+'saved');
    if(saved&&draggedBookmark&&(draggedBookmark.collectionId===c.id||c.cards.some(card=>card.url===draggedBookmark.url)))return;
    if(!types.includes(dragType+'open')&&!saved)return;
    event.preventDefault();
    clearInsertMarker();
    node.classList.add('over');
  };
  node.ondragleave=event=>{if(!node.contains(event.relatedTarget))node.classList.remove('over')};
  node.ondrop=async event=>{
    event.preventDefault();
    const live=event.dataTransfer.getData(dragType+'open'),id=event.dataTransfer.getData(dragType+'saved');
    endDrag();
    try{
      if(live){
        const tab=tabs.find(t=>t.id===Number(live));
        if(tab)await saveTabs([tab],false,c.id);
      }else if(id){
        let result;
        await change(s=>{const target=locate(s,c.id);if(target)result=moveCards(s,new Set([id]),target)});
        if(result?.skipped)notify('Already saved in this collection.');
      }
    }catch(error){notify(error.message)}
  };
}

function reorderTarget(row,card,group){
  function position(event){
    const bounds=row.getBoundingClientRect();
    const columns=getComputedStyle(row.parentElement).gridTemplateColumns.split(' ');
    const horizontal=(state.view==='card'||state.view==='grid')&&columns.length>1;
    if(horizontal)return event.clientX<bounds.left+bounds.width/2?'left':'right';
    return event.clientY<bounds.top+bounds.height/2?'top':'bottom';
  }
  row.ondragover=event=>{
    if(draggedBookmark?.collectionId!==group.id||draggedBookmark.id===card.id)return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect='move';
    if(insertMarker!==row)clearInsertMarker();
    insertMarker=row;
    row.dataset.insert=position(event);
  };
  row.ondragleave=event=>{
    if(insertMarker===row&&!row.contains(event.relatedTarget))clearInsertMarker();
  };
  row.ondrop=async event=>{
    if(draggedBookmark?.collectionId!==group.id||draggedBookmark.id===card.id)return;
    event.preventDefault();
    event.stopPropagation();
    const {id}=draggedBookmark;
    const side=position(event);
    endDrag();
    try{
      await change(s=>{
        const target=locate(s,group.id);
        if(target)reorderCard(target,id,card.id,side==='right'||side==='bottom');
      });
    }catch(error){notify(error.message)}
  };
}
function tagEditor(existing=[],group){
  if(group)applyTint($('#editor'),tint(group),'--dialog-tint');
  const field=input('Type a tag and press Enter');
  field.setAttribute('aria-label','Add a tag');
  const selected=new Set(existing);
  const selectedChips=el('div','','bar selected-tags');
  const suggestions=el('div','','bar suggested-tags');
  const suggestionSection=el('div','','tag-suggestions');
  suggestionSection.append(el('p','Suggested tags','hint'),suggestions);
  const options=el('div','','tag-options');
  options.append(labeled('Tab tags',field),selectedChips,suggestionSection);
  const suggestionButtons=new Map();
  const draftTags=()=>field.value.split(',').map(tag=>tag.trim()).filter(Boolean);

  function drawTags(){
    selectedChips.replaceChildren();
    for(const tag of selected){
      const chip=btn('#'+tag,()=>{
        selected.delete(tag);
        drawTags();
        field.focus();
      },'chip');
      chip.setAttribute('aria-label','Remove tag '+tag);
      const cross=el('span','×','remove-tag');
      cross.setAttribute('aria-hidden','true');
      chip.append(cross);
      selectedChips.append(chip);
    }
    for(const [tag,button] of suggestionButtons)button.hidden=selected.has(tag);
    suggestionSection.hidden=[...suggestionButtons.values()].every(button=>button.hidden);
  }

  for(const tag of new Set([...tabTags(state),...(state.tagSuggestions||[])])){
    const chip=btn('#'+tag,()=>{
      selected.add(tag);
      drawTags();
      field.focus();
    },'chip');
    chip.setAttribute('aria-label','Add tag '+tag);
    suggestions.append(chip);
    suggestionButtons.set(tag,chip);
  }
  field.onkeydown=event=>{
    if(event.key!=='Enter'||event.isComposing)return;
    event.preventDefault();
    for(const tag of draftTags())selected.add(tag);
    field.value='';
    drawTags();
  };
  drawTags();
  return {fields:[options],read:()=>[...new Set([...selected,...draftTags()])]};
}
async function editLink(x){
  const title=input('Title',x.title), url=input('URL',x.url);
  title.required=url.required=true;
  if(await ask('Edit link',labeled('Title',title),labeled('URL',url)))
    await change(s=>updateLink(s,x.id,title.value.trim(),url.value.trim()));
}
async function editTags(x){
  const editor=tagEditor(x.tags,owner(state,x.id));
  if(await ask('Edit tab tags',el('p',x.title),...editor.fields))await change(s=>{
    const g=owner(s,x.id),card=g?.cards.find(v=>v.id===x.id);
    if(card){card.tags=editor.read();g.modified=Date.now()}
  });
}
function filterTag(value){nav('home');tag=value;render()}
function visibleCards(c){
  if(!query&&!tag)return c.cards;
  return c.cards.filter(x=>(!tag||x.tags?.includes(tag))&&(!query||matches(x.title,tree.path(c)+' '+x.url,query)));
}
function bookmarkTags(tags, limit, passive){
  const group=el('div','','bookmark-tags');
  function filterButton(tag){
    if(passive)return el('span',tag,'bookmark-tag');
    const control=btn(tag,()=>filterTag(tag),'bookmark-tag');
    control.setAttribute('aria-label','Filter by '+tag);
    control.title=tag;
    return control;
  }
  for(const tag of tags.slice(0,limit))group.append(filterButton(tag));
  const rest=tags.slice(limit);
  if(rest.length&&passive)group.append(el('span','+'+rest.length,'bookmark-tag-count'));
  else if(rest.length){
    const overflow=actions(rest.map(tag=>[tag,()=>filterTag(tag)]),'Show '+rest.length+' more tags');
    overflow.className='tag-overflow';
    overflow.querySelector('summary').textContent='+'+rest.length;
    group.append(overflow);
  }
  return group;
}
function row(x,c,canReorder){
  const r=el('div','','entry');
  r.id='bookmark-'+x.id;
  if(selecting){
    r.classList.add('selectable-entry');
    const marker=el('span','','selection-marker');
    marker.setAttribute('aria-hidden','true');
    r.append(marker);
  }else{
    const canMove=state.collections.length>(collectionCopies.get(x.url)||0);
    if(canReorder||canMove){
      const grip=el('span','⠿','move-grip');
      grip.title=canReorder?(canMove?'Drag to reorder or move to another collection':'Drag to reorder'):'Drag to another collection';
      grip.setAttribute('aria-label',grip.title);
      draggable(grip,'saved',x.id,{group:c,card:x});
      r.append(grip);
    }
    if(canReorder)reorderTarget(r,x,c);
  }
  const link=btn(x.title,()=>{if(!selecting)return openCards([x])},'bookmark-title');
  link.title=x.title+'\n'+x.url;
  const site=el('span','','bookmark-site');
  site.append(favicon(x.url,x.icon),el('span',domain(x.url),'hostname'));
  r.append(link,site);
  if(state.view==='card'&&x.note?.trim())r.append(el('p',x.note,'bookmark-note'));
  if(x.tags?.length)r.append(bookmarkTags(x.tags,4,selecting));
  function toggle(){
    if(chosen.has(x.id))chosen.delete(x.id);else chosen.add(x.id);
    link.setAttribute('aria-pressed',String(chosen.has(x.id)));
    r.classList.toggle('selected',chosen.has(x.id));
    bulkTools();
  }
  const completion=completedByRef.get(x.id)||completedByUrl.get(x.url);
  const controls=el('div','','bookmark-controls');
  if(selecting){
    r.onclick=toggle;
    r.classList.toggle('selected',chosen.has(x.id));
    link.setAttribute('aria-pressed',String(chosen.has(x.id)));
    if(completion){
      const status=el('span','','icon-action completion-mark');
      status.setAttribute('aria-label','Completed');
      status.append(glyph('completed'));
      controls.append(status);
    }
  }else{
    const quick=completion?iconAction('View in Completed','completed',()=>{
      nav('completed');
      const target=document.getElementById('completed-'+completion.id);
      target?.focus({preventScroll:true});target?.scrollIntoView({block:'center'});
    }):iconAction('Mark as done','completed',()=>finishLinks(new Set([x.id])));
    quick.classList.add('complete-action');
    if(completion){
      quick.classList.add('completion-mark');
      quick.title='Completed '+new Date(completion.at).toLocaleDateString()+' · View in Completed';
    }
    const menu=actions([[getReminder('card',x.id)?'Edit reminder…':'Set reminder…',()=>editReminder('card',x.id)],['Edit link',()=>editLink(x)],['Edit tags',()=>editTags(x)],['Move to…',()=>move(new Set([x.id]))],['Move to Trash',()=>discard(new Set([x.id]))]],'Tab actions');
    menu.className='bookmark-menu';
    const bell=reminderButton('card',x.id);
    if(bell)controls.append(bell);
    controls.append(quick,menu);
  }
  if(controls.children.length)r.append(controls);
  return r;
}
function bulkTools(){
  const b=$('#bulk');if(!b)return;b.replaceChildren();b.hidden=!selecting;
  if(!selecting)return;
  b.append(el('strong',chosen.size+' selected'));
  if(chosen.size){const ids=new Set(chosen);b.append(btn('Move…',()=>move(ids)),iconAction('Mark as done','completed',()=>finishLinks(ids)),btn('Open',()=>openCards(state.collections.flatMap(c=>c.cards).filter(x=>ids.has(x.id)))),iconAction('Move to Trash','trash',()=>discard(ids)))}
  b.append(btn('Done',()=>{selecting=false;chosen.clear();render()}));
}

function sortedCollections(){const a=state.collections.slice();const cmp={alpha:(a,b)=>a.name.localeCompare(b.name),modified:(a,b)=>b.modified-a.modified,created:(a,b)=>b.created-a.created,star:(a,b)=>Number(b.star)-Number(a.star)}[state.sort];return cmp?a.sort(cmp):a}
const shown=new Map();
const sideFolds=new Set();
const filterFolds=new Map();
function drawShortcuts(){
 const list=$('#shortcuts');list.replaceChildren();
 for(const c of tree.ordered){
   if(c.parentId&&sideFolds.has(c.parentId))continue;
   const line=el('div','','shortcut-line');
   if(c.parentId)line.classList.add('child-shortcut');
   if(tree.children.has(c.id)){
     const folded=sideFolds.has(c.id);
     const toggle=btn(folded?'▸':'▾',()=>{if(folded)sideFolds.delete(c.id);else sideFolds.add(c.id);drawShortcuts()},'branch-toggle');
     toggle.setAttribute('aria-expanded',String(!folded));
     toggle.setAttribute('aria-label',(folded?'Expand ':'Collapse ')+c.name);
     line.append(toggle);
   }
   const selected=page==='home'&&focusedCollection===c.id;
   const b=btn(c.name,()=>selected?nav('home'):jump(c.id),'shortcut');
   b.setAttribute('aria-pressed',String(selected));b.title=tree.path(c);applyTint(b,tint(c));dropTarget(b,c);line.append(b);list.append(line);
 }
}
async function addTo(c){
 const seen=new Set(c.cards.map(x=>x.url));
 const eligible=tabs.filter(t=>{if(seen.has(t.url))return false;seen.add(t.url);return true});
 const choices=select([['url','Paste a link'],...eligible.map(t=>[String(t.id),t.title||domain(t.url)])],eligible.length?String(eligible[0].id):'url');
 const editor=tagEditor([],c);
 const url=input('https://…'),name=input('Optional title');
 const sync=()=>{url.hidden=name.hidden=choices.value!=='url';url.required=!url.hidden};choices.onchange=sync;sync();
 if(!await ask('Add to '+c.name,labeled('Open tab or link',choices),url,name,...editor.fields))return;
 if(choices.value!=='url'){const t=tabs.find(x=>x.id===Number(choices.value));if(!t)throw Error('This tab has closed.');return saveTabs([t],false,c.id,editor.read())}
 const address=url.value.trim();if(!web(address))throw Error('Enter an HTTP or HTTPS link.');
 await saveTabs([{url:address,title:name.value.trim()||domain(address)}],false,c.id,editor.read());
}
function groupView(c){
 const siblings=tree.children.get(c.parentId)||[], position=tree.positions.get(c.id);
 const a=el('article','','collection');a.id='group-'+c.id;applyTint(a,tint(c));dropTarget(a,c);
 const filtered=Boolean(query||tag);
 const expanded=filtered?!filterFolds.get(c.id):!c.collapsed;
 const title=btn(c.name,()=>{
   if(filtered){filterFolds.set(c.id,expanded);render();return}
   return change(s=>{const g=locate(s,c.id);if(g)g.collapsed=!g.collapsed});
 },'groupname');
 title.setAttribute('aria-expanded',String(expanded));
 title.title=(expanded?'Collapse ':'Expand ')+c.name;
 const heading=bar(title,el('span',String(c.cards.length),'count'));heading.classList.add('group-title');
 const star=btn(c.star?'★':'☆',()=>change(s=>{const g=locate(s,c.id);if(g)g.star=!g.star}),'collection-icon');
 star.title=c.star?'Remove from Starred':'Add to Starred';
 star.setAttribute('aria-label',star.title);star.setAttribute('aria-pressed',String(c.star));
 const bell=reminderButton('group',c.id);
 const tools=bar(star,...(bell?[bell]:[]),...(c.parentId?[]:[iconAction('New subcollection','subcollection',()=>edit(null,c.id))]),actions([
  [getReminder('group',c.id)?'Edit reminder…':'Set reminder…',()=>editReminder('group',c.id)],
  ['Add a link…',()=>addTo(c)],
  ['Edit collection',()=>edit(c)],
  ...(c.cards.some(x=>web(x.url))?[['Open all tabs in this collection',()=>openCards(c.cards)]]:[]),
  ...[-1,1].filter(step=>state.sort==='manual'&&siblings[position+step]).map(step=>[step<0?'Move up':'Move down',()=>change(s=>{s.sort='manual';moveSibling(s.collections,c.id,step)})]),
  ['Move to Trash',()=>trashCollection(c.id)]
 ]));

 const top=el('div','','group-head');top.append(heading,tools);a.append(top);
 if(!expanded)return a;
 if(!c.cards.length){
   if(!tree.children.has(c.id))a.append(btn('＋ Add the first link',()=>addTo(c),'text-btn empty-link'));
   return a;
 }
 const list=el('div','','items '+state.view),limit=shown.get(c.id)||24;
 const visible=visibleCards(c);
 const shownCards=visible.slice(0,limit);
 shownCards.forEach(x=>list.append(row(x,c,shownCards.length>1)));a.append(list);
 if(visible.length>limit)a.append(btn('Show more · '+(visible.length-limit)+' remaining',()=>{shown.set(c.id,limit+48);render()},'more'));
 return a;
}
function toolbarMenu(label,text,options,value,apply){
 const menu=el('details','','filters toolbar-menu');
 const summary=el('summary',text);
 summary.setAttribute('aria-label',label);
 const panel=el('div','','filter-panel toolbar-options');
 for(const [key,name] of options){
   const item=btn(name,()=>{menu.open=false;return apply(key)},'toolbar-option');
   item.setAttribute('aria-pressed',String(key===value));
   panel.append(item);
 }
 menu.append(summary,panel);
 return menu;
}
function home(){
 const tools=$('#tools'),content=$('#content');
 if(focusedCollection)tools.append(btn('← All collections',()=>nav('home'),'quiet'));
 const filters=el('details','','filters'),summary=el('summary','Filter'),panel=el('div','','filter-panel');
 const activeCount=Number(Boolean(tag))+Number(Boolean(color));
 if(activeCount){
   summary.append(el('span',String(activeCount),'filter-count'));
   summary.setAttribute('aria-label','Filter, '+activeCount+' active');
 }
 const update=(type,value)=>{if(type==='color')color=value;else tag=value;chosen.clear();render()};
 const usedColors=new Set(state.collections.map(colorKey).filter(customColor));
 const choices=[['','All colors',null],...colors.map(([key,label,hex])=>[key||'indigo',label,hex]),
   ...[...usedColors].map(hex=>[hex,hex,hex])];
 const colorMenu=el('details','','color-filter');
 const current=choices.find(([key])=>key===color)||choices[0];
 function colorLabel(node,label,hex){
   if(hex){
     const dot=el('span','','filter-swatch');
     dot.style.setProperty('--swatch',hex);dot.setAttribute('aria-hidden','true');
     node.append(dot);
   }
   node.append(el('span',label));
 }
 const colorSummary=el('summary');
 colorSummary.setAttribute('aria-label','Filter by color');
 colorLabel(colorSummary,current[1],current[2]);
 const colorOptions=el('div','','color-options');
 for(const [key,label,hex] of choices){
   const item=btn('',()=>update('color',key),'color-option');
   colorLabel(item,label,hex);item.setAttribute('aria-pressed',String(color===key));
   colorOptions.append(item);
 }
 colorMenu.append(colorSummary,colorOptions);
 panel.append(el('div','Color','filter-label'),colorMenu,labeled('Tag',pick([['','All tags'],...tabTags(state).map(t=>[t,t])],tag,'Filter by tag',v=>update('tag',v))));
 filters.append(summary,panel);
 const layouts=[['grid','Grid'],['card','Cards'],['list','List'],['compact','Compact']];
 const orders=[['manual','Custom order'],['modified','Last modified'],['alpha','Alphabetical'],['star','Starred first'],['created','Date created']];
 const toolbar=bar(toolbarMenu('Layout',layouts.find(([k])=>k===state.view)?.[1]||'Layout',layouts,state.view,v=>change(s=>s.view=v)),
   toolbarMenu('Sort collections',orders.find(([k])=>k===state.sort)?.[1]||'Sort',orders,state.sort,v=>change(s=>s.sort=v)),filters);
 toolbar.classList.add('toolbar');if(!selecting)toolbar.append(btn('Select tabs',()=>{selecting=true;chosen.clear();render()},'selection'));
 if(tag||color)toolbar.append(btn('Clear filters ×',()=>{tag=color='';render()},'chip'));tools.append(toolbar);
 const bulk=bar();bulk.id='bulk';tools.append(bulk);bulkTools();
 if(query)toolbar.append(btn('Search: '+query+' ×',()=>{query='';chosen.clear();render()},'chip'));
 for(const c of tree.ordered){
  if(page==='starred'&&!c.star)continue;
  if(focusedCollection&&c.id!==focusedCollection&&c.parentId!==focusedCollection)continue;
  if(page!=='starred'&&c.parentId&&!query&&!tag&&!color&&focusedCollection!==c.id&&tree.byId.get(c.parentId)?.collapsed)continue;
  if(color&&(colorKey(c)||'indigo')!==color)continue;
  if((tag||query)&&!visibleCards(c).length&&(tag||!matches(tree.path(c),'',query)))continue;
  const view=groupView(c);
  if(c.parentId){view.classList.add('child-collection');view.dataset.path=tree.path(c);if(!document.getElementById('group-'+c.parentId))view.prepend(el('small',tree.byId.get(c.parentId).name,'collection-path'))}
  content.append(view);
 }
 if(!content.children.length){const empty=el('div','','welcome');empty.append(el('h2',page==='starred'&&!state.collections.some(c=>c.star)?'No starred collections':state.collections.length?'No matching collections':'Create your first collection'),el('p',page==='starred'&&!state.collections.some(c=>c.star)?'Choose the star beside a collection to find it here.':state.collections.length?'Try another filter.':'Group tabs for a trip, a project, or your next read.'));if(!state.collections.length)empty.append(btn('＋ New collection',newGroup,'primary'));content.append(empty)}
}

function render(){
 collectionCopies.clear();
 for(const group of state.collections){
   for(const url of new Set(group.cards.map(card=>card.url)))collectionCopies.set(url,(collectionCopies.get(url)||0)+1);
 }
 const overdue=refreshReminderClock();
 activeReminders=new Map(state.reminders.map(r=>[reminderKey(r.kind,r.targetId),r]));
 tree=hierarchy(sortedCollections());
 if(focusedCollection&&!locate(state,focusedCollection))focusedCollection='';
 completedByRef.clear();completedByUrl.clear();
 for(const event of state.completed){
   if(!completedByRef.has(event.ref))completedByRef.set(event.ref,event);
   if(event.url&&!completedByUrl.has(event.url))completedByUrl.set(event.url,event);
 }
 $('#create').hidden=page!=='home';
 $('#heading').textContent=names[page];$('#heading').prepend(glyph(page));$('#counts').textContent=state.collections.length+' collections · '+count(state)+' saved tabs';
 $('#nav').replaceChildren(...Object.entries(names).filter(([k])=>k!=='dups').map(([k,v])=>{const button=btn(v,()=>nav(k),page===k?'active':'');button.prepend(glyph(k));
   if(k==='reminders'&&overdue){
     const badge=el('span',String(overdue),'reminder-count');
     badge.title=overdue+' overdue';
     button.setAttribute('aria-label','Reminders · '+badge.title);
     button.append(badge);
   }
   return button}));
 if(focusedCollection&&page==='home'){const c=locate(state,focusedCollection);$('#heading').textContent=tree.path(c);$('#heading').prepend(glyph('home'));$('#counts').textContent=c.cards.length+' saved tabs'}
 drawShortcuts();
 const tagNav=$('#tag-nav'),tags=tabTags(state);tagNav.replaceChildren();
 if(tags.length){tagNav.append(el('div','Tags','side-label'));for(const t of tags)tagNav.append(btn('# '+t,()=>filterTag(t),'shortcut tag-shortcut'))}
 const out=$('#content');out.replaceChildren();$('#tools').replaceChildren();
 if(page==='home'||page==='starred'){if(page==='starred')$('#counts').textContent=state.collections.filter(c=>c.star).length+' starred collections';return home()}
 if(page==='completed')renderCompleted(out);
 if(page==='reminders')renderReminders(out);
 if(page==='dups')renderDuplicates(out);
 if(page==='trash')renderTrash(out);
 if(!out.children.length)out.append(el('p',{completed:'Mark a saved link as done to see it here.',reminders:'Set a reminder from a collection or link menu.',dups:'No duplicate URLs in your collections.',trash:'Trash is empty.'}[page],'empty'));
}
function itemLine(title,detail,icon,...buttons){
 const line=el('div','','item-line'),label=el('div','','item-label');
 label.append(el('strong',title),el('span',detail,'meta'));
 line.append(icon,label,...buttons);return line;
}
function renderReminders(out){
  const targets=reminderTargets(state.collections);
  const now=Date.now();
  const due=[],upcoming=[];
  for(const reminder of state.reminders.slice().sort((a,b)=>a.dueAt-b.dueAt)){
    const target=targets.get(reminderKey(reminder.kind,reminder.targetId));
    if(target)(reminder.dueAt<=now?due:upcoming).push({reminder,target});
  }
  $('#counts').textContent=due.length+' overdue · '+upcoming.length+' upcoming';
  const notification=el('p','','meta');
  const test=btn('Test notification',async()=>{
    notification.textContent='';
    const {delivery}=await chrome.runtime.sendMessage({type:'test-reminder-notification'});
    notification.textContent=delivery==='sent'?'Brave accepted the notification. If you did not see a banner, check Brave in macOS Notifications. Enable Play sound for notification to hear alerts.':
      delivery==='blocked'?'Brave has blocked DOMY notifications. Overdue reminders still appear here.':'Brave could not show the test notification. Overdue reminders still appear here.';
  },'quiet');
  notification.setAttribute('role','status');
  const notificationTools=bar(test);
  if(/Mac/.test(navigator.userAgentData?.platform||navigator.platform)){
    const settings=el('a','macOS notification settings ↗','notification-settings');
    settings.href='x-apple.systempreferences:com.apple.Notifications-Settings.extension';
    settings.title='Open System Settings to manage Brave notifications and sound';
    notificationTools.append(settings);
  }
  notificationTools.append(notification);
  $('#tools').append(notificationTools);
  for(const [title,entries] of [['Overdue',due],['Upcoming',upcoming]]){
    if(!entries.length)continue;
    out.append(el('h2',title,'section-heading'));
    for(const {reminder,target} of entries){
      const path=target.card?tree.path(target.group)+' · ':'';
      const count=reminder.snoozes;
      const line=itemLine(target.card?target.title:tree.path(target.group),
        path+reminderDate.format(reminder.dueAt)+' · Postponed '+count+(count===1?' time':' times'),
        glyph('reminders'),btn('Show',()=>openReminder(reminder.id),'quiet'),
        btn('Edit',()=>editReminder(reminder.kind,reminder.targetId,true),'quiet'),
        iconAction('Remove reminder','trash',()=>change(s=>{s.reminders=s.reminders.filter(r=>r.id!==reminder.id)})));
      line.classList.add('reminder-row');
      line.dataset.reminder=reminder.id;
      line.id='reminder-'+reminder.id;
      line.tabIndex=-1;
      if(reminder.dueAt<=now){
        line.classList.add('reminder-overdue');
        const label=line.querySelector('.item-label');
        label.prepend(el('span','Overdue','overdue-badge'));
        if(reminder.delivery==='blocked'||reminder.delivery==='failed'||(reminder.processedAt&&!reminder.delivery)){
          const text={blocked:'Notification blocked by Brave',failed:'Notification failed'}[reminder.delivery]||'Notification delivery unverified';
          label.append(el('span',text,'meta'));
        }
      }
      applyTint(line,tint(target.group));
      out.append(line);
    }
  }
}

function completionOrigins(){
 const groups=[...state.collections], origins=new Map();
 for(const entry of state.trash){
   if(entry.kind==='group')groups.push(entry.value,...(entry.children||[]).map(child=>child.value));
 }
 const locations=hierarchy(groups);
 for(const group of groups)for(const card of group.cards)origins.set(card.id,{group,card});
 for(const entry of state.trash){
   if(entry.kind==='card')origins.set(entry.value.id,{group:locations.byId.get(entry.parent),card:entry.value,path:entry.sourcePath});
 }
 return {origins,locations};
}
function renderCompleted(out){
 const history=state.completed.slice().sort((a,b)=>b.at-a.at);
 const dates=new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'});
 const monthNames=new Intl.DateTimeFormat(undefined,{month:'long',year:'numeric'});
 const months=new Map();
 for(const event of history){
   const key=completionMonth(event.at);
   if(!months.has(key))months.set(key,monthNames.format(event.at));
 }
 if(!months.has(selectedMonth))selectedMonth='';
 if(months.size)$('#tools').append(pick([['','All months'],...months],selectedMonth,'Completed month',month=>{
   selectedMonth=month;
   render();
   $('#tools select')?.focus();
 }));
 const visible=selectedMonth?history.filter(event=>completionMonth(event.at)===selectedMonth):history;
 const {origins,locations}=completionOrigins();
 $('#counts').textContent=visible.length+(visible.length===1?' link completed':' links completed');
 for(const event of visible){
   const buttons=[btn('Undo completion',()=>change(s=>undoCompletion(s,event.id)),'quiet')];
   if(web(event.url))buttons.unshift(btn('Open',()=>openCards([event]),'quiet'));
   const origin=origins.get(event.ref);
   const group=origin?.group;
   const source=origin?.path&&event.source===group?.name?origin.path:
     group?.parentId&&event.source===group.name?locations.path(group):event.source;
   const marker=el('span','','completed-source-icon');
   marker.append(glyph('completed'));
   const record=itemLine(event.title,source+' · '+dates.format(event.at),marker,...buttons);
   const color=event.color||(group?colorHex(collectionColor(group,locations)):null);
   if(color)applyTint(record,color);
   const tags=event.tags??origin?.card.tags??[];
   if(tags.length){
     const chips=el('div','','completed-tags');
     for(const tag of tags)chips.append(el('span','#'+tag,'completed-tag'));
     record.querySelector('.item-label').append(chips);
   }
   record.id='completed-'+event.id;record.tabIndex=-1;out.append(record);
 }
}
function trashCopyButton(c,x){
 return iconAction('Move copy from '+tree.path(c)+' to Trash','trash',()=>discard(new Set([x.id])));
}
function renderDuplicates(out){
 const sets=[...byUrl(state.collections)].filter(([,copies])=>copies.length>1);
 $('#counts').textContent=sets.length+' repeated '+(sets.length===1?'URL':'URLs');
 for(const [url,copies] of sets){
   const block=el('article','','dupe-block');
   const source=itemLine(copies[0].x.title,'',favicon(url,copies[0].x.icon),el('span',copies.length+' copies','count'));
   source.querySelector('.meta').replaceWith(addressLink(url));
   block.append(source);
   for(const {c,x} of copies){
     const dot=el('i','','dot');applyTint(dot,tint(c));
     block.append(itemLine(tree.path(c),x.title,dot,trashCopyButton(c,x)));
   }
   out.append(block);
 }
}
async function purge(ids){
 const n=ids.size;
 if(!await ask(n===1?'Delete this item permanently?':'Empty Trash?',el('p','Permanently delete '+n+' trashed '+(n===1?'item':'items')+'? This cannot be undone.')))return;
 await change(s=>{s.trash=s.trash.filter(t=>!ids.has(t.value.id))});
}
function addressLink(url){
 const address=el(web(url)?'a':'span',url,'trashed-url');
 if(web(url)){address.href=url;address.target='_blank';address.rel='noopener noreferrer'}
 return address;
}
function renderTrash(out){
 $('#counts').textContent=state.trash.length+' items in Trash';
 if(state.trash.length){
   const empty=btn('Empty Trash',()=>purge(new Set(state.trash.map(t=>t.value.id))),'trash-action');
   empty.prepend(glyph('trash'));$('#tools').append(empty);
 }
 const groups=[...state.collections];
 for(const item of state.trash)if(item.kind==='group')
   groups.push(item.value,...(item.children||[]).map(child=>child.value));
 const locations=hierarchy(groups);
 for(const t of [...state.trash].reverse()){
   const group=t.kind==='group',v=t.value;
   const source=group?v:locations.byId.get(t.parent);
   const path=t.sourcePath||(source?locations.path(source):t.parentName);
   const line=itemLine(group?path:v.title,group?'Collection · '+v.cards.length+' direct tabs'+(t.children?.length?' · '+t.children.length+' subcollections':''):path,
     group?glyph('home'):favicon(v.url,v.icon),btn('Restore',()=>restoreItem(v.id),'quiet'),
     iconAction('Delete permanently','trash',()=>purge(new Set([v.id]))));
   if(!group)line.querySelector('.item-label').append(addressLink(v.url));
   out.append(line);
 }
}
let tabsRevision=0;
let windowScope=localStorage.getItem('domy-window-scope')==='current'?'current':'all';
const windowNames=new Map();
$('#window-scope').value=windowScope;
$('#window-scope').onchange=()=>{
 windowScope=$('#window-scope').value;
 localStorage.setItem('domy-window-scope',windowScope==='current'?'current':'all');
 updateTabs().catch(error=>notify(error.message));
};
async function updateTabs(){
 const revision=++tabsRevision;
 const [current,windows]=await Promise.all([
   chrome.windows.getCurrent(),
   chrome.windows.getAll({windowTypes:['normal'],populate:true})
 ]);
 if(revision!==tabsRevision)return;
 const visible=windows.filter(window=>window.incognito===current.incognito)
   .sort((a,b)=>a.id===current.id?-1:b.id===current.id?1:a.id-b.id);
 const groups=[];
 windowNames.clear();
 const scope=$('#window-scope');
 const options=[['all','All windows'],['current','Current window']];
 let others=0;
 for(const window of visible){
   const label=window.id===current.id?'This window':'Window '+ ++others;
   windowNames.set(window.id,label);
   if(window.id!==current.id)options.push(['window:'+window.id,label]);
   const links=(window.tabs||[]).map(t=>({...t,url:t.pendingUrl||t.url})).filter(t=>web(t.url));
   if(links.length)groups.push({id:window.id,label,links});
 }
 if(!options.some(([value])=>value===windowScope)){
   windowScope='all';
   localStorage.setItem('domy-window-scope','all');
 }
 if(options.length!==scope.options.length||options.some(([value,label],i)=>scope.options[i].value!==value||scope.options[i].text!==label)){
   scope.replaceChildren(...options.map(([value,label])=>new Option(label,value)));
 }
 scope.value=windowScope;
 const shownGroups=groups.filter(group=>windowScope==='all'||group.id===(windowScope==='current'?current.id:Number(windowScope.slice(7))));
 tabs=shownGroups.flatMap(group=>group.links);
 const out=$('#open');out.replaceChildren();
 if(!tabs.length){out.append(el('p','Open a web page to save it.','empty'));return}
 out.append(el('p','Drag a tab to a collection.','hint'));
 for(const group of shownGroups){
   const section=el('section','','window-tabs');
   if(windowScope!=='current')section.append(el('h3',group.label,'window-title'));
   renderWindowTabs(section,group.links);
   out.append(section);
 }
}
function renderWindowTabs(o,links){
 const byAddress=new Map();
 for(const tab of links){
   const existing=byAddress.get(tab.url);
   if(existing)existing.count++;
   else byAddress.set(tab.url,{tab,count:1});
 }
 for(const {tab,count} of byAddress.values()){
   const button=btn('',()=>state.collections.length===1?saveTabs([tab],false,state.collections[0].id):saveTabs([tab]),'live');
   button.title='Drag or click to save '+(tab.title||tab.url)+(count>1?' · '+count+' open copies':'');
   const label=el('span','','rowtext');
   label.append(el('span',tab.title||domain(tab.url),'tab-title'),el('span',domain(tab.url),'meta'));
   button.append(favicon(tab.url,tab.favIconUrl),label);
   if(count>1){
     const copies=el('span','×'+count,'open-copies');
     copies.title=count+' tabs with this URL';copies.setAttribute('aria-label',copies.title);
     button.append(copies);
   }
   button.append(el('span','⠿','grip'));
   draggable(button,'open',tab.id);o.append(button);
 }
 const unique=[...byAddress.values()].map(({tab})=>tab);
 o.append(btn('Save all '+unique.length+' '+(unique.length===1?'link':'links'),()=>saveTabs(unique),'session'),
   btn('Save links & close tabs…',()=>saveTabs(links,true),'text-btn'));
}

let tabsTimer;
function scheduleTabs(){
 if(document.hidden||tabsTimer)return;
 tabsTimer=setTimeout(()=>{tabsTimer=null;updateTabs().catch(e=>notify(e.message))},60);
}
for(const event of ['onCreated','onRemoved','onAttached','onDetached','onMoved'])chrome.tabs[event].addListener(scheduleTabs);
chrome.tabs.onUpdated.addListener((_id,changes)=>{
 if(['url','pendingUrl','title','favIconUrl','pinned'].some(key=>key in changes))scheduleTabs();
});
chrome.windows.onCreated.addListener(scheduleTabs);
chrome.windows.onRemoved.addListener(scheduleTabs);
document.addEventListener('visibilitychange',()=>{
 if(document.hidden)return;
 scheduleTabs();
 if(state)render();
 syncReminderWorker();
});
$('#duplicates').onclick=()=>nav('dups');
$('#import').onclick=()=>chooseFile('bookmarks');$('#restore').onclick=()=>chooseFile('restore');
function chooseFile(mode){fileMode=mode;const f=$('#file');f.value='';f.multiple=mode==='bookmarks';f.accept=mode==='restore'?'.json':'.json,.csv,.html,.htm';f.click()}
$('#file').onchange=async e=>{try{
 const files=[...e.target.files];if(!files.length)return;
 if(fileMode==='restore'){const data=JSON.parse(await files[0].text());if(!['schedario','domy'].includes(data.format)||![1,2].includes(data.version))throw Error('Unrecognized backup format.');const restored=normalizeWorkspace(validate(data.state));
 if(await ask('Replace your current workspace?',el('p','This backup contains '+restored.collections.length+' collections and '+count(restored)+' tabs.')))await change(s=>{for(const key of ['collections','next','completed','reminders','lastReminderTime','trash','imports','layoutVersion','view','sort','recent','tagSuggestions'])s[key]=restored[key];sideFolds.clear();chosen.clear();shown.clear();filterFolds.clear();selecting=false;focusedCollection='';page='home';query=tag=color=''});return}
 const imports=[];for(const f of files){const bytes=await f.arrayBuffer();const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
 if(!state.imports.includes(hash)&&!imports.some(x=>x.hash===hash))imports.push({hash,groups:importBookmarks(new TextDecoder().decode(bytes),f.name)})}
 if(!imports.length)return notify('These files have already been imported.');
 const groups=imports.flatMap(x=>x.groups);
 if(!groups.length)return notify('No web links found in these files.');
 if(await ask('Import these collections?',el('p',groups.map(c=>c.name+' ('+c.cards.length+')').join(' · '))))await change(s=>{for(const x of imports)if(!s.imports.includes(x.hash)){s.collections.push(...x.groups);s.imports.push(x.hash)}page='home'});
 }catch(err){notify(err.message)}};
async function exportFile(format){
 try{
   const s=await access();
   const html=format==='html';
   const content=html?bookmarkHtml(s.collections):JSON.stringify({format:'domy',version:2,state:s});
   const url=URL.createObjectURL(new Blob([content],{type:html?'text/html;charset=utf-8':'application/json'}));
   const a=el('a');a.href=url;a.download='domy-'+new Date().toISOString().slice(0,10)+'.'+format;a.click();
   setTimeout(()=>URL.revokeObjectURL(url),30000);
 }catch(e){notify(e.message)}
}
$('#backup').onclick=()=>exportFile('json');
$('#export-html').onclick=()=>exportFile('html');
const finder=$('#finder'),needle=$('#needle');
let searchState, searchUrls;
function indexedUrls(){
 if(searchState!==state){searchUrls=byUrl(state.collections);searchState=state}
 return searchUrls;
}
function findResults(){
 const results=$('#results'),q=needle.value.trim();results.replaceChildren();
 const entries=[];
 if(searchScope==='collections')for(const c of tree.ordered){
  if(entries.length>60)break;
  if(matches(tree.path(c),'',q))entries.push([tree.path(c),'Collection · '+c.cards.length+' tabs',()=>jump(c.id)]);

 }

 if(searchScope==='tabs'&&q)for(const [url,copies] of indexedUrls()){
   if(entries.length>60)break;
   const hit=copies.find(({x,c})=>matches(x.title,tree.path(c)+' '+url,q));
   if(hit)entries.push([hit.x.title,[...new Set(copies.map(({c})=>tree.path(c)))].join(' · ')+' · '+domain(url),()=>openCards([hit.x])]);
 }
 for(const [title,detail,fn] of entries.slice(0,60)){const b=btn('',()=>{finder.close();return fn()},'result');b.append(el('strong',title),el('span',detail,'meta'));results.append(b)}
 if(searchScope==='tabs'&&q&&entries.length){results.append(btn('View all matches in collections',()=>{finder.close();nav('home');query=q;render()},'text-btn'))}
 if(!entries.length)results.append(el('p',searchScope==='tabs'&&!q?'Type a title or URL to find a saved tab.':'No matches.','empty'));
 if(entries.length>60)results.append(el('p','Showing the first 60 results. Refine your search for more.','hint'));
}
function setScope(scope){
 searchScope=scope;
 for(const key of ['tabs','collections'])$('#search-'+key).setAttribute('aria-pressed',String(key===scope));
 needle.placeholder=scope==='tabs'?'Search saved tabs by title or URL':'Search by collection name';
 needle.setAttribute('aria-label',needle.placeholder);findResults();needle.focus();
}
for(const key of ['tabs','collections'])$('#search-'+key).onclick=()=>setScope(key);
function find(){needle.value='';finder.showModal();setScope('tabs')}
needle.oninput=findResults;
finder.onkeydown=e=>{const rows=[...$('#results').querySelectorAll('button')],i=rows.indexOf(document.activeElement);
 if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();rows[Math.max(0,Math.min(rows.length-1,i+(e.key==='ArrowDown'?1:-1)))]?.focus()}
 if(e.key==='Enter'&&document.activeElement===needle){e.preventDefault();rows[0]?.click()}};
$('#dismiss').onclick=()=>finder.close();
finder.addEventListener('click',event=>{
 if(event.target!==finder)return;
 const rect=finder.getBoundingClientRect();
 if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)finder.close();
});
$('#find').onclick=find;$('#create').onclick=()=>newGroup().catch(e=>notify(e.message));
document.addEventListener('keydown',e=>{if((e.key==='/'||((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'))&&!['INPUT','SELECT','TEXTAREA'].includes(document.activeElement.tagName)&&!document.querySelector('dialog[open]')){e.preventDefault();find()}});
document.addEventListener('click',e=>{for(const d of document.querySelectorAll('details[open]'))if(!d.contains(e.target))d.open=false});
document.addEventListener('drop',endDrag);

onUpdate(refresh);
await refresh();
const reminderLink=new URL(location.href);
if(reminderLink.searchParams.has('reminder')){
  await openReminder(reminderLink.searchParams.get('reminder'));
  history.replaceState(null,'',location.pathname);
}
syncReminderWorker();
await updateTabs();

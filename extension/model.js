import {pruneReminders,validReminders,validReminderTime} from './reminders.js';
import {collectionColor,colorHex,isCustomColor} from './collection-colors.js';
import {hierarchy} from './hierarchy.js';

export const id = () => crypto.randomUUID();
export const collection = name => ({id:id(),name,star:false,collapsed:false,color:'',tags:[],created:Date.now(),modified:Date.now(),cards:[]});
export const initial = () => ({collections:[],next:[],completed:[],reminders:[],lastReminderTime:'',trash:[],imports:[],layoutVersion:3,view:'list',sort:'manual',recent:''});
export function web(url) {
  try {return ['https:', 'http:'].includes(new URL(url).protocol)} catch {return false}
}
export const makeCard = (url,title,note='',icon='') => ({id:id(),url,title:title||url,tags:[],note,icon,created:Date.now()});
export function convertToby(data) {
  if(data?.version!==3 || !Array.isArray(data.lists)) throw Error('Expected a Toby v3 export.');
  return data.lists.map(list=>{
    if(typeof list.title!=='string'||!Array.isArray(list.cards)) throw Error('Invalid Toby collection.');
    const c=collection(list.title);
    c.tags=(Array.isArray(list.labels)?list.labels:[]).filter(v=>typeof v==='string');
    c.cards=list.cards.map(x=>{
      if(typeof x.url!=='string'||!x.url) throw Error('Missing tab URL.');
      return {...makeCard(x.url,x.customTitle||x.title,x.customDescription,x.favIconURL),created:0};
    });
    return c;
  });
}
export function validate(s) {
  const check = ok=>{if(!ok) throw Error('Invalid or incomplete backup.')};
  check(s&&['collections','next','imports','trash'].every(k=>Array.isArray(s[k])));
  check(s.reminders===undefined||validReminders(s.reminders));
  check(s.lastReminderTime===undefined||s.lastReminderTime===''||validReminderTime(s.lastReminderTime));
  const ids=new Set();
  const item=x=>{check(x&&typeof x.id==='string'&&x.id&&!ids.has(x.id));ids.add(x.id)};
  const validTags=t=>t===undefined||(Array.isArray(t)&&t.every(v=>typeof v==='string'));
  check(validTags(s.tagSuggestions));
  check(s.completed===undefined||(Array.isArray(s.completed)&&s.completed.every(h=>h&&typeof h.title==='string'&&typeof h.source==='string'&&typeof h.url==='string'&&typeof h.ref==='string'&&typeof h.id==='string'&&validTags(h.tags)&&(h.color===undefined||isCustomColor(h.color))&&Number.isFinite(h.at))));
  const card=x=>{item(x);check(validTags(x.tags));check(['url','title','note','icon'].every(k=>typeof x[k]==='string')&&x.url.length)};
  const group=c=>{item(c);check(typeof c.name==='string'&&Array.isArray(c.tags)&&c.tags.every(t=>typeof t==='string')&&typeof c.color==='string'&&Array.isArray(c.cards));c.cards.forEach(card)};
  s.collections.forEach(group);
  const roots=new Set(s.collections.filter(c=>!c.parentId).map(c=>c.id));
  check(s.collections.every(c=>c.parentId==null||roots.has(c.parentId)));
  check(s.next.every(n=>ids.has(n))&&new Set(s.next).size===s.next.length);
  for(const t of s.trash){check(t&&['group','card'].includes(t.kind));(t.kind==='group'?group:card)(t.value);
    if(t.children!==undefined){
      check(t.kind==='group' && Array.isArray(t.children) && (!t.value.parentId || !t.children.length));
      for(const child of t.children){check(child?.value?.parentId===t.value.id && Number.isInteger(child.index));group(child.value)}
    }
  }
  check(s.imports.every(x=>typeof x==='string')&&['compact','list','card','grid'].includes(s.view)&&['manual','alpha','star','created','modified'].includes(s.sort));
  return s;
}
export const matches=(title,url,query)=>query.toLowerCase().trim().split(/\s+/).every(word=>(title+' '+url).toLowerCase().includes(word));

export function tabTags(workspace) {
  const used = workspace.collections.flatMap(c => c.cards.flatMap(x => x.tags || []));
  return [...new Set(used)].sort((a,b) => a.localeCompare(b));
}

export function byUrl(collections) {
  const urls = new Map();
  for (const c of collections) for (const x of c.cards) {
    if (!urls.has(x.url)) urls.set(x.url, []);
    urls.get(x.url).push({c,x});
  }
  return urls;
}

export function normalizeWorkspace(s) {
  const vocabulary = new Set(s.tagSuggestions || []);
  function migrate(c) {
    for (const t of c.tags || []) vocabulary.add(t);
    for (const x of c.cards) {
      if (c.tags?.length) x.tags = [...new Set([...(x.tags || []), ...c.tags])];
      else x.tags ||= [];
    }
    if (!c.tags || c.tags.length) c.tags = [];
  }
  for (const c of s.collections) migrate(c);
  for (const t of s.trash) {
    if (t.kind === 'group') {migrate(t.value);for(const child of t.children||[])migrate(child.value)}
    else t.value.tags ||= [];
  }
  s.tagSuggestions = [...vocabulary];
  s.completed ||= [];
  pruneReminders(s);
  if (s.next.length) {
    const requested = new Set(s.next);
    const groups = new Map();
    const urls = new Map();
    for (const c of s.collections) {
      const expand = requested.has(c.id);
      if (expand) groups.set(c.id,c.cards.map(x=>x.id));
      for (const x of c.cards) if (expand || requested.has(x.id)) urls.set(x.id,x.url);
    }
    const queue = [], seen = new Set();
    function append(id) {
      const url = urls.get(id);
      if (url && !seen.has(url)) { seen.add(url); queue.push(id); }
    }
    for (const id of s.next) {
      if (groups.has(id)) groups.get(id).forEach(append);
      else append(id);
    }
    s.next = queue;
  }
  if (s.layoutVersion !== 3) { s.view = 'list'; s.layoutVersion = 3; }
  return s;
}

// Keep the original when a move would collide with a saved URL.
export function moveDestinations(groups, ids) {
  const selectedUrls = new Set();
  for (const group of groups) for (const card of group.cards)
    if (ids.has(card.id)) selectedUrls.add(card.url);
  return groups.filter(group => {
    const present = new Set(group.cards.map(card => card.url));
    for (const url of selectedUrls) if (!present.has(url)) return true;
    return false;
  });
}

export function moveCards(s, ids, to) {
  const urls = new Set(to.cards.map(x=>x.url));
  let moved = 0, skipped = 0;
  for (const c of s.collections) {
    if (c.id === to.id) continue;
    c.cards = c.cards.filter(x => {
      if (!ids.has(x.id)) return true;
      if (urls.has(x.url)) { skipped++; return true; }
      urls.add(x.url);
      to.cards.push(x);
      moved++;
      c.modified = to.modified = Date.now();
      return false;
    });
  }
  if (moved) to.collapsed = false;
  return {moved,skipped};
}

export function reorderCard(group, sourceId, anchorId, after) {
  const from = group.cards.findIndex(card => card.id === sourceId);
  const anchor = group.cards.findIndex(card => card.id === anchorId);
  if (from < 0 || anchor < 0 || from === anchor) return false;
  const to = anchor + Number(after) - Number(from < anchor);
  if (from === to) return false;
  const [card] = group.cards.splice(from,1);
  group.cards.splice(to,0,card);
  group.modified = Date.now();
  return true;
}

export function markCompleted(s,ids,at=Date.now()){
  const paths=hierarchy(s.collections);
  const completedRefs=new Set(s.completed.map(event=>event.ref));
  const completedUrls=new Set(s.completed.map(event=>event.url));
  const additions=[];
  for(const collection of s.collections){
    for(const card of collection.cards){
      if(!ids.has(card.id)||completedRefs.has(card.id)||completedUrls.has(card.url))continue;
      additions.push({id:id(),ref:card.id,title:card.title,url:card.url,source:paths.path(collection),color:colorHex(collectionColor(collection,paths)),tags:[...(card.tags||[])],at});
      completedUrls.add(card.url);
    }
  }
  s.completed=[...additions,...s.completed];
  return additions.length;
}

export function undoCompletion(s, historyId) {
  s.completed=s.completed.filter(event=>event.id!==historyId);
}

export function completionMonth(at){
  const date=new Date(at);
  return date.getFullYear()+'-'+String(date.getMonth()+1).padStart(2,'0');
}

export function updateLink(s, id, title, url) {
  if (!title || !web(url)) throw Error('Enter a title and an HTTP or HTTPS URL.');
  for (const group of s.collections) {
    const card = group.cards.find(x => x.id === id);
    if (!card) continue;
    if (group.cards.some(x => x.id !== id && x.url === url)) throw Error('This URL is already in the collection.');
    if (card.url !== url) card.icon = '';
    Object.assign(card, {title, url});
    group.modified = Date.now();
    return;
  }
  throw Error('This link has been removed.');
}

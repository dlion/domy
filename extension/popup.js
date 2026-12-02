import {hierarchy} from './hierarchy.js';
import {access} from './db.js';
import {collection, makeCard, web, addNext, tabTags} from './model.js';

const $ = selector => document.querySelector(selector);
const form = $('form'), destination = $('#destination'), name = $('#new-name');
const feedback = $('#feedback'), tags = $('#tags'), next = $('#next');
$('#open-domy').onclick = () => chrome.tabs.create({url:chrome.runtime.getURL('index.html')});

async function init() {
  const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
  if (!web(tab?.url)) {
    feedback.textContent = 'Open a web page to save it to a collection.';
    return;
  }
  $('#host').textContent = new URL(tab.url).hostname;
  $('#page-title').textContent = tab.title || tab.url;
  const icon = new URL(chrome.runtime.getURL('/_favicon/'));
  icon.searchParams.set('pageUrl',tab.url);
  icon.searchParams.set('size','32');
  $('#icon').onload = () => { $('#icon').hidden = false; };
  $('#icon').src = icon.href;

  const state = await access();
  const copies = state.collections.filter(c => c.cards.some(x => x.url === tab.url));
  const queued = new Set(state.next);
  const alreadyQueued = copies.some(c => c.cards.some(x => x.url === tab.url && queued.has(x.id)));
  const tree = hierarchy(state.collections);
  for (const c of tree.ordered) destination.add(new Option(tree.path(c),c.id));
  destination.add(new Option('＋ New collection…',''));
  destination.value = copies.find(c => c.id === state.recent)?.id ?? copies[0]?.id ??
    state.collections.find(c => c.id === state.recent)?.id ?? state.collections[0]?.id ?? '';
  next.checked = next.disabled = alreadyQueued;
  if (alreadyQueued) $('#queue-label').textContent = 'Already in Next';

  let chosenTags = new Set();
  function updateDestination() {
    const group = state.collections.find(c => c.id === destination.value);
    const saved = group?.cards.find(x => x.url === tab.url);
    name.hidden = Boolean(group);
    name.required = !group;
    $('#copies').textContent = copies.length ? 'Saved in ' + copies.map(c => tree.path(c)).join(', ') : '';
    $('#copies').hidden = !copies.length;
    $('#save').textContent = saved ? 'Done' : group ? 'Save to ' + tree.path(group) : 'Create collection & save';
    chosenTags = new Set();
    tags.value = '';
    $('#tag-editor summary').textContent = saved?.tags?.length ? 'Tags · ' + saved.tags.join(', ') : 'Add tags';
    const suggestions = $('#suggestions');
    suggestions.replaceChildren();
    for (const tag of tabTags(state)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = tag;
      button.disabled = Boolean(saved?.tags?.includes(tag));
      button.setAttribute('aria-pressed',String(button.disabled));
      button.onclick = () => {
        if (chosenTags.has(tag)) chosenTags.delete(tag); else chosenTags.add(tag);
        button.setAttribute('aria-pressed',String(chosenTags.has(tag)));
      };
      suggestions.append(button);
    }
  }
  destination.onchange = () => { updateDestination(); if (!name.hidden) name.focus(); };
  updateDestination();
  form.hidden = false;
  form.onsubmit = async event => {
    event.preventDefault();
    $('#save').disabled = true;
    try {
      await access(s => {
        let c = s.collections.find(group => group.id === destination.value);
        if (!c) {
          if (destination.value) throw Error('Collection removed. Reopen this popup.');
          const title = name.value.trim();
          if (!title) throw Error('Enter a collection name.');
          if (s.collections.some(group => !group.parentId && group.name === title)) throw Error('This collection already exists. Choose it from the list.');
          c = collection(title);
          s.collections.push(c);
        }
        let x = c.cards.find(card => card.url === tab.url);
        if (!x) {
          x = makeCard(tab.url,tab.title,'',tab.favIconUrl);
          c.cards.push(x);
          c.modified = Date.now();
        }
        const additions = [...chosenTags,...tags.value.split(',').map(t => t.trim()).filter(Boolean)];
        if (additions.length) {
          x.tags = [...new Set([...(x.tags || []),...additions])];
          c.modified = Date.now();
        }
        if (next.checked && !next.disabled) addNext(s,[x.id]);
        s.recent = c.id;
      });
      window.close();
    } catch (error) {
      feedback.textContent = error.message;
      $('#save').disabled = false;
    }
  };
}
init().catch(error => { feedback.textContent = error.message; });

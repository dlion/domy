import {collectionColor,colorHex} from './collection-colors.js';
import {accentPalette} from './contrast.js';
import {el} from './ui.js';
import {hierarchy} from './hierarchy.js';
import {access} from './db.js';
import {collection, makeCard, web, tabTags} from './model.js';

const $ = selector => document.querySelector(selector);
const form = $('form'), destination = $('#destination'), name = $('#new-name');
const feedback = $('#feedback'), tags = $('#tags');
$('#open-domy').onclick = () => chrome.tabs.create({url:chrome.runtime.getURL('index.html')});

function tagTint(node,group,tree) {
  if (!group) return;
  const color=colorHex(collectionColor(group,tree));
  const palette=accentPalette(color);
  node.style.setProperty('--tag-tint',color);
  node.style.setProperty('--tag-ink','light-dark('+palette.light+', '+palette.dark+')');
}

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
  const tree = hierarchy(state.collections), copies = [], available = [];
  for (const group of tree.ordered) {
    const card = group.cards.find(x => x.url === tab.url);
    if (card) copies.push({group,card});
    else available.push(group);
  }
  for (const group of available) destination.add(new Option(tree.path(group),group.id));
  destination.add(new Option('＋ New collection…',''));
  destination.value = available.find(group => group.id === state.recent)?.id ?? available[0]?.id ?? '';

  if (copies.length) {
    const saved=$('#copies');
    saved.hidden=false;
    for (const {group,card} of copies) {
      const row=el('li','','saved-copy');
      tagTint(row,group,tree);
      row.append(el('span',tree.path(group),'saved-path'));
      for (const tag of card.tags || []) row.append(el('span','#'+tag,'popup-tag'));
      saved.querySelector('ul').append(row);
    }
  }

  const chosenTags = new Set();
  const suggestions = $('#suggestions');
  for (const tag of tabTags(state)) {
    const button = el('button','#'+tag,'popup-tag');
    button.type = 'button';
    button.setAttribute('aria-label',tag);
    button.setAttribute('aria-pressed','false');
    button.onclick = () => {
      if (chosenTags.has(tag)) chosenTags.delete(tag); else chosenTags.add(tag);
      button.setAttribute('aria-pressed',String(chosenTags.has(tag)));
    };
    suggestions.append(button);
  }

  function updateDestination() {
    const group = state.collections.find(c => c.id === destination.value);
    name.hidden = Boolean(group);
    name.required = !group;
    $('#save').textContent = group ? 'Save to ' + tree.path(group) : 'Create collection & save';
    suggestions.style.removeProperty('--tag-tint');
    suggestions.style.removeProperty('--tag-ink');
    tagTint(suggestions,group,tree);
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
        if (c.cards.some(card => card.url === tab.url))
          throw Error('This link is already saved in that collection. Reopen this popup to refresh destinations.');
        const card = makeCard(tab.url,tab.title,'',tab.favIconUrl);
        const additions = [...chosenTags,...tags.value.split(',').map(t => t.trim()).filter(Boolean)];
        card.tags = [...new Set(additions)];
        c.cards.push(card);
        c.modified = Date.now();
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

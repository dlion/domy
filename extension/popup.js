import {tabOrigin,rememberOrigin} from './tab-origin.js';
import {rankLinks,replaceSavedLink,undoReplacement} from './replace.js';
import {collectionColor,colorHex} from './collection-colors.js';
import {accentPalette} from './contrast.js';
import {el} from './ui.js';
import {hierarchy} from './hierarchy.js';
import {access} from './db.js';
import {collection, makeCard, web, tabTags, matches} from './model.js';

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

function setupReplacement(state, tree, tab, originId) {
  const links = rankLinks(tree.ordered,tab,originId);
  const suggestions = links.filter(link => link.origin || link.sameSite);
  if (!suggestions.length) return;
  const modes = $('#modes'), panel = $('#replace'), lookup = $('#lookup');
  const results = $('#matches'), update = $('#update'), undo = $('#undo');
  const newMode = $('#new-mode'), updateMode = $('#update-mode');
  const origin = suggestions.find(link => link.origin);
  const choose = $('#choose'), more = $('#more');
  const batchSize = 3;
  let candidates, shown, heading;
  lookup.hidden = Boolean(origin);
  choose.hidden = !origin;
  const reminderIds = new Set(state.reminders.filter(r => r.kind === 'card').map(r => r.targetId));
  let selected, receipt;

  function select(target, row) {
    selected = target;
    results.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed','false');
    row?.setAttribute('aria-pressed','true');
    update.disabled = !target;
    $('#reminder-note').hidden = !target || !reminderIds.has(target.card.id);
  }

  function appendResults() {
    const end = Math.min(shown + batchSize,candidates.length);
    for (const target of candidates.slice(shown,end)) {
      const {group,card} = target;
      const path = tree.path(group);
      const section = target.origin ? 'Opened from' : target.sameSite ? 'From this website' : 'Search results';
      if (section !== heading) {
        results.append(el('h2',section));
        heading = section;
      }
      const row = el('button','','replace-row');
      row.type = 'button';
      row.setAttribute('aria-pressed','false');
      tagTint(row,group,tree);
      row.append(el('small',path),el('strong',card.title),el('small',card.url));
      row.onclick = () => select(target,row);
      results.append(row);
      if (lookup.hidden && target === origin) select(target,row);
    }
    shown = end;
    more.hidden = shown === candidates.length;
    more.textContent = 'Show ' + Math.min(batchSize,candidates.length - shown) + ' more';
  }

  function showResults() {
    const query = lookup.value.trim();
    results.replaceChildren();
    select(null);
    heading = null;
    shown = 0;
    if (lookup.hidden) candidates = [origin];
    else if (!query) candidates = suggestions;
    else candidates = links.filter(({card,group}) => matches(card.title,tree.path(group)+' '+card.url,query));
    appendResults();
    if (!shown) results.append(el('small','No matching links.'));
    results.scrollTop = 0;
  }

  more.onclick = () => {
    const firstNewIndex = shown;
    appendResults();
    const firstNewRow = results.querySelectorAll('.replace-row')[firstNewIndex];
    firstNewRow.focus();
    firstNewRow.scrollIntoView({block:'nearest'});
  };

  choose.onclick = () => {
    lookup.hidden = !lookup.hidden;
    choose.textContent = lookup.hidden ? 'Choose another link' : 'Back to original link';
    lookup.value = '';
    showResults();
    if (!lookup.hidden) lookup.focus();
  };

  function setMode(updating) {
    newMode.setAttribute('aria-pressed',String(!updating));
    updateMode.setAttribute('aria-pressed',String(updating));
    form.hidden = updating;
    panel.hidden = !updating;
    feedback.textContent = '';
    if (updating && !results.childElementCount) showResults();
  }

  async function sync(cardId) {
    await Promise.all([
      rememberOrigin(tab.id,cardId),
      chrome.runtime.sendMessage({type:'sync-reminders'}).catch(error => console.warn(error))
    ]);
  }

  update.onclick = async () => {
    const target = selected;
    const changeTitle = $('#update-title').checked;
    panel.inert = modes.inert = true;
    try {
      const current = await chrome.tabs.get(tab.id);
      if (current.url !== tab.url) throw Error('The page changed. Reopen DOMY to update this link.');
      await access(workspace => {
        receipt = replaceSavedLink(workspace,target,tab,changeTitle);
      });
      modes.hidden = panel.hidden = $('#copies').hidden = true;
      feedback.textContent = '';
      await sync(target.card.id);
      $('#receipt').hidden = false;
      undo.focus();
    } catch (error) {
      feedback.textContent = error.message;
      panel.inert = modes.inert = false;
    }
  };
  undo.onclick = async () => {
    undo.disabled = true;
    try {
      await access(workspace => undoReplacement(workspace,receipt));
      await sync(originId);
      $('#receipt').hidden = true;
      feedback.textContent = 'Previous link restored.';
    } catch (error) {
      feedback.textContent = error.message;
      undo.disabled = false;
    }
  };
  modes.hidden = false;
  newMode.onclick = () => setMode(false);
  updateMode.onclick = () => setMode(true);
  lookup.oninput = showResults;
  setMode(Boolean(origin));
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

  const [state,originId] = await Promise.all([access(),tabOrigin(tab.id)]);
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
  if (!copies.length) setupReplacement(state,tree,tab,originId);
  form.onsubmit = async event => {
    event.preventDefault();
    $('#save').disabled = true;
    $('#modes').inert = true;
    let savedId;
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
        savedId = card.id;
        c.modified = Date.now();
        s.recent = c.id;
      });
      await rememberOrigin(tab.id,savedId);
      window.close();
    } catch (error) {
      feedback.textContent = error.message;
      $('#save').disabled = false;
      $('#modes').inert = false;
    }
  };
}
init().catch(error => { feedback.textContent = error.message; });

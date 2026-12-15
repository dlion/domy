import {updateLink} from './model.js';

function words(title) {
  return new Set(title.toLowerCase().match(/[\p{L}\p{N}]+/gu));
}

export function rankLinks(groups, tab, originId) {
  const page = new URL(tab.url);
  const path = page.pathname.split('/').filter(Boolean);
  const title = words(tab.title || '');
  const links = [];
  for (const group of groups) {
    if (group.cards.some(card => card.url === tab.url)) continue;
    for (const card of group.cards) {
      let url;
      try { url = new URL(card.url); } catch { continue; }
      const sameSite = page.hostname === url.hostname;
      let depth = 0, similarity = 0;
      if (sameSite) {
        const parts = url.pathname.split('/').filter(Boolean);
        while (depth < path.length && path[depth] === parts[depth]) depth++;
        const tokens = words(card.title);
        let shared = 0;
        for (const token of tokens) if (title.has(token)) shared++;
        similarity = shared / Math.max(1,title.size + tokens.size - shared);
      }
      links.push({group,card,origin:card.id === originId,sameSite,depth,similarity});
    }
  }
  return links.sort((a,b) => b.origin - a.origin || b.sameSite - a.sameSite ||
    b.depth - a.depth || b.similarity - a.similarity);
}

function currentCard(state, groupId, expected) {
  const group = state.collections.find(item => item.id === groupId);
  const saved = group?.cards.find(item => item.id === expected.id);
  if (!saved || saved.url !== expected.url || saved.title !== expected.title)
    throw Error('This link changed. Reopen DOMY and choose it again.');
  return saved;
}

function isReminderFor(reminder, card) {
  return reminder.kind === 'card' && reminder.targetId === card.id;
}

export function replaceSavedLink(state, {group,card}, tab, updateTitle) {
  const saved = currentCard(state,group.id,card);
  if (saved.url === tab.url) throw Error('This page is already saved here.');
  const before = {url:saved.url,title:saved.title,icon:saved.icon};
  const reminder = state.reminders.find(item => isReminderFor(item,saved));
  const history = state.completed.filter(event => event.ref === saved.id);
  updateLink(state,saved.id,updateTitle ? tab.title || tab.url : saved.title,tab.url);
  saved.icon = tab.favIconUrl || '';
  if (reminder) state.reminders.splice(state.reminders.indexOf(reminder),1);
  for (const event of history) event.ref = '';
  return {groupId:group.id,before,after:{id:saved.id,url:saved.url,title:saved.title},
    reminder,historyIds:history.map(event => event.id)};
}

export function undoReplacement(state, {groupId,before,after,reminder,historyIds}) {
  const saved = currentCard(state,groupId,after);
  if (state.reminders.some(item => isReminderFor(item,saved) || item.id === reminder?.id)
      || state.completed.some(event => event.ref === saved.id))
    throw Error('This link has a new reminder or completion. Undo cancelled.');
  updateLink(state,saved.id,before.title,before.url);
  saved.icon = before.icon;
  if (reminder) state.reminders.push(reminder);
  for (const event of state.completed) {
    if (!event.ref && historyIds.includes(event.id)) event.ref = saved.id;
  }
}

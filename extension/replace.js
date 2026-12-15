import {updateLink} from './model.js';

// Keep the series, season, host and other parameters in the comparison.
function episode(url) {
  let page;
  try { page = new URL(url); } catch { return null; }
  const path = page.pathname.match(/^(.*\/)(ep(?:isode|isodio)?[-_/]?)(\d{1,6})\/?$/i);
  const keys = [...page.searchParams.keys()].filter(key => /^(ep|episode|episodio)$/i.test(key));
  if (Number(Boolean(path)) + keys.length !== 1) return null;
  const number = path ? path[3] : page.searchParams.get(keys[0]);
  if (!/^\d{1,6}$/.test(number)) return null;
  if (path) page.pathname = path[1] + path[2] + '_';
  else page.searchParams.set(keys[0], '_');
  page.searchParams.sort();
  return {series:page.href, number:Number(number)};
}

export function episodeMatches(groups, url) {
  const current = episode(url);
  if (!current) return [];
  const matches = [];
  for (const group of groups) {
    for (const card of group.cards) {
      const previous = episode(card.url);
      if (previous?.series === current.series && previous.number < current.number)
        matches.push({group,card,from:previous.number,to:current.number});
    }
  }
  return matches;
}

export function replaceSavedLink(state, {group,card}, tab) {
  const destination = state.collections.find(item => item.id === group.id);
  const saved = destination?.cards.find(item => item.id === card.id);
  if (!saved || saved.url !== card.url || saved.title !== card.title)
    throw Error('This link changed. Reopen DOMY and choose it again.');
  if (saved.url === tab.url) throw Error('This page is already saved here.');
  updateLink(state,saved.id,tab.title || tab.url,tab.url);
  saved.icon = tab.favIconUrl || '';
  // Completion belongs to the previous page. Reminders follow the saved slot.
  for (const event of state.completed) {
    if (event.ref === saved.id) event.ref = '';
  }
}

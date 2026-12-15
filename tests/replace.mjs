import test from 'node:test';
import assert from 'node:assert/strict';
import {initial,collection,makeCard,markCompleted,validate} from '../extension/model.js';
import {episodeMatches,replaceSavedLink} from '../extension/replace.js';

const series = 'https://www.animesaturn.net/anime/black-clover-FvRae/ep-';
const anime = collection('Anime');
anime.cards.push(makeCard(series+'2','Black Clover 2'));
test('suggests a later episode only for the same series', () => {
  const [match] = episodeMatches([anime],series+'3');
  assert.equal(match.card,anime.cards[0]);
  assert.deepEqual([match.from,match.to],[2,3]);
  for (const url of [series+'1',series+'2',series+'3?season=2',series.replace('clover','other')+'3',
    series.replace('.net','.org')+'3','https://example.org/article/3'])
    assert.deepEqual(episodeMatches([anime],url),[]);
});

test('keeps ambiguous matches separate and respects other query parameters', () => {
  const group = collection('Other');
  group.cards.push(makeCard('https://example.org/show?episode=1&s=2','One'),
    makeCard('https://example.org/show?s=2&episode=2','Two'));
  assert.equal(episodeMatches([group],'https://example.org/show?s=2&episode=3').length,2);
  assert.equal(episodeMatches([group],'https://example.org/show?s=3&episode=3').length,0);
});

test('replacing a saved page retains its metadata and keeps the previous completion in history', () => {
  const state = initial(), group = structuredClone(anime);
  state.collections.push(group);
  const card = group.cards[0];
  card.tags = ['watch'];
  card.note = 'with friends';
  state.reminders.push({kind:'card',targetId:card.id,id:'alarm',dueAt:Date.now()+60000,snoozes:0});
  markCompleted(state,new Set([card.id]));
  const snapshot = structuredClone({group,card});
  const tab = {url:series+'3',title:'Episode 3',favIconUrl:'https://example.org/icon.png'};
  replaceSavedLink(state,snapshot,tab);
  assert.deepEqual(group.cards,[{...snapshot.card,title:tab.title,url:tab.url,icon:tab.favIconUrl}]);
  assert.equal(state.reminders[0].targetId,card.id);
  assert.equal(state.completed[0].url,series+'2');
  assert.equal(markCompleted(state,new Set([card.id])),1);
  validate(state);
  assert.throws(()=>replaceSavedLink(state,snapshot,{url:series+'4'}),/changed/);
  const duplicate = makeCard(series+'4','Four');
  group.cards.push(duplicate);
  assert.throws(()=>replaceSavedLink(state,{group,card},duplicate),/already/);
  assert.equal(card.url,tab.url);
});

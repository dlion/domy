import test from 'node:test';
import assert from 'node:assert/strict';
import {initial,collection,makeCard,markCompleted,validate} from '../extension/model.js';
import {rankLinks,replaceSavedLink,undoReplacement} from '../extension/replace.js';

const tab = {url:'https://example.org/course/next',title:'New lesson',favIconUrl:'https://example.org/icon.png'};

test('origin takes priority across sites, then hostname, shared path and title', () => {
  const group = collection('Reading');
  group.cards.push(makeCard('https://elsewhere.test/','Other'),
    makeCard('https://example.org/book','Book'),
    makeCard('https://example.org/course/a','Intro'),
    makeCard('https://example.org/course/b','Previous lesson'),
    makeCard('https://another.test/hash#1','Original'));
  const duplicate = collection('Already saved');
  duplicate.cards.push(makeCard(tab.url,'Same'),makeCard('https://example.org/course/c','Third'));
  const ranked = rankLinks([group,duplicate],tab,group.cards[4].id);
  assert.deepEqual(ranked.map(x=>x.card.title),['Original','Previous lesson','Intro','Book','Other']);
  assert.ok(ranked[0].origin);
  assert.equal(rankLinks([group],tab,'removed')[0].origin,false);
});

function fixture() {
  const state = initial(), group = collection('Reading');
  const card = makeCard('https://old.test/start','Custom title','Keep me','old.png');
  card.tags = ['watch'];
  group.cards.push(card);
  state.collections.push(group);
  const reminder = {kind:'card',targetId:card.id,id:'alarm',dueAt:Date.now()+60000,snoozes:2};
  state.reminders.push(reminder,{...reminder,kind:'group',targetId:group.id,id:'other'});
  markCompleted(state,new Set([card.id]));
  return {state,group,card,target:structuredClone({group,card})};
}

test('manual replacement removes only the old page reminder and leaves history intact', () => {
  const {state,group,card,target} = fixture();
  replaceSavedLink(state,target,tab,true);
  assert.deepEqual(group.cards,[{...target.card,title:tab.title,url:tab.url,icon:tab.favIconUrl}]);
  assert.deepEqual(state.reminders.map(r=>r.id),['other']);
  assert.equal(state.completed[0].url,target.card.url);
  assert.equal(markCompleted(state,new Set([card.id])),1);
  validate(state);
  assert.throws(()=>replaceSavedLink(state,target,tab,true),/changed/);
});

test('keeping a custom title and undoing restores the old reminder, icon and completion', () => {
  const {state,card,target} = fixture();
  const old = structuredClone(state);
  const receipt = replaceSavedLink(state,target,tab,false);
  assert.equal(card.title,target.card.title);
  card.tags.push('added elsewhere');
  undoReplacement(state,receipt);
  assert.deepEqual(card,{...target.card,tags:['watch','added elsewhere']});
  assert.deepEqual(state.completed,old.completed);
  assert.deepEqual(state.reminders.find(r=>r.id==='alarm'),old.reminders[0]);
  validate(state);
});

test('concurrent duplicates, edits or a new reminder prevent conflicting writes', () => {
  const {state,group,card,target} = fixture();
  group.cards.push(makeCard(tab.url,'Duplicate'));
  assert.throws(()=>replaceSavedLink(state,target,tab,true),/already/);
  assert.equal(state.reminders.length,2);
  group.cards.pop();
  const receipt = replaceSavedLink(state,target,tab,true);
  state.reminders.push({...receipt.reminder,id:'new'});
  assert.throws(()=>undoReplacement(state,receipt),/new reminder/);
  state.reminders.pop();
  card.title = 'Revised';
  assert.throws(()=>undoReplacement(state,receipt),/changed/);
  assert.equal(card.url,tab.url);
});

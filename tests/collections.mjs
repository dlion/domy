import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { initial, collection, makeCard, markCompleted, completionMonth, moveCards, normalizeWorkspace } from '../extension/model.js';

describe('Given two collections containing the same URL', () => {
  let workspace, first, second, original, copy;
  beforeEach(() => {
    workspace = initial();
    first = collection('Reading');
    second = collection('Travel');
    original = makeCard('https://example.org/article', 'Article');
    copy = makeCard(original.url, 'Trip idea');
    first.cards.push(original);
    second.cards.push(copy);
    workspace.collections.push(first, second);
  });

  it('when both links are marked as done, then Completed contains one entry', () => {
    assert.equal(markCompleted(workspace,new Set([original.id,copy.id])),1);
    assert.equal(workspace.completed[0].ref,original.id);
    assert.equal(markCompleted(workspace,new Set([copy.id])),0);
  });

  it('when moving onto an existing copy, then the original stays in place', () => {
    const result = moveCards(workspace, new Set([original.id]), second);
    assert.deepEqual(result, { moved: 0, skipped: 1 });
    assert.deepEqual(first.cards, [original]);
    assert.deepEqual(second.cards, [copy]);
  });

  it('when a link is marked directly, then its date is recorded and the bookmark survives', () => {
    markCompleted(workspace,new Set([original.id]),12345);
    assert.deepEqual(workspace.next, []);
    assert.equal(workspace.completed[0].at, 12345);
    assert.equal(workspace.completed[0].url, original.url);
    assert.deepEqual(first.cards, [original]);
  });

  it('when a legacy queue contains a collection, then it expands into unique links', () => {
    workspace.next = [first.id, copy.id];
    normalizeWorkspace(workspace);
    assert.deepEqual(workspace.next, [original.id]);
    assert.deepEqual(workspace.completed, []);
  });
});

it('editing a completed link preserves its identity and undo removes just the history entry', async () => {
  const {updateLink, undoCompletion} = await import('../extension/model.js');
  const s = initial(), c = collection('Reading'), x = makeCard('https://example.org','Original');
  c.cards.push(x,makeCard('https://example.com','Other'));
  s.collections.push(c);
  x.tags = ['docs'];
  markCompleted(s,new Set([x.id]),12345);
  assert.throws(()=>updateLink(s,x.id,'Duplicate','https://example.com'));
  updateLink(s,x.id,'Revised','https://example.org/revised');
  assert.deepEqual(x.tags,['docs']);
  assert.equal(s.completed[0].ref,x.id);
  undoCompletion(s,s.completed[0].id);
  assert.deepEqual(s.completed,[]);
  assert.deepEqual(c.cards.map(card=>card.id),[x.id,c.cards[1].id]);
  assert.deepEqual(s.next,[]);
});

it('offers a partial move into a source collection only if a selected URL can be added', async()=>{
  const {moveDestinations}=await import('../extension/model.js');
  const s=initial(),a=collection('December'),b=collection('For later'),c=collection('To Read');
  s.collections=[a,b,c];
  const x=makeCard('https://example.org/a','A'),y=makeCard('https://example.org/b','B');
  a.cards.push(x);b.cards.push(y);c.cards.push(makeCard(x.url,'Copy'));
  assert.deepEqual(moveDestinations(s.collections,new Set([x.id])),[b]);
  const ids=new Set([x.id,y.id]);
  assert.deepEqual(moveDestinations(s.collections,ids),[a,b,c]);
  assert.deepEqual(moveCards(s,ids,b),{moved:1,skipped:0});
  assert.deepEqual(b.cards,[y,x]);
});

it('completion month uses the local calendar month',()=>{
  assert.equal(completionMonth(new Date(2026,11,1).getTime()),'2026-12');
  assert.equal(completionMonth(new Date(2027,0,1).getTime()),'2027-01');
});

it('Completed keeps a snapshot of tags and inherited color at the original path',()=>{
  const s=initial(),parent=collection('Learning'),child=collection('December');
  parent.color='#153f77';
  child.parentId=parent.id;
  const card=makeCard('https://example.org','Article');
  card.tags=['reading'];
  child.cards.push(card);
  s.collections.push(parent,child);
  markCompleted(s,new Set([card.id]),12345);
  parent.color='#000000';
  card.tags.push('later');
  const [event]=s.completed;
  assert.equal(event.color,'#153f77');
  assert.equal(event.source,'Learning › December');
  assert.deepEqual(event.tags,['reading']);
});

it('reorders around a bookmark while keeping intervening links in order',async()=>{
  const {reorderCard}=await import('../extension/model.js');
  const group=collection('Reading');
  const cards=['a','b','c','d'].map(name=>makeCard('https://example.org/'+name,name));
  group.cards=[...cards];
  assert.equal(reorderCard(group,cards[0].id,cards[2].id,true),true);
  assert.deepEqual(group.cards,[cards[1],cards[2],cards[0],cards[3]]);
  assert.equal(reorderCard(group,cards[3].id,cards[1].id,false),true);
  assert.deepEqual(group.cards,[cards[3],cards[1],cards[2],cards[0]]);
  assert.equal(reorderCard(group,cards[2].id,cards[0].id,false),false);
  assert.equal(reorderCard(group,cards[2].id,'missing',true),false);
});

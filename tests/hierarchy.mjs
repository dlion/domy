import {it} from 'node:test';
import assert from 'node:assert/strict';
import {initial,collection,validate} from '../extension/model.js';
import {setParent,trashBranch,restoreBranch,hierarchy} from '../extension/hierarchy.js';

it('restores a deleted branch as one item after a backup round trip',()=>{
  let s=initial();
  const root=collection('To Read'),child=collection('Programming'),other=collection('Read');
  s.collections.push(child,other,root);
  setParent(s.collections,child,root.id);
  assert.throws(()=>setParent(s.collections,other,child.id));
  assert.throws(()=>setParent(s.collections,root,other.id));
  assert.equal(hierarchy(s.collections).path(child),'To Read › Programming');
  trashBranch(s,root.id);
  assert.deepEqual(s.collections,[other]);
  s=validate(JSON.parse(JSON.stringify(s)));
  assert.equal(s.trash.length,1);
  restoreBranch(s,s.trash[0]);
  assert.deepEqual(s.collections,[child,other,root]);
  assert.deepEqual(s.trash,[]);
});

it('accepts flat legacy archives and rejects cyclic and missing parents',()=>{
  const s=initial(),c=collection('Read');
  s.collections.push(c);
  assert.equal(validate(s),s);
  for(const parent of [c.id,'missing']){
    c.parentId=parent;
    assert.throws(()=>validate(s));
  }
});

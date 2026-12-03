import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bookmarkHtml,importBookmarks} from '../extension/bookmark-files.js';

test('CSV accepts quoted commas, line breaks and escaped quotes',()=>{
  const text='url,title,collection,note\r\nhttps://example.com,"One, two","Reading","A ""quote""\nsecond line"\r\n';
  const [group]=importBookmarks(text,'links.csv');
  assert.equal(group.name,'Reading');
  assert.equal(group.cards[0].title,'One, two');
  assert.equal(group.cards[0].note,'A "quote"\nsecond line');
});
test('generic JSON imports web links, rejects backup format and HTML escapes labels',()=>{
  const groups=importBookmarks(JSON.stringify([
    {url:'https://example.com/?x=1&y=2',title:'<One>',tags:['read']},
    {url:'javascript:throw 1'}
  ]),'links.json');
  assert.deepEqual(groups[0].cards.map(card=>card.tags),[['read']]);
  assert.match(bookmarkHtml(groups),/x=1&amp;y=2">&lt;One&gt;<\/A>/);
  assert.throws(()=>importBookmarks('{"format":"domy","version":2}','backup.json'),/Restore backup/);
});

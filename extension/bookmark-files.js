import {collection, convertToby, makeCard, web} from './model.js';
import {hierarchy} from './hierarchy.js';

function fromRows(rows, fallback) {
  const groups = new Map(), urls = new Map();
  for (const row of rows) {
    if (typeof row?.url !== 'string' || !web(row.url.trim())) continue;
    const name = typeof row.collection === 'string' && row.collection.trim() || fallback;
    if (!groups.has(name)) {
      groups.set(name, collection(name));
      urls.set(name, new Set());
    }
    const url = row.url.trim();
    if (urls.get(name).has(url)) continue;
    urls.get(name).add(url);
    const card = makeCard(url, typeof row.title === 'string' ? row.title : '',
      typeof row.note === 'string' ? row.note : '');
    if (typeof row.tags === 'string') card.tags = [...new Set(row.tags.split(',').map(t => t.trim()).filter(Boolean))];
    if (Array.isArray(row.tags)) card.tags = [...new Set(row.tags.filter(t => typeof t === 'string'))];
    groups.get(name).cards.push(card);
  }
  return [...groups.values()];
}

function readCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') {
      if (quoted && text[i+1] === '"') {field += '"'; i++;}
      else if (quoted || !field) quoted = !quoted;
      else field += char;
    } else if (!quoted && (char === ',' || char === '\n' || char === '\r')) {
      row.push(field);
      field = '';
      if (char !== ',') {
        rows.push(row);
        row = [];
        if (char === '\r' && text[i+1] === '\n') i++;
      }
    } else field += char;
  }
  if (quoted) throw Error('A CSV field has an unclosed quote.');
  if (field || row.length) rows.push([...row,field]);
  const headings = rows.shift()?.map(h => h.trim().toLowerCase()) || [];
  if (!headings.includes('url')) throw Error('CSV files need a URL column.');
  return rows.map(fields => Object.fromEntries(headings.map((h,i) => [h,fields[i]])));
}

function fromHtml(text, fallback) {
  // Template content stays inert and is never attached to the document.
  const template = document.createElement('template');
  template.innerHTML = text;
  const rows = [];
  for (const link of template.content.querySelectorAll('a[href]')) {
    const folders = [];
    for (let node = link.parentElement; node; node = node.parentElement) {
      if (node.tagName !== 'DL') continue;
      const title = node.previousElementSibling;
      const heading = title?.tagName === 'H3' ? title : node.parentElement?.querySelector(':scope > H3');
      if (heading) folders.unshift(heading.textContent.trim());
    }
    rows.push({url:link.getAttribute('href'), title:link.textContent.trim(), collection:folders.join(' › ')});
  }
  return fromRows(rows,fallback);
}

export function importBookmarks(text, filename) {
  const name = filename.replace(/\.[^.]+$/, '') || 'Imported links';
  text = text.replace(/^\uFEFF/, '');
  const extension = filename.split('.').pop().toLowerCase();
  if (extension === 'csv') return fromRows(readCsv(text),name);
  if (extension === 'html' || extension === 'htm') return fromHtml(text,name);
  const data = JSON.parse(text);
  if (data?.version === 3 && Array.isArray(data.lists)) return convertToby(data);
  if (data?.format === 'domy' || data?.format === 'schedario')
    throw Error('Use Restore backup for DOMY workspace files.');
  const rows = Array.isArray(data) ? data : data?.links;
  if (!Array.isArray(rows)) throw Error('Choose a Toby v3 export or a JSON array of links.');
  return fromRows(rows,name);
}

export function bookmarkHtml(groups) {
  const escape = value => String(value).replace(/[&<>"']/g,char => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
  })[char]);
  const tree = hierarchy(groups);
  const folder = group => {
    const links = group.cards.filter(card => web(card.url)).map(card =>
      '<DT><A HREF="'+escape(card.url)+'">'+escape(card.title)+'</A>').join('\n');
    const children = (tree.children.get(group.id) || []).map(folder).join('\n');
    return '<DT><H3>'+escape(group.name)+'</H3>\n<DL><p>\n'+links+'\n'+children+'\n</DL><p>';
  };
  return '<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n'+
    '<TITLE>DOMY bookmarks</TITLE>\n<H1>DOMY bookmarks</H1>\n<DL><p>\n'+
    groups.filter(g=>!g.parentId).map(folder).join('\n')+'\n</DL><p>\n';
}

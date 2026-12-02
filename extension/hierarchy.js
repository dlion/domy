// One level of nesting. Bookmarks and Next keep their original identifiers.
export function hierarchy(groups) {
  const byId = new Map(groups.map(c => [c.id, c]));
  const children = new Map(), positions = new Map();
  for (const c of groups) {
    if (!children.has(c.parentId)) children.set(c.parentId, []);
    positions.set(c.id,children.get(c.parentId).length);
    children.get(c.parentId).push(c);
  }
  const roots = groups.filter(c => !c.parentId);
  return {
    byId, children, positions,
    ordered: roots.flatMap(c => [c, ...(children.get(c.id) || [])]),
    path(c) {
      const parent = byId.get(c.parentId);
      return parent ? parent.name + ' › ' + c.name : c.name;
    }
  };
}

export function setParent(groups, group, parentId) {
  if (parentId) {
    const parent = groups.find(c => c.id === parentId);
    if (!parent || parent.parentId || parent.id === group.id || groups.some(c => c.parentId === group.id))
      throw Error('Choose a top-level collection. Only one level of nesting is supported.');
    group.parentId = parentId;
  } else delete group.parentId;
}

export function trashBranch(s, id) {
  const index = s.collections.findIndex(c => c.id === id);
  if (index < 0) return [];
  const value = s.collections[index], children = [];
  const sourcePath = hierarchy(s.collections).path(value);
  s.collections = s.collections.filter((c, i) => {
    if (c.parentId === id) children.push({value:c, index:i});
    return c.id !== id && c.parentId !== id;
  });
  s.trash.push({kind:'group', value, index, children, sourcePath});
  return [value, ...children.map(entry => entry.value)];
}

export function restoreBranch(s, entry) {
  const items = [entry, ...(entry.children || [])].sort((a,b) => a.index-b.index);
  if (entry.value.parentId && !s.collections.some(c => c.id === entry.value.parentId && !c.parentId))
    delete entry.value.parentId;
  for (const item of items) s.collections.splice(item.index, 0, item.value);
  s.trash = s.trash.filter(t => t !== entry);
}

export function moveSibling(groups, id, step) {
  const index = groups.findIndex(c => c.id === id);
  if (index < 0 || ![-1, 1].includes(step)) return;
  for (let to = index + step; to >= 0 && to < groups.length; to += step) {
    if (groups[to].parentId === groups[index].parentId) {
      [groups[to], groups[index]] = [groups[index], groups[to]];
      return;
    }
  }
}

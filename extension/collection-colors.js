export const collectionColors=[
  ['','Indigo','#6669c7'],['Verde','Sage','#75937a'],['Blu','Ocean','#4276ac'],
  ['Ambra','Ochre','#ad732e'],['Rosa','Rose','#b65a7a'],['Red','Red','#c54d4d']
];

export const isCustomColor=value=>typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value);
export const colorHex=key=>isCustomColor(key)?key:collectionColors.find(([id])=>id===key)?.[2]||collectionColors[0][2];
export const inheritsColor=group=>Boolean(group.parentId&&(group.inheritColor??!group.color));
export const collectionColor=(group,tree)=>inheritsColor(group)?tree.byId.get(group.parentId)?.color||'':group.color;

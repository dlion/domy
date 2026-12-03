const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
export const validReminderTime = value => typeof value === 'string' && timePattern.test(value);
export const reminderKey = (kind,targetId) => kind+':'+targetId;

export function reminderTargets(groups) {
  const targets=new Map();
  for(const group of groups){
    targets.set(reminderKey('group',group.id),{group,title:group.name});
    for(const card of group.cards)targets.set(reminderKey('card',card.id),{group,card,title:card.title});
  }
  return targets;
}

export function validReminders(reminders) {
  if(!Array.isArray(reminders))return false;
  const ids=new Set(), targets=new Set();
  for(const reminder of reminders){
    if(!reminder||!['group','card'].includes(reminder.kind)
      || typeof reminder.id!=='string'||!reminder.id||ids.has(reminder.id)
      || typeof reminder.targetId!=='string'||!reminder.targetId
      || !validDate(reminder.dueAt)||!Number.isSafeInteger(reminder.snoozes)||reminder.snoozes<0
      || (reminder.processedAt!=null&&!validDate(reminder.processedAt))
      || (reminder.delivery!==undefined&&!['sent','blocked','failed'].includes(reminder.delivery)))return false;
    const target=reminderKey(reminder.kind,reminder.targetId);
    if(targets.has(target))return false;
    ids.add(reminder.id);targets.add(target);
  }
  return true;
}

const validDate=value=>Number.isSafeInteger(value)&&value>=0&&value<=8640000000000000;
const two=n=>String(n).padStart(2,'0');
export function localDateParts(date) {
  return {
    date:date.getFullYear()+'-'+two(date.getMonth()+1)+'-'+two(date.getDate()),
    time:two(date.getHours())+':'+two(date.getMinutes())
  };
}

export function earliestReminderMinute(now=Date.now()) {
  return localDateParts(new Date(Math.floor(now/60000)*60000+60000));
}

export function parseReminderDate(date,time,now=Date.now()) {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!validReminderTime(time))
    throw Error('Choose a date and time.');
  const value=new Date(date+'T'+time);
  if(!Number.isFinite(value.getTime()))throw Error('Choose a valid date and time.');
  const parts=localDateParts(value);
  if(parts.date!==date||parts.time!==time)throw Error('This local time does not exist. Choose a different time.');
  if(value.getTime()<=now)throw Error('Choose a time in the future.');
  return value.getTime();
}

export const requiresSnoozeConfirmation=(reminder,dueAt)=>
  Boolean(reminder&&dueAt>reminder.dueAt&&reminder.snoozes>=3);

export function saveReminder(state,kind,targetId,dueAt,time,{confirmed=false,fresh=false,now=Date.now()}={}) {
  if(!validDate(dueAt)||dueAt<=now||!validReminderTime(time))throw Error('Choose a time in the future.');
  if(!reminderTargets(state.collections).has(reminderKey(kind,targetId)))throw Error('This item is no longer available.');
  let current=state.reminders.find(r=>r.kind===kind&&r.targetId===targetId);
  if(fresh&&current&&current.dueAt<=now){
    state.reminders=state.reminders.filter(r=>r.id!==current.id);
    current=null;
  }
  if(requiresSnoozeConfirmation(current,dueAt)&&!confirmed)throw Error('Confirm that you want to keep this reminder.');
  if(current){
    if(dueAt===current.dueAt)return current;
    if(dueAt>current.dueAt)current.snoozes++;
    current.dueAt=dueAt;
    delete current.processedAt;
    delete current.delivery;
  }else{
    state.reminders.push({id:crypto.randomUUID(),kind,targetId,dueAt,snoozes:0});
  }
  state.lastReminderTime=time;
  return current||state.reminders.at(-1);
}

export function pruneReminders(state) {
  state.reminders ||= [];
  state.lastReminderTime ||= '';
  if(!state.reminders.length)return;
  const groups=[...state.collections];
  for(const entry of state.trash){
    if(entry.kind==='group')groups.push(entry.value,...(entry.children||[]).map(child=>child.value));
  }
  const known=reminderTargets(groups);
  for(const entry of state.trash){
    if(entry.kind==='card')known.set(reminderKey('card',entry.value.id),true);
  }
  state.reminders=state.reminders.filter(r=>known.has(reminderKey(r.kind,r.targetId)));
}

export function reminderSchedule(state,now=Date.now()) {
  const targets=reminderTargets(state.collections);
  const due=[];
  let next=null;
  for(const reminder of state.reminders){
    const target=targets.get(reminderKey(reminder.kind,reminder.targetId));
    if(!target||reminder.processedAt!=null)continue;
    if(reminder.dueAt<=now)due.push({reminder,target});
    else if(next===null||reminder.dueAt<next)next=reminder.dueAt;
  }
  return {due,next};
}

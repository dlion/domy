import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initial,collection,makeCard,normalizeWorkspace,validate,moveCards} from '../extension/model.js';
import {earliestReminderMinute,localDateParts,parseReminderDate,reminderSchedule,requiresSnoozeConfirmation,saveReminder} from '../extension/reminders.js';
import {trashBranch,restoreBranch} from '../extension/hierarchy.js';

const now=Date.UTC(2030,0,1);
const time='08:30';
function fixture(){
  const state=initial(), group=collection('To read'), card=makeCard('https://example.test/','Reading');
  group.cards.push(card);
  state.collections.push(group);
  return {state,group,card};
}

test('reminders accept a local date and time and reject invalid or past values',()=>{
  const date=new Date(2030,1,1,8,30);
  const parts=localDateParts(date);
  assert.equal(parseReminderDate(parts.date,parts.time,now),date.getTime());
  assert.throws(()=>parseReminderDate('2030-02-31',time,now),/does not exist|valid date/);
  assert.throws(()=>parseReminderDate('2020-01-01',time,now),/future/);
});

test('the first three postponements are immediate and the fourth requires confirmation',()=>{
  const {state,card}=fixture();
  const options={now};
  const reminder=saveReminder(state,'card',card.id,now+100,time,options);
  assert.equal(state.lastReminderTime,time);
  for(const timeOffset of [200,300,400]){
    assert.equal(requiresSnoozeConfirmation(reminder,now+timeOffset),false);
    saveReminder(state,'card',card.id,now+timeOffset,time,options);
  }
  assert.equal(reminder.snoozes,3);
  assert.throws(()=>saveReminder(state,'card',card.id,now+500,time,options),/Confirm/);
  saveReminder(state,'card',card.id,now+500,time,{now,confirmed:true});
  assert.equal(reminder.snoozes,4);
  saveReminder(state,'card',card.id,now+450,time,options);
  assert.equal(reminder.snoozes,4);
});

test('reminders follow a moved link and pause in Trash until restored',()=>{
  const {state,group,card}=fixture();
  const later=collection('Later');
  state.collections.push(later);
  const reminder=saveReminder(state,'card',card.id,now+10,time,{now});
  saveReminder(state,'group',group.id,now+30,time,{now});
  moveCards(state,new Set([card.id]),later);
  assert.equal(reminderSchedule(state,now+10).due[0].target.group,later);
  trashBranch(state,later.id);
  normalizeWorkspace(state);
  assert.equal(state.reminders.length,2);
  assert.equal(reminderSchedule(state,now+10).next,now+30);
  assert.equal(reminderSchedule(state,now+10).due.length,0);
  restoreBranch(state,state.trash[0]);
  assert.equal(reminderSchedule(state,now+11).due[0].reminder,reminder);
  reminder.processedAt=now+11;
  assert.equal(reminderSchedule(state,now+11).due.length,0);
  assert.equal(validate(JSON.parse(JSON.stringify(state))).reminders.length,2);
});

test('starting again from a collection replaces an overdue reminder without carrying its snooze count',()=>{
  const {state,card}=fixture();
  const old=saveReminder(state,'card',card.id,now+100,time,{now});
  old.snoozes=3;
  old.processedAt=now+100;
  old.delivery='failed';
  const next=saveReminder(state,'card',card.id,now+300,time,{now:now+200,fresh:true});
  assert.equal(state.reminders.length,1);
  assert.notEqual(next.id,old.id);
  assert.equal(next.snoozes,0);
  assert.equal(next.delivery,undefined);
});

test('today starts at the next whole minute and rolls over at midnight',()=>{
  assert.deepEqual(earliestReminderMinute(new Date(2030,0,1,10,17,42).getTime()),{date:'2030-01-01',time:'10:18'});
  assert.deepEqual(earliestReminderMinute(new Date(2030,0,1,23,59,59).getTime()),{date:'2030-01-02',time:'00:00'});
});

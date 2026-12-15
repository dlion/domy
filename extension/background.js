import {rememberOrigin} from './tab-origin.js';
import {access} from './db.js';
import {reminderKey,reminderSchedule,reminderTargets} from './reminders.js';

const alarmName='domy-reminders', prefix='domy-reminder:';
const notificationId=reminder=>prefix+reminder.id+':'+reminder.dueAt;
let pending=Promise.resolve();

async function showNotification(id,message){
  try{
    if(await chrome.notifications.getPermissionLevel()==='denied')return 'blocked';
    const result=await chrome.notifications.create(id,{
      type:'basic',iconUrl:chrome.runtime.getURL('icons/domy-128.png'),
      title:'DOMY reminder',message,requireInteraction:true,silent:false
    });
    return result?'sent':'failed';
  }catch(error){
    console.warn('DOMY could not display a reminder notification',error);
    return 'failed';
  }
}

async function reconcile() {
  let snapshot=await access();
  const now=Date.now();
  let {due,next}=reminderSchedule(snapshot,now);
  if(due.length){
    // Claim due reminders in storage so a worker restart cannot send them twice.
    snapshot=await access(state=>{
      ({due,next}=reminderSchedule(state,now));
      for(const {reminder} of due)reminder.processedAt=now;
    });
  }
  const targets=reminderTargets(snapshot.collections);
  const current=new Set(snapshot.reminders
    .filter(r=>r.dueAt<=now&&targets.has(reminderKey(r.kind,r.targetId)))
    .map(notificationId));
  const existing=await chrome.notifications.getAll().catch(()=>({}));
  await Promise.all(Object.keys(existing).filter(key=>key.startsWith(prefix)&&!current.has(key))
    .map(key=>chrome.notifications.clear(key).catch(()=>{})));

  if(due.length){
    const results=[];
    for(const {reminder,target} of due){
      results.push({id:reminder.id,dueAt:reminder.dueAt,
        delivery:await showNotification(notificationId(reminder),target.title+' · Review in DOMY')});
    }
    await access(state=>{
      for(const result of results){
        const reminder=state.reminders.find(r=>r.id===result.id&&r.dueAt===result.dueAt);
        if(reminder)reminder.delivery=result.delivery;
      }
    });
  }

  const alarm=await chrome.alarms.get(alarmName);
  if(next!==null){
    if(!alarm||alarm.scheduledTime!==next)await chrome.alarms.create(alarmName,{when:next});
  }else if(alarm)await chrome.alarms.clear(alarmName);

}
function schedule(){
  pending=pending.then(reconcile).catch(error=>console.error('DOMY reminder scheduling failed',error));
  return pending;
}
chrome.runtime.onMessage.addListener((message,_sender,respond)=>{
  if(message?.type==='test-reminder-notification'){
    showNotification('domy-reminder-test','Test notification from DOMY.').then(delivery=>respond({delivery}));
    return true;
  }
  if(message?.type!=='sync-reminders')return false;
  schedule().then(()=>respond({ok:true}));
  return true;
});
chrome.tabs.onRemoved.addListener(tabId => rememberOrigin(tabId,null));
chrome.alarms.onAlarm.addListener(alarm=>{if(alarm.name===alarmName)schedule()});
chrome.runtime.onStartup.addListener(schedule);
chrome.runtime.onInstalled.addListener(schedule);
chrome.notifications.onClicked.addListener(async key=>{
  if(!key.startsWith(prefix))return;
  try{
    const state=await access();
    const reminder=state.reminders.find(r=>notificationId(r)===key);
    const url=new URL(chrome.runtime.getURL('index.html'));
    url.searchParams.set('reminder',reminder?.id||'');
    await chrome.tabs.create({url:url.href});
    await chrome.notifications.clear(key);
  }catch(error){console.error('DOMY could not open the reminder',error)}
});
schedule();

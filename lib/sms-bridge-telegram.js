'use strict';
const recovery = require('./sms-recovery');
const clock = new Intl.DateTimeFormat('en-GB',{
  timeZone:'Asia/Dhaka',dateStyle:'short',timeStyle:'short'
});
const time = stamp => stamp ? clock.format(stamp)+' Dhaka' : '—';

function status(health, now=Date.now()) {
  if (!health?.lastSeen) return 'No authenticated heartbeat received.';
  const fresh=now-health.lastSeen<=recovery.HEARTBEAT_STALE;
  const command=recovery.commandState(health,now);
  const result=command && ({
    queued:'Queued. Waiting for phone acknowledgement.',
    scanned:'Inbox scan completed. Pending at scan: '+command.pending+'.',
    permission_denied:'Phone could not scan. SMS permission is off.',
    scan_failed:'Phone reported an inbox scan error.',
    expired:'Expired without a completed scan.'
  })[command.state];
  return [
    fresh ? 'Device recently connected' : 'Device heartbeat stale',
    'Last heartbeat  '+time(health.lastSeen),
    'Pending receipts  '+health.pending,
    'Forwarding  '+health.state,
    result ? 'Sync Inbox  '+result : 'Sync Inbox  No command issued'
  ].join('\n');
}

function diagnostics(health) {
  if (!health?.deviceId) return 'Detailed phone diagnostics require Bridge 1.2 and its first authenticated heartbeat.';
  const providers=['bKash','Nagad','Rocket'].filter((_,i)=>health.formatMask & (1<<i));
  return [
    'Bridge build  '+health.build,
    'SMS permission  '+(health.smsPermission?'Allowed':'Off. Restore SMS access in Android Settings.'),
    'Background work  '+(health.backgroundRestricted?'Restricted. Allow background activity.':'Allowed by Android'),
    'Battery optimization  '+(health.batteryOptimized?'On. Check the app battery setting if updates are delayed.':'Off'),
    'Last inbox scan  '+time(health.lastScan),
    'Unrecognized formats  '+(providers.join(', ')||'None reported')
  ].join('\n');
}

function activity(data) {
  const recent=(data.smsActivityEvents || []).slice(-10).reverse();
  if (!recent.length) return 'No receipt activity.';
  return recent.map(row=>{
    const stamp=Number.isSafeInteger(row.receivedStamp) ? row.receivedStamp : Date.parse(row.receivedAt);
    const amount=Number.isSafeInteger(row.amountMinor) ? '৳'+(row.amountMinor/100).toFixed(2) : '—';
    const provider=['bKash','Nagad','Rocket'].includes(row.paymentMethod) ? row.paymentMethod : 'Unknown';
    const state={verified:'Verified',review:'Manual Review',duplicate:'Duplicate Prevented',stored:'Stored'}[recovery.outcome(row.status)];
    return provider+'  '+amount+'  '+state+'\n'+time(Number.isFinite(stamp)?stamp:0);
  }).join('\n\n');
}

const keyboard={reply_markup:{inline_keyboard:[
  [{text:'Refresh Status',callback_data:'smsbridge:status'},{text:'Activity Log',callback_data:'smsbridge:activity'}],
  [{text:'Sync Inbox',callback_data:'smsbridge:sync'},{text:'Diagnostics',callback_data:'smsbridge:diagnostics'}]
]}};

function mount(bot,{data,isAdmin,save}) {
  const allowed=ctx=>ctx.chat?.type==='private' && isAdmin(ctx);
  const heading='EH SMS Bridge 1.2\n\n';
  bot.command('smsbridge',ctx=>{
    if(!allowed(ctx))return;
    return ctx.reply(heading+status(data.smsBridge),keyboard);
  });
  bot.action(/^smsbridge:(status|activity|diagnostics|sync)$/,async ctx=>{
    if(!allowed(ctx))return ctx.answerCbQuery('Admin private chat required');
    await ctx.answerCbQuery();
    const action=ctx.match[1];
    let message;
    if(action==='sync') {
      if(!data.smsBridge?.deviceId)message='Waiting for a signed-in Bridge 1.2 device heartbeat.';
      else {
        try { message=status(await recovery.queueSync(data,save)); }
        catch { message='Could not persist the command. Check database connectivity and try again.'; }
      }
    } else if(action==='activity')message='Activity Log\n\n'+activity(data);
    else if(action==='diagnostics')message='Diagnostics\n\n'+diagnostics(data.smsBridge);
    else message=status(data.smsBridge);
    try{await ctx.editMessageText(heading+message,keyboard);}
    catch(error){if(!/message is not modified/i.test(String(error?.description||error?.message)))throw error;}
  });
}

module.exports={mount,status,diagnostics,activity};

'use strict';
const {editArguments}=require('./telegram-message-sync');

async function refreshRenamedDelivery({order,item,stock,profile,oldName,recipient,today,telegram,render,save}){
 const name=String(item?.profileName||'');
 const chat=String(recipient||'');
 if(!order||!item||!stock||!profile||!name||!oldName||name===oldName||
    item.status!=='Completed'||item.profileReleasedAt||profile.active===false||
    String(item.stockId)!==String(stock.id)||String(item.stockProfileId)!==String(profile.id)||
    String(profile.assignedOrderItemId)!==String(item.id)||String(profile.customerId||'')!==chat||
    profile.profile!==name||!/^\d{5,20}$/.test(chat)||
    !/^\d{4}-\d{2}-\d{2}$/.test(item.customerExpiry||profile.customerExpiry||'')||
    (item.customerExpiry||profile.customerExpiry)<today)return 'skipped';
 if(item.profileRenameDelivery?.name===name&&item.profileRenameDelivery?.oldName===oldName&&['edited','notified'].includes(item.profileRenameDelivery.status))return item.profileRenameDelivery.status;
 const refs=(item.telegramMessages||[]).filter(r=>r.kind==='delivery'&&String(r.chatId)===chat&&Number(r.messageId)>0);
 const messages=[...new Map(refs.map(r=>[String(r.messageId),r])).values()];
 let failed=!messages.length;
 for(const ref of messages){
  try{await telegram.callApi('editMessageText',editArguments(ref,await render()));}
  catch(e){if(!/message is not modified/i.test(String(e?.description||e?.message||'')))failed=true;}
 }
 let status='edited';
 if(failed){
  try{await telegram.sendMessage(Number(chat),['PROFILE NAME UPDATED','Order: '+order.id,'Previous: '+oldName,'Current: '+name,'Use the updated profile name. Your existing order is unchanged.'].join('\n'));status='notified';}
  catch{status='failed';}
 }
 item.profileRenameDelivery={name,oldName,status,at:new Date().toISOString()};
 await save();
 return status;
}
module.exports={refreshRenamedDelivery};

"use strict";
const {createYoutubeItems}=require("./youtube-requests");
const {newYoutubeRequestId}=require("./short-ids");
const sandbox=require("./sandbox-reseller");

// Shared order and ledger record builder, used by both channel adapters.
// Channel adapters perform authorization and duplicate checks before calling.
function createResellerYoutubeRecords(data,{resellerId,type,emails,email,unit,source="reseller_telegram",createdAt=new Date().toISOString(),channelMeta}){
 const id=String(resellerId),r=data.resellers?.[id];
 if(!r?.active||!r.creditAuthorized)throw Error("Active reseller credit access is required");
 if(!Number.isFinite(unit)||!(unit>0))throw Error("YouTube reseller price is not configured");
 if(!["reseller_telegram","reseller_whatsapp"].includes(source))throw Error("Invalid order source");
 const orderId=newYoutubeRequestId(data);
 const items=createYoutubeItems({type,emails,email,now:createdAt,idPrefix:"YTI-"+orderId});
 const total=unit*items.length;
 const order={id:orderId,customerId:id,resellerId:id,customerName:String(r.name||id),product:"YouTube Premium",packageName:"1 Month",unitPrice:unit,price:total,type,status:"Pending Review",items,createdAt,source,telegramMessages:[]};
 if(source==="reseller_whatsapp"){
  if(type!=="family"||items.length!==1||!channelMeta||channelMeta.waMembership!==r.createdAt||!/^[a-f0-9]{32}$/.test(String(channelMeta.waInviteKey||"")))throw Error("Invalid WhatsApp order");
  Object.assign(order,{mode:"RESELLER_ORDER",waInviteKey:channelMeta.waInviteKey,waMembership:channelMeta.waMembership,waChannelGrant:true,waManager:null});
 }
 const entry={id:"LED-"+Date.parse(createdAt)+"-"+orderId,resellerId:id,orderId,type:"SALE_DUE",debit:total,credit:0,balanceDelta:total,createdAt,note:"YouTube "+(type==="family"?"Family Invite":"Individual")+" · "+items.length+" item(s)"};
 return {order,entry};
}
function appendResellerYoutubeRecords(data,{order,entry}){
 (data.youtubeRequests||=[]).push(order);(data.ledger||=[]).push(entry);
 sandbox.mark(data,order);
}
module.exports={createResellerYoutubeRecords,appendResellerYoutubeRecords};

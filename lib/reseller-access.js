'use strict';
// Administrative registration and purchasing entitlement are separate from effective role.
const membership=require('./reseller-membership');
const enabled=r=>Boolean(membership.registered(r)&&r?.active===true&&r?.creditAuthorized===true);
const panel=membership.panel;
function role(data,id,admin=false){return admin?'admin':panel(data.resellers?.[String(id)])?'reseller':'customer';}
const customerRows=()=>[[{text:'🌐 OPEN EH GAMESHOP',style:'success'}],[{text:'📦 MY ORDERS',style:'primary'},{text:'🔎 ORDER SEARCH',style:'primary'}],[{text:'🆘 SUPPORT',style:'danger'}]];
module.exports={enabled,panel,role,customerRows};

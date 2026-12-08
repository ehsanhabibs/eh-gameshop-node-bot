'use strict';
// Administrative registration and purchasing entitlement are separate from effective role.
const enabled=r=>Boolean(r?.active===true&&r?.creditAuthorized===true);
function role(data,id,admin=false){return admin?'admin':enabled(data.resellers?.[String(id)])?'reseller':'customer';}
const customerRows=()=>[[{text:'🌐 OPEN EH GAMESHOP',style:'success'}],[{text:'📦 MY ORDERS',style:'primary'},{text:'🔎 ORDER SEARCH',style:'primary'}],[{text:'🆘 SUPPORT',style:'danger'}]];
module.exports={enabled,role,customerRows};

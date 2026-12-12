// Reconcile only a complete, verified account snapshot. Never infer profile ownership.
const routePattern=/^\/profiles\/manage\/[\w-]{1,128}$/;
const key=v=>String(v||'').trim().toLowerCase();
const active=p=>p.active!==false&&!['Deleted','Replaced','Inactive'].includes(p.status);
function reconcileProfiles(stock,live,email,now=new Date().toISOString()){
 if(key(stock.email)!==key(email)||!Array.isArray(live)||live.length<1||live.length>5||
 live.some(p=>!p||!routePattern.test(p.route)||typeof p.name!=='string'||!p.name.trim()||p.name.length>60||typeof p.primary!=='boolean')||
 new Set(live.map(p=>p.route)).size!==live.length||live.filter(p=>p.primary).length!==1)throw Error('INCOMPLETE_PROFILE_SNAPSHOT');
 const profiles=(stock.profiles||[]).map(p=>({...p})),current=profiles.filter(active);
 const seen=new Set(),changed=[],mapped=[],missing=[],unresolved=[],identities=[];
 const unique=(list,value,select)=>list.filter(p=>key(select(p))===key(value)).length===1;
 const mappedRoutes=current.filter(p=>p.crProfileRoute&&key(p.crIdentityEmail)===key(email)).map(p=>p.crProfileRoute);
 if(new Set(mappedRoutes).size!==mappedRoutes.length)throw Error('DUPLICATE_STOCK_IDENTITY');
 for(const p of current){
  let match,linkedByName=false;
  if(p.crProfileRoute){
   if(key(p.crIdentityEmail)!==key(email)){p.crSyncUnconfirmed=true;unresolved.push(p.profile);continue;}
   match=live.find(x=>x.route===p.crProfileRoute);
   if(!match){p.crSyncMissing=true;missing.push(p.profile);identities.push({id:p.id,name:p.profile,route:p.crProfileRoute,state:'MISSING',assigned:Boolean(p.assignedOrderItemId||p.customerId||p.customerLinked||p.resellerId||p.status==='Running')});continue;}
  }else{
   const candidates=live.filter(x=>key(x.name)===key(p.profile)&&!mappedRoutes.includes(x.route)&&!seen.has(x.route));
   if(candidates.length!==1||!unique(current,p.profile,x=>x.profile)||!unique(live,p.profile,x=>x.name)){p.crSyncUnconfirmed=true;unresolved.push(p.profile);continue;}
   match=candidates[0];
   p.crProfileRoute=match.route;p.crIdentityEmail=key(email);mapped.push(p.profile);linkedByName=true;
   p.history=[...(p.history||[]),{type:'CR_PROFILE_IDENTITY_LINKED',route:match.route,detectedAt:now,source:'unique-name'}];
  }
  if(seen.has(match.route))throw Error('DUPLICATE_STOCK_IDENTITY');
  seen.add(match.route);p.primary=match.primary;delete p.crSyncMissing;delete p.crSyncUnconfirmed;
  identities.push({id:p.id,name:match.name,route:match.route,state:linkedByName?'LINKED_BY_NAME':p.profile===match.name?'MATCHED':'RENAMED',assigned:Boolean(p.assignedOrderItemId||p.customerId||p.customerLinked||p.resellerId||p.status==='Running')});
  if(p.profile!==match.name){
   const old=p.profile;p.profile=match.name;
   p.history=[...(p.history||[]),{type:'CR_PROFILE_NAME_SYNC',oldName:old,newName:match.name,detectedAt:now,source:'external'}];
   changed.push({id:p.id,oldName:old,newName:match.name});
  }
 }
 const unmapped=live.filter(p=>!seen.has(p.route)).map(p=>({name:p.name,route:p.route,primary:p.primary}));
 return {profiles,report:{at:now,liveCount:live.length,freeSlots:5-live.length,stockCount:current.length,mapped,changed,missing,unresolved,unmapped,identities}};
}
module.exports={reconcileProfiles};

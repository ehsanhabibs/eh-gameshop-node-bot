'use strict';
// Only close known idle renderer pages. Never clear cookies, account chooser
// data, passwords, profile storage, or any pending login/security page.
function idleTabKind(url){
 try{
  const u=new URL(url),p=u.pathname.replace(/^\/u\/\d+(?=\/)/,'').replace(/\/$/,'');
  if(u.href==='about:blank'||u.href==='chrome://newtab/')return 'blank';
  if(u.origin==='https://myaccount.google.com'&&p==='/family/details')return 'family';
  if(['https://www.crunchyroll.com','https://crunchyroll.com'].includes(u.origin)&&p==='/discover'&&!u.search&&!u.hash)return 'cr';
 }catch{}
 return null;
}
async function pruneIdleTabs(context,keep,{canClose,verifyKeep}){
 let closed=0;
 const allowed=async()=>await canClose()&&!keep.isClosed()&&await verifyKeep();
 if(!await allowed())return closed;
 const tabs=context.pages();
 // Retain one verified family overview and at most one standby CR overview.
 const standby=tabs.find(t=>t!==keep&&!t.isClosed()&&idleTabKind(t.url())==='cr');
 for(const tab of tabs){
  if(tab===keep||tab===standby||tab.isClosed())continue;
  try{
   const url=tab.url(),kind=idleTabKind(url);
   if(!kind)continue;
   if(kind!=='blank'){
    if(await tab.getByRole('dialog').or(tab.getByRole('alertdialog')).filter({visible:true}).count())continue;
    if(await tab.locator('input:not([type=hidden]),textarea,[contenteditable=true]').filter({visible:true}).count())continue;
    if(kind==='family'&&await tab.getByText(/^family manager$/i,{exact:true}).filter({visible:true}).count()!==1)continue;
   }
   if(!await allowed())break;
   if(tab.isClosed()||tab.url()!==url||context.pages().length<=1)continue;
   await tab.close({runBeforeUnload:false});closed++;
  }catch{/* An uninspectable tab is not safe to close. */}
 }
 return closed;
}
module.exports={idleTabKind,pruneIdleTabs};

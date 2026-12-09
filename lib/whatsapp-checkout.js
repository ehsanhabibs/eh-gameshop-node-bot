"use strict";
const crypto=require("node:crypto");
const TTL=600000;
const FOOTER="EH GAMESHOP • RESELLER NETWORK";
const money=n=>"৳"+Number(n).toFixed(2);
const clean=(s,n)=>Array.from(String(s||"").replace(/[\r\n\x00-\x1f*_\x60~]/g," ").trim()).slice(0,n).join("");
const buttons=(header,body,actions)=>({type:"button",header:{type:"text",text:header},body:{text:body},footer:{text:FOOTER},action:{buttons:actions.map(([id,title])=>({type:"reply",reply:{id:"ehwa:"+id,title}}))}});
const home=[["home","Main menu"]];
const eligible=p=>p?.whatsappCommerceApproved===true&&p.active!==false&&p.whatsappCommerceCategory==="permitted"&&!/youtube|netflix|crunchyroll|amazon prime|subscription|vpn|spotify|family invite/i.test(String(p.name||""))&&!["invite","activation","uid"].includes(p.fulfillmentType);
function createCheckout({identity,getCatalog,quote,placeOrder,now=Date.now,log=console.info}){
 let session=null,busy=false;
 const items=id=>(getCatalog()||[]).filter(eligible).map(p=>({p,key:String(p.id||""),price:Number(quote(id,p))})).filter(x=>x.key&&Number.isFinite(x.price)&&x.price>0);
 const same=(a,b)=>a&&b&&a.id===b.id&&a.membership===b.membership;
 const reset=()=>{session=null;};
 return async(action,from)=>{
  const a=identity(from);
  if(!a){reset();return buttons("ORDER CENTRE","Account access is unavailable.",home);}
  if(action==="shop"||action==="buy:next"||action==="buy:prev"){
   if(busy)return buttons("ORDER CENTRE","An order is being processed. Check My orders.",[["orders","My orders"],...home]);
   if(!a.creditAuthorized)return buttons("ORDER CENTRE","Credit purchasing is disabled.",home);
   const all=items(a.id),pageCount=Math.max(1,Math.ceil(all.length/8));
   if(!all.length){reset();return buttons("ORDER CENTRE","*No approved products available*\n\nNew WhatsApp orders are not enabled for the current catalogue. Existing orders remain available.",[["orders","My orders"],...home]);}
   let page=0;
   if(action!=="shop"&&session&&same(session,a)&&now()<session.expires)page=Math.max(0,Math.min(pageCount-1,session.page+(action==="buy:next"?1:-1)));
   const token=crypto.randomBytes(12).toString("hex"),rows=all.slice(page*8,page*8+8);
   session={...a,token,page,expires:now()+TTL,rows:rows.map(x=>({key:x.key,price:x.price}))};
   const list=rows.map((x,i)=>({id:"ehwa:buy:"+token+":"+i,title:clean(x.p.name,24)||"Product",description:clean((x.p.package||"Standard")+" · "+money(x.price),72)}));
   if(page>0)list.push({id:"ehwa:buy:prev",title:"Previous page"});
   if(page+1<pageCount)list.push({id:"ehwa:buy:next",title:"Next page"});
   return {type:"list",header:{type:"text",text:"ORDER CENTRE"},body:{text:"*Select a product & package*\n\nPage "+(page+1)+" / "+pageCount+"\nPrices use your existing reseller rate."},footer:{text:FOOTER},action:{button:"Browse products",sections:[{title:"AVAILABLE PACKAGES",rows:list}]}};
  }
  if(!action.startsWith("buy:"))return null;
  if(busy)return buttons("ORDER CENTRE","An order is being processed. Check My orders.",[["orders","My orders"],...home]);
  if(action==="buy:cancel"){reset();return buttons("ORDER CANCELLED","No new order was submitted.",home);}
  const s=session,valid=s&&same(s,a)&&s.expires>now()&&a.creditAuthorized;
  if(!valid){reset();return buttons("ORDER CENTRE","This selection expired or your credit access changed.",[["shop","Browse products"],...home]);}
  const pick=/^buy:([a-f0-9]{24}):(\d)$/.exec(action);
  if(pick&&pick[1]===s.token){
   const r=s.rows[Number(pick[2])],x=r&&items(a.id).find(x=>x.key===r.key&&x.price===r.price);
   if(!x){reset();return buttons("ORDER CENTRE","Product or price changed. Open the catalogue again.",[["shop","Browse products"],...home]);}
   const token=crypto.randomBytes(12).toString("hex");
   session={...a,token,expires:now()+TTL,page:s.page,rows:[],selected:r};
   return buttons("ORDER REVIEW","*"+clean(x.p.name,80)+"*\n"+clean(x.p.package||"Standard",50)+"\n\n> Quantity · 1\n> Total · "+money(x.price)+"\n> Payment · Reseller credit\n\nConfirming creates a REAL order and may allocate stock and increase your due.",[["buy:confirm:"+token,"Confirm order"],["buy:cancel","Cancel"],["shop","Browse products"]]);
  }
  const confirm=/^buy:confirm:([a-f0-9]{24})$/.exec(action);
  if(!confirm||confirm[1]!==s.token||!s.selected)return buttons("ORDER CENTRE","Invalid or expired confirmation.",home);
  const x=items(a.id).find(x=>x.key===s.selected.key&&x.price===s.selected.price);
  reset();
  if(!x)return buttons("ORDER CENTRE","Product or price changed. No order submitted.",[["shop","Browse products"],...home]);
  busy=true;
  try{
   const out=await placeOrder({resellerId:a.id,product:x.p,quantity:1,deliveryMode:"Auto",quotedUnit:x.price,source:"whatsapp"});
   const id=clean(out?.order?.id,40),status=clean(out?.order?.status,40);
   if(!id)throw Error("No order ID");
   log("WHATSAPP_CHECKOUT_ORDER_CREATED");
   return buttons("ORDER SUBMITTED","*Order ID · "+id+"*\n\n> Status · "+(status||"Processing")+"\n> Total · "+money(x.price)+"\n\nExisting delivery engine invoked. Check your linked Telegram account and My orders for actual delivery status.",[["orders","My orders"],...home]);
  }catch{log("WHATSAPP_CHECKOUT_REVIEW_REQUIRED");return buttons("ORDER STATUS","The order outcome needs review. Check My orders or contact support before submitting another order.",[["orders","My orders"],...home]);}
  finally{busy=false;}
 };
}
module.exports={createCheckout,eligible};

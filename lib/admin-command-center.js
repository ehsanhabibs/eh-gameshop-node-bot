'use strict';
const groups=[
 ['orders','📦 Orders & Stock',[
 ['/todayorders','আজকের অর্ডার'],['/stock','স্টক মেনু'],['/addstock','নতুন স্টক যোগ'],['/addproduct','প্রোডাক্ট যোগের নির্দেশনা'],['/editproduct','প্রোডাক্ট বদলানোর নির্দেশনা'],['/serviceorders','সার্ভিস ডেলিভারি মেনু'],['/topuporders','ভেরিফাই করা Top-up অর্ডার'],['/topup','Top-up প্যাকেজ পরিচালনা'],['/deliverorder ORDER_ID','নির্দিষ্ট অর্ডারের ডেলিভারি মেনু'],['/directdelivery','সরাসরি ডেলিভারি মেনু'],['/cancelrestock ORDER_ID','অর্ডার বাতিল ও স্টক ফেরতের যাচাই'],['/productrequests','প্রোডাক্ট অনুরোধ'],['/vpn','VPN ক্যাটালগ'],['/vpnbrand Brand','VPN ব্র্যান্ড যোগের উদাহরণ'],['/vpnpackage Brand | 7 Days | 7 | 120','VPN প্যাকেজ যোগের উদাহরণ']]],
 ['reseller','👥 Reseller & Payment',[
 ['/resellermanagement','রিসেলার ম্যানেজমেন্ট'],['/report','রিপোর্ট'],['/customers','কাস্টমার তালিকা'],['/tickets','সাপোর্ট টিকিট'],['/ledger ORDER_ID','অর্ডারের হিসাব'],['/payment','পেমেন্ট নাম্বার'],['/due','রিসেলার পেমেন্ট / Advance'],['/reseller','রিসেলার মেনু'],['/order','অর্ডার মেনু'],['/activation REQUEST_ID','নিজের Individual request-এর তথ্য'],['/requestproduct','প্রোডাক্ট অনুরোধ']]],
 ['invite','📨 YouTube Invitation',[
 ['/invite','বাটন দিয়ে Invitation মেনু'],['/inv customer@example.com','শুধু Invite; অর্ডার বা চার্জ নয়'],['/can customer@example.com','শুধু pending Invite বাতিল'],['/invite customer@example.com ORDER_ID','অর্ডারের সঙ্গে Invite পাঠানো'],['/invitestatus','Manager, slot ও কাজের অবস্থা'],['/invitecheck customer@example.com','ইমেইল খুঁজে যাচাই'],['/invitecheckall customer@example.com','সব Family Group-এ খুঁজে যাচাই'],['/invreplace ORDER_ID old@example.com new@example.com','পুরোনো Invite বদল'],['/ytcancel ORDER_ID','যাচাই সাপেক্ষে পুরো undelivered Family order বাতিল'],['/invitecancel customer@example.com ORDER_ID','Pending Invite বাতিল (joined member নয়)'],['/inviteprogress ORDER_ID','পুরোনো verified progress card refresh'],['/invitereview customer@example.com sent','Google দেখে পাঠানোর ফল নিশ্চিত'],['/invitereview customer@example.com unsent','Google দেখে না-পাঠানোর ফল নিশ্চিত'],['/invitecancelreview customer@example.com cancelled','Google দেখে cancellation নিশ্চিত'],['/invitecancelreview customer@example.com keep','Google দেখে Invitation রেখে দেওয়ার ফল'],['/youtube','YouTube request menu']]],
 ['auto','⚙️ Manager & Automation',[
 ['/ytlink manager@example.com','Family Manager login / restore'],['/invitemanager manager@example.com 1','Manager যোগ; 1 = আগে ব্যবহৃত slot'],['/ythold manager@example.com','নতুন ডেলিভারি স্থগিত; পুরোনো অর্ডার থাকবে'],['/ytresume manager@example.com confirmed','ভেরিফাই ও নতুন capacity scan শেষে চালু'],['/inviteauto RESELLER_ID on','Telegram auto invite চালু'],['/inviteauto RESELLER_ID off','Telegram auto invite বন্ধ'],['/inviteauto RESELLER_ID status','Telegram অনুমতি দেখুন'],['/wpinviteauto RESELLER_ID on','WhatsApp auto invite চালু'],['/wpinviteauto RESELLER_ID off','WhatsApp auto invite বন্ধ'],['/wpinviteauto RESELLER_ID status','WhatsApp অনুমতি দেখুন'],['/wapersonalaccess RESELLER_ID status','Personal invite অনুমতি দেখুন'],['/repstatus','Runner status'],['/crlink','Runner dashboard'],['/primelink','Prime Profile management'],['/primelive','Prime-এ নতুন profile']]],
 ['profiles','👤 Crunchyroll Profiles',[
 ['/crcheck account@example.com','Membership যাচাই'],['/primport account@example.com Primary Name | NONE','Stock-এ বিদ্যমান profile যোগ'],['/primport account@example.com Old Name -> New Name | NONE','বিদ্যমান profile নাম বদলে Stock-এ যোগ'],['/pradd account@example.com\nNova\nMira','দুটি profile যোগ'],['/prrmv account@example.com 2 4','Slot 2 ও 4 সরানোর preview'],['/ren account@example.com\n2 Nova\n4 Mira','Slot-এর নাম বদল'],['/rep account@example.com\n2 Nova\n4 Mira','Slot replace'],['/crlive account@example.com add\nNova\nMira','শুধু Crunchyroll-এ profile যোগ'],['/crlive account@example.com delete\nKenzo\nNeko','শুধু Crunchyroll-এ profile সরানো'],['/crlive account@example.com rename\nKenzo to Nova\nNeko to Mira','শুধু Crunchyroll-এ নাম বদল'],['/crlive account@example.com replace\nKenzo to Nova\nNeko to Mira','শুধু Crunchyroll-এ replace'],['/repstatus account@example.com','এক অ্যাকাউন্টের কাজের অবস্থা'],['/crhelp','পুরোনো সম্পূর্ণ profile help']]],
 ['design','🎨 UI & Design',[
 ['/storepreview designs','তিনটি Store design preview ও Live পরিবর্তন'],['/storepreview final','Compact Final preview'],['/storepreview final large','Large Final preview'],['/storepreview stable','পুরোনো Neutral preview'],['/storeheaders','Header gallery'],['/paymentcolors','Payment color preview'],['/colortest','Telegram color পরীক্ষা'],['/emojiid','Custom emoji ID দেখুন']]],
 ['demo','🧪 Test & Demo',[
 ['/sandbox','Sandbox order মেনু'],['/invitetest status','Live test অবস্থা'],['/invitetest on','একটি নতুন sandbox invite-এর বাস্তব অনুমতি'],['/invitetest order ORDER_ID','নির্দিষ্ট pending sandbox order-এর live test'],['/invitetest repeat test@example.com','Test-only manager-এ repeat test (বাস্তব slot লাগে)'],['/invitetest off','নতুন live test বন্ধ'],['/invitemanager test@example.com 0 test','Test-only manager যোগ'],['/deliverydemo','Delivery preview'],['/paymentdemo','Payment widget demo'],['/advancedlab','Advanced API lab'],['/loadinglab','Loading gallery'],['/widgetdemo','Widget demo'],['/apidemo','API feature lab'],['/detailsdemo','Details demo'],['/quotedemo','Quote demo'],['/diffdemo','Diff demo'],['/progressdemo','Progress demo'],['/editedprogressdemo','Edited progress demo'],['/loadingdemo','Loading demo'],['/emojidemo','Emoji demo'],['/guestdemo','Guest status demo'],['/ephemeraldemo','Temporary response demo'],['/topicdemo','Topic demo'],['/sms_test_status','SMS sandbox status']]],
 ['admin','🛠 Admin Tools',[
 ['/start','মূল মেনু'],['/help','এই Command Center'],['/sidebar','Admin topics'],['/inline','Product search ও share'],['/portal','Mini App'],['/linkcustomer','Customer link মেনু'],['/cancel','চলমান input step বাতিল']]]
];
const PAGE=5;
const esc=v=>String(v).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
function view(key='home',page=0){
 if(key==='home')return {html:'<h2>⌘ COMMAND CENTER</h2><blockquote>ক্যাটাগরি বেছে নাও। কমান্ডের পাশে বাংলা কাজ ও Copy থাকবে।</blockquote>'+groups.map(([id,title])=>'<tg-button-row><tg-button type="callback_data" data="cmdhelp:'+id+':0">'+esc(title)+'</tg-button></tg-button-row>').join('')+'<p>ᴇʜ ɢᴀᴍᴇꜱʜᴏᴘ · ᴀᴅᴍɪɴ</p>',text:'COMMAND CENTER\nক্যাটাগরি বেছে নাও।',keyboard:groups.map(([id,title])=>[{text:title,callback_data:'cmdhelp:'+id+':0'}])};
 const g=groups.find(x=>x[0]===key);if(!g)return view();
 const total=Math.ceil(g[2].length/PAGE),p=Math.max(0,Math.min(total-1,Number(page)||0)),rows=g[2].slice(p*PAGE,(p+1)*PAGE);
 const nav=[...(p>0?[{text:'← PREV',callback_data:'cmdhelp:'+key+':'+(p-1)}]:[]),...(p+1<total?[{text:'NEXT →',callback_data:'cmdhelp:'+key+':'+(p+1)}]:[])];
 const back={text:'‹ CATEGORIES',callback_data:'cmdhelp:home:0'};
 const buttons=row=>'<tg-button-row>'+row.map(b=>'<tg-button type="callback_data" style="link" data="'+esc(b.callback_data)+'">'+esc(b.text)+'</tg-button>').join('')+'</tg-button-row>';
 const html='<h2>'+esc(g[1])+'</h2><p>Example কপি করে নিজের email, ID বা নাম বসাও। Copy করলে কোনো কাজ চালু হয় না।</p>'+rows.map(([cmd,desc])=>'<blockquote><b>'+esc(desc)+'</b><br/><code>'+esc(cmd).replace(/\n/g,'<br/>')+'</code></blockquote>'+ (cmd.length<=256?'<tg-button-row><tg-button type="copy_text" text="'+esc(cmd).replace(/\n/g,'&#10;')+'">COPY COMMAND</tg-button></tg-button-row>':'')).join('')+'<p>Page '+(p+1)+' / '+total+'</p>'+(nav.length?buttons(nav):'')+buttons([back]);
 const keyboard=[...rows.filter(([cmd])=>cmd.length<=256).map(([cmd])=>[{text:'Copy '+cmd.split(' ')[0],copy_text:{text:cmd}}]),...(nav.length?[nav]:[]),[back]];
 return {html,text:g[1]+'\n\n'+rows.map(([cmd,desc])=>desc+'\n'+cmd).join('\n\n')+'\n\nPage '+(p+1)+' / '+total,keyboard};
}
async function send(ctx,key='home',page=0){
 const v=view(key,page);
 try{return await ctx.telegram.callApi('sendRichMessage',{chat_id:ctx.chat.id,rich_message:{html:v.html}});}
 catch{return ctx.reply(v.text,{reply_markup:{inline_keyboard:v.keyboard}});}
}
function register(bot,{isAdmin}){
 const admin=ctx=>ctx.chat?.type==='private'&&isAdmin(ctx);
 bot.command('help',ctx=>admin(ctx)?send(ctx):ctx.reply('মূল মেনু: /start'));
 bot.action(/^cmdhelp:(home|orders|reseller|invite|auto|profiles|design|demo|admin):(\d+)$/,async ctx=>{
  if(!admin(ctx))return ctx.answerCbQuery('Admin only');
  await ctx.answerCbQuery();const v=view(ctx.match[1],Number(ctx.match[2]));
  try{return await ctx.telegram.callApi('editMessageRich',{chat_id:ctx.chat.id,message_id:ctx.callbackQuery.message.message_id,rich_message:{html:v.html}});}
  catch{return send(ctx,ctx.match[1],Number(ctx.match[2]));}
 });
}
module.exports={groups,view,send,register};

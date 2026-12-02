'use strict';
const {deflateSync}=require('node:zlib');
const EXPECTED_BOT='EHGameshopUILabBot';
const WIDGET="<style>\nbody{margin:0;padding:12px;color:var(--tg-theme-text-color)}\n.header{background:linear-gradient(115deg,#b91c1c,#ef4444);color:white;border-radius:12px;padding:14px}\n.title{font-size:20px;font-weight:bold;margin:4px 0}\n.small{font-size:12px;color:var(--tg-theme-hint-color)}\n.track{height:7px;border-radius:8px;background:var(--tg-theme-secondary-bg-color);overflow:hidden;margin:8px 0 14px}\n.fill{height:7px;width:100%;background:#16a34a;border-radius:8px;animation:grow .8s ease-out}\n@keyframes grow{from{width:0}to{width:100%}}\n@media(prefers-reduced-motion:reduce){.fill{animation:none}}\n.step{display:flex;align-items:center;gap:10px;padding:8px 0}\n.dot{width:28px;height:28px;border-radius:50%;background:#16a34a;color:white;text-align:center;line-height:28px;font-weight:bold}\n.good{color:light-dark(#15803d,#4ade80);font-weight:bold}\n.warn{color:light-dark(#c2410c,#fb923c)}\n.bad{color:light-dark(#b91c1c,#f87171)}\n.info{color:light-dark(#1d4ed8,#60a5fa)}\n</style>\n<div class=\"header\"><small>EH GAMESHOP · UI LAB</small><div class=\"title\">▶ YouTube Premium</div>Individual Plan · Design Demo</div>\n<p><b>Activation Progress</b> <span class=\"good\">100%</span></p><div class=\"track\"><div class=\"fill\"></div></div>\n<div class=\"step\"><div class=\"dot\">✓</div><div><div class=\"good\">Order Submitted</div><small class=\"small\">Sample order received.</small></div></div>\n<div class=\"step\"><div class=\"dot\">✓</div><div><div class=\"good\">Activation Completed</div><small class=\"small\">Sample activation status.</small></div></div>\n<div class=\"step\"><svg width=\"28\" height=\"28\" viewBox=\"0 0 28 28\"><path d=\"M14 2L25 6V14Q25 21 14 26Q3 21 3 14V6Z\" fill=\"#16a34a\"/><path d=\"M8 14L12 18L20 10\" fill=\"none\" stroke=\"white\" stroke-width=\"2.5\"/></svg><div><div class=\"good\">Sensitive Data Cleanup</div><small class=\"small\">Illustration only.</small></div></div>\n<hr><p class=\"good\">● Confirmed</p><p class=\"warn\">● Pending</p><p class=\"bad\">● Rejected</p><p class=\"info\">● Information</p><small class=\"small\">Experimental design · Sample data only</small>";
const COMMANDS=['widgetdemo','colordemo','gradientdemo','animationdemo','richdemo','keyboarddemo','diffdemo'];
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const apiUrl=(token,method)=>'https://api.telegram.org/bot'+token+'/test/'+method;
function adminSet(value){return new Set(String(value||'').split(/[,\s]+/).filter(x=>/^\d+$/.test(x)));}
function safeError(e){return String(e?.message||'Unknown error').replace(/\d{5,}:[A-Za-z0-9_-]+/g,'[redacted]').replace(/https?:\/\/\S+/g,'[redacted URL]').slice(0,200);}
function validateWidget(html){if(html.includes('\0')||Buffer.byteLength(html)>32768||deflateSync(html,{level:9}).length>4096)throw Error('Widget size limit');return html;}
const widgetHTML={
 widgetdemo:WIDGET,
 colordemo:'<style>body{padding:12px;font:16px system-ui}p{font-weight:bold}</style><h3>EH · COLOR LAB</h3><p style="color:#22c55e">Green · Success</p><p style="color:#ef4444">Red · Failed</p><p style="color:#3b82f6">Blue · Information</p><p style="color:#f97316">Orange · Pending</p><p style="color:#a855f7">Purple</p><p style="color:#eab308">Yellow</p><p style="color:#06b6d4">Cyan</p>',
 gradientdemo:'<style>body{padding:12px;font:16px system-ui}.panel{border-radius:12px;padding:16px;margin:10px 0;color:white;font-weight:bold}</style><h3>EH · GRADIENT LAB</h3><div class="panel" style="background:linear-gradient(120deg,#991b1b,#ef4444)">YouTube · Red</div><div class="panel" style="background:linear-gradient(120deg,#1e40af,#0891b2)">Blue → Cyan</div><div class="panel" style="background:linear-gradient(120deg,#166534,#22c55e)">Green · Success</div>',
 animationdemo:'<style>body{padding:12px;font:16px system-ui}.track{height:10px;background:#8884;border-radius:10px;overflow:hidden}.fill{height:100%;background:#16a34a;animation:grow 2s ease-out both}@keyframes grow{from{width:0}to{width:100%}}@media(prefers-reduced-motion:reduce){.fill{animation:none;width:100%}}</style><h3>EH · ANIMATION LAB</h3><p>Sample progress · 100%</p><div class="track"><div class="fill"></div></div><p>Visual demo only</p>'
};
function makeApi(token){return async(method,body={})=>{let response;try{response=await fetch(apiUrl(token,method),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(method==='getUpdates'?40000:15000)});}catch(_){throw Error('Telegram network error');}let result;try{result=await response.json();}catch(_){throw Error('Telegram HTTP '+response.status);}if(!result.ok)throw Error(String(result.error_code||response.status)+' — '+String(result.description||'API error'));return result.result;};}
function createHandler(api,admins){
 const say=(id,text,extra={})=>api('sendMessage',{chat_id:id,text,...extra});
 return async update=>{
   const msg=update.message, cb=update.callback_query;
   if(cb){await api('answerCallbackQuery',{callback_query_id:cb.id,text:admins.has(String(cb.from?.id))?'Demo only — '+String(cb.data||'').slice(0,40):'Admin only'});return;}
   if(!msg||msg.chat?.type!=='private'||msg.from?.is_bot||typeof msg.text!=='string')return;
   const id=msg.chat.id,uid=String(msg.from.id),cmd=msg.text.trim().split(/\s+/)[0].split('@')[0].toLowerCase();
   if(cmd==='/myid'){await say(id,'ACCOUNT INFORMATION\nUser ID: '+uid+'\nBackend: TEST\nCopy this ID into ADMIN_IDS in Railway.');return;}
   if(cmd==='/start'||cmd==='/help'){await say(id,'EH Gameshop — UI Lab\nTelegram Test Backend · Sample data only\n/myid — Your Test Account UID\n'+(admins.has(uid)?COMMANDS.map(x=>'/'+x).join('\n'):'Demo commands require ADMIN_IDS setup.'));return;}
   if(!COMMANDS.includes(cmd.slice(1))||!cmd.startsWith('/'))return;
   if(!admins.has(uid)){await say(id,'Admin only. Use /myid, then set ADMIN_IDS in Railway.');return;}
   try{
    const name=cmd.slice(1);
    if(widgetHTML[name]){
     try{await api('sendWidget',{chat_id:id,html:validateWidget(widgetHTML[name]),caption:'EH Gameshop UI Lab · Sample data only',allow_queries:false});}
     catch(e){const full=safeError(e);try{await api('sendWidget',{chat_id:id,html:'<p>EH Gameshop — Basic Widget ✓</p>'});await say(id,'Basic Widget sent. Full design refused: '+full);}catch(probe){await say(id,'Widget API test failed.\nFull: '+full+'\nBasic: '+safeError(probe));}}return;
    }
    if(name==='richdemo'){await api('sendRichMessage',{chat_id:id,rich_message:{html:'<h2>EH GAMESHOP · RICH MESSAGE</h2><table bordered compact><tr><th>PRODUCT</th><td>YouTube Premium</td></tr><tr><th>STATUS</th><td>Sample</td></tr></table><tg-button-row><tg-button type="callback_data" style="success" data="demo:green">SUCCESS</tg-button><tg-button type="callback_data" style="danger" data="demo:red">DANGER</tg-button></tg-button-row><tg-button-row><tg-button type="callback_data" style="primary" data="demo:blue">PRIMARY</tg-button></tg-button-row>'}});return;}
    if(name==='keyboarddemo'){await say(id,'Inline keyboard · Sample only',{reply_markup:{inline_keyboard:[[{text:'GREEN',callback_data:'demo:green',style:'success'},{text:'RED',callback_data:'demo:red',style:'danger'}],[{text:'BLUE',callback_data:'demo:blue',style:'primary'},{text:'DEFAULT',callback_data:'demo:default'}]]}});await say(id,'Reply keyboard · Use /start to see commands',{reply_markup:{keyboard:[[{text:'/widgetdemo',style:'success'},{text:'/colordemo',style:'primary'}],[{text:'/myid'},{text:'/help',style:'danger'}]],resize_keyboard:true,is_persistent:true}});return;}
    if(name==='diffdemo'){await say(id,'<pre><code class="language-diff">+ Payment Confirmed\n- Payment Rejected\n  Pending Verification</code></pre>',{parse_mode:'HTML'});}
   }catch(e){await say(id,'Demo API error: '+safeError(e));}
 };
}
async function main(){
 const token=String(process.env.BOT_TOKEN||'').trim();
 if(!token||process.env.TELEGRAM_TEST_MODE!=='true'){console.log('UI Lab idle: set BOT_TOKEN and TELEGRAM_TEST_MODE=true.');setInterval(()=>{},60000);return;}
 if(!/^\d+:[A-Za-z0-9_-]+$/.test(token)){console.log('Invalid token format.');setInterval(()=>{},60000);return;}
 const api=makeApi(token);let me;
 try{me=await api('getMe');if(String(me.username||'').toLowerCase()!==EXPECTED_BOT.toLowerCase())throw Error('Unexpected bot username; refusing to poll');}catch(e){console.log('UI Lab idle: '+safeError(e));setInterval(()=>{},60000);return;}
 console.log('Test bot authenticated: @'+me.username);
 const admins=adminSet(process.env.ADMIN_IDS),handle=createHandler(api,admins);let offset=0;
 try{await api('setMyCommands',{commands:[{command:'start',description:'UI Lab menu'},{command:'myid',description:'Your Test UID'},...COMMANDS.map(command=>({command,description:'UI design test'}))]});}catch(e){console.log('Command menu: '+safeError(e));}
 while(true){try{const updates=await api('getUpdates',{offset,timeout:25,allowed_updates:['message','callback_query']});for(const update of updates){offset=update.update_id+1;try{await handle(update);}catch(e){console.log('Update failed: '+safeError(e));}}}catch(e){console.log('Polling: '+safeError(e));await pause(5000);}}
}
module.exports={apiUrl,adminSet,createHandler,validateWidget,widgetHTML};
if(require.main===module)main().catch(()=>{console.log('UI Lab startup failed');process.exitCode=1;});

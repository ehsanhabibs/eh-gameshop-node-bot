'use strict';
const zlib=require('node:zlib');
const html=`<style>
body{margin:0;padding:12px;color:var(--tg-theme-text-color)}
.header{background:linear-gradient(115deg,#b91c1c,#ef4444);color:white;border-radius:12px;padding:14px}
.title{font-size:20px;font-weight:bold;margin:4px 0}
.small{font-size:12px;color:var(--tg-theme-hint-color)}
.track{height:7px;border-radius:8px;background:var(--tg-theme-secondary-bg-color);overflow:hidden;margin:8px 0 14px}
.fill{height:7px;width:100%;background:#16a34a;border-radius:8px;animation:grow .8s ease-out}
@keyframes grow{from{width:0}to{width:100%}}
@media(prefers-reduced-motion:reduce){.fill{animation:none}}
.step{display:flex;align-items:center;gap:10px;padding:8px 0}
.dot{width:28px;height:28px;border-radius:50%;background:#16a34a;color:white;text-align:center;line-height:28px;font-weight:bold}
.good{color:light-dark(#15803d,#4ade80);font-weight:bold}
.warn{color:light-dark(#c2410c,#fb923c)}
.bad{color:light-dark(#b91c1c,#f87171)}
.info{color:light-dark(#1d4ed8,#60a5fa)}
</style>
<div class="header"><small>EH GAMESHOP · UI LAB</small><div class="title">▶ YouTube Premium</div>Individual Plan · Design Demo</div>
<p><b>Activation Progress</b> <span class="good">100%</span></p><div class="track"><div class="fill"></div></div>
<div class="step"><div class="dot">✓</div><div><div class="good">Order Submitted</div><small class="small">Sample order received.</small></div></div>
<div class="step"><div class="dot">✓</div><div><div class="good">Activation Completed</div><small class="small">Sample activation status.</small></div></div>
<div class="step"><svg width="28" height="28" viewBox="0 0 28 28"><path d="M14 2L25 6V14Q25 21 14 26Q3 21 3 14V6Z" fill="#16a34a"/><path d="M8 14L12 18L20 10" fill="none" stroke="white" stroke-width="2.5"/></svg><div><div class="good">Sensitive Data Cleanup</div><small class="small">Illustration only.</small></div></div>
<hr><p class="good">● Confirmed</p><p class="warn">● Pending</p><p class="bad">● Rejected</p><p class="info">● Information</p><small class="small">Experimental design · Sample data only</small>`;
function validateWidget(source){const bytes=Buffer.byteLength(source,'utf8'),compressed=zlib.deflateSync(source,{level:9}).length;if(source.includes('\0')||bytes>32768||compressed>4096)throw Error('Widget exceeds Telegram HTML limits');return{bytes,compressed};}
function registerWidgetDemo(bot,{isAdmin}){validateWidget(html);
 bot.command('widgetdemo',async ctx=>{if(ctx.chat?.type!=='private'||!isAdmin(ctx))return;try{await ctx.telegram.callApi('sendWidget',{chat_id:ctx.chat.id,html,allow_queries:false,caption:'EH Gameshop · UI experiment · Sample data only. Update Telegram if unsupported.'});}catch(e){await ctx.reply('Widget unavailable. Check Telegram version and Bot API support. No order or payment was changed.');}});
 bot.command('diffdemo',async ctx=>{if(ctx.chat?.type!=='private'||!isAdmin(ctx))return;await ctx.reply('<pre><code class="language-diff">+ Payment Confirmed\n- Payment Rejected\n  Pending Verification</code></pre>',{parse_mode:'HTML'});});
}
module.exports={html,validateWidget,registerWidgetDemo};

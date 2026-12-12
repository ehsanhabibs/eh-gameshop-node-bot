'use strict';

const http = require('node:http');
const fs = require('node:fs');
const { randomBytes, timingSafeEqual, createHash, createHmac } = require('node:crypto');
const { spawn } = require('node:child_process');
const os=require('node:os');
const { createInterface } = require('node:readline');
const { join } = require('node:path');
const { createProxyServer } = require('http-proxy');
const { scopedEmail, maskEmail, workerVersion } = require('../scripts/crunchyroll-worker');
const { accountInventory, workerIdentity, labelUnknownProfiles } = require('./account-profile');
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// Isolated Codespaces copy: never contact the production Bot API.
const botUrl = 'https://127.0.0.1:8443';
const cookieName = '__Host-crdesktop';
const cookieLifetime = 12 * 60 * 60;
const desktopPath = '/vnc.html?autoconnect=1&resize=scale&path=websockify';
const liveDesktopPath='/vnc.html?autoconnect=1&resize=scale&view_only=1&reconnect=1&path=websockify-live';
const viewerLinks = [
  ['noVNC HTML5 · Connect চাপো', '/vnc.html?autoconnect=0&resize=scale&path=websockify'],
  ['noVNC Auto · সরাসরি খুলবে', desktopPath],
  ['noVNC Lite · সরল ভিউ', '/vnc_lite.html?scale=true&path=websockify']
];
const viewerMenu = viewerLinks.map(([label, url]) =>
  '<p><a href="' + url.replaceAll('&', '&amp;') + '" target="_blank" rel="noopener">' + label + '</a></p>').join('');
const styles = "<meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta name=\"color-scheme\" content=\"dark\"><style>:root{color-scheme:dark;--bg:#0b1220;--panel:#152236;--line:#2c4058;--muted:#a7b8cf;--text:#eff5ff}*{box-sizing:border-box}[hidden]{display:none!important}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.6 system-ui,-apple-system,sans-serif;overflow-wrap:anywhere}.shell{max-width:860px;margin:auto;padding:20px 16px 40px}.brand{display:flex;align-items:center;gap:12px;margin:0 0 20px}.mark{width:44px;height:44px;border-radius:13px;display:grid;place-items:center;background:#285db8;color:white;font-weight:800;flex:none}.brand strong{display:block}.muted,small{font-size:12px;color:var(--muted)}h1{font-size:26px;line-height:1.25;margin:0 0 10px}h2{font-size:17px;margin:0 0 12px}.panel{background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:16px;margin-bottom:14px}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.grid>.panel{margin-bottom:14px}.eyebrow{font-size:11px;letter-spacing:.09em;text-transform:uppercase;color:var(--muted);font-weight:700}.status{display:inline-block;border-radius:8px;padding:6px 10px;background:#293c55;color:#d1e3f9;font-size:12px;font-weight:700;max-width:100%}.status[data-tone=good]{background:#194537;color:#8af2c1}.status[data-tone=warn]{background:#49361d;color:#ffd099}.status[data-tone=bad]{background:#4a252e;color:#ffbac4}.big{font-size:25px;font-weight:750;line-height:1.3;margin:8px 0}.fact{display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding:9px 0;border-bottom:1px solid var(--line)}.fact span{color:var(--muted);font-size:12px}.fact strong{font-size:13px;text-align:right}.meter{height:10px;background:#2a3b50;border-radius:99px;overflow:hidden;margin:12px 0}.meter i{height:100%;display:block;background:#4d94f1;border-radius:99px}.meter i[data-tone=warn]{background:#eeb057}.meter i[data-tone=bad]{background:#e96c77}button,.button{font:inherit;font-weight:650;min-height:46px;padding:11px 13px;border:1px solid #405675;border-radius:10px;background:#283e59;color:#edf6ff;text-decoration:none;display:flex;align-items:center;justify-content:center;width:100%;text-align:center;cursor:pointer;margin:8px 0;line-height:1.35}.primary{background:#2865cc;border-color:#4a83e4;color:white}.success{background:#17634c;border-color:#369279;color:#e4fff0}.danger{background:#482831;border-color:#8c5161;color:#ffc6ce}.warning{background:#48351e;border-color:#896432;color:#ffd39d}.google{background:#49325e;border-color:#8060a1;color:#f2e4ff}.actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}.actions form{margin:0}.actions button{height:100%;margin:0}form{margin:0}input{font:inherit;color:var(--text);background:#0d1828;border:1px solid #415775;border-radius:10px;width:100%;padding:12px;margin:8px 0;min-height:46px}a{color:#9bc5ff}button:focus-visible,a:focus-visible,input:focus-visible{outline:3px solid #a5caff;outline-offset:2px}code{color:#b4c9e3;word-break:break-word}ul{padding:0;list-style:none}li{padding:12px;border:1px solid var(--line);border-radius:10px;margin:8px 0}footer{text-align:center;color:var(--muted);font-size:12px;padding:10px}@media(max-width:540px){.grid{grid-template-columns:1fr;gap:0}.shell{padding:14px 12px 32px}.panel{padding:14px}h1{font-size:24px}.fact strong{max-width:65%}}button:disabled{opacity:.46;cursor:not-allowed}.control-hint{display:block;font-size:12px;color:var(--muted);margin:6px 0 12px}.nav{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:14px}.nav .button{margin:0}.account-card form{margin-top:8px}.section-head{display:flex;align-items:center;justify-content:space-between;gap:12px}.section-head h2{margin:0} .shell{max-width:620px;padding:18px 14px 36px}.brand{margin:2px 0 18px;gap:12px}.brand .mark{width:48px;height:48px;background:#164039;border:1px solid #38675e;overflow:hidden;position:relative}.brand .mark img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:#10241f}.brand strong{font-size:17px;line-height:1.3}.brand small{font-size:11px}.panel{padding:16px;border-radius:18px;background:#131f2e;border-color:#293a4b;margin-bottom:12px}.hero{background:linear-gradient(135deg,#172b35,#152236)}h1{font-size:19px!important;margin:5px 0 10px}h2{font-size:15px;margin:0}.ui-icon{width:19px;height:19px;flex:none;vertical-align:middle}.tile-icon{width:36px;height:36px;border-radius:10px;background:#213a45;color:#8ddbc8;display:grid;place-items:center;flex:none}.nav{gap:9px;margin-top:14px}.nav-tile{min-height:91px;background:#172637;border:1px solid #34475a;border-radius:13px;padding:12px 10px;display:flex;flex-direction:column;gap:7px;align-items:flex-start;color:#eaf3ff;text-decoration:none}.nav-tile .tile-icon{width:31px;height:31px}.nav-tile strong{display:block;font-size:13px;line-height:1.25}.nav-tile small{display:block;font-size:10px;line-height:1.4;margin-top:3px}.card-heading{display:flex;gap:10px;align-items:center;margin-bottom:13px}.card-heading h2{line-height:1.3;font-size:15px}.card-heading small{display:block;line-height:1.4;margin-top:3px}.actions{gap:9px}.actions button{gap:7px;min-height:45px;font-size:13px}.button,button{font-size:13px;gap:8px}.fact{font-size:12px}.big{font-size:21px}.account-card{padding:13px;border-radius:13px;background:#101c2a}.account-card strong{font-size:14px}.status{font-size:11px}.danger-zone{border-top:1px solid #49313c;padding-top:12px;margin-top:14px}.danger-zone small{display:block;margin-top:5px}.grid{grid-template-columns:1fr;gap:0}.grid>.panel{margin-bottom:12px}label{font-size:12px;color:var(--muted)}.reset-confirm{border:1px solid #854552;border-radius:14px;background:#291e28;padding:14px}.nav-tile:focus-visible{outline:2px solid #8ddbc8}.section-head h1{margin:0}@media(min-width:520px){.nav{grid-template-columns:repeat(4,minmax(0,1fr))}.grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}} :root{--bg:#212121;--panel:#2b2b2b;--line:#424242;--muted:#b5b5b5;--text:#f2f2f2}body{background:var(--bg)}.panel,.hero{background:var(--panel);border-color:var(--line);box-shadow:none}.nav-tile,.account-card{background:#303030;border-color:#484848}.tile-icon{background:#363636;color:#a7d7ff}.brand .mark{background:#303030;border-color:#4d4d4d}.brand .mark img{background:#303030}.icon-monitor{color:#7cb9ff}.icon-users,.icon-shield,.icon-play{color:#77d4a1}.icon-mail,.icon-stop,.icon-trash{color:#f58b91}.icon-drive,.icon-eraser{color:#efbd64}.icon-refresh,.icon-swap{color:#b4a1f5}.icon-exit{color:#80d6ca}.icon-chevron{color:#a6a6a6}.button,button{background:#373737;border-color:#535353;color:#f0f0f0}.primary{background:#284768;border-color:#466b91}.success{background:#224b39;border-color:#3d7857}.danger{background:#482c30;border-color:#85515b}.warning{background:#4b3c25;border-color:#8f713f}.google{background:#493a57;border-color:#75618a}.status{padding:6px 10px;border-radius:99px;background:#404040;color:#ededed;border:1px solid #5b5b5b;letter-spacing:.015em}.status[data-tone=good]{background:#214332;color:#9cf3bb;border-color:#477b59}.status[data-tone=warn]{background:#4c3a21;color:#ffda94;border-color:#8a6c39}.status[data-tone=bad]{background:#4d292e;color:#ffb9bf;border-color:#87505a}.status:before{content:'';display:inline-block;width:7px;height:7px;border-radius:50%;background:currentColor;margin-right:7px}.meter{background:#474747}input{background:#252525;border-color:#555}.service-form{margin:6px 0}.service-row{display:flex;justify-content:flex-start;align-items:center;gap:10px;margin:0;padding:9px 11px;min-height:52px;border-radius:11px;background:#303030;border:1px solid #484848;text-align:left}.service-row.selected{border-color:#6daf94;background:#273a32}.service-logo{width:30px;height:30px;flex:none;display:grid;place-items:center;position:relative;overflow:hidden;border-radius:7px;background:#252525}.service-logo img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:#252525;z-index:1}.service-logo.prime{color:#56bbf2}.service-logo.crunchyroll{color:#ff914e}.service-logo.youtube{color:#ff6269}.service-logo.prime,.service-logo.youtube{background:transparent}.service-logo.prime img,.service-logo.youtube img{background:transparent;object-fit:cover;border-radius:7px}.service-label{flex:1;min-width:0}.service-label strong{font-size:13px;display:block;line-height:1.2}.service-label small{font-size:11px;display:block;margin-top:3px;color:var(--muted)}.mode-info{border:1px solid #4c4c4c;border-radius:10px;padding:9px 11px;font-size:12px;margin:10px 0;background:#252525}.mode-info strong{color:#9cf3bb}.mode-info small{display:block;margin-top:3px}.reset-confirm{background:#35272a}.nav-tile .tile-icon{background:#3a3a3a}.panel .card-heading .tile-icon{background:#363636}.danger-zone{border-color:#554043}.hero h1{font-size:20px!important;line-height:1.2;margin:4px 0 5px}.hero .eyebrow{margin-bottom:0;line-height:1.3}.hero #worker-detail{margin:6px 0 3px;line-height:1.45}.nav-tile{min-height:78px;padding:9px 10px}.service-row:disabled{opacity:.55}.status[data-tone=good]{font-weight:750}.icon-cpu{color:#f58b91}.memory-card .meter{margin:9px 0}.memory-card .big{margin:5px 0}.status[data-tone=good]{box-shadow:0 0 0 1px #214332}.step-guide{margin:8px 0 13px;border:1px solid #505050;background:#252525;border-radius:11px;padding:11px}.step-guide summary{cursor:pointer;font-size:13px;font-weight:650;color:#a9dfc0}.step-guide ol{padding-left:20px;margin:8px 0 0;font-size:12px;color:#e1e1e1}.step-guide li{padding:4px 0;border:0;margin:0;border-radius:0}.step-guide a{color:#9bcaff}.step-tip{display:block;color:#e0c78f;font-size:11px;margin:8px 0 4px}.step-tag{font-size:10px;color:#a9dfc0;margin-right:5px}.step-guide strong{font-size:12px}.overview-status{display:inline-flex;align-items:stretch;gap:0;border:1px solid #969696;border-radius:7px;padding:0;font:500 11px/1.25 Arial,sans-serif;letter-spacing:.15px;color:#f3f3f3;background:transparent;max-width:100%;overflow:hidden;vertical-align:middle}.overview-mode{display:flex;align-items:center;justify-content:center;gap:4px;flex:0 0 58px;width:58px;padding:5px 5px;background:#343434;color:#f2f2f2;border-right:1px solid #969696;font:600 10px/1.25 Arial,sans-serif;letter-spacing:.15px;white-space:nowrap}.overview-mode .ui-icon{width:13px;height:13px;flex:none;stroke-width:1.8}.overview-mode[data-mode=auto] .icon-operator,.overview-mode[data-mode=manual] .icon-bot{display:none}.overview-mode[data-mode=auto] .icon-bot{color:#b3e6d2}.overview-mode[data-mode=auto] .robot-eyes{stroke:#e2fff1;stroke-width:2.3;animation:robot-blink 3.4s ease-in-out infinite;transform-box:fill-box;transform-origin:center}@keyframes robot-blink{0%,32%,44%,70%,100%{opacity:1;transform:scaleY(1)}36%,40%{opacity:.16;transform:scaleY(.18)}74%,78%{opacity:.16;transform:scaleY(.18)}}@media(prefers-reduced-motion:reduce){.overview-mode[data-mode=auto] .robot-eyes{animation:none}}.overview-mode[data-mode=manual] .icon-operator{color:#f1d29d}.overview-state{display:flex;align-items:center;gap:5px;padding:5px 7px;min-width:0;overflow-wrap:anywhere}.overview-state:before{content:'';width:7px;height:7px;border-radius:50%;background:currentColor;flex:none}.overview-status[data-service=youtube]{color:#ff929a;border-color:#cf6570}.overview-status[data-service=crunchyroll]{color:#ffae72;border-color:#c5814e}.overview-status[data-service=prime]{color:#82caff;border-color:#5c9fd1}.overview-status[data-service=warn]{color:#ffda94;border-color:#8a6c39}.overview-status[data-active=yes] .overview-state:before{width:11px;height:11px;box-sizing:border-box;background:transparent;border:1.5px solid currentColor;border-right-color:transparent;animation:overview-spin 1.2s linear infinite}.overview-dots{display:none;align-items:center;justify-content:center;gap:2px;flex:0 0 13px;height:11px;color:#f3b34c}.overview-dots i{display:block;width:3px;height:3px;border-radius:50%;background:currentColor;animation:overview-wave 1.5s infinite;flex:none}.overview-dots i:nth-child(2){animation-delay:.18s}.overview-dots i:nth-child(3){animation-delay:.36s}.overview-status[data-waiting=yes][data-active=no] .overview-state:before{display:none}.overview-status[data-waiting=yes][data-active=no] .overview-dots{display:inline-flex}@keyframes overview-wave{0%,60%,100%{transform:translateY(0);opacity:.4}30%{transform:translateY(-3px);opacity:1}}@keyframes overview-spin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.overview-status[data-active=yes] .overview-state:before,.overview-dots i{animation:none}}.status{display:inline-flex;align-items:center;gap:5px;max-width:100%;padding:4px 7px;border-radius:7px;background:transparent;color:#e2e2e2;border:1px solid #898989;font:500 10px/1.25 Arial,sans-serif;letter-spacing:.15px;vertical-align:middle}.status:before{display:none}.status .ui-icon{width:12px;height:12px;display:none;flex:none}.status .status-label{min-width:0;overflow-wrap:anywhere}.status[data-tone=neutral] .icon-statusclock,.status[data-tone=good] .icon-statuscheck,.status[data-tone=warn] .icon-statusalert,.status[data-tone=bad] .icon-statusalert{display:inline-block}.status[data-tone=good]{background:transparent;color:#9cf3bb;border-color:#609879;font-weight:500;box-shadow:none}.status[data-tone=warn]{background:transparent;color:#ffda94;border-color:#b08d4e}.status[data-tone=bad]{background:transparent;color:#ffb9bf;border-color:#b56670}.capacity-free{font-size:11px;line-height:1.35;color:#c4e8d1;display:block}.meter{height:7px}.meter i{background:#65b68b}.meter i[data-tone=warn]{background:#eeb057}.meter i[data-tone=bad]{background:#e96c77}#chrome-storage,#ram-text{font-size:17px;line-height:1.3;font-weight:650}.capacity-free{display:flex;align-items:baseline;justify-content:space-between;gap:4px 8px;flex-wrap:wrap;font-size:12px;line-height:1.4;font-variant-numeric:tabular-nums}.capacity-free span:first-child{font-weight:650;color:#c4e8d1;white-space:nowrap}.capacity-free span:last-child{color:var(--muted);margin-left:auto;white-space:nowrap}#chrome-storage,#ram-text{font-size:19px;font-weight:650;font-variant-numeric:tabular-nums}#browser-controls .actions{gap:8px;margin-top:10px}#browser-controls .actions button{min-height:38px;padding:7px 9px;font-size:12px;border-radius:8px;font-weight:600}#browser-controls .actions .ui-icon{width:15px;height:15px}#browser-controls #start-worker button{background:#283b33;color:#a8e3bf;border-color:#59886e}#browser-controls #stop-worker button{background:#3b2b2e;color:#f0a6ae;border-color:#935761}#browser-controls .actions button:disabled{opacity:.43}#switch-account{border-top:1px solid #454545;padding-top:10px;margin-top:12px}#switch-account .switch-label{display:flex;align-items:center;gap:6px;font-size:12px;font-weight:600;color:#d5d5d5}#switch-account .switch-label .ui-icon{width:15px;height:15px;color:#9bcaff}#switch-account .switch-row{display:flex;gap:7px;align-items:stretch;margin-top:7px}#switch-account input{flex:1;min-width:0;width:auto;min-height:39px;padding:8px 9px;font-size:13px;margin:0;border-radius:8px}#switch-account .switch-row button{flex:0 0 auto;width:auto;min-height:39px;padding:7px 10px;margin:0;font-size:12px;gap:3px;border-radius:8px}#switch-account .switch-row button .ui-icon{width:14px;height:14px}@media(max-width:290px){#switch-account .switch-row{flex-wrap:wrap}#switch-account .switch-row button{width:100%}}#storage-meter,#ram-meter{transition:width .65s ease,background-color .25s ease}#browser-controls button:not(:disabled),.nav-tile,.service-row:not(:disabled){transition:transform .14s ease,background-color .16s ease,border-color .16s ease}#browser-controls button:not(:disabled):active,.nav-tile:active,.service-row:not(:disabled):active{transform:scale(.98)}@media(prefers-reduced-motion:reduce){#storage-meter,#ram-meter,#browser-controls button,.nav-tile,.service-row{transition:none!important;transform:none!important}}.status[data-tone=good] .status-checkmark{stroke-dasharray:1;stroke-dashoffset:0;animation:ready-check-draw .62s ease-out both}.status[data-tone=good] .icon-statuscheck{animation:ready-check-in .38s ease-out both;transform-origin:center}@keyframes ready-check-draw{0%,18%{stroke-dashoffset:1}100%{stroke-dashoffset:0}}@keyframes ready-check-in{0%{opacity:.45;transform:scale(.76)}70%{opacity:1;transform:scale(1.08)}100%{opacity:1;transform:scale(1)}}#service-logins .step-guide summary{transition:color .18s ease}#service-logins .step-guide summary:active{color:#e1fff0}#switch-account input:focus-visible{border-color:#9bcaff}button:not(:disabled),a.button{transition:transform .14s ease,background-color .16s ease,border-color .16s ease}button:not(:disabled):active,a.button:active{transform:scale(.98)}@media(prefers-reduced-motion:reduce){.status[data-tone=good] .status-checkmark,.status[data-tone=good] .icon-statuscheck{animation:none;stroke-dashoffset:0}button:not(:disabled),a.button,#service-logins .step-guide summary{transition:none!important;transform:none!important}}.compact-controls .card-heading{margin-bottom:10px}.compact-controls form{margin:0}.compact-controls .compact-action{display:flex;align-items:center;justify-content:flex-start;gap:8px;min-height:39px;padding:8px 10px;margin:7px 0;font-size:12px;line-height:1.35;border-radius:8px;font-weight:600;text-align:left}.compact-controls .compact-action .ui-icon{width:15px;height:15px}.compact-controls .compact-action .icon-chevron{margin-left:auto}.family-current{border:1px solid #484848;background:#252525;border-radius:9px;padding:9px 10px;margin:7px 0 10px}.family-current-head{display:flex;align-items:center;justify-content:space-between;gap:5px;flex-wrap:wrap}.compact-label{font-size:11px;color:var(--muted)}.family-current>strong{display:block;font-size:13px;line-height:1.4;overflow-wrap:anywhere;margin-top:4px;font-weight:650}.family-current>small{display:block;font-size:10px;margin-top:2px}.compact-note{display:block;font-size:11px;line-height:1.5;margin:5px 0;color:var(--muted)}.compact-note a{color:#9bcaff}.compact-disclosure{border:1px solid #484848;border-radius:8px;margin-top:8px;background:#252525;overflow:hidden}.compact-disclosure summary{display:flex;align-items:center;gap:8px;padding:9px 10px;min-height:42px;cursor:pointer;list-style:none}.compact-disclosure summary::-webkit-details-marker{display:none}.compact-disclosure summary>.ui-icon{width:16px;height:16px;color:#9bcaff;flex:none}.compact-disclosure summary>span{min-width:0;flex:1}.compact-disclosure summary strong{display:block;font-size:12px;font-weight:600;line-height:1.3}.compact-disclosure summary small{display:block;font-size:10px;line-height:1.3;margin-top:2px}.compact-disclosure summary .icon-chevron{width:14px;height:14px;color:var(--muted);transition:transform .18s ease}.compact-disclosure[open]>summary .icon-chevron{transform:rotate(90deg)}.compact-disclosure[open]>summary{border-bottom:1px solid #484848}.disclosure-body{padding:10px}.disclosure-body label{display:block;font-size:12px;font-weight:600;margin-top:4px}.disclosure-body input:not([type=hidden]){font-size:13px;min-height:39px;padding:8px 10px;border-radius:8px;margin:5px 0 9px}.disclosure-body .actions{gap:7px;margin:7px 0}.disclosure-body .actions button{min-height:38px;padding:7px;font-size:12px;font-weight:600;border-radius:8px}.disclosure-body .actions .ui-icon{width:14px;height:14px}.maintenance-list .compact-action>span{flex:1;min-width:0}.maintenance-list .compact-action small{display:block;font-size:10px;font-weight:400;line-height:1.35;margin-top:2px}.maintenance-list .compact-action{margin:0 0 7px}.compact-controls .control-hint{font-size:11px;line-height:1.45;margin:6px 0}.reset-disclosure{border-color:#63464c}.reset-disclosure summary>.ui-icon:first-child,.reset-disclosure summary strong{color:#edb1b9}.reset-disclosure .disclosure-body .danger{justify-content:center}.compact-disclosure summary:focus-visible{outline:2px solid #9bcaff;outline-offset:-2px}@media(prefers-reduced-motion:reduce){.compact-disclosure summary .icon-chevron{transition:none}}.brand{gap:9px;align-items:center}.brand-copy{min-width:0;flex:1}.brand-copy small{line-height:1.3}.bd-clock{flex:none;display:flex;flex-direction:column;align-items:flex-end;gap:1px;padding:5px 8px;border:1px solid #50796e;border-radius:8px;background:#252d2a;line-height:1.25;font-variant-numeric:tabular-nums;white-space:nowrap}.bd-clock-top{display:flex;align-items:center;gap:5px;font-size:9px;font-weight:600;letter-spacing:.6px;color:#b3d8c8}.bd-clock-top svg{width:16px;height:11px;display:block}.bd-clock time{font-size:13px;color:#f2f7f4;font-weight:700;letter-spacing:.2px}.bd-clock #bd-date{font-size:9px;color:#c0cdc6}@media(max-width:430px){.brand{gap:8px}.brand .mark{width:42px;height:42px}.brand .brand-copy strong{font-size:15px}.brand .brand-copy small{font-size:10px}.bd-clock{padding:5px 7px}}@media(max-width:315px){.brand{flex-wrap:wrap}.bd-clock{margin-left:auto}}.bd-clock{display:flex;flex-direction:row;align-items:center;gap:7px;padding:6px 8px;background:linear-gradient(145deg,#162820,#111918 75%);border-color:#54c98c;border-radius:8px}.bd-clock .bd-flag{width:29px;height:20px;flex:none}.bd-clock-copy{padding-left:7px;border-left:1px solid #4a655b;line-height:1.35}.bd-clock time{display:block;font-size:13px;font-weight:750}.bd-clock #bd-date{display:block;font-size:9px;margin-top:2px}.brand-copy strong{white-space:normal}.overview-meta{display:flex;justify-content:space-between;align-items:center;gap:5px;flex-wrap:wrap;margin:5px 0}.theme-control{display:flex;align-items:center;gap:4px;font-size:10px;color:var(--muted)}.theme-control select{max-width:114px;background:#303030;color:var(--text);border:1px solid #636363;border-radius:5px;font:500 10px system-ui;padding:3px 4px}.tech-eyebrow{display:flex;align-items:center;gap:7px}.circuit-line{flex:1;min-width:12px;height:13px;color:#739b9e}.tech-stripes{color:#8ebdb6;font:700 13px monospace;letter-spacing:1px;white-space:nowrap}.overview-title-bot{display:none}.hero{border-color:#565f60}.engine-panel{border-color:#56856f}.engine-heading{display:flex;align-items:center;gap:9px;padding:8px;background:#252c28;border:1px solid #456354;border-radius:8px;margin-bottom:10px}.engine-robot{width:35px;height:35px;flex:none}.engine-eye{fill:#65ffc2;animation:robot-blink 3.4s ease-in-out infinite;transform-box:fill-box;transform-origin:center}.engine-title{flex:1;min-width:0;border-left:1px solid #6d8c80;padding-left:9px}.engine-title strong{display:block;font-size:13px;font-weight:750;line-height:1.3;letter-spacing:.6px}.engine-title small{display:block;font-size:9px;color:#91cdb0;letter-spacing:1.3px;line-height:1.3;margin-top:3px}.active-account,.capacity-panel{padding:11px 12px;border-radius:12px;margin-bottom:10px}.active-account-head{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap}.account-title{display:flex;align-items:center;gap:8px;min-width:0}.account-title>.ui-icon{width:24px;height:24px;color:#83c7a9}.active-account .eyebrow{font-size:10px;line-height:1.25}.active-account #active-stock{font-size:18px;line-height:1.2;margin:2px 0 0}.account-facts{margin:7px 0}.account-facts .fact{padding:5px 0;gap:6px}.account-facts .fact strong{font-size:11px;overflow-wrap:anywhere}.account-facts .fact span{font-size:11px}.desktop-open{min-height:36px!important;padding:6px 9px!important;font-size:12px!important;border-radius:8px!important;justify-content:flex-start!important}.desktop-open .ui-icon{width:15px;height:15px}.desktop-open .icon-chevron{margin-left:auto}.capacity-heading{display:flex;align-items:center;gap:6px;margin-bottom:8px}.capacity-heading>.ui-icon{width:16px;height:16px;color:#f58b91}.capacity-heading strong{font-size:13px}.capacity-heading small{font-size:10px;margin-left:auto}.capacity-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}.capacity-card{min-width:0;padding:9px 8px;border:1px solid #484848;border-radius:8px;background:#252525}.capacity-title{display:flex;align-items:center;gap:4px;color:#ddd;font-size:11px;font-weight:650}.capacity-title .ui-icon{width:13px;height:13px;color:#edc675}.capacity-card.memory-card .capacity-title .ui-icon{color:#f58b91}.capacity-card #chrome-storage,.capacity-card #ram-text{font-size:13px;line-height:1.3;margin:5px 0;font-weight:650}.capacity-card .meter{height:5px;margin:7px 0 5px}.capacity-card .capacity-free{display:flex;flex-direction:column;gap:1px;font-size:10px;line-height:1.35}.capacity-card .capacity-free span:last-child{margin-left:0;white-space:normal}.capacity-card .capacity-free span:first-child{font-size:12px}.capacity-card .capacity-free span{max-width:100%}html[data-runner-theme=soft]{--bg:#191b1c;--panel:#252728;--line:#4e585b;--muted:#b8c0c1;--text:#eef2f3}html[data-runner-theme=hybrid]{--bg:#141618;--panel:#1b1f21;--line:#465052;--muted:#b7bfc1;--text:#edf1f3}html[data-runner-theme=soft] .hero,html[data-runner-theme=hybrid] .hero{background:linear-gradient(145deg,#202628,var(--panel) 65%)}html[data-runner-theme=soft] .hero h1,html[data-runner-theme=hybrid] .hero h1{display:flex;align-items:center;gap:7px;letter-spacing:.4px}html[data-runner-theme=soft] .overview-title-bot,html[data-runner-theme=hybrid] .overview-title-bot{display:inline-flex;color:#b7e9e5}html[data-runner-theme=soft] .engine-panel,html[data-runner-theme=hybrid] .engine-panel{border-color:#75c29c;background:linear-gradient(145deg,#222b28,var(--panel) 55%);border-radius:8px}html[data-runner-theme=soft] .nav-tile,html[data-runner-theme=hybrid] .nav-tile{flex-direction:row;align-items:center;gap:7px;min-height:59px;padding:9px 7px;background:#262c2e;position:relative;border-radius:9px}html[data-runner-theme=soft] .nav-tile strong,html[data-runner-theme=hybrid] .nav-tile strong{font-size:11px}html[data-runner-theme=soft] .nav-tile .tile-icon,html[data-runner-theme=hybrid] .nav-tile .tile-icon{width:27px;height:27px;flex:none}html[data-runner-theme=soft] .nav-tile:before,html[data-runner-theme=hybrid] .nav-tile:before{content:'';position:absolute;left:0;top:11px;bottom:11px;width:2px;background:var(--accent,#82bfff)}.nav-tile:nth-child(2){--accent:#68e8a6}.nav-tile:nth-child(3){--accent:#ff8c9f}.nav-tile:nth-child(4){--accent:#f4cb58}.service-prime{--service-accent:#29b4ff}.service-crunchyroll{--service-accent:#ff913b}.service-youtube{--service-accent:#ff4b6a}html[data-runner-theme=soft] .service-label,html[data-runner-theme=hybrid] .service-label{border-left:2px solid var(--service-accent);padding-left:9px}html[data-runner-theme=soft] .service-row,html[data-runner-theme=hybrid] .service-row{background:#24292b;border-color:#41494b}html[data-runner-theme=soft] .service-row.selected,html[data-runner-theme=hybrid] .service-row.selected{background:#243b31;border-color:#6daf94}html[data-runner-theme=hybrid] .engine-panel{border:1px solid #5cffaa;background:radial-gradient(ellipse at 45% 0,#1c2f29,#171c1d 36%,#131719 95%);box-shadow:inset 0 0 13px #5cffaa18}html[data-runner-theme=hybrid] .engine-heading{background:linear-gradient(120deg,#1b2925,#111719 80%);border-color:#4c9875}html[data-runner-theme=hybrid] .engine-robot{width:42px;height:42px}html[data-runner-theme=hybrid] .engine-title small{color:#5ef6a3;letter-spacing:2px}html[data-runner-theme=hybrid] .tech-stripes{color:#5ef6a3}html[data-runner-theme=hybrid] .overview-status{border-color:#66bca2;border-radius:5px;background:linear-gradient(100deg,#273334,#141b1c 55%)}html[data-runner-theme=hybrid] .overview-mode{background:#273334;border-right:1px solid #66888a}html[data-runner-theme=hybrid] .overview-state{font-style:italic;font-weight:650}html[data-runner-theme=hybrid] .overview-status[data-service=youtube]{border-color:#cf6570}html[data-runner-theme=hybrid] .overview-status[data-service=crunchyroll]{border-color:#c5814e}html[data-runner-theme=hybrid] .overview-status[data-service=prime]{border-color:#5c9fd1}html[data-runner-theme=hybrid] .overview-status[data-service=warn]{border-color:#8a6c39}html[data-runner-theme=hybrid] .nav-tile:before{box-shadow:0 0 6px var(--accent,#82bfff)}html[data-runner-theme=soft] .capacity-card,html[data-runner-theme=hybrid] .capacity-card{background:#202627;border-color:#485456}@media(max-width:340px){.bd-clock{padding:5px;gap:4px}.bd-clock .bd-flag{width:23px;height:16px}.bd-clock-copy{padding-left:4px}.bd-clock time{font-size:11px}.brand .brand-copy strong{font-size:13px}.brand .brand-copy small{font-size:9px}.capacity-card{padding:7px 5px}.capacity-card #chrome-storage,.capacity-card #ram-text{font-size:12px}}@media(prefers-reduced-motion:reduce){.engine-eye{animation:none}}.brand{padding-right:3px}.overview-meta{gap:7px 8px;margin:6px 0 4px;align-items:center}.live-caption{display:inline-flex;align-items:center;gap:5px;font-size:10px;line-height:1.3;white-space:nowrap}.live-caption i{width:5px;height:5px;border-radius:50%;background:#9acdbb;flex:none;animation:live-breathe 2.2s ease-in-out infinite}@keyframes live-breathe{0%,100%{opacity:.9;box-shadow:0 0 4px #9acdbb70}50%{opacity:.35;box-shadow:none}}.theme-tabs{display:inline-flex;align-items:stretch;max-width:100%;border:1px solid #5a5a5a;border-radius:6px;overflow:hidden;flex:none;background:#252525;margin-left:auto}.theme-tabs button{font:500 10px/1.3 system-ui,sans-serif;min-height:28px;width:auto;padding:4px 7px;margin:0;border:0;border-right:1px solid #4e4e4e;border-radius:0;color:#adadad;background:transparent;white-space:nowrap;transform:none;transition:background-color .18s,color .18s}.theme-tabs button:last-child{border-right:0}.theme-tabs button[aria-pressed=true]{color:#f2f2f2;background:#424242;font-weight:650}.theme-tabs button:active{transform:none!important}.theme-tabs button:focus-visible{outline:2px solid #9bcaff;outline-offset:-2px}html[data-runner-theme=soft] .theme-tabs button[aria-pressed=true],html[data-runner-theme=hybrid] .theme-tabs button[aria-pressed=true]{background:#32423f;color:#d3eee4}.step-guide{padding:0;border-radius:8px;margin:8px 0 10px;background:#252525;border-color:#484848;overflow:hidden}.step-guide summary{display:flex;align-items:center;gap:6px;padding:8px 9px;min-height:36px;font:600 12px/1.35 system-ui,sans-serif;color:#cbd5dd;list-style:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;touch-action:manipulation;transition:none}.step-guide summary::-webkit-details-marker{display:none}.step-guide summary:active{color:#cbd5dd;background:transparent;transform:none}.step-guide summary:focus-visible{outline:2px solid #9bcaff;outline-offset:-2px}.step-guide summary>.ui-icon{width:14px;height:14px;flex:none;color:#96adbd}.step-guide summary>small{margin:0 0 0 auto;font-size:10px;font-weight:400;color:#9e9e9e;white-space:nowrap}.step-guide summary>.icon-chevron{transition:transform .18s ease}.step-guide[open] summary>.icon-chevron{transform:rotate(90deg)}.step-guide[open] summary{border-bottom:1px solid #414141}.step-guide ol{margin:6px 9px 5px;padding-left:17px;font-size:11px;color:#bfc1c2;line-height:1.45}.step-guide li{padding:2px 0}.step-guide strong{font-size:inherit;font-weight:600;color:#d8dcdf}.step-guide a{color:#adc8dc}.step-guide .guide-note{display:block;border-top:1px solid #414141;margin:5px 9px 8px;padding-top:6px;font-size:10px;line-height:1.45;color:#adadad}.step-tag{font-size:9px;font-weight:500;letter-spacing:.1px;color:#a4b5ba;margin-right:4px}.step-tip{font-size:10px;color:#b5b5b5;line-height:1.4;margin:4px 0}.compact-note{font-size:10px;line-height:1.4}.mode-info small{font-size:11px;line-height:1.4}.engine-panel>small{font-size:10px;line-height:1.4}.hero #worker-detail{font-size:11px;line-height:1.45;color:var(--muted)}@media(prefers-reduced-motion:reduce){.live-caption i{animation:none}.theme-tabs button,.step-guide summary>.icon-chevron{transition:none}}.appearance-menu{position:relative;margin-left:auto;flex:none}.appearance-menu>summary{display:flex;align-items:center;gap:5px;list-style:none;cursor:pointer;font:400 10px/1.3 system-ui,sans-serif;color:var(--muted);padding:5px 2px;min-height:26px;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent}.appearance-menu>summary::-webkit-details-marker{display:none}.appearance-icon{width:14px;height:14px;flex:none}.appearance-menu>summary:focus-visible{outline:1px solid #9bcaff;border-radius:4px;outline-offset:2px}.appearance-options{position:absolute;top:100%;right:0;z-index:20;background:#292929;border:1px solid #5a5a5a;box-shadow:0 5px 16px #0005;border-radius:8px;padding:7px;min-width:max-content}.appearance-options>small{display:block;font-size:10px;margin:0 0 5px 1px;color:#adadad}.appearance-options .theme-tabs{margin:0}.engine-panel .step-guide{margin:8px 0 0;padding:0;border:0;border-top:1px solid var(--line);background:transparent;border-radius:0}.engine-panel .step-guide summary{min-height:29px;padding:6px 1px 1px;gap:5px;font:400 11px/1.4 system-ui,sans-serif;color:var(--muted)}.engine-panel .step-guide summary:active{color:var(--muted)}.engine-panel .step-guide summary>.ui-icon{width:13px;height:13px;color:var(--muted)}.engine-panel .step-guide summary>.icon-chevron{margin-left:auto}.engine-panel .step-guide[open] summary{border-bottom:0}.engine-panel .step-guide ol{margin:6px 0 5px;padding-left:18px}.engine-panel .step-guide .guide-note{margin:5px 0 0}.appearance-options{min-width:184px;max-width:calc(100vw - 40px)}.appearance-options .clock-options-title{border-top:1px solid #454545;padding-top:7px;margin-top:8px}.clock-options{display:grid;grid-template-columns:1fr;gap:2px}.clock-options button{min-height:28px;margin:0;padding:5px 7px;justify-content:flex-start;border:1px solid transparent;border-radius:5px;background:transparent;color:#bcbcbc;font:500 11px/1.3 system-ui,sans-serif;text-align:left;transform:none!important}.clock-options button[aria-pressed=true]{background:#383838;border-color:#5c5c5c;color:#f0f0f0}.clock-options button[aria-pressed=true]:after{content:'✓';margin-left:auto;color:#b3d8c8}.bd-clock{--clock-line:#8d816a;--clock-bg:transparent;--clock-time:#f4e2bf;--clock-date:#bdb3a2;border:1px solid var(--clock-line);background:var(--clock-bg);box-shadow:none;gap:7px;padding:5px 7px;border-radius:7px;align-items:center}.bd-clock-copy{border-left:1px solid var(--clock-line);padding-left:7px}.bd-clock time{color:var(--clock-time);font-variant-numeric:tabular-nums}.bd-clock #bd-date{color:var(--clock-date)}html:not([data-runner-clock]) .bd-clock,html[data-runner-clock=rail] .bd-clock{border:0;border-top:1px solid var(--clock-line);border-bottom:1px solid var(--clock-line);border-radius:0;padding:5px 7px;gap:8px}html:not([data-runner-clock]) .bd-clock-copy,html[data-runner-clock=rail] .bd-clock-copy{border:0;padding:0}html[data-runner-clock=terminal] .bd-clock{--clock-line:#647a87;--clock-bg:#252b2e;--clock-time:#d8edf6;--clock-date:#aab9bf}html[data-runner-clock=terminal] .bd-clock-copy{border:0;padding:0}html[data-runner-clock=terminal] .bd-clock time{font:700 14px/1.2 monospace;letter-spacing:.3px}html[data-runner-clock=terminal] .bd-clock #bd-date{font:9px/1.3 monospace}html[data-runner-clock=segmented] .bd-clock{--clock-line:#777;--clock-bg:#292929;--clock-time:#f4f4f4;--clock-date:#b6b6b6;border-radius:6px;gap:0;padding:0;overflow:hidden}html[data-runner-clock=segmented] .bd-clock .bd-flag{box-sizing:content-box;background:#363636;padding:9px 6px}html[data-runner-clock=segmented] .bd-clock-copy{padding:5px 7px;border-color:#686868}html[data-runner-clock=warm] .bd-clock{--clock-line:#887b63;--clock-bg:#2b2925;--clock-time:#f4e2bf;--clock-date:#b7b7b7;border-radius:8px}.engine-panel .info-guide{border:0;margin:6px 0 0}.engine-panel .info-guide summary{width:max-content;max-width:100%;border:1px solid #555;border-radius:6px;padding:4px 7px;min-height:30px;font:400 11px/1.3 system-ui;color:var(--muted)}.engine-panel .info-guide[open] summary{border:1px solid #555}.engine-panel .info-guide summary>.icon-chevron{margin-left:2px;width:11px;height:11px}.guide-paper{margin-top:8px;border:1px solid #515b60;border-left:2px solid #8ca8b9;border-radius:7px;padding:10px;background:#242829;user-select:text}.guide-title{font-weight:650;font-size:12px;color:#d6e0e4}.guide-intro{font-size:10px;color:#aebbc1;margin:3px 0 8px}.engine-panel .guide-paper ol{list-style:none;counter-reset:guide;padding:0;margin:0}.engine-panel .guide-paper li{counter-increment:guide;position:relative;padding:5px 0 5px 23px;margin:0;border:0;font-size:11px;line-height:1.5}.guide-paper li:before{content:counter(guide,decimal-leading-zero);position:absolute;left:0;top:6px;font:600 10px/1.5 monospace;color:#9fb8c6}.guide-paper li strong,.guide-paper .guide-note strong{display:block;color:#d7dfe1;font-size:11px;font-weight:600}.guide-paper li span,.guide-paper .guide-note span{display:block;color:#b9c2c7}.engine-panel .guide-paper .guide-note{border-top:1px solid #485155;padding-top:7px;margin-top:6px;font-size:10px;line-height:1.5}@media(max-width:340px){.bd-clock{gap:4px;padding:4px 5px}.bd-clock-copy{padding-left:4px}html[data-runner-clock=terminal] .bd-clock time{font-size:12px}html[data-runner-clock=segmented] .bd-clock .bd-flag{padding:7px 4px}html[data-runner-clock=segmented] .bd-clock-copy{padding:4px 5px}}</style>";
const glyphs = {
 statuscheck:'<circle cx="12" cy="12" r="9"/><path class="status-checkmark" pathLength="1" d="m8 12 3 3 5-6"/>',
 statusclock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
 statusalert:'<path d="M12 3 2 20h20L12 3zM12 9v4M12 16v.1"/>',
 bot:'<rect x="4" y="7" width="16" height="13" rx="3"/><path d="M12 3v4M2 12v3M22 12v3"/><path class="robot-eyes" d="M9 12v2M15 12v2"/>',
 operator:'<path d="M2 21a8 8 0 0 1 10-7.75"/><circle cx="10" cy="7" r="4"/><circle cx="18" cy="18" r="3"/><path d="M18 13v2m0 6v2m5-5h-2m-6 0h-2m8.5-3.5-1.4 1.4m-4.2 4.2-1.4 1.4m7 0-1.4-1.4m-4.2-4.2-1.4-1.4"/>',
 monitor:'<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
 users:'<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M22 21v-2a4 4 0 0 0-3-3.87"/><circle cx="9" cy="7" r="4"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
 mail:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
 drive:'<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 14h18M7 17h.01M11 17h.01"/>',
 cpu:'<rect x="5" y="5" width="14" height="14" rx="2"/><rect x="9" y="9" width="6" height="6" rx="1"/><path d="M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3"/>',
 play:'<path d="m8 5 12 7-12 7z"/>', stop:'<rect x="6" y="6" width="12" height="12" rx="2"/>',
 refresh:'<path d="M20 11a8 8 0 0 0-14-5L3 9m0-6v6h6M4 13a8 8 0 0 0 14 5l3-3m0 6v-6h-6"/>',
 eraser:'<path d="M7 21h14M5 18l-3-3a2 2 0 0 1 0-3L12 2a2 2 0 0 1 3 0l7 7a2 2 0 0 1 0 3l-9 9H8zM6 8l10 10"/>',
 exit:'<path d="M10 17l5-5-5-5M15 12H3M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/>',
 swap:'<path d="M3 7h18m-4-4 4 4-4 4M21 17H3m4-4-4 4 4 4"/>',
 trash:'<path d="M3 6h18M8 6V4h8v2M5 6l1 14h12l1-14M10 10v6m4-6v6"/>',
 chevron:'<path d="m9 18 6-6-6-6"/>', plus:'<path d="M12 5v14M5 12h14"/>',
 shield:'<path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11"/><path d="m9 12 2 2 4-4"/>'
};
const glyph=name=>'<svg class="ui-icon icon-'+name+'" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(glyphs[name]||'')+'</svg>';
const tile=(href,name,title,description)=>'<a class="nav-tile" href="'+href+'"><span class="tile-icon">'+glyph(name)+'</span><span><strong>'+title+'</strong><small>'+description+'</small></span></a>';
const heading=(name,title,sub)=>'<div class="card-heading"><span class="tile-icon">'+glyph(name)+'</span><div><h2>'+title+'</h2><small>'+sub+'</small></div></div>';
const logoUrl='/lab-logo';
const services=Object.freeze({
 prime:{name:'Amazon Prime',logo:'/assets/prime-video.png',cleanLogo:'https://upload.wikimedia.org/wikipedia/commons/7/7c/Amazon_Prime_Video_blue_logo_1.svg',url:'https://www.primevideo.com/'},
 crunchyroll:{name:'Crunchyroll',logo:'/assets/crunchyroll.png',url:'https://www.crunchyroll.com/discover'},
 youtube:{name:'YouTube Premium',logo:'/assets/youtube-premium.png',cleanLogo:'https://upload.wikimedia.org/wikipedia/commons/c/c5/YouTube_social_red_squircle_%282024%29.svg',url:'https://families.google.com/families'}
});
const engineHeading=()=>'<div class="engine-heading"><svg class="engine-robot" viewBox="0 0 48 48" aria-hidden="true"><defs><linearGradient id="engine-metal" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#f5fafb"/><stop offset="1" stop-color="#7b9093"/></linearGradient></defs><path d="M24 7v8" stroke="#b0c8c4" stroke-width="3"/><circle cx="24" cy="6" r="3" fill="#5cffa6"/><rect x="3" y="21" width="7" height="12" rx="3.5" fill="url(#engine-metal)"/><rect x="38" y="21" width="7" height="12" rx="3.5" fill="url(#engine-metal)"/><rect x="7" y="13" width="34" height="28" rx="12" fill="url(#engine-metal)"/><rect x="11" y="17" width="26" height="19" rx="8" fill="#122321" stroke="#54716b"/><circle class="engine-eye" cx="18" cy="26" r="3"/><circle class="engine-eye" cx="30" cy="26" r="3"/><rect x="18" y="38" width="12" height="5" rx="2" fill="#839a9b"/></svg><div class="engine-title"><strong>AUTOMATION SERVICES</strong><small>AUTOMATION ENGINE</small></div><span class="tech-stripes" aria-hidden="true">///</span></div>';
const serviceRow=(key,active)=>{const item=services[key];return '<form class="service-form" method="post" action="/service/login"><input type="hidden" name="service" value="'+key+'"><button class="service-row service-'+key+(active===key?' selected':'')+'"><span class="service-logo '+key+'"><span aria-hidden="true">'+({prime:'P',crunchyroll:'C',youtube:'▶'}[key])+'</span><img src="'+(item.cleanLogo||botUrl+item.logo)+'" data-fallback="'+botUrl+item.logo+'" alt="" referrerpolicy="no-referrer" onerror="if(this.src!==this.dataset.fallback){this.src=this.dataset.fallback}else{this.remove()}"></span><span class="service-label"><strong>'+(key==='youtube'?'<span class="step-tag">STEP 2</span>':'')+item.name+'</strong><small>Manual login · Open dedicated tab</small></span>'+glyph('chevron')+'</button></form>';};
async function openServiceTab(port,key,request=fetch){
  if(!Object.hasOwn(services,key)||!Number.isInteger(port)||port<1||port>65535)throw Error('INVALID_SERVICE');
  const endpoint='http://127.0.0.1:'+port;
  const opts=()=>({signal:AbortSignal.timeout(5000)});
  const response=await request(endpoint+'/json/list',opts());
  if(!response.ok)throw Error('CDP_TARGET_LIST_FAILED');
  const old=await response.json();if(!Array.isArray(old))throw Error('CDP_TARGET_LIST_INVALID');
  const valid=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(id);
  if(old.some(t=>t.type==='page'&&!valid(t.id)))throw Error('CDP_TARGET_ID_INVALID');
  const fresh=await request(endpoint+'/json/new?'+encodeURIComponent(services[key].url),{...opts(),method:'PUT'});
  if(!fresh.ok)throw Error('CDP_TAB_OPEN_FAILED');
  const tab=await fresh.json();if(!valid(tab.id))throw Error('CDP_TARGET_ID_INVALID');
  for(const t of old)if(t.type==='page'&&t.id!==tab.id){
    const closed=await request(endpoint+'/json/close/'+encodeURIComponent(t.id),opts());
    if(!closed.ok)throw Error('CDP_TAB_CLOSE_FAILED');
  }
  return tab.id;
}
const { profileStorageUsage } = require('./chrome-storage');
const { retireCrunchyrollTabs } = require('./chrome-tabs');
const { passwordForManager } = require('./google-login');
const { memoryPressure,createIdleMemoryGuard } = require('./memory-guard');
// Read Linux container cgroup counters (not host-wide free memory).
function runtimeMemory(read=fs.readFileSync){
  const value=path=>Number(String(read(path,'utf8')).trim());
  for(const [usage,limit] of [['/sys/fs/cgroup/memory.current','/sys/fs/cgroup/memory.max'],['/sys/fs/cgroup/memory/memory.usage_in_bytes','/sys/fs/cgroup/memory/memory.limit_in_bytes']]){
    try{const used=value(usage),max=value(limit);if(Number.isFinite(used)&&used>=0&&Number.isFinite(max)&&max>0&&max<1e13)return {usedMiB:Math.round(used/1048576),limitMiB:Math.round(max/1048576),percent:Math.min(100,Math.round(100*used/max))};}catch{}
  }
  return null;
}
// The kernel reports MiB. Convert for display only; do not relabel binary units.
function capacityDisplay(used,total,free,pct){
  if(!Number.isFinite(used)||!Number.isFinite(total)||total<=0||!Number.isFinite(free)||!Number.isFinite(pct))return {main:'Unavailable',left:'Unknown',right:''};
  const mb=v=>Math.round(Math.max(0,v)*1048576/1000000);
  return {main:mb(used)+' / '+mb(total)+' MB used',left:Math.max(0,Math.min(100,Math.round(pct)))+'% free',right:mb(free)+' MB remaining'};
}
const compactServiceCss="<style>.account-control-panel{padding:14px;--account-accent:#f47521;--account-ink:#171717}.account-control-panel[data-account-tab=\"youtube\"]{--account-accent:#c72d3b;--account-ink:#fff}.account-control-panel[data-account-tab=\"prime\"]{--account-accent:#176fae;--account-ink:#fff}.engine-panel .global-controls{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-top:8px}.engine-panel .global-controls form{min-width:0;margin:0}.engine-panel .global-controls button{width:100%;min-height:40px;white-space:normal}.account-control-heading{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 12px}.account-control-heading h2{font-size:16px;margin:0}.account-control-heading a{font-size:12px;white-space:nowrap}.account-tablist{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px;width:100%;padding:4px;border:1px solid var(--line);border-radius:10px;box-sizing:border-box;background:rgba(128,128,128,.07)}.account-tablist button{width:100%;min-width:0;min-height:40px;margin:0;padding:8px 3px;display:flex;align-items:center;justify-content:center;box-sizing:border-box;font-size:clamp(11px,3.1vw,13px);font-weight:700;line-height:1.2;border:1px solid transparent;border-radius:7px;background:transparent;color:var(--text);white-space:normal;overflow-wrap:normal}.account-tablist button[aria-selected=\"true\"]{background:var(--account-accent);border-color:var(--account-accent);color:var(--account-ink)}.account-tablist button:focus-visible{outline:2px solid var(--account-accent);outline-offset:2px}.account-tab-content{margin-top:10px;border:1px solid var(--line);border-top:2px solid var(--account-accent);border-radius:10px;overflow:hidden}.account-tab-content .service-card{display:grid;gap:10px;min-width:0;padding:12px;border:0;background:transparent}.account-tab-content .service-card[hidden]{display:none!important}.account-tab-content h3{font-size:14px;margin:0;color:var(--account-accent)}.account-tab-content .account-current{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px;border:1px solid var(--line);border-radius:8px;min-width:0}.account-tab-content .account-current strong{font-size:13px;overflow-wrap:anywhere}.account-tab-content .account-current small{font-size:11px;display:block}.account-tab-content form{margin:0;min-width:0}.account-tab-content input{width:100%;min-width:0;box-sizing:border-box;font-size:13px;min-height:40px}.account-tab-content button,.account-tab-content .button{min-height:40px;font-size:12px;line-height:1.3;padding:8px;white-space:normal}.account-tab-content .account-login-form button{width:100%}.account-tab-content .account-primary{background:var(--account-accent);border-color:var(--account-accent);color:var(--account-ink)}.account-tab-content .actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;margin:0}.account-tab-content .actions form,.account-tab-content .actions button{width:100%;min-width:0}.account-tab-content .switch-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px}.account-tab-content .compact-disclosure{margin:0}.account-tab-content .compact-disclosure summary{font-size:12px}.account-tab-content .family-current{margin:0}.account-tab-content .compact-note{font-size:11px;line-height:1.4}.account-tab-content .account-heading{display:flex;align-items:center;justify-content:space-between;gap:8px}.account-tab-content .account-heading .status{font-size:10px;white-space:normal}@media(max-width:360px){.account-control-panel{padding:10px}.account-tab-content .service-card{padding:9px}.account-tab-content .switch-row{grid-template-columns:1fr}.account-tablist{gap:2px;padding:3px}}</style>";
const accountLogin=(key,label)=>'<form class="account-login-form" method="post" action="/service/login"><input type="hidden" name="service" value="'+key+'"><button class="account-primary" type="submit">'+glyph('monitor')+' '+escapeHtml(label)+'</button></form>';
const accountTabsScript="(()=>{const root=document.getElementById(\"account-controls\");if(!root)return;const tabs=[...root.querySelectorAll(\"[data-account-select]\")],panes=[...root.querySelectorAll(\"[data-account-pane]\")];if(!tabs.length)return;function select(key,focus=false){if(!tabs.some(t=>t.dataset.accountSelect===key))return;root.dataset.accountTab=key;for(const t of tabs){const active=t.dataset.accountSelect===key;t.setAttribute(\"aria-selected\",String(active));t.tabIndex=active?0:-1;if(active&&focus)t.focus()}for(const p of panes)p.hidden=p.dataset.accountPane!==key;try{sessionStorage.setItem(\"eh-runner-account-tab\",key)}catch{}}for(const t of tabs){t.addEventListener(\"click\",()=>select(t.dataset.accountSelect));t.addEventListener(\"keydown\",e=>{const i=tabs.indexOf(t),next=e.key===\"ArrowRight\"?(i+1)%tabs.length:e.key===\"ArrowLeft\"?(i+tabs.length-1)%tabs.length:e.key===\"Home\"?0:e.key===\"End\"?tabs.length-1:-1;if(next>=0){e.preventDefault();select(tabs[next].dataset.accountSelect,true)}})}function hash(){const p=panes.find(p=>\"#\"+p.id===location.hash);if(p){select(p.dataset.accountPane);return true}return false}addEventListener(\"hashchange\",hash);if(!hash()){let pref=\"\";try{pref=sessionStorage.getItem(\"eh-runner-account-tab\")}catch{}select(pref||\"crunchyroll\")}})();";
const statusTone = v => /FAILED|WORKER_STOPPED|UNAVAILABLE/.test(v) ? 'bad' : /WAITING_FOR_CRUNCHYROLL|SIGNING_IN|MANUAL_MODE|RESETTING|SWITCHING|STOPPING/.test(v) ? 'warn' : /READY|DESKTOP_RUNNING|SELECTED_SERVICE_RUNNING/.test(v) ? 'good' : 'neutral';

function html(res, status, content) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end('<!doctype html><html lang="bn"><head><title>EH Gameshop · Runner</title>' + styles + compactServiceCss + '</head><body><script>(()=>{try{const v=localStorage.getItem("eh-runner-theme");if(["classic","soft","hybrid"].includes(v))document.documentElement.dataset.runnerTheme=v;const c=localStorage.getItem("eh-runner-clock");document.documentElement.dataset.runnerClock=["rail","terminal","segmented","warm"].includes(c)?c:"rail"}catch{document.documentElement.dataset.runnerClock="rail"}})();</script><main class="shell"><header class="brand"><div class="mark">EH<img src="' + logoUrl + '" alt="EH Gameshop" referrerpolicy="no-referrer" onerror="this.remove()"></div><div class="brand-copy"><strong>EH Gameshop</strong><small>Browser &amp; Account Control Center</small></div><div class="bd-clock" title="Bangladesh time · Asia/Dhaka"><svg class="bd-flag" viewBox="0 0 30 20" width="29" height="20" aria-label="Bangladesh flag" role="img"><rect width="30" height="20" rx="1.5" fill="#006a4e"/><circle cx="13.5" cy="10" r="6.6" fill="#f42a41"/></svg><div class="bd-clock-copy"><time id="bd-time">'+escapeHtml(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Dhaka',hour:'2-digit',minute:'2-digit',hour12:true}).format(new Date()).toUpperCase())+'</time><span id="bd-date">'+escapeHtml(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Dhaka',day:'2-digit',month:'short',year:'numeric'}).format(new Date()))+'</span></div></div></header>' + content + '<footer>EH Gameshop · PRIVATE CODESPACES RUNNER · No production queue</footer></main><script>(()=>{const t=document.getElementById("bd-time"),d=document.getElementById("bd-date");if(!t||!d)return;const tf=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Dhaka",hour:"2-digit",minute:"2-digit",hour12:true}),df=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Dhaka",day:"2-digit",month:"short",year:"numeric"});const tick=()=>{const now=new Date();t.textContent=tf.format(now).toUpperCase();d.textContent=df.format(now)};tick();setInterval(tick,1000);const clocks=document.getElementById("clock-options");if(clocks){const applyClock=v=>{if(!["rail","terminal","segmented","warm"].includes(v))return;document.documentElement.dataset.runnerClock=v;for(const b of clocks.querySelectorAll("button[data-clock]"))b.setAttribute("aria-pressed",String(b.dataset.clock===v))};applyClock(document.documentElement.dataset.runnerClock||"rail");clocks.addEventListener("click",e=>{const b=e.target.closest("button[data-clock]");if(!b||!clocks.contains(b))return;applyClock(b.dataset.clock);try{localStorage.setItem("eh-runner-clock",b.dataset.clock)}catch{}const menu=document.getElementById("appearance-menu");if(menu)menu.open=false})}const tabs=document.getElementById("runner-theme");if(tabs){const apply=v=>{if(!["classic","soft","hybrid"].includes(v))return;document.documentElement.dataset.runnerTheme=v;for(const b of tabs.querySelectorAll("button[data-theme]"))b.setAttribute("aria-pressed",String(b.dataset.theme===v))};apply(document.documentElement.dataset.runnerTheme||"classic");tabs.addEventListener("click",e=>{const b=e.target.closest("button[data-theme]");if(!b||!tabs.contains(b))return;apply(b.dataset.theme);try{localStorage.setItem("eh-runner-theme",b.dataset.theme)}catch{}const menu=document.getElementById("appearance-menu");if(menu)menu.open=false});document.addEventListener("click",e=>{const menu=document.getElementById("appearance-menu");if(menu&&menu.open&&!menu.contains(e.target))menu.open=false});document.addEventListener("keydown",e=>{if(e.key==="Escape"){const menu=document.getElementById("appearance-menu");if(menu&&menu.open){menu.open=false;menu.querySelector("summary").focus()}}})}})();</script></body></html>');
}

function redirect(res, location = '/') {
  res.writeHead(303, { Location: location });
  res.end();
}

function stockForKey(key) {
  const parts = key.match(/^cr1\.([\w-]{1,420})\.([\w-]{43})$/);
  return parts && Buffer.from(parts[1], 'base64url').toString().match(/^(STK-\d{4}):[^\r\n]+$/)?.[1];
}

async function keyWorks(key, stockId, fetcher = fetch) {
  if (stockForKey(key) !== stockId) return false;
  // An empty email can never select a job. This request checks the bot's scoped-key authorization.
  const response = await fetcher(botUrl + '/api/cr-worker/claim', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: '' })
  });
  return response.ok && (await response.json()).job === null;
}

// Recovery is scoped to a fresh explicit manager request and current Stock.
async function recoverFamilyKey({stockId,manager,requestId,bridge,familyToken,fetcher=fetch}){
  if(bridge.length<32||familyToken.length<32)return {reason:'CREDENTIALS_UNAVAILABLE'};
  const reply=await fetcher(botUrl+'/api/cr-worker/family-binding-recovery',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
    headers:{'X-Cr-Profile-Bridge':bridge,Authorization:'Bearer '+familyToken,'Content-Type':'application/json'},
    body:JSON.stringify({stockId,manager,requestId})
  });
  if(!reply.ok)return {reason:'HTTP_'+reply.status};
  const result=await reply.json();
  if(result.stockId!==stockId||workerIdentity(result.key)?.stockId!==stockId)return {reason:'SCOPE_MISMATCH'};
  return {key:result.key};
}

async function body(req) {
  let data = '';
  for await (const chunk of req) {
    data += chunk;
    if (data.length > 2048) throw new Error('Request too large');
  }
  return new URLSearchParams(data);
}

function startGateway({ chromeDir, chromeDebugPort, health, desktop = () => 'DESKTOP_RUNNING', storage = () => null, reclaimStorage, restartDesktop,
  port = Number(process.env.PORT || 8080), home = process.env.HOME }) {
  const stockId = process.env.CRUNCHYROLL_STOCK_ID;
  const bridge = process.env.CRUNCHYROLL_PROFILE_PIN_BRIDGE || '';
  const stateDir = process.env.CRUNCHYROLL_RUNNER_STATE_DIR || join(home, 'runner-state');
  const keyFile = join(home, 'crunchyroll-worker-key');
  const pausedFile = join(home, 'crunchyroll-worker-paused');
  const chromeRecoveryFile = join(home, 'crunchyroll-chrome-recovery');
  const primaryFamilyManager = (process.env.YOUTUBE_FAMILY_MANAGER_EMAIL || '').trim().toLowerCase();
  let familyManager=primaryFamilyManager;
  let familySelecting=false;
  let pendingFamilySetup=null;
  let familyRouting=false;
  let familyPreferred=primaryFamilyManager;
  const familyKinds=new Map([[primaryFamilyManager,'PRIMARY']]);
  const familyKind=manager=>familyKinds.get(manager)||'FAMILY MANAGER';
  let familyRouteCheckAt=0;
  const familyRouteNotes=new Map();
  const familyToken = process.env.YOUTUBE_FAMILY_WORKER_TOKEN || '';
  const familyEnabled = primaryFamilyManager.includes('@') && familyToken.length >= 32;
  const familySelectionFile=join(stateDir,'youtube-family-selected-manager');
  const familyActiveFile=join(stateDir,'youtube-family-active-manager');
  const familyFile=(name,manager=familyManager)=>join(stateDir,name+(manager===primaryFamilyManager?'':'-'+createHash('sha256').update(manager).digest('hex').slice(0,24)));
  const familyBindingFile=()=>familyFile('youtube-family-chrome');
  const familyWindowFile = join(stateDir, 'youtube-family-manual-until');
  const familyVerifiedFile=()=>familyFile('youtube-family-last-verified');
  const selectionFile = join(stateDir, 'selection');
  const dashboardSessions = join(stateDir, 'dashboard-sessions');
  const sessionDir = stock => join(dashboardSessions, stock);
  const adminSessions = join(dashboardSessions, 'admins');
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const exclusiveFile=join(stateDir,'exclusive-service-mode');
  const resetHoldFile=join(stateDir,'browser-reset-hold');
  const cleanSlate=fs.existsSync(join(stateDir,'browser-reset-clean-slate'));
  let resetHold=fs.existsSync(resetHoldFile);
  let resetLoginId='';
  // Railway deployment ID is stable across Chrome/account switches.
  // Never invalidate fresh requests on ordinary internal desktop restarts.
  const deploymentId=process.env.RAILWAY_DEPLOYMENT_ID||'';
  const deploymentFenceFile=join(stateDir,'cr-deployment-fence.json');
  let deploymentCutoff=0,runnerFenceReady=!deploymentId,runnerFenceChecking=false;
  if(deploymentId){
    let previous;
    try{previous=JSON.parse(fs.readFileSync(deploymentFenceFile,'utf8'));}catch{}
    if(previous?.id===deploymentId&&Number.isSafeInteger(previous.at)&&previous.at>0)deploymentCutoff=previous.at;
    else{
      deploymentCutoff=Date.now();
      const tmp=deploymentFenceFile+'.tmp';
      fs.writeFileSync(tmp,JSON.stringify({id:deploymentId,at:deploymentCutoff}),{mode:0o600});
      fs.renameSync(tmp,deploymentFenceFile);
      // Old manual service selection must not obstruct fresh Telegram login.
      fs.rmSync(exclusiveFile,{force:true});
      fs.rmSync(familyWindowFile,{force:true});
      console.log('RUNNER_DEPLOYMENT_FENCE_CREATED',deploymentCutoff);
    }
  }
  let resetAt=resetHold?Math.floor(fs.statSync(resetHoldFile).mtimeMs):0;
  const selectedCrFile=join(home,'crunchyroll-selected');
  const familyChosen=()=>!cleanSlate||fs.existsSync(familySelectionFile)||Boolean(familyBinding());
  const crChosen=()=>!cleanSlate||fs.existsSync(selectedCrFile)||fs.existsSync(join(home,'crunchyroll-last-verified'));
  let exclusiveMode='',exclusiveRun=false,modeChanging=false;
  try{const value=fs.readFileSync(exclusiveFile,'utf8').trim();if(Object.hasOwn(services,value))exclusiveMode=value;}catch{}
  try{const selected=fs.readFileSync(familySelectionFile,'utf8').trim().toLowerCase();if(familyEnabled&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(selected)&&selected.length<=254)familyManager=familyPreferred=selected;}catch{}
  try{const active=fs.readFileSync(familyActiveFile,'utf8').trim();if(active===primaryFamilyManager||active===familyPreferred||familyBinding(active))familyManager=active;}catch{}
  fs.mkdirSync(sessionDir(stockId), { recursive: true, mode: 0o700 });
  const proxy = createProxyServer({ target: 'http://127.0.0.1:6080', ws: true });
  const scopedViewerSockets = new Set();
  const adminViewerSockets = new Set();
  const liveViewerSockets = new Set();
  const liveProxy=createProxyServer({target:'http://127.0.0.1:6081',ws:true});
  liveProxy.on('error',(_error,_req,socket)=>socket.destroy());
  const priorityFile=join(stateDir,'youtube-family-order-priority');
  let manualSafety={safe:false,at:0},handoffAt=0,priorityNotice='';
  const priorityActive=()=>fs.existsSync(priorityFile);
  const disconnectAdmin=()=>{for(const socket of adminViewerSockets)socket.destroy()};
  proxy.on('error', (_error, _req, out) => {
    if (typeof out.writeHead === 'function') {
      if (!out.headersSent) out.writeHead(502);
      out.end('Desktop is starting.');
    } else out.destroy();
  });
  let worker;
  let familyWorker;
  let familyBusy = false;
  let familyDisplayJob='',crDisplayJob=false;
  let familyTabOpen = false;
  let familyStatus = 'NOT_CONFIGURED';
  let familyStartedAt = 0;
  let familyCheckAt = 0;
  let status = 'STOPPED';
  let crLoginStep='',crLoginError='';
  let paused = fs.existsSync(pausedFile);
  let stoppingWorker = false;
  let switching = false;
  let shuttingDown = false;
  let lastQueueCheck = 0;
  let queueHadJob = false;
  let chromeEmail = '';
  let restart;
  let pendingLogin = 0;
  let checkingQueue = false;
  let stopGeneration = 0;
  let lastCleanup = 0;
  let retireCrPending=false;
  let handledLogin = '';
  const idleMemoryGuard=createIdleMemoryGuard({threshold:90,idleMs:60000,cooldownMs:300000});
  const memoryResetStamp=join(stateDir,'last-idle-memory-reset');
  let lastMemoryReset=0;
  try{lastMemoryReset=Number(fs.readFileSync(memoryResetStamp,'utf8'))||0;}catch{}

  function storageReady() {
    const before = storage();
    if (!before?.low) return true;
    if (!privateLab && reclaimStorage && Date.now() - lastCleanup >= 60000) {
      lastCleanup = Date.now();
      try {
        reclaimStorage();
        const after = storage();
        if (after) console.log('CHROME_CACHE_CLEANUP', before.freeMiB, after.freeMiB, after.totalMiB);
        if (after && !after.critical) return true;
      } catch (error) { console.warn('CHROME_CACHE_CLEANUP_FAILED', error.code || error.name); }
    }
    if (storage()?.critical) {
      status = 'WAITING_FOR_CHROME_STORAGE';
      return false;
    }
    return true;
  }

  function readSavedKey() {
    try {
      const key = fs.readFileSync(keyFile, 'utf8').trim();
      return stockForKey(key) === stockId ? key : '';
    } catch (error) {
      if (error.code === 'ENOENT') return '';
      throw error;
    }
  }

  function readSession(req) {
    const cookie = (req.headers.cookie || '').match(new RegExp('(?:^|;\\s*)' + cookieName + '=([a-f0-9]{64})'))?.[1];
    if (!cookie) return null;
    const previousAccounts = fs.readdirSync(dashboardSessions, { withFileTypes: true }).filter(entry =>
      entry.isDirectory() && /^STK-\d{4}$/.test(entry.name) && entry.name !== stockId);
    for (const directory of [adminSessions, sessionDir(stockId), join(home, 'dashboard-sessions'),
      ...previousAccounts.map(entry => sessionDir(entry.name))]) {
      try {
        const session = JSON.parse(fs.readFileSync(join(directory, cookie), 'utf8'));
        if (!(session.expires > Date.now()) || typeof session.key !== 'string') return null;
        if (stockForKey(session.key) === stockId) return session;
        // Telegram admin links remain usable when a queued job switches the desktop.
        if (session.admin && stockForKey(session.key)) {
          const key = readSavedKey();
          if (key) return { ...session, key };
        }
        return null;
      } catch (error) { if (error.code !== 'ENOENT') return null; }
    }
    return null;
  }

  function saveSession(key, stock = stockId, admin) {
    const directory = admin ? adminSessions : sessionDir(stock);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const now = Date.now();
    for (const file of fs.readdirSync(directory)) {
      if (!/^[a-f0-9]{64}$/.test(file)) continue;
      const filename = join(directory, file);
      if (fs.statSync(filename).mtimeMs + cookieLifetime * 1000 <= now) fs.unlinkSync(filename);
    }
    const id = randomBytes(32).toString('hex');
    fs.writeFileSync(join(directory, id), JSON.stringify({ key, admin, expires: now + cookieLifetime * 1000 }),
      { flag: 'wx', mode: 0o600 });
    return id;
  }

  function writePrivateFile(file, content) {
    const temp = file + '.tmp';
    fs.writeFileSync(temp, content, { mode: 0o600 });
    fs.renameSync(temp, file);
  }

  function rememberKey(key) {
    writePrivateFile(keyFile, key);
    launch(key);
  }

  function familyBinding(manager=familyManager) {
    if (!familyEnabled) return null;
    try {
      const binding = JSON.parse(fs.readFileSync(familyFile('youtube-family-chrome',manager), 'utf8'));
      return binding.manager === manager && typeof binding.key === 'string' &&
        stockForKey(binding.key) === binding.stock ? binding : null;
    } catch { return null; }
  }

  function verifiedFamilyBindings(){
    const emails=new Set();
    try{
      for(const file of fs.readdirSync(stateDir)){
        if(!/^youtube-family-chrome(?:-[a-f0-9]{24})?$/.test(file))continue;
        try{
          const record=JSON.parse(fs.readFileSync(join(stateDir,file),'utf8'));
          const m=record.manager,binding=familyBinding(m);
          if(!binding)continue;
          const proof=JSON.parse(fs.readFileSync(familyFile('youtube-family-last-verified',m),'utf8'));
          if(proof.manager===m&&proof.stock===binding.stock)emails.add(m);
        }catch{}
      }
    }catch{}
    return [...emails];
  }
  if(exclusiveMode)fs.rmSync(priorityFile,{force:true});
  try{const old=fs.readFileSync(familyWindowFile,'utf8').trim();if(Number(old)>Date.now())writePrivateFile(familyWindowFile,'smart:'+Date.now())}catch{}
  function familyWindowOpen() {
    if (!familyEnabled) return false;
    try { const value=fs.readFileSync(familyWindowFile,'utf8').trim();return value.startsWith('smart:')||Number(value)>Date.now(); }
    catch { return false; }
  }

  function holdForFamily() {
    writePrivateFile(familyWindowFile,'smart:'+Date.now());manualSafety={safe:false,at:0};handoffAt=0;priorityNotice='';
    stopGeneration++;
    worker?.once('close', () => { if (familyWindowOpen()) startFamilyTab(true); });
    drainChild();
  }

  function familyMessage(message) {
    if (familyWorker?.connected) familyWorker.send(message, () => {});
  }

  const loginAttemptFile=manager=>familyFile('youtube-family-login-attempt',manager);
  function recentLoginAttempt(manager){
    try{return Date.now()-Number(fs.readFileSync(loginAttemptFile(manager),'utf8'))<15*60000;}catch{return false;}
  }
  function configuredFamilyPassword(manager,explicit=false){
    if(!explicit&&recentLoginAttempt(manager))return '';
    const password=passwordForManager(process.env.YOUTUBE_FAMILY_LOGIN_VAULT,manager,process.env.YOUTUBE_FAMILY_DEFAULT_PASSWORD);
    if(password)try{writePrivateFile(loginAttemptFile(manager),String(Date.now()));}catch{return '';}
    return password;
  }
  async function reportLoginSetup(setup,state){
    if(!setup?.requestId)return;
    try{await fetch(botUrl+'/api/youtube-family/login-result',{method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),headers:{Authorization:'Bearer '+familyToken,'Content-Type':'application/json'},body:JSON.stringify({manager:setup.manager,id:setup.requestId,state})});}catch{}
  }
  function abortAutomaticSetup(child){
    const setup=pendingFamilySetup;
    if(!setup?.automatic||setup.child!==child||familyBusy||familyWorker!==child)return;
    // A real Google security challenge stays untouched. Do not keep all other
    // services blocked by an unattended Telegram login attempt.
    if(adminViewerSockets.size||scopedViewerSockets.size)return;
    clearTimeout(setup.reviewTimer);
    pendingFamilySetup=null;exclusiveRun=false;exclusiveMode='';
    fs.rmSync(exclusiveFile,{force:true});fs.rmSync(familyWindowFile,{force:true});
    try{writePrivateFile(loginAttemptFile(setup.manager),String(Date.now()));}catch{}
    familyMessage('drain');void reportLoginSetup(setup,'review');
    console.log('YOUTUBE_FAMILY_ON_DEMAND_LOGIN_REVIEW');
  }
  function finishFamilySetup(child) {
    const setup=pendingFamilySetup;
    if(!setup||setup.child!==child||setup.manager!==familyManager||setup.stock!==stockId||familyStatus!=='WORKER_READY'||exclusiveMode!=='youtube'||!exclusiveRun||switching||shuttingDown||modeChanging||familySelecting||familyBusy)return false;
    try {
      // Persist the newly verified binding before releasing the worker's order-claim hold.
      writePrivateFile(familyFile('youtube-family-chrome',setup.manager),JSON.stringify({manager:setup.manager,stock:setup.stock,key:setup.key}));
      writePrivateFile(familyFile('youtube-family-last-verified',setup.manager),JSON.stringify({manager:setup.manager,stock:setup.stock,at:Date.now()}));
      fs.rmSync(exclusiveFile,{force:true});fs.rmSync(resetHoldFile,{force:true});
      fs.rmSync(familyWindowFile,{force:true});
      resetHold=false;exclusiveMode='';exclusiveRun=false;pendingFamilySetup=null;handoffAt=0;priorityNotice='';
      clearTimeout(setup.reviewTimer);
      try{fs.rmSync(loginAttemptFile(setup.manager),{force:true});}catch{}
      void reportLoginSetup(setup,'verified');
      console.log('YOUTUBE_FAMILY_SETUP_AUTO_RESUMED');
      return true;
    }catch(error){console.warn('YOUTUBE_FAMILY_SETUP_SAVE_FAILED',error.code||error.name);return false;}
  }
  function startFamilyTab(focus = false, immediate = focus) {
    if ((exclusiveMode&&!(exclusiveMode==='youtube'&&exclusiveRun))||modeChanging||worker||stoppingWorker||desktop() !== 'DESKTOP_RUNNING' || switching || shuttingDown || familySelecting) return;
    if (familyWorker) {
      if (focus) familyMessage('focus');
      return;
    }
    if (!immediate && Date.now() - familyStartedAt < 20000) return;
    familyStartedAt = Date.now();
    familyStatus = 'CONNECTING';
    familyWorker = spawn(process.execPath, ['/app/scripts/youtube-family-worker.js'], {
      env: { PATH: process.env.PATH, HOME: home, YOUTUBE_FAMILY_WORKER_TOKEN: familyToken,
        YOUTUBE_FAMILY_MANAGER_EMAIL: familyManager, YOUTUBE_FAMILY_BOT_URL: botUrl,
        YOUTUBE_FAMILY_FOCUS_ON_START: focus ? '1' : '',
        YOUTUBE_FAMILY_AUTO_LOGIN_PASSWORD: configuredFamilyPassword(familyManager,Boolean(pendingFamilySetup?.requestId||pendingFamilySetup&&!pendingFamilySetup.automatic)),
        YOUTUBE_FAMILY_CHROME_DEBUG_PORT: String(chromeDebugPort),
        YOUTUBE_FAMILY_OVERVIEW_FILE:familyFile('youtube-family-overview-url'),
        YOUTUBE_FAMILY_MANUAL_FILE:familyWindowFile,
        YOUTUBE_FAMILY_ROUTING_PRIMARY:!exclusiveMode&&familyBinding(primaryFamilyManager)?primaryFamilyManager:'' },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc']
    });
    const setupChild=familyWorker;
    if(pendingFamilySetup&&pendingFamilySetup.manager===familyManager)pendingFamilySetup.child=setupChild;
    const output = line => {
      if(familyWorker!==setupChild)return;
      if (/^YOUTUBE_FAMILY_INVITE_CONTROL role=\d+ text=\d+ disabled=(?:true|false)$/.test(line)) return console.log(line);
      // Forward only bounded, non-sensitive inspection diagnostics.
      if(/^YOUTUBE_FAMILY_SCOPED_SEND_(?:READY|BLOCKED) \{[A-Za-z0-9_":,{} -]{1,500}\}$/.test(line))return console.log(line);
      if(/^YOUTUBE_FAMILY_INSPECT_(?:RESULT (?:inspected|failed|review) [A-Z_]*|ERROR (?:TIMEOUT|BROWSER_ERROR))$/.test(line)||
         /^YOUTUBE_FAMILY_DUPLICATE_TABS_CLOSED [0-9]{1,3}$/.test(line)||
         /^YOUTUBE_FAMILY_GROUP_INSPECTED \{"cards":\d+,"members":\d+,"free":(?:null|\d+),"unknown":\d+,"unread":(?:null|\d+)\}$/.test(line))return console.log(line);
      if (!/^YOUTUBE_FAMILY_[A-Z0-9_]+$/.test(line)) return;
      if (/^YOUTUBE_FAMILY_(?:WAITING_FOR_GOOGLE_SIGN_IN|WAITING_FOR_MANAGER_VERIFICATION|WORKER_READY|WORKER_START_FAILED)$/.test(line)) {
        familyStatus = line.slice('YOUTUBE_FAMILY_'.length);
        if(familyStatus==='WORKER_READY')try{fs.rmSync(loginAttemptFile(familyManager),{force:true});}catch{}
        if (familyStatus === 'WORKER_READY' && pendingFamilySetup) {finishFamilySetup(setupChild);}
        else if (familyStatus === 'WORKER_READY' && familyBinding()?.stock === stockId) {
          try { writePrivateFile(familyVerifiedFile(), JSON.stringify({ manager: familyManager, stock: stockId, at: Date.now() })); } catch {}
        }
      }
      console.log(line);
      // Waiting is an intermediate screen state, not a proven terminal error.
      // Give the worker a bounded recovery window; don't abort on the first mismatch.
      if(pendingFamilySetup?.automatic&&['WAITING_FOR_GOOGLE_SIGN_IN','WAITING_FOR_MANAGER_VERIFICATION','WORKER_START_FAILED'].includes(familyStatus)){
        const setup=pendingFamilySetup;
        if(familyStatus==='WORKER_START_FAILED')abortAutomaticSetup(setupChild);
        else if(!setup.reviewTimer){
          setup.reviewTimer=setTimeout(()=>{
            if(pendingFamilySetup===setup&&familyWorker===setupChild&&['WAITING_FOR_GOOGLE_SIGN_IN','WAITING_FOR_MANAGER_VERIFICATION'].includes(familyStatus))abortAutomaticSetup(setupChild);
          },45000);setup.reviewTimer.unref?.();
        }
      }
    };
    createInterface({ input: familyWorker.stdout }).on('line', output);
    createInterface({ input: familyWorker.stderr }).on('line', output);
    familyWorker.on('message', message => {
      if (message === 'family-tab-open') familyTabOpen = true;
      if(message?.type==='family-manual-safety')manualSafety={safe:message.safe===true,at:Date.now()};
      if (message === 'family-job-started') familyBusy = true;
      if(message?.type==='family-display-job'&&['invite','inspect','cancel'].includes(message.action))familyDisplayJob=message.action;
      if (message === 'family-job-idle'){familyBusy=false;familyDisplayJob='';}
    });
    familyWorker.once('error', () => { familyStatus = 'WORKER_START_FAILED'; });
    familyWorker.once('close', () => {
      familyWorker = null;manualSafety={safe:false,at:0};
      if(exclusiveMode==='youtube')exclusiveRun=false;
      familyBusy = false;familyDisplayJob='';
      familyTabOpen = false;
      if (familyStatus !== 'WORKER_START_FAILED') familyStatus = 'DISCONNECTED';
      if(pendingFamilySetup?.child===setupChild){
        const setup=pendingFamilySetup;setup.child=null;
        if(setup.automatic){pendingFamilySetup=null;exclusiveMode='';exclusiveRun=false;fs.rmSync(exclusiveFile,{force:true});fs.rmSync(familyWindowFile,{force:true});try{writePrivateFile(loginAttemptFile(setup.manager),String(Date.now()));}catch{}void reportLoginSetup(setup,'review');}
      }
    });
    if (focus) familyMessage('focus');
  }

  function drainChild() {
    clearTimeout(restart);
    restart = undefined;
    if (!worker) { status = 'STOPPED'; return; }
    stoppingWorker = true;
    status = 'STOPPING_AFTER_CURRENT_JOB';
    if (worker.connected) worker.send('drain', error => {
      if (error) console.error('Worker stop request could not be delivered:', error.code);
    });
  }

  function stopRunner() {
    writePrivateFile(pausedFile, 'paused\n');
    paused = true;
    stopGeneration++;
    drainChild();
  }

  function resetBlockReason(fullReset=false) {
    if (!restartDesktop) return 'Restart unavailable';
    if (switching || shuttingDown || familySelecting || familyRouting || modeChanging) return 'অ্যাকাউন্ট পরিবর্তন বা Restart চলছে।';
    if(exclusiveMode&&!fullReset)return 'আগে Resume automatic queue চাপো।';
    if(pendingLogin||checkingQueue)return 'চলমান যাচাই শেষ হলে আবার চেষ্টা করুন।';
    if (priorityActive()||handoffAt) return 'Reseller order priority · চলতি কাজ শেষ হলে চেষ্টা করুন।';
    if (familyWindowOpen()&&!fullReset) return 'আগে Exit manual mode চাপো।';
    if (familyBusy || (worker && queueHadJob) || stoppingWorker) return 'চলমান কাজ শেষ হলে আবার চেষ্টা করো।';
    return '';
  }
  function resetDesktopTabs(fullReset = false) {
    if (resetBlockReason(fullReset)) return false;
    switching = true;
    stopGeneration++;
    disconnectAdmin();for(const socket of liveViewerSockets)socket.destroy();for(const socket of scopedViewerSockets)socket.destroy();
    const drains = [];
    if (worker) {
      drains.push(new Promise(resolve => worker.once('close', resolve)));
      drainChild();
    }
    if (familyWorker) {
      drains.push(new Promise(resolve => familyWorker.once('close', resolve)));
      familyMessage('drain');
    }
    status = 'RESETTING_CHROME_TABS';
    let resetTimer;
    const drained = Promise.race([Promise.all(drains).then(()=>true),new Promise(resolve=>{resetTimer=setTimeout(()=>resolve(false),30000);})]);
    void drained.then(ok => {
      clearTimeout(resetTimer);
      if(!ok){switching=false;status='CHROME_DESKTOP_UNAVAILABLE';console.warn('BROWSER_RESET_DRAIN_TIMEOUT');return;}
      if(fullReset){writePrivateFile(join(stateDir,'browser-reset-requested'),'RESET_BROWSER_PROFILES_V1\n');console.log('BROWSER_PROFILES_RESET_REQUESTED');}
      else console.log('CHROME_TAB_RESET_REQUESTED');
      restartDesktop();
    }).catch(() => { switching = false; status = 'CHROME_DESKTOP_UNAVAILABLE'; });
    return true;
  }

  function switchAccount(nextStock, key, manualSelect=false) {
    if(typeof key!=='string'||workerIdentity(key)?.stockId!==nextStock){console.warn('SESSION_SWITCH_SCOPE_REJECTED');return false;}
    if ((exclusiveMode&&!(manualSelect&&exclusiveMode==='crunchyroll'&&!exclusiveRun&&!worker&&!familyWorker))||modeChanging||!restartDesktop || familyBusy || (worker&&queueHadJob) || switching || shuttingDown || !storageReady()) return false;
    switching = true;
    const finishSwitch = () => {
      try {
        writePrivateFile(selectionFile, `${nextStock}\n${key}\n`);
        restartDesktop();
      } catch (error) {
        switching = false;
        status = error.code === 'ENOSPC' ? 'WAITING_FOR_CHROME_STORAGE' : 'WORKER_KEY_CHECK_FAILED';
        console.warn('Could not open queued Stock:', error.code || error.name);
      }
    };
    const drains = [];
    if (worker) {
      drains.push(new Promise(resolve => worker.once('close', resolve)));
      drainChild();
    }
    if (familyWorker) {
      drains.push(new Promise(resolve => familyWorker.once('close', resolve)));
      familyMessage('drain');
    }
    if (drains.length) void Promise.all(drains).then(finishSwitch);
    else setTimeout(finishSwitch, 500);
    status = 'SWITCHING_ACCOUNT';
    return true;
  }

  function launch(key) {
    // Live Telegram jobs are not routed here. Manual Chrome is independent.
    if(privateLab){console.log('LAB_MANUAL_ONLY_NO_TELEGRAM_QUEUE');return;}
    if(!runnerFenceReady){console.log('RUNNER_WAITING_FOR_DEPLOYMENT_FENCE');return;}
    if(typeof key!=='string'||workerIdentity(key)?.stockId!==stockId){console.warn('SESSION_LAUNCH_SCOPE_REJECTED');return;}
    if ((exclusiveMode&&!(exclusiveMode==='crunchyroll'&&exclusiveRun))||modeChanging||familyWorker||familyBusy||familyRouting||worker || stoppingWorker || paused || switching || shuttingDown || familyWindowOpen()) return;
    clearTimeout(restart);
    restart = undefined;
    if (desktop() === 'STARTING') {
      status = 'CONNECTING_TO_CHROME';
      restart = setTimeout(() => launch(key), 1000);
      return;
    }
    if (desktop() !== 'DESKTOP_RUNNING') { status = 'CHROME_DESKTOP_UNAVAILABLE'; return; }
    if (!storageReady()) return;
    status = 'CONNECTING_TO_CHROME';
    lastQueueCheck = 0;
    queueHadJob = false;crDisplayJob=false;
    chromeEmail = '';
    worker = spawn(process.execPath, ['/app/scripts/crunchyroll-worker.js'], {
      env: { ...process.env, YOUTUBE_FAMILY_LOGIN_VAULT: undefined, YOUTUBE_FAMILY_DEFAULT_PASSWORD: undefined, YOUTUBE_FAMILY_AUTO_LOGIN_PASSWORD: undefined, EH_RUNNER_SINGLE_TURN:'1', YOUTUBE_FAMILY_WORKER_TOKEN: undefined, CRUNCHYROLL_WORKER_TOKEN: key, CRUNCHYROLL_CHROME_DIR: chromeDir,
        CRUNCHYROLL_CHROME_DEBUG_PORT: String(chromeDebugPort), CRUNCHYROLL_BOT_URL: botUrl },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc']
    });
    const output = line => {
      // Forward only fixed event codes: no DOM text, URL query, or credentials.
      if(/^CR_LOGIN_NETWORK_(?:REQUEST|FAILED|HTTP_[1-5][0-9][0-9]|NOT_OBSERVED)$/.test(line)){console.log(line);return;}
      if(/^CR_LOGIN_(?:STEP|STATE)_[A-Z_]{1,40}$/.test(line)){
        if(!stoppingWorker)crLoginStep=line.replace(/^CR_LOGIN_(?:STEP|STATE)_/,'');
        console.log(line);return;
      }
      if(!stoppingWorker){
        if(line==='SIGNING_IN_TO_CRUNCHYROLL'){crLoginStep='STARTING';crLoginError='';}
        if(/^SIGN_IN_ATTEMPT_FAILED [A-Z0-9_]{1,56}$/.test(line))crLoginError=line.split(' ')[1];
        if(line==='BROWSER_WORKER_READY'){crLoginStep='ACCOUNT_VERIFIED';crLoginError='';}
      }
      // Forward only fixed diagnostic codes and counts, never page text or URLs.
      if(/^CR_SCAN_RENDERER_RECYCLED [1-9][0-9]? \d{1,8} \d{1,8}$/.test(line)){console.log(line);return;}
      if(/^(?:CR_SCAN_MEMORY_(?:WAIT|RESUME) \d{1,8} \d{1,8}|CR_SCAN_MEMORY_PEAK \d{1,8} \d{1,8} \d{1,8}|CR_PROFILE_SCAN_LINK_FAST_PATH [1-5]|CR_PROFILE_SCAN_LINK_FALLBACK)$/.test(line)){console.log(line);return;}
      if(/^(?:CR_PROFILE_SCAN_(?:STAGE|CRASH_STAGE) (?:OUTSIDE_SCAN|EMAIL_CHECK|MANAGE_OPEN|PICKER_OPEN|IDENTITY_[1-5]|FINAL_LIST|FINAL_EMAIL_CHECK|COMPLETE)|CR_PROFILE_SCAN_EMAIL_VERIFIED|CR_PROFILE_SCAN_PICKER_COUNT [1-5]|CR_PROFILE_SCAN_IDENTITY_READ [1-5] [1-5]|CR_PROFILE_SYNC_(?:STARTED|CRASH_RETRY)|CR_PROFILE_SYNC_ATTEMPT_FAILED [12] [A-Z0-9_]{1,60}|CR_PROFILE_SYNC_FINISHED (?:verified|[A-Z0-9_]{1,60})|CR_CDP_DIAGNOSTICS_(?:READY|UNAVAILABLE)|CR_CDP_TARGET_CRASH [a-zA-Z0-9_-]{1,48} -?\d{1,16})$/.test(line)){console.log(line);return;}
      if(line==='CHROME_TAB_CRASH_EVENT'){
        const mem=memoryPressure(fs.readFileSync);
        if(mem)console.warn('CHROME_CRASH_MEMORY',Math.round(mem.usage/1048576),Math.round(mem.limit/1048576),Math.round(mem.percent??0));
        try{
          const values=Object.fromEntries(fs.readFileSync('/sys/fs/cgroup/memory.events','utf8').split('\n').map(l=>l.trim().split(/\s+/)).filter(([key,v])=>['max','oom','oom_kill','oom_group_kill'].includes(key)&&/^\d+$/.test(v)));
          console.warn('CHROME_CRASH_CGROUP_EVENTS',JSON.stringify(values));
        }catch{console.warn('CHROME_CRASH_CGROUP_EVENTS_UNAVAILABLE');}
        for(const dir of ['/tmp','/dev/shm','/data']){
          try{const stat=fs.statfsSync(dir);console.warn('CHROME_CRASH_FREE_MIB',dir,Math.floor(stat.bavail*stat.bsize/1048576));}catch{}
        }
      }
      if(line==='QUEUE_PRIORITY_TURN_FINISHED'){queueHadJob=false;retireCrPending=true;console.log('RUNNER_CRUNCHYROLL_TURN_FINISHED');return;}
      if (line === 'QUEUE_CHECK_OK' || line === 'QUEUE_JOB_CLAIMED') {
        const finished = queueHadJob && line === 'QUEUE_CHECK_OK';
        lastQueueCheck = Date.now();
        queueHadJob = line === 'QUEUE_JOB_CLAIMED';crDisplayJob=queueHadJob;
        if (finished) void wakeForCommand();
        return;
      }
      if (!stoppingWorker) {
        if (line.startsWith('WAITING_FOR_CRUNCHYROLL_')) chromeEmail = '';
        if (line === 'BROWSER_WORKER_READY' || line === 'SIGNING_IN_TO_CRUNCHYROLL' ||
          /^WAITING_FOR_CRUNCHYROLL_[A-Z_]+$/.test(line)) status = line;
        else if (line === 'WAITING_FOR_CHROME_STORAGE') status = line;
        else if (/^WORKER_STOPPED [A-Z0-9_]+$/.test(line)) status = line;
        else if (/^crrep-[a-f0-9-]+ review(?: [A-Z0-9_]+)?$/.test(line)) status = 'CHROME_PROFILE_REVIEW';
        else if (line === 'RECOVERING_CHROME_TAB' && status !== 'CHROME_PROFILE_REVIEW') status = line;
      }
      if (/^(BROWSER_WORKER_READY|WAITING_FOR_CRUNCHYROLL_|SIGNING_IN_TO_CRUNCHYROLL|SIGN_IN_ATTEMPT_FAILED|SIGN_IN_RECOVERY_RETRY_REQUIRED|SIGN_IN_REFRESH_FAILED|CHROME_TAB_CRASH_EVENT|CR_PROFILE_STEP_|CR_MEMBERSHIP_CHECK_|CHROME_RECOVERY_PROFILE_|WAITING_FOR_CHROME_STORAGE|WORKER_STOPPED|RECOVERING_CHROME_TAB|QUEUE_POLL_RETRY|PROFILE_JOB_RECOVERY|DELETE_REAUTH_FAILED|PROGRESS_DELIVERY_FAILED|crrep-|RESULT_NOT_DELIVERED)/.test(line)) console.log(line);
    };
    createInterface({ input: worker.stdout }).on('line', output);
    createInterface({ input: worker.stderr }).on('line', output);
    const launchedWorker=worker;
    worker.on('message', message => {
      if(worker!==launchedWorker||stoppingWorker||switching||shuttingDown)return;
      if(message==='cr-display-idle')crDisplayJob=false;
      if (message?.type === 'account' && typeof message.email === 'string' &&
          /^[a-z\d._+-]{1,2}\*\*\*@[a-z\d.-]+$/i.test(message.email)) {
        chromeEmail = message.email;
        try {
          const identity = workerIdentity(readSavedKey());
          if (identity?.stockId === stockId && maskEmail(identity.email) === chromeEmail) {
            writePrivateFile(join(home, 'crunchyroll-last-verified'), JSON.stringify({ email: identity.email, at: Date.now() }));
            if(((exclusiveMode==='crunchyroll'&&exclusiveRun)||(resetHold&&resetLoginId))&&!modeChanging){
              // Explicit Verify & Run has now passed exact account verification.
              // Preserve the worker and queue; close only input-enabled viewers.
              disconnectAdmin();for(const socket of scopedViewerSockets)socket.destroy();
              fs.rmSync(exclusiveFile,{force:true});fs.rmSync(resetHoldFile,{force:true});fs.rmSync(familyWindowFile,{force:true});
              exclusiveMode='';exclusiveRun=false;resetHold=false;resetLoginId='';
              console.log('CR_ACCOUNT_VERIFIED_AUTO_RESUMED');
            }
          }
        } catch {}
      }
    });
    worker.once('error', () => { if (!stoppingWorker) status = 'WORKER_START_FAILED'; });
    worker.once('close', () => {
      worker = null;crDisplayJob=false;
      if(exclusiveMode==='crunchyroll')exclusiveRun=false;
      if (stoppingWorker) { stoppingWorker = false; status = 'STOPPED'; return; }
      if (!paused && !switching && !familyWindowOpen() && queueHadJob && restartDesktop && /^WORKER_STOPPED CHROME_(?:TAB_CRASHED|TAB_RECOVERY_FAILED|DEBUG_CONNECTION_FAILED)$/.test(status)) {
        try {
          const last = fs.existsSync(chromeRecoveryFile) ? Number(fs.readFileSync(chromeRecoveryFile, 'utf8')) : 0;
          if (Date.now() - last > 5 * 60 * 1000) {
            writePrivateFile(chromeRecoveryFile, String(Date.now()));
            status = 'RECOVERING_CHROME_TAB';
            restartDesktop();
            return;
          }
        } catch (error) { console.error('Could not restart Chrome:', error.code); }
      }
      if (!paused && !switching && !shuttingDown && /^WORKER_STOPPED (?:CHECK_CHROME_SESSION_AND_WORKER_SETTINGS|CHROME_(?:TAB_CRASHED|TAB_RECOVERY_FAILED|DEBUG_CONNECTION_FAILED|STARTUP_TIMEOUT|NAVIGATION_ERR_[A-Z0-9_]+)|WORKER_(?:HTTP_5\d\d|NETWORK_FAILED))$/.test(status)) {
        restart = setTimeout(() => { restart = undefined; void wakeForCommand(); }, 30000);
      }
      else if (['BROWSER_WORKER_READY', 'CONNECTING_TO_CHROME', 'SIGNING_IN_TO_CRUNCHYROLL',
        'CHECKING_CRUNCHYROLL_SIGN_IN', 'WAITING_FOR_CHROME_STORAGE'].includes(status) ||
        status.startsWith('WAITING_FOR_CRUNCHYROLL_')) status = 'WORKER_STOPPED';
    });
  }

  function activeCrLogin(){
    return Boolean(worker&&!stoppingWorker&&!paused&&(resetLoginId||
      status==='CONNECTING_TO_CHROME'||status==='SIGNING_IN_TO_CRUNCHYROLL'||
      status==='CHECKING_CRUNCHYROLL_SIGN_IN'||status==='RECOVERING_CHROME_TAB'||
      status.startsWith('WAITING_FOR_CRUNCHYROLL_')));
  }
  function canRefreshSignIn() {
    return Boolean(worker?.connected && !stoppingWorker && !paused && !switching && !shuttingDown &&
      ['WAITING_FOR_CRUNCHYROLL_APPROVAL', 'WAITING_FOR_CRUNCHYROLL_SIGN_IN'].includes(status));
  }
  function waitingForProfile() {
    return Boolean(worker?.connected && !stoppingWorker && !paused && !switching && !shuttingDown &&
      /^WAITING_FOR_CRUNCHYROLL_(PROFILE|MATCHING_PROFILE|CORRECT_PIN|PIN_FORM|UNLOCKED_PROFILE)$/.test(status));
  }
  function resumeLogin(action) {
    if (!canRefreshSignIn()) return false;
    const runningWorker = worker;
    const waitingStatus = status;
    status = 'CHECKING_CRUNCHYROLL_SIGN_IN';
    const message = action === 'retry' ? 'retry-sign-in' : 'refresh-sign-in';
    runningWorker.send(message, error => {
      if (error && worker === runningWorker && status === 'CHECKING_CRUNCHYROLL_SIGN_IN') {
        status = waitingStatus;
        handledLogin = '';
      }
    });
    return true;
  }

  function overviewBadge({familyJob,crJob,mode,run,raw,family,desktopState,changing,manual}){
    const out=(text,tone='neutral',active=false)=>({text,tone,active});
    if(familyJob)return out('YOUTUBE · '+({invite:'INVITING',inspect:'CHECKING FAMILY',cancel:'CANCELLING'}[familyJob]||'WORKING'),'youtube',true);
    if(crJob)return out('CRUNCHYROLL · WORKING','crunchyroll',true);
    if(desktopState!=='DESKTOP_RUNNING')return out(desktopState==='STARTING'?'CHROME · STARTING':'CHROME · UNAVAILABLE',desktopState==='STARTING'?'neutral':'warn',desktopState==='STARTING');
    if(changing||/SWITCHING|RESETTING|STOPPING/.test(raw))return out('RUNNER · '+(/STOPPING/.test(raw)?'STOPPING':'SWITCHING'),'neutral',true);
    if(mode==='prime')return out('AMAZON PRIME · MANUAL LOGIN','prime');
    if(mode&&!run)return out((mode==='youtube'?'YOUTUBE':'CRUNCHYROLL')+' · MANUAL LOGIN',mode);
    if(manual&&!run)return out('YOUTUBE · MANUAL MODE','youtube');
    if(/^WAITING_FOR_(?:GOOGLE_SIGN_IN|MANAGER_VERIFICATION)$/.test(family))return out('YOUTUBE · '+(family.includes('MANAGER')?'VERIFY MANAGER':'SIGN IN REQUIRED'),'warn');
    if(/WAITING_FOR_CHROME_STORAGE|CHROME_PROFILE_REVIEW|WORKER_STOPPED |WORKER_START_FAILED|UNAVAILABLE/.test(raw))return out(raw.replaceAll('_',' '),'warn');
    if(/^WAITING_FOR_CRUNCHYROLL_/.test(raw))return out('CRUNCHYROLL · '+raw.replace('WAITING_FOR_CRUNCHYROLL_','').replaceAll('_',' '),'warn');
    if(/SIGNING_IN|CHECKING_CRUNCHYROLL_SIGN_IN|CONNECTING_TO_CHROME|RECOVERING_CHROME/.test(raw))return out('CRUNCHYROLL · CONNECTING','crunchyroll',true);
    if(family==='CONNECTING')return out('YOUTUBE · CONNECTING','youtube',true);
    if(family==='WORKER_START_FAILED')return out('YOUTUBE · WORKER ERROR','warn');
    if(mode&&run)return out((mode==='youtube'?'YOUTUBE':'CRUNCHYROLL')+' · WAITING FOR ORDER',mode);
    return out('WAITING FOR ORDER');
  }
  function statusInfo(key) {
    const info = {
      STOPPING_AFTER_CURRENT_JOB: 'চলতি কাজ শেষ হলে runner থামবে।',
      STOPPED: paused ? 'Runner থেমেছে। এই Stock-এ নতুন কাজ বা যাচাই দিলেই আবার চালু হবে।' : '',
      WAITING_FOR_TELEGRAM_JOB: 'Telegram-এ কাজ কিউতে গেলে runner নিজে চালু হবে।',
      SWITCHING_ACCOUNT: 'নতুন অ্যাকাউন্টের Chrome খোলা হচ্ছে।',
      RESETTING_CHROME_TABS: 'পুরোনো ট্যাব বন্ধ করে নতুন Chrome খোলা হচ্ছে।',
      WAITING_FOR_CRUNCHYROLL_PROFILE: 'Profile selection যাচাই চলছে। নিরাপদে মিল না পেলে বিস্তারিত status দেখাবে।',
      WAITING_FOR_CRUNCHYROLL_UNLOCKED_PROFILE: 'বটের Stock তালিকায় মেলে এমন PIN-ছাড়া প্রোফাইল খুলতে পারেনি। একটি PIN-ছাড়া প্রোফাইল থাকলে পরেরবার runner নিজেই সেটি খুলতে পারবে।',
      WAITING_FOR_CRUNCHYROLL_MATCHING_PROFILE: 'Crunchyroll-এর প্রোফাইলগুলো Stock-এর নামের সঙ্গে মিলিয়ে দেখা দরকার। runner কোনো PIN দেয়নি।',
      WAITING_FOR_CRUNCHYROLL_CORRECT_PIN: 'Crunchyroll চেষ্টা করা প্রোফাইলগুলোর সেভ করা PIN গ্রহণ করেনি। Stock-এ সঠিক PIN আপডেট করো।',
      WAITING_FOR_CRUNCHYROLL_PIN_FORM: 'Crunchyroll-এর PIN স্ক্রিনে ঢোকা যাচাই হয়নি। Chrome ডেস্কটপে দেখে নাও।',
      RECOVERING_CHROME_TAB: 'Chrome tab সংযোগ হারিয়েছে বা crash করেছে। নতুন tab খোলা হচ্ছে।',
      WAITING_FOR_CRUNCHYROLL_BROWSER_RESPONSE: 'Browser operation সময়মতো সাড়া দেয়নি। বর্তমান tab আবার যাচাই হচ্ছে।',
      WAITING_FOR_CHROME_STORAGE: 'Chrome-এর সেশন সেভ করার মতো জায়গা নেই। ক্যাশ খালি হলে কিউ আবার চলবে।',
      CHROME_PROFILE_REVIEW: 'কাজের ফল যাচাই বাকি। Telegram-এ কাজের অবস্থা দেখে Crunchyroll-এর সাথে মিলিয়ে নাও।',
      SIGNING_IN_TO_CRUNCHYROLL: 'View Stock-এর সেভ করা পাসওয়ার্ড দিয়ে Crunchyroll-এ লগইন হচ্ছে।',
      WAITING_FOR_CRUNCHYROLL_SIGN_IN: 'লগইন এখনও শেষ হয়নি। View Stock-এ পাসওয়ার্ড আপডেট করলে নিচের বাটন দিয়ে আবার চেষ্টা করো।',
      WAITING_FOR_CRUNCHYROLL_APPROVAL: 'Crunchyroll যাচাই চাইছে। মেইলে অনুমোদন দাও বা Chrome-এ দেখানো যাচাই শেষ করো। তারপর নিচের বাটন চাপো।',
      CHECKING_CRUNCHYROLL_SIGN_IN: 'Chrome রিফ্রেশ করে লগইন মিলিয়ে দেখা হচ্ছে।',
      'WORKER_STOPPED CRUNCHYROLL_EMAIL_DOES_NOT_MATCH_WORKER_KEY': 'Chrome-এ অন্য Crunchyroll অ্যাকাউন্ট খোলা। এই Stock-এর ইমেইল দিয়ে Crunchyroll-এ ঢুকে Start runner চাপো।',
      'WORKER_STOPPED KEEP_ONE_CRUNCHYROLL_TAB': 'Chrome ডেস্কটপে একটি Crunchyroll ট্যাব খোলা রাখো।',
      'WORKER_STOPPED VERIFICATION_REQUIRED': 'Chrome ডেস্কটপে Crunchyroll-এর যাচাই অপেক্ষায় আছে।',
      'WORKER_STOPPED WORKER_HTTP_401': 'Telegram বট এই key গ্রহণ করছে না। নতুন key দিয়ে ড্যাশবোর্ডে ঢোকো।',
    };
    let detail = info[status] || '';
    if(exclusiveMode==='crunchyroll'&&exclusiveRun&&status==='CONNECTING_TO_CHROME')detail='Automatic account verification চলছে; সফল হলে Queue নিজে resume হবে।';
    if(status==='WAITING_FOR_CRUNCHYROLL_SIGN_IN'&&crLoginError){
      const reasons={
        CRUNCHYROLL_LOGIN_CREDENTIALS_REJECTED:'সাইট Email/Password গ্রহণ করেনি। Stock credentials পরীক্ষা করুন।',
        CRUNCHYROLL_LOGIN_RATE_LIMITED:'সাইট সাময়িকভাবে Login সীমিত করেছে। বারবার Retry করবেন না।',
        CRUNCHYROLL_LOGIN_ACCOUNT_UNAVAILABLE:'সাইট Account unavailable দেখাচ্ছে।',
        CRUNCHYROLL_LOGIN_SITE_ERROR:'সাইট Login error দেখাচ্ছে।',
        CRUNCHYROLL_LOGIN_REDIRECT_TIMEOUT:'Login submit হয়েছে; সময়ের মধ্যে redirect নিশ্চিত হয়নি।',
        CHROME_OPERATION_TIMEOUT:'Browser operation সময়মতো সাড়া দেয়নি; এটি crash-এর প্রমাণ নয়।',
        CRUNCHYROLL_HOME_LOGIN_AMBIGUOUS:'একাধিক ভিন্ন Login control পাওয়া গেছে। ভুল control না চাপতে থামানো হয়েছে।',
        CRUNCHYROLL_HOME_LOGIN_MISSING:'Homepage-এর Log In control পাওয়া যায়নি।',
        CRUNCHYROLL_LOGIN_CONTEXT_MISSING:'Login redirect context পাওয়া যায়নি।',
        CRUNCHYROLL_LOGIN_NAVIGATION_TIMEOUT:'Homepage থেকে Login page সময়মতো খোলেনি।'
      };
      detail=(reasons[crLoginError]||'Login ধাপটি সম্পন্ন হয়নি। Browser পরীক্ষা করুন।')+' · '+crLoginError+(crLoginStep?' · Last: '+crLoginStep:'');
    }else if(status==='SIGNING_IN_TO_CRUNCHYROLL'&&crLoginStep)detail+=' · '+crLoginStep;
    if (status === 'BROWSER_WORKER_READY' && lastQueueCheck) {
      const seconds = Math.floor((Date.now() - lastQueueCheck) / 1000);
      detail = 'Telegram কিউ শেষ দেখা হয়েছে ' + seconds + ' সেকেন্ড আগে। ' +
        (queueHadJob ? 'একটি কাজ নেওয়া হয়েছে।' : 'এই Stock-এর জন্য অপেক্ষায় থাকা কাজ পাওয়া যায়নি।');
    }
    const space = storage();
    const storageText = space ? Math.max(0,space.totalMiB-space.freeMiB) + ' / ' + space.totalMiB + ' MiB used' : 'যাচাই হয়নি';
    const memory=runtimeMemory();
    const storageView=space?capacityDisplay(space.totalMiB-space.freeMiB,space.totalMiB,space.freeMiB,100*space.freeMiB/space.totalMiB):capacityDisplay();
    const ramView=memory?capacityDisplay(memory.usedMiB,memory.limitMiB,memory.limitMiB-memory.usedMiB,100-memory.percent):capacityDisplay();
    const familyManual = familyWindowOpen();
    const selectedWorkerStatus=exclusiveMode==='youtube'?familyStatus:status;
    const selectedReady=exclusiveRun&&(exclusiveMode==='youtube'?familyStatus==='WORKER_READY':status==='BROWSER_WORKER_READY');
    return { status: exclusiveMode ? (modeChanging?'SWITCHING_SERVICE':exclusiveRun?(selectedReady?'SELECTED_SERVICE_READY':selectedWorkerStatus):'SERVICE_MANUAL_MODE') : familyManual ? 'GOOGLE_FAMILY_MANUAL_MODE' : status,
      overviewMode:(exclusiveMode&&!exclusiveRun)||familyManual||(resetHold&&!exclusiveRun)?'MANUAL MODE':'AUTO MODE',
      overview:resetHold&&!exclusiveMode&&!worker?{text:'LOGIN REQUIRED · QUEUE PAUSED',tone:'warn',active:false}:overviewBadge({familyJob:familyDisplayJob,crJob:crDisplayJob,mode:exclusiveMode,run:exclusiveRun,raw:status,family:familyStatus,desktopState:desktop(),changing:modeChanging||switching,manual:familyManual}),
      exclusiveMode,exclusiveRun,selectedReady,serviceBusy:modeChanging||switching||familyBusy||Boolean(worker&&queueHadJob)||stoppingWorker,
      detail: pendingFamilySetup?(familyStatus==='WAITING_FOR_GOOGLE_SIGN_IN'?'Google Login করুন · সঠিক Gmail যাচাই হলে Auto Queue চালু হবে।':familyStatus==='WAITING_FOR_MANAGER_VERIFICATION'?'নির্বাচিত Gmail মিলছে না · সঠিক Account নির্বাচন করুন।':familyStatus==='WORKER_START_FAILED'||familyStatus==='DISCONNECTED'?'Verification থেমেছে · Manager আবার Select করুন।':'Manager যাচাই চলছে · সফল হলে Auto Queue নিজে চালু হবে।'):resetHold&&!exclusiveMode?(worker?' '+detail:'Reset সম্পন্ন। Telegram থেকে /crlink email দিন। Login ও Verify হলে Auto Queue চালু হবে।'):exclusiveMode ? services[exclusiveMode].name+' selected · অন্য Service-এর কাজ অপেক্ষায় থাকবে।'+(exclusiveRun&&exclusiveMode==='crunchyroll'?' '+detail:'') : familyManual ? (priorityNotice||'Google Family browsing · নতুন reseller order নিরাপদ জায়গায় এলে অগ্রাধিকার পাবে।') : priorityActive()?(priorityNotice||'Reseller order priority · Browser automation চলছে।'):detail,
      familySetupPending:Boolean(pendingFamilySetup), resetHold, stockId:crChosen()?stockId:'', chromeEmail, memory, storageView, ramView, storageText, freeMiB: space?.freeMiB ?? null, totalMiB: space?.totalMiB ?? null, stockEmail: crChosen()&&key ? maskEmail(scopedEmail(key)) : '', desktop: desktop(),
      priorityNotice, priorityActive:priorityActive(), handoffChecking:Boolean(handoffAt),
      familyStatus:familyChosen()?familyStatus:'NOT_SELECTED', familyManager:familyChosen()?familyManager:'', familyManagerKind:familyChosen()?familyKind(familyManager):'', familyManual, familyCanView: familyManual && familyDesktopAvailable() && familyTabOpen,
      familyWaitingForCrunchyroll: Boolean(worker && queueHadJob), resetBlock: resetBlockReason(),
      canStart: (!resetHold||crChosen()) && !exclusiveMode && !modeChanging && !familyManual && !familyWorker && !worker && !stoppingWorker && !switching && status !== 'CONNECTING_TO_CHROME' && desktop() === 'DESKTOP_RUNNING',
      canStop: !paused && !switching && Boolean(worker) && !stoppingWorker, canRefreshSignIn: canRefreshSignIn(),
      signInButton: status === 'WAITING_FOR_CRUNCHYROLL_APPROVAL' ?
        'অনুমোদন দিয়েছি · লগইন আবার যাচাই করো' : 'লগইন আবার চেষ্টা করো' };
  }

  function familyDesktopAvailable() {
    return !worker && !familyBusy && !switching && !shuttingDown && desktop() === 'DESKTOP_RUNNING' && familyBinding()?.stock === stockId;
  }

  function sessionCookie(res, id) {
    res.setHeader('Set-Cookie', `${cookieName}=${id}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${cookieLifetime}`);
  }

  function switchingPage(res, nextStock) {
    return html(res, 202, '<h1>Chrome runner</h1><p><code>' + nextStock + '</code> খোলা হচ্ছে।</p>' +
      '<p>Chrome প্রস্তুত হলে ড্যাশবোর্ড নিজে খুলবে।</p><p><a href="/">ড্যাশবোর্ড খোলো</a></p>' +
      '<script>setInterval(async()=>{try{const r=await fetch("/status");if(!r.ok)return;const s=await r.json();' +
      'if(s.stockId===' + JSON.stringify(nextStock) + '&&s.desktop!=="STARTING")location.replace("/")' +
      '}catch{}},3000)</script>');
  }

  function familyOpeningPage(res) {
    if (familyWindowOpen() && familyDesktopAvailable() && familyTabOpen) return redirect(res, '/youtube-family/view');
    const message = worker && queueHadJob ? 'Crunchyroll-এর চলতি কাজ শেষ হচ্ছে।' : 'Google Family ট্যাব খোলা হচ্ছে।';
    return html(res, 202, '<h1>Google Family</h1><p id="family-opening" role="status">' + message + '</p>' +
      '<p><a href="/youtube-family/view">Chrome ডেস্কটপ খোলো</a></p><p><a href="/">Runner ড্যাশবোর্ডে ফেরো</a></p>' +
      '<script>const message=document.getElementById("family-opening");let checks=0;' +
      'async function check(){try{const r=await fetch("/status",{signal:AbortSignal.timeout(3000)});' +
      'if(r.status===401){message.textContent="Telegram-এ /crlink দিয়ে নতুন লিংক খোলো।";return;}' +
      'if(r.ok){const s=await r.json();if(s.familyCanView){location.replace("/youtube-family/view");return;}' +
      'if(!s.familyManual){message.textContent="ড্যাশবোর্ড থেকে Google Family ট্যাব আবার খোলো।";return;}' +
      'message.textContent=s.familyWaitingForCrunchyroll?"Crunchyroll-এর চলতি কাজ শেষ হচ্ছে।":"Google Family ট্যাব খোলা হচ্ছে।";}' +
      '}catch{}if(++checks<10)setTimeout(check,2000);' +
      'else message.textContent="ট্যাব নিজে না খুললে নিচে Chrome ডেস্কটপ খোলো চাপো।";}check();</script>');
  }

  function badgeLab(value){return '<p class="status" data-tone="'+(value==='DESKTOP_RUNNING'?'good':'warn')+'">'+escapeHtml(value.replaceAll('_',' '))+'</p>';}
  function login(res, status = 200, message = '') {
    html(res, status, '<h1>Chrome runner</h1><p>Standalone Runner startup state is missing. Update the existing Codespace once; keep 8080 Private.</p>' +
      (message ? '<p role="alert">' + message + '</p>' : ''));
  }

  // The GitHub PRIVATE forwarded port is the outer access boundary of this
  // standalone runner. Host can be rewritten by the port proxy; it is not
  // an authentication credential. This code never runs in the Railway branch.
  const labHost=process.env.EH_LAB_EXPECTED_HOST||'';
  const labOrigin='https://'+labHost;
  const privateLab=botUrl==='https://127.0.0.1:8443'&&(/^[a-z0-9-]+-8080\.[a-z0-9.-]+$/.test(labHost)||labHost==='127.0.0.1:8080');
  const sameOrigin=req=>privateLab&&req.headers.origin===labOrigin;
  const labActions=new Set(['/lab/open','/lab/select','/lab/scan','/lab/restart','/lab/update','/storage/cleanup']);
  // Session-bound CSRF proof is independent of proxy rewriting Origin.
  const labCookieId=req=>(req.headers.cookie||'').match(/(?:^|;\s*)__Host-crdesktop=([a-f0-9]{64})(?:;|$)/)?.[1];
  function labProof(req,session,purpose){
    const id=session?.labSessionId||labCookieId(req);
    if(!privateLab||!id||!session?.admin)return '';
    return createHmac('sha256',session.admin).update(purpose+':'+id).digest('hex');
  }
  function validLabProof(req,session,value,purpose){
    const expected=labProof(req,session,purpose);
    return Boolean(expected&&typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)&&timingSafeEqual(Buffer.from(expected),Buffer.from(value))&&!['cross-site','same-site'].includes(req.headers['sec-fetch-site']));
  }
  function labViewerPath(req,session,live=false){
    const path=(live?'websockify-live':'websockify')+'/'+labProof(req,session,'desktop');
    return '/vnc.html?'+new URLSearchParams({autoconnect:'1',resize:'scale',...(live?{view_only:'1',reconnect:'1'}:{}),path}).toString();
  }
  function openLabDashboard(req,res) {
    if(!privateLab){console.warn('LAB_ACCESS_CONFIGURATION_MISSING');return null;}
    if(req.headers['sec-fetch-site']==='cross-site'&&req.headers['sec-fetch-mode']!=='navigate')return null;
    let access;
    try{access=JSON.parse(fs.readFileSync(join(stateDir,'lab-dashboard-access.json'),'utf8'));}
    catch{console.warn('LAB_ACCESS_STATE_UNAVAILABLE');return null;}
    if(access.stockId!==stockId||typeof access.key!=='string'||stockForKey(access.key)!==stockId||typeof access.admin!=='string'||!access.admin){console.warn('LAB_ACCESS_STATE_INVALID');return null;}
    // The local identity grants manual desktop access only. No live bot token
    // or fake stock verification is needed to open the Chrome dashboard.
    const labSessionId=saveSession(access.key,stockId,access.admin);
    sessionCookie(res,labSessionId);
    return {...access,labSessionId,expires:Date.now()+cookieLifetime*1000};
  }

  const labAccountsFile=join(stateDir,'local-browser-accounts.json');
  const validLabEmail=email=>typeof email==='string'&&email.length<=254&&/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email);
  let labScan={state:'IDLE'},labScanChild=null;
  function localAccounts(){
    try{
      const rows=JSON.parse(fs.readFileSync(labAccountsFile,'utf8'));
      if(!Array.isArray(rows)||rows.length>100)throw Error('INVALID_LOCAL_ACCOUNTS');
      return rows.filter(row=>validLabEmail(row.email)&&workerIdentity(row.key)?.email===row.email&&stockForKey(row.key)===stockId);
    }catch(e){if(e.code==='ENOENT')return [];throw e;}
  }
  function localBaseAccess(){return JSON.parse(fs.readFileSync(join(stateDir,'lab-dashboard-access.json'),'utf8'));}
  function labBusy(){return Boolean(labScanChild||switching||shuttingDown||modeChanging||worker||familyWorker||desktop()!=='DESKTOP_RUNNING');}
  function labWaitPage(res,label){
    return html(res,202,'<section class="panel"><h1>'+escapeHtml(label)+'</h1><p>Chrome session is restarting. Saved cookies are retained.</p><a class="button primary" href="/">Dashboard</a></section><script>setTimeout(()=>{setInterval(async()=>{try{const r=await fetch("/ready",{cache:"no-store"});if(r.ok)location.replace("/")}catch{}},2000)},2500)</script>');
  }
  const labUpdateRequest=join(stateDir,'lab-update-request');
  function labUpdateStatus(){
    try{
      const obj=JSON.parse(fs.readFileSync(join(stateDir,'lab-update-status.json'),'utf8'));
      return {state:['READY','UPDATING','UPDATED','FAILED'].includes(obj.state)?obj.state:'UNKNOWN',commit:/^[a-f0-9]{40}$/.test(obj.commit||'')?obj.commit.slice(0,8):'',at:Number.isFinite(obj.at)?obj.at:0};
    }catch{return {state:'NOT_INSTALLED',commit:'',at:0};}
  }
  function labUpdatePanel(disabled){
    const u=labUpdateStatus();
    const label={READY:'Update নেওয়া যাবে',UPDATED:'শেষ Update সফল',FAILED:'Update ব্যর্থ · পুরোনো Code রাখা হয়েছে',UPDATING:'Update চলছে',NOT_INSTALLED:'একবার Update ব্যবস্থা চালু করতে হবে'}[u.state]||'Update অবস্থা অজানা';
    return '<section class="panel"><h2>Runner Update</h2><p>'+escapeHtml(label)+(u.commit?' · '+u.commit:'')+'</p><form method="post" action="/lab/update"><button class="primary"'+(u.state==='NOT_INSTALLED'?' disabled':disabled)+'>UPDATE &amp; RESTART</button></form><a class="button" href="/lab/logs">VIEW LOGS</a><small>চলমান Scan বা Chrome Control শেষ করে Update করো। Login Session মুছবে না।</small></section>';
  }
  function localDashboard(req,res,session){
    const info=statusInfo();
    // A Codespace may expose no finite cgroup limit. Show OS-visible memory
    // as a separately labeled estimate, never as a container quota.
    const vmTotal=os.totalmem()/1048576,vmFree=os.freemem()/1048576;
    const ram=info.memory?info.ramView:capacityDisplay(vmTotal-vmFree,vmTotal,vmFree,100*vmFree/vmTotal);
    const selected=workerIdentity(readSavedKey())?.email||'';
    const rows=localAccounts(),selectedReal=rows.some(r=>r.email===selected);
    const disabled=labBusy()?' disabled':'';
    const accounts=rows.map(row=>'<form method="post" action="/lab/select"><input type="hidden" name="email" value="'+escapeHtml(row.email)+'"><button class="compact-action'+(row.email===selected?' success':'')+'"'+disabled+'>'+escapeHtml(row.email)+(row.email===selected?' · SELECTED':' · OPEN')+'</button></form>').join('');
    const stat=(label,v)=>'<div class="fact"><span>'+label+'</span><strong>'+escapeHtml(v.main)+'</strong></div><small>'+escapeHtml(v.left)+' · '+escapeHtml(v.right)+'</small>';
    const result=labScan.result?'<p><strong>'+escapeHtml(labScan.result.email)+'</strong> · '+labScan.result.profiles.length+'/5 profiles</p><ul>'+labScan.result.profiles.map(row=>'<li>'+escapeHtml(row.name)+(row.primary?' · Primary':'')+'</li>').join('')+'</ul>':labScan.error?'<p class="status" data-tone="warn">'+escapeHtml(labScan.error)+'</p>':'';
    const content='<section class="panel hero"><div class="eyebrow">RUNNER OVERVIEW</div><h1>'+glyph('bot')+' Automation Center</h1>'+badgeLab(info.desktop)+'<p class="muted">CODESPACES · Normal Chrome · Private Runner</p><p>Telegram-এর লাইভ অর্ডার Railway-তে চলছে। এখানে সরাসরি Account পরিচালনা করো।</p></section>'+
      '<section class="panel engine-panel">'+engineHeading()+'<form method="post" action="/lab/open"><button class="success"'+disabled+'>'+glyph('monitor')+' OPEN CRUNCHYROLL BROWSER</button></form><a class="button primary" href="/viewer">'+glyph('monitor')+' OPEN CHROME DESKTOP</a><a class="button" href="/live-desktop" target="_blank" rel="noopener">'+glyph('monitor')+' LIVE DESKTOP · View only</a><small>সবুজ বাটন চাপলে Crunchyroll খুলবে। সেখানেই Login, Profile Add ও Rename করতে পারবে।</small></section>'+
      '<section class="panel account-control-panel"><h2>Account Control</h2><div class="family-current"><small>নির্বাচিত Account</small><strong>'+escapeHtml(selectedReal?selected:'Default browser')+'</strong><small>Account নির্বাচন করার পর Login করো। Profile Sync দিয়ে যাচাই করো।</small></div>'+accounts+'<form method="post" action="/lab/select"><label for="local-email">Account যোগ / নির্বাচন</label><input id="local-email" name="email" type="email" maxlength="254" placeholder="Email address" required><button class="primary"'+disabled+'>'+glyph('swap')+' SELECT ACCOUNT</button></form><form method="post" action="/lab/select"><button name="base" value="1"'+disabled+'>Default browser</button></form><small>প্রতিটি Account-এর Browser Session আলাদা থাকবে।</small></section>'+
      '<section class="panel"><h2>Profile Sync · Local</h2><p>সঠিক Account-এ Login করে PIN ছাড়া একটি Profile খুলে এখানে ফিরে Scan করো। ফলাফল শুধু এখানে দেখাবে।</p><form method="post" action="/lab/scan"><label for="scan-email">Account Email</label><input id="scan-email" name="email" type="email" required maxlength="254" value="'+escapeHtml(selectedReal?selected:'')+'"><label for="scan-profile">PIN ছাড়া Profile-এর নাম (প্রয়োজন হলে)</label><input id="scan-profile" name="profile" maxlength="60" placeholder="Exact name"><button class="success"'+disabled+'>SCAN PROFILES</button></form><p id="lab-scan-state" role="status">'+escapeHtml(labScan.state)+'</p>'+result+(labScanChild?'<script>setInterval(async()=>{try{const r=await fetch("/lab/scan-status");if(r.ok&&(await r.json()).state!=="RUNNING")location.reload()}catch{}},2000)</script>':'')+'</section>'+
      '<section class="panel memory-card"><h2>Memory &amp; storage</h2>'+stat(info.memory?'RAM · Container':'RAM · VM (OS estimate)',ram)+stat('Storage',info.storageView)+'<a class="button" href="/storage-details">'+glyph('drive')+' Storage details</a><form method="post" action="/storage/cleanup"><button'+disabled+'>Clean inactive cache</button></form><form method="post" action="/lab/restart"><button class="warning"'+disabled+'>'+glyph('refresh')+' RESTART CHROME</button></form></section>'+
      labUpdatePanel(disabled)+'<small>Port 8080 Private রাখো। Railway-এর Session ও Order আলাদা থাকবে।</small>';
    const field='<input type="hidden" name="lab_csrf" value="'+labProof(req,session,'form')+'">';
    return html(res,200,content.replace(/<form method="post" action="[^"<>]+">/g,form=>form+field));
  }
  async function localOpenChrome(){
    const base='http://127.0.0.1:'+chromeDebugPort;
    const get=async(path,options={})=>{const result=await fetch(base+path,{...options,signal:AbortSignal.timeout(6000)});if(!result.ok)throw Error('CHROME_TAB_OPEN_FAILED');return result;};
    const tabs=await (await get('/json/list')).json();
    const old=tabs.find(t=>t.type==='page'&&/^[A-Za-z0-9_-]{1,128}$/.test(t.id)&&['https://www.crunchyroll.com','https://sso.crunchyroll.com'].includes(new URL(t.url).origin));
    if(old)await get('/json/activate/'+old.id);
    else await get('/json/new?'+encodeURIComponent(services.crunchyroll.url),{method:'PUT'});
  }
  function startLocalScan(email,profile){
    labScan={state:'RUNNING'};
    const child=spawn(process.execPath,['/app/hosted-worker/codespaces-local-scan.js',email,profile],{env:{PATH:process.env.PATH,HOME:home,LANG:'C.UTF-8'},stdio:['ignore','pipe','ignore']});
    labScanChild=child;
    let output='',finished=false;
    child.stdout.on('data',chunk=>{output=(output+chunk.toString()).slice(-40000);});
    const timer=setTimeout(()=>child.kill('SIGKILL'),180000);timer.unref?.();
    const finish=(code)=>{
      if(finished)return;finished=true;clearTimeout(timer);labScanChild=null;
      const line=output.split('\n').findLast(x=>x.startsWith('LAB_SCAN_RESULT '));
      try{
        if(code!==0||!line)throw Error(output.match(/(?:^|\n)LAB_SCAN_ERROR ([A-Z0-9_]+)(?:\n|$)/)?.[1]||'SCAN_INCOMPLETE');
        const data=JSON.parse(line.slice(16));
        if(data.email!==email||!Array.isArray(data.profiles)||data.profiles.length<1||data.profiles.length>5||data.profiles.some(p=>typeof p.name!=='string'||typeof p.primary!=='boolean'))throw Error('SCAN_RESULT_INVALID');
        labScan={state:'VERIFIED',result:data};
        if(workerIdentity(readSavedKey())?.email===email)writePrivateFile(join(home,'crunchyroll-last-verified'),JSON.stringify({email,at:Date.now()}));
      }catch(e){labScan={state:'REVIEW',error:/^[A-Z0-9_]+$/.test(e.message)?e.message:'SCAN_INCOMPLETE'};}
    };
    child.once('error',()=>finish(1));child.once('close',finish);
  }

  async function desktopAccess(args) {
    const result = await fetch(botUrl + '/api/cr-worker/desktop-access', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: { 'Content-Type': 'application/json', 'X-Cr-Profile-Bridge': bridge },
      body: JSON.stringify(args)
    });
    if (result.ok) return result.json();
    return { error: result.status };
  }

  const server = http.createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    // Chrome must send its origin on same-site form submissions. Keep referrers off other sites.
    res.setHeader('Referrer-Policy', 'same-origin');
    void (async () => {
      const route = new URL(req.url, 'http://localhost').pathname;
      if(route==='/lab-logo'&&req.method==='GET'){res.writeHead(200,{'Content-Type':'image/svg+xml'});return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" rx="12" fill="#164039"/><text x="32" y="40" text-anchor="middle" font-size="24" font-family="sans-serif" font-weight="bold" fill="white">EH</text></svg>');}
      if (route === '/health' && req.method === 'GET') {
        res.writeHead(health() ? 200 : 503);
        return res.end(health() ? 'ok' : 'stopping');
      }
      if (route === '/ready' && req.method === 'GET') {
        const state = desktop();
        const space = storage();
        res.setHeader('X-Runner-Storage', !space ? 'unknown' : space.low ? 'low' : 'normal');
        res.writeHead(state === 'DESKTOP_RUNNING' && !switching && !shuttingDown && health() ? 200 : 503);
        return res.end(state);
      }
      if (shuttingDown && req.method === 'POST') return html(res, 503, '<p>Chrome রিস্টার্ট হচ্ছে। একটু পরে ড্যাশবোর্ড খোলো।</p>');
      if (req.method === 'POST' && req.headers.origin && !sameOrigin(req) && !(privateLab&&labActions.has(route))) {
        return html(res, 403, '<h1>Chrome runner</h1><p>এই পেজ থেকে ফর্ম জমা দেওয়া যায়নি। ড্যাশবোর্ড আবার খুলে চেষ্টা করো।</p><a href="/">ড্যাশবোর্ড খোলো</a>');
      }
      if (route === '/ops/runner' && req.method === 'POST') {
        const credential = Buffer.from(String(req.headers['x-cr-profile-bridge'] || ''));
        const secret = Buffer.from(bridge);
        if (secret.length < 32 || credential.length !== secret.length || !timingSafeEqual(credential, secret)) {
          return res.writeHead(403).end();
        }
        const params = await body(req);
        const action = params.get('action');
        if (action === 'stop') {
          if (params.get('stockId') !== stockId || !statusInfo().canStop) return res.writeHead(409).end();
          stopRunner();
        } else if (action !== 'status') {
          return res.writeHead(400).end();
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ stockId, status, paused, workerOnline: Boolean(worker), canStop: statusInfo().canStop }));
      }
      if(route==='/prime-access'&&req.method==='GET'){
        return html(res,200,'<h1>Amazon Prime · Profile management</h1><p id="access-status">Verifying secure Telegram link…</p>'+
          '<script>const raw=location.hash.slice(1),parts=raw.split("&"),ticket=parts[0];let name="";try{name=decodeURIComponent(parts[1]||"")}catch{};history.replaceState(null,"","/prime-access");'+
          'if(/^[A-Za-z0-9_-]{43}$/.test(ticket)&&parts.length<=2){fetch("/access",{method:"POST",body:new URLSearchParams({ticket})})'+
          '.then(r=>{if(!r.ok)throw Error();try{sessionStorage.setItem("eh-prime-profile-draft",name.slice(0,60))}catch{}location.replace("/#prime-controls")}).catch(()=>{document.getElementById("access-status").textContent="Open a fresh /primelink in Telegram."})}else document.getElementById("access-status").textContent="Open a fresh /primelink in Telegram.";</script>');
      }
      if (route === '/access' && req.method === 'GET') {
        return html(res, 200, '<h1>Chrome runner</h1><p id="access-status">Telegram লিংক যাচাই হচ্ছে…</p>' +
          '<script>const ticket=location.hash.slice(1);history.replaceState(null,"","/access");' +
          'if(/^[A-Za-z0-9_-]{43}$/.test(ticket)){fetch("/access",{method:"POST",body:new URLSearchParams({ticket})})' +
          '.then(r=>{if(!r.ok)throw Error();location.replace("/")}).catch(()=>{document.getElementById("access-status").textContent="Telegram-এ /crlink দিয়ে নতুন লিংক খোলো।"})}' +
          'else document.getElementById("access-status").textContent="Telegram-এ /crlink দিয়ে নতুন লিংক খোলো।";</script>');
      }
      if (route === '/access' && req.method === 'POST') {
        if (pendingLogin >= 4) return res.writeHead(429).end();
        pendingLogin++;
        try {
          const ticket = (await body(req)).get('ticket');
          if (!/^[\w-]{43}$/.test(ticket || '')) return res.writeHead(401).end();
          const access = await desktopAccess({ action: 'open', ticket, stockId });
          if (!access.admin || stockForKey(access.key || '') !== stockId) return res.writeHead(401).end();
          sessionCookie(res, saveSession(access.key, stockId, access.admin));
          if(!cleanSlate||crChosen())writePrivateFile(keyFile, access.key);
          return res.writeHead(204).end();
        } finally { pendingLogin--; }
      }

      let session = readSession(req);
      if(!session&&route==='/'&&req.method==='GET')session=openLabDashboard(req,res);
      if (!session) {
        if(route==='/'&&req.method==='GET')return login(res,503);
        res.writeHead(401);
        return res.end('Open the dashboard and sign in.');
      }
      let localForm=null;
      if(privateLab&&req.method==='POST'&&labActions.has(route)){
        if(!session.admin)return res.writeHead(403).end();
        localForm=await body(req);
        if(!validLabProof(req,session,localForm.get('lab_csrf'),'form')){
          console.warn('LAB_FORM_SESSION_PROOF_REJECTED');
          return html(res,403,'<h1>Chrome runner</h1><p>Dashboard session expired. Reopen the dashboard and retry.</p><a class="button" href="/">Open dashboard</a>');
        }
      }
      if(privateLab&&route.startsWith('/lab/')){
        if(!session.admin)return res.writeHead(403).end();
        if(route==='/lab/logs'&&req.method==='GET'){
          const u=labUpdateStatus(),info=statusInfo();
          const lines=['Desktop: '+info.desktop,'Profile scan: '+labScan.state,'Update: '+u.state,'Version: '+(u.commit||'unknown'),'Last update: '+(u.at?new Date(u.at).toISOString():'unknown')];
          if(labScan.error)lines.push('Scan error: '+labScan.error);
          return html(res,200,'<section class="panel"><h1>Runner Logs</h1><pre>'+escapeHtml(lines.join('\n'))+'</pre><p>এখানে কেবল নিরাপদ status ও error code দেখানো হয়।</p><a class="button primary" href="/">Dashboard</a></section>');
        }
        if(route==='/lab/scan-status'&&req.method==='GET'){res.writeHead(200,{'Content-Type':'application/json'});return res.end(JSON.stringify({state:labScan.state}));}
        if(req.method!=='POST'||!localForm)return res.writeHead(403).end();
        if(labBusy())return html(res,409,'<h1>Browser-এ কাজ চলছে</h1><p>চলমান Scan বা Restart শেষ হলে আবার চেষ্টা করো।</p><a class="button" href="/">Dashboard</a>');
        if(route==='/lab/open'){
          await localOpenChrome();return redirect(res,labViewerPath(req,session));
        }
        if(route==='/lab/update'){
          if(labUpdateStatus().state==='NOT_INSTALLED')return html(res,409,'<h1>Update ব্যবস্থা চালু নেই</h1><a href="/">Dashboard</a>');
          if(adminViewerSockets.size||scopedViewerSockets.size||liveViewerSockets.size)return html(res,409,'<h1>Chrome-এর খোলা Control ট্যাব বন্ধ করো</h1><a href="/">Dashboard</a>');
          writePrivateFile(labUpdateRequest,'UPDATE_RUNNER_V1\n');
          switching=true;setTimeout(()=>restartDesktop(),500);
          return labWaitPage(res,'Runner Update & Restart');
        }
        if(route==='/lab/restart'){
          disconnectAdmin();for(const socket of liveViewerSockets)socket.destroy();
          switching=true;setTimeout(()=>restartDesktop(),500);return labWaitPage(res,'Restarting Chrome');
        }
        const params=localForm;
        if(route==='/lab/select'){
          const base=localBaseAccess(),email=(params.get('email')||'').trim().toLowerCase(),rows=localAccounts();
          let key=base.key;
          if(params.get('base')!=='1'){
            if(!validLabEmail(email))return res.writeHead(400).end();
            let row=rows.find(r=>r.email===email);
            if(!row){
              if(rows.length>=100)return html(res,409,'<h1>Account limit reached</h1><a href="/">Dashboard</a>');
              row={email,key:'cr1.'+Buffer.from(stockId+':'+email).toString('base64url')+'.'+randomBytes(32).toString('base64url')};
              rows.push(row);writePrivateFile(labAccountsFile,JSON.stringify(rows));
            }
            key=row.key;
          }
          if(!readSavedKey())writePrivateFile(keyFile,base.key);
          if(workerIdentity(readSavedKey())?.email===workerIdentity(key)?.email)return redirect(res);
          if(exclusiveMode){fs.rmSync(exclusiveFile,{force:true});exclusiveMode='';exclusiveRun=false;}
          if(!switchAccount(stockId,key,true))return html(res,409,'<h1>Cannot switch browser yet</h1><a href="/">Dashboard</a>');
          disconnectAdmin();for(const socket of liveViewerSockets)socket.destroy();
          return labWaitPage(res,'Opening selected account');
        }
        if(route==='/lab/scan'){
          const email=(params.get('email')||'').trim().toLowerCase(),profile=(params.get('profile')||'').trim();
          if(!validLabEmail(email)||profile.length>60)return res.writeHead(400).end();
          const current=workerIdentity(readSavedKey())?.email;
          if(current&&localAccounts().some(row=>row.email===current)&&current!==email)return html(res,409,'<h1>নির্বাচিত Account-এর Email মিলছে না</h1><a href="/">Dashboard</a>');
          if(adminViewerSockets.size||scopedViewerSockets.size)return html(res,409,'<h1>Scan করার আগে Chrome Control-এর ট্যাবটি বন্ধ করো</h1><a href="/">Dashboard</a>');
          startLocalScan(email,profile);return redirect(res);
        }
        return res.writeHead(404).end();
      }
      if(privateLab&&route==='/'&&req.method==='GET')return localDashboard(req,res,session);
      if(privateLab&&req.method==='POST'&&route!=='/storage/cleanup')return res.writeHead(403).end();
      if(privateLab&&route==='/storage/cleanup'&&labBusy())return res.writeHead(409).end();
      if (route === '/status' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify(statusInfo(session.key)));
      }
      if(route==='/service/login'&&req.method==='POST'){
        if(!session.admin||!sameOrigin(req))return res.writeHead(403).end();
        const key=(await body(req)).get('service');
        if(!Object.hasOwn(services,key))return res.writeHead(400).end();
        // A service tile is not permission to interrupt a pending account login.
        if(activeCrLogin()){
          console.log('SERVICE_LOGIN_DEFERRED_CR_VERIFY',stockId,key.toUpperCase());
          return html(res,202,'<h1>Crunchyroll · Login in progress</h1><p>Automatic login and account verification are running. They will resume the queue automatically. No manual login is needed unless requested.</p><a class="button" href="/">Live status</a><a class="button" href="'+liveDesktopPath+'">Live desktop · View only</a>');
        }
        // Preserve a selected manager's pending verification.
        if(key==='youtube'&&pendingFamilySetup&&exclusiveMode==='youtube'){
          if(modeChanging||switching||shuttingDown||familyBusy)return html(res,409,'<h1>Manager verification in progress</h1><a href="/">Back</a>');
          if(familyWorker)familyMessage('focus');else startFamilyTab(true,true);
          return redirect(res,desktopPath);
        }
        if(priorityActive()||handoffAt||modeChanging||switching||shuttingDown||familySelecting||familyRouting||stoppingWorker||familyBusy||(worker&&queueHadJob)||desktop()!=='DESKTOP_RUNNING')return html(res,409,'<h1>Browser-এ কাজ চলছে</h1><p>চলমান কাজ শেষ হলে আবার Login চাপুন।</p><a class="button" href="/">Back</a>');
        modeChanging=true;let timer;
        try{
          pendingFamilySetup=null;
          writePrivateFile(exclusiveFile,key+'\n');exclusiveMode=key;exclusiveRun=false;stopGeneration++;
          fs.rmSync(familyWindowFile,{force:true});
          for(const socket of scopedViewerSockets)socket.destroy();
          const drains=[];
          if(worker){drains.push(new Promise(resolve=>worker.once('close',resolve)));drainChild();}
          if(familyWorker){drains.push(new Promise(resolve=>familyWorker.once('close',resolve)));familyMessage('drain');}
          const done=await Promise.race([Promise.all(drains).then(()=>true),new Promise(resolve=>{timer=setTimeout(()=>resolve(false),25000);})]);
          if(!done||worker||familyWorker)throw Error('DRAIN_TIMEOUT');
          await openServiceTab(chromeDebugPort,key);
          console.log('SERVICE_LOGIN_OPEN '+key.toUpperCase());
          return redirect(res,desktopPath);
        }catch(error){console.warn('SERVICE_LOGIN_FAILED '+(error.message==='DRAIN_TIMEOUT'?'DRAIN_TIMEOUT':'BROWSER_UNAVAILABLE'));return html(res,503,'<h1>Login tab unavailable</h1><p>Dashboard থেকে আবার Login চেষ্টা করুন অথবা Resume automatic queue চাপুন।</p><a class="button" href="/">Back</a>');}
        finally{clearTimeout(timer);modeChanging=false;}
      }
      if(route==='/prime/profile/create'&&req.method==='POST'){
        if(!session.admin||!sameOrigin(req))return res.writeHead(403).end();
        if(exclusiveMode!=='prime'||exclusiveRun||modeChanging||worker||familyWorker||switching||shuttingDown||familySelecting||familyRouting||stoppingWorker||familyBusy||priorityActive()||handoffAt||desktop()!=='DESKTOP_RUNNING')return html(res,409,'<h1>Amazon Prime · Browser unavailable</h1><p>Open Amazon Prime using Manual login / control first. Finish any current operation.</p><a class="button" href="/">Back</a>');
        const params=await body(req),name=String(params.get('profileName')||'').trim();
        const prime=require('../scripts/prime-profile-name-worker');
        if(!prime.validName(name)||params.get('confirmAccount')!=='yes')return html(res,400,'<h1>Amazon Prime · Profile details required</h1><p>Enter a profile name and confirm the currently opened account.</p><a class="button" href="/">Back</a>');
        if(exclusiveMode!=='prime'||exclusiveRun||modeChanging||worker||familyWorker||switching||shuttingDown||familySelecting||familyRouting||stoppingWorker||familyBusy||priorityActive()||handoffAt||desktop()!=='DESKTOP_RUNNING')return html(res,409,'<h1>Browser-এ কাজ চলছে</h1><p>Finish the current operation first.</p><a href="/#prime-controls">Back to Prime</a>');
        modeChanging=true;
        let browser;
        try{
          if(!await keyWorks(session.key,stockId))return html(res,401,'<h1>Open a fresh /crlink</h1><a href="/">Back</a>');
          browser=await require('playwright').chromium.connectOverCDP('http://127.0.0.1:'+chromeDebugPort,{timeout:10000});
          const pages=browser.contexts().flatMap(c=>c.pages()).filter(p=>!p.isClosed()&&prime.isPrimePage(p.url()));
          if(pages.length!==1)return html(res,409,'<h1>Amazon Prime · Account selection required</h1><p>Open exactly one authorized Prime Video account tab and its profile picker.</p><a class="button" href="'+desktopPath+'">Open browser</a><a href="/">Back</a>');
          const page=pages[0],context=page.context();
          await page.bringToFront();
          const result=await prime.controller(page,{verifyAccount:async p=>!p.isClosed()&&p===page&&p.context()===context&&prime.isPrimePage(p.url()),report:async event=>console.log('PRIME_PROFILE_STAGE '+event)}).createNamedProfile({name,approved:true});
          const ok=result.outcome==='verified';
          const instruction=result.reason==='PRIME_ACCOUNT_PIN_REQUIRED'?'Enter your account PIN yourself in the browser, then submit the same profile name again.':result.submitted?'Save result uncertain. Check the profile list before attempting again.':'Open the correct profile screen in the browser before retrying.';
          return html(res,ok?200:409,'<section class="panel"><h2>Amazon Prime · '+(ok?'Profile created':'Profile needs review')+'</h2><p><strong>'+escapeHtml(name)+'</strong></p><p>'+escapeHtml(ok?'Profile name saved and found in the profile list.':result.reason||'Review required')+'</p>'+(ok?'':'<p>'+escapeHtml(instruction)+'</p>')+'<a class="button" href="'+desktopPath+'">Open browser</a> <a class="button" href="/">Back to dashboard</a></section>');
        }catch{console.warn('PRIME_PROFILE_BROWSER_ERROR');return html(res,503,'<h1>Amazon Prime · Browser operation unavailable</h1><p>Check the current profile list before retrying.</p><a href="/">Back</a>');}
        finally{if(browser)await browser.close().catch(()=>{});modeChanging=false;}
      }
      if(route==='/service/resume'&&req.method==='POST'){
        if(!session.admin||!sameOrigin(req))return res.writeHead(403).end();
        if(pendingFamilySetup)return html(res,409,'<h1>Google login verification pending</h1><p>সঠিক Gmail দিয়ে Login করুন। যাচাই সফল হলে Auto Queue নিজেই চালু হবে।</p><a class="button" href="/">Back</a>');
        if(!exclusiveMode&&!resetHold)return redirect(res);
        // Do not drain a login worker to check whether that login has finished.
        if(activeCrLogin()){
          console.log('SERVICE_RESUME_DEFERRED_CR_VERIFY',stockId);
          return redirect(res);
        }
        if(resetHold&&!accountInventory('/data',{verifiedOnly:true}).accounts.length&&!verifiedFamilyBindings().length){
          if(!worker&&!familyWorker&&!pendingFamilySetup&&!modeChanging&&!switching&&!shuttingDown&&!familyBusy&&!priorityActive()&&!handoffAt){
            // Explicit Resume exits an inactive manual mode, but retains the
            // reset hold. Only a fresh scoped login request can release it.
            fs.rmSync(exclusiveFile,{force:true});fs.rmSync(familyWindowFile,{force:true});
            exclusiveMode='';exclusiveRun=false;
            void wakeForCommand();
          }
          console.log('SERVICE_RESUME_AWAITING_VERIFIED_LOGIN',stockId);
          return redirect(res);
        }
        if(modeChanging||switching||shuttingDown||familyBusy||(worker&&queueHadJob)||stoppingWorker)return html(res,409,'<h1>Finish current work first</h1><a class="button" href="/">Back</a>');
        modeChanging=true;let timer;
        try{
          exclusiveRun=false;stopGeneration++;
          const drains=[];
          if(worker){drains.push(new Promise(resolve=>worker.once('close',resolve)));drainChild();}
          if(familyWorker){drains.push(new Promise(resolve=>familyWorker.once('close',resolve)));familyMessage('drain');}
          const done=await Promise.race([Promise.all(drains).then(()=>true),new Promise(resolve=>{timer=setTimeout(()=>resolve(false),25000);})]);
          if(!done||worker||familyWorker)throw Error('DRAIN_TIMEOUT');
          if(resetHold&&!accountInventory('/data',{verifiedOnly:true}).accounts.length&&!verifiedFamilyBindings().length)return redirect(res);
          fs.rmSync(familyWindowFile,{force:true});fs.rmSync(exclusiveFile,{force:true});fs.rmSync(resetHoldFile,{force:true});resetHold=false;exclusiveMode='';console.log('SERVICE_AUTO_QUEUE_RESUMED');
          return redirect(res);
        }catch{return html(res,503,'<h1>Queue still paused</h1><p>Worker is finishing. Try Resume again.</p><a class="button" href="/">Back</a>');}
        finally{clearTimeout(timer);modeChanging=false;}
      }
      if(privateLab&&req.method==='POST'&&['/start','/service/run','/service/resume','/switch'].includes(route)){
        return html(res,409,'<h1>Standalone browser</h1><p>Live Telegram queue and stock switching are not connected. Use the real Chrome browser to sign in, switch accounts and manage profiles.</p><a class="button primary" href="/">Back to dashboard</a>');
      }
      if(route==='/service/run'&&req.method==='POST'){
        if(!session.admin||!sameOrigin(req))return res.writeHead(403).end();
        if(pendingFamilySetup)return redirect(res);
        if(!['crunchyroll','youtube'].includes(exclusiveMode)||modeChanging||worker||familyWorker||switching||shuttingDown||desktop()!=='DESKTOP_RUNNING'||!storageReady())return redirect(res);
        const chosen=exclusiveMode;modeChanging=true;
        try{
          if(!await keyWorks(session.key,stockId))return html(res,401,'<h1>Open a fresh /crlink</h1><a class="button" href="/">Back</a>');
          if(chosen==='youtube'){
            if(!familyEnabled||!familyChosen())return html(res,409,'<h1>Select Google manager first</h1><a class="button" href="/#family-controls">Select manager</a>');
            const bound=familyBinding();
            if(bound&&bound.stock!==stockId)return html(res,409,'<h1>Manager bound to another profile</h1><p>Resume automatic queue, select and bind the correct manager before running.</p><a class="button" href="/">Back</a>');
            if(!bound)writePrivateFile(familyBindingFile(),JSON.stringify({manager:familyManager,stock:stockId,key:session.key}));
          }else{fs.rmSync(pausedFile,{force:true});paused=false;writePrivateFile(selectedCrFile,'1\n');}
          exclusiveRun=true;
        }finally{modeChanging=false;}
        if(chosen==='youtube')startFamilyTab(true,true);else rememberKey(readSavedKey()||session.key);
        console.log('SERVICE_SELECTED_RUN '+chosen.toUpperCase());
        return redirect(res);
      }
      if (route === '/start' && req.method === 'POST') {
        if (!statusInfo().canStart) return redirect(res);
        if (!await keyWorks(session.key, stockId)) return login(res, 401, 'এই Stock-এর নতুন key দিয়ে আবার ঢোকো।');
        if (!statusInfo().canStart) return redirect(res);
        writePrivateFile(selectedCrFile,'1\n');
        fs.rmSync(pausedFile, { force: true });
        paused = false;
        rememberKey(readSavedKey()||session.key);
        return redirect(res);
      }
      if (route === '/stop' && req.method === 'POST') {
        if (statusInfo().canStop) stopRunner();
        return redirect(res);
      }
      if (route === '/refresh-sign-in' && req.method === 'POST') {
        resumeLogin('approved');
        return redirect(res);
      }
      if (route === '/retry-sign-in' && req.method === 'POST') {
        resumeLogin('retry');
        return redirect(res);
      }
      if((exclusiveMode||modeChanging)&&req.method==='POST'&&['/switch','/youtube-family/select','/youtube-family/open','/youtube-family/done'].includes(route)&&!((route==='/youtube-family/select'&&exclusiveMode==='youtube'&&(!exclusiveRun&&!familyWorker||pendingFamilySetup&&!familyBusy)||route==='/switch'&&exclusiveMode==='crunchyroll'&&!exclusiveRun&&!familyWorker)&&!modeChanging&&!worker))return html(res,409,'<h1>Selected service active</h1><p>Resume automatic queue করে আগের account controls ব্যবহার করুন।</p><a class="button" href="/">Back</a>');
      if(route==='/youtube-family/select'&&req.method==='POST'&&familyEnabled){
        if(!session.admin||!sameOrigin(req))return res.writeHead(403).end();
        if(priorityActive()||handoffAt||familySelecting||familyBusy||switching||shuttingDown||modeChanging||familyRouting||stoppingWorker||(worker&&queueHadJob)||desktop()!=='DESKTOP_RUNNING'||!storageReady())return html(res,409,'<h1>Family worker busy</h1><p>Finish the current invite or cancellation before changing accounts.</p><a href="/">Back</a>');
        familySelecting=true;
        try{
          const form=await body(req),chosen=(form.get('manager')||'').trim().toLowerCase();
          const next=chosen==='primary'?primaryFamilyManager:chosen;
          const register=form.get('register')==='yes',used=(form.get('usedSlots')||'').trim();
          if(register&&(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(next)||next.length>254||used&&!/^[0-5]$/.test(used)))return html(res,400,'<h1>Invalid Gmail or slots</h1><p>Used slots: blank or 0–5.</p><a href="/">Back</a>');
          if(!await keyWorks(session.key,stockId))return login(res,401);
          if(next!==primaryFamilyManager){
            const response=await fetch(botUrl+'/api/youtube-family/manager-options',{method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),headers:{Authorization:'Bearer '+familyToken,'Content-Type':'application/json'},body:JSON.stringify({manager:primaryFamilyManager})});
            const options=response.ok?await response.json():null;
            let entry=options?.managers?.find(m=>m.email===next);
            if(!options)return html(res,503,'<h1>Manager list unavailable</h1><a href="/">Back</a>');
            if(!entry&&register){
              const added=await fetch(botUrl+'/api/youtube-family/manager-register',{method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),headers:{Authorization:'Bearer '+familyToken,'Content-Type':'application/json'},body:JSON.stringify({manager:primaryFamilyManager,target:next,...(used?{usedSlots:Number(used)}:{})})});
              if(!added.ok)return html(res,503,'<h1>Registration unavailable</h1><p>Try again or use Telegram /invitemanager.</p><a href="/">Back</a>');
              entry=await added.json();
              console.log('FAMILY_MANAGER_REGISTER_AND_SELECT');
            }
            if(!entry)return html(res,400,'<h1>Family manager not registered</h1><p>Use Add &amp; select manager to register directly here.</p><a href="/">Back</a>');
            familyKinds.set(next,entry.testOnly?'TEST ONLY':'FAMILY MANAGER');
          }
          if(familyBusy||switching||shuttingDown||worker&&queueHadJob||priorityActive())return html(res,409,'<h1>Family worker busy</h1><a href="/">Back</a>');
          // Pause dispatch before draining; setup never claims an order before verification.
          writePrivateFile(familyWindowFile,'smart:'+Date.now());
          writePrivateFile(exclusiveFile,'youtube\n');exclusiveMode='youtube';exclusiveRun=false;stopGeneration++;
          pendingFamilySetup=null;
          if(worker){const child=worker;let timer;const closed=new Promise(resolve=>child.once('close',()=>resolve(true)));const timeout=new Promise(resolve=>{timer=setTimeout(()=>resolve(false),25000)});drainChild();const done=await Promise.race([closed,timeout]);clearTimeout(timer);if(!done||worker)return html(res,409,'<h1>Worker is finishing</h1><a href="/">Back</a>');}
          // Drain the old process before changing its identity or saved Chrome binding.
          if(familyWorker){
            const child=familyWorker;
            const closed=new Promise(resolve=>child.once('close',()=>resolve(true)));
            let timer;
            const timeout=new Promise(resolve=>{timer=setTimeout(()=>resolve(false),18000);});
            familyMessage('drain');
            const finished=await Promise.race([closed,timeout]);clearTimeout(timer);
            if(!finished)return html(res,409,'<h1>Family worker is finishing</h1><p>Retry after the current job is verified.</p><a href="/">Back</a>');
          }
          writePrivateFile(familySelectionFile,next);
          writePrivateFile(familyActiveFile,next);familyPreferred=next;
          familyManager=next;familyStatus='DISCONNECTED';familyStartedAt=0;familyCheckAt=0;familyTabOpen=false;
          pendingFamilySetup={manager:next,stock:stockId,key:session.key,child:null};
          exclusiveRun=true;
          stopGeneration++;
          return redirect(res);
        }catch{return html(res,503,'<h1>Manager selection unavailable</h1><p>The existing account selection was not changed unless it was saved successfully.</p><a href="/">Back</a>');}
        finally{familySelecting=false;if(pendingFamilySetup&&!pendingFamilySetup.child&&exclusiveMode==='youtube'&&exclusiveRun)startFamilyTab(true,true);}
      }
      if (route === '/youtube-family/open' && req.method === 'POST' && familyEnabled) {
        if (!session.admin || !sameOrigin(req)) return res.writeHead(403).end();
        if(!familyChosen())return html(res,409,'<h1>Select a manager first</h1><a class="button" href="/#family-controls">Select manager</a>');
        if (desktop() !== 'DESKTOP_RUNNING' || switching || shuttingDown || familySelecting || familyRouting || modeChanging || priorityActive() || !storageReady()) return redirect(res);
        familySelecting=true;
        try{
        if(familyWorker){const child=familyWorker;let timer;const closed=new Promise(resolve=>child.once('close',()=>resolve(true)));const timeout=new Promise(resolve=>{timer=setTimeout(()=>resolve(false),30000)});familyMessage('drain');const done=await Promise.race([closed,timeout]);clearTimeout(timer);if(!done||familyWorker)return html(res,409,'<h1>Order in progress</h1><p>চলতি Invitation শেষ হলে Google Family খুলুন।</p><a href="/">Back</a>');}
        const binding = familyBinding();
        if (binding && binding.stock !== stockId && await keyWorks(binding.key, binding.stock)) {
          if (switching || shuttingDown) return redirect(res);
          holdForFamily();
          if (switchAccount(binding.stock, binding.key)) return familyOpeningPage(res);
          return redirect(res);
        }
        if (!await keyWorks(session.key, stockId) || switching || shuttingDown) return login(res, 401);
        writePrivateFile(familyBindingFile(), JSON.stringify({ manager: familyManager, stock: stockId, key: session.key }));
        for (const socket of scopedViewerSockets) socket.destroy();
        holdForFamily();
        familySelecting=false;
        if (!worker) startFamilyTab(true);
        return familyOpeningPage(res);
        }finally{familySelecting=false;}
      }
      if (route === '/youtube-family/done' && req.method === 'POST' && familyEnabled) {
        if (!session.admin || !sameOrigin(req)) return res.writeHead(403).end();
        disconnectAdmin();fs.rmSync(familyWindowFile, { force: true });handoffAt=0;priorityNotice='';
        void wakeForCommand();
        return redirect(res);
      }
      if (route === '/youtube-family/view' && req.method === 'GET' && familyEnabled) {
        if (!session.admin) return res.writeHead(403).end();
        if (!familyWindowOpen()&&!priorityActive()) return redirect(res);
        // The persistent parent remains visible when the VNC connection is
        // closed for an automatic order; never reconnect input during handoff.
        return html(res,200,'<section class="panel"><div class="eyebrow">Google Family · Smart priority</div><div id="priority-notice" role="status" style="font-size:12px;color:#e7c68d;margin:7px 0">Google Family browsing</div><iframe id="family-viewer" title="Google Family desktop" style="width:100%;height:70vh;border:1px solid var(--line);border-radius:8px" src="about:blank"></iframe><a class="button" href="/">Back to dashboard</a><form method="post" action="/youtube-family/done"><button>Finish browsing · Resume queue</button></form></section><script>(()=>{const frame=document.getElementById("family-viewer"),note=document.getElementById("priority-notice");let connected=false;async function check(){try{const r=await fetch("/status",{cache:"no-store"});if(!r.ok)return;const s=await r.json();note.textContent=s.priorityNotice||(s.priorityActive?"Reseller order in progress · Browser control paused":s.familyManual?"Google Family browsing · Orders have priority":"Automatic queue resumed · Return to dashboard to browse again");const allowed=s.familyCanView&&!s.priorityActive&&!s.handoffChecking;if(allowed&&!connected){frame.src="/vnc.html?autoconnect=1&resize=scale&path=websockify";connected=true}else if(!allowed&&connected){frame.src="about:blank";connected=false}}catch{}}check();setInterval(check,1000)})();</script>');
      }
      if (route === '/browser/reset-all' && req.method === 'GET') {
        if(!session.admin)return res.writeHead(403).end();
        return html(res,200,'<section class="panel">'+heading('trash','Reset all browser profiles','শুধু Browser data · irreversible')+'<div class="reset-confirm"><p>সব saved Google ও Crunchyroll Chrome login, cookies, browser history ও profiles মুছে যাবে। অন্যান্য Browser login-ও চলে যাবে। আবার Login ও Google Family binding করতে হবে।</p><p>Telegram bot, MongoDB, stock, order এবং customer data মুছবে না। Pending jobs বাতিল হবে না।</p><form method="post" action="/browser/reset-all"><label for="reset-confirm">নিশ্চিত করতে RESET লিখুন</label><input id="reset-confirm" name="confirm" autocomplete="off" required pattern="RESET" placeholder="RESET"><button class="danger">'+glyph('trash')+' Reset all browser profiles</button></form></div><a class="button" href="/">Cancel · Back to dashboard</a></section>');
      }
      if (route === '/browser/reset-all' && req.method === 'POST') {
        if(!session.admin||!sameOrigin(req))return res.writeHead(403).end();
        const form=await body(req);
        if(form.get('confirm')!=='RESET')return html(res,400,'<h1>Confirmation required</h1><a class="button" href="/browser/reset-all">Go back</a>');
        if(!resetDesktopTabs(true))return html(res,409,'<h1>Reset blocked</h1><p>'+escapeHtml(resetBlockReason(true)||'Retry later')+'</p><a class="button" href="/">Back to dashboard</a>');
        return html(res,202,'<h1>Browser reset requested</h1><p>Workers are draining. On safe restart, the saved browser profiles will be deleted. Wait for the dashboard to reconnect, then sign in again.</p><a class="button" href="/">Back to dashboard</a>');
      }
      if (route === '/tabs/reset' && req.method === 'POST') {
        if (!session.admin || !sameOrigin(req)) return res.writeHead(403).end();
        if (!resetDesktopTabs()) return html(res, 409, '<h1>Chrome reset এখন করা যাবে না</h1><p>'+escapeHtml(resetBlockReason() || 'আবার চেষ্টা করো।')+'</p><p><a href="/">ফিরে যাও</a></p>');
        return html(res, 202, '<h1>Chrome নতুন করে খোলা হচ্ছে</h1><p>পুরোনো ট্যাব বন্ধ হবে এবং Startup-এ disposable cache পরিষ্কার হবে। সেভ করা লগইন মুছবে না।</p><p><a href="/">ড্যাশবোর্ডে ফেরো</a></p>');
      }
      if (route === '/storage/cleanup' && req.method === 'POST' && reclaimStorage) {
        if (!session.admin || !(privateLab?localForm:sameOrigin(req))) return res.writeHead(403).end();
        const before = storage();
        reclaimStorage();
        const after = storage();
        if (!before || !after) return redirect(res);
        console.log('CHROME_CACHE_CLEANUP', before.freeMiB, after.freeMiB, after.totalMiB);
        return html(res, 200, '<h1>Chrome ক্যাশ পরিষ্কার হয়েছে</h1>' +
          '<p>আগে ' + before.freeMiB + ' MiB খালি ছিল। এখন ' + after.freeMiB + ' MiB খালি।</p>' +
          (before.freeMiB === after.freeMiB ? '<p>MiB হিসাবে খালি জায়গার পরিমাণ একই আছে।</p>' : '') +
          '<p><a href="/">Runner ড্যাশবোর্ডে ফেরো</a></p>');
      }
      if (route === '/switch' && req.method === 'POST') {
        if (!session.admin) return login(res, 401);
        if (!restartDesktop || switching || shuttingDown || familyWindowOpen() || !sameOrigin(req)) return redirect(res);
        const email = ((await body(req)).get('email') || '').trim().toLowerCase();
        if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) {
          return html(res, 400, '<p>Crunchyroll-এর পুরো ইমেইল দাও।</p><a href="/">ফিরে যাও</a>');
        }
        const access = await desktopAccess({ action: 'select', ticket: session.admin, email, prepare:true });
        if (access.error === 401) return login(res, 401);
        const nextStock = stockForKey(access.key || '');
        if (!nextStock) return html(res, 404, '<p>এই ইমেইলের সক্রিয় Crunchyroll Stock পাওয়া যায়নি।</p><a href="/">ফিরে যাও</a>');
        if (switching || shuttingDown || familyWindowOpen()) return redirect(res);
        if (nextStock === stockId) {
          if (statusInfo().canStart||(resetHold||exclusiveMode==='crunchyroll'&&!exclusiveRun)&&!worker&&!familyWorker) {
            fs.rmSync(pausedFile, { force: true });
            paused = false;
            writePrivateFile(selectedCrFile,'1\n');
            if(resetHold||exclusiveMode)writePrivateFile(keyFile,access.key);else rememberKey(access.key);
          }
          return redirect(res);
        }
        if (!switchAccount(nextStock, access.key,true)) return redirect(res);
        sessionCookie(res, saveSession(access.key, nextStock, session.admin));
        return switchingPage(res, nextStock);
      }
      if (route === '/storage-details' && req.method === 'GET') {
        if (!session.admin) return res.writeHead(403).end();
        const space = storage();
        const rows = await profileStorageUsage('/data');
        const list = rows === null ? '<p>Size scan unavailable. Try again.</p>' : '<ul>'+rows.map(row=>'<li><strong>'+escapeHtml(row.label)+'</strong> · '+row.miB+' MiB</li>').join('')+'</ul>';
        return html(res, 200, '<section class="panel"><h1>Storage details</h1><p>'+escapeHtml(space ? space.freeMiB+' / '+space.totalMiB+' MiB free' : 'Unknown')+'</p><p class="muted">Approximate on-disk Chrome profile sizes. Directory labels can differ from current Stock after renewal. Other volume files are not included.</p>'+list+'<p>এই রিপোর্ট শুধু Storage-এর আকার পড়ে। Login data পরিবর্তন করে না।</p><a class="button" href="/">Back to dashboard</a></section>');
      }
      if (route === '/saved-accounts' && req.method === 'GET') {
        if (!session.admin) return res.writeHead(403).end();
        res.setHeader('Cache-Control', 'no-store');
        const activeKey = readSavedKey() || (!cleanSlate?session.key:'');
        const inventory = accountInventory('/data', { activeChrome: chromeDir, activeKey, verifiedOnly:cleanSlate,
          activeVerified: status === 'BROWSER_WORKER_READY' && Boolean(chromeEmail) && chromeEmail === maskEmail(scopedEmail(activeKey)) });
        const rows = inventory.accounts;
        const unknownIds = [...new Set(inventory.unidentified.map(row=>row.label==='Base profile'?'STK-0005':row.label).filter(id=>/^STK-\d{4}$/.test(id)))];
        let catalogRows = [], lookupFailed = false;
        for (let offset=0;offset<unknownIds.length;offset+=100) {
          try {
            const result=await desktopAccess({action:'inventory',ticket:session.admin,stockIds:unknownIds.slice(offset,offset+100)});
            if(!Array.isArray(result.accounts)){lookupFailed=true;break;}
            catalogRows.push(...result.accounts);
          } catch {lookupFailed=true;break;}
        }
        const labeled=labelUnknownProfiles(inventory,catalogRows);
        console.log('CR_ACCOUNT_LABEL_LOOKUP matched='+labeled.filter(row=>row.email).length+' failed='+Number(lookupFailed));
        console.log('CR_ACCOUNT_INVENTORY profiles=' + inventory.profileCount + ' identified=' + rows.length + ' unknown=' + inventory.unidentified.length + ' errors=' + inventory.scanErrors);
        const date = at => at ? new Date(at).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka' }) + ' (BD)' : 'আগে যাচাইয়ের রেকর্ড নেই';
        const openStock = email => '<form method="post" action="/switch"><input type="hidden" name="email" value="'+escapeHtml(email)+'"><button class="primary">Open account</button></form>';
        const list = rows.map(row => '<li class="account-card"><strong>' + escapeHtml(row.email) + '</strong><br>' + escapeHtml(row.stockId) + ' · ' +
          (row.verifiedNow ? '<span class="status" data-tone="good">Verified login</span>' :
            '<span class="status" data-tone="warn">' + (row.current && waitingForProfile() ? 'Select a profile' : 'Saved account · Login not verified now') + '</span>') +
          '<br><small>Last verified: ' + escapeHtml(date(row.verifiedAt)) + '</small>' + openStock(row.email) + '</li>').join('');
        const unknown = labeled.map(row => '<li class="account-card"><strong>' + escapeHtml(row.email || row.label) + '</strong><br>' + escapeHtml(row.label) + (row.email ? ' · Current stock email' : '') + '<br><span class="status" data-tone="warn">' + (row.email ? 'Stock email only · Login not verified' : 'Browser data found · email unverified') + '</span>'+(row.email?openStock(row.email):'')+'</li>').join('');
        const managers = new Set(familyEnabled?(cleanSlate?(familyChosen()?[familyManager]:[]):[primaryFamilyManager,familyManager]):[]);
        if(familyEnabled) try {
          for(const file of fs.readdirSync(stateDir)){
            if(!/^youtube-family-chrome(?:-[a-f0-9]{24})?$/.test(file))continue;
            try{const record=JSON.parse(fs.readFileSync(join(stateDir,file),'utf8'));if(typeof record.manager==='string'&&familyBinding(record.manager))managers.add(record.manager);}catch{}
          }
        }catch{}
        const google = [...managers].sort().map(manager=>{
          const binding=familyBinding(manager);
          let verified=0;
          try{const record=JSON.parse(fs.readFileSync(familyFile('youtube-family-last-verified',manager),'utf8'));if(binding&&record.manager===manager&&record.stock===binding.stock&&Number.isFinite(record.at)&&record.at<=Date.now())verified=record.at;}catch{}
          return '<li class="account-card"><strong>'+escapeHtml(manager)+'</strong><br><small>'+escapeHtml(binding?'Linked · '+binding.stock:'Not linked')+'</small> · '+(manager===familyManager&&familyChosen()?'<span class="status" data-tone="good">Selected</span>':'<span class="status">Saved</span>')+'<br><small>Last verified: '+escapeHtml(date(verified))+'</small><form method="post" action="/youtube-family/select"><input type="hidden" name="manager" value="'+escapeHtml(manager)+'"><button class="google">Select manager</button></form></li>';
        }).join('');
        return html(res, 200, '<section class="panel"><div class="section-head"><h1>Saved Accounts</h1><a href="/">Dashboard</a></div><p class="muted">Saved account ও Login verification আলাদা। নতুন Account বেছে Login ও Verify করুন।</p></section>'+
          '<section class="panel"><h2>Crunchyroll · '+inventory.profileCount+(cleanSlate?' saved profiles':' browser profiles')+'</h2><p class="muted">Accounts with identified email: '+rows.length+'</p>'+
          (inventory.scanErrors ? '<p class="status" data-tone="warn">Some profile metadata could not be read.</p>' : '')+
          '<ul>'+(list||'<li>কোনো Verified Saved Account নেই · Login ও Verify করুন</li>')+'</ul>'+
          (unknown?'<h2>Other profiles · verify first</h2><ul>'+unknown+'</ul>':'')+
          (lookupFailed?'<p class="status" data-tone="warn">Stock lookup unavailable. Open a fresh /crlink dashboard link and try again.</p>':'')+'</section>'+
          '<section class="panel"><h2>Google Family · '+[...managers].filter(m=>familyBinding(m)).length+' linked accounts</h2><ul>'+(google||'<li>কোনো Saved Account নেই · নতুন Manager নির্বাচন করুন</li>')+'</ul><p class="muted">Last verified = সর্বশেষ সফল Login যাচাই। Selected মানে শুধু নির্বাচন; Login নয়।</p></section><a class="button primary" href="/">Back to dashboard</a>');
      }
      if(route==='/live-desktop'&&req.method==='GET'){
        if(!session.admin)return res.writeHead(403).end();
        return redirect(res,privateLab?labViewerPath(req,session,true):liveDesktopPath);
      }
      if (route === '/viewer' && req.method === 'GET') {
        if(!session.admin)return res.writeHead(403).end();
        return redirect(res,privateLab?labViewerPath(req,session):desktopPath);
      }
      if (route === '/' && req.method === 'GET') {
        const info = statusInfo(session.key);
        // Keep the Railway design but make the standalone/manual mode explicit.
        const labControls='<section class="panel engine-panel"><div class="eyebrow">CODESPACES · PRIVATE RUNNER</div><h2>Crunchyroll browser control</h2><p class="muted">Real Chrome · Manual account sign-in · Local profile session. Production Telegram is not connected.</p>'+badgeLab(info.desktop)+'<form method="post" action="/service/login"><input type="hidden" name="service" value="crunchyroll"><button class="success">'+glyph('monitor')+' OPEN CRUNCHYROLL BROWSER</button></form><a class="button primary" href="/viewer">'+glyph('monitor')+' OPEN CHROME DESKTOP</a><a class="button" href="/live-desktop" target="_blank" rel="noopener">'+glyph('monitor')+' LIVE DESKTOP · View only</a><small>Keep port 8080 private. Sign in directly on the official website.</small></section>';
        const free = info.totalMiB > 0 && Number.isFinite(info.freeMiB) ? Math.max(0, Math.min(100, 100 * info.freeMiB / info.totalMiB)) : 0;
        const badge = (id, value) => '<span class="status" role="status" aria-live="polite" id="' + id + '" data-tone="' + statusTone(value) + '">'+glyph('statuscheck')+glyph('statusclock')+glyph('statusalert')+'<span class="status-label">' + escapeHtml(value.replaceAll('_',' ')) + '</span></span>';
        const fact = (label,id,value) => '<div class="fact"><span>'+escapeHtml(label)+'</span><strong id="'+id+'">'+escapeHtml(value)+'</strong></div>';
        return html(res, 200, labControls+'<section class="panel hero"><div class="eyebrow tech-eyebrow">Runner overview<svg class="circuit-line" viewBox="0 0 160 13" preserveAspectRatio="none" aria-hidden="true"><path d="M0 11h9l10-9h141" stroke="currentColor" fill="none" stroke-width="1"/></svg><span class="tech-stripes" aria-hidden="true">///</span></div><h1><span class="overview-title-bot">'+glyph('bot')+'</span>Automation Center</h1>' + '<span class="overview-status" id="worker-status" role="status" data-service="'+info.overview.tone+'" data-active="'+(info.overview.active?'yes':'no')+'" data-waiting="'+(info.overview.text.endsWith('WAITING FOR ORDER')?'yes':'no')+'"><span class="overview-mode" id="worker-mode" data-mode="'+(info.overviewMode==='AUTO MODE'?'auto':'manual')+'" title="'+escapeHtml(info.overviewMode)+'" aria-label="'+escapeHtml(info.overviewMode)+'">'+glyph('bot')+glyph('operator')+'<span>MODE</span></span><span class="overview-state"><span class="overview-dots" aria-hidden="true"><i></i><i></i><i></i></span><span id="worker-state">'+escapeHtml(info.overview.text)+'</span></span></span>' +
          '<p id="worker-detail" role="status" class="muted">' + escapeHtml(info.detail) + '</p><div class="overview-meta"><small class="live-caption" id="live-caption"><i aria-hidden="true"></i><span>Live status · 3s REFRESH</span></small><details class="appearance-menu" id="appearance-menu"><summary aria-label="Change appearance" title="Change appearance"><svg class="appearance-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a9 9 0 1 0 0 18h1.5a1.8 1.8 0 0 0 1.3-3c-.8-.8-.2-2 1-2H18a3 3 0 0 0 3-3 9 9 0 0 0-9-10Z"/><path d="M7.5 10h.01M10 6.7h.01M15 7.5h.01M17.5 11h.01" stroke-width="2.8"/></svg><span>Theme</span></summary><div class="appearance-options"><small>Appearance</small><div class="theme-tabs" id="runner-theme" role="group" aria-label="Dashboard appearance"><button type="button" data-theme="classic" aria-pressed="true">Classic</button><button type="button" data-theme="soft" aria-pressed="false">Soft</button><button type="button" data-theme="hybrid" aria-pressed="false">Hybrid</button></div><small class="clock-options-title">Clock style</small><div class="clock-options" id="clock-options" role="group" aria-label="Clock style"><button type="button" data-clock="rail" aria-pressed="true">Precision Rail</button><button type="button" data-clock="terminal" aria-pressed="false">Digital Terminal</button><button type="button" data-clock="segmented" aria-pressed="false">Segmented Clock</button><button type="button" data-clock="warm" aria-pressed="false">Warm Champagne</button></div></div></details></div>'+(session.admin?'<nav class="nav">'+tile('#browser-controls','monitor','Browser Controls','Start · Stop')+tile('/saved-accounts','users','Saved Accounts','Full email · Switch')+(familyEnabled?tile('#family-controls','mail','Google Family','Manager · Login'):'')+tile('#storage-controls','drive','Storage &amp; Cleanup','Cache · Reset')+'</nav>':'')+'</section>' +
          (session.admin?'<section class="panel engine-panel" id="service-logins">'+engineHeading()+Object.keys(services).map(k=>serviceRow(k,info.exclusiveMode)).join('')+'<a class="button success" href="/live-desktop" target="_blank" rel="noopener">'+glyph('monitor')+' LIVE DESKTOP · View only</a><small>Automation চলবে · Keyboard / touch input বন্ধ</small>':'')+
          (session.admin?'<div class="mode-info"><strong id="service-mode-label">'+escapeHtml(info.exclusiveMode?services[info.exclusiveMode].name+' · Selected':info.resetHold?'Login required · Queue paused':'Automatic queue')+'</strong><small id="service-mode-note">'+(info.resetHold?'Login ও Verify করার পরে Resume করুন।':info.exclusiveMode?'Login first, then run selected service or resume auto.':'YouTube orders have priority.')+'</small></div><div class="global-controls"><form id="service-run" method="post" action="/service/run"'+(!['crunchyroll','youtube'].includes(info.exclusiveMode)||info.exclusiveRun||info.familySetupPending?' hidden':'')+'><button class="success">'+glyph('play')+' Verify &amp; run</button></form><form id="service-resume" method="post" action="/service/resume"'+(info.familySetupPending||!info.exclusiveMode&&!info.resetHold?' hidden':'')+'><button>'+glyph('exit')+' Resume auto</button></form></div>'+'</section>':'') +

          '<section class="panel account-control-panel" id="account-controls" data-account-tab="crunchyroll"><div class="account-control-heading"><h2>Account Control</h2>'+(session.admin?'<a href="/saved-accounts">Saved accounts</a>':'')+'</div>'+
          (session.admin?'<div class="account-tablist" role="tablist" aria-label="Account services"><button type="button" role="tab" id="account-tab-crunchyroll" aria-controls="browser-controls" aria-selected="true" data-account-select="crunchyroll">Crunchyroll</button><button type="button" role="tab" id="account-tab-youtube" aria-controls="family-controls" aria-selected="false" tabindex="-1" data-account-select="youtube">YouTube</button><button type="button" role="tab" id="account-tab-prime" aria-controls="prime-controls" aria-selected="false" tabindex="-1" data-account-select="prime">Prime</button></div>':'')+
          '<div class="account-tab-content"><article class="service-card cr-card" id="browser-controls" role="tabpanel" aria-labelledby="account-tab-crunchyroll" data-account-pane="crunchyroll"><h3>Crunchyroll</h3><div class="account-current"><div><strong id="stock-email">'+escapeHtml(info.stockEmail||'No account selected')+'</strong><small id="chrome-account">'+escapeHtml(info.chromeEmail?'Verified: '+info.chromeEmail:'Login যাচাই বাকি')+'</small></div></div>'+(session.admin?accountLogin('crunchyroll','Manual login / control'):'')+
          '<div class="actions">' +
          '<form id="start-worker" method="post" action="/start"><button class="success"' + (info.canStart ? '' : ' disabled') + '>'+glyph('play')+' Verify / start</button></form>' +
          '<form id="stop-worker" method="post" action="/stop"><button class="danger"' + (info.canStop ? '' : ' disabled') + '>'+glyph('stop')+' Stop</button></form>' +
          '<form id="refresh-sign-in" method="post" action="/refresh-sign-in"' + (info.canRefreshSignIn ? '' : ' hidden') +
          '><button class="primary" id="refresh-sign-in-button">' + escapeHtml(info.signInButton) + '</button></form>' +
          '<form id="retry-sign-in" method="post" action="/retry-sign-in"' + (info.canRefreshSignIn ? '' : ' hidden') + '><button class="warning">Retry login</button></form></div>' +
          (session.admin ? '<form id="switch-account" method="post" action="/switch"><label for="switch-email">Crunchyroll email</label><div class="switch-row"><input id="switch-email" name="email" type="email" autocomplete="email" required maxlength="254" placeholder="Email"><button class="account-primary">Select account</button></div></form>' :
            '<p>অ্যাকাউন্ট বাছতে Telegram-এ <code>/crlink</code> দাও।</p>') + '<details class="compact-disclosure"><summary>Account details</summary><div class="disclosure-body"><div class="account-facts">'+fact('Stock ID','active-stock',info.stockId||'—')+badge('desktop-status',info.desktop)+'</div><a class="button primary desktop-open" href="/viewer">Open desktop</a></div></details></article>' +

                    (session.admin ? '<article class="service-card yt-card" id="family-controls" role="tabpanel" aria-labelledby="account-tab-youtube" data-account-pane="youtube" hidden><h3>YouTube Premium</h3>'+(familyEnabled?
            '<div class="family-current"><div class="family-current-head"><span class="compact-label">Selected manager</span>'+badge('family-status',info.familyStatus)+'</div><strong id="family-active-manager">'+escapeHtml(info.familyManager||'No manager selected')+'</strong><small id="family-active-kind">'+escapeHtml(info.familyManagerKind||'Select a Gmail')+'</small></div>'+
            '<form method="post" action="/youtube-family/open"><button class="account-primary compact-action">'+glyph('users')+' Open Google Family '+glyph('chevron')+'</button></form>'+
            '<form id="family-done" method="post" action="/youtube-family/done"'+(info.familyManual?'':' hidden')+'><button class="success compact-action"'+(info.familyManual?'':' disabled')+'>'+glyph('exit')+' Exit manual mode · Resume queue</button></form><small id="manual-hint" class="compact-note">'+(info.familyManual?'Smart browsing · অর্ডার এলে নিরাপদ অবস্থায় Auto Mode ফিরবে।':'Auto queue available')+'</small>'+
            '<div id="family-setup">'+
            '<form method="post" action="/youtube-family/select"><label for="family-manager">Gmail address</label><input id="family-manager" name="manager" type="email" maxlength="254" required placeholder="Gmail"><label for="used-slots">Used slots · Optional</label><input id="used-slots" name="usedSlots" type="number" inputmode="numeric" min="0" max="5" step="1" placeholder="0–5"><small class="compact-note">নতুন Gmail-এর জন্য। ফাঁকা = প্রাথমিক ৫টি খালি; Google সঠিক সংখ্যা যাচাই করবে।</small><div class="actions"><button class="account-primary">Select manager</button><button class="success" name="register" value="yes">'+glyph('plus')+' Add &amp; select</button></div></form>'+
            '<form method="post" action="/youtube-family/select"><input type="hidden" name="manager" value="primary"><button class="compact-action">'+glyph('swap')+' Switch back to primary</button></form>'+
            '<small class="compact-note">যে Gmail-এ Login করেছেন সেটিই লিখুন। Manager ঠিক থাকলে বদলাবেন না। এরপর <a href="#service-logins">Run selected service</a> চাপুন।</small></div>'+
            '<details class="compact-disclosure"><summary>'+glyph('shield')+'<span><strong>Setup &amp; routing help</strong><small>Verification · Automatic routing</small></span>'+glyph('chevron')+'</summary><div class="disclosure-body"><small>STEP 5 · Worker Ready = নির্বাচিত Gmail যাচাই সফল। Waiting for manager verification = Gmail মিলিয়ে দেখুন। Automatic routing: primary first, then other verified production managers with capacity. Sandbox stays separate. Select a registered manager, open Google Family, verify the login, then resume the queue.</small></div></details>':'<p>Google Family manager configuration is unavailable.</p>')+accountLogin('youtube','Manual login / control')+'</article>' : '') +

          (session.admin?'<article class="service-card prime-card" id="prime-controls" role="tabpanel" aria-labelledby="account-tab-prime" data-account-pane="prime" hidden><h3>Amazon Prime</h3><p class="compact-note">Production profile creation · use your existing signed-in account. Open Prime, then create the named profile. PIN and avatar settings remain manual.</p>'+accountLogin('prime','Manual login / control')+'<form method="post" action="/prime/profile/create"><label for="prime-profile-name">Profile name</label><input id="prime-profile-name" name="profileName" maxlength="60" required placeholder="Profile name"><label><input type="checkbox" name="confirmAccount" value="yes" required> Confirm the open authorized Prime account</label><button class="account-primary">'+glyph('plus')+' CREATE PROFILE</button></form>'+'</article>':'')+'</div></section>' +
          '<script>'+accountTabsScript+';(()=>{const input=document.getElementById("prime-profile-name");if(!input)return;try{const name=sessionStorage.getItem("eh-prime-profile-draft");sessionStorage.removeItem("eh-prime-profile-draft");if(name){input.value=name;document.getElementById("account-tab-prime")?.click();}}catch{}})();</script>' +
          '<section class="panel capacity-panel"><div class="capacity-heading">'+glyph('cpu')+'<strong>System capacity</strong><small>Live · 3s</small></div><div class="capacity-grid"><div class="capacity-card"><div class="capacity-title">'+glyph('drive')+' Storage</div><div id="chrome-storage" class="big">'+escapeHtml(info.storageView.main)+'</div><div class="meter"><i id="storage-meter" data-tone="'+(info.totalMiB>0&&info.freeMiB<=5?'bad':free<20?'warn':'neutral')+'" style="width:'+free+'%"></i></div><div class="capacity-free"><span id="storage-percent">'+escapeHtml(info.storageView.left)+'</span><span id="storage-remaining">'+escapeHtml(info.storageView.right)+'</span></div></div><div class="capacity-card memory-card"><div class="capacity-title">'+glyph('cpu')+' RAM</div><div id="ram-text" class="big">'+escapeHtml(info.ramView.main)+'</div><div class="meter"><i id="ram-meter" data-tone="'+(info.memory&&info.memory.percent>=95?'bad':info.memory&&info.memory.percent>=80?'warn':'neutral')+'" style="width:'+(info.memory?100-info.memory.percent:0)+'%"></i></div><div class="capacity-free"><span id="ram-percent">'+escapeHtml(info.ramView.left)+'</span><span id="ram-remaining">'+escapeHtml(info.ramView.right)+'</span></div></div></div></section>'+
          (session.admin ? '<section class="panel compact-controls" id="storage-controls">'+heading('drive','Storage &amp; Maintenance','Cache · Browser profiles')+
            '<a class="button compact-action" href="/storage-details">'+glyph('drive')+' Storage details '+glyph('chevron')+'</a>'+
            '<details class="compact-disclosure" id="maintenance-options"'+(info.resetBlock?' open':'')+'><summary>'+glyph('eraser')+'<span><strong>Cache &amp; maintenance</strong><small>Clean cache · Restart Chrome</small></span>'+glyph('chevron')+'</summary><div class="disclosure-body"><div class="maintenance-list">'+
            (reclaimStorage ? '<form method="post" action="/storage/cleanup"><button class="compact-action">'+glyph('eraser')+'<span>Clean inactive cache<small>Chrome বন্ধ হবে না</small></span>'+glyph('chevron')+'</button></form>' : '') +
            (restartDesktop ? '<form id="reset-tabs" method="post" action="/tabs/reset"><button class="warning compact-action"'+(info.resetBlock?' disabled':'')+'>'+glyph('refresh')+'<span>Clean cache &amp; restart<small>Chrome আবার চালু হবে</small></span>'+glyph('chevron')+'</button></form>' : '') +
            '</div><p id="reset-hint" class="control-hint">'+escapeHtml(info.resetBlock||'Chrome Restart করে সব profile-এর disposable cache পরিষ্কার করা হবে।')+'</p><small>Saved login data মুছে ফেলা হবে না।</small></div></details>'+
            '<details class="compact-disclosure reset-disclosure"><summary>'+glyph('trash')+'<span><strong>Reset browser profiles</strong><small>Advanced · Deletes saved logins</small></span>'+glyph('chevron')+'</summary><div class="disclosure-body"><small>সব saved browser login মুছে নতুন করে শুরু করুন। Confirmation লাগবে।</small><a class="button danger compact-action" href="/browser/reset-all">'+glyph('trash')+' Reset all browser profiles</a></div></details></section>' : '') +
          '<script>setInterval(async()=>{try{const r=await fetch("/status");if(!r.ok)return;const s=await r.json();' +
          'const overview=document.getElementById("worker-status");const modeBadge=document.getElementById("worker-mode");modeBadge.dataset.mode=s.overviewMode==="AUTO MODE"?"auto":"manual";modeBadge.title=s.overviewMode;modeBadge.setAttribute("aria-label",s.overviewMode);document.getElementById("worker-state").textContent=s.overview.text;overview.dataset.service=s.overview.tone;overview.dataset.active=s.overview.active?"yes":"no";overview.dataset.waiting=s.overview.text.endsWith("WAITING FOR ORDER")?"yes":"no";document.getElementById("worker-detail").textContent=s.detail;const mode=document.getElementById("service-mode-label");if(mode){const names={prime:"Amazon Prime",crunchyroll:"Crunchyroll",youtube:"YouTube Premium"};mode.textContent=s.exclusiveMode?names[s.exclusiveMode]+(s.selectedReady?" · Worker ready":s.exclusiveRun?" · Starting / verifying":" · Selected"):s.resetHold?"Login required · Queue paused":"Automatic queue";document.getElementById("service-mode-note").textContent=s.exclusiveMode?"Other services paused. Login first, then run selected service or resume auto.":"Select a service to pause unrelated automation.";const run=document.getElementById("service-run"),resume=document.getElementById("service-resume");run.hidden=!!s.familySetupPending||!(["crunchyroll","youtube"].includes(s.exclusiveMode))||s.exclusiveRun;resume.hidden=!!s.familySetupPending||!s.exclusiveMode&&!s.resetHold;resume.querySelector("button").disabled=!!s.serviceBusy;run.querySelector("button").disabled=!!s.serviceBusy;for(const form of document.querySelectorAll(".service-form,.account-login-form")){const b=form.querySelector("button"),k=form.querySelector("input").value;b.disabled=!!s.serviceBusy;if(form.classList.contains("service-form"))b.classList.toggle("selected",k===s.exclusiveMode);}}' +
          'const ram=s.memory,rm=document.getElementById("ram-meter");document.getElementById("ram-text").textContent=s.ramView.main;rm.style.width=(ram?100-ram.percent:0)+"%";rm.dataset.tone=ram&&ram.percent>=95?"bad":ram&&ram.percent>=80?"warn":"neutral";document.getElementById("ram-percent").textContent=s.ramView.left;document.getElementById("ram-remaining").textContent=s.ramView.right;document.getElementById("active-stock").textContent=s.stockId||"—";document.getElementById("stock-email").textContent=s.stockEmail||"No account selected";' +
          'document.getElementById("chrome-account").textContent=s.chromeEmail?"Verified: "+s.chromeEmail:"Login যাচাই বাকি";' +
          'document.getElementById("chrome-storage").textContent=s.storageView.main;document.getElementById("storage-percent").textContent=s.storageView.left;document.getElementById("storage-remaining").textContent=s.storageView.right;const bar=document.getElementById("storage-meter");if(s.totalMiB>0&&Number.isFinite(s.freeMiB)){const v=Math.max(0,Math.min(100,100*s.freeMiB/s.totalMiB));bar.style.width=v+"%";bar.dataset.tone=s.freeMiB<=5?"bad":v<20?"warn":"neutral";}else{bar.style.width="0%";bar.dataset.tone="neutral";}' +
          'for(const [id,value] of [["desktop-status",s.desktop],["family-status",s.familyStatus]]){const n=document.getElementById(id);if(!n||typeof value!=="string")continue;const tone=/FAILED|WORKER_STOPPED|UNAVAILABLE/.test(value)?"bad":/WAITING_FOR_CRUNCHYROLL|SIGNING_IN|MANUAL_MODE|RESETTING|SWITCHING|STOPPING/.test(value)?"warn":/READY|DESKTOP_RUNNING|SELECTED_SERVICE_RUNNING/.test(value)?"good":"neutral";if(n.dataset.tone!==tone)n.dataset.tone=tone;const label=n.querySelector(".status-label"),display=value.replaceAll("_"," ");if(label&&label.textContent!==display)label.textContent=display;}' +
          ' if(document.getElementById("family-active-manager"))document.getElementById("family-active-manager").textContent=s.familyManager||"No manager selected"; if(document.getElementById("family-active-kind"))document.getElementById("family-active-kind").textContent=s.familyManagerKind||"Select a Gmail";' +
          'if(document.getElementById("family-done")){document.getElementById("family-done").hidden=!s.familyManual;document.querySelector("#family-done button").disabled=!s.familyManual;document.getElementById("manual-hint").textContent=s.familyManual?(s.priorityNotice||"Smart browsing · অর্ডার এলে নিরাপদ অবস্থায় Auto Mode ফিরবে।"):"Auto queue available";}if(document.getElementById("reset-tabs")){document.querySelector("#reset-tabs button").disabled=!!s.resetBlock;document.getElementById("reset-hint").textContent=s.resetBlock||"Chrome Restart করে সব profile-এর disposable cache পরিষ্কার করা হবে।";}' +
          ' document.querySelector("#start-worker button").disabled=!s.canStart;' +
          'document.querySelector("#stop-worker button").disabled=!s.canStop;' +
          'document.getElementById("refresh-sign-in").hidden=!s.canRefreshSignIn;' +
          'document.getElementById("retry-sign-in").hidden=!s.canRefreshSignIn;' +
          'document.getElementById("refresh-sign-in-button").textContent=s.signInButton;' +
          '}catch{}},3000)</script>');
      }
      if (req.method !== 'GET' || !/^\/(?:vnc(?:_auto|_lite)?\.html$|app\/|core\/|vendor\/|utils\/|include\/)/.test(route)) {
        res.writeHead(404);
        return res.end();
      }
      // Only the authenticated same-origin desktop can be framed by our viewer.
      if(route==='/vnc.html'&&session.admin){res.setHeader('X-Frame-Options','SAMEORIGIN');res.setHeader('Content-Security-Policy',"frame-ancestors 'self'");}
      delete req.headers.cookie;
      proxy.web(req, res);
    })().catch(() => {
      if (!res.headersSent) html(res, 503, '<h1>Chrome runner</h1><p>সার্ভার সাড়া দেয়নি। একটু পরে আবার চেষ্টা করো।</p><a href="/">ফিরে যাও</a>');
      else res.end();
    });
  });

  server.on('upgrade', (req, socket, head) => {
    let path = req.url?.split('?')[0];
    const session = readSession(req);
    const labSocket=path?.match(/^\/(websockify(?:-live)?)\/([a-f0-9]{64})$/);
    const socketAuthorized=labSocket?validLabProof(req,session,labSocket[2],'desktop'):sameOrigin(req);
    if(labSocket&&socketAuthorized){path='/'+labSocket[1];req.url=path;}
    if(path==='/websockify-live'){
      if(!session?.admin||!socketAuthorized||switching||shuttingDown){socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');return;}
      liveViewerSockets.add(socket);socket.once('close',()=>liveViewerSockets.delete(socket));
      delete req.headers.cookie;req.url='/websockify';liveProxy.ws(req,socket,head);return;
    }
    if (path !== '/websockify' || !session || (privateLab&&labScanChild) ||
      (!session.admin && (exclusiveMode||modeChanging||familyBinding()?.stock === stockId)) ||
      !socketAuthorized) {
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    if(session.admin&&(handoffAt||priorityActive())){socket.end('HTTP/1.1 409 Conflict\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');return;}
    if(session.admin){adminViewerSockets.add(socket);socket.once('close',()=>adminViewerSockets.delete(socket));}
    if (!session.admin) {
      scopedViewerSockets.add(socket);
      socket.once('close', () => scopedViewerSockets.delete(socket));
    }
    delete req.headers.cookie;
    proxy.ws(req, socket, head);
  });

  async function nextQueuedStock(after,resetLoginOnly=false,fenceOnly=false) {
    if (bridge.length >= 32) {
      const response = await fetch(botUrl + '/api/cr-worker/dispatch', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
        headers: { 'X-Cr-Profile-Bridge': bridge, 'Content-Type': 'application/json' },
        body: JSON.stringify({ version: workerVersion, after:Math.max(after,deploymentCutoff), resetLoginOnly, fenceOnly, ...(deploymentCutoff?{deploymentCutoff}:{}), activeStockId: stockId,
          waitingForLogin: canRefreshSignIn(), verificationRequired: status==='WAITING_FOR_CRUNCHYROLL_APPROVAL', loginFailureCode:crLoginError, waitingForProfile: waitingForProfile(),
          workerPresent: Boolean(worker || stoppingWorker),
          loginReady: status === 'BROWSER_WORKER_READY', handledLogin })
      }).catch(() => null);
      if (response?.ok) {
        handledLogin = '';
        return response.json();
      }
    }
    if(resetLoginOnly||fenceOnly||deploymentCutoff&&!runnerFenceReady)return null;
    // A runner can still wake for its selected Stock during a bot rollout.
    const key = !worker && readSavedKey();
    if (!key) return null;
    const response = await fetch(botUrl + '/api/cr-worker/queue', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: workerVersion, after })
    });
    return response.ok && (await response.json()).pending ? { stockId, key } : null;
  }

  // Switch only at a safe boundary; never kill an active invite or cancellation.
  async function routeFamilyManager(){
    if(resetHold||exclusiveMode||modeChanging||!familyEnabled||familyRouting||familySelecting||familyBusy||switching||shuttingDown||
      (worker&&queueHadJob)||stoppingWorker||desktop()!=='DESKTOP_RUNNING'||!storageReady())return false;
    familyRouting=true;familyRouteCheckAt=Date.now();
    try{
      const boundManagers=verifiedFamilyBindings();
      const response=await fetch(botUrl+'/api/youtube-family/routing',{method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),headers:{Authorization:'Bearer '+familyToken,'Content-Type':'application/json'},body:JSON.stringify({manager:primaryFamilyManager,boundManagers,loginDeploymentCutoff:deploymentCutoff||undefined})});
      if(!response.ok){console.warn('YOUTUBE_FAMILY_ROUTING_HTTP_'+response.status);return false;}
      const route=await response.json();
      for(const m of route.productionManagers||[])familyKinds.set(m,m===primaryFamilyManager?'PRIMARY':'FAMILY MANAGER');
      if(route.testManager)familyKinds.set(route.testManager,'TEST ONLY');
      const report=async(manager,reason)=>{
        const last=familyRouteNotes.get(manager);
        if(last?.reason===reason&&Date.now()-last.at<30000)return;
        familyRouteNotes.set(manager,{reason,at:Date.now()});
        console.log('YOUTUBE_FAMILY_ROUTE_'+reason+' '+(manager===primaryFamilyManager?'PRIMARY':'OTHER'));
        try{await fetch(botUrl+'/api/youtube-family/routing-feedback',{method:'POST',redirect:'error',signal:AbortSignal.timeout(4000),headers:{Authorization:'Bearer '+familyToken,'Content-Type':'application/json'},body:JSON.stringify({manager:primaryFamilyManager,target:manager,reason})});}catch{}
      };
      const availableManager=list=>Array.isArray(list)?list.find(m=>typeof m==='string'&&familyBinding(m)):null;
      // Finish the selected read-only check before automatic queue routing can
      // switch it back to the test account. Active work is guarded above.
      const inspect=Array.isArray(route.inspectManagers)?route.inspectManagers:[];
      for(const m of inspect)if(!familyBinding(m))await report(m,'BINDING_REQUIRED');
      const requested=inspect.includes(familyManager)&&familyBinding(familyManager)?familyManager:
        inspect.includes(primaryFamilyManager)&&familyBinding(primaryFamilyManager)?primaryFamilyManager:availableManager(inspect);
      const work=availableManager((route.workManagers||[]).filter(m=>boundManagers.includes(m)&&m!==route.testManager&&familyKind(m)!=='TEST ONLY'));
      const pendingTest=route.testPending===true&&route.testManager&&familyBinding(route.testManager)?route.testManager:null;
      const real=route.primaryPending&&boundManagers.includes(primaryFamilyManager)&&familyBinding(primaryFamilyManager)?primaryFamilyManager:work;
      const manual=familyWindowOpen();
      // Explicit Telegram login requests and missing bindings for historical
      // replacement work use the same verified setup, never a different account.
      const loginRequest=(route.loginManagers||[]).find(r=>r&&typeof r.email==='string'&&typeof r.id==='string'&&/^[a-f0-9-]{36}$/.test(r.id));
      const restore=(route.restoreManagers||[]).find(m=>typeof m==='string'&&!boundManagers.includes(m)&&!recentLoginAttempt(m));
      const loginTarget=loginRequest?.email||restore;
      // Explicit admin login may precede queued work, never an active mutation or connected manual viewer.
       const explicitLogin=loginRequest?.explicit===true&&!familyBusy&&!crDisplayJob&&!familyDisplayJob&&!adminViewerSockets.size&&!scopedViewerSockets.size;
       if(loginTarget&&(!manual||explicitLogin)&&((!real||real===loginTarget&&/^WAITING_FOR_(GOOGLE_SIGN_IN|MANAGER_VERIFICATION)$/.test(familyStatus))&&!priorityActive()||explicitLogin)){
        const binding=familyBinding(loginTarget);
        if(binding&&binding.stock!==stockId&&await keyWorks(binding.key,binding.stock))return switchAccount(binding.stock,binding.key);
        let key=readSavedKey();
         if(!key||!await keyWorks(key,stockId)){
           if(!explicitLogin){console.log('YOUTUBE_FAMILY_LOGIN_WAITING_FOR_RUNNER_BINDING');return false;}
           const recovered=await recoverFamilyKey({stockId,manager:loginTarget,requestId:loginRequest.id,bridge,familyToken});
           if(!recovered.key){console.log('YOUTUBE_FAMILY_LOGIN_BINDING_RECOVERY_'+recovered.reason);return false;}
           if(!await keyWorks(recovered.key,stockId)){console.log('YOUTUBE_FAMILY_LOGIN_BINDING_AUTH_FAILED');return false;}
           if(familyBusy||switching||shuttingDown||modeChanging||worker&&queueHadJob||adminViewerSockets.size||scopedViewerSockets.size)return false;
           const oldIdentity=workerIdentity(key),newIdentity=workerIdentity(recovered.key);
           if(!oldIdentity||oldIdentity.email!==newIdentity.email){
             console.log('YOUTUBE_FAMILY_LOGIN_BINDING_RESTORE_SWITCH');
             return switchAccount(stockId,recovered.key);
           }
           writePrivateFile(keyFile,recovered.key);key=recovered.key;
           console.log('YOUTUBE_FAMILY_LOGIN_BINDING_RESTORED');
         }
        if(worker){if(!queueHadJob&&!stoppingWorker)drainChild();return true;}
        if(familyBusy||switching||shuttingDown||stoppingWorker||modeChanging)return false;
        // If a worker is already ready for this exact manager, its proof is
        // sufficient; no needless sign-out or password submission.
        if(loginRequest&&familyManager===loginTarget&&familyWorker&&familyStatus==='WORKER_READY'&&boundManagers.includes(loginTarget)){
          await reportLoginSetup({manager:loginTarget,requestId:loginRequest.id},'verified');return true;
        }
        if(loginRequest){
          const file=familyFile('youtube-family-login-request',loginTarget);
          try{if(fs.readFileSync(file,'utf8').trim()===loginRequest.id){await reportLoginSetup({manager:loginTarget,requestId:loginRequest.id},'review');return false;}}catch{}
        }
        familySelecting=true;
        try{
          if(familyWorker){
            const child=familyWorker;let timer;const closed=new Promise(resolve=>child.once('close',()=>resolve(true)));
            const timeout=new Promise(resolve=>{timer=setTimeout(()=>resolve(false),30000);});
            familyMessage('drain');const done=await Promise.race([closed,timeout]);clearTimeout(timer);if(!done||familyWorker)return false;
          }
          if(shuttingDown||switching||worker||familyBusy||modeChanging||explicitLogin&&(adminViewerSockets.size||scopedViewerSockets.size))return false;
           if(explicitLogin){fs.rmSync(priorityFile,{force:true});handoffAt=0;priorityNotice='';}
          writePrivateFile(familySelectionFile,loginTarget);writePrivateFile(familyActiveFile,loginTarget);
          writePrivateFile(exclusiveFile,'youtube\n');writePrivateFile(familyWindowFile,'smart:'+Date.now());
          familyManager=familyPreferred=loginTarget;familyStatus='DISCONNECTED';familyStartedAt=0;familyCheckAt=0;familyTabOpen=false;
          exclusiveMode='youtube';exclusiveRun=true;stopGeneration++;
          pendingFamilySetup={manager:loginTarget,stock:stockId,key,child:null,automatic:true,requestId:loginRequest?.id};
          if(loginRequest)writePrivateFile(familyFile('youtube-family-login-request',loginTarget),loginRequest.id);
          console.log('YOUTUBE_FAMILY_ON_DEMAND_LOGIN_STARTED');
        }finally{familySelecting=false;}
        startFamilyTab(true,true);return true;
      }
      if(manual){
        if(!real){handoffAt=0;priorityNotice='';return false;}
        priorityNotice='Reseller order waiting · গুরুত্বপূর্ণ Google action শেষ করুন।';
        if(!manualSafety.safe||Date.now()-manualSafety.at>3500){handoffAt=0;if(!worker&&!familyWorker&&familyBinding()?.stock===stockId)startFamilyTab(true,false);return true;}
        if(!handoffAt){
          handoffAt=Date.now();priorityNotice='Reseller order received · নিরাপদে automation চালু হচ্ছে।';
          disconnectAdmin();console.log('YOUTUBE_FAMILY_PRIORITY_HANDOFF_CHECK');return true;
        }
        // Require a fresh safety observation AFTER blocking remote input.
        if(manualSafety.at<handoffAt+500)return true;
        writePrivateFile(priorityFile,String(Date.now()));
        fs.rmSync(familyWindowFile,{force:true});handoffAt=0;stopGeneration++;
        priorityNotice='Reseller order priority · Automatic delivery চলছে।';
        console.log('YOUTUBE_FAMILY_PRIORITY_HANDOFF');
      }
      if(priorityActive()&&!real&&!familyBusy){fs.rmSync(priorityFile,{force:true});priorityNotice='Order queue clear · Automatic mode resumed';}
      const standby=!manual&&!real&&!requested&&!pendingTest&&Array.isArray(route.fullManagers)&&route.fullManagers.includes(familyManager)?availableManager(route.standbyManagers):null;
      const actionable=real||requested||pendingTest||standby;
      // Standby is selected only for a full current production manager; actual orders come first.
      if(!actionable)return false;
      const next=actionable;
      if(standby&&!real&&!requested&&!pendingTest&&worker)return false;
      if(worker){
        if(!queueHadJob&&!stoppingWorker){console.log('RUNNER_PRIORITY_YOUTUBE_WAITING');drainChild();}
        return true;
      }
      if(next===familyManager){
        if(!actionable)return false;
        if(priorityActive()&&/^WAITING_FOR_(GOOGLE_SIGN_IN|MANAGER_VERIFICATION)$/.test(familyStatus)&&!familyBusy){holdForFamily();fs.rmSync(priorityFile,{force:true});priorityNotice='Google login / manager verification required · কাজ শেষ হলে order resume হবে।';return true;}
        const currentBinding=familyBinding(next);
        if(!currentBinding)return false;
        if(familyWindowOpen()&&familyStatus!=='WORKER_READY'){await report(next,'LOGIN_PENDING');return false;}
        // Even the selected identity can be attached to a different Chrome
        // stock. Explicit checks must switch to that binding, not fall through
        // to unrelated queued Crunchyroll work.
        if(currentBinding.stock!==stockId){
          if(!await keyWorks(currentBinding.key,currentBinding.stock)){await report(next,'BINDING_INVALID');return false;}
          if(familyBusy||switching||shuttingDown||(worker&&queueHadJob))return false;
          await report(next,'SWITCHING_CHROME');
          return switchAccount(currentBinding.stock,currentBinding.key);
        }
        if(!familyWorker){await report(next,'STARTING_WORKER');startFamilyTab(true,true);return true;}
        await report(next,familyStatus==='WORKER_READY'?'WORKER_READY':'LOGIN_PENDING');
        return true;
      }
      // Do not close an administrator's unresolved sign-in session automatically.
      if(familyWindowOpen()&&familyStatus!=='WORKER_READY'){if(requested)await report(next,'LOGIN_PENDING');return false;}
      const binding=familyBinding(next);
      if(!binding){console.warn('YOUTUBE_FAMILY_AUTO_SWITCH_BINDING_REQUIRED');return false;}
      if(binding.stock!==stockId&&!await keyWorks(binding.key,binding.stock)){if(requested)await report(next,'BINDING_INVALID');return false;}
      if(familySelecting||familyBusy||switching||shuttingDown||(worker&&queueHadJob)||stoppingWorker)return false;
      if(requested)await report(next,'SWITCHING_CHROME');
      familySelecting=true;
      try{
        if(familyWorker){
          const child=familyWorker;
          let timer;const closed=new Promise(resolve=>child.once('close',()=>resolve(true)));
          const timeout=new Promise(resolve=>{timer=setTimeout(()=>resolve(false),30000);});
          familyMessage('drain');const finished=await Promise.race([closed,timeout]);clearTimeout(timer);
          if(!finished)return false;
        }
        if(shuttingDown||switching||(worker&&queueHadJob))return false;
        writePrivateFile(familyActiveFile,next);
        familyManager=next;familyStatus='DISCONNECTED';familyStartedAt=0;familyCheckAt=0;familyTabOpen=false;
        fs.rmSync(familyWindowFile,{force:true});stopGeneration++;
        for(const socket of scopedViewerSockets)socket.destroy();
        if(standby===next)console.log('YOUTUBE_FAMILY_PROACTIVE_STANDBY');
        console.log(next===primaryFamilyManager?'YOUTUBE_FAMILY_AUTO_SWITCH_PRIMARY':familyKind(next)==='TEST ONLY'?'YOUTUBE_FAMILY_AUTO_SWITCH_TEST':'YOUTUBE_FAMILY_AUTO_SWITCH_PRODUCTION');
      }finally{familySelecting=false;}
      if(binding.stock!==stockId)return switchAccount(binding.stock,binding.key);
      startFamilyTab(Boolean(requested),true);return true;
    }catch(error){console.warn('YOUTUBE_FAMILY_AUTO_SWITCH_RETRY');return false;}
    finally{familyRouting=false;}
  }

  // The gateway watches for approved work even while its Chrome worker is stopped.
  // One browser worker at a time. Real YouTube jobs receive priority;
  // Crunchyroll executes one command then yields at the result boundary.
  async function wakeForCommand() {
    if(privateLab)return;
    if(!runnerFenceReady){
      if(runnerFenceChecking||switching||shuttingDown||desktop()!=='DESKTOP_RUNNING')return;
      runnerFenceChecking=true;
      try{
        const reply=await nextQueuedStock(deploymentCutoff,false,true);
        if(Number.isSafeInteger(reply?.deploymentCutoff)&&reply.deploymentCutoff>=deploymentCutoff){
          runnerFenceReady=true;console.log('RUNNER_DEPLOYMENT_FENCE_READY');
        }
      }catch(e){console.warn('RUNNER_DEPLOYMENT_FENCE_RETRY',e.code||e.name);}
      finally{runnerFenceChecking=false;}
      if(!runnerFenceReady)return;
    }
    // A running profile job can pause for security approval during re-login.
    // Dispatch only its login response here and retain the ordinary busy guards.
    if (!checkingQueue && (!resetHold||resetLoginId||exclusiveMode==='crunchyroll'&&exclusiveRun) && !modeChanging && canRefreshSignIn() &&
        ((worker && queueHadJob) || (exclusiveMode === 'crunchyroll' && exclusiveRun) || (resetHold&&resetLoginId))) {
      checkingQueue = true;
      try {
        const generation = stopGeneration;
        const next = await nextQueuedStock(0);
        if (generation === stopGeneration && next?.stockId === stockId && next.key && stockForKey(next.key) === stockId &&
            next.login?.id && ['approved', 'retry'].includes(next.login.action) && resumeLogin(next.login.action)) {
          handledLogin = next.login.id;
        }
      } catch { /* existing polling retries without changing the active job */ }
      finally { checkingQueue = false; }
      return;
    }
    // A reset never dispatches old jobs. A fresh explicit admin login can
    // bootstrap one verified account without opening the manual dashboard.
    if(resetHold||exclusiveMode==='crunchyroll'&&!exclusiveRun){
      if(checkingQueue||modeChanging||familySelecting||familyRouting||switching||shuttingDown||stoppingWorker||worker||familyWorker||familyBusy||pendingFamilySetup||pendingLogin||desktop()!=='DESKTOP_RUNNING'||!storageReady()||adminViewerSockets.size||scopedViewerSockets.size||(exclusiveMode&&exclusiveMode!=='crunchyroll'))return;
      checkingQueue=true;
      try{
        const generation=stopGeneration;
        const next=await nextQueuedStock(Math.max(resetAt,deploymentCutoff,Date.now()-600000),true);
        if(generation!==stopGeneration||(exclusiveMode&&exclusiveMode!=='crunchyroll')||modeChanging||switching||shuttingDown||worker||familyWorker||pendingLogin||adminViewerSockets.size||scopedViewerSockets.size)return;
        const login=next?.login;
        if(!login||login.explicit!==true||login.action!=='prepare'||typeof login.id!=='string'||login.id===resetLoginId||
          !Number.isSafeInteger(login.at)||login.at<=resetAt||Date.now()-login.at>600000||typeof next.key!=='string'||workerIdentity(next.key)?.stockId!==next.stockId)return;
        if(exclusiveMode==='crunchyroll'){fs.rmSync(exclusiveFile,{force:true});exclusiveMode='';exclusiveRun=false;}
        if(next.stockId!==stockId){if(switchAccount(next.stockId,next.key))console.log('CR_RESET_LOGIN_SWITCH',next.stockId);return;}
        if(!await keyWorks(next.key,stockId))return;
        if(generation!==stopGeneration||exclusiveMode||modeChanging||switching||shuttingDown||worker||familyWorker||pendingLogin||adminViewerSockets.size||scopedViewerSockets.size)return;
        resetLoginId=login.id;
        fs.rmSync(pausedFile,{force:true});paused=false;
        writePrivateFile(selectedCrFile,'1\n');
        console.log('CR_RESET_LOGIN_BOOTSTRAP',stockId,'source=explicit-crlink');
        rememberKey(next.key);
      }catch(e){console.warn('CR_RESET_LOGIN_BOOTSTRAP_FAILED',e.code||e.name);}
      finally{checkingQueue=false;}
      return;
    }
    if(resetHold||exclusiveMode||modeChanging||familySelecting||familyRouting||checkingQueue||
       switching||shuttingDown||stoppingWorker||desktop()!=='DESKTOP_RUNNING'||!storageReady())return;
    checkingQueue=true;
    try{
      const canRetire=()=>!worker&&!familyWorker&&!familyBusy&&!crDisplayJob&&!familyDisplayJob&&!resetHold&&!exclusiveMode&&!modeChanging&&!switching&&!shuttingDown&&!familySelecting&&!familyRouting&&!pendingLogin&&!familyWindowOpen()&&!priorityActive()&&!adminViewerSockets.size&&!liveViewerSockets.size&&!scopedViewerSockets.size;
      if(retireCrPending&&canRetire()){
        try{
          const result=await retireCrunchyrollTabs(chromeDebugPort,{canRetire});
          if(!result.deferred){retireCrPending=false;console.log('CR_IDLE_TABS_RETIRED',result.closed);}
          if(!result.deferred&&canRetire()&&reclaimStorage&&Date.now()-lastCleanup>=60000){
            lastCleanup=Date.now();const before=storage();reclaimStorage();const after=storage();
            if(before&&after)console.log('CHROME_IDLE_CACHE_CLEANUP',before.freeMiB,after.freeMiB,after.totalMiB);
          }
        }catch(e){retireCrPending=false;console.warn('CR_IDLE_TAB_CLEANUP_FAILED',e.code||e.name);}
      }
      if(await routeFamilyManager())return;
      if(exclusiveMode||modeChanging||familySelecting||familyRouting||switching||shuttingDown)return;
      if(familyWindowOpen()){
        if(!worker&&!familyWorker&&familyBinding()?.stock===stockId)startFamilyTab(true,false);
        return;
      }
      if(familyBusy||(worker&&queueHadJob))return;
      const pauseTime=paused?Math.floor(fs.statSync(pausedFile).mtimeMs):0;
      const generation=stopGeneration;
      const next=await nextQueuedStock(pauseTime);
      if(exclusiveMode||modeChanging||generation!==stopGeneration||familyWindowOpen()||familySelecting||familyBusy||familyRouting||switching||shuttingDown||stoppingWorker)return;
      if(!next?.key){
        // Stay warm for the current verified YouTube account when no CR
        // command is available. Never open a second worker concurrently.
        const binding=familyBinding();
        if(!worker&&!familyWorker&&binding?.stock===stockId&&verifiedFamilyBindings().includes(familyManager))startFamilyTab();
        return;
      }
      if(stockForKey(next.key)!==next.stockId||worker&&queueHadJob)return;
      if(familyWorker){
        const child=familyWorker;
        let timer;const closed=new Promise(resolve=>child.once('close',()=>resolve(true)));
        const timeout=new Promise(resolve=>{timer=setTimeout(()=>resolve(false),30000);});
        familyMessage('drain');
        const done=await Promise.race([closed,timeout]);clearTimeout(timer);
        if(!done||familyWorker||exclusiveMode||modeChanging||generation!==stopGeneration||switching||shuttingDown||familySelecting||familyBusy)return;
        // Recheck YouTube before claiming a CR command after the safe drain.
        familyRouteCheckAt=0;
        if(await routeFamilyManager())return;
        if(exclusiveMode||modeChanging||generation!==stopGeneration||switching||shuttingDown||familyWorker)return;
      }
      if(next.stockId!==stockId){
        if(switchAccount(next.stockId,next.key))console.log('QUEUE_SWITCHED_STOCK',next.stockId);
        return;
      }
      if(worker){
        if(next.login?.id&&(status==='BROWSER_WORKER_READY'||canRefreshSignIn()||waitingForProfile())){
          if(['approved','retry'].includes(next.login.action))resumeLogin(next.login.action);
          handledLogin=next.login.id;
        }
        return;
      }
      if(!paused&&restart)return;
      fs.rmSync(pausedFile,{force:true});paused=false;
      console.log('RUNNER_PRIORITY_CRUNCHYROLL_TURN',stockId,'source='+(next.login?.action||'queued-job-or-scan'));
      rememberKey(next.key);
    }catch(error){if(error.code!=='ENOENT')console.warn('Queue wake check failed:',error.code||error.name);}
    finally{checkingQueue=false;}
  }
  // Observe separately from queue dispatch. Never restart a busy worker, login,
  // attached viewer, or manual/exclusive session. Persist cooldown across deploys.
  const memoryTimer=setInterval(()=>{
    if(privateLab)return; // no automatic low-memory restart in normal desktop mode
    try{
      const mem=memoryPressure(fs.readFileSync);
      const idle=desktop()==='DESKTOP_RUNNING'&&!resetBlockReason()&&!checkingQueue&&!familyRouting&&!pendingLogin&&!restart&&!adminViewerSockets.size&&!liveViewerSockets.size&&!scopedViewerSockets.size&&!worker&&(!familyWorker||familyStatus==='WORKER_READY')&&!crDisplayJob&&!familyDisplayJob;
      if(!idleMemoryGuard({now:Date.now(),pressure:mem?.percent,idle,lastRestart:lastMemoryReset}))return;
      lastMemoryReset=Date.now();
      writePrivateFile(memoryResetStamp,String(lastMemoryReset));
      if(resetDesktopTabs(false))console.log('IDLE_MEMORY_RESTART',Math.round(mem.percent));
    }catch(error){console.warn('IDLE_MEMORY_GUARD_FAILED',error.code||error.name);}
  },15000);
  memoryTimer.unref();
  const wakeTimer = setInterval(wakeForCommand, 5000);
  wakeTimer.unref();

  server.listen(port, '0.0.0.0', () => {
    console.log('Protected Chrome dashboard is listening');
    try {
      if (fs.existsSync(selectionFile)) {
        const [selected, transferredKey] = fs.readFileSync(selectionFile, 'utf8').split('\n');
        if (selected === stockId && transferredKey && stockForKey(transferredKey) === stockId) {
          writePrivateFile(keyFile, transferredKey);
          writePrivateFile(selectedCrFile,'1\n');
          fs.rmSync(pausedFile, { force: true });
          paused = false;
          writePrivateFile(selectionFile, privateLab ? stockId+'\n'+transferredKey+'\n' : stockId+'\n');
        }
      }
      if (!paused) status = privateLab?'STOPPED':'WAITING_FOR_TELEGRAM_JOB';
      void wakeForCommand();
    } catch (error) {
      status = 'WORKER_KEY_CHECK_FAILED';
      console.error('Worker account could not be restored:', error.code);
    }
  });
  server.on('close', () => { clearInterval(wakeTimer); clearTimeout(restart); worker?.kill('SIGTERM'); familyWorker?.kill('SIGTERM'); proxy.close(); });
  server.drainWorker = () => {
    shuttingDown = true;
    if(labScanChild)labScanChild.kill('SIGTERM');
    clearTimeout(restart);
    stoppingWorker = Boolean(worker?.connected);
    return Promise.all([worker, familyWorker].filter(child => child?.connected).map(child => new Promise(resolve => {
      child.once('close', resolve);
      child.send('drain', error => { if (error) resolve(); });
    })));
  };
  return server;
}

module.exports = { startGateway, keyWorks };

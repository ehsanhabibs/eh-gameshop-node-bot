'use strict';

const path = require('node:path');
const fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const {pruneIdleTabs}=require('../hosted-worker/idle-tabs');
const {attemptGoogleSignIn,openGoogleAccountEntry}=require('../hosted-worker/google-login');
const { setTimeout: delay } = require('node:timers/promises');

const familyUrl = 'https://myaccount.google.com/family/details?hl=en';
const google = 'https://myaccount.google.com';
const families = 'https://families.google.com';
const auth = 'https://accounts.google.com';

function trustedFamilyPage(page) {
  const url = new URL(page.url());
  return [google, families].includes(url.origin);
}

function familyPath(url){return url.pathname.replace(/^\/u\/\d+(?=\/)/,'');}
function isFamilyOverview(page){
 const url=new URL(page.url());
 return url.origin===google&&familyPath(url).replace(/\/$/,'')==='/family/details';
}
function isFamilyTab(page){
 const url=new URL(page.url());
 if(trustedFamilyPage(page))return /^\/famil(?:y|ies)(?:\/|$)/.test(familyPath(url));
 if(url.origin!==auth)return false;
 return [url.searchParams.get('continue'),url.searchParams.get('followup')].some(target=>{
   try{const next=new URL(target);return next.origin===google&&/^\/family(?:\/|$)/.test(familyPath(next));}catch{return false;}
 });
}
function familyOverviewUrl(page){
 const current=new URL(page.url()),next=new URL(familyUrl);
 if(current.origin!==google)return next.href;
 const prefix=current.pathname.match(/^\/u\/\d+(?=\/)/)?.[0];
 if(prefix)next.pathname=prefix+'/family/details';
 if(current.searchParams.has('authuser'))next.searchParams.set('authuser',current.searchParams.get('authuser'));
 return next.href;
}
async function findVerifiedFamilyTab(pages,manager){
 for(const page of [...pages.filter(p=>{try{return isFamilyOverview(p)}catch{return false}}),...pages.filter(p=>{try{return !isFamilyOverview(p)}catch{return false}})]){
   try{if(!page.isClosed()&&isFamilyTab(page)&&trustedFamilyPage(page)&&await verifyManager(page,manager))return page;}catch{}
 }
 return null;
}
// Google sometimes ignores an email authuser hint when several Gmail
// sessions are present. Probe only ordinary first-party Family overview
// routes, in a dedicated tab, and adopt nothing without exact visible identity.
// No sign-out, cookie extraction, or mutation of any other account.
async function restoreIndexedFamilyTab(context,manager,{sleep=delay,trace=()=>{},max=8}={}){
  const probe=await context.newPage();
  let keep=false;
  try{
    for(let i=0;i<Math.min(8,Math.max(0,max));i++){
      const url=new URL(familyUrl);url.pathname='/u/'+i+'/family/details';url.searchParams.set('authuser',String(i));
      await probe.goto(url.href,{waitUntil:'domcontentloaded',timeout:8000});
      // A redirect to Google authentication is not an existing account.
      // Never interact with security or authentication on this probe.
      if(!trustedFamilyPage(probe)){trace('YOUTUBE_FAMILY_INDEXED_SWITCH_AUTH_REQUIRED');break;}
      if(!isFamilyOverview(probe))break;
      for(let n=0;n<5;n++){
        if(await verifyManager(probe,manager).catch(()=>false)){
          keep=true;trace('YOUTUBE_FAMILY_INDEXED_SWITCH_VERIFIED');return probe;
        }
        await sleep(250);
      }
    }
    trace('YOUTUBE_FAMILY_INDEXED_SWITCH_NOT_FOUND');
    return null;
  }catch{trace('YOUTUBE_FAMILY_INDEXED_SWITCH_UNAVAILABLE');return null;}
  finally{if(!keep)await probe.close().catch(()=>{});}
}
// Close only verified duplicate overview tabs for the current manager.
// Never close a login page, another manager's session or a Crunchyroll tab.
async function pruneDuplicateFamilyTabs(context,keep,manager){
  if(!isFamilyOverview(keep)||!await verifyManager(keep,manager))return 0;
  let closed=0;
  for(const tab of context.pages()){
    if(tab===keep)continue;
    try{
      if(tab.isClosed()||!isFamilyOverview(tab)||!await verifyManager(tab,manager))continue;
      if(await tab.getByRole('dialog').or(tab.getByRole('alertdialog')).filter({visible:true}).count())continue;
      await tab.close({runBeforeUnload:false});closed++;
    }catch{}
  }
  return closed;
}
const failure = (reason, outcome = 'failed') => ({ outcome, reason });

async function verifyManager(page, manager) {
  if (!trustedFamilyPage(page)) return false;
  const account = page.locator('[aria-label^="Google Account:" i], [aria-label^="Google Account (" i]').filter({ visible: true });
  if (await account.count() !== 1) return false;
  const label = await account.getAttribute('aria-label');
  const emails = label?.toLowerCase().match(/[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/g);
  return emails?.length === 1 && emails[0] === manager;
}

// The send confirmation is already verified; dismissing it is best-effort only.
async function dismissInviteConfirmation(page, success, manager) {
  try {
    const gotIt = page.getByRole('button', { name: /^got it$/i }).filter({ visible: true });
    await gotIt.first().waitFor({ timeout: 3000 });
    if (!trustedFamilyPage(page) || await gotIt.count() !== 1 || !await gotIt.isEnabled()) {
      throw Error('CONFIRMATION_BUTTON_UNAVAILABLE');
    }
    await gotIt.click({ timeout: 3000 });
    await success.first().waitFor({ state: 'hidden', timeout: 3000 });
    if (trustedFamilyPage(page)) return;
  } catch {
    // Never retry Send just because the confirmation could not be dismissed.
  }
  try {
    if (trustedFamilyPage(page)) {
      if(!await verifyManager(page,manager))return;
      await page.goto(familyOverviewUrl(page), { waitUntil: 'domcontentloaded', timeout: 5000 });
      return;
    }
  } catch {}
  console.warn('YOUTUBE_FAMILY_CONFIRMATION_DISMISS_FAILED');
}

// Wait for Google to validate the exact recipient. Ignore hidden Send controls.
// Trial clicks never dispatch the action. The actual send is attempted only once.
async function waitForInviteSend(page,recipient,inputs,suggestion,selected,{timeout=10000,sleep=delay,clock=Date.now}={}){
  const deadline=clock()+timeout;
  const controls=page.getByRole('button',{name:/^send(?: (?:invite|invitation|invitations))?$/i}).filter({visible:true});
  let reason='UNAVAILABLE';
  // Google may display the selected recipient chip AND the same checked
  // dropdown row at once. An open dropdown is not a reason to reject Send.
  // Exclude option/listbox text when looking for independent chip evidence.
  async function recipientState(){
    const count=await inputs.count();
    if(count>1)return 'AMBIGUOUS';
    let typed=false;
    if(count===1){
      let value;
      try{value=await inputs.inputValue({timeout:700});}catch{return 'WAIT';}
      if(value&&value.trim().toLowerCase()!==recipient)return 'CHANGED';
      typed=value.trim().toLowerCase()===recipient;
    }
    const exact=page.getByText(recipient,{exact:true}).filter({visible:true});
    const chips=exact.locator('xpath=self::*[not(ancestor-or-self::*[@role="option" or @role="listbox"])]');
    if(await chips.count()===1)return 'CHIP';
    const options=await suggestion.count();
    if(options===1){
      const checked=await suggestion.getAttribute('aria-selected',{timeout:700}).catch(()=>null);
      const check=await suggestion.getAttribute('aria-checked',{timeout:700}).catch(()=>null);
      if(checked==='true'||check==='true')return 'CHECKED';
    }
    if(selected&&options===0)return 'SELECTED';
    return typed?'TYPED':'WAIT';
  }
  const confirmed=state=>['CHIP','CHECKED','SELECTED'].includes(state);
  do{
    if(!trustedFamilyPage(page)){console.warn('YOUTUBE_FAMILY_SEND_ORIGIN_CHANGED');return null;}
    const options=await suggestion.count();
    let state=await recipientState();
    if(options>1&&state!=='CHIP'){reason='RECIPIENT_OPTION_AMBIGUOUS';}
    else{
      if(!selected&&options===1&&state==='TYPED'){
        try{await suggestion.click({timeout:2000});selected=true;state=await recipientState();}
        catch{state='WAIT';}
      }
      if(!confirmed(state)&&state!=='TYPED')reason='RECIPIENT_'+state;
      else if(!confirmed(state)&&await suggestion.count()!==0)reason='RECIPIENT_OPTION_PENDING';
      else{
        const count=await controls.count();
        if(count!==1)reason=count===0?'MISSING':'AMBIGUOUS';
        else if(!await controls.isEnabled())reason='DISABLED';
        else{
          try{
            await controls.click({trial:true,timeout:Math.max(100,Math.min(1000,deadline-clock()))});
            const after=await recipientState(),remaining=await suggestion.count();
            if(trustedFamilyPage(page)&&await controls.count()===1&&await controls.isEnabled()&&(after==='CHIP'||remaining<=1)&&
              (confirmed(after)||(after==='TYPED'&&remaining===0))){
              console.log('YOUTUBE_FAMILY_SEND_READY');return controls;
            }
            reason='CHANGED';
          }catch{reason='NOT_ACTIONABLE';}
        }
      }
    }
    if(clock()>=deadline)break;
    await sleep(250);
  }while(clock()<deadline);
  console.warn('YOUTUBE_FAMILY_SEND_'+reason);
  return null;
}

function inspectInviteFormDom(send, recipient){
  const visible=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none'&&!e.closest('[aria-hidden="true"],[hidden]');};
  const inputSelector='input[type=email], input[placeholder*="email" i], input[aria-label*="email" i]';
  let scope=send.closest('main,[role="main"],form');
  if(!scope){for(let el=send.parentElement;el&&el!==document.body;el=el.parentElement){if([...el.querySelectorAll(inputSelector)].some(visible)){scope=el;break;}}}
  if(!scope||!visible(scope))return {scope:false};
  const addresses=v=>String(v||'').toLowerCase().match(/[a-z0-9.!#$%&'*+/=?^_\x60{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/g)||[];
  const all=new Set();
  const inputs=[...scope.querySelectorAll(inputSelector)].filter(visible);
  for(const input of inputs)for(const email of addresses(input.value))all.add(email);
  for(const element of scope.querySelectorAll('[aria-label],[title]'))if(visible(element))for(const email of addresses((element.getAttribute('aria-label')||'')+' '+(element.getAttribute('title')||'')))all.add(email);
  const inputSafe=inputs.length<=1&&inputs.every(input=>!input.value.trim()||input.value.trim().toLowerCase()===recipient);
  const typed=inputs.some(input=>input.value.trim().toLowerCase()===recipient);
  const options=[...scope.querySelectorAll('[role="option"]')].filter(visible);
  const selectedOptions=new Set(options.filter(el=>el.getAttribute('aria-selected')==='true'||el.getAttribute('aria-checked')==='true'));
  let checked=[...selectedOptions].some(el=>addresses(el.getAttribute('aria-label')).includes(recipient));
  const walker=document.createTreeWalker(scope,NodeFilter.SHOW_TEXT);
  let node,independent=false;
  while(node=walker.nextNode()){const el=node.parentElement;if(!el||!visible(el))continue;const found=addresses(node.nodeValue);for(const email of found)all.add(email);if(found.includes(recipient)){if(!el.closest('[role="option"],[role="listbox"]'))independent=true;for(let p=el;p&&p!==scope;p=p.parentElement)if(selectedOptions.has(p))checked=true;}}
  const wrong=[...all].filter(email=>email!==recipient).length;
  return {scope:true,inputCount:inputs.length,inputSafe,typed,checked,independent,target:all.has(recipient),otherAddresses:wrong,optionCount:options.length};
}
function safeInviteForm(state,exactSelection=false){
  // Google can clear the typed input after an exact option click without exposing
  // aria-selected. Accept that transition only with one exact remaining option,
  // no other address, and a witnessed successful click in this same invite.
  return Boolean(state?.scope&&state.inputSafe&&state.target&&state.otherAddresses===0&&(state.typed||state.checked||state.independent||(exactSelection&&state.inputCount===1&&state.optionCount===1)));
}
async function waitForScopedInviteSend(page,recipient,suggestion,{timeout=12000,sleep=delay,clock=Date.now,allowSelect=true,selectionProof={clicked:false}}={}){
  const deadline=clock()+timeout;
  const controls=page.getByRole('button',{name:/^send(?: (?:invite|invitation|invitations))?$/i}).filter({visible:true});
  let selectionAttempted=false,diagnostic={reason:'UNAVAILABLE'};
  do{
    if(!trustedFamilyPage(page))return null;
    const count=await controls.count();
    diagnostic={reason:'SEND_CONTROL_COUNT',sendCount:count};
    if(count===1){
      try{
        const state=await controls.evaluate(inspectInviteFormDom,recipient,{timeout:1000});
        const enabled=await controls.isEnabled({timeout:1000});
        diagnostic={reason:'RECIPIENT_OR_ACTION_NOT_READY',...state,enabled};
        // An enabled Send with a verified single distinct address takes precedence
        // over option counts. Never toggle a recipient merely because a dropdown is open.
        const exactSelected=selectionProof.clicked===true&&await suggestion.count()===1;
        if(safeInviteForm(state,exactSelected)&&enabled){
          await controls.click({trial:true,timeout:Math.max(100,Math.min(1000,deadline-clock()))});
          const after=await controls.evaluate(inspectInviteFormDom,recipient,{timeout:1000});
          if(trustedFamilyPage(page)&&await controls.count()===1&&await controls.isEnabled({timeout:1000})&&safeInviteForm(after,selectionProof.clicked===true&&await suggestion.count()===1)){
            console.log('YOUTUBE_FAMILY_SCOPED_SEND_READY '+JSON.stringify(after));return controls;
          }
        }else if(allowSelect&&!selectionAttempted&&safeInviteForm(state)&&state.typed&&!state.checked&&!state.independent&&!enabled&&await suggestion.count()===1){
          // Only select an exact unselected option once, if Send is disabled.
          // An exception must not cause another potentially toggling click.
          selectionAttempted=true;
          await suggestion.click({timeout:2000});
          selectionProof.clicked=true;
          console.log('YOUTUBE_FAMILY_EXACT_OPTION_SELECTED');
        }
      }catch(error){diagnostic.reason='FORM_READ_OR_ACTIONABILITY_FAILED';}
    }
    if(clock()>=deadline)break;
    await sleep(250);
  }while(clock()<deadline);
  console.warn('YOUTUBE_FAMILY_SCOPED_SEND_BLOCKED '+JSON.stringify(diagnostic));
  return null;
}

// Keep explicit provider/security restrictions distinct from transient or
// unknown results. Logs contain reason codes, never Google page text or addresses.
function classifyInviteSendProblem(text,url=''){
  const value=String(text||'');
  let identityPage=false;try{identityPage=new URL(url).origin===auth;}catch{}
  if(identityPage||/verify (?:it.s you|your identity)|confirm your identity|sign in again|security (?:check|challenge)/i.test(value))return 'GOOGLE_SEND_IDENTITY_CHECK';
  if(/not eligible|different (?:country|region|household)|same (?:country|household|address)|country or region|family group (?:is full|has reached|limit)|too many (?:invites|invitations|requests)|(?:12|twelve) months|can.t join (?:this|a) family/i.test(value))return 'GOOGLE_SEND_ELIGIBILITY_OR_CAPACITY';
  if(/already (?:a |in |part of )?(?:family|member)|already invited/i.test(value))return 'RECIPIENT_ALREADY_LISTED';
  if(/couldn.t send|unable to send|can.t send|failed to send|try again/i.test(value))return 'GOOGLE_SEND_ERROR';
  return 'GOOGLE_SEND_CONFIRMATION_UNKNOWN';
}
async function invite(page, manager, recipient, onReady=async()=>{}) {
  let sentAttempt = false;
  let before=null;
  try {
    if (!await verifyManager(page, manager)) return failure('MANAGER_NOT_VERIFIED');
    const exactEmail = () => page.getByText(recipient, { exact: true }).filter({ visible: true });
    if (await exactEmail().count()) return failure('RECIPIENT_ALREADY_LISTED', 'review');
    before=await readFamilyCapacity(page,manager);
    if(before)before={...before,overviewUrl:familyOverviewUrl(page)};

    const inviteName = /^(?:[+＋]\s*)?(?:send invitations?(?:\s*\(\d+\s+left\))?|invite (?:a new member|family member(?:s)?|someone)|add family member)$/i;
    const byRole = page.getByRole('button', { name: inviteName }).or(page.getByRole('link', { name: inviteName }))
      .filter({ visible: true });
    const byText = page.getByText(inviteName).filter({ visible: true });
    await byRole.or(byText).first().waitFor({ timeout: 8000 }).catch(error => {
      if (error.name !== 'TimeoutError') throw error;
    });
    const [roleCount, textCount] = await Promise.all([byRole.count(), byText.count()]);
    const invite = roleCount === 1 ? byRole : textCount === 1 ? byText : null;
    const control = invite?.locator('xpath=ancestor-or-self::*[self::button or self::a or @role="button" or @role="link" or @aria-disabled][1]');
    const disabled = control && await control.count() === 1 && !await control.isEnabled();
    if (!invite || disabled) {
      console.warn('YOUTUBE_FAMILY_INVITE_CONTROL', `role=${roleCount}`, `text=${textCount}`, `disabled=${Boolean(disabled)}`);
      return failure('GOOGLE_INVITE_UNAVAILABLE');
    }
    await invite.click();
    if (!trustedFamilyPage(page)) return failure('GOOGLE_APPROVAL_REQUIRED');
    const inputs = page.locator('input[type=email], input[placeholder*="email" i], input[aria-label*="email" i]').filter({ visible: true });
    await inputs.first().waitFor({ timeout: 10000 });
    if (await inputs.count() !== 1) return failure('GOOGLE_EMAIL_FIELD_AMBIGUOUS');
    await inputs.fill(recipient);
    const suggestion = page.getByRole('option').filter({
      has: page.getByText(recipient, { exact: true })
    }).filter({ visible: true }).locator('xpath=self::*[not(descendant::*[@role="option"])]');
    const selectionProof={clicked:false};
    let send=await waitForScopedInviteSend(page,recipient,suggestion,{selectionProof});
    if(!send)return failure('GOOGLE_SEND_NOT_READY');
    // The verified button is ready, now report the real send stage.
    await onReady();
    const actionable=async()=>trustedFamilyPage(page)&&await send.count()===1&&await send.isEnabled()&&safeInviteForm(await send.evaluate(inspectInviteFormDom,recipient,{timeout:1000}),selectionProof.clicked===true&&await suggestion.count()===1);
    if(!await actionable()){
      // The network progress callback can outlive a Google form render.
      // Reacquire a single actionable Send without clicking/toggling the recipient again.
      send=await waitForScopedInviteSend(page,recipient,suggestion,{timeout:5000,allowSelect:false,selectionProof});
      if(!send||!await actionable())return failure('GOOGLE_SEND_NOT_READY');
    }
    sentAttempt = true;
    console.log('YOUTUBE_FAMILY_SEND_CLICK_START');
    await send.click({timeout:5000});
    console.log('YOUTUBE_FAMILY_SEND_CLICK_RETURNED');
    const success = page.getByText(/^(?:(?:the |your )?invitations? (?:has been |have been )?sent(?: to .+)?|you(?:'ve| have) sent an invitation)[.!]?$/i).filter({ visible: true });
    await success.first().waitFor({ timeout: 12000 });
    console.log('YOUTUBE_FAMILY_SEND_CONFIRMATION_VISIBLE');
    if (!trustedFamilyPage(page)) return failure(classifyInviteSendProblem('',page.url()), 'review');
    await dismissInviteConfirmation(page, success, manager);
    return { outcome: 'sent' };
  } catch(error) {
    if(sentAttempt){
      console.log('YOUTUBE_FAMILY_INVITE_CONFIRMATION_MISSING');
      console.log('YOUTUBE_FAMILY_SEND_'+(error?.name==='TimeoutError'?'TIMEOUT':'BROWSER_ERROR'));
      const text=await page.locator('main,[role="main"],[role="dialog"],[role="alert"]').filter({visible:true}).allInnerTexts().then(a=>a.join('\n')).catch(()=>'');
      const reason=classifyInviteSendProblem(text,page.url());
      console.log('YOUTUBE_FAMILY_SEND_OBSERVED_'+reason);
      // Do not navigate away from an identity or eligibility prompt to retry.
      if(!['GOOGLE_SEND_IDENTITY_CHECK','GOOGLE_SEND_ELIGIBILITY_OR_CAPACITY'].includes(reason)&&await verifySentInvitation(page,manager,recipient,before)){console.log('YOUTUBE_FAMILY_INVITE_OVERVIEW_CONFIRMED');return {outcome:'sent'};}
      return failure(reason,'review');
    }
    return sentAttempt ? failure('RESULT_UNKNOWN', 'review') : failure('GOOGLE_PAGE_UNAVAILABLE');
  }
}

// Only explicit cancellation messages count as success. A question or a generic
// "Done" button is not proof of cancellation.
const cancellationSuccessName = /^(?:(?:the |your )?invitation(?: to [^\r\n?!]+?)? (?:has been |was )?cancell?ed(?: successfully)?|(?:you(?:'ve| have) |you )cancell?ed (?:the |your |an )?invitation(?: to [^\r\n?!]+)?)[.!]?$/i;
const cancellationConfirmName = /^(?:yes,?\s*)?cancel (?:the )?invit(?:e|ation)$|^yes,?\s*cancel$/i;
function safeCancellationPrompt(prompt, recipient, manager) {
  const value = String(prompt || '').toLowerCase();
  if (!/invit(?:e|ation)/i.test(value) || !/cancel/i.test(value) ||
      /remove (?:a |the )?(?:family )?member|delete (?:the |your )?family group/i.test(value)) return false;
  const emails = value.match(/[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/g) || [];
  return !emails.some(email => email !== recipient && email !== manager);
}
const cancellationQuestion = /^cancel (?:the )?invitation\?$/i;
function safeYesCancellationPrompt(prompt, recipient, manager) {
  const lines = String(prompt || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  // The observed Google confirmation reads "Cancel invitation?" with No / Yes.
  // A generic Yes must never authorize an unrelated Google dialog.
  return lines.filter(s => cancellationQuestion.test(s)).length === 1 &&
    safeCancellationPrompt(prompt, recipient, manager);
}
function cancellationConfirmation(scope) {
  const role = scope.getByRole('button', { name: cancellationConfirmName }).filter({ visible: true });
  // Google may give the button a different accessible name from its visible label.
  // Match only an actual button, not the dialog heading or a generic Cancel button.
  const text = scope.getByText(cancellationConfirmName).filter({ visible: true })
    .locator('xpath=ancestor-or-self::*[self::button or @role="button"][1]').filter({ visible: true });
  const yesDialog = scope.filter({ has: scope.page().getByText(cancellationQuestion, { exact: true }).filter({ visible: true }) });
  const yes = yesDialog.getByRole('button', { name: /^yes$/i }).filter({ visible: true });
  const yesText = yesDialog.getByText(/^yes$/i).filter({ visible: true })
    .locator('xpath=ancestor-or-self::*[self::button or @role="button"][1]').filter({ visible: true });
  return { role, text, yes, yesText };
}
// A missing email alone is not proof: the list may be loading, the manager
// may have changed, or the recipient may have accepted. Require an explicit
// one-slot increase on the same verified Family overview as well.
const familySlotLabel = /^(?:[+＋]\s*)?send invitations?\s*\(([1-5])\s+left\)$/i;
function availableFamilySlots(labels) {
  const values = [...new Set(labels.map(label => String(label).trim().match(familySlotLabel)?.[1]).filter(Boolean))];
  return values.length === 1 ? Number(values[0]) : null;
}
function cancellationListProof(before, after) {
  return Boolean(before?.verified && after?.verified && before.recipientCount === 1 &&
    after.recipientCount === 0 && Number.isInteger(before.slots) &&
    before.slots >= 1 && before.slots < 5 && after.slots === before.slots + 1);
}
async function familyOverviewSnapshot(page, manager, recipient) {
  try {
    const url = new URL(page.url());
    if (!isFamilyOverview(page) ||
        !await verifyManager(page, manager)) return null;
    const main = page.locator('main, [role="main"]').filter({ visible: true });
    if (await main.count() !== 1) return null;
    const marker = main.getByText(/^family manager$/i, { exact: true }).filter({ visible: true });
    const labels = main.getByText(familySlotLabel).filter({ visible: true });
    await marker.first().waitFor({ timeout: 5000 });
    await labels.first().waitFor({ timeout: 5000 });
    if (await page.getByRole('dialog').or(page.getByRole('alertdialog')).filter({ visible: true }).count()) return null;
    const slots = availableFamilySlots(await labels.allInnerTexts());
    if (slots === null || !await verifyManager(page, manager)) return null;
    const recipientCount = await main.getByText(recipient, { exact: true }).filter({ visible: true }).count();
    return { verified: true, slots, recipientCount, overviewUrl: familyOverviewUrl(page) };
  } catch { return null; }
}
// Read explicit Google slot count and visible email identities only from
// the verified Family overview. No inference from missing buttons or cards.
// Observe only boolean UI safety and last interaction time, never typed values.
function manualHoldActive(file,read=fs.readFileSync,now=Date.now()){
 if(!file)return false;
 try{const value=String(read(file,'utf8')).trim();return value.startsWith('smart:')||Number(value)>now}catch{return false}
}
async function manualFamilySafe(context,manager){
 try{
  const visible=[];
  for(const p of context.pages()){
   if(p.isClosed())continue;
   const active=await p.evaluate(()=>document.visibilityState==='visible').catch(()=>null);
   if(active===null)return false;
   if(active)visible.push(p);
  }
  if(visible.length!==1)return false;
  const p=visible[0];
  if(!isFamilyOverview(p)||!await verifyManager(p,manager))return false;
  return await p.evaluate(()=>{
   const visible=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.display!=='none'&&s.visibility!=='hidden'&&!e.closest('[hidden],[aria-hidden="true"]')};
   if(!window.__ehFamilyGuard){
    const state={last:Date.now()};window.__ehFamilyGuard=state;
    for(const type of ['pointerdown','keydown','input','change','submit'])document.addEventListener(type,e=>{if(e.isTrusted)state.last=Date.now()},{capture:true,passive:true});
   }
   if(document.readyState!=='complete'||Date.now()-window.__ehFamilyGuard.last<2500)return false;
   if([...document.querySelectorAll('dialog,[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],input:not([type="hidden"]),textarea,[contenteditable="true"],iframe')].some(visible))return false;
   return true;
  });
 }catch{return false}
}
async function readFamilyCapacity(page,manager){
  try{
    if(!isFamilyOverview(page)||!await verifyManager(page,manager))return null;
    const main=page.locator('main, [role="main"]').filter({visible:true});
    if(await main.count()!==1)return null;
    if(await main.getByText(/^family manager$/i,{exact:true}).filter({visible:true}).count()!==1)return null;
    if(await page.getByRole('dialog').or(page.getByRole('alertdialog')).filter({visible:true}).count())return null;
    const pattern=/^(?:[+＋]\s*)?send invitations?\s*\(([0-5])\s+left\)$/i;
    const labels=await main.getByText(pattern).filter({visible:true}).allInnerTexts();
    const slots=[...new Set(labels.map(label=>String(label).trim().match(pattern)?.[1]).filter(v=>v!==undefined))];
    if(slots.length!==1)return null;
    const emails=[...new Set((await main.innerText()).toLowerCase().match(/[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/g)||[])];
    if(emails.length>12||!await verifyManager(page,manager))return null;
    return {free:Number(slots[0]),emails};
  }catch{return null;}
}
function inspectFamilyOverviewDom(main,manager){
  const visible=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none'&&!e.closest('[aria-hidden="true"],[hidden]');};
  const addresses=v=>[...new Set((String(v||'').toLowerCase().match(/[a-z0-9.!#$%&'*+/=?^_\x60{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/g)||[]))];
  const list=addresses(main.innerText).filter(e=>e!==manager);
  const rows=[...main.querySelectorAll('a,button,[role="link"],[role="button"],[role="listitem"],li')].filter(visible);
  const pending=/(?:^|\n)\s*(?:invitation sent|invited|pending invitation|invitation pending|not yet accepted|pending|invitation\s+(?:expires?|expiration|expiry)\b[^\n]*)\s*(?:\n|$)/i;
  const member=/(?:^|\n)\s*(?:family member|member|parent|child|joined|member of your family group)\s*(?:\n|$)/i;
  return list.map(email=>{
    const found=rows.filter(r=>{const a=addresses(r.innerText).filter(e=>e!==manager);return a.length===1&&a[0]===email;});
    const states=new Set(found.flatMap(r=>{const t=r.innerText;return pending.test(t)?['invited']:member.test(t)?['joined']:[];}));
    return {email,state:states.size===1?[...states][0]:'unknown'};
  });
}
// Locate only member detail cards on the verified Google Family overview.
// Cards can contain a display name rather than an email. Do not use the
// invitation/cancellation mutation workflow to discover members.
function inspectMemberCardsDom(main,manager){
  // Google may use ordinary clickable DIVs rather than accessible buttons.
  // The same selector must be used when reopening a candidate by its index.
  const selector='a,button,[role="link"],[role="button"],[tabindex="0"],[jsaction*="click"],[onclick]';
  const visible=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none'&&!e.closest('[aria-hidden="true"],[hidden]');};
  const emails=v=>[...new Set((String(v||'').toLowerCase().match(/[a-z0-9.!#$%&'*+/=?^_\x60{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/g)||[]))];
  const nodes=[...main.querySelectorAll(selector)];
  // Google renders the member anchor and an inner clickable wrapper. Prefer
  // the actual member href over a nested element selected by position.
  const links=[...main.querySelectorAll('a[href]')].filter(visible);
  const exact=[];
  for(const el of links){
    try{
      const u=new URL(el.getAttribute('href'),location.href),p=u.pathname.replace(/^\/u\/\d+(?=\/)/,'');
      if(u.origin!=='https://myaccount.google.com'||!/^\/family\/member\/(?:g\/)?[a-zA-Z0-9_-]+\/?$/.test(p))continue;
      const value=(el.innerText||'').trim();
      if(!value||/\bfamily manager\b/i.test(value)||emails(value).includes(manager))continue;
      const addr=emails(value);
      if(addr.length>1)continue;
      const key=p.replace(/\/$/,'');
      const name=value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean)[0]||'';
      if(!exact.some(c=>c.key===key))exact.push({index:nodes.indexOf(el),key,email:addr[0]||'',name,detailHref:u.href,state:'unknown'});
    }catch{}
  }
  const marker=/(?:^|\n)\s*(?:family member|member|parent|child|invited|invitation sent|invitation pending|pending invitation|not yet accepted|invitation\s+(?:expires?|expiration|expiry)\b[^\n]*|member since\b[^\n]*|joined on\b[^\n]*)\s*(?:\n|$)/i;
  const unsafe=/\b(?:family manager|send invitations?|invite (?:a new|family member|someone)|add family member|remove (?:member|family|this|the)|delete|cancel invitation|resend|settings|learn more|help|manage family|leave family|create family|sign out|switch account)\b/i;
  const candidates=[];
  for(let index=0;index<nodes.length;index++){
    const el=nodes[index];if(!visible(el))continue;
    const text=(el.innerText||'').trim(),label=(el.getAttribute('aria-label')||'').trim(),title=(el.getAttribute('title')||'').trim(),value=[text,label,title].filter(Boolean).join('\n');
    if(!value||value.length>400||unsafe.test(value))continue;
    const addresses=emails(value);if(addresses.includes(manager)||addresses.length>1)continue;
    const href=el.getAttribute('href');let detailHref='';
    if(href&&href!=='#'){
      try{
        const u=new URL(href,location.href),p=u.pathname.replace(/^\/u\/\d+(?=\/)/,'');
        if(!['https://myaccount.google.com','https://families.google.com'].includes(u.origin))continue;
        if(!/^\/famil(?:y|ies)(?:\/|$)/i.test(p)||/(?:^|\/)(?:invite|remove|delete|cancel|leave|settings|create|send|accept|resend)(?:\/|$)/i.test(p))continue;
        if(p.replace(/\/$/,'')==='/family/details'&&![...u.searchParams.keys()].some(k=>/^(?:member(?:id)?|familymemberid|invitationid|personid|userid)$/i.test(k)))continue;
        // Only member/detail navigation paths, never unrelated Family actions.
        if(!/member|detail|person|profile|invitation/i.test(p))continue;
        if([...u.searchParams.keys()].some(k=>/action|remove|cancel|delete|send|accept/i.test(k)))continue;
        detailHref=u.href;
      }catch{continue;}
    }
    // A name and its status can be separate children of the same list row.
    const row=el.closest('[role="listitem"],li,tr,[role="row"]');
    const rowText=row&&row!==main&&row.innerText?.length<=400?row.innerText.trim():'';
    const rowAddresses=emails(rowText);
    const rowEvidence=rowText&&!unsafe.test(rowText)&&!rowAddresses.includes(manager)&&rowAddresses.length<=1&&marker.test(rowText);
    const strong=Boolean(detailHref||marker.test(value)||addresses.length||rowEvidence);
    // A bare focusable wrapper is not a safe member action; require actual
    // link/button/click semantics before considering name-only sibling cards.
    const actionable=el.matches('a,button,[role="link"],[role="button"],[jsaction*="click"],[onclick]');
    if(!actionable&&!strong)continue;
    const name=(text||rowText||label).split(/\r?\n/).map(x=>x.trim()).filter(Boolean)[0]||'';
    candidates.push({index,key:detailHref||value,email:addresses[0]||rowAddresses[0]||'',name,strong,el,row,detailHref});
  }
  // Name-only cards may share a repeated structure with a verified member
  // card, or with the manager row (whose own address is never selected).
  const shape=e=>[e.tagName,e.getAttribute('role')||'',e.getAttribute('class')||''].join('|');
  const anchored=candidates.filter(c=>c.strong);
  const matching=candidates.filter(c=>{
    if(c.strong)return true;
    if(!c.el.matches('a,button,[role="link"],[role="button"],[jsaction*="click"],[onclick]'))return false;
    return anchored.some(a=>a.el!==c.el&&a.el.parentElement===c.el.parentElement&&shape(a.el)===shape(c.el))||
      Boolean(c.row&&anchored.some(a=>a.row&&a.row!==c.row&&a.row.parentElement===c.row.parentElement&&shape(a.row)===shape(c.row)&&shape(a.el)===shape(c.el)));
  });
  // Select one navigation control per member row; prefer direct detail links
  // and explicit member evidence over nested focusable wrappers.
  const fallback=matching.filter(c=>!matching.some(d=>d!==c&&(
    (c.row&&c.row===d.row||c.el.contains(d.el)||d.el.contains(c.el))&&
    (Number(Boolean(d.detailHref))>Number(Boolean(c.detailHref))||
     Boolean(d.detailHref)===Boolean(c.detailHref)&&(Number(d.strong)>Number(c.strong)||
     d.strong===c.strong&&c.el.contains(d.el)))
  ))).map(({index,key,email,name,detailHref})=>({index,key,email,name,detailHref,state:'unknown'}));
  // Prefer actual member links when the complete set is represented; otherwise
  // keep the missing card candidates, matching by unique visible identity.
  if(exact.length&&exact.length>=fallback.length)return exact;
  return [...exact,...fallback.filter(c=>!exact.some(e=>e.key===c.key||e.email&&e.email===c.email||e.name&&e.name===c.name))];
}
function classifyMemberDetail(text,hasCancel,hasRemove){
  // An explicit action on the verified detail is stronger than a generic page label.
  if(hasCancel||hasRemove)return hasCancel===hasRemove?'unknown':hasCancel?'invited':'joined';
  const expiry=/\binvitation\s+(?:expires?|expiration|expiry)(?:\s+(?:on|date|at))?\s*[:\-]?\s*(?:\d|[a-z]{3,9}\s+\d)/i.test(text);
  const pending=expiry||/(?:^|\n)\s*(?:invited|invitation (?:sent|pending)|pending invitation|not yet accepted)(?:\s+(?:on|since)\b[^\n]*)?\s*(?:\n|$)/i.test(text);
  const joined=/(?:^|\n)\s*(?:family member|member|parent|child|member of your family group|joined your family group|member since\b[^\n]*|joined on\b[^\n]*)\s*(?:\n|$)/i.test(text);
  if(expiry)return 'invited';
  return pending===joined?'unknown':pending?'invited':'joined';
}
async function inspectGroup(page,manager,report=async()=>{}){
  const notify=async(stage,current,total)=>{try{await report(stage,current,total);}catch{}};
  if(!await verifyManager(page,manager))return failure('MANAGER_NOT_VERIFIED');
  const url=familyOverviewUrl(page);
  const trace=(n,reason)=>console.log('YOUTUBE_FAMILY_INSPECT_CARD_'+n+'_'+reason);
  // A known read-only member URL from the verified overview is more reliable
  // than a positional locator, which can select a nested or stale DOM node.
  const memberUrl=href=>{
    try{
      const u=new URL(href),base=new URL(url);
      if(u.origin!==google||!/^\/family\/member\/(?:g\/)?[a-zA-Z0-9_-]+\/?$/.test(familyPath(u)))return null;
      // Reconstruct a clean, read-only URL from the verified member path.
      u.search='';u.hash='';
      const prefix=base.pathname.match(/^\/u\/\d+(?=\/)/)?.[0];
      if(prefix)u.pathname=prefix+familyPath(u);
      if(base.searchParams.has('authuser'))u.searchParams.set('authuser',base.searchParams.get('authuser'));
      u.searchParams.set('hl','en');
      return u.href;
    }catch{return null;}
  };
  const awaitManager=async()=>{
    for(let n=0;n<16;n++){if(await verifyManager(page,manager).catch(()=>false))return true;await delay(250);}
    return false;
  };
  const main=page.locator('main, [role="main"]').filter({visible:true});
  const openOverview=async()=>{
    await page.goto(url,{waitUntil:'domcontentloaded',timeout:12000});
    if(!isFamilyOverview(page)||!await awaitManager())return false;
    await main.first().waitFor({timeout:5000});
    if(await main.count()!==1)return false;
    await main.getByText(/^family manager$/i,{exact:true}).first().waitFor({timeout:7000});
    return await main.getByText(/^family manager$/i,{exact:true}).filter({visible:true}).count()===1&&
      !await page.getByRole('dialog').or(page.getByRole('alertdialog')).filter({visible:true}).count();
  };
  await notify('opening');
  if(!await openOverview())return failure('GROUP_OVERVIEW_UNAVAILABLE');
  const capacity=await readFamilyCapacity(page,manager);
  const initial=await main.evaluate(inspectFamilyOverviewDom,manager,{timeout:4000});
  const cards=await main.evaluate(inspectMemberCardsDom,manager,{timeout:4000});
  if(initial.length>5||cards.length>5||!await verifyManager(page,manager))return failure('GROUP_OVERVIEW_AMBIGUOUS');
  const signature=rows=>JSON.stringify(rows.map(c=>c.key).sort());
  const members=new Map(initial.map(m=>[m.email,m]));
  const selector='a,button,[role="link"],[role="button"],[tabindex="0"],[jsaction*="click"],[onclick]';
  await notify('overview');
  for(let i=0;i<cards.length;i++){
    const card=cards[i];
    await notify('member',i+1,cards.length);
    try{
      if(!isFamilyOverview(page)||!await verifyManager(page,manager))return failure('MANAGER_NOT_VERIFIED');
      const fresh=await main.evaluate(inspectMemberCardsDom,manager,{timeout:4000});
      if(signature(fresh)!==signature(cards))return failure('GROUP_CHANGED_DURING_CHECK');
      const match=fresh.filter(c=>c.key===card.key);
      if(match.length!==1){trace(i+1,'AMBIGUOUS');continue;}
      const direct=memberUrl(match[0].detailHref);
      if(direct){
        trace(i+1,'DIRECT_NAVIGATION');
        await page.goto(direct,{waitUntil:'domcontentloaded',timeout:12000});
      }else{
        const target=main.locator(selector).nth(match[0].index);
        if(!await target.isVisible()||!await target.isEnabled()){trace(i+1,'NOT_ACTIONABLE');continue;}
        await target.click({trial:true,timeout:2500});
        const recheck=await main.evaluate(inspectMemberCardsDom,manager,{timeout:4000});
        if(!await verifyManager(page,manager)||!recheck.some(c=>c.index===match[0].index&&c.key===card.key)){trace(i+1,'TARGET_CHANGED');continue;}
        trace(i+1,'CLICK');
        await target.click({timeout:5000});
      }
      const dialogs=page.getByRole('dialog').or(page.getByRole('alertdialog')).filter({visible:true});
      const overviewMarker=()=>main.getByText(/^family manager$/i,{exact:true}).filter({visible:true});
      const detailPath=()=>{
        try{return new URL(page.url()).origin===google&&/^\/family\/member\/(?:g\/)?[a-zA-Z0-9_-]+\/?$/.test(familyPath(new URL(page.url())));}catch{return false;}
      };
      // Never interpret a transient overview render (missing marker) as a
      // detail page. That caused the same visible invite to be read 4 times.
      let scope=null;
      for(let attempt=0;attempt<32;attempt++){
        if(!trustedFamilyPage(page))break;
        if(await verifyManager(page,manager).catch(()=>false)){
          if(await dialogs.count()===1){
            const d=await dialogs.innerText({timeout:1000}).catch(()=>'');
            const lines=d.split(/\r?\n/).map(x=>x.trim().toLowerCase());
            const identity=String(card.email||card.name||'').toLowerCase();
            if(identity&&lines.includes(identity)&&!/your family on google/i.test(d)){scope=dialogs;break;}
          }
          if(detailPath()&&await main.count()===1&&await overviewMarker().count()===0){scope=main;break;}
        }
        await delay(250);
      }
      if(!scope){trace(i+1,'DETAIL_SCOPE_MISSING');continue;}
      if(direct&&familyPath(new URL(page.url())).replace(/\/$/,'')!==familyPath(new URL(direct)).replace(/\/$/,'')){trace(i+1,'DETAIL_URL_CHANGED');continue;}
      const addressPattern=/[a-z0-9.!#$%&'*+/=?^_\x60{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/g;
      let txt='',addresses=[];
      for(let attempt=0;attempt<20;attempt++){
        txt=await scope.innerText({timeout:3000});
        addresses=[...new Set(txt.toLowerCase().match(addressPattern)||[])].filter(e=>e!==manager);
        if(addresses.length===1&&classifyMemberDetail(txt,false,false)!=='unknown')break;
        await delay(250);
      }
      if(addresses.length!==1){trace(i+1,addresses.length?'EMAIL_AMBIGUOUS':'EMAIL_MISSING');continue;}
      if(card.email&&addresses[0]!==card.email||!await verifyManager(page,manager)){trace(i+1,'EMAIL_OR_MANAGER_MISMATCH');continue;}
      if(!card.email&&initial.some(m=>m.email===addresses[0])){trace(i+1,'OVERVIEW_EMAIL_REUSED');continue;}
      if(!card.email&&members.has(addresses[0])){trace(i+1,'DUPLICATE_MEMBER_EMAIL');continue;}
      const control=pattern=>scope.getByRole('button',{name:pattern}).or(scope.getByRole('link',{name:pattern})).filter({visible:true});
      const cancel=await control(/^cancel (?:the |this )?(?:invitation|invite)(?:\s+to\s+.+)?$/i).count()===1;
      const remove=await control(/^remove (?:this |the )?(?:family )?member(?:\s+.+)?$/i).count()===1;
      const email=addresses[0],state=classifyMemberDetail(txt,cancel,remove);
      const prior=members.get(email);
      // The freshly opened member detail is stronger than a generic overview label.
      members.set(email,{email,state:state==='unknown'?prior?.state||'unknown':state});
      trace(i+1,'READ_'+state.toUpperCase());
    }catch(error){trace(i+1,error?.name==='TimeoutError'?'TIMEOUT':'BROWSER_ERROR');}finally{
      if(!page.isClosed()&&await awaitManager())await openOverview().catch(()=>false);
    }
  }
  await notify('finalizing');
  if(!isFamilyOverview(page)||!await verifyManager(page,manager))return failure('MANAGER_NOT_VERIFIED');
  const after=await main.evaluate(inspectMemberCardsDom,manager,{timeout:4000});
  const afterEmails=await main.evaluate(inspectFamilyOverviewDom,manager,{timeout:4000});
  const finalCapacity=await readFamilyCapacity(page,manager);
  if(signature(after)!==signature(cards)||JSON.stringify(afterEmails.map(x=>x.email).sort())!==JSON.stringify(initial.map(x=>x.email).sort())||(capacity?.free??null)!==(finalCapacity?.free??null))return failure('GROUP_CHANGED_DURING_CHECK');
  const result=[...members.values()];
  const free=finalCapacity?.free??(result.length===5&&result.every(m=>m.state!=='unknown')?0:null);
  if(result.length>5||free!==null&&result.length>5-free)return failure('GROUP_OVERVIEW_AMBIGUOUS');
  console.log('YOUTUBE_FAMILY_GROUP_INSPECTED '+JSON.stringify({cards:cards.length,members:result.length,free,unknown:result.filter(m=>m.state==='unknown').length,unread:free===null?null:Math.max(0,5-free-result.length)}));
  return {outcome:'inspected',snapshot:{members:result,free}};
}
// After one send attempt, require positive evidence of the exact recipient
// as a pending invitation on two fresh, verified overviews. A full group may
// hide the send control, so an explicit expiry label is stronger than capacity.
async function verifySentInvitation(page,manager,recipient,before){
  if(!before||before.emails.includes(recipient)||!trustedFamilyPage(page)){console.log('YOUTUBE_FAMILY_SEND_RECHECK_BASELINE_UNAVAILABLE');return false;}
  try{
    for(let n=0;n<2;n++){
      await page.goto(before.overviewUrl,{waitUntil:'domcontentloaded',timeout:12000});
      const main=page.locator('main, [role="main"]').filter({visible:true});
      await main.first().waitFor({timeout:6000});
      await main.getByText(/^family manager$/i,{exact:true}).first().waitFor({timeout:6000});
      await main.getByText(recipient,{exact:true}).filter({visible:true}).first().waitFor({timeout:6000});
      if(!isFamilyOverview(page)||await main.count()!==1||!await verifyManager(page,manager))return false;
      if(await page.getByRole('dialog').or(page.getByRole('alertdialog')).filter({visible:true}).count())return false;
      const rows=await main.evaluate(inspectFamilyOverviewDom,manager,{timeout:4000});
      if(rows.filter(r=>r.email===recipient&&r.state==='invited').length!==1){console.log('YOUTUBE_FAMILY_SEND_RECHECK_PENDING_NOT_PROVEN');return false;}
      const cap=await readFamilyCapacity(page,manager);
      if(cap&&cap.free!==before.free-1){console.log('YOUTUBE_FAMILY_SEND_RECHECK_CAPACITY_CHANGED');return false;}
    }
    return true;
  }catch(error){console.log('YOUTUBE_FAMILY_SEND_RECHECK_'+(error?.name==='TimeoutError'?'TIMEOUT':'BROWSER_ERROR'));return false;}
}
async function verifyCancellationOnOverview(page, manager, recipient, before) {
  if (!before?.verified || before.recipientCount !== 1 || !Number.isInteger(before.slots) || before.slots >= 5) return false;
  try {
    if (!trustedFamilyPage(page)) return false;
    const overviewUrl=before.overviewUrl||familyOverviewUrl(page);
    await page.goto(overviewUrl, { waitUntil: 'domcontentloaded', timeout: 12000 });
    const first = await familyOverviewSnapshot(page, manager, recipient);
    if (!cancellationListProof(before, first)) return false;
    // Require the same completed state after a second server navigation.
    await page.goto(overviewUrl, { waitUntil: 'domcontentloaded', timeout: 12000 });
    const second = await familyOverviewSnapshot(page, manager, recipient);
    return cancellationListProof(before, second);
  } catch { return false; }
}
// Only open a unique, verified recipient. Trial clicks do not dispatch actions.
async function openCancellationTarget(page,manager,recipient,trace=()=>{}){
  const address=()=>page.getByText(recipient,{exact:true}).filter({visible:true});
  const candidates=[
    ['ROW',()=>address().locator('xpath=ancestor-or-self::*[self::a or self::button or @role="link" or @role="button"][1]').filter({visible:true})],
    ['EMAIL',address]
  ];
  for(const [kind,locate] of candidates){
    if(!await verifyManager(page,manager)||await address().count()!==1)return false;
    const target=locate();
    if(await target.count()!==1||!await target.isEnabled()){trace('TARGET_'+kind+'_UNAVAILABLE');continue;}
    try{await target.click({trial:true,timeout:6000});}
    catch(error){trace('TARGET_'+kind+'_'+(error?.name==='TimeoutError'?'TIMEOUT':'NOT_ACTIONABLE'));continue;}
    if(!await verifyManager(page,manager)||await address().count()!==1||await target.count()!==1)return false;
    trace('TARGET_'+kind+'_ACTIONABLE');
    await target.click({timeout:12000}); // never force or repeat a dispatched click
    trace('TARGET_'+kind+'_OPENED');
    return true;
  }
  return false;
}
async function prepareCancellationPage(page,manager,trace=()=>{}){
  let url=familyUrl;
  if(await verifyManager(page,manager)){
    if(isFamilyOverview(page)){
      trace('OVERVIEW_REUSED');return true;
    }
    url=familyOverviewUrl(page);
  }
  for(let attempt=1;attempt<=2;attempt++){
    try{
      await page.goto(url,{waitUntil:'domcontentloaded',timeout:25000});
      if(!await verifyManager(page,manager)){trace('NAVIGATION_MANAGER_UNVERIFIED');return false;}
      trace('NAVIGATION_READY');return true;
    }catch(error){
      trace('NAVIGATION_'+(error?.name==='TimeoutError'?'TIMEOUT':'FAILED')+'_'+attempt);
      if(await verifyManager(page,manager).catch(()=>false)){
        if(isFamilyOverview(page))return true;
      }
      if(page.isClosed())return false;
    }
  }
  return false;
}
// Only revoke a pending invitation, never remove an accepted family member.
async function cancelInvite(page, manager, recipient) {
  let attempted = false;
  let stage = 'TARGET';
  let before = null;
  let confirmClicked = false;
  const trace = code => console.log('YOUTUBE_FAMILY_CANCEL_' + code);
  const address = () => page.getByText(recipient, { exact: true }).filter({ visible: true });
  const cancelName = /^cancel (?:the )?invit(?:e|ation)$/i;
  const success = page.getByText(cancellationSuccessName).filter({ visible: true });
  try {
    if (!await verifyManager(page, manager)) return failure('MANAGER_NOT_VERIFIED');
    await address().first().waitFor({ timeout: 8000 }).catch(() => {});
    if (await address().count() !== 1) return failure('CANCEL_TARGET_NOT_UNIQUE');
    before = await familyOverviewSnapshot(page, manager, recipient);
    trace(before ? 'OVERVIEW_BASELINE_VERIFIED' : 'OVERVIEW_BASELINE_UNAVAILABLE');
    if(!await openCancellationTarget(page,manager,recipient,trace))return failure('CANCEL_TARGET_NOT_ACTIONABLE');
    const dialog = page.getByRole('dialog').filter({ has: address(), visible: true });
    const main = page.locator('main, [role="main"]').filter({ has: address(), visible: true });
    const controls = scope => scope.getByRole('button', { name: cancelName }).or(scope.getByRole('link', { name: cancelName })).filter({ visible: true });
    await page.getByRole('button', { name: cancelName }).or(page.getByRole('link', { name: cancelName })).filter({ visible: true }).first().waitFor({ timeout: 6000 }).catch(() => {});
    if (!await verifyManager(page, manager)) return failure('MANAGER_NOT_VERIFIED');
    if (await address().count() !== 1) return failure('CANCEL_TARGET_NOT_UNIQUE');
    const scope = await dialog.count() === 1 ? dialog : await main.count() === 1 ? main : null;
    if (!scope) return failure('CANCEL_TARGET_NOT_VERIFIED');
    const emails = (await scope.innerText()).toLowerCase().match(/[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/g) || [];
    if (!emails.includes(recipient) || emails.some(email => email !== recipient && email !== manager)) return failure('CANCEL_TARGET_NOT_VERIFIED');
    const cancel = controls(scope);
    if (await cancel.count() !== 1 || !await cancel.isEnabled()) return failure('PENDING_INVITE_NOT_VERIFIED');
    // An explicit Cancel invitation control in the verified recipient's detail is required.
    if (await success.count()) return failure('CANCEL_PAGE_UNAVAILABLE');
    stage = 'FIRST_CLICK';
    trace('TARGET_VERIFIED');
    attempted = true;
    await cancel.click({ timeout: 5000 });
    trace('FIRST_CLICK_DONE');
    stage = 'CONFIRMATION';
    const confirmDialog = page.getByRole('dialog').or(page.getByRole('alertdialog')).filter({ visible: true });
    const { role, text, yes, yesText } = cancellationConfirmation(confirmDialog);
    await success.or(role).or(text).or(yes).or(yesText).first().waitFor({ timeout: 12000 });
    if (await success.count() !== 1) {
      if (!trustedFamilyPage(page) || await confirmDialog.count() !== 1) {
        trace('CONFIRM_DIALOG_UNVERIFIED');
        return failure('CANCEL_RESULT_UNKNOWN', 'review');
      }
      const explicit = role.or(text), affirmative = yes.or(yesText);
      const explicitCount = await explicit.count(), affirmativeCount = await affirmative.count();
      const useYes = explicitCount === 0 && affirmativeCount === 1;
      // Never guess between multiple buttons. The bare Yes is allowed only
      // inside the exact invitation-cancellation dialog after target verification.
      const confirm = explicitCount === 1 && affirmativeCount === 0 ? explicit : useYes ? affirmative : null;
      if (!confirm || !await confirm.isEnabled()) {
        trace('CONFIRM_CONTROL_UNVERIFIED');
        return failure('CANCEL_RESULT_UNKNOWN', 'review');
      }
      const prompt = await confirmDialog.innerText();
      if (!safeCancellationPrompt(prompt, recipient, manager) || (useYes && !safeYesCancellationPrompt(prompt, recipient, manager))) {
        trace('CONFIRM_PROMPT_UNVERIFIED');
        return failure('CANCEL_RESULT_UNKNOWN', 'review');
      }
      stage = 'CONFIRM_CLICK';
      trace(useYes ? 'YES_CONTROL_VERIFIED' : 'CONFIRM_CONTROL_VERIFIED');
      await confirm.click({ timeout: 5000 });
      confirmClicked = true;
      trace('CONFIRM_CLICK_DONE');
      stage = 'SUCCESS_MESSAGE';
      await success.first().waitFor({ timeout: 12000 });
    }
    if (!trustedFamilyPage(page) || await success.count() !== 1) {
      trace('SUCCESS_UNVERIFIED');
      if (confirmClicked && await verifyCancellationOnOverview(page, manager, recipient, before)) {
        trace('OVERVIEW_RESULT_VERIFIED');
        return { outcome: 'cancelled' };
      }
      trace('OVERVIEW_RESULT_UNVERIFIED');
      return failure('CANCEL_RESULT_UNKNOWN', 'review');
    }
    trace('SUCCESS_VERIFIED');
    await dismissInviteConfirmation(page, success, manager);
    return { outcome: 'cancelled' };
  } catch (error) {
    trace(stage + '_FAILED');
    trace(stage + '_' + (error?.name === 'TimeoutError' ? 'TIMEOUT' : 'BROWSER_ERROR'));
    if (confirmClicked) {
      if (await verifyCancellationOnOverview(page, manager, recipient, before)) {
        trace('OVERVIEW_RESULT_VERIFIED');
        return { outcome: 'cancelled' };
      }
      trace('OVERVIEW_RESULT_UNVERIFIED');
    }
    return attempted ? failure('CANCEL_RESULT_UNKNOWN', 'review') : failure('CANCEL_PAGE_UNAVAILABLE');
  }
}

// A bounded decision loop for invitation preparation only. Never replay a
// potentially executed Send, cancellation, or ambiguous recipient selection.
async function runAdaptiveInvite({prepare,send,canRecover,reset,sleep=delay,trace=()=>{}}){
  let outcome;
  for(let attempt=0;attempt<2;attempt++){
    let ready;
    try{ready=await prepare();}catch{ready=false;}
    if(!ready)outcome=failure('MANAGER_PAGE_UNAVAILABLE');
    else{
      // An unexpected exception escaping invite() may be after Send.
      try{outcome=await send();}catch{return failure('RESULT_UNKNOWN','review');}
    }
    if(attempt||outcome?.outcome!=='failed'||!['GOOGLE_PAGE_UNAVAILABLE','MANAGER_PAGE_UNAVAILABLE'].includes(outcome.reason))return outcome;
    try{
      if(!await canRecover()){trace('RECOVERY_BLOCKED');return outcome;}
      trace('RECOVERY_STARTED');
      await sleep(1500);
      if(!await canRecover()||!await reset()||!await canRecover()){trace('RECOVERY_BLOCKED');return outcome;}
      trace('RECOVERY_RETRY');
    }catch{trace('RECOVERY_BLOCKED');return outcome;}
  }
  return outcome;
}

async function main() {
  const manager = process.env.YOUTUBE_FAMILY_MANAGER_EMAIL?.trim().toLowerCase();
  const token = process.env.YOUTUBE_FAMILY_WORKER_TOKEN;
  const base = new URL(process.env.YOUTUBE_FAMILY_BOT_URL || '');
  const directory = process.env.YOUTUBE_FAMILY_CHROME_DIR;
  const debugPort = process.env.YOUTUBE_FAMILY_CHROME_DEBUG_PORT;
  const browserConfigured = debugPort ? /^\d{1,5}$/.test(debugPort) && +debugPort > 0 && +debugPort <= 65535 :
    directory && path.isAbsolute(directory);
  if (!manager?.includes('@') || !token || token.length < 32 || base.protocol !== 'https:' || !browserConfigured) {
    throw Error('SET_YOUTUBE_FAMILY_WORKER_SETTINGS');
  }
  const { chromium } = require(process.env.YOUTUBE_FAMILY_PLAYWRIGHT || 'playwright');
  const browser = debugPort ? await chromium.connectOverCDP('http://127.0.0.1:' + debugPort) : null;
  const context = browser ? browser.contexts()[0] :
    await chromium.launchPersistentContext(directory, { channel: 'chrome', headless: false });
  const hosted = Boolean(debugPort && process.connected);
  let autoLoginPassword=process.env.YOUTUBE_FAMILY_AUTO_LOGIN_PASSWORD||'';
  delete process.env.YOUTUBE_FAMILY_AUTO_LOGIN_PASSWORD;
  let page=await findVerifiedFamilyTab(context.pages(),manager) ||
    (hosted ? context.pages().find(isFamilyTab) : !debugPort && context.pages()[0]) || await context.newPage();
  if (hosted && process.env.YOUTUBE_FAMILY_FOCUS_ON_START === '1') await page.bringToFront();
  const overviewFile=process.env.YOUTUBE_FAMILY_OVERVIEW_FILE;
  let result;
  let resultAction;
  let rememberedUrl='';
  if(overviewFile)try{const saved=new URL(fs.readFileSync(overviewFile,'utf8'));if(saved.origin===google&&familyPath(saved).replace(/\/$/,'')==='/family/details')rememberedUrl=saved.href;}catch{}
  const selectedManagerUrl=(()=>{const u=new URL(familyUrl);u.searchParams.set('authuser',manager);return u.href;})();
  const recoveryUrl=rememberedUrl||selectedManagerUrl;
  if(hosted&&!await verifyManager(page,manager).catch(()=>false)){
    // A numeric account index in a remembered URL can change after more Gmail
    // accounts are added. Prefer the selected email, then independently verify.
    for(const candidate of [...new Set([selectedManagerUrl,recoveryUrl])]){
      const restored=await context.newPage();
      try{
        await restored.goto(candidate,{waitUntil:'domcontentloaded',timeout:25000});
        for(let n=0;n<8&&!await verifyManager(restored,manager).catch(()=>false);n++)await delay(250);
        if(isFamilyOverview(restored)&&await verifyManager(restored,manager)){page=restored;console.log('YOUTUBE_FAMILY_ACCOUNT_RESTORED');break;}
        // Keep the genuine Google sign-in page instead of discarding it and
        // returning to a different manager's previously open Family tab.
        if(autoLoginPassword&&new URL(restored.url()).origin===auth&&isFamilyTab(restored)){page=restored;break;}
      }catch{}
      if(page!==restored)await restored.close().catch(()=>{});
    }
  }
  let indexedSwitchAttempted=false;
  if(hosted&&!await verifyManager(page,manager).catch(()=>false)&&new URL(page.url()).origin!==auth){
    indexedSwitchAttempted=true;
    console.log('YOUTUBE_FAMILY_INDEXED_SWITCH_STARTED');
    const switched=await restoreIndexedFamilyTab(context,manager,{trace:code=>console.log(code)});
    if(switched){page=switched;if(process.env.YOUTUBE_FAMILY_FOCUS_ON_START==='1')await page.bringToFront().catch(()=>{});}
  }
  if(!await verifyManager(page,manager).catch(()=>false)&&new URL(page.url()).origin!==auth){
    if(autoLoginPassword){
      const loginPage=await openGoogleAccountEntry(context,manager,selectedManagerUrl,verifyManager,{trace:code=>console.log(code)});
      if(loginPage){page=loginPage;if(process.env.YOUTUBE_FAMILY_FOCUS_ON_START==='1')await page.bringToFront().catch(()=>{});}
    }else console.log('YOUTUBE_FAMILY_LOGIN_PASSWORD_NOT_CONFIGURED');
  }
  let stopped = false;
  let draining = false;
  let busy = false;
  function watchPage(p){
    p.setDefaultTimeout(12000);
    p.once('close',()=>{if(page===p)stopped=true;});
    p.once('crash',()=>{console.warn('YOUTUBE_FAMILY_PAGE_CRASH');if(page===p)stopped=true;});
  }
  watchPage(page);
  context.on('close', () => { stopped = true; });
  if (hosted) process.on('message', message => {
    if (message === 'focus') void page.bringToFront().catch(() => {});
    if (message !== 'drain') return;
    draining = true;
    if (!busy&&!result) process.exit(0);
  });
  async function post(action, payload = {}) {
    const response = await fetch(new URL('/api/youtube-family/' + action, base), {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      redirect: 'error', signal: AbortSignal.timeout(10000), body: JSON.stringify({ ...payload, manager })
    });
    if (!response.ok) throw Error('YOUTUBE_FAMILY_BOT_HTTP_' + response.status);
    return response.json();
  }

  // A stale read-only inspection result cannot change orders or Google.
  // HTTP 409 is a terminal rejection for this result, not a transient outage.
  // Never apply this discard policy to invite/cancellation results.
  async function flushResult(){
    if(!result)return;
    try{await post('result',result);}
    catch(error){
      if(resultAction!=='inspect'||error.message!=='YOUTUBE_FAMILY_BOT_HTTP_409')throw error;
      console.warn('YOUTUBE_FAMILY_STALE_INSPECTION_DISCARDED');
    }
    result=undefined;resultAction=undefined;
  }
  let waiting;
  const manualFile=process.env.YOUTUBE_FAMILY_MANUAL_FILE;
  let tabAnnounced = false;
  let lastPrune=0;
  async function cleanupPermission(){
    if(!hosted||stopped||draining||busy||result||manualHoldActive(manualFile)||!process.connected)return false;
    const id=randomUUID();
    return new Promise(resolve=>{
      const finish=ok=>{clearTimeout(timer);process.off('message',receive);resolve(ok&&!stopped&&!draining&&!busy&&!result&&!manualHoldActive(manualFile));};
      const receive=m=>{if(m?.type==='family-cleanup-permission'&&m.id===id)finish(m.allowed===true);};
      const timer=setTimeout(()=>finish(false),1000);
      process.on('message',receive);
      try{process.send({type:'family-cleanup-request',id},error=>{if(error)finish(false);});}catch{finish(false);}
    });
  }
  while (result||(!stopped && !draining)) {
    try {
      if (result) {
        await flushResult();
      }
      if(draining||stopped)break;
      // A manual viewer owns the browser until the gateway safely hands it back.
      // Once the tab is open, do not navigate, prune, inspect or claim.
      if(hosted&&tabAnnounced&&manualHoldActive(manualFile)){
        const safe=await manualFamilySafe(context,manager);
        if(safe){
          const matching=await findVerifiedFamilyTab(context.pages(),manager);
          if(matching&&isFamilyOverview(matching)){
            if(matching!==page){page=matching;watchPage(page)}
            if(waiting!=='ready')console.log('YOUTUBE_FAMILY_WORKER_READY');
            waiting='ready';
            if(overviewFile){const nextUrl=familyOverviewUrl(page);if(nextUrl!==rememberedUrl)try{fs.writeFileSync(overviewFile+'.tmp',nextUrl,{mode:0o600});fs.renameSync(overviewFile+'.tmp',overviewFile);rememberedUrl=nextUrl}catch{}}
          }
        }
        process.send({type:'family-manual-safety',safe});
        await delay(1000);continue;
      }
      // A Google account switch may open a new tab. Adopt only a Family tab
      // whose visible account identity exactly matches the registered manager.
      if(!isFamilyTab(page)||!await verifyManager(page,manager).catch(()=>false)){
        const matching=await findVerifiedFamilyTab(context.pages().filter(p=>p!==page),manager);
        if(matching){page=matching;watchPage(page);console.log('YOUTUBE_FAMILY_VERIFIED_TAB_SELECTED');}
      }
      const current = new URL(page.url());
      if (current.origin !== auth && !isFamilyTab(page)) {
        await page.goto(selectedManagerUrl, { waitUntil: 'domcontentloaded' });
      }
      if (hosted && !tabAnnounced && (isFamilyTab(page) || new URL(page.url()).origin === auth)) {
        process.send('family-tab-open');
        tabAnnounced = true;
      }
      if (new URL(page.url()).origin === auth) {
        if(autoLoginPassword){
          const password=autoLoginPassword;autoLoginPassword='';
          const outcome=await attemptGoogleSignIn(page,manager,password,{trace:code=>console.log(code)});
          console.log(outcome==='SUBMITTED'?'YOUTUBE_FAMILY_AUTO_LOGIN_SUBMITTED':'YOUTUBE_FAMILY_AUTO_LOGIN_MANUAL_REQUIRED');
          if(outcome==='SUBMITTED'){await delay(2000);tabAnnounced=false;continue;}
        }
        if (waiting !== 'login') console.log('YOUTUBE_FAMILY_WAITING_FOR_GOOGLE_SIGN_IN');
        waiting = 'login';
        await delay(5000);
        continue;
      }
      if (!await verifyManager(page, manager)) {
        if(hosted&&!indexedSwitchAttempted&&trustedFamilyPage(page)){
          indexedSwitchAttempted=true;
          const switched=await restoreIndexedFamilyTab(context,manager,{trace:code=>console.log(code)});
          if(switched){page=switched;watchPage(page);await page.bringToFront().catch(()=>{});continue;}
        }
        if (waiting !== 'manager') console.log('YOUTUBE_FAMILY_WAITING_FOR_MANAGER_VERIFICATION');
        waiting = 'manager';
        await delay(5000);
        continue;
      }
      if(overviewFile&&isFamilyOverview(page)){
        const nextUrl=familyOverviewUrl(page);
        if(nextUrl!==rememberedUrl)try{fs.writeFileSync(overviewFile+'.tmp',nextUrl,{mode:0o600});fs.renameSync(overviewFile+'.tmp',overviewFile);rememberedUrl=nextUrl;}catch{}
      }
      if (waiting !== 'ready') console.log('YOUTUBE_FAMILY_WORKER_READY');
      waiting = 'ready';
      if(hosted&&manualHoldActive(manualFile)){
        process.send({type:'family-manual-safety',safe:await manualFamilySafe(context,manager)});
        await delay(1000);continue;
      }
      if(hosted&&Date.now()-lastPrune>30000){
        lastPrune=Date.now();
        const closed=await pruneIdleTabs(context,page,{canClose:cleanupPermission,verifyKeep:async()=>isFamilyOverview(page)&&await verifyManager(page,manager)&&!await page.getByRole('dialog').or(page.getByRole('alertdialog')).filter({visible:true}).count()}).catch(()=>0);
        if(closed)console.log('YOUTUBE_FAMILY_IDLE_TABS_CLOSED '+closed);
      }
      if (draining || stopped) break;
      if(hosted&&manualHoldActive(manualFile))continue;
      busy = true;
      if(hosted)process.send('family-job-started');
      const capacity=await readFamilyCapacity(page,manager);
      const { job } = await post('claim', { supportsCancel: true, supportsInspect:true, ...(capacity?{capacity}:{}), ...(process.env.YOUTUBE_FAMILY_ROUTING_PRIMARY?{routingPrimary:process.env.YOUTUBE_FAMILY_ROUTING_PRIMARY}:{}) });
      if (job) {
        // Keep the existing safety lock distinct from actual claimed work.
        if(hosted)process.send({type:'family-display-job',action:['inspect','cancel'].includes(job.action)?job.action:'invite'});
        let outcome;
        try {
          if(job.action==='inspect'){
            console.log('YOUTUBE_FAMILY_INSPECT_START');
            await page.bringToFront().catch(()=>{});
            outcome=await inspectGroup(page,manager,async(stage,current,total)=>{
              try{await post('progress',{id:job.id,claim:job.claim,stage,current,total});}catch{}
            });
            console.log('YOUTUBE_FAMILY_INSPECT_RESULT '+outcome.outcome+' '+(outcome.reason||''));
          }else if(job.action==='cancel'){
            const ready=await prepareCancellationPage(page,manager,code=>console.log('YOUTUBE_FAMILY_CANCEL_'+code));
            outcome=ready?await cancelInvite(page,manager,job.email):failure('CANCEL_NAVIGATION_UNAVAILABLE');
          }else{
            if(job.action===undefined||job.action==='invite'){
              const trace=code=>console.log('YOUTUBE_FAMILY_INVITE_'+code);
              const canRecover=async()=>!stopped&&!draining&&!page.isClosed()&&
                !(hosted&&manualHoldActive(manualFile))&&isFamilyTab(page)&&
                trustedFamilyPage(page)&&await verifyManager(page,manager);
              outcome=await runAdaptiveInvite({
                prepare:()=>prepareCancellationPage(page,manager,trace),
                send:()=>invite(page,manager,job.email,async()=>{
                  try{await post('progress',{id:job.id,claim:job.claim,stage:'prepared'});}
                  catch{console.warn('YOUTUBE_FAMILY_INVITE_PROGRESS_UNAVAILABLE');}
                }),
                canRecover,
                reset:async()=>{
                  // Reload only the verified manager's Family overview.
                  // A security prompt or ambiguous dialog must be handled manually.
                  if(await page.getByRole('dialog').or(page.getByRole('alertdialog')).filter({visible:true}).count())return false;
                  if(!await canRecover())return false;
                  await page.goto(familyOverviewUrl(page),{waitUntil:'domcontentloaded',timeout:12000});
                  if(!isFamilyOverview(page)||!await canRecover())return false;
                  if(await page.getByRole('dialog').or(page.getByRole('alertdialog')).filter({visible:true}).count())return false;
                  const capacity=await readFamilyCapacity(page,manager);
                  return Boolean(capacity&&capacity.free>0&&!capacity.emails.includes(job.email));
                },
                trace
              });
            }else outcome=failure('UNKNOWN_JOB_ACTION');
          }
        } catch(error) {
          if(job.action==='inspect')console.log('YOUTUBE_FAMILY_INSPECT_ERROR '+(error?.name==='TimeoutError'?'TIMEOUT':'BROWSER_ERROR'));
          if(job.action==='cancel')console.log('YOUTUBE_FAMILY_CANCEL_JOB_'+(error?.name==='TimeoutError'?'TIMEOUT':'BROWSER_ERROR'));
          outcome = failure('GOOGLE_PAGE_UNAVAILABLE');
        }
        result = { id: job.id, claim: job.claim, ...outcome };
        resultAction=job.action||'invite';
        await flushResult();
      }
    } catch (error) {
      const code = /^YOUTUBE_FAMILY_BOT_HTTP_\d+$/.test(error.message) ? error.message : 'YOUTUBE_FAMILY_WORKER_RETRY';
      console.warn(code);
    } finally {
      busy = false;
      if (hosted&&!result) process.send('family-job-idle');
    }
    if (result||(!stopped && !draining)) await delay(5000);
  }
}

if (require.main === module) {
  main().then(() => { if (process.connected) process.exit(0); }).catch(error => {
    console.error(error.message === 'SET_YOUTUBE_FAMILY_WORKER_SETTINGS' ? error.message : 'YOUTUBE_FAMILY_WORKER_START_FAILED');
    if (process.connected) process.exit(1);
    process.exitCode = 1;
  });
}

module.exports = { classifyInviteSendProblem, restoreIndexedFamilyTab, runAdaptiveInvite, inspectFamilyOverviewDom, inspectMemberCardsDom, classifyMemberDetail, inspectGroup, inspectInviteFormDom, safeInviteForm, waitForScopedInviteSend, waitForInviteSend, readFamilyCapacity, isFamilyTab, isFamilyOverview, familyOverviewUrl, findVerifiedFamilyTab, openCancellationTarget, prepareCancellationPage, invite, cancelInvite, verifyManager, cancellationSuccessName, cancellationConfirmName, safeCancellationPrompt, safeYesCancellationPrompt, availableFamilySlots, cancellationListProof, familyOverviewSnapshot, verifyCancellationOnOverview };

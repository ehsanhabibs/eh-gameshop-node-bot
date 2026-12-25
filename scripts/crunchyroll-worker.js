// Runs beside the signed-in Chrome session, separate from the Telegram server.
const fs = require('node:fs');
const path = require('node:path');
const { browserStorage } = require('../hosted-worker/chrome-storage');
const { memoryPressure } = require('../hosted-worker/memory-guard');
const { recycledSnapshot, readScanEmail } = require('../hosted-worker/cr-scan-memory');
const { adaptiveSignIn, enterLogin, classifyLoginFailure, watchAuthNetwork } = require('../hosted-worker/cr-adaptive-login');
const origin = 'https://www.crunchyroll.com';
const manage = '/profiles/manage';
const profileEditRoute = /^\/profiles\/manage\/[\w-]{1,128}$/;
const workerVersion = 15;

function isProfilePinSaveRequest(request, profileId, pin) {
  try {
    const url = new URL(request.url());
    // The site's Account.setPin client uses the account-scoped PIN resource.
    // The multiprofile endpoints are separate operations.
    const target = url.pathname.match(/^\/accounts\/v1\/[\w-]{1,128}\/pin\/([\w-]{1,128})$/);
    if (!['https://www.crunchyroll.com', 'https://api.crunchyroll.com', 'https://beta-api.crunchyroll.com'].includes(url.origin) ||
        request.method() !== 'PUT' || target?.[1] !== profileId) return false;
    const payload = request.postDataJSON();
    return Boolean(payload && Object.hasOwn(payload, 'pin') && payload.pin === pin);
  } catch {
    return false;
  }
}

const isRename = mode => mode === 'rename' || mode === 'rename-live';
const isAdd = mode => mode === 'add' || mode === 'add-live';
const isRemove = mode => mode === 'remove' || mode === 'remove-live';
const createProgress = () => ({ added: new Map(), removed: new Map(), renamed: new Map(), completed: new Map() });
const loginOrigin = 'https://sso.crunchyroll.com';
const loginPath = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:welcome(?:\/(?:login|signin))?|login|signin)(?:\/(?:password|email))?\/?$/i;
const authOrigin = url => [origin, loginOrigin].includes(url.origin);
const knownLogin = url => authOrigin(url) && loginPath.test(url.pathname);
const verificationPath = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:verify-?email|verify-?device|device-verification|security-verification|mfa)(?:\/|$)/i;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const signedInUrl = url => url.origin === origin && !knownLogin(url) &&
  !/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:welcome\/)?(?:login|signin)(?:\/|$)/i.test(url.pathname);
const chromeCrash = error => /CHROME_TAB_CRASHED|page crashed|target crashed|target page, context or browser has been closed|(?:target|session) closed/i.test(error?.message || '');

function startupFailure(error) {
  if (chromeCrash(error)) return 'CHROME_TAB_CRASHED';
  if (error?.message?.includes('chromium.connectOverCDP')) return 'CHROME_DEBUG_CONNECTION_FAILED';
  const networkCode = error?.message?.match(/net::(ERR_[A-Z0-9_]+)/)?.[1];
  if (networkCode) return 'CHROME_NAVIGATION_' + networkCode;
  if (error?.name === 'TimeoutError') return 'CHROME_STARTUP_TIMEOUT';
  return /^[A-Z][A-Z0-9_]+$/.test(error?.message) ? error.message : 'CHECK_CHROME_SESSION_AND_WORKER_SETTINGS';
}

// A recovery hold survives a hosted worker/Chrome restart. No PINs or account data are stored.
function recoveryGuard(file) {
  let pending = Boolean(file && fs.existsSync(file));
  let loginUsed = false, profileUsed = false, unlockedUsed = false;
  if (pending) try {
    const value = fs.readFileSync(file, 'utf8').trim();
    const parts=value.split(',');
    const valid=parts.every(p=>['recovery','login-attempted','profile-attempted','unlocked-attempted'].includes(p));
    loginUsed=!valid||parts.includes('login-attempted');
    profileUsed=!valid||parts.includes('profile-attempted');
    unlockedUsed=!valid||parts.includes('unlocked-attempted');
  } catch { loginUsed = true; profileUsed = true; unlockedUsed=true; }
  function persist(login,profile,unlocked=unlockedUsed) {
    const value = [login?'login-attempted':'',profile?'profile-attempted':'',unlocked?'unlocked-attempted':''].filter(Boolean).join(',');
    if(file) try { fs.writeFileSync(file,(value || 'recovery')+'\n',{mode:0o600}); }
    catch(error) { console.warn('CHROME_RECOVERY_HOLD_WRITE_FAILED',error.code || error.name); return false; }
    return true;
  }
  return {
    get pending() { return pending; },
    enter() {
      if (pending) return;
      pending = true;
      loginUsed = false;
      profileUsed = false;
      unlockedUsed = false;
      if (file) try { fs.writeFileSync(file, 'recovery\n', { mode: 0o600 }); }
      catch (error) { console.warn('CHROME_RECOVERY_HOLD_WRITE_FAILED', error.code || error.name); }
    },
    allowLogin(explicitRetry = false) {
      if (!pending) return true;
      if (loginUsed && !explicitRetry) return false;
      // Persist before submitting credentials so a crash/restart cannot loop.
      if (!persist(true,profileUsed)) return false;
      loginUsed = true;
      return true;
    },
    allowProfile() {
      if (!pending || profileUsed) return false;
      if (!persist(loginUsed,true)) return false;
      profileUsed = true;
      return true;
    },
    // One independent non-PIN entry after recovery. This never replenishes
    // the login or PIN budget, even when a previous crash used that budget.
    allowUnlocked() {
      if(!pending||unlockedUsed)return false;
      if(!persist(loginUsed,profileUsed,true))return false;
      unlockedUsed=true;return true;
    },
    verified() {
      if (!pending) return;
      if (file) try { fs.rmSync(file, { force: true }); }
      catch (error) { console.warn('CHROME_RECOVERY_HOLD_CLEAR_FAILED', error.code || error.name); return; }
      pending = false;
    }
  };
}

// Live picker names are only entry candidates, never mutation targets.
function recoveryEntryCandidates(options, visibleNames=[]){
 const excluded=new Set(options.avoidProfiles||[]);
 const pinned=new Set(options.pinned||[]);
 const names=[...new Set([...(options.names||[]),...visibleNames])].filter(n=>typeof n==='string'&&n.trim()===n&&n&&n.length<=60&&!excluded.has(n)&&!pinned.has(n));
 const locked=[...pinned].filter(n=>typeof n==='string'&&n&&!excluded.has(n));
 return [...names.map(name=>({name,isPinned:false})),...locked.map(name=>({name,isPinned:true}))];
}

function stopUnless(condition, code) {
  if (!condition) throw Error(code);
}

async function openChrome(environment) {
  const { chromium } = require(process.argv[2] || 'playwright');
  const profile = environment.CRUNCHYROLL_CHROME_DIR;
  stopUnless(profile && path.isAbsolute(profile), 'SET_CHROME_PROFILE_DIRECTORY');
  const hostedPort = environment.CRUNCHYROLL_CHROME_DEBUG_PORT;
  let address;
  if (hostedPort) {
    stopUnless(/^\d{1,5}$/.test(hostedPort) && Number(hostedPort) > 0 && Number(hostedPort) <= 65535, 'INVALID_CHROME_ENDPOINT');
    address = `http://127.0.0.1:${hostedPort}`;
  } else {
    const [port, endpoint] = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').trim().split(/\r?\n/);
    stopUnless(/^\d+$/.test(port) && /^\/devtools\/browser\/[\w-]+$/.test(endpoint || ''), 'INVALID_CHROME_ENDPOINT');
    address = `ws://127.0.0.1:${port}${endpoint}`;
  }
  const browser = await chromium.connectOverCDP(address, { timeout: 60000 });
  // Browser-level CDP reports termination status even when the renderer
  // cannot answer Playwright. Never log target IDs, URLs or page content.
  try {
    const diagnostics=await browser.newBrowserCDPSession();
    diagnostics.on('Target.targetCrashed',event=>{
      const status=String(event.status||'unknown').replace(/[^a-zA-Z0-9_-]/g,'_').slice(0,48)||'unknown';
      const code=Number.isSafeInteger(event.errorCode)?event.errorCode:0;
      console.warn('CR_CDP_TARGET_CRASH',status,code);
    });
    await diagnostics.send('Target.setDiscoverTargets',{discover:true});
    console.log('CR_CDP_DIAGNOSTICS_READY');
  }catch{console.warn('CR_CDP_DIAGNOSTICS_UNAVAILABLE');}
  const crunchyrollTabs = () => browser.contexts().flatMap(context => context.pages())
    .filter(page => authOrigin(new URL(page.url())));
  let tabs = crunchyrollTabs();
  if (hostedPort) {
    for (let i = 0; i < 20 && tabs.length === 0; i++) {
      await delay(500);
      tabs = crunchyrollTabs();
    }
    const [context, otherContext] = browser.contexts();
    if (!tabs.length && context && !otherContext) {
      const pages = context.pages();
      const authTabs = pages.filter(page => /(?:^|\.)crunchyroll\.com$/.test(new URL(page.url()).hostname));
      if (authTabs.length === 1) tabs = authTabs;
      else if (!authTabs.length) {
        const initial = pages.find(page => /^(?:about:blank|chrome:\/\/newtab\/?|chrome:\/\/new-tab-page\/?)$/.test(page.url()));
        const page = initial || await context.newPage();
        await page.goto(origin + '/discover', { waitUntil: 'domcontentloaded', timeout: 20000 });
        tabs = [page];
      }
    }
  }
  stopUnless(tabs.length === 1, 'KEEP_ONE_CRUNCHYROLL_TAB');
  tabs[0].setDefaultTimeout(12000);
  return tabs[0];
}

// Interpret explicit membership fields only; never infer expiry from a billing date.
function parseMembership(text){
 const lines=String(text||'').split(/\r?\n/).map(v=>v.trim().replace(/\s+/g,' ')).filter(Boolean).slice(0,250);
 const valueFor=(labels)=>{
  for(let i=0;i<lines.length;i++){
   const line=lines[i];
   for(const label of labels){
    if(line.toLowerCase()===label.toLowerCase())return lines[i+1]||'';
    if(line.toLowerCase().startsWith(label.toLowerCase()+':'))return line.slice(label.length+1).trim();
   }
  }
  return '';
 };
 const status=valueFor(['Membership status','Subscription status','Current membership status']);
 const plan=valueFor(['Current plan','Membership plan','Plan','Membership type','Your plan','Current membership']);
 const renewal=valueFor(['Auto renewal','Auto-renewal','Automatic renewal','Auto renew']);
 const date=v=>/^(?:\d{4}-\d{2}-\d{2}|\d{1,2}[/.]\d{1,2}[/.]\d{2,4}|[A-Za-z]{3,9} \d{1,2},? \d{4}|\d{1,2} [A-Za-z]{3,9} \d{4})$/.test(v)?v:'Unavailable';
 const knownPlan=['Fan','Mega Fan','Ultimate Fan','Free'].find(p=>p.toLowerCase()===plan.toLowerCase())||'Unavailable';
 return {status:knownPlan==='Free'||/^(inactive|expired|no active membership|free)$/i.test(status)?'Inactive':/^active$/i.test(status)?'Active':'Unavailable',
  plan:knownPlan,expiry:date(valueFor(['Membership expiry','Membership expiration date','Expiration date','Membership ends','Membership ends on','Access ends','Expires on','Subscription ends','Valid until'])),
  billing:date(valueFor(['Next billing date','Next payment date','Next charge date','Billing date'])),
  renewal:/^(on|enabled|yes)$/i.test(renewal)?'On':/^(off|disabled|no)$/i.test(renewal)?'Off':'Unavailable'};
}

function controller(page) {
  let tabCrashed = false;
  let inactiveMembershipObserved = false;
  let scanStage='OUTSIDE_SCAN';
  const scanStep=stage=>{scanStage=stage;console.log('CR_PROFILE_SCAN_STAGE',stage);};
  page.on('crash', () => { tabCrashed = true; console.warn('CHROME_TAB_CRASH_EVENT');console.warn('CR_PROFILE_SCAN_CRASH_STAGE',scanStage); });
  const text = label => page.getByText(label, { exact: true }).filter({ visible: true });
  const deleteProfile = text(/^delete profile$/i);
  const field = page.getByLabel(/^profile name$/i).or(text(/^profile name$/i)
    .locator('xpath=ancestor::*[.//input][1]').locator('input')).filter({ visible: true });
  const done = text(/^done$/i);
  const save = page.getByRole('button', { name: /^(save(?: changes| profile)?|create(?: profile)?|add profile)$/i });
  const changeAvatar = page.locator('[aria-label="Change avatar image" i]').filter({ visible: true });
  const avatarPicker = page.getByRole('dialog').filter({ has: text(/^avatar selection$/i), visible: true });
  const pinPrompt = page.getByText(/\b(?:enter|type)\b[^\n]{0,45}\bpin\b/i).filter({ visible: true })
    .or(page.getByRole('dialog').filter({ hasText: /\bpin\b/i, visible: true }));
  const profilePicker = text(/^(?:who['’]s going on an adventure\?|who['’]s watching\??|choose (?:a|your) profile|select (?:a|your) profile)$/i);
  const profileGate = profilePicker.or(pinPrompt);
  const signInLabel = /^(?:log|sign)\s*in$/i;
  const authControls = label => page.getByRole('button', { name: label })
    .or(page.getByRole('link', { name: label })).or(page.getByRole('menuitem', { name: label }))
    .filter({ visible: true });
  const signInChallenge = page.locator('input[autocomplete="one-time-code"], iframe[src*="challenges.cloudflare.com"], iframe[title*="recaptcha challenge" i]')
    .filter({ visible: true })
    .or(text(/^(verify you are human|performing security verification|automated browser detected)$/i));
  const emailApproval = text(/^(?:check your (?:email|inbox)(?: for .+)?|verify your email(?: address)?|approve (?:this|the) (?:sign-in|login|activity)|confirm your (?:sign-in|login|activity))[.!]?$/i);
  const approvalComplete = text(/^(?:your )?(?:email(?: address)?|device) (?:has been |is )?(?:successfully )?(?:verified|approved)[.!]?$/i);
  async function tabRead(operation) {
    let timer;
    const deadline = new Promise((_resolve, reject) => {
      timer = setTimeout(() => {
        if(tabCrashed||page.isClosed())reject(Error('CHROME_TAB_CRASHED'));
        else reject(Error('CHROME_OPERATION_TIMEOUT'));
      }, 15000);
    });
    try { return await Promise.race([operation, deadline]); }
    finally { clearTimeout(timer); }
  }
  const count = locator => tabRead(locator.count());
  const needsSignIn = () => !signedInUrl(new URL(page.url()));
  const needsProfile = async () => await count(profileGate) > 0;
  const waitForProfile = () => profileGate.first().waitFor({ state: 'hidden', timeout: 10000 }).catch(error => {
    if (error.name !== 'TimeoutError') throw error;
  });
  async function requiresVerification() {
    stopUnless(!tabCrashed && !page.isClosed(), 'CHROME_TAB_CRASHED');
    const url = new URL(page.url());
    if (!authOrigin(url)) return false;
    if (/^just a moment/i.test(await tabRead(page.title())) || await count(signInChallenge)) return true;
    if (verificationPath.test(url.pathname)) return !await count(approvalComplete);
    return (url.origin === loginOrigin || knownLogin(url)) && await count(emailApproval) > 0;
  }
  async function refreshSignIn(retry = false) {
    stopUnless(authOrigin(new URL(page.url())), 'CRUNCHYROLL_LOGIN_FORM_UNEXPECTED');
    if (retry) {
      const resend = authControls(/^(?:resend (?:verification )?(?:email|link)|send verification link|request (?:a )?new link)$/i);
      if (await requiresVerification() && await count(resend) === 1) {
        await resend.click({ timeout: 5000 });
        return;
      }
      await page.goto(origin + '/', { waitUntil: 'domcontentloaded', timeout: 15000 });
      return;
    }
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 15000 });
  }

  async function guard() {
    stopUnless(!await requiresVerification(), 'VERIFICATION_REQUIRED');
    stopUnless(!needsSignIn(), 'SIGN_IN_REQUIRED');
  }
  async function open(route) {
    await guard();
    if (new URL(page.url()).pathname !== route) {
      await page.goto(origin + route, { waitUntil: 'domcontentloaded' });
    }
    await guard();
  }
  async function accountEmail() {
    await guard();
    stopUnless(!await needsProfile(), 'CRUNCHYROLL_PROFILE_SELECTION_REQUIRED');
    await open('/account/email');
    const emailText = page.getByText(/@[a-z\d.-]+\.[a-z]{2,}/i).filter({ visible: true });
    await emailText.or(profileGate).first().waitFor({ timeout: 10000 }).catch(() => {});
    await guard();
    stopUnless(!await count(profileGate), 'CRUNCHYROLL_PROFILE_SELECTION_REQUIRED');
    stopUnless(/^\/account\/email\/?$/.test(new URL(page.url()).pathname), 'OPEN_A_PROFILE_BEFORE_ACCOUNT_SETTINGS');
    const main = page.getByRole('main').filter({ visible: true });
    const content = await (await count(main) === 1 ? main : page.locator('body')).innerText();
    const addresses = new Set(content.split(/[\s<>()\[\],:]+/)
      .map(word => word.replace(/^["']+|["'.]+$/g, '').toLowerCase())
      .filter(word => /^[a-z\d.!#$%&'+/=?^_`{|}~-]+@[a-z\d-]+(?:\.[a-z\d-]+)+$/i.test(word)));
    stopUnless(addresses.size === 1, 'ACCOUNT_EMAIL_NOT_VISIBLE_OR_AMBIGUOUS');
    return [...addresses][0];
  }

  async function membershipInfo(expected){
    stopUnless(await accountEmail()===expected,'CRUNCHYROLL_EMAIL_DOES_NOT_MATCH_WORKER_KEY');
    const links=page.getByRole('link',{name:/^membership info$/i}).filter({visible:true});
    let destination=origin+'/account/membership';
    if(await count(links)===1){
      const href=await links.getAttribute('href');
      if(href){
        const url=new URL(href,origin);
        stopUnless(url.origin===origin&&/^\/account\/(?:membership|membership-info)\/?$/.test(url.pathname),'MEMBERSHIP_PAGE_UNVERIFIED');
        destination=url.href;
      }
    }
    await guard();
    await page.goto(destination,{waitUntil:'domcontentloaded',timeout:15000});
    await guard();
    stopUnless(!await needsProfile(),'CRUNCHYROLL_PROFILE_SELECTION_REQUIRED');
    const url=new URL(page.url());
    stopUnless(url.origin===origin&&/^\/account\/(?:membership|membership-info)\/?$/.test(url.pathname),'MEMBERSHIP_PAGE_UNVERIFIED');
    const heading=page.getByRole('heading',{name:/^(?:membership info|membership information|membership|subscription)$/i}).filter({visible:true});
    const main=page.getByRole('main').filter({visible:true});
    await heading.or(main).first().waitFor({timeout:10000}).catch(()=>{});
    await guard();
    stopUnless(!await needsProfile(),'CRUNCHYROLL_PROFILE_SELECTION_REQUIRED');
    const landed=new URL(page.url());
    stopUnless(landed.origin===origin&&/^\/account\/(?:membership|membership-info)\/?$/.test(landed.pathname),'MEMBERSHIP_PAGE_UNVERIFIED');
    // Wait for a recognized field to render; missing/ambiguous values stay unavailable.
    let result;
    for(let i=0;i<10;i++){
      const scope=await count(main)===1?main:page.locator('body');
      result=parseMembership(await tabRead(scope.innerText()));
      if(Object.values(result).some(v=>v!=='Unavailable'))break;
      await delay(400);
    }
    // Return only allowlisted membership fields. Never transmit raw page text or billing credentials.
    stopUnless(await accountEmail()===expected,'CRUNCHYROLL_EMAIL_DOES_NOT_MATCH_WORKER_KEY');
    return membershipWithObservedStatus(result);
  }

  function membershipWithObservedStatus(result) {
    return inactiveMembershipObserved && result.status === 'Unavailable' ? { ...result, status: 'Inactive' } : result;
  }

  async function resubscribeNotice() {
    if (new URL(page.url()).origin !== origin) return null;
    const title = text(/^continue using all your profiles by resubscribing$/i);
    const dismiss = page.locator('[data-t="premium-locked-modal-cancel-btn"]').filter({ visible: true });
    if (await count(title) !== 1 || await count(dismiss) !== 1) return null;
    inactiveMembershipObserved = true;
    return { title, dismiss };
  }

  async function enterPrimaryFromResubscribe(notice, primaryPin, exclude, authorizeClick, authorizePin, getPassword) {
    await guard();
    if (!notice || !await notice.title.count()) return 'unmatched';
    await notice.dismiss.click({ timeout: 5000 });
    await notice.title.waitFor({ state: 'hidden', timeout: 5000 });
    await guard();
    if (!await profilePicker.count() || await pinPrompt.count()) return 'unmatched';

    // In the site's premium-locked picker, only the eligible primary profile
    // can enter. Require exactly one eligible tile before using the primary PIN.
    const primary = page.locator('[data-t="profile-button"]:not(.erc-profile-item--is-premium-locked)').filter({ visible: true });
    if (await count(primary) !== 1) return 'unmatched';
    const label = primary.locator('[data-t="profile-name"]');
    if (await count(label) !== 1 || exclude.includes((await label.innerText()).trim()) || !authorizeClick()) return 'unmatched';
    await primary.click({ timeout: 5000 });
    for (let i = 0; i < 20; i++) {
      await guard();
      if (await count(pinPrompt)) {
        if (!authorizePin()) return 'form';
        const result = /^\d{4}$/.test(primaryPin) ? await enterProfilePin(primaryPin) : 'rejected';
        return result === 'rejected' ? enterPrimaryWithAccountPassword(getPassword) : result;
      }
      if (!await count(profileGate)) return 'selected';
      await delay(250);
    }
    return 'form';
  }

  async function enterPrimaryWithAccountPassword(getPassword) {
    if (typeof getPassword !== 'function') return 'rejected';
    await guard();
    const pinDialog = page.getByRole('dialog').filter({ has: pinPrompt, visible: true });
    const forgot = pinDialog.getByRole('button', { name: /^forgot (?:your )?pin\??$/i })
      .or(pinDialog.getByRole('link', { name: /^forgot (?:your )?pin\??$/i })).filter({ visible: true });
    if (await count(pinDialog) !== 1 || await count(forgot) !== 1) return 'rejected';
    await forgot.click({ timeout: 4000 });
    await guard();
    // Only the site's profile access dialog is supported here. A setup/reset
    // dialog has different copy and must never receive an automated submission.
    const accessCopy = text(/^access your profile by entering the primary account password\.$/i);
    const dialog = page.getByRole('dialog').filter({ has: accessCopy, visible: true });
    try { await dialog.waitFor({ timeout: 5000 }); } catch { return 'form'; }
    const input = dialog.locator('input[type="password"]').filter({ visible: true });
    const submit = dialog.getByRole('button', { name: /^continue$/i }).filter({ visible: true });
    if (await count(dialog) !== 1 || await count(input) !== 1 || await count(submit) !== 1) return 'form';
    const safeTarget = control => tabRead(control.evaluate(el =>
      (!el.form || new URL(el.form.action, location.href).origin === location.origin) &&
      (!el.hasAttribute('formaction') || new URL(el.getAttribute('formaction'), location.href).origin === location.origin)));
    await guard();
    if (!await safeTarget(input) || !await safeTarget(submit)) return 'form';
    const password = await getPassword();
    if (!password) return 'form';
    await guard();
    await input.fill(password);
    await input.blur();
    await submit.click({ trial: true, timeout: 4000 });
    await guard();
    await submit.click({ timeout: 4000 });
    console.log('CR_PROFILE_STEP_ACCOUNT_PASSWORD');
    for (let i = 0; i < 20; i++) {
      await delay(250);
      try {
        await guard();
        const resetOffer=page.getByRole('dialog').filter({hasText:/\b(?:set|create|change|reset)\b[^\n]{0,60}\bpin\b/i,visible:true});
        const decline=resetOffer.getByRole('button',{name:/^no[ ,]*thanks[.!]?$/i}).filter({visible:true});
        if(await count(resetOffer)===1&&await count(decline)===1){await decline.click({timeout:4000});console.log('CR_PRIMARY_PIN_RESET_DECLINED');}
        if (!await count(dialog) && !await count(profileGate) && !await count(resetOffer)) return 'selected';
      } catch (error) {
        if (!/execution context was destroyed/i.test(error?.message || '')) throw error;
      }
    }
    return 'form';
  }

  // Choose the first LIVE tile only after verifying it is the actual primary
  // in Manage Profiles. Stock ordering is never used for the primary PIN.
  async function selectLivePrimary(options, primaryPin, authorizeClick, authorizePin, getPassword) {
    await guard();
    if(await count(pinPrompt)){
      await page.goto(origin+'/discover',{waitUntil:'domcontentloaded',timeout:15000});
      await guard();
    }
    await profilePicker.waitFor({timeout:5000}).catch(()=>{});
    if(await count(pinPrompt)||await count(profilePicker)!==1)return 'unmatched';
    await dismissCookieNotice();
    const tiles=page.locator('[data-t="profile-button"]').filter({visible:true});
    if(await count(tiles)<1||await count(tiles)>5)return 'unmatched';
    const label=tiles.first().locator('[data-t="profile-name"]');
    if(await count(label)!==1)return 'unmatched';
    const name=(await label.innerText()).trim();
    if(!name||(options.avoidProfiles||[]).includes(name))return 'unmatched';
    const manageButton=text(/^manage profiles$/i);
    if(await count(manageButton)!==1)return 'unmatched';
    await manageButton.click();
    const identity=await readTile(name);
    if(!identity.primary){await showManage();await done.click();return 'unmatched';}
    await showManage();
    await done.click();
    await profilePicker.waitFor({timeout:8000});
    await guard();
    const first=tiles.first().locator('[data-t="profile-name"]');
    if(await count(first)!==1||(await first.innerText()).trim()!==name||!authorizeClick())return 'unmatched';
    console.log('CR_PROFILE_STEP_LIVE_PRIMARY_VERIFIED');
    await tiles.first().click({timeout:5000});
    for(let i=0;i<25;i++){
      await guard();
      if(await count(pinPrompt)){
        if(!authorizePin())return 'form';
        const result=/^\d{4}$/.test(primaryPin)?await enterProfilePin(primaryPin):'rejected';
        if(result==='rejected'){
          console.log('CR_PROFILE_STEP_PRIMARY_PIN_REJECTED');
          return enterPrimaryWithAccountPassword(getPassword);
        }
        return result;
      }
      if(!await count(profileGate))return 'selected';
      await delay(250);
    }
    return 'form';
  }

  async function selectUnlockedProfile(names, {allowLivePicker=false, avoidProfiles=[], authorizeClick=()=>true}={}) {
    const returnToPicker=async()=>{
      await guard();
      if(await pinPrompt.count()){
        await page.goto(origin+'/discover',{waitUntil:'domcontentloaded',timeout:15000});
        await profilePicker.waitFor({timeout:5000}).catch(()=>{});
        await guard();
      }
      return !await pinPrompt.count()&&await profilePicker.count()===1;
    };
    if(!await returnToPicker())return false;
    await dismissCookieNotice();
    const visible=allowLivePicker?await page.locator('[data-t="profile-name"]').filter({visible:true}).allTextContents():[];
    const excluded=new Set(avoidProfiles);
    const candidates=[...new Set([...visible.map(n=>n.trim()),...names])].filter(n=>typeof n==='string'&&n&&n.length<=60&&!excluded.has(n)).slice(0,5);
    for(const name of candidates){
      if(!await returnToPicker())return false;
      const label=text(name);
      if(await label.count()!==1)continue;
      const locked=await label.evaluate(element=>{
        const tile=element.closest('[data-t="profile-button"], button, a, [role="button"], [tabindex]')||element.parentElement;
        if(!tile)return true;
        const lock='[aria-label*="locked" i], [aria-label*="profile pin" i], [title*="locked" i], [data-testid*="lock-icon" i]';
        return tile.matches(lock)||Boolean(tile.querySelector(lock));
      });
      if(locked)continue;
      if(!authorizeClick())break;
      console.log('CR_PROFILE_STEP_OPEN_ENTRY_ATTEMPT');
      try{await label.click({timeout:4000});}
      catch(error){if(error.name!=='TimeoutError')throw error;continue;}
      for(let i=0;i<20;i++){
        await guard();
        if(await pinPrompt.count()){
          console.log('CR_OPEN_ENTRY_PIN_REQUIRED_SKIP');
          if(!await returnToPicker())return false;
          break;
        }
        if(!await profilePicker.count()){
          await delay(500);
          if(!await profileGate.count())return true;
        }
        await delay(200);
      }
      if(!await returnToPicker())return false;
    }
    return false;
  }
  async function showManage() {
    await open(manage);
    await text(/^manage profiles$/i).waitFor();
    await done.waitFor();
  }
  async function edit(route) {
    await open(route);
    await text(/^edit profile$/i).waitFor();
    return (await field.inputValue()).trim();
  }
  async function readTile(name) {
    await showManage();
    const tile = text(name);
    stopUnless(await count(tile) === 1, 'STOCK_PROFILE_NOT_FOUND_ON_SITE');
    await tile.click();
    await text(/^edit profile$/i).waitFor();
    await guard();
    const route = new URL(page.url()).pathname;
    stopUnless(profileEditRoute.test(route) && (await field.inputValue()).trim() === name, 'EDIT_TARGET_MISMATCH');
    return { route, primary: await count(deleteProfile) === 0 };
  }

  async function scanRead(kind,name,index,restoreAccount){
    // Normal browser navigation in the existing authenticated work tab.
    // Keep every exact identity and completeness check; load all site assets.
    try{
      scanStep(kind==='email'?'EMAIL_CHECK':kind==='identity'?'IDENTITY_'+index:'MANAGE_OPEN');
      await page.goto(origin+(kind==='email'?'/account/email':manage),{waitUntil:'domcontentloaded',timeout:20000});
      await guard();
      if(kind==='email')return await readScanEmail(accountEmail,restoreAccount);
      if(kind==='identity')return await readTile(name);
      stopUnless(kind==='list','INCOMPLETE_PROFILE_SNAPSHOT');
      await showManage();
      scanStep('PICKER_OPEN');await done.click();
      await profilePicker.waitFor({timeout:8000});
      const labels=page.locator('[data-t="profile-name"]').filter({visible:true});
      await labels.first().waitFor({timeout:6000});
      return (await labels.allTextContents()).map(n=>n.trim());
    }finally{scanStage='OUTSIDE_SCAN';}
  }

  async function enterProfilePin(pin) {
    const dialog = page.getByRole('dialog').filter({ hasText: /\bpin\b/i, visible: true });
    const oneDialog = await dialog.count() === 1;
    const scope = oneDialog ? dialog : page;
    const inputs = scope.locator('input[inputmode="numeric"], input[type="password"], input[type="number"], input[maxlength="1"], input[maxlength="4"]')
      .filter({ visible: true });
    const count = await inputs.count();
    if (count !== 1 && count !== 4) return 'form';
    await guard();
    if (count === 1) await inputs.fill(pin);
    else for (let i = 0; i < 4; i++) await inputs.nth(i).fill(pin[i]);
    const rejected = page.getByText(/(?:incorrect|wrong|invalid)\s+(?:profile\s+)?pin|pin\s+(?:is\s+)?(?:incorrect|wrong|invalid)/i)
      .filter({ visible: true });
    await delay(600);
    if (await rejected.count()) return 'rejected';
    if (await pinPrompt.count()) {
      const submit = scope.getByRole('button', { name: /^(?:continue|unlock(?: profile)?|confirm(?: pin)?|submit(?: pin)?|enter(?: pin)?)$/i })
        .filter({ visible: true });
      if (await submit.count() === 1) await submit.click();
    }
    for (let i = 0; i < 25; i++) {
      if (await rejected.count()) return 'rejected';
      if (!await profileGate.count()) return 'selected';
      await delay(200);
    }
    return 'form';
  }

  async function selectPinnedProfile({ roster, pinned, names, selectionCandidates, renameReview,
    allowPartialRoster = false, avoidProfile = '', avoidProfiles=[] }, primaryPin, fetchPin) {
    async function returnToPicker() {
      await guard();
      if (await pinPrompt.count()) await page.goto(origin + '/discover', { waitUntil: 'domcontentloaded' });
      await profilePicker.waitFor({ timeout: 5000 }).catch(() => {});
      await guard();
      return !await pinPrompt.count() && await profilePicker.count() === 1;
    }
    if (!Array.isArray(roster) || !await returnToPicker()) return 'unmatched';
    const hasRoster = roster.length > 0;
    const candidateNames = [...new Set([...roster, ...(selectionCandidates || []), ...(pinned || []), ...(names || [])])]
      .filter(name => typeof name === 'string' && name);
    const from = renameReview?.from;
    const to = renameReview?.to;
    const previous = renameReview?.previous;
    const useRename = hasRoster && typeof from === 'string' && roster.includes(from) && typeof to === 'string' && to &&
      !roster.includes(to) && typeof previous === 'string' && previous &&
      await text(from).count() === 0 && await text(previous).count() === 0;
    const liveName = name => useRename && name === from ? to : name;
    if (hasRoster && !allowPartialRoster) {
      for (const name of roster) {
        if (typeof name !== 'string' || !name || await text(liveName(name)).count() !== 1) return 'unmatched';
      }
    }
    if (useRename && names?.includes(from) && liveName(from) !== avoidProfile && !avoidProfiles.includes(liveName(from))) {
      if (await selectUnlockedProfile([to])) return 'selected';
      if (!await returnToPicker()) return 'unmatched';
    }
    // The picker is an entry step. Before every mutation the worker still verifies the email and target names.
    const livePickerNames = allowPartialRoster ? [...new Set(
      (await page.locator('[data-t="profile-name"]').filter({ visible: true }).allTextContents()).map(name => name.trim())
    )].filter(Boolean).slice(0, 5) : [];
    const excluded=new Set([avoidProfile,...avoidProfiles]);
    const allowed = new Set([...candidateNames, ...livePickerNames].filter(name => !excluded.has(name)&&!excluded.has(liveName(name))));
    if (livePickerNames.length && await selectUnlockedProfile(livePickerNames.filter(name => !excluded.has(name)))) return 'selected';
    if (!await returnToPicker()) return 'unmatched';
    let primary;
    if (/^\d{4}$/.test(primaryPin)) {
      const manageButton = text(/^manage profiles$/i);
      if (await manageButton.count() === 1) {
        await manageButton.click();
        for (const name of allowed) {
          await showManage();
          if (await text(liveName(name)).count() !== 1) continue;
          const candidate = await readTile(liveName(name));
          if (candidate.primary) { primary = name; break; }
        }
        await showManage();
        await done.click();
        await profilePicker.waitFor();
      }
    }
    const candidates = [...new Set([primary, ...(pinned || []), ...(names || [])].filter(name => allowed.has(name)))];
    let rejected = false;
    for (const profile of candidates) {
      const tile = text(liveName(profile));
      if (!await returnToPicker()) return rejected ? 'rejected' : 'unmatched';
      if (await tile.count() !== 1) continue;
      const storedPins = await fetchPin(profile);
      const pinList = [...new Set([...(profile === primary ? [primaryPin] : []),
        ...(Array.isArray(storedPins) ? storedPins : [storedPins])].filter(pin => /^\d{4}$/.test(pin)))];
      for (const pin of pinList) {
        await tile.click();
        let result = 'form';
        for (let i = 0; i < 20; i++) {
          if (await pinPrompt.count()) { result = await enterProfilePin(pin); break; }
          if (!await profilePicker.count()) { await delay(400); if (!await profileGate.count()) return 'selected'; }
          await delay(200);
        }
        if (result !== 'rejected') return result;
        rejected = true;
        if (!await returnToPicker()) return 'unmatched';
      }
    }
    return rejected ? 'rejected' : 'unmatched';
  }

  // Read the real picker rather than assuming the stock roster is current.
  // Only select visibly unlocked entries or use the existing exact saved PIN.
  // Account email is still verified before any job claim or profile mutation.
  async function selectRecoveryProfile(options, fetchPin, authorizeClick) {
    await guard();
    const returnToPicker=async()=>{
      await guard();
      if(await pinPrompt.count()){
        if(!options.allowLivePicker)return false;
        await page.goto(origin+'/discover',{waitUntil:'domcontentloaded',timeout:15000});
        await profilePicker.waitFor({timeout:5000}).catch(()=>{});
        await guard();
      }
      return !await pinPrompt.count()&&await profilePicker.count()===1;
    };
    if(!await returnToPicker())return 'unmatched';
    await dismissCookieNotice();
    const actual=options.allowLivePicker ? [...new Set((await page.locator('[data-t="profile-name"]').filter({visible:true}).allTextContents()).map(n=>n.trim()))].filter(Boolean).slice(0,5):[];
    const allowed=recoveryEntryCandidates(options,actual);
    if(!allowed.length)return 'no-safe-profile';
    let rejected=false;
    for(const {name,isPinned} of allowed){
      if(!await returnToPicker())return rejected?'rejected':'unmatched';
      const tile=text(name);
      if(await tile.count()!==1)continue;
      let pin='';
      if(isPinned){
        const values=await fetchPin(name);
        const pins=[...new Set((Array.isArray(values)?values:[values]).filter(v=>/^\d{4}$/.test(v)))];
        if(pins.length!==1)continue;
        pin=pins[0];
      }else{
        const locked=await tile.evaluate(element=>{
          const node=element.closest('button, a, [role="button"], [tabindex]')||element.parentElement;
          const selector='[aria-label*="locked" i], [aria-label*="profile pin" i], [title*="locked" i], [data-testid*="lock-icon" i]';
          return !node||node.matches(selector)||Boolean(node.querySelector(selector));
        });
        if(locked)continue;
      }
      if(await pinPrompt.count()||await profilePicker.count()!==1||await tile.count()!==1)return 'unmatched';
      if(!authorizeClick(isPinned)){console.log('CR_PROFILE_STEP_RECOVERY_BUDGET_USED');continue;}
      console.log(isPinned?'CR_PROFILE_STEP_SAVED_PIN':actual.includes(name)&&!(options.names||[]).includes(name)?'CR_PROFILE_STEP_LIVE_UNLOCKED':'CR_PROFILE_STEP_UNLOCKED');
      await tile.click({timeout:4000});
      for(let i=0;i<20;i++){
        await guard();
        if(await pinPrompt.count()){
          if(!pin){console.log('CR_UNEXPECTED_PROFILE_PIN');if(await returnToPicker())break;return 'form';}
          const result=await enterProfilePin(pin);
          if(result!=='rejected')return result;
          rejected=true;
          break;
        }
        if(!await profilePicker.count()){
          await delay(400);
          if(!await profileGate.count())return 'selected';
        }
        await delay(200);
      }
      if(rejected)continue;
      return 'form';
    }
    return rejected?'rejected':'unmatched';
  }

  async function dismissCookieNotice() {
    const policy = page.getByText(/^our site uses cookies and other technologies to run this site/i).filter({ visible: true });
    const notice = policy.locator('xpath=ancestor::*[.//button[normalize-space()="OK"]][1]');
    const ok = notice.getByRole('button', { name: /^ok$/i });
    if (await policy.count() === 1 && await ok.count() === 1) await ok.click({ timeout: 4000 });
  }

  const deleteError = page.locator('[role="alert"], [aria-live="assertive"]').filter({
    hasText: /(?:error|failed|could not|couldn't|can't|cannot|unable to|try again|something went wrong)/i, visible: true
  });

  async function waitForDeleteResult(title) {
    const result = await Promise.race([
      title.waitFor({ state: 'hidden' }).then(() => 'closed'),
      deleteError.first().waitFor().then(() => 'error')
    ]);
    if (result === 'error' || await count(deleteError)) {
      const error = Error('SITE_DELETE_REJECTED');
      error.diagnostic = await captureDeleteFeedback().catch(() => ({}));
      throw error;
    }
  }

  async function captureDeleteFeedback() {
    if (!/^\/profiles\/manage\/[\w-]+$/.test(new URL(page.url()).pathname)) return {};
    const alert = deleteError.first();
    const notice = await alert.innerText({ timeout: 500 }).catch(() => '');
    const deleteMessage = notice.replace(/\s+/g, ' ').trim()
      .replace(/[^\s@]+@[^\s@]+/g, '[email]')
      .replace(/https?:\/\/\S+/gi, '[link]')
      .replace(/\b\d{4,}\b/g, '[number]').slice(0, 300);
    const deleteScreenshot = await captureBrowserView().catch(() => '');
    return { deleteMessage, ...(deleteScreenshot ? { deleteScreenshot } : {}) };
  }

  async function captureBrowserView() {
    if (tabCrashed || page.isClosed() || new URL(page.url()).origin !== origin) return '';
    // Keep the context around an error or the profile picker visible in Telegram.
    const mask = [page.locator('input, textarea, [contenteditable]'),
      page.getByText(/[a-z\d._%+-]+@[a-z\d.-]+\.[a-z]{2,}/i)];
    for (const quality of [65, 42]) {
      const image = await page.screenshot({ type: 'jpeg', quality, scale: 'css', timeout: 3500, mask });
      if (image.length <= 450000) return image.toString('base64');
    }
    return '';
  }

  async function checkProfileReview(job, verifiedEmail) {
    try {
      stopUnless((verifiedEmail || await accountEmail()) === job.email, 'ACCOUNT_EMAIL_MISMATCH');
      await showManage();
      const target = job.targets[0];
      const oldName = target.liveName || target.oldName;
      const count = await text(oldName).count();
      if (job.reviewMode === 'rename') {
        const name = job.names[0];
        stopUnless(name && name !== oldName && count === 0 && await text(name).count() === 1,
          'RENAMED_PROFILE_NOT_UNIQUE');
        const { primary, route } = await readTile(name);
        stopUnless(!target.expectedRoute||route===target.expectedRoute,'RENAME_PROFILE_ID_CHANGED');
        return { outcome: 'renameVerified', primary, profileRoute: route };
      }
      stopUnless(count <= 1, 'DUPLICATE_OLD_PROFILE_NAME');
      const replacement = job.names[0];
      stopUnless(!replacement || replacement === oldName || !await text(replacement).count(), 'REPLACEMENT_NAME_ALREADY_EXISTS');
      if (job.reviewMode === 'rename-unconfirmed') {
        stopUnless(count === 1, 'ORIGINAL_PROFILE_NAME_NOT_VERIFIED');
        return { outcome: 'present' };
      }
      if (count === 0) return { outcome: 'missing' };
      // Seeing the unique old name only cancels the previous job and releases its reservation.
      return { outcome: 'present' };
    } catch (error) {
      const reason = tabCrashed || chromeCrash(error) ? 'CHROME_TAB_CRASHED' :
        /^[A-Z][A-Z0-9_]{0,55}$/.test(error.message) ? error.message : 'CHECK_MANAGE_PROFILES_FAILED';
      return { outcome: 'uncertain', reason };
    }
  }

  async function chooseAvatar(excludeCurrent = false) {
    if (await count(changeAvatar) !== 1) return false;
    await dismissCookieNotice();
    const currentImage=excludeCurrent?await changeAvatar.evaluate(el=>el.querySelector('img')?.getAttribute('src')||null):null;
    await changeAvatar.click();
    await avatarPicker.waitFor({ timeout: 5000 });
    const choices = avatarPicker.locator('[role="radio"], button:has(img[src]), [role="button"]:has(img[src])')
      .filter({ visible: true });
    await choices.first().waitFor({ timeout: 5000 }).catch(() => {});
    await guard();
    const available = await count(choices);
    if (!available) {
      // Crunchyroll preselects an avatar on the create form.
      await avatarPicker.getByRole('button', { name: /^cancel$/i }).click();
      return false;
    }
    const candidates=excludeCurrent?await choices.evaluateAll((els,current)=>els.flatMap((el,i)=>{
      const image=el.querySelector('img')?.getAttribute('src');
      return el.getAttribute('aria-checked')==='true'||el.getAttribute('aria-selected')==='true'||(current&&image===current)?[]:[i];
    }),currentImage):Array.from({length:available},(_,i)=>i);
    if(!candidates.length){
      await avatarPicker.getByRole('button',{name:/^cancel$/i}).click();
      return false;
    }
    await choices.nth(candidates[Math.floor(Math.random()*candidates.length)]).click();
    if (await count(avatarPicker)) await avatarPicker.getByRole('button', { name: /^save$/i }).click();
    await avatarPicker.waitFor({ state: 'hidden' });
    return true;
  }

  async function createProfile(name, beforeSubmit) {
    const add = text(/^add new(?: profile)?$/i).or(page.getByRole('button',{name:/^add(?: new)? profile$/i})).filter({visible:true});
    for(let attempt=0;attempt<2;attempt++){
      try{
        await showManage();
        await done.click();
        // The picker headline varies across locales and UI versions; the unique add control is the gate.
        await add.or(profilePicker).first().waitFor({timeout:8000});
        await guard();
        await add.first().waitFor({timeout:8000});
        stopUnless(await count(add)===1,'ADD_PROFILE_CONTROL_AMBIGUOUS');
        await add.click();
        await field.waitFor({timeout:8000});
        await guard();
        break;
      }catch(error){
        if(chromeCrash(error)||attempt===1||['NO_FREE_CRUNCHYROLL_PROFILE_SLOT','ADD_PROFILE_CONTROL_AMBIGUOUS'].includes(error.message))throw error;
        console.warn('CR_ADD_PROFILE_NAV_RETRY');
        await guard();
      }
    }
    const createUrl = page.url();
    let avatarChosen = false;
    try { avatarChosen = await chooseAvatar(); }
    catch (error) {
      if (chromeCrash(error)) throw error;
      await guard();
      await page.goto(createUrl, { waitUntil: 'domcontentloaded' });
      await guard();
    }
    await field.fill(name);
    await save.click({ trial: true });
    await guard();
    await beforeSubmit(avatarChosen);
    await guard();
    await save.click();
    await text(name).waitFor();
    return readTile(name);
  }

  async function renewDeleteSession(credentials, renewal = {}, verifiedEmail) {
    if (!renewal.signedOut && !knownLogin(new URL(page.url()))) {
      stopUnless((verifiedEmail || await accountEmail()) === credentials.email, 'ACCOUNT_EMAIL_MISMATCH');
      renewal.failure = 'CRUNCHYROLL_LOGOUT_PAGE_FAILED';
      await showManage();
      await done.click();
      await profilePicker.waitFor({ timeout: 6000 });
      renewal.failure = 'CRUNCHYROLL_LOGOUT_CONTROL_MISSING';
      const label = /^(?:log|sign)\s*out$/i;
      const controls = authControls(label);
      const logoutText = text(label);
      await controls.or(logoutText).first().waitFor({ timeout: 5000 });
      const logout = await count(controls) ? controls.first() : logoutText.first();
      renewal.failure = 'CRUNCHYROLL_LOGOUT_NOT_CONFIRMED';
      await logout.click({ timeout: 6000 });
      const signInControl = authControls(signInLabel).first();
      let confirmed = await Promise.any([
        page.waitForURL(knownLogin, { timeout: 6000 }),
        signInControl.waitFor({ timeout: 6000 })
      ]).then(() => true, () => false);
      stopUnless(!tabCrashed, 'CHROME_TAB_CRASHED');
      if (!confirmed) {
        // Some sessions land on the home page with the sign-in link inside a menu.
        await page.goto(origin + '/account/email', { waitUntil: 'domcontentloaded' });
        confirmed = await Promise.any([
          page.waitForURL(knownLogin, { timeout: 5000 }),
          signInControl.waitFor({ timeout: 5000 })
        ]).then(() => true, () => false);
      }
      stopUnless(!tabCrashed, 'CHROME_TAB_CRASHED');
      stopUnless(confirmed, 'CRUNCHYROLL_LOGOUT_NOT_CONFIRMED');
    }
    renewal.signedOut = true;
    await renewal.report?.('signedOut');
    renewal.failure = 'CRUNCHYROLL_LOGIN_FORM_FAILED';
    await signIn(credentials, async () => {
      renewal.failure = 'CRUNCHYROLL_LOGIN_SUBMIT_FAILED';
      await renewal.report?.('signingIn');
      renewal.loginSubmitted = true;
    });
    renewal.loginCompleted = true;
  }

  async function signIn(credentials, beforeSubmit = () => {}, {fresh=false}={}) {
    inactiveMembershipObserved = false;
    stopUnless(!await requiresVerification(), 'VERIFICATION_REQUIRED');
    // Start from the actual first-party login state. Only a deliberate retry requests a fresh journey.
    await enterLogin(page,{knownLogin,verification:requiresVerification,read:tabRead,delay,fresh,trace:code=>console.log(code)});
    const network=watchAuthNetwork(page,code=>console.log(code));
    try{
      await adaptiveSignIn(page,credentials,{
        allowed:knownLogin,verification:requiresVerification,read:tabRead,delay,
        dismissConsent:dismissCookieNotice,
        beforeSubmit:async()=>{await beforeSubmit();network.arm();},
        trace:code=>console.log(code)
      });
      console.log('CR_LOGIN_STEP_WAIT_REDIRECT');
      const deadline = Date.now() + 30000;
      do {
        stopUnless(!await requiresVerification(), 'VERIFICATION_REQUIRED');
        const url=new URL(page.url());
        stopUnless(authOrigin(url),'CRUNCHYROLL_LOGIN_REDIRECT_UNEXPECTED');
        if (!needsSignIn()) {console.log('CR_LOGIN_STEP_REDIRECTED');return;}
        const alerts=page.getByRole('alert').or(page.locator('[aria-live="assertive"], [data-t*="error"], [data-testid*="error"]')).filter({visible:true});
        const alertText=await tabRead(alerts.allTextContents()).catch(error=>{if(chromeCrash(error))throw error;return [];});
        const errorCode=classifyLoginFailure(alertText.join(' '));
        if(errorCode)throw Error(errorCode);
        await delay(500);
      } while (Date.now() < deadline);
      throw Error(network.failure());
    }finally{network.finish();}
  }


  // Synced Stock identities use the immutable edit route rather than a
  // customer-controlled display name. Never use picker order as an identity.
  async function renameByIdentity(job,emit,progress){
    const targets=job.targets.map((t,i)=>({...t,name:job.names[i]}));
    stopUnless(targets.length>0&&targets.length===job.names.length&&
      targets.every(t=>profileEditRoute.test(t.expectedRoute))&&
      new Set(targets.map(t=>t.expectedRoute)).size===targets.length,
      'PROFILE_IDENTITY_UNCONFIRMED');
    const inspect=async route=>{
      stopUnless(profileEditRoute.test(route),'PROFILE_IDENTITY_UNCONFIRMED');
      const currentName=await edit(route);
      await guard();
      stopUnless(new URL(page.url()).origin===origin&&new URL(page.url()).pathname===route&&
        typeof currentName==='string'&&currentName.length>0,'PROFILE_IDENTITY_CHANGED');
      return {route,primary:await count(deleteProfile)===0,currentName};
    };
    const preflight=async target=>{
      const live=await inspect(target.expectedRoute),previous=progress.get(target.profileId);
      stopUnless(!previous||(previous.route===live.route&&previous.primary===live.primary),
        'RENAME_PROFILE_ID_CHANGED');
      stopUnless(!previous?.verified||live.currentName===target.name,'PREVIOUS_RENAME_NAME_CHANGED');
      await showManage();
      stopUnless(await count(text(target.name))===(live.currentName===target.name?1:0),
        'NEW_NAME_ALREADY_EXISTS_ON_SITE');
      return live;
    };
    for(const target of targets)await preflight(target);
    await emit('roster');
    for(const target of targets){
      const prior=progress.get(target.profileId);
      const checked=await preflight(target);
      let live=await inspect(target.expectedRoute);
      stopUnless(live.currentName===checked.currentName&&live.primary===checked.primary,'PROFILE_CHANGED_DURING_RENAME');
      if(prior?.verified)continue;
      await emit('opened',target);
      const checkpoint={profileId:target.profileId,route:live.route,primary:live.primary,verified:false};
      if(live.currentName!==target.name){
        await dismissCookieNotice();
        // Use the existing avatar picker on the already verified edit route.
        await emit('renaming',target,target.name,checkpoint);
        progress.set(target.profileId,checkpoint);
        try {
          if(await chooseAvatar(true))await emit('avatarChosen',target,target.name);
          else console.warn('CR_RENAME_AVATAR_UNAVAILABLE');
        } catch(error) {
          if(chromeCrash(error))throw error;
          await guard();
          await edit(target.expectedRoute);
          console.warn('CR_RENAME_AVATAR_UNAVAILABLE');
        }
        await guard();
        stopUnless(new URL(page.url()).pathname===target.expectedRoute,'PROFILE_IDENTITY_CHANGED');
        await field.fill(target.name);
        await save.click({trial:true});
        await guard();
        await emit('renaming',target,target.name,checkpoint);
        progress.set(target.profileId,checkpoint);
        await guard();
        await save.click();
        await page.waitForURL(url=>url.origin===origin&&url.pathname!==live.route,
          {waitUntil:'domcontentloaded',timeout:5000}).catch(error=>{if(error.name!=='TimeoutError')throw error;});
      }
      const verified=await inspect(target.expectedRoute);
      stopUnless(verified.currentName===target.name&&verified.primary===checkpoint.primary,'RENAME_NOT_VERIFIED');
      checkpoint.verified=true;
      progress.set(target.profileId,checkpoint);
      await emit('renamed',target,target.name,checkpoint);
    }
    for(const target of targets){
      const verified=await inspect(target.expectedRoute),checkpoint=progress.get(target.profileId);
      stopUnless(checkpoint?.verified&&verified.currentName===target.name&&verified.primary===checkpoint.primary,'FINAL_NAMES_NOT_VERIFIED');
    }
    await guard();
    await emit('verified');
    return {outcome:'success',changes:targets.map(t=>({profileId:t.profileId,name:t.name,
      primary:progress.get(t.profileId).primary,profileRoute:t.expectedRoute}))};
  }

  async function renameProfiles(job, emit, progress) {
    if(job.mode==='rename'&&job.targets.length&&job.targets.every(t=>profileEditRoute.test(t.expectedRoute||''))){
      return await renameByIdentity(job,emit,progress);
    }
    if(job.identitySynced)throw Error('PROFILE_IDENTITY_UNCONFIRMED');
    const targets = job.targets.map((target, index) => ({
      ...target, currentName: target.liveName || target.oldName, name: job.names[index]
    }));
    const legacyVerified = new Set(job.verifiedRenameIds || []);

    // Check the whole batch from the list before opening an editor. The edit
    // route is recorded when Save is first sent and reused after a crash.
    await showManage();
    await text(targets[0].currentName).or(text(targets[0].name)).first().waitFor();
    for (const target of targets) {
      const { profileId, currentName, oldName, name } = target;
      const checkpoint = progress.get(profileId);
      const wasVerified = checkpoint?.verified || legacyVerified.has(profileId);
      const oldCount = await count(text(currentName));
      const newCount = await count(text(name));
      if (currentName !== oldName) {
        stopUnless(await count(text(oldName)) === 0, 'STOCK_NAME_STILL_EXISTS_ON_SITE');
      }
      stopUnless(newCount === 0 || checkpoint || wasVerified, 'NEW_NAME_ALREADY_EXISTS_ON_SITE');
      stopUnless(oldCount + newCount === 1 && (!wasVerified || newCount === 1), 'RENAME_PROFILE_NAME_MISMATCH');
    }
    await emit('roster');

    for (const target of targets) {
      const { profileId, currentName, name } = target;
      let checkpoint = progress.get(profileId);
      if (checkpoint?.verified) continue;
      await showManage();
      const alreadySaved = await count(text(name)) === 1;
      stopUnless(!alreadySaved || checkpoint || legacyVerified.has(profileId), 'NEW_NAME_ALREADY_EXISTS_ON_SITE');
      const profile = await readTile(alreadySaved ? name : currentName);
      stopUnless(!target.expectedRoute||profile.route===target.expectedRoute,'PROFILE_IDENTITY_CHANGED');
      stopUnless(!checkpoint || (profile.route === checkpoint.route && profile.primary === checkpoint.primary),
        'RENAME_PROFILE_ID_CHANGED');
      await emit('opened', target);
      checkpoint ||= { profileId, ...profile, verified: false };
      if (!alreadySaved) {
        await dismissCookieNotice();
        await field.fill(name);
        await save.click({ trial: true });
        await guard();
        await emit('renaming', target, name, checkpoint);
        progress.set(profileId, checkpoint);
        await guard();
        await save.click();
        // Give the site's Save handler time to return to the list before
        // navigating away. Most saves land on the list without a full reload.
        await page.waitForURL(url => url.origin === origin && url.pathname !== profile.route,
          { waitUntil: 'domcontentloaded', timeout: 5000 }).catch(error => {
          if (error.name !== 'TimeoutError') throw error;
        });
      }
      await showManage();
      await text(name).waitFor();
      stopUnless(await count(text(name)) === 1 && await count(text(currentName)) === 0, 'RENAME_NOT_VERIFIED');
      checkpoint.verified = true;
      progress.set(profileId, checkpoint);
      await emit('renamed', target, name, checkpoint);
    }

    await guard();
    for (const target of targets) {
      stopUnless(await count(text(target.name)) === 1 && await count(text(target.currentName)) === 0,
        'FINAL_NAMES_NOT_VERIFIED');
    }
    await emit('verified');
    return { outcome: 'success', changes: targets.map(({ profileId, name }) => ({
      profileId, name, primary: progress.get(profileId).primary, profileRoute: progress.get(profileId).route
    })) };
  }

  // Only set a PIN on the newly created, uniquely identified profile. Unknown
  // site layouts are stopped for review instead of clicking unrelated settings.
  const pinProfileMenu=page.locator('[data-t="profile-menu"],[data-t="profile-dropdown"],[data-t="profile-avatar"],button[aria-label*="profile menu" i],button[aria-label*="account menu" i],button[aria-label*="profile avatar" i],button[aria-label*="switch profile" i]').filter({visible:true});
  // The real site can render the picker above an Account Settings URL.
  // A PIN settings heading underneath it is not an actionable screen.
  const pinPickerOverlay=page.locator('.erc-scroll-block-overlay').filter({
    visible:true,has:page.locator('.erc-multiple-profiles-layout').filter({visible:true})
  });
  const pinAccountPath=url=>url.origin===origin&&/^\/account(?:\/|$)/.test(url.pathname);
  const pinSettingsPath=url=>url.origin===origin&&url.pathname==='/account/pin';
  const pinEmailPath=url=>url.origin===origin&&url.pathname==='/account/email';
  const pinNavControl=label=>page.getByRole('button',{name:label})
    .or(page.getByRole('link',{name:label}))
    .or(page.getByRole('menuitem',{name:label})).filter({visible:true});
  const headerPinAvatar=page.locator('header [data-t="header-tile"][role="button"][aria-haspopup]')
    .filter({visible:true,has:page.locator('img').filter({visible:true})});
  const pinAvatar=async()=>await count(headerPinAvatar)?headerPinAvatar:pinProfileMenu;
  const pinSidebarLink=(label,pathname)=>pinNavControl(label)
    .or(page.locator('a[href="'+pathname+'"]').filter({visible:true}));
  async function safePinNavigation(loc, reason, destination) {
    await loc.first().waitFor({state:'visible',timeout:12000}).catch(error=>{
      if(chromeCrash(error))throw error;
      throw Error(reason);
    });
    await guard();
    stopUnless(new URL(page.url()).origin===origin&&await count(loc)===1,reason);
    stopUnless(!await count(pinPickerOverlay),'PROFILE_PIN_PICKER_STILL_OPEN');
    const safe=await tabRead(loc.evaluate((el,path)=>{
      const link=el.closest('a[href]');
      if(!link)return !el.form;
      const target=new URL(link.href,location.href);
      return target.origin===location.origin&&(!path||target.pathname===path);
    },destination||''));
    stopUnless(safe,reason);
    try{await loc.click({timeout:8000});}
    catch(error){if(chromeCrash(error))throw error;throw Error(reason);}
    await guard();
  }
  async function waitPinDestination(predicate, reason) {
    await page.waitForURL(predicate,{timeout:12000}).catch(error=>{
      if(chromeCrash(error))throw error;
      throw Error(reason);
    });
    await guard();
    stopUnless(!await count(pinPickerOverlay),'PROFILE_PIN_PICKER_STILL_OPEN');
  }
  async function openPinAccountSettings(){
    if(pinAccountPath(new URL(page.url())))return;
    await safePinNavigation(await pinAvatar(),'PROFILE_PIN_PROFILE_MENU_UNCONFIRMED');
    await safePinNavigation(pinNavControl(/^(?:account )?settings$/i),'PROFILE_PIN_SETTINGS_UNCONFIRMED');
    await waitPinDestination(pinAccountPath,'PROFILE_PIN_SETTINGS_UNCONFIRMED');
    console.log('CR_PIN_STEP_ACCOUNT_SETTINGS_OPEN');
  }
  async function verifyPinAccountEmail(){
    await openPinAccountSettings();
    if(!pinEmailPath(new URL(page.url()))){
      await safePinNavigation(pinSidebarLink(/^email$/i,'/account/email'),
        'PROFILE_PIN_EMAIL_SIDEBAR_UNCONFIRMED','/account/email');
      await waitPinDestination(pinEmailPath,'PROFILE_PIN_EMAIL_SIDEBAR_UNCONFIRMED');
    }
    // accountEmail reads this exact route without a full-document navigation.
    stopUnless(pinEmailPath(new URL(page.url())),'PROFILE_PIN_EMAIL_SIDEBAR_UNCONFIRMED');
    return accountEmail();
  }
  async function switchPinProfile(){
    await guard();
    stopUnless(new URL(page.url()).origin===origin,'PROFILE_PIN_SETTINGS_ORIGIN_CHANGED');
    if(await count(pinPickerOverlay)===1&&await count(profilePicker)===1){
      console.log('CR_PIN_STEP_SWITCH_PROFILE');
      return true;
    }
    const switchLink=text(/^switch profiles?$/i);
    if(!await count(switchLink)){
      // Only known, unique profile menu/avatar controls. No arbitrary header clicks.
      const avatar=await pinAvatar();
      if(await count(avatar)===1){
        await avatar.click({timeout:5000});
        await switchLink.first().waitFor({timeout:5000}).catch(()=>{});
      }
    }
    if(await count(switchLink)===1){
      await switchLink.click({timeout:5000});
      await profilePicker.first().waitFor({timeout:8000}).catch(()=>{});
      await guard();
      if(await count(profilePicker)===1){console.log('CR_PIN_STEP_SWITCH_PROFILE');return true;}
    }
    // Existing verified roster navigation remains a safe fallback.
    await showManage();await done.click();
    await profilePicker.first().waitFor({timeout:8000});
    await guard();
    stopUnless(await count(profilePicker)===1,'PROFILE_PIN_PICKER_UNCONFIRMED');
    console.log('CR_PIN_STEP_SWITCH_PROFILE_FALLBACK');
    return true;
  }
  async function setupNewProfilePin(name, route, pin, email, getPassword, {
    primary=false,beforeMutation=async()=>{},remove=false,pickerReady=false,entryFromPicker=false,expectedRoute
  }={}) {
    stopUnless((remove?pin==='':/^\d{4}$/.test(pin))&&typeof getPassword==='function','PROFILE_PIN_REQUEST_INVALID');
    const checkOrigin=async()=>{
      for(let attempt=0;;attempt++){
        try{await guard();break;}
        catch(error){
          // A cross-document transition can briefly replace the DOM context.
          // Retry this read only. Never repeat a click or a submitted PIN.
          if(attempt===4||!/execution context was destroyed|cannot find context with specified id/i.test(error.message))throw error;
          await delay(100);
        }
      }
      stopUnless(new URL(page.url()).origin===origin,'PROFILE_PIN_SETTINGS_ORIGIN_CHANGED');
    };
    const control=label=>page.getByRole('button',{name:label}).or(page.getByRole('link',{name:label})).filter({visible:true});
    const at=async(reason,work)=>{try{return await work();}catch(error){if(chromeCrash(error)||/^[A-Z][A-Z0-9_]+$/.test(error.message))throw error;throw Error(reason);}};
    const one=async (loc,reason)=>at(reason,async()=>{await loc.first().waitFor({timeout:12000});stopUnless(await count(loc)===1,reason);return loc;});
    const hidden=(loc,reason)=>at(reason,()=>loc.waitFor({state:'hidden',timeout:12000}));
    const step=label=>console.log('CR_PIN_STEP_'+label);
    const safeTarget=async loc=>tabRead(loc.evaluate(el=>(!el.form||new URL(el.form.action,location.href).origin===location.origin)&&(!el.hasAttribute('formaction')||new URL(el.getAttribute('formaction'),location.href).origin===location.origin)));
    const click=async(loc,reason)=>{await one(loc,reason);await checkOrigin();stopUnless(await safeTarget(loc),reason);await at(reason,()=>loc.click({timeout:12000}));await checkOrigin();};
    const heading=text(name+', Manage Your Profile PIN');
    const challenge=text(/^enter your profile pin$/i);
        const pickerTile=()=>page.locator('[data-t="profile-name"]').filter({visible:true}).and(text(name));
    const toggle=async()=>{
      const named=page.getByRole('switch',{name:/^profile pin$/i}).or(page.getByRole('checkbox',{name:/^profile pin$/i})).filter({visible:true});
      if(await count(named))return named;
      // The observed settings card contains one PIN toggle. Accept an unlabeled
      // semantic switch only inside that exact card, not elsewhere on the page.
      const card=heading.locator('xpath=ancestor::*[.//*[@role="switch" or @role="checkbox" or (@type="checkbox" and self::input)]][1]');
      const visible=card.locator('[role="switch"],[role="checkbox"],input[type="checkbox"]').filter({visible:true});
      return await count(visible) ? visible : card.locator('input[type="checkbox"]');
    };
    const pinToggle=async reason=>{
      let toggleControl=await toggle();
      // Re-resolve the selector after the settings UI hydrates; do not freeze
      // the fallback locator while the actual named switch is still loading.
      for(let i=0;i<24;i++){
        if(await count(toggleControl)===1)break;
        await delay(250);
        toggleControl=await toggle();
      }
      try{
        await at(reason,()=>toggleControl.first().waitFor({state:'attached',timeout:12000}));
        stopUnless(await count(toggleControl)===1,reason);
      }catch(error){
        const counts=await page.locator('[role="switch"],[role="checkbox"],input[type="checkbox"],button[aria-checked]').evaluateAll(nodes=>({total:nodes.length,visible:nodes.filter(el=>!!el.getClientRects().length).length,native:nodes.filter(el=>el instanceof HTMLInputElement).length})).catch(()=>null);
        step(counts?'TOGGLE_COUNTS_'+counts.total+'_'+counts.visible+'_'+counts.native:'TOGGLE_COUNTS_UNAVAILABLE');
        throw error;
      }
      return toggleControl;
    };
    const toggleState=async()=>{
      const toggleControl=await pinToggle('PROFILE_PIN_TOGGLE_UNCONFIRMED');
      return tabRead(toggleControl.evaluate(el=>el.getAttribute('aria-checked')??(el instanceof HTMLInputElement?String(el.checked):null)));
    };
    const clickToggle=async reason=>{
      const input=await pinToggle(reason);
      await checkOrigin();
      stopUnless(await safeTarget(input),reason);
      // A native checkbox may be visually hidden inside a styled switch.
      // Resolve its actual associated label or semantic wrapper first.
      const label=input.locator('xpath=ancestor::label[1]').filter({visible:true});
      const labelId=await tabRead(input.evaluate(el=>
        el instanceof HTMLInputElement&&el.type==='checkbox'&&el.labels?.length===1 ? el.labels[0].htmlFor : null));
      const external=labelId&&/^[\w:-]{1,128}$/.test(labelId)?
        page.locator('label[for='+JSON.stringify(labelId)+']').filter({visible:true}):label;
      const wrapper=input.locator('xpath=ancestor::*[@role="switch" or @role="checkbox"][1]').filter({visible:true});
      let target=input;
      if(await count(external)===1){target=external;step('TOGGLE_LABEL');}
      else if(await count(label)===1){target=label;step('TOGGLE_WRAPPING_LABEL');}
      else if(await count(wrapper)===1){target=wrapper;step('TOGGLE_WRAPPER');}
      else step('TOGGLE_CONTROL');
      // Trial click is read-only: it checks visibility, stability and hit target.
      // If the native checkbox is not pointer-actionable, keyboard Space is
      // its standard activation, but only after verifying actual focus.
      await one(target,reason);
      stopUnless(await safeTarget(target),reason);
      const actionable=await target.click({trial:true,timeout:3500}).then(()=>true,()=>false);
      await checkOrigin();
      if(actionable){await click(target,reason);return;}
      const native=await tabRead(input.evaluate(el=>el instanceof HTMLInputElement&&el.type==='checkbox'&&!el.disabled));
      stopUnless(native,reason);
      await at(reason,()=>input.focus({timeout:3500}));
      stopUnless(await tabRead(input.evaluate(el=>el.ownerDocument.activeElement===el)),reason);
      step('TOGGLE_KEYBOARD');
      await checkOrigin();
      await at(reason,()=>input.press('Space',{timeout:3500}));
      await checkOrigin();
    };
    const openPicker=async()=>{
      await checkOrigin();
      // Use the established read-only roster navigation to reach the picker; never edit the profile.
      if(!await count(profilePicker)){await showManage();await done.click();}
      await one(profilePicker,'PROFILE_PIN_PICKER_UNCONFIRMED');
      stopUnless(!await count(challenge),'PROFILE_PIN_PICKER_UNCONFIRMED');
    };
    const select=async()=>{
      await openPicker();
      const pickerCount=await count(pinPickerOverlay);
      stopUnless(pickerCount<=1,'PROFILE_PIN_PICKER_UNCONFIRMED');
      const tile=pickerCount?pickerTile().and(pinPickerOverlay.locator('[data-t="profile-name"]')):pickerTile();
      await click(tile,'PROFILE_PIN_TARGET_SELECTION_FAILED');
      // The welcome animation can keep the picker visible briefly; wait for a real destination.
      for(let i=0;i<60;i++){
        await checkOrigin();
        if(await count(challenge)){
          stopUnless(new URL(page.url()).pathname==='/profiles/pin-access/'+route.split('/').at(-1)&&await count(text(name))===1,'PROFILE_PIN_TARGET_CHANGED');
          return 'locked';
        }
        if(!await count(profilePicker)&&!await count(pinPrompt)&&!await count(pinPickerOverlay)){
          const path=new URL(page.url()).pathname;
          if(!path.startsWith('/profiles/')){
            await delay(700);
            await checkOrigin();
            if(new URL(page.url()).pathname===path&&!await count(profileGate)&&!await count(pinPickerOverlay))return 'unlocked';
          }
        }
        await delay(250);
      }
      throw Error('PROFILE_PIN_TARGET_SELECTION_FAILED');
    };
    const passwordStep=async(phase)=>{
      step(phase+'_PASSWORD_DIALOG');
      const title=text(/^enter account password$/i);
      await one(title,'PROFILE_PIN_PASSWORD_HEADING_MISSING');
      await checkOrigin();
      const url=new URL(page.url());
      stopUnless(url.searchParams.get('modal')==='password-required'&&(url.pathname==='/account/pin'||url.pathname==='/profiles/pin-access/'+route.split('/').at(-1)),'PROFILE_PIN_PASSWORD_URL_MISMATCH');
      // The recorded Forgot PIN modal overlays the four underlying PIN fields.
      // Locate the smallest heading ancestor containing the account password
      // field, rather than counting every password input on the page.
      const scope=title.locator('xpath=ancestor::*[.//input[@type="password"] and .//*[self::button or self::a or @role="button"][translate(normalize-space(.),"ABCDEFGHIJKLMNOPQRSTUVWXYZ","abcdefghijklmnopqrstuvwxyz")="continue"]][1]');
      await one(scope,'PROFILE_PIN_PASSWORD_SCOPE_MISSING');
      const password=scope.locator('input[type="password"]').filter({visible:true});
      await one(password,'PROFILE_PIN_PASSWORD_FIELD_AMBIGUOUS');
      // The scope was identified by its literal Continue control. Use that
      // same DOM criterion, rather than requiring an accessible name match.
      const cont=scope.locator('xpath=.//*[self::button or self::a or @role="button"][translate(normalize-space(.),"ABCDEFGHIJKLMNOPQRSTUVWXYZ","abcdefghijklmnopqrstuvwxyz")="continue"]').filter({visible:true});
      stopUnless(await safeTarget(password),'PROFILE_PIN_PASSWORD_FORM_UNSAFE');
      const secret=await getPassword();
      stopUnless(typeof secret==='string'&&secret.length>0,'PROFILE_PIN_ACCOUNT_PASSWORD_UNAVAILABLE');
      const rejected=text(/^invalid password$/i);
      stopUnless(!await count(rejected),'PROFILE_PIN_PREVIOUS_PASSWORD_REJECTION');
      await checkOrigin();await at('PROFILE_PIN_PASSWORD_FILL_FAILED',()=>password.fill(secret,{timeout:12000}));
      step(phase+'_PASSWORD_SUBMIT');
      // Some controls are only rendered/enabled after input.
      await one(cont,'PROFILE_PIN_PASSWORD_CONTINUE_MISSING');
      stopUnless(await safeTarget(cont),'PROFILE_PIN_PASSWORD_FORM_UNSAFE');
      await click(cont,'PROFILE_PIN_PASSWORD_CONTINUE_UNCONFIRMED');
      for(let i=0;i<60;i++){
        await checkOrigin();
        stopUnless(!await count(rejected),'PROFILE_PIN_ACCOUNT_PASSWORD_REJECTED');
        if(!await count(title)){step(phase+'_PASSWORD_ACCEPTED');return;}
        await delay(250);
      }
      throw Error('PROFILE_PIN_PASSWORD_RESPONSE_UNCONFIRMED');
    };
    const pinSettings=async()=>{
      await checkOrigin();
      stopUnless(new URL(page.url()).pathname==='/account/pin','PROFILE_PIN_SETTINGS_UNCONFIRMED');
      await one(heading,'PROFILE_PIN_TARGET_CHANGED');
      stopUnless(!await count(pinPickerOverlay),'PROFILE_PIN_PICKER_STILL_OPEN');
    };
    const openPinSettings=async()=>{
      await checkOrigin();
      if(!pinSettingsPath(new URL(page.url()))){
        await openPinAccountSettings();
        if(!pinSettingsPath(new URL(page.url()))){
          await safePinNavigation(pinSidebarLink(/^profile pin$/i,'/account/pin'),
            'PROFILE_PIN_SIDEBAR_UNCONFIRMED','/account/pin');
          await waitPinDestination(pinSettingsPath,'PROFILE_PIN_SIDEBAR_UNCONFIRMED');
        }
        step('SETTINGS_VIA_MENU');
      }
      await pinSettings();
    };
    const verifyRemoval=async()=>{
      await pinSettings();
      stopUnless(await verifyPinAccountEmail()===email,'ACCOUNT_EMAIL_MISMATCH');
      await openPinSettings();
      stopUnless(await toggleState()==='false','PROFILE_PIN_REMOVAL_NOT_VERIFIED');
      return true;
    };
    const disableExistingPin=async()=>{
      await pinSettings();
      const initial=await toggleState();
      if(initial==='false')return;
      stopUnless(initial==='true','PROFILE_PIN_TOGGLE_STATE_UNKNOWN');
      step('EXISTING_PIN_ON');
      await beforeMutation();
      await clickToggle('PROFILE_PIN_DISABLE_UNCONFIRMED');
      // The already-selected profile can be accessible even with PIN on.
      // Handle the account-password modal if shown; do not click any unknown
      // confirmation or assume that absence of a PIN challenge means PIN off.
      const title=text(/^enter account password$/i);
      let authenticated=false;
      for(let i=0;i<60;i++){
        await checkOrigin();
        if(await count(title)){
          stopUnless(!authenticated,'PROFILE_PIN_DISABLE_PASSWORD_REPEATED');
          await passwordStep('DISABLE');authenticated=true;
        }
        if(!new URL(page.url()).searchParams.has('modal')&&await count(heading)===1){
          const state=await toggleState();
          if(state==='false'){step('EXISTING_PIN_OFF');return;}
        }
        await delay(250);
      }
      throw Error('PROFILE_PIN_DISABLE_NOT_VERIFIED');
    };
    if(pickerReady){
      await checkOrigin();
      stopUnless(await count(profilePicker)===1,'PROFILE_PIN_PICKER_UNCONFIRMED');
    }else if(!entryFromPicker){
      stopUnless(await accountEmail()===email,'ACCOUNT_EMAIL_MISMATCH');
      const verified=await readTile(name);
      stopUnless(verified.primary===primary&&verified.route===route,'PROFILE_PIN_TARGET_CHANGED');
    }
    step('TARGET_SELECT');
    let accountReadAfterSelection=false;
    const selected=await select();
    if(selected==='locked'){
      // An account-settings read can be blocked by the picker. Before submitting
      // the account password, require the stored route from a verified Stock scan.
      if(entryFromPicker)stopUnless(expectedRoute===route,'PROFILE_PIN_ENTRY_IDENTITY_REQUIRED');
      step('FORGOT_PIN');
      await click(control(/^forgot pin\??$/i),'PROFILE_PIN_FORGOT_UNCONFIRMED');
      await beforeMutation();
      await passwordStep('FORGOT');
      await one(text(/^create a new pin$/i),'PROFILE_PIN_RESET_PROMPT_UNCONFIRMED');
      stopUnless(new URL(page.url()).searchParams.get('modal')==='create-pin-prompt','PROFILE_PIN_RESET_PROMPT_UNCONFIRMED');
      if(remove){
        await click(control(/^no,?\s*thanks!?$/i),'PROFILE_PIN_REMOVE_UNCONFIRMED');
        await hidden(text(/^create a new pin$/i),'PROFILE_PIN_REMOVE_RESPONSE_UNCONFIRMED');
        stopUnless(await select()==='unlocked','PROFILE_PIN_REMOVAL_NOT_VERIFIED');
        await openPinSettings();
        await verifyRemoval();
        return {accountReadAfterSelection};
      }
      step('YES_LETS_GO');
      await click(control(/^yes,?\s*let['’]s go!?$/i),'PROFILE_PIN_RESET_PROMPT_UNCONFIRMED');
      await one(heading,'PROFILE_PIN_RESET_SETTINGS_NOT_OPENED');
    }else{
      step('DIRECT_PROFILE_ENTRY');
      if(entryFromPicker){
        stopUnless(await verifyPinAccountEmail()===email,'ACCOUNT_EMAIL_MISMATCH');
        accountReadAfterSelection=true;
      }
      await openPinSettings();
    }
    step('TOGGLE');
    await pinSettings();
    await disableExistingPin();
    if(remove){await verifyRemoval();return {accountReadAfterSelection};}
    stopUnless(await toggleState()==='false','PROFILE_PIN_NOT_CONFIRMED_OFF');
    await beforeMutation();
    await clickToggle('PROFILE_PIN_TOGGLE_UNCONFIRMED');
    await passwordStep('TOGGLE');
    step('NEW_PIN_FORM');
    const formTitle=text(/^create a profile pin$/i);
    await one(formTitle,'PROFILE_PIN_FORM_UNCONFIRMED');
    stopUnless(new URL(page.url()).pathname==='/account/pin'&&new URL(page.url()).searchParams.get('modal')==='create-pin'&&await count(text(name))===1,'PROFILE_PIN_TARGET_CHANGED');
    const formScope=formTitle.locator('xpath=ancestor::*[.//input and .//*[self::button or self::a or @role="button"][translate(normalize-space(.),"ABCDEFGHIJKLMNOPQRSTUVWXYZ","abcdefghijklmnopqrstuvwxyz")="submit"]][1]');
    await one(formScope,'PROFILE_PIN_FORM_SCOPE_MISSING');
    const inputs=formScope.locator('input[inputmode="numeric"],input[type="password"][maxlength="4"],input[maxlength="1"],input[maxlength="4"]').filter({visible:true});
    const n=await count(inputs);
    stopUnless(n===1||n===4,'PROFILE_PIN_FORM_UNCONFIRMED');
    for(let i=0;i<n;i++){
      const input=inputs.nth(i);stopUnless(await safeTarget(input),'PROFILE_PIN_FORM_ORIGIN_CHANGED');
      await at('PROFILE_PIN_DIGIT_FILL_FAILED',()=>input.fill(n===1?pin:pin[i],{timeout:12000}));
    }
    const submit=formScope.locator('xpath=.//*[self::button or self::a or @role="button"][translate(normalize-space(.),"ABCDEFGHIJKLMNOPQRSTUVWXYZ","abcdefghijklmnopqrstuvwxyz")="submit"]').filter({visible:true});
    await one(submit,'PROFILE_PIN_SAVE_UNCONFIRMED');
    await checkOrigin();
    stopUnless(await safeTarget(submit),'PROFILE_PIN_SAVE_UNCONFIRMED');
    await at('PROFILE_PIN_SAVE_UNCONFIRMED',()=>submit.click({trial:true,timeout:12000}));
    const profileId=route.split('/').at(-1);
    // The site's PIN success notification contains this specific checkmark,
    // rendered only after its save succeeds. A previous notification is not evidence.
    const successNotice=page.locator('.erc-pin-success-checkmark').filter({visible:true})
      .locator('xpath=ancestor::*[contains(normalize-space(.),"Your profile PIN is saved")][1]');
    await hidden(successNotice.first(),'PROFILE_PIN_STALE_SAVE_CONFIRMATION');
    let matchedResponse=false;
    const saveResponse=page.waitForResponse(response=>{
      const matched=isProfilePinSaveRequest(response.request(),profileId,pin);
      if(matched)matchedResponse=true;
      return matched;
    },{timeout:12000}).then(response=>{
      const status=response.status();
      step('SAVE_RESPONSE_HTTP_'+status);
      if(!response.ok()||status===202)return {error:Error('PROFILE_PIN_SAVE_RESPONSE_REJECTED')};
        // The site's setPin client accepts a successful response, including
        // an empty 204. The dialog must also close through the normal UI.
        return {source:'response'};
    },error=>chromeCrash(error)?{error}:{missing:'response'});
    const saveNotice=successNotice.first().waitFor({state:'visible',timeout:12000})
      .then(()=>({source:'notice'}),error=>chromeCrash(error)?{error}:{missing:'notice'});
    step('SUBMIT_NEW_PIN');
    await at('PROFILE_PIN_SAVE_UNCONFIRMED',()=>submit.click({timeout:12000}));
    let saved=await Promise.race([saveResponse,saveNotice]);
    if(saved.missing)saved=await (saved.missing==='response'?saveNotice:saveResponse);
    if(saved.error)throw saved.error;
    if(saved.source==='notice'&&matchedResponse){
      const response=await saveResponse;
      if(response.error)throw response.error;
    }
    if(!saved.source)step('SAVE_RESPONSE_NOT_OBSERVED');
    stopUnless(saved.source,'PROFILE_PIN_SAVE_RESPONSE_NOT_OBSERVED');
    if(saved.source==='notice')step('SAVE_NOTICE_CONFIRMED');
    await hidden(formTitle,'PROFILE_PIN_SAVE_RESPONSE_UNCONFIRMED');
    // Confirm the resulting state in the current document so a successful
    // target can switch directly to the next profile.
    try{
      await pinSettings();
      for(let attempt=0;attempt<16;attempt++){
        await checkOrigin();
        if(await toggleState()==='true'){step('PIN_SAVE_CONFIRMED');return {accountReadAfterSelection};}
        await delay(250);
      }
    }catch(error){if(chromeCrash(error))throw error;}
    throw Error('PROFILE_PIN_SAVED_STATE_UNCONFIRMED');
  }
  async function replace(job, report = async () => {}, {
    verifiedEmail, renameProgress = new Map(), progress = createProgress(), getPassword, pinEntry = false
  } = {}) {
    const emit = async (code, target, name, checkpoint) => {
      try { await report({ code, profileId: target?.profileId, name,
        ...(checkpoint?.route ? { profileRoute: checkpoint.route, primary: checkpoint.primary } : {}),
        ...(checkpoint?.addAttempt ? { addAttempt: checkpoint.addAttempt } : {}) }); }
      catch {
        if (job.claimId && ['adding', 'renaming', 'deleting','pinning'].includes(code)) throw Error('WORKER_PROGRESS_NOT_CONFIRMED');
        console.error('PROGRESS_DELIVERY_FAILED', code);
      }
    };
    let sentMutation = false;
    let replaySafe = true;
    let rejectedDeleteTarget;
    let rejectedDeleteProfileId;
    let stage = 'VERIFY_ACCOUNT';
    const { added, removed, renamed, completed } = progress;
    const finish = (target, change) => completed.set(target.profileId, { profileId: target.profileId, ...change });
    async function addAndVerify(target, name) {
      stage = 'OPEN_ADD_PROFILE';
      await showManage();
      let copies = await count(text(name));
      const pending = added.get(target.profileId);
      if (pending && !copies) {
        // A Save can finish just after its tab crashes. Read a fresh list before sending it again.
        await delay(1000);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await showManage();
        copies = await count(text(name));
      }
      stopUnless(copies === 0 || (copies === 1 && pending?.name === name), 'NEW_NAME_ALREADY_EXISTS_ON_SITE');
      let created;
      if (copies === 1) {
        created = await readTile(name);
      } else {
        stopUnless(!pending || pending.attempts < 2, 'CREATION_NOT_VERIFIED');
        created = await createProfile(name, async avatarChosen => {
          const attempts = (pending?.attempts || 0) + 1;
          if (avatarChosen) await emit('avatarChosen', target, name);
          await emit('adding', target, name, isAdd(job.mode) ? { addAttempt: attempts } : undefined);
          stage = 'CREATE_PROFILE';
          sentMutation = true;
          added.set(target.profileId, { name, attempts });
        });
      }
      stopUnless(!created.primary && created.route !== target.route, 'CREATION_NOT_VERIFIED');
      const pin=job.profilePins?.[job.targets.findIndex(t=>t.profileId===target.profileId)];
      if(pin){
        stage='SET_PROFILE_PIN';
        // A creation/PIN mutation with an uncertain outcome is reviewed, not replayed.
        replaySafe=false;
        await setupNewProfilePin(name,created.route,pin,job.email,getPassword);
      }
      finish(target, { name, primary: false, profileRoute: created.route, ...(pin?{pinVerified:true}:{}) });
      await emit('created', target, name);
    }
    try {
      await guard();
      const entryFromPicker = pinEntry && job.mode === 'pin' && await needsProfile();
      if(entryFromPicker){
        if(await count(pinPrompt))await page.goto(origin+'/discover',{waitUntil:'domcontentloaded',timeout:15000});
        await profilePicker.first().waitFor({timeout:8000});
        await guard();
        stopUnless(await count(profilePicker)===1&&!await count(pinPrompt),'PROFILE_PIN_PICKER_UNCONFIRMED');
        const manageButton=text(/^manage profiles$/i);
        if(await count(manageButton)===1)await manageButton.click({timeout:5000});
      }else{
        stopUnless(!await needsProfile(), 'CRUNCHYROLL_PROFILE_SELECTION_REQUIRED');
        stopUnless(await accountEmail() === job.email, 'ACCOUNT_EMAIL_MISMATCH');
        await emit('account');
      }
      if (isRename(job.mode)) {
        stage = 'RENAME_PROFILES';
        return await renameProfiles(job, emit, renameProgress);
      }
      await showManage();
      if(job.mode==='pin'){
        stage='VERIFY_EXISTING_PIN_TARGET';
        stopUnless(job.targets.length>0&&job.targets.length===job.names.length&&job.names.length===job.profilePins?.length,'PROFILE_PIN_REQUEST_INVALID');
        // Preflight each exact live target before any mutation, so switching
        // directly between profiles never requires guessing a profile identity.
        const identities=[];
        for(const [i,target] of job.targets.entries()){
          const existing=await readTile(job.names[i]);
          stopUnless(!target.expectedRoute||target.expectedRoute===existing.route,'PROFILE_PIN_TARGET_CHANGED');
          identities.push(existing);
        }
        for(const [i,target] of job.targets.entries()){
          const name=job.names[i],pin=job.profilePins[i];
          stopUnless(name===target.oldName&&(job.pinRemove===true?pin==='':/^\d{4}$/.test(pin)),'PROFILE_PIN_REQUEST_INVALID');
          const existing=identities[i];
          const pinTarget={profileId:target.profileId,name,profileRoute:existing.route,primary:existing.primary,pinCheckpoint:true};
          stage='SET_EXISTING_PROFILE_PIN';
          let authorized=false;
          const {accountReadAfterSelection}=await setupNewProfilePin(name,existing.route,pin,job.email,getPassword,{
            primary:existing.primary,remove:job.pinRemove===true,pickerReady:i>0,
            entryFromPicker:entryFromPicker&&i===0,expectedRoute:target.expectedRoute,beforeMutation:async()=>{
            if(authorized)return;
            const ready=await report({code:'pinning',...pinTarget,pinBatch:[...completed.values()]});
            stopUnless(ready?.pinCheckpointReady===true,'PIN_STOCK_CHECKPOINT_UNAVAILABLE');
            authorized=true;
            sentMutation=true;replaySafe=false;
          }});
          if(entryFromPicker&&i===0){
            if(!accountReadAfterSelection)stopUnless(await verifyPinAccountEmail()===job.email,'ACCOUNT_EMAIL_MISMATCH');
            await emit('account');
          }
          finish(target,{name,primary:existing.primary,profileRoute:existing.route,pinVerified:true});
          if(i+1<job.targets.length){
            stage='SWITCH_PROFILE_AFTER_PIN';
            await switchPinProfile();
          }
        }
        await emit('verified');
        return {outcome:'success',changes:[...completed.values()]};
      }
      if (job.mode === 'adopt') {
        stage = 'VERIFY_EXISTING_PRIMARY';
        stopUnless(job.targets.length === 1 && job.names.length === 1, 'IMPORT_TARGET_INVALID');
        const [target] = job.targets;
        const [name] = job.names;
        const oldName=target.oldName;
        stopUnless(typeof oldName==='string'&&oldName.length>0&&!job.roster.includes(oldName)&&!job.roster.includes(name), 'IMPORT_TARGET_INVALID');
        // The verified account email identifies the account; unrelated profile names may change.
        if(oldName!==name)stopUnless(await count(text(name))===0,'NEW_NAME_ALREADY_EXISTS_ON_SITE');
        const existing = await readTile(oldName);
        stopUnless(existing.primary, 'IMPORT_TARGET_NOT_PRIMARY');
        stopUnless(await edit(existing.route) === oldName && await count(deleteProfile) === 0, 'IMPORT_TARGET_CHANGED');
        if(oldName!==name){
          stage='SAVE_PRIMARY_IMPORT_NAME';
          await dismissCookieNotice();
          await field.fill(name);
          await save.click({trial:true});
          await guard();
          // Persist a mutation marker before sending Save. Never auto-replay an uncertain import.
          await emit('renaming',target,name);
          sentMutation=true;
          replaySafe=false;
          await guard();
          await save.click();
          await page.waitForURL(url=>url.origin===origin&&url.pathname!==existing.route,{waitUntil:'domcontentloaded',timeout:5000}).catch(error=>{if(error.name!=='TimeoutError')throw error;});
          await showManage();
          await text(name).waitFor();
          stopUnless(await count(text(name))===1&&await count(text(oldName))===0,'IMPORT_RENAME_NOT_VERIFIED');
          const renamedPrimary=await readTile(name);
          stopUnless(renamedPrimary.primary&&renamedPrimary.route===existing.route,'IMPORT_PRIMARY_ID_CHANGED');
          await emit('renamed',target,name);
        }
        await showManage();
        stopUnless(await count(text(name)) === 1, 'IMPORT_TARGET_CHANGED');

        await emit('adopted', target, name);
        await emit('verified');
        return { outcome: 'success', changes: [{ profileId: target.profileId, name, primary: true, profileRoute: existing.route }] };
      }
      const remove = isRemove(job.mode);
      const removeLive = job.mode === 'remove-live';
      const primaryFirst = job.all && !remove;
      if (isAdd(job.mode)) {
        stage = 'READ_ADD_PROFILES';
        if (job.targets[0].oldName) {
          const oldName = job.targets[0].oldName;
          stopUnless(await count(text(oldName)) === 0, 'STOCK_NAME_STILL_EXISTS_ON_SITE');
          // Only check the requested missing slot. Other profile names do not identify the account.
          await emit('roster');
        }
        for (const [index, target] of job.targets.entries()) {
          const copies = await count(text(job.names[index]));
          if (completed.has(target.profileId)) stopUnless(copies === 1, 'CREATION_NOT_VERIFIED');
          else stopUnless(copies === 0 || (copies === 1 && added.has(target.profileId)), 'NEW_NAME_ALREADY_EXISTS_ON_SITE');
        }
        for (const [index, target] of job.targets.entries()) {
          if (!completed.has(target.profileId)) {
            await addAndVerify(target, job.names[index]);
          }
        }
        await showManage();
        for (const name of job.names) stopUnless(await count(text(name)) === 1, 'CREATION_NOT_VERIFIED');
        await emit('verified');
        return { outcome: 'success', changes: [...completed.values()] };
      }
      stage = 'READ_STOCK_PROFILES';
      const targets = [];
      for (const [index, target] of job.targets.entries()) {
        const oldName = target.liveName || target.oldName;
        const saved = completed.get(target.profileId);
        const deletion = removed.get(target.profileId);
        const primaryRename = renamed.get(target.profileId);
        if (saved) {
          stopUnless(await count(text(oldName)) === 0 && (saved.removed || await count(text(saved.name)) === 1),
            'PROFILE_RESULT_CHANGED');
          targets.push({ ...target, primary: Boolean(saved.primary), completed: true });
        } else if (deletion) {
          stopUnless(await count(text(oldName)) === 0, 'REMOVAL_NOT_VERIFIED');
          targets.push({ ...target, route: deletion.route, primary: false, deleted: true });
        } else if (primaryRename && await count(text(primaryRename.name)) === 1) {
          stopUnless(await count(text(oldName)) === 0, 'RENAME_NOT_VERIFIED');
          const profile = await readTile(primaryRename.name);
          stopUnless(profile.route === primaryRename.route && profile.primary, 'RENAME_PROFILE_ID_CHANGED');
          targets.push({ ...target, ...profile, savedPrimary: true });
        } else if (target.liveName) {
          stopUnless(target.liveName === target.oldName || await text(target.oldName).count() === 0, 'STOCK_NAME_STILL_EXISTS_ON_SITE');
          if (removeLive) stopUnless(await count(text(oldName)) === 1, 'LIVE_PROFILE_NAME_NOT_UNIQUE');
          targets.push({ ...target, ...await readTile(target.liveName) });
        } else if (await text(target.oldName).count() === 0) {
          stopUnless(!remove && job.mode !== 'replace-live', 'STOCK_NAME_MISMATCH');
          const name = job.names[index];
          stopUnless(!primaryFirst && await text(name).count() === 1, 'STOCK_NAME_MISMATCH');
          targets.push({ ...target, ...await readTile(name), adopted: true });
        } else {
          targets.push({ ...target, ...await readTile(target.oldName) });
        }
        await showManage();
      }
      if (remove || job.mode === 'replace-live') stopUnless(targets.every(target => !target.primary), 'PRIMARY_PROFILE_CANNOT_BE_REMOVED');
      if (job.retryTarget) {
        const id = job.retryProfileId || job.targets[0].profileId;
        const target = targets.find(item => item.profileId === id);
        stopUnless(target && !target.adopted && !target.primary && target.route === job.retryTarget,
          'REAUTH_DELETE_NOT_RETRIED');
        await emit('retryDelete', target);
      }
      for(const target of targets)if(target.expectedRoute&&!target.completed)stopUnless(target.route===target.expectedRoute,'PROFILE_IDENTITY_CHANGED');
      const routes = targets.flatMap(target => target.route ? [target.route] : []);
      stopUnless(new Set(routes).size === routes.length, 'EDIT_TARGETS_AMBIGUOUS');
      if (primaryFirst) {
        stopUnless(targets.length === 5 && targets.filter(target => target.primary).length === 1, 'PRIMARY_PROFILE_AMBIGUOUS');
        targets.sort((a, b) => Number(b.primary) - Number(a.primary));
      }
      for (const [index, name] of job.names.entries()) {
        const target = targets[index];
        const copies = await count(text(name));
        const saved = completed.get(target.profileId);
        const allowed = target.adopted || target.savedPrimary || saved?.name === name || added.get(target.profileId)?.name === name;
        stopUnless(copies === 0 || (copies === 1 && allowed), 'NEW_NAME_ALREADY_EXISTS_ON_SITE');
      }
      await emit('roster');
      for (const [index, target] of targets.entries()) {
        const name = job.names[index];
        stage = 'OPEN_EDIT_PROFILE';
        if (target.completed) continue;
        if (target.deleted) {
          await emit('removed', target);
          if (remove) finish(target, { removed: true });
          else await addAndVerify(target, name);
          continue;
        }
        if (target.savedPrimary) {
          finish(target, { name, primary: true, profileRoute: target.route });
          await emit('renamed', target, name);
          continue;
        }
        if (target.adopted) {
          await showManage();
          stopUnless(await text(target.oldName).count() === 0, 'EDIT_TARGET_CHANGED');
          stopUnless(await edit(target.route) === name, 'ADOPTED_NAME_CHANGED');
          await emit('adopted', target, name);
          finish(target, { name, primary: target.primary, profileRoute: target.route });
          continue;
        }
        const oldName = target.liveName || target.oldName;
        stopUnless(await edit(target.route) === oldName, 'EDIT_TARGET_CHANGED');
        stopUnless(await deleteProfile.count() === Number(!target.primary), 'PROFILE_TYPE_CHANGED');
        await emit('opened', target);
        if (target.primary) {
          stage = 'SAVE_PROFILE_NAME';
          const previous = renamed.get(target.profileId);
          stopUnless(!previous || previous.route === target.route, 'RENAME_PROFILE_ID_CHANGED');
          await field.fill(name);
          await guard();
          await emit('renaming', target, name);
          sentMutation = true;
          renamed.set(target.profileId, { name, route: target.route });
          await save.click();
          await showManage();
          stopUnless(await edit(target.route) === name && await deleteProfile.count() === Number(!target.primary), 'RENAME_NOT_VERIFIED');
          finish(target, { name, primary: true, profileRoute: target.route });
          await emit('renamed', target, name);
        } else {
          stage = 'OPEN_DELETE_DIALOG';
          await deleteProfile.click();
          const dialog = text(/^delete this profile\?$/i);
          stage = 'FIND_DELETE_DIALOG';
          await dialog.waitFor();
          const roleDialog = page.getByRole('dialog').filter({ has: dialog, visible: true });
          const dialogCount = await roleDialog.count();
          stopUnless(dialogCount <= 1, 'DELETE_DIALOG_AMBIGUOUS');
          const confirm = (dialogCount === 1 ? roleDialog : page).getByRole('button', { name: /^delete$/i });
          stage = 'DISMISS_COOKIE_NOTICE';
          await dismissCookieNotice();
          stage = 'CHECK_DELETE_BUTTON';
          await confirm.click({ trial: true, timeout: 8000 });
          await emit('deleting', target);
          await guard();
          stage = 'SEND_DELETE_CONFIRMATION';
          sentMutation = true;
          replaySafe = false;
          const deleteResponse = page.waitForResponse(response => {
            const url = new URL(response.url());
            return url.origin === origin && response.request().method() === 'DELETE' &&
              url.pathname === '/accounts/v1/me/multiprofile/' + target.route.split('/').at(-1);
          }, { timeout: 10000 }).catch(() => null);
          try {
            await confirm.click({ timeout: 8000 });
            stage = 'WAIT_DELETE_DIALOG_CLOSE';
            await waitForDeleteResult(dialog);
            stage = 'VERIFY_PROFILE_REMOVAL';
            await showManage();
            stopUnless(await count(text(oldName)) === 0, 'REMOVAL_NOT_VERIFIED');
          } catch (error) {
            const response = await deleteResponse;
            if (response?.status() === 401) {
              rejectedDeleteTarget = target.route;
              rejectedDeleteProfileId = target.profileId;
              replaySafe = true;
              error.message = 'SITE_DELETE_AUTH_REQUIRED';
            } else if ((tabCrashed || chromeCrash(error)) && response?.ok()) {
              removed.set(target.profileId, { route: target.route });
              replaySafe = true;
            }
            throw error;
          }
          removed.set(target.profileId, { route: target.route });
          replaySafe = true;
          await emit('removed', target);
          if (remove) {
            finish(target, { removed: true });
            continue;
          }
          await addAndVerify(target, name);
        }
      }
      stage = 'VERIFY_FINAL_NAMES';
      await showManage();
      for (const name of job.names) stopUnless(await text(name).count() === 1, 'FINAL_NAMES_NOT_VERIFIED');
      if (remove) {
        for (const target of targets) stopUnless(await text(target.oldName).count() === 0, 'REMOVAL_NOT_VERIFIED');
      }
      await emit(remove ? 'removalVerified' : 'verified');
      return { outcome: 'success', changes: [...completed.values()] };
    } catch (error) {
      let reason = rejectedDeleteTarget ? 'SITE_DELETE_AUTH_REQUIRED' : tabCrashed || chromeCrash(error) ? 'CHROME_TAB_CRASHED' :
        /^[A-Z][A-Z0-9_]+$/.test(error.message) ? error.message : stage + '_FAILED';
      if (!rejectedDeleteTarget && reason !== 'CHROME_TAB_CRASHED') {
        try { await guard(); } catch (guardError) { reason = chromeCrash(guardError) ? 'CHROME_TAB_CRASHED' : guardError.message; }
      }
      const diagnostic = error.diagnostic || (sentMutation && /^(SEND_DELETE_CONFIRMATION|WAIT_DELETE_DIALOG_CLOSE)$/.test(stage)
        ? await captureDeleteFeedback().catch(() => ({})) : {});
      const outcome = sentMutation || renameProgress.size || job.verifiedRenameIds?.length || added.size ||
        removed.size || completed.size || renamed.size ? 'review' : 'stopped';
      return { outcome, reason, ...diagnostic, ...(completed.size ? { changes: [...completed.values()] } : {}),
        ...(rejectedDeleteTarget ? { rejectedDeleteTarget, rejectedDeleteProfileId } : {}),
        ...(replaySafe && outcome === 'review' && !isRename(job.mode) && reason === 'CHROME_TAB_CRASHED' ? { replaySafe } : {}) };
    }
  }

  return { accountEmail, scanRead, membershipInfo, membershipWithObservedStatus, resubscribeNotice, enterPrimaryFromResubscribe,
    checkProfileReview, renewDeleteSession, signIn, replace, needsProfile, needsSignIn,
    waitForProfile, requiresVerification, refreshSignIn, selectUnlockedProfile, captureBrowserView,
    selectPinnedProfile, selectRecoveryProfile, selectLivePrimary, hasCrashed: () => tabCrashed };
}

function scopedEmail(token) {
  const segment = token.match(/^cr1\.([\w-]+)\.[\w-]{43}$/)?.[1];
  if (!segment) return null;
  const identity = Buffer.from(segment, 'base64url').toString('utf8');
  const separator = identity.indexOf(':');
  stopUnless(separator >= 0 && separator < identity.length - 1, 'INVALID_WORKER_KEY');
  return identity.slice(separator + 1).trim().toLowerCase();
}

function maskEmail(email) {
  const match = email?.match(/^([a-z\d._+-]+)@([a-z\d.-]+)$/i);
  return match ? match[1].slice(0, 2) + '***@' + match[2] : '';
}

async function run() {
  const base = new URL(process.env.CRUNCHYROLL_BOT_URL || '');
  const token = process.env.CRUNCHYROLL_WORKER_TOKEN || '';
  const pinBridge = process.env.CRUNCHYROLL_PROFILE_PIN_BRIDGE || '';
  const primaryPin = process.env.CRUNCHYROLL_PRIMARY_PROFILE_PIN || '';
  stopUnless(base.protocol === 'https:' && token.length >= 32, 'SET_HTTPS_BOT_URL_AND_WORKER_TOKEN');
  const expectedEmail = scopedEmail(token);
  const hostedQueue = Boolean(expectedEmail && process.env.CRUNCHYROLL_CHROME_DEBUG_PORT &&
    process.connected && pinBridge.length >= 32 && !process.argv.includes('--once'));
  const priorityTurn=hostedQueue&&process.env.EH_RUNNER_SINGLE_TURN==='1';
  let draining = false;
  let claimOrJobInProgress = false;
  let signInRefreshRequested = '';
  if (process.connected) process.on('message', message => {
    if (['refresh-sign-in', 'retry-sign-in'].includes(message)) signInRefreshRequested = message;
    if (message !== 'drain') return;
    draining = true;
    // A claim in flight may already have reserved a job. Finish reporting its outcome first.
    if (!claimOrJobInProgress) process.exit(0);
  });
  async function post(action, body) {
    const hosted = hostedQueue && ['queue', 'claim'].includes(action);
    const bridgeRequest = hosted || (pinBridge && ['profile-options', 'profile-pin', 'delete-reauth', 'session-login', 'membership-claim', 'membership-result', 'membership-progress', 'membership-observation', 'login-state'].includes(action));
    let response;
    try {
      response = await fetch(new URL('/api/cr-worker/' + action, base), {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json',
          ...(bridgeRequest ? { 'X-Cr-Profile-Bridge': pinBridge } : {}) },
        body: JSON.stringify(hosted ? { ...body, hosted: true } : body)
      });
    } catch { throw Error('WORKER_NETWORK_FAILED'); }
    if (!response.ok) throw Error('WORKER_HTTP_' + response.status);
    return response.json();
  }
  let page = await openChrome(process.env);
  let session = controller(page);
  const once = process.argv.includes('--once');
  const autoSelect = Boolean(expectedEmail && process.env.CRUNCHYROLL_CHROME_DEBUG_PORT && !once);
  const recovery = recoveryGuard(hostedQueue && process.env.HOME ? path.join(process.env.HOME, 'crunchyroll-recovery-hold') : null);
  let reportedLoginState='',reportedLoginAt=0;
  async function publishLoginState(state){
    if(!hostedQueue||!expectedEmail)return;
    if(state===reportedLoginState&&Date.now()-reportedLoginAt<10000)return;
    try{await post('login-state',{email:expectedEmail,state});reportedLoginState=state;reportedLoginAt=Date.now();}
    catch(e){if(e.message!=='WORKER_HTTP_404')console.warn('CR_LOGIN_STATE_NOTICE_FAILED',e.message);}
  }
  async function waitForSignIn(deadline) {
    for (;;) {
      stopUnless(!draining && Date.now() < deadline, 'VERIFICATION_REQUIRED');
      if (signInRefreshRequested) {
        const retry = signInRefreshRequested === 'retry-sign-in';
        signInRefreshRequested = '';
        try {
          await session.refreshSignIn(retry);
          return true;
        } catch (error) {
          if (session.hasCrashed() || chromeCrash(error)) throw error;
          console.warn('SIGN_IN_REFRESH_FAILED');
          return false;
        }
      }
      if(await session.requiresVerification())await publishLoginState('approval');
      else if(!session.needsSignIn()){if(reportedLoginState==='approval')await publishLoginState('profile-selection');return false;}
      await delay(1000);
    }
  }
  async function confirmAccount(waitForUser = true, {
    avoidProfile = '', autoSignIn = true, allowPartialRoster = false, loginDeadline = Infinity, queuedPinEntry
  } = {}) {
    let waiting;
    let attemptedProfileOptions;
    let attemptedSignIn = false;
    let explicitRetry = false;
    let recoverySelectionChecked = false;
    let primaryExpiryAttempted = false;
    let livePrimaryAttempted=false;
    let openEntryAttempted=false;
    let expiredPrimaryOwnsGate = false;
    let pinResult;
    for (;;) {
      try {
        const email = await session.accountEmail();
        stopUnless(!expectedEmail || email === expectedEmail, 'CRUNCHYROLL_EMAIL_DOES_NOT_MATCH_WORKER_KEY');
        if(attemptedSignIn)console.log('CR_LOGIN_STEP_ACCOUNT_VERIFIED');
        if(reportedLoginState==='approval'||reportedLoginState==='profile-selection')await publishLoginState('verified');
        if (process.connected) process.send({ type: 'account', email: maskEmail(email) });
        signInRefreshRequested = '';
        recovery.verified();
        return email;
      } catch (error) {
        if (once || !['CRUNCHYROLL_PROFILE_SELECTION_REQUIRED', 'SIGN_IN_REQUIRED', 'VERIFICATION_REQUIRED'].includes(error.message)) throw error;
        let approval = error.message === 'VERIFICATION_REQUIRED';
        const signIn = error.message !== 'CRUNCHYROLL_PROFILE_SELECTION_REQUIRED';
        if (signIn && !approval && autoSignIn && autoSelect && pinBridge && !attemptedSignIn && recovery.allowLogin(explicitRetry)) {
          const fresh=explicitRetry;
          explicitRetry = false;
          attemptedSignIn = true;
          console.log('SIGNING_IN_TO_CRUNCHYROLL');
          try {
            const credentials = await post('session-login', { email: expectedEmail });
            stopUnless(credentials.email === expectedEmail && typeof credentials.password === 'string',
              'MANUAL_CRUNCHYROLL_SIGN_IN_REQUIRED');
            await session.signIn(credentials,undefined,{fresh});
            // This session was just opened with this Stock's sign-in form.
            allowPartialRoster = true;
            continue;
          } catch (signInError) {
            if (chromeCrash(signInError) || session.hasCrashed()) throw signInError;
            approval = signInError.message === 'VERIFICATION_REQUIRED';
            console.warn('SIGN_IN_ATTEMPT_FAILED', failureCode(signInError, 'CHECK_LOGIN_FORM'));
          }
        }
        if(approval)await publishLoginState('approval');
        else if(!signIn&&reportedLoginState==='approval')await publishLoginState('profile-selection');
        if (signIn && recovery.pending && !attemptedSignIn && !approval) console.log('SIGN_IN_RECOVERY_RETRY_REQUIRED');
        if(!signIn&&queuedPinEntry&&await queuedPinEntry()){
          // Check live queue intent before generic recovery, including when
          // this worker began with an older standalone login request.
          console.log('CR_PIN_STEP_TARGET_ENTRY');
          return null;
        }
        // Prefer open profiles for account identity verification.
        // Explicit PIN-entry jobs above retain priority; never submit a PIN in this pass.
        if(!signIn&&autoSelect&&expectedEmail&&!openEntryAttempted){
          openEntryAttempted=true;
          const options=await post('profile-options',{});
          const excluded=[...new Set([avoidProfile,...(options.avoidProfiles||[]),...(options.pinned||[])])];
          const selected=await session.selectUnlockedProfile(options.names||[],{
            allowLivePicker:true,avoidProfiles:excluded,
            authorizeClick:()=>!recovery.pending||recovery.allowUnlocked()
          });
          if(selected){console.log('CR_PROFILE_STEP_OPEN_ENTRY_SELECTED');continue;}
          console.log('CR_PROFILE_STEP_OPEN_ENTRY_UNAVAILABLE');
        }
        if (!signIn && autoSelect && pinBridge && !primaryExpiryAttempted && waitForUser && !Number.isFinite(loginDeadline)) {
          const notice = await session.resubscribeNotice();
          if (notice) {
            primaryExpiryAttempted = true;
            console.log('CR_MEMBERSHIP_RESUBSCRIBE_VISIBLE');
            if (hostedQueue) await post('membership-observation', { signal: 'RESUBSCRIBE_REQUIRED' }).catch(() => {});
            const options = await post('profile-options', {});
            pinResult = await session.enterPrimaryFromResubscribe(notice, primaryPin,
              [avoidProfile, ...(options.avoidProfiles || [])],
              () => !recovery.pending || recovery.allowUnlocked(), () => !recovery.pending || recovery.allowProfile(), async () => {
                const credentials = await post('session-login', { email: expectedEmail });
                return credentials.email === expectedEmail && typeof credentials.password === 'string' ? credentials.password : '';
              });
            if (pinResult === 'selected') continue;
            expiredPrimaryOwnsGate = pinResult === 'form' || pinResult === 'rejected';
          }
        }
        if(!signIn&&autoSelect&&pinBridge&&!livePrimaryAttempted&&!expiredPrimaryOwnsGate){
          livePrimaryAttempted=true;
          const options=await post('profile-options',{});
          try{
            pinResult=await session.selectLivePrimary({...options,avoidProfiles:[avoidProfile,...(options.avoidProfiles||[])]},primaryPin,
              ()=>!recovery.pending||recovery.allowUnlocked(),()=>!recovery.pending||recovery.allowProfile(),async()=>{
                const credentials=await post('session-login',{email:expectedEmail});
                return credentials.email===expectedEmail&&typeof credentials.password==='string'?credentials.password:'';
              });
          }catch(error){
            if(chromeCrash(error)||session.hasCrashed())throw error;
            console.warn('CR_LIVE_PRIMARY_ENTRY_UNAVAILABLE',failureCode(error,'PRIMARY_ENTRY_UNAVAILABLE'));
            pinResult='unmatched';
          }
          if(pinResult==='selected')continue;
          expiredPrimaryOwnsGate=pinResult==='form'||pinResult==='rejected';
        }
        if (!signIn && autoSelect && recovery.pending && !expiredPrimaryOwnsGate && !recoverySelectionChecked && !Number.isFinite(loginDeadline)) {
          recoverySelectionChecked = true;
          const options = await post('profile-options', {});
          const avoidProfiles=[...new Set([avoidProfile,...(options.avoidProfiles||[])])];
          const filtered = { names: (options.names || []).filter(name=>!avoidProfiles.includes(name)),
            pinned: (options.pinned || []).filter(name=>!avoidProfiles.includes(name)),avoidProfiles,allowLivePicker:Boolean(expectedEmail) };
          console.log('CR_PROFILE_STEP_RECOVERY_CHECK');
          pinResult = await session.selectRecoveryProfile(filtered, async profile=>{
            if(!pinBridge)return [];
            try { const result=await post('profile-pin',{profile});return result.pins||result.pin||''; }
            catch(error){if(error.message==='WORKER_HTTP_404')return [];throw error;}
          },isPinned=>isPinned?recovery.allowProfile():recovery.allowUnlocked());
          console.log('CHROME_RECOVERY_PROFILE_' + String(pinResult).toUpperCase());
          if(pinResult==='selected')continue;
        }
        if (!signIn && autoSelect && !expiredPrimaryOwnsGate && !recovery.pending) {
          const options = await post('profile-options', {});
          const optionsKey = JSON.stringify(options);
          if (attemptedProfileOptions !== optionsKey) {
            attemptedProfileOptions = optionsKey;
            const excluded=new Set([avoidProfile,...(options.avoidProfiles||[])]);
            options.avoidProfiles=[...excluded];
            if (Array.isArray(options.names)) options.names = options.names.filter(name => !excluded.has(name));
            if (Array.isArray(options.pinned)) options.pinned = options.pinned.filter(name => !excluded.has(name));
            if (Array.isArray(options.selectionCandidates)) options.selectionCandidates = options.selectionCandidates.filter(name => !excluded.has(name));
            console.log('CR_PROFILE_STEP_LIVE_ENTRY_CHECK');
            // A scoped worker may use a live unlocked profile when stock names differ.
            // No PIN guess, reset or password-based unlock is attempted.
            let usedUnlocked=false;
            const liveResult=openEntryAttempted?'unmatched':await session.selectRecoveryProfile({...options,pinned:[],avoidProfiles:[...excluded,...(options.pinned||[])],allowLivePicker:Boolean(expectedEmail)},async()=>[],isPinned=>{if(isPinned||usedUnlocked)return false;usedUnlocked=true;return true;});
            if(liveResult==='selected')continue;
            console.log('CR_PROFILE_STEP_STOCK_MATCH');
            if (!openEntryAttempted && Array.isArray(options.names) && await session.selectUnlockedProfile(options.names,{avoidProfiles:[...excluded,...(options.pinned||[])]})) {console.log('CR_PROFILE_STEP_UNLOCKED_SELECTED');continue;}
            if (pinBridge && Array.isArray(options.pinned) && Array.isArray(options.roster)) {
              try {
                pinResult = await session.selectPinnedProfile({ ...options,
                  allowPartialRoster: allowPartialRoster || Boolean(expectedEmail), avoidProfile }, primaryPin, async profile => {
                  try {
                    const result = await post('profile-pin', { profile });
                    return result.pins || result.pin || '';
                  } catch (error) {
                    if (error.message === 'WORKER_HTTP_404') return [];
                    throw error;
                  }
                });
              } catch (error) {
                if (error.name !== 'TimeoutError' && !['STOCK_PROFILE_NOT_FOUND_ON_SITE', 'EDIT_TARGET_MISMATCH'].includes(error.message)) throw error;
                pinResult = 'unmatched';
              }
              if (pinResult === 'selected') continue;
            }
          }
        }
        const status = approval ? 'WAITING_FOR_CRUNCHYROLL_APPROVAL' : signIn ? 'WAITING_FOR_CRUNCHYROLL_SIGN_IN' : autoSelect ?
          ({ 'no-safe-profile':'WAITING_FOR_CRUNCHYROLL_MATCHING_PROFILE', rejected: 'WAITING_FOR_CRUNCHYROLL_CORRECT_PIN', form: 'WAITING_FOR_CRUNCHYROLL_PIN_FORM',
            unmatched: 'WAITING_FOR_CRUNCHYROLL_MATCHING_PROFILE' }[pinResult] || 'WAITING_FOR_CRUNCHYROLL_UNLOCKED_PROFILE') :
          'WAITING_FOR_CRUNCHYROLL_PROFILE';
        if (!waitForUser || (!signIn && Number.isFinite(loginDeadline))) {
          throw Error(approval ? 'VERIFICATION_REQUIRED' : signIn ? 'SIGN_IN_REQUIRED' : 'CHROME_RECOVERY_PROFILE_REQUIRED');
        }
        ready = false;
        if (waiting !== status) console.log(status);
        waiting = status;
        if (signIn) {
          const refreshed = await waitForSignIn(loginDeadline);
          allowPartialRoster ||= attemptedSignIn || approval;
          if (refreshed) { attemptedSignIn = false; explicitRetry = true; }
          waiting = '';
        } else await session.waitForProfile();
        await delay(500);
      }
    }
  }
  async function recoverTab() {
    recovery.enter();
    ready = false;
    console.log('RECOVERING_CHROME_TAB');
    const previous = page;
    const context = page.context();
    try {
      page = await context.newPage();
      // The current job owns the Crunchyroll tab. Preserve the Google Family tab
      // and any unrelated tabs while removing leftover Crunchyroll renderers.
      const stale = context.pages().filter(candidate => candidate !== page &&
        (candidate === previous || authOrigin(new URL(candidate.url()))));
      for (const candidate of stale) await candidate.close().catch(() => {});
      stopUnless(!context.pages().some(candidate => candidate !== page && authOrigin(new URL(candidate.url()))),
        'CHROME_TAB_RECOVERY_FAILED');
      page.setDefaultTimeout(12000);
      session = controller(page);
      await page.goto(origin + '/account/email', { waitUntil: 'domcontentloaded', timeout: 20000 });
    } catch { throw Error('CHROME_TAB_RECOVERY_FAILED'); }
  }
  // A second crash before account verification must not restart the profile/PIN loop.
  // Wait for an operator's reload/new Crunchyroll tab (or a deliberate stop/start).
  async function waitForManualRecovery() {
    ready = false;
    console.log('WAITING_FOR_CRUNCHYROLL_BROWSER_RESPONSE');
    const previous = page;
    const context = previous.context();
    let navigated = false;
    const onNavigation = frame => { if (frame === previous.mainFrame()) navigated = true; };
    previous.on('framenavigated', onNavigation);
    try {
      while (!draining) {
        const candidates = context.pages().filter(candidate => !candidate.isClosed() && authOrigin(new URL(candidate.url())));
        if (candidates.length === 1 && (candidates[0] !== previous || navigated)) {
          page = candidates[0];
          page.setDefaultTimeout(12000);
          session = controller(page);
          return;
        }
        await delay(1000);
      }
      throw Error('CHROME_RECOVERY_PROFILE_REQUIRED');
    } finally { previous.off('framenavigated', onNavigation); }
  }
  async function checkAccount(queuedPinEntry) {
    let responseTimeout=false;
    for (;;) {
      stopUnless(!draining,'WORKER_DRAINING');
      try {
        if (!session.hasCrashed()) return await confirmAccount(true,{autoSignIn:!responseTimeout,queuedPinEntry});
      } catch (error) {
        if(error.message==='CHROME_OPERATION_TIMEOUT'&&!session.hasCrashed()){
          if(once)throw error;
          if(!responseTimeout)console.warn('WAITING_FOR_CRUNCHYROLL_BROWSER_RESPONSE');
          responseTimeout=true;
          // Keep the same tab and re-check read-only state. Never repeat a
          // potentially submitted login or destructive action on a timeout.
          await delay(2500);continue;
        }
        if (!session.hasCrashed() && !chromeCrash(error)) throw error;
      }
      try {
        await recoverTab();
        return await confirmAccount(true,{queuedPinEntry});
      } catch (error) {
        if (once || !tabFailure(error)) throw error;
        await waitForManualRecovery();
      }
    }
  }
  // Use the existing authenticated tab for the complete verified snapshot.
  // Observe memory for diagnostics only; no forced recycling or memory waits.
  async function scanWithNormalBrowser(email){
    let peakRaw=0,peakWorking=0,limit=0;
    const mib=n=>Math.round(n/1048576);
    const sample=()=>{const m=memoryPressure(fs.readFileSync);if(m){peakRaw=Math.max(peakRaw,m.usage);peakWorking=Math.max(peakWorking,m.workingSet??m.usage);limit=m.limit;}};
    const timer=setInterval(sample,500);timer.unref?.();sample();
    try{
      const result=await recycledSnapshot(email,async(kind,name,index)=>{
        stopUnless(!draining,'WORKER_DRAINING');
        return await session.scanRead(kind,name,index,async()=>{
          return await confirmAccount(false,{autoSignIn:false,loginDeadline:Date.now()+20000});
        });
      },(kind,count,total)=>{
        if(kind==='LIST')console.log('CR_PROFILE_SCAN_PICKER_COUNT',count);
        else console.log('CR_PROFILE_SCAN_IDENTITY_READ',count,total);
      });
      console.log('CR_PROFILE_SCAN_STAGE COMPLETE');
      return result;
    }finally{
      clearInterval(timer);sample();
      console.log('CR_SCAN_MEMORY_PEAK',mib(peakRaw),mib(peakWorking),mib(limit));
    }
  }
  const failureCode = (error, fallback) => /^[A-Z][A-Z0-9_]{0,55}$/.test(error?.message || '') ? error.message : fallback;
  const tabFailure = error => chromeCrash(error) || session.hasCrashed() || error.message === 'CHROME_TAB_RECOVERY_FAILED';

  async function renewDeleteLogin(target, credentials, verifiedEmail, report) {
    const renewal = { report: async code => {
      try { await report({ code }); }
      catch { console.error('PROGRESS_DELIVERY_FAILED', code); }
    } };
    const options = { avoidProfile: target.liveName || target.oldName, autoSignIn: false };
    for (let attempt = 0; ; attempt++) {
      try {
        if (attempt > 0 || session.hasCrashed()) {
          await recoverTab();
          verifiedEmail = undefined;
          if (!session.needsSignIn()) {
            const email = await confirmAccount(false, { ...options, allowPartialRoster: Boolean(renewal.loginCompleted) });
            if (renewal.loginSubmitted) return email;
            verifiedEmail = email;
          }
        }
        await session.renewDeleteSession(credentials, renewal, verifiedEmail);
        return await confirmAccount(false, { ...options, allowPartialRoster: renewal.loginCompleted });
      } catch (error) {
        if (tabFailure(error)) {
          if (attempt < 2) continue;
          throw Error('CHROME_TAB_RECOVERY_FAILED');
        }
        if (error.message === 'VERIFICATION_REQUIRED') {
          await renewal.report('waitingApproval');
          return confirmAccount(true, { ...options, autoSignIn: true, allowPartialRoster: true,
            loginDeadline: Date.now() + 5 * 60 * 1000 });
        }
        throw Error(failureCode(error, renewal.failure || 'CRUNCHYROLL_REAUTH_FAILED'));
      }
    }
  }

  async function runProfileJob(job, verifiedEmail, report, pinEntry = false) {
    if(job.syncBeforeRename){
      try{
        stopUnless(verifiedEmail===job.email&&!pinEntry,'ACCOUNT_EMAIL_MISMATCH');
        const snapshot=await scanWithNormalBrowser(job.email);
        const synced=await report({code:'profileSync',snapshot});
        stopUnless(synced?.ok&&Array.isArray(synced.targets)&&Array.isArray(synced.roster)&&Array.isArray(synced.unresolved),'STOCK_SYNC_FAILED');
        const newSlot=(target)=>job.mode==='add'&&!target.oldName;
        stopUnless(!synced.unresolved.length&&synced.targets.length===job.targets.length&&
          synced.targets.every((t,i)=>t.profileId===job.targets[i].profileId&&
            (newSlot(job.targets[i])?!t.expectedRoute:profileEditRoute.test(t.expectedRoute||''))),
          'PROFILE_IDENTITY_UNCONFIRMED');
        const names=job.mode==='pin'?(synced.names||job.names):job.names;
        stopUnless(Array.isArray(names)&&names.length===job.names.length&&
          (job.mode!=='pin'||names.every((name,i)=>name===synced.targets[i].oldName)),
          'PROFILE_IDENTITY_UNCONFIRMED');
        job={...job,names,targets:synced.targets,roster:synced.roster,identitySynced:true};
      }catch(error){
        return {outcome:'stopped',reason:failureCode(error,'PRE_PROFILE_SYNC_FAILED')};
      }
    }
    const rename = isRename(job.mode);
    const renameProgress = new Map((job.renameCheckpoints || []).map(checkpoint => [checkpoint.profileId, { ...checkpoint }]));
    const progress = createProgress();
    if (isAdd(job.mode)) {
      for (const [index, target] of job.targets.entries()) {
        const checkpoint = job.addAttempts?.find(item => item.profileId === target.profileId);
        if (checkpoint) progress.added.set(target.profileId, { name: job.names[index], attempts: checkpoint.attempts });
      }
    }
    const reauthenticated = new Set();
    let lastRejection;
    let recoveryAttempts = 0;
    let completedNames = [...renameProgress.values()].filter(item => item.verified).length;
    const getPassword=async()=>{const credentials=await post('session-login',{email:job.email});stopUnless(credentials.email===job.email,'ACCOUNT_EMAIL_MISMATCH');return credentials.password;};
    let result = await session.replace(job, report, { verifiedEmail, renameProgress, progress, getPassword, pinEntry });
    for (;;) {
      if (result.reason === 'SITE_DELETE_AUTH_REQUIRED' && result.rejectedDeleteTarget) {
        const target = job.targets.find(item => item.profileId === result.rejectedDeleteProfileId);
        if (!target) return { ...result, reason: 'REAUTH_DELETE_NOT_RETRIED' };
        if (reauthenticated.has(target.profileId)) return { ...result, reason: 'SITE_DELETE_AUTH_REJECTED_AFTER_RELOGIN' };
        if (once || !pinBridge || expectedEmail !== job.email || !job.claimId) {
          return { ...result, reason: 'MANUAL_CRUNCHYROLL_SIGN_IN_REQUIRED' };
        }
        lastRejection = result;
        try {
          const credentials = await post('delete-reauth', { id: job.id, claimId: job.claimId, profileId: target.profileId });
          stopUnless(credentials.email === job.email && typeof credentials.password === 'string', 'MANUAL_CRUNCHYROLL_SIGN_IN_REQUIRED');
          reauthenticated.add(target.profileId);
          await report({ code: 'reauthenticating' });
          verifiedEmail = await renewDeleteLogin(target, credentials, verifiedEmail, report);
          await report({ code: 'reauthenticated' });
          recoveryAttempts = 0;
        } catch (error) {
          const reason = failureCode(error, 'MANUAL_CRUNCHYROLL_SIGN_IN_REQUIRED');
          console.warn('DELETE_REAUTH_FAILED', job.id, reason);
          const screenshot = await session.captureBrowserView().catch(() => '');
          return { ...lastRejection, reason, ...(screenshot ? { deleteScreenshot: screenshot } : {}) };
        }
      } else {
        const confirmed = [...renameProgress.values()].filter(item => item.verified).length + progress.completed.size;
        if (confirmed > completedNames) {
          completedNames = confirmed;
          recoveryAttempts = 0;
        }
        const tabCrashed = ['CHROME_TAB_CRASHED', 'CHROME_TAB_RECOVERY_FAILED'].includes(result.reason);
        if (once || pinEntry || !tabCrashed || (!rename && result.outcome !== 'stopped' && !result.replaySafe) || recoveryAttempts >= 3) {
          if (lastRejection && result.outcome === 'stopped') return { ...lastRejection, reason: result.reason || 'REAUTH_DELETE_NOT_RETRIED' };
          return result;
        }
        recoveryAttempts++;
        console.log('PROFILE_JOB_RECOVERY', job.id, job.mode || 'replace', recoveryAttempts, completedNames);
        await report({ code: 'recovering' }).catch(() => {});
        try {
          await recoverTab();
          const rejected = job.targets.find(target => target.profileId === lastRejection?.rejectedDeleteProfileId);
          const options = rejected ? {
            avoidProfile: rejected.liveName || rejected.oldName, autoSignIn: false, allowPartialRoster: true
          } : { allowPartialRoster: isAdd(job.mode) };
          verifiedEmail = await confirmAccount(false, options);
        } catch (error) {
          const reason = tabFailure(error) ? 'CHROME_TAB_RECOVERY_FAILED' : failureCode(error, 'CHROME_TAB_RECOVERY_FAILED');
          result = { ...result, reason };
          continue;
        }
      }
      const retryProfileId = lastRejection?.rejectedDeleteProfileId;
      const attempt = retryProfileId && !progress.removed.has(retryProfileId) ?
        { ...job, retryProfileId, retryTarget: lastRejection.rejectedDeleteTarget } : job;
      result = await session.replace(attempt, report, { verifiedEmail, renameProgress, progress, getPassword });
    }
  }
  let ready = false;
  let waitingForStorage = false;
  let confirmedEmail;
  let queueFailures = 0;
  const volume = process.env.RAILWAY_VOLUME_MOUNT_PATH;
  do {
    if (volume === '/data' && browserStorage(volume)?.critical) {
      if (once) throw Error('CHROME_STORAGE_LOW');
      if (!waitingForStorage) console.log('WAITING_FOR_CHROME_STORAGE');
      waitingForStorage = true;
      ready = false;
      await delay(10000);
      continue;
    }
    if (waitingForStorage && confirmedEmail) {
      console.log('BROWSER_WORKER_READY');
      ready = true;
    }
    waitingForStorage = false;
    let pinEntryJobId;
    if (hostedQueue || (expectedEmail && confirmedEmail && !once)) {
      let pending;
      try {
        ({ pending,pinEntryJobId } = await post('queue', { version: workerVersion, ...(hostedQueue ? {pinEntry:true} : {}) }));
        queueFailures = 0;
      } catch (error) {
        if (!/^WORKER_(?:NETWORK_FAILED|HTTP_(?:408|429|5\d\d))$/.test(error.message)) throw error;
        if (queueFailures === 0) console.warn('QUEUE_POLL_RETRY', error.message);
        if (!draining) await delay(Math.min(15000, ++queueFailures * 2000));
        continue;
      }
      if (!pending&&confirmedEmail) {
        console.log('QUEUE_CHECK_OK');
        if(priorityTurn)break;
        if (!draining) await delay(5000);
        continue;
      }
    }
    const findQueuedPinEntry = hostedQueue ? async () => {
      if(pinEntryJobId)return true;
      try {
        ({pinEntryJobId}=await post('queue',{version:workerVersion,pinEntry:true}));
      } catch(error) {
        if(!/^WORKER_(?:NETWORK_FAILED|HTTP_(?:408|429|5\d\d))$/.test(error.message))throw error;
        // Do not choose the primary while the queue's intent is unknown.
        throw Error('CHROME_OPERATION_TIMEOUT');
      }
      return Boolean(pinEntryJobId);
    } : undefined;
    const verifiedEmail = await checkAccount(findQueuedPinEntry);
    const email = verifiedEmail || expectedEmail;
    confirmedEmail = verifiedEmail;
    claimOrJobInProgress = true;
    // New API is optional during staggered rollout. The profile job protocol is unchanged.
    let check=null;
    if(hostedQueue&&!pinEntryJobId)try{({check}=await post('membership-claim',{email}));}
    catch(error){if(error.message!=='WORKER_HTTP_404')throw error;}
    if(check){
      const profileSync=check.kind==='profile-sync';
      console.log(profileSync?'CR_PROFILE_SYNC_STARTED':'CR_MEMBERSHIP_CHECK_STARTED');
      let result;
      // Best-effort progress from actual execution; old servers remain compatible.
      const scanProgress=stage=>post('membership-progress',{...check,stage}).catch(()=>{});
      await scanProgress(2);
      if(profileSync){
        // A profile scan is read-only. Retry once after a crashed renderer,
        // from a fresh tab and a newly verified account. Never merge partial scans.
        for(let attempt=0;attempt<2;attempt++){
          try{
            if(attempt){
              console.log('CR_PROFILE_SYNC_CRASH_RETRY');
              await recoverTab();
              const verified=await confirmAccount(false,{autoSignIn:false,loginDeadline:Date.now()+20000});
              stopUnless(verified===email,'ACCOUNT_EMAIL_MISMATCH');
            }
            result=await scanWithNormalBrowser(email);
            break;
          }catch(error){
            const crashed=tabFailure(error);
            const reason=crashed?'CHROME_TAB_CRASHED':failureCode(error,'INCOMPLETE_PROFILE_SNAPSHOT');
            console.warn('CR_PROFILE_SYNC_ATTEMPT_FAILED',attempt+1,reason);
            result={error:reason,attempts:attempt+1};
            if(!crashed||attempt===1||draining)break;
          }
        }
      }else{
        try{result=await session.membershipInfo(email);}
        catch(error){
          console.warn('CR_MEMBERSHIP_CHECK_UNAVAILABLE',startupFailure(error));
          if(session.hasCrashed()||chromeCrash(error)||error.message==='CRUNCHYROLL_EMAIL_DOES_NOT_MATCH_WORKER_KEY')throw error;
          // An unavailable result never guesses premium status.
          stopUnless(await session.accountEmail()===email,'CRUNCHYROLL_EMAIL_DOES_NOT_MATCH_WORKER_KEY');
          result=session.membershipWithObservedStatus(parseMembership(''));
        }
      }
      if(!result.error)await scanProgress(3);
      await post('membership-result',{...check,...result});
      console.log(profileSync?'CR_PROFILE_SYNC_FINISHED':'CR_MEMBERSHIP_CHECK_FINISHED',profileSync?(result.error||'verified'):'');
      claimOrJobInProgress=false;
      if(!ready){console.log('BROWSER_WORKER_READY');ready=true;}
      if(process.connected)process.send('cr-display-idle');
      if(priorityTurn){console.log('QUEUE_PRIORITY_TURN_FINISHED');break;}
      if(!draining)await delay(1000);
      continue;
    }
    const { job } = await post('claim', { email, version: workerVersion, ...(pinEntryJobId ? {pinEntryJobId} : {}) });
    if (!ready&&verifiedEmail) { console.log('BROWSER_WORKER_READY'); ready = true; }
    console.log(job ? 'QUEUE_JOB_CLAIMED' : 'QUEUE_CHECK_OK');
    if (job) {
      if (job.mode === 'review-check') {
        let result = await session.checkProfileReview(job, email);
        if (result.reason === 'CHROME_TAB_CRASHED') {
          try {
            await recoverTab();
            result = await session.checkProfileReview(job, await confirmAccount(false));
          } catch { result = { outcome: 'uncertain', reason: 'CHROME_TAB_RECOVERY_FAILED' }; }
        }
        try { await post('review-result', { id: job.id, checkId: job.checkId, ...result }); }
        catch (error) {
          if (!['WORKER_HTTP_404', 'WORKER_HTTP_409'].includes(error.message)) throw error;
        }
        console.log('DELETION_REVIEW_CHECKED', result.outcome, result.reason || '');
        ready = false;
        claimOrJobInProgress = false;
        if(process.connected)process.send('cr-display-idle');
        if(priorityTurn){console.log('QUEUE_PRIORITY_TURN_FINISHED');break;}
        if (!once && !draining) await delay(5000);
        continue;
      }
      let progressReported = false;
      const report = async step => {
        progressReported = true;
        if(step.code==='account'&&pinEntryJobId&&!confirmedEmail){
          confirmedEmail=email;
          recovery.verified();
          if(process.connected)process.send({type:'account',email:maskEmail(email)});
          if(reportedLoginState==='approval'||reportedLoginState==='profile-selection')await publishLoginState('verified');
        }
        return post('progress', { id: job.id, claimId: job.claimId, ...step });
      };
      let result = await runProfileJob(job, verifiedEmail, report, Boolean(pinEntryJobId));
      delete result.rejectedDeleteTarget;
      delete result.rejectedDeleteProfileId;
      delete result.replaySafe;
      if (!once && job.claimId && !progressReported && result.outcome === 'stopped' &&
          ['CRUNCHYROLL_PROFILE_SELECTION_REQUIRED', 'SIGN_IN_REQUIRED'].includes(result.reason)) {
        result = { ...result, claimId: job.claimId, outcome: 'waiting' };
        ready = false;
      }
      let finalStatus;
      for (let attempt = 1; ; attempt++) {
        try {
          const { status } = await post('result', { id: job.id, claimId: job.claimId, ...result });
          finalStatus = status;
          console.log(job.id, status, result.reason || '');
          break;
        } catch (error) {
          if (attempt === 3) {
            console.error('RESULT_NOT_DELIVERED', job.id, result.outcome);
            throw error;
          }
          await delay(1000 * attempt);
        }
      }
      const needsReview = result.outcome === 'review' || finalStatus === 'review';
      if (session.hasCrashed() && !draining) {
        try { await recoverTab(); }
        catch (error) {
          console.error('WORKER_STOPPED', error.message);
          return;
        }
      }
      if (needsReview) ready = false;
      else if (!ready && result.outcome === 'success' && !session.hasCrashed()) {
        console.log('BROWSER_WORKER_READY');
        ready = true;
      }
    }
    claimOrJobInProgress = false;
    if(process.connected)process.send('cr-display-idle');
    // Report the outcome before yielding to the central scheduler. It checks
    // production YouTube work before dispatching the next admin command.
    if(priorityTurn){console.log('QUEUE_PRIORITY_TURN_FINISHED');break;}
    if (!once && !draining) await delay(5000);
  } while (!once && !draining);
}

if (require.main === module) {
  run().then(() => process.exit(0), error => {
    console.error('WORKER_STOPPED', startupFailure(error));
    process.exit(1);
  });
}

module.exports = { controller, scopedEmail, maskEmail, workerVersion, recoveryGuard, recoveryEntryCandidates, parseMembership, isProfilePinSaveRequest };

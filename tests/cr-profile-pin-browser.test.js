'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { controller } = require('../scripts/crunchyroll-worker');

const executablePath = process.env.CR_LOGIN_TEST_CHROME;
const origin = 'https://www.crunchyroll.com';
const email = 'fixture@example.test';
const profiles = [
  { id: 'locked', name: 'Locked profile', pin: '9876', challenge: true },
  { id: 'unlocked', name: 'Unprotected profile', pin: '' },
  { id: 'remembered', name: 'Remembered profile', pin: '6789' },
];

async function runPinJob({ reject = '', remove = false, pinEntry = false, startAfterPrimaryPrompt = false, missingRoute = false, unlockedFirst = false, toastOnly = false, emailSidebar = false, duplicatePinLinks = false, toggleStaysOff = false, deepLinkReopensPicker = false, actualHeader = false, pickerInterceptsPin = false } = {}) {
  const { chromium } = require(process.env.CR_LOGIN_TEST_PLAYWRIGHT || 'playwright');
  const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    const rows = profiles.map(profile => ({ ...profile }));
    const steps = [];
    let active = startAfterPrimaryPrompt ? rows[2] : rows[0];
    let returnFromPrimary = startAfterPrimaryPrompt;
    const button = (label, url) => `<button onclick="location.href='${url}'">${label}</button>`;
    const profileMenuOpen = 'document.querySelector(\'#profile-menu\').hidden=false';
    const avatar=actualHeader
      ? `<header><div data-t="header-tile" role="button" aria-haspopup="menu" onclick="${profileMenuOpen}"><img alt="" width="32" height="32"></div>
        <button aria-label="Switch Profile" onclick="location.href='/old-avatar-picker'">Choose</button></header>`
      : `<button data-t="profile-menu" onclick="${profileMenuOpen}">Avatar</button>`;
    const switchMenu=avatar+`<nav id="profile-menu" hidden><a href="/picker">Switch Profile</a>
      <a ${actualHeader?'role="menuitem"':''} href="/account/preferences">Settings</a></nav>`;
    const emailSidebarLink = '<a href="/account/email?via=sidebar">Email</a>';
    const profileOverlay = '<div class="erc-scroll-block-overlay" style="position:fixed;inset:0;z-index:1000;background:white">' +
      '<div class="erc-multiple-profiles-layout"><h1>Who is viewing?</h1>' +
      rows.map(profile=>`<a data-t="profile-name" href="/select/${profile.id}">${profile.name}</a>`).join(' ')+'</div></div>';
    const heading = () => `<h1>${active.name}, Manage Your Profile PIN</h1>`;
    const settings = () => {
      const url='/account/pin?modal=password-required&step='+(active.pin?'disable':'create');
      if(active.id==='remembered')return heading()+
        `<input id="profile-pin" type="checkbox" hidden ${active.pin?'checked':''}><label for="profile-pin" onclick="location.href='${url}'">Profile PIN</label>`;
      return heading()+`<button role="switch" aria-label="Profile PIN" aria-checked="${Boolean(active.pin)}" onclick="location.href='${url}'">Profile PIN</button>`;
    };

    await page.route('**/*', async route => {
      if (!route.request().url().startsWith(origin + '/')) return route.abort();
      const request = route.request();
      const { pathname, searchParams } = new URL(request.url());
      const [, id] = pathname.match(/^(?:\/accounts\/v1\/fixture-account\/pin|\/notice-fixture)\/(\w+)$/) || [];
      if (id && request.method() === 'PUT') {
        assert.equal(id, active.id);
        steps.push('submit:' + id);
        if (id === reject) return route.fulfill({ status: 422, json: { error: true } });
        active.pin = request.postDataJSON().pin;
        return id === 'unlocked' ? route.fulfill({ json: { success: true } }) : route.fulfill({ status: 204 });
      }
      const navigate = destination => route.fulfill({ contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(destination)})</script>` });
      let content;
      let hasMenu = true;
      if (pathname === '/account/email') {
        content = `<main>${email}</main>`;
        if(searchParams.get('via')==='sidebar')steps.push('email-sidebar:'+active.id);
        if(deepLinkReopensPicker && active.id==='unlocked' && !searchParams.has('via')){
          steps.push('email-deep-link-picker:'+active.id);
          content+=profileOverlay;
        }
        if (emailSidebar && active.id === 'unlocked') {
          hasMenu = false;
          const link = '<a href="/account/pin?via=sidebar">Profile PIN</a>';
          const sidebar = `<nav aria-label="Account Settings">${link}${duplicatePinLinks ? link : ''}</nav>`;
          content += `<script>setTimeout(()=>document.body.insertAdjacentHTML('beforeend',${JSON.stringify(sidebar)}),1700)</script>`;
        } else content+='<nav aria-label="Account Settings"><a href="/account/pin">Profile PIN</a></nav>';
      }
      else if (pathname === '/old-avatar-picker'){
        steps.push('wrong-avatar');
        return navigate('/picker');
      } else if (pathname === '/account/preferences'){
        steps.push('settings:' + active.id);
        content = '<h1>Preferences</h1><a href="/account/pin">Profile PIN</a>'+emailSidebarLink;
      } else if (pathname === '/profiles/manage') content = '<h1>Manage Profiles</h1>' +
        rows.map(profile => `<a href="/profiles/manage/${profile.id}">${profile.name}</a>`).join(' ') + button('Done', '/picker');
      else if (pathname.startsWith('/profiles/manage/')) {
        const profile = rows.find(item => pathname.endsWith('/' + item.id));
        content = `<h1>Edit Profile</h1><label>Profile Name<input value="${profile.name}"></label><button>Delete Profile</button>`;
      } else if (pathname === '/picker') {
        steps.push('picker');
        content = '<h1>Who\'s going on an adventure?</h1>' +
          rows.map(profile => `<a data-t="profile-name" href="/select/${profile.id}">${profile.name}</a>`).join(' ');
      } else if (pathname.startsWith('/select/')) {
        active = rows.find(profile => pathname.endsWith('/' + profile.id));
        steps.push('select:' + active.id);
        return navigate(active.challenge && active.pin ? '/profiles/pin-access/' + active.id : '/discover');
      } else if (pathname.startsWith('/reset/')) {
        active.pin = '';
        return navigate(searchParams.has('remove') ? '/picker' : '/account/pin');
      } else if (pathname === '/disable') {
        active.pin = '';
        steps.push('disable:' + active.id);
        return navigate('/account/pin');
      } else if (pathname.startsWith('/profiles/pin-access/')) {
        content = `<h1>Enter Your Profile PIN</h1><p>${active.name}</p>`;
        const challenge = '/profiles/pin-access/' + active.id;
        const modal = searchParams.get('modal');
        if (modal === 'password-required') content += password(challenge + '?modal=create-pin-prompt');
        else if (modal === 'create-pin-prompt') content += '<h2>Create a New PIN</h2>' + button("YES, LET\'S GO!", '/reset/' + active.id) + button('NO, THANKS', '/reset/' + active.id + '?remove=1');
        else content += button('FORGOT PIN?', challenge + '?modal=password-required');
      } else if (pathname === '/account/pin') {
        if(emailSidebar && active.id === 'unlocked' && !searchParams.has('modal') && !steps.includes('sidebar:unlocked')) {
          if(searchParams.get('via') !== 'sidebar') {
            steps.push('direct-fallback:unlocked');
            return route.fulfill({ status: 409, contentType: 'text/html', body: '<main>Sidebar entry required</main>' });
          }
          steps.push('sidebar:unlocked');
        }
        if(!searchParams.has('modal'))steps.push('settings-page:'+active.id);
        content = settings()+emailSidebarLink;
        if(pickerInterceptsPin && active.id==='unlocked' && searchParams.get('via')==='sidebar')content+=profileOverlay;
        const modal = searchParams.get('modal');
        if (modal === 'password-required') content += password(searchParams.get('step') === 'disable' ? '/disable' : '/account/pin?modal=create-pin');
        if (modal === 'create-pin') content += `<section><h2>Create a Profile PIN</h2><p>${active.name}</p>${'<input inputmode="numeric" maxlength="1">'.repeat(4)}
          <button onclick="submitPin()">Submit</button></section>
          <script>async function submitPin(){
            const pin=Array.from(document.querySelectorAll('section input')).map(input=>input.value).join('');
            const response=await fetch('${toastOnly ? '/notice-fixture' : '/accounts/v1/fixture-account/pin'}/${active.id}',{
              method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({pin})
            });
            if(response.ok && (response.status===204 || (await response.json()).success)){
              history.replaceState(null,'','/account/pin');
              document.querySelector('section').remove();
              const toggle=document.querySelector('[role=switch],input[type=checkbox]');
              if(!${toggleStaysOff}){
                if(toggle.type==='checkbox')toggle.checked=true;
                else toggle.setAttribute('aria-checked','true');
              }
              if(${toastOnly}) document.body.insertAdjacentHTML('beforeend','<div role="status"><span class="erc-pin-success-checkmark">✓</span> Click, Click! Your profile PIN is saved 🔒.</div>');
            }
          }</script>`;
      } else if (pathname === '/discover' && returnFromPrimary){
        returnFromPrimary = false;
        return navigate('/picker');
      } else content = '<h1>Discover</h1>';
      await route.fulfill({ contentType: 'text/html; charset=utf-8', body: (hasMenu ? switchMenu : '') + content });
    });

    function password(destination) {
      return '<section role="dialog"><h2>Enter Account Password</h2><input type="password">' + button('Continue', destination) + '</section>';
    }

    const targets = remove ? rows.slice(0, 1) : unlockedFirst ? [rows[1], rows[0], rows[2]] : rows;
    await page.goto(origin + (startAfterPrimaryPrompt ? '/profiles/pin-access/remembered' : pinEntry ? '/picker' : '/discover'));
    const result = await controller(page).replace({
      mode: 'pin', email, pinRemove: remove, claimId: 'fixture',
      targets: targets.map(profile => ({ profileId: profile.id, oldName: profile.name, expectedRoute: missingRoute ? undefined : '/profiles/manage/' + profile.id })),
      names: targets.map(profile => profile.name),
      profilePins: remove ? [''] : ['0042', '1133', '2244'],
      roster: rows.map(profile => profile.name),
    }, async progress => {
      if (progress.code === 'pinning') {
        steps.push('authorize:' + progress.profileId);
        assert.ok(Array.isArray(progress.pinBatch));
        assert.deepEqual(progress.pinBatch.map(change=>change.profileId),
          targets.slice(0,targets.findIndex(profile=>profile.id===progress.profileId)).map(profile=>profile.id));
        return { pinCheckpointReady: true };
      }
      assert.notEqual(progress.code,'pinned','the runner must not write Stock during browser work');
    }, { pinEntry, getPassword: async () => { steps.push('password:' + active.id); return 'fixture-password'; } });
    return { result, steps, rows };
  } finally {
    await browser.close();
  }
}

test('Chromium verifies the save response without a toast after challenge, direct entry and remembered unlock', { skip: !executablePath }, async () => {
  const { result, steps, rows } = await runPinJob();
  assert.equal(result.outcome, 'success', result.reason);
  assert.deepEqual(rows.map(row => row.pin), ['0042', '1133', '2244']);
  assert.ok(steps.indexOf('submit:locked') < steps.indexOf('select:unlocked'));
  assert.ok(steps.indexOf('submit:unlocked') < steps.indexOf('select:remembered'));
  assert.ok(steps.includes('disable:remembered'));
  assert.ok(steps.includes('settings:unlocked'));
  assert.ok(steps.includes('settings:remembered'));
  assert.ok(!steps.includes('settings:locked'));
});

test('Chromium retains the first confirmed PIN after the next profile save is rejected', { skip: !executablePath }, async () => {
  const { result, steps } = await runPinJob({ reject: 'unlocked' });
  assert.equal(result.outcome, 'review');
  assert.equal(result.reason, 'PROFILE_PIN_SAVE_RESPONSE_REJECTED');
  assert.deepEqual(result.changes.map(change => change.profileId), ['locked']);
  assert.ok(!steps.includes('select:remembered'));
  assert.deepEqual(steps.filter(step => step.startsWith('authorize:')), ['authorize:locked','authorize:unlocked']);
});

test('Chromium verifies locked profile PIN removal without submitting a new PIN', { skip: !executablePath }, async () => {
  const { result, steps, rows } = await runPinJob({ remove: true });
  assert.equal(result.outcome, 'success', result.reason);
  assert.equal(rows[0].pin, '');
  assert.ok(!steps.some(step => step.startsWith('submit:')));
});

test('PIN job leaves a stale primary challenge and resets only its first requested profile', { skip: !executablePath }, async () => {
  const { result, steps } = await runPinJob({ pinEntry: true, startAfterPrimaryPrompt: true });
  assert.equal(result.outcome, 'success', result.reason);
  assert.equal(steps.find(step => step.startsWith('select:')), 'select:locked');
  assert.equal(steps.find(step => step.startsWith('password:')), 'password:locked');
  assert.ok(steps.indexOf('submit:locked') < steps.indexOf('select:unlocked'));
});

test('from the picker, an unlocked target can verify the account before enabling its PIN', { skip: !executablePath }, async () => {
  const { result, steps } = await runPinJob({ pinEntry: true, unlockedFirst: true, missingRoute: true });
  assert.equal(result.outcome, 'success', result.reason);
  assert.equal(steps.find(step => step.startsWith('select:')), 'select:unlocked');
  assert.ok(steps.includes('settings:unlocked'));
});

test('from an unverified picker a locked target needs a previously verified route before the password', { skip: !executablePath }, async () => {
  const { result, steps } = await runPinJob({ pinEntry: true, missingRoute: true });
  assert.equal(result.outcome, 'stopped');
  assert.equal(result.reason, 'PROFILE_PIN_ENTRY_IDENTITY_REQUIRED');
  assert.ok(!steps.some(step => step.startsWith('password:') || step.startsWith('authorize:')));
});

test('a fresh success notification saves each target and switches without reloading the settings', { skip: !executablePath }, async () => {
  const { result, steps } = await runPinJob({ toastOnly: true });
  assert.equal(result.outcome, 'success', result.reason);
  for(const id of ['locked','unlocked','remembered']){
    const submit = steps.indexOf('submit:'+id);
    const next = steps.findIndex((step,index)=>index>submit&&step.startsWith('select:'));
    assert.ok(submit>=0);
    assert.ok(!steps.slice(submit+1,next===-1?steps.length:next).includes('settings-page:'+id));
  }
  assert.ok(steps.indexOf('submit:locked')<steps.indexOf('select:unlocked'));
  assert.ok(steps.indexOf('submit:unlocked')<steps.indexOf('select:remembered'));
});

test('a verified account-settings page uses its delayed sidebar without direct PIN navigation', { skip: !executablePath }, async () => {
  const { result, steps } = await runPinJob({ pinEntry:true, unlockedFirst:true, emailSidebar:true, deepLinkReopensPicker:true, actualHeader:true });
  assert.equal(result.outcome,'success',result.reason);
  assert.ok(steps.includes('sidebar:unlocked'));
  assert.ok(steps.includes('email-sidebar:unlocked'));
  assert.ok(!steps.includes('email-deep-link-picker:unlocked'));
  assert.ok(!steps.includes('wrong-avatar'));
  assert.ok(!steps.includes('direct-fallback:unlocked'));
  assert.ok(steps.indexOf('submit:unlocked') < steps.indexOf('select:locked'));
});

test('an ambiguous account-settings sidebar stops before any PIN mutation', { skip: !executablePath }, async () => {
  const { result, steps } = await runPinJob({ pinEntry:true, unlockedFirst:true, emailSidebar:true, duplicatePinLinks:true });
  assert.equal(result.outcome,'stopped');
  assert.equal(result.reason,'PROFILE_PIN_SIDEBAR_UNCONFIRMED');
  assert.ok(!steps.some(step=>/^(?:direct-fallback:|authorize:|submit:)/.test(step)));
});


test('an accepted save with unverified PIN state stops the batch without repeating the mutation', { skip: !executablePath }, async () => {
  const { result, steps } = await runPinJob({ toggleStaysOff:true });
  assert.equal(result.outcome,'review');
  assert.equal(result.reason,'PROFILE_PIN_SAVED_STATE_UNCONFIRMED');
  assert.deepEqual(steps.filter(step=>step.startsWith('submit:')),['submit:locked']);
  assert.ok(!steps.includes('select:unlocked'));
});


test('a real-layout profile picker over the PIN route blocks any toggle or password action', { skip: !executablePath }, async () => {
  const { result, steps } = await runPinJob({pinEntry:true,unlockedFirst:true,emailSidebar:true,
    actualHeader:true,pickerInterceptsPin:true});
  assert.equal(result.outcome,'stopped');
  assert.equal(result.reason,'PROFILE_PIN_PICKER_STILL_OPEN');
  assert.ok(steps.includes('sidebar:unlocked'));
  assert.ok(!steps.some(step=>/^(?:authorize:|password:|submit:|direct-fallback:|wrong-avatar)/.test(step)));
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { openPrimeStockSession } = require('../hosted-worker/prime-stock-login');
const { controller } = require('../scripts/prime-profile-name-worker');

const executablePath = process.env.PRIME_TEST_CHROMIUM;
const amazon = 'https://www.amazon.co.uk';
const prime = 'https://www.primevideo.com';
const credentials = { email: 'prime-test@example.test', password: 'fixture-secret' };

async function fixture({ otp = false, unsafe = false, noFields = false, shopping = false, continueOverride = false, wrappedContinue = false, emailAction, passwordAction, recorded = false, returnTo, signedOutAfterLookup = false, existingProfile = '', homeFailures = [], storefront = false, pencilButton = false, wrongEditor = false, pinCreateNeedsHelp = false, pinUpdateNeedsHelp = false, pinUpdateObstruction = '', pinAlreadySaved = false, puzzle, omitLockBadge = false } = {}) {
  const { chromium } = require(process.env.PRIME_TEST_PLAYWRIGHT || 'playwright');
  const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
  const submitted = [];
  const profileActions = [];
  let name = existingProfile;
  let homeRequests = 0;
  let savedPin = pinAlreadySaved;
  let lockSaved = false;
  return {
    submitted,
    profileActions,
    get homeRequests() { return homeRequests; },
    browser,
    wrapped: {
      async newContext(options) {
        const context = await browser.newContext(options);
        await context.route('**/*', async route => {
          const request = route.request();
          const url = new URL(request.url());
          let html = '';
          if (url.origin === prime && url.pathname === '/') {
            const failure = homeFailures[homeRequests++];
            if (failure) return route.fulfill({ ...failure, body: 'Temporarily unavailable' });
            html = url.searchParams.has('tr') ? '<h1>Prime Video homepage</h1>' : '<a href="/auth-redirect">Sign In</a>';
          }
          if (url.origin === prime && url.pathname === '/storefront' && storefront) html = '<a href="/auth-redirect">Sign In</a>';
          if (url.origin === prime && url.pathname === '/auth-redirect') {
            html = `<script>location.href='${amazon}/ap/signin?step=${shopping ? 'shopping' : 'email'}'</script>`;
          }
          if (url.origin === amazon && url.pathname === '/account/identifier' && request.method() === 'POST') {
            submitted.push(Object.fromEntries(new URLSearchParams(request.postData())));
            html = '<form action="/ap/signin?step=complete" method="post"><input id="ap_password" name="password" type="password"><button id="signInSubmit">Sign in</button></form>';
          }
          if (url.origin === amazon && url.pathname === '/ap/signin') {
            if (noFields) return route.fulfill({ status: 202, contentType: 'text/html', body: '<title>Sign-In</title>' });
            const step = url.searchParams.get('step');
            if (request.method() === 'POST') {
              submitted.push(Object.fromEntries(new URLSearchParams(request.postData())));
            }
            if (step === 'shopping') {
              html = '<p>Click the button below to continue shopping</p><form><input type="hidden" name="step" value="email"><input type="submit" value="Continue shopping"></form>';
            }
            if (step === 'email') {
              html = wrappedContinue
                ? '<form action="/ap/signin?step=password" method="post"><input id="ap_email_login" name="email"><span id="continue"><input type="submit" value="Continue" disabled></span><button type="button">Use a passkey</button></form><script>document.querySelector("#ap_email_login").addEventListener("input",()=>setTimeout(()=>document.querySelector("#continue input").disabled=false,100))</script>'
                : continueOverride
                ? '<form action="/unused" method="post"><input id="ap_email" name="email"><button id="continue" formaction="/ap/signin?step=password">Continue</button></form>'
                : `<form action="${emailAction || '/ap/signin?step=password'}" method="post"><input id="ap_email" name="email"><button id="continue">Continue</button></form>`;
            }
            if (step === 'password') {
              const action = unsafe ? 'https://example.test/ap/signin' : passwordAction || '/ap/signin?step=complete';
              html = `<form action="${action}" method="post"><input id="ap_password" name="password" type="password"><button id="signInSubmit">Sign in</button></form>`;
              if (puzzle === 'before' && !url.searchParams.has('verified')) html = `<script>location.href='${amazon}/ap/cvf'</script>`;
            }
            if (step === 'complete' && otp) {
              html = '<form method="post" action="/ap/mfa"><input id="auth-mfa-otpcode" name="otpCode" autocomplete="one-time-code"><button>Verify</button></form>';
            } else if (step === 'complete') {
              const next = puzzle === 'after'
                ? `${amazon}/ap/cvf` : `${prime}${returnTo || (recorded ? '/region/eu/storefront?tr=us' : '/profiles')}`;
              html = `<script>location.href='${next}'</script>`;
            }
          }
          if (url.origin === amazon && url.pathname === '/ap/cvf') {
            const afterPuzzle = puzzle === 'before' ? '/ap/signin?step=password&amp;verified=1' : `${prime}/profiles`;
            html = `<h1>Solve the puzzle</h1><a href="${afterPuzzle}">Test owner completes verification</a>`;
          }
          if (url.origin === amazon && url.pathname === '/ap/mfa') {
            submitted.push(Object.fromEntries(new URLSearchParams(request.postData())));
            html = `<script>location.href='${prime}/profiles'</script>`;
          }
          if (url.origin === prime && url.pathname === '/profiles') {
            html = signedOutAfterLookup
              ? `<script>location.href='${amazon}/ap/signin?step=email'</script>`
              : "<h1>Who's watching?</h1><a href='/manage'>Edit profile</a>";
          }
          if (recorded && url.origin === prime && ['/region/eu/storefront','/region/eu/ref=atv_auth'].includes(url.pathname)) {
            html = '<h1>Prime Video homepage</h1>';
          }
          if (recorded && url.origin === prime && url.pathname === '/region/eu/profiles') {
            const path = '/region/eu/profiles?tr=us&amp;step=';
            const step = url.searchParams.get('step');
            const switchMarkup = `<section><span id="lock-label">Profile lock</span><input id="profile-lock" type="checkbox" name="lock" value="on" aria-labelledby="lock-label" style="opacity:0;pointer-events:none" ${lockSaved?'checked':''}><label for="profile-lock">Toggle</label></section>`;
            const saveNotice = '<p role="status">PIN successfully saved</p>';
            const pinSettings = `<h1>Profile PIN and locks</h1><section><h2>Prime Video Profile PIN</h2><button>Update</button></section><form method="post" action="/region/eu/profiles?step=lock-saved">${switchMarkup}<button>Save</button></form>`;
            profileActions.push(step);
            if (step === 'manage' || step === 'lock-saved') {
              html = `<h1>Who's watching?</h1><a href="${path}choose">Add new</a><a href="${path}edit">Edit profile</a><article><span>${name}</span>${step==='lock-saved'&&!omitLockBadge?'<span aria-label="Profile locked">🔒</span>':''}</article>`;
              if (step === 'lock-saved') html += saveNotice;
            }
            if (step === 'choose') html = `<h1>Choose a profile type</h1><label><input type="radio" checked>Adult</label><a href="${path}create">Continue</a>`;
            if (step === 'create' || step === 'avatar-chosen') {
              const image = step === 'create' ? 'default' : 'selected';
              html = `<main><h1>New profile</h1><form action="/region/eu/profiles?step=save-name" method="post">
              <a href="${path}avatars"><img src="/${image}.png" alt="${image}"></a>
              <input placeholder="Enter name" name="name"><button>Save changes</button></form></main>`;
            }
            if (step === 'avatars') html = `<main><h1>Change profile image</h1><a href="${path}unexpected-avatar"><img width="32" height="32" src="/other.png" alt="Classic"></a><a href="${path}avatar-chosen"><img width="32" height="32" src="/selected.png" alt="Elrond"></a></main>`;
            if (step === 'save-name') {
              name = new URLSearchParams(request.postData()).get('name');
              html = `<script>location.href='/region/eu/profiles?step=manage'</script>`;
            }
            if (step === 'edit') {
              const pencil=step=>pencilButton
                ? `<button onclick="location.href='${path}${step}'"><svg width="20" height="20" aria-hidden="true"><path d="M2 2h5v5H2z"/></svg></button>`
                : `<a href="${path}${step}" aria-label="Edit profile">✎</a>`;
              html = `<h1>Manage profiles</h1><article><span>${name}</span>${pencil('editing')}</article><article><span>Other profile</span>${pencil('editing-wrong')}</article>`;
            }
            if (step === 'editing') html = `<h1>Edit profile</h1><input type="text" value="${wrongEditor?'Other profile':name}"><section><h2>Profile PIN and locks</h2><a href="${path}pinandlocks">Manage</a></section><section><h2>Streaming languages</h2><a href="/wrong-setting">Manage</a></section>`;
            if (step === 'pinandlocks') html = `<h1>Profile PIN and locks</h1><section><h2>Prime Video Profile PIN</h2>${pinCreateNeedsHelp?'<button disabled>Create</button>':`<a href="${path}create-pin">Create</a>`}</section><section><h2>Other setting</h2><button>Create</button></section>${pinCreateNeedsHelp?`<a href="${path}create-pin">Open PIN form manually</a>`:''}`;
            if (step === 'pinandlocks' && savedPin) html = pinUpdateNeedsHelp
              ? pinSettings.replace('<button>Update</button>', '<button disabled>Update</button>') +
                `<a href="${path}update-pin">Open PIN form manually</a>` : pinSettings;
            if (step === 'pinandlocks' && savedPin && pinUpdateObstruction) {
              const action = `<button id="update-pin" style="width:180px;height:52px" ${pinUpdateObstruction==='delayed'?'disabled':''} onclick="location.href='${path}update-pin'">Update</button>`;
              const overlay = pinUpdateObstruction === 'delayed'
                ? '<script>setTimeout(()=>document.getElementById("update-pin").disabled=false,700)</script>'
                : '<div '+(pinUpdateObstruction==='modal'?'role="dialog" aria-modal="true"':'')+
                  ' style="position:absolute;left:64px;top:0;width:52px;height:52px;background:gray">Notice</div>';
              html = pinSettings.replace('<button>Update</button>',
                '<div style="position:relative;width:180px;height:52px">'+action+overlay+'</div>');
            }
            if (step === 'create-pin' || step === 'update-pin') html = `<h1>Profile PIN and locks</h1><form method="post" action="/region/eu/profiles?step=pin-saved">
              <h2>${step==='create-pin'?'Create':'Update'} ${name} profile PIN</h2><label>5-digit PIN <input type="password" name="pin"></label><button>Submit</button></form>`;
            if (step === 'pin-saved') {
              assert.equal(new URLSearchParams(request.postData()).get('pin'), '02468');
              savedPin = true;
              html = saveNotice+pinSettings;
            }
            if (step === 'lock-saved') {
              assert.equal(new URLSearchParams(request.postData()).get('lock'), 'on');
              lockSaved = true;
            }
            if (url.searchParams.has('step') && !html) return route.fulfill({ status: 404, body: 'Unexpected test route' });
          }
          if (url.origin === prime && url.pathname === '/manage') html = '<h1>Manage profiles</h1><a href="/add">Add new</a>';
          if (url.origin === prime && url.pathname === '/add') {
            html = '<h1>New profile</h1><form action="/save" method="post"><input placeholder="Enter name" name="name"><button>Save changes</button></form>';
          }
          if (url.origin === prime && url.pathname === '/save' && request.method() === 'POST') {
            const name = new URLSearchParams(request.postData()).get('name');
            assert.equal(name, 'Temporary test profile');
            html = "<h1>Who's watching?</h1><p>Temporary test profile</p>";
          }
          if (!html) return route.abort();
          return route.fulfill({ contentType: 'text/html', body: html });
        });
        return context;
      },
    },
  };
}

test('retries a transient Prime homepage failure before submitting credentials', { skip: !executablePath }, async () => {
  const f = await fixture({ homeFailures: [{ status: 503 }] });
  try {
    const stages = [];
    const session = await openPrimeStockSession(f.wrapped, credentials, { report: stage => stages.push(stage) });
    assert.equal(new URL(session.page.url()).pathname, '/profiles');
    assert.equal(f.homeRequests, 2);
    assert.ok(stages.includes('HOME_RETRY 503 2'));
    assert.deepEqual(f.submitted, [{ email: credentials.email }, { password: credentials.password }]);
  } finally { await f.browser.close(); }
});

test('uses the official Prime storefront when the homepage is persistently unavailable', { skip:!executablePath }, async () => {
  const f = await fixture({homeFailures:Array(3).fill({status:503}),storefront:true});
  try {
    const stages = [];
    const session = await openPrimeStockSession(f.wrapped,credentials,{report:stage=>stages.push(stage)});
    assert.equal(new URL(session.page.url()).pathname,'/profiles');
    assert.equal(f.homeRequests,3);
    assert.ok(stages.includes('HOME_STOREFRONT_FALLBACK 503'));
    assert.deepEqual(f.submitted,[{email:credentials.email},{password:credentials.password}]);
  } finally { await f.browser.close(); }
});

test('bounds homepage retries and stops if Prime requests a longer Retry-After', { skip: !executablePath }, async () => {
  for (const { homeFailures, requests, storefront } of [
    { homeFailures: Array(4).fill({ status: 503 }), requests: 3 },
    { homeFailures: [{ status: 503, headers: { 'retry-after': '120' } }], requests: 1, storefront:true },
    { homeFailures: [{ status: 429 }], requests: 1, storefront:true },
  ]) {
    const f = await fixture({ homeFailures, storefront });
    try {
      await assert.rejects(openPrimeStockSession(f.wrapped, credentials), /PRIME_HOME_HTTP_ERROR/);
      assert.equal(f.homeRequests, requests);
      assert.deepEqual(f.submitted, []);
    } finally { await f.browser.close(); }
  }
});

test('opens the profile list after non-storefront Prime login returns', { skip: !executablePath }, async () => {
  for (const { returnTo, expectedPath, recorded } of [
    { returnTo: '/?tr=us', expectedPath: '/profiles' },
    { returnTo: '/region/eu/ref=atv_auth?tr=us', expectedPath: '/region/eu/profiles', recorded: true },
  ]) {
    const { browser, wrapped } = await fixture({ returnTo, recorded });
    try {
      const states = [];
      const session = await openPrimeStockSession(wrapped, credentials, {
        signInTimeoutMs: 8000, async onStatus(state) { states.push(state); },
      });
      const url = new URL(session.page.url());
      assert.equal(url.pathname, expectedPath);
      assert.equal(url.searchParams.get('step'), 'manage');
      assert.equal(url.searchParams.get('tr'), 'us');
      assert.deepEqual(states, ['signed_in']);
    } finally { await browser.close(); }
  }
});

test('does not verify the session or resubmit credentials if the profile list redirects to sign-in', { skip: !executablePath }, async () => {
  const { browser, wrapped, submitted } = await fixture({ returnTo: '/?tr=us', signedOutAfterLookup: true });
  try {
    const states = [];
    await assert.rejects(openPrimeStockSession(wrapped, credentials, {
      signInTimeoutMs: 8000, async onStatus(state) { states.push(state); },
    }), /PRIME_SESSION_NOT_ESTABLISHED/);
    assert.deepEqual(states, []);
    assert.deepEqual(submitted, [{ email: credentials.email }, { password: credentials.password }]);
  } finally { await browser.close(); }
});

test('follows the recorded storefront, avatar, new-profile PIN and profile-lock screens', { skip: !executablePath }, async () => {
  const { browser, wrapped, profileActions } = await fixture({ recorded: true });
  try {
    const session = await openPrimeStockSession(wrapped, credentials, { signInTimeoutMs: 8000 });
    assert.equal(session.page.viewportSize(), null);
    const cdp = await session.context.newCDPSession(session.page);
    try {
      const { bounds } = await cdp.send('Browser.getWindowForTarget');
      assert.equal(bounds.windowState, 'maximized');
    } finally { await cdp.detach(); }
    const url = new URL(session.page.url());
    assert.equal(url.pathname, '/region/eu/profiles');
    assert.equal(url.searchParams.get('tr'), 'us');
    const result = await controller(session.page, {
      verifyAccount: async candidate => candidate === session.page,
    }).createNamedProfile({ approved: true, name: 'Recorded demo', avatar: true, pin: '02468' });
    assert.deepEqual(result, { outcome: 'verified', name: 'Recorded demo' });
    assert.deepEqual(profileActions, [
      'manage', 'choose', 'create', 'avatars', 'avatar-chosen', 'save-name', 'manage',
      'edit', 'editing', 'pinandlocks', 'create-pin', 'pin-saved', 'lock-saved',
    ]);
  } finally { await browser.close(); }
});

test('resumes PIN setup on the named saved profile without creating a duplicate', { skip: !executablePath }, async () => {
  const { browser, wrapped, profileActions } = await fixture({ recorded: true, existingProfile:'Recorded demo', pencilButton: true });
  try {
    const session = await openPrimeStockSession(wrapped, credentials, { signInTimeoutMs: 8000 });
    const worker = controller(session.page, { verifyAccount: async candidate => candidate === session.page });
    const duplicate = await worker.createNamedProfile({ approved: true, name: 'Recorded demo', avatar: true, pin: '02468' });
    assert.equal(duplicate.reason, 'PRIME_NAME_ALREADY_EXISTS');
    const result = await worker.createNamedProfile({ approved: true, name: 'Recorded demo', pin: '02468', resumePin: true });
    assert.deepEqual(result, { outcome: 'verified', name: 'Recorded demo' });
    assert.deepEqual(profileActions, ['manage','edit','editing','pinandlocks','create-pin','pin-saved','lock-saved']);
  } finally { await browser.close(); }
});

test('stops before opening PIN settings if the editor displays a different profile name', { skip: !executablePath }, async () => {
  const { browser, wrapped, profileActions } = await fixture({ recorded: true, existingProfile:'Recorded demo', pencilButton: true, wrongEditor: true });
  try {
    const session = await openPrimeStockSession(wrapped, credentials, { signInTimeoutMs: 8000 });
    const worker = controller(session.page, { verifyAccount: async candidate => candidate === session.page });
    const result = await worker.createNamedProfile({ approved: true, name: 'Recorded demo', pin: '02468', resumePin: true });
    assert.equal(result.reason, 'PRIME_PIN_PROFILE_EDITOR_MISMATCH');
    assert.deepEqual(profileActions, ['manage','edit','editing']);
  } finally { await browser.close(); }
});

test('continues the same verified job after the owner opens a blocked PIN form', { skip: !executablePath }, async () => {
  const { browser, wrapped, profileActions } = await fixture({ recorded: true, existingProfile:'Recorded demo', pencilButton:true, pinCreateNeedsHelp:true });
  try {
    const session = await openPrimeStockSession(wrapped, credentials, { signInTimeoutMs: 8000 });
    const waiting = [];
    const worker = controller(session.page, {
      verifyAccount: async candidate => candidate === session.page,
      async onPinFormHelp(needed) {
        waiting.push(needed);
        if(needed)await session.page.getByRole('link', {name:'Open PIN form manually'}).click();
      },
    });
    const result = await worker.createNamedProfile({ approved:true, name:'Recorded demo', pin:'02468', resumePin:true });
    assert.deepEqual(result, { outcome:'verified', name:'Recorded demo' });
    assert.deepEqual(waiting, [true,false]);
    assert.deepEqual(profileActions, ['manage','edit','editing','pinandlocks','create-pin','pin-saved','lock-saved']);
  } finally { await browser.close(); }
});

test('existing Prime PIN job waits for the admin to open Update and then saves the requested PIN', { skip:!executablePath }, async () => {
  const {browser,wrapped,profileActions}=await fixture({recorded:true,existingProfile:'Recorded demo',
    pencilButton:true,pinAlreadySaved:true,pinUpdateNeedsHelp:true});
  try {
    const session=await openPrimeStockSession(wrapped,credentials,{signInTimeoutMs:8000});
    const waiting=[],stages=[];
    const worker=controller(session.page,{
      verifyAccount:async candidate=>candidate===session.page,
      report:async stage=>stages.push(stage),
      async onPinFormHelp(needed) {
        waiting.push(needed);
        if (needed) await session.page.getByRole('link',{name:'Open PIN form manually'}).click();
      },
    });
    assert.deepEqual(await worker.updateNamedProfile({action:'pin',name:'Recorded demo',pin:'02468'}),
      {outcome:'verified',name:'Recorded demo'});
    assert.deepEqual(waiting,[true,false]);
    assert.ok(stages.includes('profile_pin_form_opening UPDATE'));
    assert.ok(stages.includes('profile_pin_open_unconfirmed DISABLED'));
    assert.deepEqual(profileActions,['manage','edit','editing','pinandlocks','update-pin','pin-saved','lock-saved']);
  } finally { await browser.close(); }
});

test('turns on and saves the lock without recreating a verified existing PIN', { skip: !executablePath }, async () => {
  const { browser, wrapped, profileActions } = await fixture({ recorded:true, existingProfile:'Recorded demo', pinAlreadySaved:true, omitLockBadge:true });
  try {
    const session = await openPrimeStockSession(wrapped, credentials, { signInTimeoutMs:8000 });
    const stages = [];
    const worker = controller(session.page, {
      verifyAccount: async candidate => candidate === session.page,
      report: async stage => stages.push(stage),
    });
    const result = await worker.createNamedProfile({ approved:true, name:'Recorded demo', resumePin:true });
    assert.deepEqual(result, { outcome:'verified', name:'Recorded demo' });
    assert.deepEqual(profileActions, ['manage','edit','editing','pinandlocks','lock-saved','edit','editing','pinandlocks']);
    assert.ok(stages.includes('profile_lock_saved'));
    assert.ok(!stages.includes('profile_pin_submitting'));
  } finally { await browser.close(); }
});

test('waits for the owner at a puzzle and continues in the same tab before or after password', { skip: !executablePath }, async () => {
  for (const puzzle of ['before','after']) {
    const { browser, wrapped, submitted } = await fixture({ puzzle });
    try {
      const states = [];
      const session = await openPrimeStockSession(wrapped, credentials, {
        signInTimeoutMs:8000, approvalTimeoutMs:8000,
        async onStatus(state,page) {
          states.push(state);
          if (state === 'awaiting_puzzle') {
            assert.equal(submitted.length,puzzle==='before'?1:2);
            await page.getByRole('link',{name:'Test owner completes verification'}).click();
          }
        },
      });
      assert.equal(new URL(session.page.url()).pathname,'/profiles');
      assert.deepEqual(submitted,[{email:credentials.email},{password:credentials.password}]);
      assert.deepEqual(states,puzzle==='before'?['awaiting_puzzle','signing_in','signed_in']:['awaiting_puzzle','signed_in']);
    } finally { await browser.close(); }
  }
});

test('signs into the selected Stock in a fresh context and waits for the owner at OTP', { skip: !executablePath }, async () => {
  for (const otp of [false, true]) {
    const { browser, wrapped, submitted } = await fixture({ otp, continueOverride: !otp });
    try {
      const states = [];
      const session = await openPrimeStockSession(wrapped, credentials, {
        signInTimeoutMs: 8000,
        approvalTimeoutMs: 8000,
        async onStatus(state, page) {
          states.push(state);
          if (state === 'awaiting_approval') {
            assert.deepEqual(submitted, [{ email: credentials.email }, { password: credentials.password }]);
            await page.locator('#auth-mfa-otpcode').fill('123456');
            await page.getByRole('button', { name: 'Verify' }).click();
          }
        },
      });
      assert.equal(new URL(session.page.url()).pathname, '/profiles');
      assert.deepEqual(states, otp ? ['awaiting_approval', 'signed_in'] : ['signed_in']);
      assert.deepEqual(submitted.slice(0, 2), [{ email: credentials.email }, { password: credentials.password }]);
      const result = await controller(session.page, {
        verifyAccount: async candidate => candidate === session.page && candidate.context() === session.context,
      }).createNamedProfile({ approved: true, name: 'Temporary test profile' });
      assert.deepEqual(result, { outcome: 'verified', name: 'Temporary test profile' });
    } finally { await browser.close(); }
  }
});

test('allows an Amazon sign-in email-only form to post to a same-origin alternate endpoint', { skip: !executablePath }, async () => {
  const { browser, wrapped, submitted } = await fixture({ emailAction: '/account/identifier' });
  try {
    const session = await openPrimeStockSession(wrapped, credentials, { signInTimeoutMs: 8000 });
    assert.equal(new URL(session.page.url()).pathname, '/profiles');
    assert.deepEqual(submitted, [{ email: credentials.email }, { password: credentials.password }]);
  } finally { await browser.close(); }
});

test('refuses an external email target and a same-origin non-sign-in password target', { skip: !executablePath }, async () => {
  for (const { options, expected } of [
    { options: { emailAction: 'https://example.test/account/identifier' }, expected: [] },
    { options: { emailAction: 'https://www.amazon.com/account/identifier' }, expected: [] },
    { options: { passwordAction: '/account/identifier' }, expected: [{ email: credentials.email }] },
  ]) {
    const { browser, wrapped, submitted } = await fixture(options);
    try {
      await assert.rejects(openPrimeStockSession(wrapped, credentials), /PRIME_SIGN_IN_FORM_UNSAFE/);
      assert.deepEqual(submitted, expected);
    } finally { await browser.close(); }
  }
});

test('submits the native Continue control inside an Amazon-style wrapper', { skip: !executablePath }, async () => {
  const { browser, wrapped, submitted } = await fixture({ wrappedContinue: true });
  try {
    const session = await openPrimeStockSession(wrapped, credentials, { signInTimeoutMs: 8000 });
    assert.equal(new URL(session.page.url()).pathname, '/profiles');
    assert.deepEqual(submitted, [{ email: credentials.email }, { password: credentials.password }]);
  } finally { await browser.close(); }
});

test('reports a sign-in response without fields and sends no credentials', { skip: !executablePath }, async () => {
  const { browser, wrapped, submitted } = await fixture({ noFields: true });
  const stages = [];
  try {
    await assert.rejects(openPrimeStockSession(wrapped, credentials, {
      signInTimeoutMs: 2200,
      report: stage => stages.push(stage),
    }), /PRIME_SIGN_IN_FIELDS_NOT_FOUND/);
    assert.ok(stages.includes('NAVIGATION AMAZON SIGN_IN 202'));
    assert.ok(stages.includes('FORM NO_RECOGNIZED_FIELDS'));
    assert.deepEqual(submitted, []);
  } finally { await browser.close(); }
});

test('waits for Continue shopping and resumes the same Amazon sign-in', { skip: !executablePath }, async () => {
  const { browser, wrapped, submitted } = await fixture({ shopping: true });
  try {
    const states = [];
    const session = await openPrimeStockSession(wrapped, credentials, {
      signInTimeoutMs: 8000,
      approvalTimeoutMs: 8000,
      async onStatus(state, page) {
        states.push(state);
        if (state === 'awaiting_continue') {
          assert.deepEqual(submitted, []);
          await page.getByRole('button', { name: 'Continue shopping', exact: true }).click();
        }
      },
    });
    assert.equal(new URL(session.page.url()).pathname, '/profiles');
    assert.deepEqual(states, ['awaiting_continue', 'signing_in', 'signed_in']);
    assert.deepEqual(submitted, [{ email: credentials.email }, { password: credentials.password }]);
  } finally { await browser.close(); }
});

test('does not fill or send the password if the form targets a different origin', { skip: !executablePath }, async () => {
  const { browser, wrapped, submitted } = await fixture({ unsafe: true });
  try {
    await assert.rejects(openPrimeStockSession(wrapped, credentials), /PRIME_SIGN_IN_FORM_UNSAFE/);
    assert.deepEqual(submitted, [{ email: credentials.email }]);
  } finally { await browser.close(); }
});


test('Prime updates a PIN automatically when the real button has an exposed edge or becomes enabled', { skip:!executablePath }, async () => {
  for (const pinUpdateObstruction of ['center','delayed']) {
    const {browser,wrapped,profileActions}=await fixture({recorded:true,existingProfile:'Recorded demo',
      pinAlreadySaved:true,pinUpdateObstruction});
    try {
      const session=await openPrimeStockSession(wrapped,credentials,{signInTimeoutMs:8000});
      const stages=[];
      const worker=controller(session.page,{
        verifyAccount:async candidate=>candidate===session.page,
        report:async event=>stages.push(event),
        onPinFormHelp:async()=>assert.fail('An actionable control should recover automatically.'),
      });
      assert.deepEqual(await worker.updateNamedProfile({action:'pin',name:'Recorded demo',pin:'02468'}),
        {outcome:'verified',name:'Recorded demo'});
      assert.equal(stages.includes('profile_pin_click_recovery VISIBLE_POINT'),pinUpdateObstruction==='center');
      assert.ok(stages.includes('profile_pin_saved'));
      assert.equal(profileActions.filter(step=>step==='pin-saved').length,1);
    } finally { await browser.close(); }
  }
});

test('Prime does not activate the PIN control behind an active modal', { skip:!executablePath }, async () => {
  const {browser,wrapped,profileActions}=await fixture({recorded:true,existingProfile:'Recorded demo',
    pinAlreadySaved:true,pinUpdateObstruction:'modal'});
  try {
    const session=await openPrimeStockSession(wrapped,credentials,{signInTimeoutMs:8000});
    const stages=[];
    const worker=controller(session.page,{
      verifyAccount:async candidate=>candidate===session.page,report:async event=>stages.push(event),
    });
    await assert.rejects(worker.updateNamedProfile({action:'pin',name:'Recorded demo',pin:'02468'}),/PRIME_PIN_FORM_NOT_OPENED/);
    assert.ok(stages.includes('profile_pin_open_unconfirmed MODAL'));
    assert.ok(!profileActions.includes('update-pin') && !profileActions.includes('pin-saved'));
  } finally { await browser.close(); }
});

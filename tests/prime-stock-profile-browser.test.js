'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { controller } = require('../scripts/prime-profile-name-worker');
const { reauthenticatePrimeProfile } = require('../hosted-worker/prime-stock-login');

const executablePath = process.env.PRIME_TEST_CHROMIUM;
const prime = 'https://www.primevideo.com';
const amazon = 'https://www.amazon.es';
const credentials = { email: 'stock@example.test', password: 'fixture-password' };

async function profileFixture({ locked = true, hasPin = true, useAccount = true, removal = 'normal', pinGateAt = 'editor', emailFirst = false, temporaryReset = false, duplicate = false } = {}, fn) {
  const { chromium } = require(process.env.PRIME_TEST_PLAYWRIGHT || 'playwright');
  const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 480 } });
    const writes = [];
    let exists = true;
    let authorized = !locked;
    let newPin = '09876';
    const dialog = (title, action, extra = '') =>
      `<section role="dialog"><h2>${title}</h2><form method="post" action="/${action}"><input type="password" name="pin" maxlength="5"><button>Submit</button></form>${extra}</section>`;
    const editor = '<main><h1>Edit profile</h1><input value="My Love"><section><h2>Profile PIN and locks</h2><a href="/settings">Manage</a></section>' +
      '<div style="height:550px"></div><section><h2>Remove profile</h2><a href="/remove-confirm">Remove</a></section></main>';
    const picker = () => `<h1>Who's watching?</h1><a href="/manage">Edit profile</a>${exists ? `<article><span>My Love</span>${locked ? '<span aria-label="Profile locked">🔒</span>' : ''}</article>` : '<a>Add new</a>'}`;
    const settings = () => `<h1>Profile PIN and locks</h1><section><h2>Prime Video Profile PIN</h2><a href="/${hasPin ? 'update-pin' : 'create-pin'}">${hasPin ? 'Update' : 'Create'}</a></section>
      <form method="post" action="/save-lock"><label>Profile lock <input type="checkbox" name="locked" ${locked ? 'checked' : ''}></label><button>Save</button></form>`;
    const localGate = () => dialog('Enter My Love Profile PIN','profile-gate',
      (useAccount ? '<a href="/enter-account">Use Account PIN</a>' : '')+'<a href="/forgot">Forgot PIN?</a>');
    await page.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const submitted = new URLSearchParams(request.postData() || '');
      const bounce = path => route.fulfill({ contentType:'text/html', body:'<script>window.location.assign('+JSON.stringify(path)+');</script>' });
      let html;
      if (url.origin === amazon && url.pathname === '/ap/signin') {
        if (request.method() === 'GET') html = emailFirst
          ? '<form method="post" action="/account/identifier"><input id="ap_email" name="email"><button id="continue">Continue</button></form>'
          : '<form method="post" action="/ap/signin"><input id="ap_password" type="password" name="password"><button id="signInSubmit">Sign in</button></form>';
        else {
          assert.equal(submitted.get('password'),credentials.password);
          writes.push('reauthenticate');
          return bounce(prime+'/create-pin');
        }
      }
      if (url.origin === amazon && url.pathname === '/account/identifier') {
        assert.equal(submitted.get('email'),credentials.email);
        writes.push('reauthenticate-email');
        html = '<form method="post" action="/ap/signin"><input id="ap_password" type="password" name="password"><button id="signInSubmit">Sign in</button></form>';
      }
      if (url.origin === prime) switch (url.pathname) {
        case '/':
        case '/profiles': html = picker(); break;
        case '/manage':
          html = '<h1>Manage profiles</h1><article><span>My Love</span> <a aria-label="Edit My Love" href="/editor">Edit</a></article>' +
            (duplicate ? '<article><span>my love</span> <a aria-label="Edit my love" href="/editor">Edit</a></article>' : '');
          break;
        case '/editor': html = authorized || pinGateAt !== 'editor' ? editor : localGate(); break;
        case '/enter-account': html = dialog('Enter Account PIN','account-gate','<a href="/editor">Use Profile PIN</a>'); break;
        case '/account-gate':
          assert.equal(submitted.get('pin'),'01928');
          writes.push('account-gate');
          authorized = true;
          return bounce('/editor');
        case '/profile-gate':
          assert.equal(submitted.get('pin'),newPin);
          writes.push('profile-gate');
          authorized = true;
          return bounce('/editor');
        case '/forgot': html = '<section><h2>Reset My Love Profile PIN</h2><form method="post" action="/reset"><button>Submit</button></form><a href="/editor">Cancel</a></section>'; break;
        case '/reset':
          writes.push('reset');
          hasPin = false;
          authorized = true;
          return bounce(amazon+'/ap/signin');
        case '/settings': html = !authorized && pinGateAt === 'settings' ? settings()+localGate() : settings(); break;
        case '/create-pin': html = settings()+dialog('Create My Love profile PIN','save-pin'); break;
        case '/update-pin': html = settings()+dialog('Update My Love profile PIN','save-pin'); break;
        case '/save-pin':
          newPin = submitted.get('pin');
          if (temporaryReset) assert.match(newPin,/^\d{5}$/);
          else assert.equal(newPin,'01234');
          writes.push('save-pin');
          hasPin = true;
          html = '<p role="status">PIN successfully saved</p>'+settings();
          break;
        case '/save-lock':
          if (!authorized && pinGateAt === 'save') { html = settings()+localGate(); break; }
          locked = submitted.has('locked');
          writes.push(locked ? 'lock-on' : 'lock-off');
          html = '<p role="status">Settings successfully saved</p>'+picker();
          break;
        case '/remove-confirm':
          html = editor+'<div role="dialog"><h2>Remove profile</h2><form action="/remove" method="post"><button'+
            (removal==='disabled'?' disabled':'')+'>Remove profile</button></form><a href="/editor">Keep profile</a></div>';
          break;
        case '/remove':
          exists = false;
          writes.push('remove');
          html = removal==='stale-editor' ? editor : '<p role="status">You’ve removed My Love’s profile.</p>'+picker();
          break;
      }
      return html ? route.fulfill({ contentType:'text/html',body:html }) : route.abort();
    });
    await page.goto(prime);
    await fn(page,writes,()=>({exists,locked,hasPin}), () => { authorized = !locked; });
  } finally {
    await browser.close();
  }
}

test('Prime profile update accepts the account PIN, removes the lock and removes only the named profile', { skip:!executablePath }, async () => {
  await profileFixture({}, async (page,writes,state,resetAuthorization) => {
    const worker = controller(page, { verifyAccount:async () => true, accountPin:'01928' });
    assert.equal((await worker.updateNamedProfile({ name:'My Love', action:'unpin' })).outcome,'verified');
    assert.deepEqual(state(),{exists:true,locked:false,hasPin:true});
    resetAuthorization();
    await page.goto(prime);
    assert.equal((await worker.updateNamedProfile({ name:'My Love', action:'pin',pin:'01234' })).outcome,'verified');
    assert.equal(state().locked,true);
    resetAuthorization();
    await page.goto(prime);
    assert.equal((await worker.updateNamedProfile({ name:'My Love', action:'remove' })).outcome,'verified');
    assert.deepEqual(writes,['account-gate','lock-off','save-pin','lock-on','account-gate','remove']);
    assert.equal(state().exists,false);
  });
});

test('Prime profile reset uses the exact Forgot PIN dialog and the trusted Amazon password form', { skip:!executablePath }, async () => {
  await profileFixture({ useAccount:false }, async (page,writes,state) => {
    const worker = controller(page, { verifyAccount:async () => true,
      reauthenticate:(candidate, expected) => reauthenticatePrimeProfile(candidate,expected,credentials) });
    assert.equal((await worker.updateNamedProfile({ name:'My Love',action:'pin',pin:'01234' })).outcome,'verified');
    assert.deepEqual(writes,['reset','reauthenticate','save-pin','lock-on']);
    assert.deepEqual(state(),{exists:true,locked:true,hasPin:true});
  });
});

test('Prime profile removal stops at the PIN gate without an authorized PIN', { skip:!executablePath }, async () => {
  await profileFixture({}, async (page,writes,state) => {
    const worker = controller(page, { verifyAccount:async () => true });
    await assert.rejects(worker.updateNamedProfile({ name:'My Love',action:'remove' }),/PRIME_PROFILE_PIN_REQUIRED/);
    assert.deepEqual(writes,[]);
    assert.equal(state().exists,true);
  });
});

test('Prime imports a visible locked profile without opening its profile or entering a PIN', { skip:!executablePath }, async () => {
  await profileFixture({}, async (page,writes,state) => {
    const requests=[];
    page.on('request',request=>requests.push(new URL(request.url()).pathname));
    const worker=controller(page,{verifyAccount:async()=>true,accountPin:'01928'});
    assert.deepEqual(await worker.inspectNamedProfile({name:'my LOVE',pin:'09876'}),
      {outcome:'verified',access:'pending-pin',pin:''});
    await assert.rejects(worker.inspectNamedProfile({name:'My'}),/PRIME_IMPORT_PROFILE_NOT_FOUND/);
    await assert.rejects(worker.inspectNamedProfile({name:'Edit profile'}),/PRIME_IMPORT_PROFILE_NOT_FOUND/);
    assert.deepEqual(writes,[]);
    assert.deepEqual(requests,[]);
    assert.equal(state().locked,true);
  });
  await profileFixture({duplicate:true},async (page,writes) => {
    await page.goto(prime+'/profiles?step=manage');
    await page.locator('article').first().evaluate(el=>el.parentNode.append(el.cloneNode(true)));
    const worker=controller(page,{verifyAccount:async()=>true});
    await assert.rejects(worker.inspectNamedProfile({name:'My Love'}),/PRIME_IMPORT_PROFILE_NOT_UNIQUE/);
    assert.deepEqual(writes,[]);
  });
});

test('Prime live-only removal uses the supplied current PIN without returning it as a new Stock PIN', { skip:!executablePath }, async () => {
  const { runPrimeProfileAction } = require('../hosted-worker/prime-stock-batch');
  await profileFixture({},async (page,writes,state) => {
    const result=await runPrimeProfileAction(page,{action:'remove-live'},{name:'My Love',pin:'09876',profilePin:''},
      {verifyAccount:async()=>true,report(){},onStatus:async()=>{}});
    assert.equal(result.outcome,'verified');
    assert.equal(result.pin,'');
    assert.deepEqual(writes,['profile-gate','remove']);
    assert.equal(state().exists,false);
  });
});

test('Prime retries only the profile-list verification when the removal is saved but the editor stays open', { skip:!executablePath }, async () => {
  const { runPrimeProfileAction } = require('../hosted-worker/prime-stock-batch');
  await profileFixture({locked:false,removal:'stale-editor'},async (page,writes,state) => {
    const stages=[];
    await page.goto(prime+'/profiles?step=manage&tr=us');
    const result=await runPrimeProfileAction(page,{action:'remove-live'},{name:'My Love',pin:'',profilePin:''},
      {verifyAccount:async()=>true,report:stage=>stages.push(stage),onStatus:async()=>{}});
    assert.equal(result.outcome,'verified');
    assert.deepEqual(writes,['remove']);
    assert.equal(state().exists,false);
    assert.ok(stages.includes('profile_removed_after_readback'));
    assert.equal(new URL(page.url()).searchParams.get('tr'),'us');
  });
});

test('A disabled Prime removal confirmation is reported before any irreversible submission', { skip:!executablePath }, async () => {
  const { runPrimeProfileAction } = require('../hosted-worker/prime-stock-batch');
  await profileFixture({locked:false,removal:'disabled'},async (page,writes,state) => {
    const result=await runPrimeProfileAction(page,{action:'remove-live'},{name:'My Love',pin:'',profilePin:''},
      {verifyAccount:async()=>true,report(){},onStatus:async()=>{}});
    assert.equal(result.reason,'PRIME_PROFILE_REMOVE_CONFIRM_DISABLED');
    assert.equal(result.mutationPossible,false);
    assert.deepEqual(writes,[]);
    assert.equal(state().exists,true);
  });
});

test('Prime unpin completes the official Forgot PIN recovery at settings or Save and verifies the lock is off', { skip:!executablePath }, async () => {
  const { runPrimeProfileAction } = require('../hosted-worker/prime-stock-batch');
  for (const pinGateAt of ['settings','save']) {
    await profileFixture({pinGateAt,emailFirst:true,temporaryReset:true},async (page,writes,state) => {
      const stages=[];
      await page.goto(prime+'/profiles?step=manage&tr=us');
      const result=await runPrimeProfileAction(page,{...credentials,action:'unpin'},{name:'my LOVE',pin:'',profilePin:''},
        {verifyAccount:async()=>true,report:stage=>stages.push(stage),onStatus:async()=>{}});
      assert.equal(result.outcome,'verified',JSON.stringify({pinGateAt,reason:result.reason,stages}));
      assert.equal(result.pin,'');
      assert.deepEqual(writes,['reset','reauthenticate-email','reauthenticate','save-pin','lock-off']);
      assert.deepEqual(state(),{exists:true,locked:false,hasPin:true});
      assert.ok(stages.includes('profile_lock_off_verified_after_reset'));
    });
  }
});

test('Prime live-only removal recovers a forgotten profile PIN before opening the exact removal dialog', { skip:!executablePath }, async () => {
  const { runPrimeProfileAction } = require('../hosted-worker/prime-stock-batch');
  await profileFixture({temporaryReset:true},async (page,writes,state) => {
    await page.goto(prime+'/profiles?step=manage&tr=us');
    const result=await runPrimeProfileAction(page,{...credentials,action:'remove-live'},{name:'my LOVE',pin:'',profilePin:''},
      {verifyAccount:async()=>true,report(){},onStatus:async()=>{}});
    assert.equal(result.outcome,'verified',result.reason);
    assert.equal(result.pin,'');
    assert.deepEqual(writes,['reset','reauthenticate','save-pin','remove']);
    assert.equal(state().exists,false);
  });
});


test('Prime case-insensitive lookup rejects partial names and duplicate case variants', { skip:!executablePath }, async () => {
  await profileFixture({locked:false,duplicate:true},async (page,writes,state) => {
    const worker = controller(page,{verifyAccount:async()=>true});
    for (const name of ['MY LOVE','My']) {
      await page.goto(prime);
      await assert.rejects(worker.updateNamedProfile({name,action:'remove'}),/PRIME_PIN_PROFILE_NOT_UNIQUE/);
      assert.deepEqual(writes,[]);
      assert.equal(state().exists,true);
    }
  });
});

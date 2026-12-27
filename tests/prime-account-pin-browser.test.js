'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { controller } = require('../scripts/prime-profile-name-worker');
const { reauthenticatePrimeProfile } = require('../hosted-worker/prime-stock-login');

const executablePath = process.env.PRIME_TEST_CHROMIUM;
const prime = 'https://www.primevideo.com';
const amazon = 'https://www.amazon.es';
const list = '/region/eu/profiles?step=manage&tr=us';
const stockPin = '13579';
const defaultPin = '02468';
const password = 'fixture-account-password';

test('Prime creation uses known Account PINs and resets only after rejection', {skip:!executablePath}, async t => {
  const { chromium } = require(process.env.PRIME_TEST_PLAYWRIGHT || 'playwright');
  const browser = await chromium.launch({executablePath,args:['--no-sandbox']});
  t.after(() => browser.close());

  async function create({
    livePin, length=5, configuredPin=length === 4 ? '2468' : defaultPin,
    retry=true, rejectNotice=true, failCheckpoint=false, unknownLength=false, names=['Nova'],
  }) {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      const events = [], profiles = [];
      const redirect = (route,location) => route.fulfill({
        contentType:'text/html; charset=utf-8',body:'<script>location.replace('+JSON.stringify(location)+')</script>',
      });
      const savedPin = length === 4 ? '1357' : stockPin;
      const constraint = unknownLength ? '' : ' maxlength="'+length+'"';
      const gate = rejected => '<form method="post" action="/authorize"><h1>Enter Account PIN</h1>' +
        (rejected && rejectNotice ? '<p role="alert">That PIN doesn’t match your account. Please try again.</p>' : '') +
        '<input type="password"'+constraint+' name="pin" oninput="this.form.querySelector(\'[role=alert]\')?.remove()">' +
        '<button>Submit</button><a href="/forgot">Forgot PIN?</a></form>';
      await context.route('**/*',async route => {
        const request = route.request(), url = new URL(request.url());
        const form = new URLSearchParams(request.postData());
        let body;
        if (url.origin === amazon && url.pathname === '/ap/signin') {
          if (request.method() === 'POST') {
            if (form.get('password') !== password) return route.fulfill({status:403,body:'invalid fixture credentials'});
            events.push('owner-reauthenticated');
            return redirect(route,prime+'/new-account-pin');
          }
          body = '<form method="post" action="/ap/signin"><input id="ap_password" name="password" type="password"><button>Sign in</button></form>';
        } else if (url.origin === prime) {
          switch (url.pathname) {
            case '/region/eu/profiles':
              body = "<h1>Who's watching?</h1>"+profiles.map(name => '<p>'+name+'</p>').join('')+'<a href="/gate">Add new</a>';
              break;
            case '/gate': body = gate(false); break;
            case '/authorize':
              events.push(['attempt',form.get('pin')]);
              if (form.get('pin') !== livePin) body = gate(true);
              else return redirect(route,'/create-profile');
              break;
            case '/forgot':
              events.push('forgot');
              body = '<form method="post" action="/confirm-reset"><h1>Reset Account PIN</h1><button>Submit</button><a href="/gate">Cancel</a></form>';
              break;
            case '/confirm-reset': return redirect(route,amazon+'/ap/signin');
            case '/new-account-pin':
              body = '<form method="post" action="/save-account-pin"><h1>Create Account PIN</h1><label>'+
                length+'-digit PIN <input type="password"'+constraint+' name="pin"></label><button>Submit</button></form>';
              break;
            case '/save-account-pin':
              livePin = form.get('pin');
              events.push('prime-saved-account-pin');
              body = '<h1>Account PIN and locks</h1><h2>Prime Video Account PIN</h2><button>Update</button><p role="status">Successfully saved</p>';
              break;
            case '/create-profile':
              body = '<form method="post" action="/save-profile"><h1>New profile</h1><input placeholder="Enter name" name="name"><button>Save changes</button></form>';
              break;
            case '/save-profile':
              profiles.push(form.get('name'));
              return redirect(route,list);
          }
        }
        return body ? route.fulfill({contentType:'text/html; charset=utf-8',body}) : route.abort();
      });
      await page.goto(prime+list);
      const accountPinPolicy = {
        defaultPins:{4:'2468',5:defaultPin,[length]:configuredPin},stockPin:savedPin,
        onReset:retry ? async pin => {
          assert.equal(pin,configuredPin);
          events.push('stock-synced-account-pin');
          if (failCheckpoint) throw Error('PRIME_ACCOUNT_PIN_STOCK_SYNC_FAILED');
        } : undefined,
      };
      const outcomes = [];
      for (const name of names) {
        const worker = controller(page,{
          verifyAccount:async () => true,accountPinPolicy,
          reauthenticate:(p,expected) => reauthenticatePrimeProfile(p,expected,{email:'fixture@example.test',password}),
        });
        outcomes.push(await worker.createNamedProfile({name,approved:true}));
      }
      return {events,profiles,outcomes};
    } finally {
      await context.close();
    }
  }

  await t.test('uses compatible default ahead of Stock', async () => {
    const result = await create({livePin:defaultPin});
    assert.deepEqual(result.profiles,['Nova'],JSON.stringify(result));
    assert.deepEqual(result.events,[['attempt',defaultPin]]);
  });
  await t.test('falls back to Stock once, reuses accepted PIN in the batch', async () => {
    const result = await create({livePin:stockPin,names:['Nova','Mira']});
    assert.deepEqual(result.profiles,['Nova','Mira']);
    assert.deepEqual(result.events,[['attempt',defaultPin],['attempt',stockPin],['attempt',stockPin]]);
  });
  await t.test('completes normal owner authentication, saves reset and resumes Add new', async () => {
    const result = await create({livePin:'97531',names:['Nova','Mira']});
    assert.deepEqual(result.outcomes.map(row=>row.outcome),['verified','verified']);
    assert.deepEqual(result.profiles,['Nova','Mira']);
    assert.deepEqual(result.events,[
      ['attempt',defaultPin],['attempt',stockPin],'forgot','owner-reauthenticated',
      'prime-saved-account-pin','stock-synced-account-pin',['attempt',defaultPin],['attempt',defaultPin],
    ]);
  });
  await t.test('keeps an incompatible default out of the form and does not reset to it', async () => {
    const result = await create({livePin:'97531',configuredPin:'2468'});
    assert.equal(result.outcomes[0].reason,'PRIME_DEFAULT_ACCOUNT_PIN_LENGTH_MISMATCH');
    assert.deepEqual(result.events,[['attempt',stockPin]]);
  });
  await t.test('uses the four-digit default for a regional lock and reset form', async () => {
    const result = await create({livePin:'9753',length:4});
    assert.deepEqual(result.profiles,['Nova']);
    assert.deepEqual(result.events,[
      ['attempt','2468'],['attempt','1357'],'forgot','owner-reauthenticated',
      'prime-saved-account-pin','stock-synced-account-pin',['attempt','2468'],
    ]);
  });
  await t.test('does not guess if Prime supplies no PIN length', async () => {
    const result = await create({livePin:defaultPin,unknownLength:true});
    assert.equal(result.outcomes[0].reason,'PRIME_ACCOUNT_PIN_LENGTH_UNDETECTED');
    assert.deepEqual(result.events,[]);
  });
  await t.test('missing explicit rejection does not trigger a retry or reset', async () => {
    const result = await create({livePin:'97531',rejectNotice:false});
    assert.equal(result.outcomes[0].reason,'PRIME_ACCOUNT_PIN_OUTCOME_UNCONFIRMED');
    assert.deepEqual(result.events,[['attempt',defaultPin]]);
  });
  await t.test('does not create a profile if the reset checkpoint cannot be saved', async () => {
    const result = await create({livePin:'97531',failCheckpoint:true});
    assert.equal(result.outcomes[0].reason,'PRIME_ACCOUNT_PIN_STOCK_SYNC_FAILED');
    assert.deepEqual(result.profiles,[]);
    assert.equal(result.events.at(-1),'stock-synced-account-pin');
  });
});

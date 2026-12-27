'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { openPrimeStockSession } = require('../hosted-worker/prime-stock-login');
const { controller } = require('../scripts/prime-profile-name-worker');

const executablePath = process.env.PRIME_TEST_CHROMIUM;
const amazon = 'https://www.amazon.co.uk';
const prime = 'https://www.primevideo.com';
const credentials = { email: 'prime-test@example.test', password: 'fixture-secret' };

async function fixture({ otp = false, unsafe = false, noFields = false, shopping = false, continueOverride = false, wrappedContinue = false, emailAction, passwordAction } = {}) {
  const { chromium } = require(process.env.PRIME_TEST_PLAYWRIGHT || 'playwright');
  const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
  const submitted = [];
  return {
    submitted,
    browser,
    wrapped: {
      async newContext() {
        const context = await browser.newContext();
        await context.route('**/*', async route => {
          const request = route.request();
          const url = new URL(request.url());
          let html = '';
          if (url.origin === prime && url.pathname === '/') html = '<a href="/auth-redirect">Sign In</a>';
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
            }
            if (step === 'complete' && otp) {
              html = '<form method="post" action="/ap/mfa"><input id="auth-mfa-otpcode" name="otpCode" autocomplete="one-time-code"><button>Verify</button></form>';
            } else if (step === 'complete') {
              html = `<script>location.href='${prime}/profiles'</script>`;
            }
          }
          if (url.origin === amazon && url.pathname === '/ap/mfa') {
            submitted.push(Object.fromEntries(new URLSearchParams(request.postData())));
            html = `<script>location.href='${prime}/profiles'</script>`;
          }
          if (url.origin === prime && url.pathname === '/profiles') {
            html = "<h1>Who's watching?</h1><a href='/manage'>Edit profile</a>";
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

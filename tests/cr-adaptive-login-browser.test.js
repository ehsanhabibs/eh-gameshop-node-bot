'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { adaptiveSignIn } = require('../hosted-worker/cr-adaptive-login');

const executablePath = process.env.CR_LOGIN_TEST_CHROME;

test('real Chrome completes password mode before filling the collapsed password field', { skip: !executablePath }, async () => {
  const { chromium } = require(process.env.CR_LOGIN_TEST_PLAYWRIGHT || 'playwright');
  const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    const messages = [];
    await page.route('https://sso.crunchyroll.com/login', route => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<form method="post">
        <label>Email <input name="email" type="email" required></label>
        <section aria-hidden="true" style="height:0;overflow:hidden">
          <label>Password <input type="password" required></label>
        </section>
        <button type="submit" id="password-login" data-t="continue-button">Log in with password</button>
        <button type="button" id="otp">Get a one-time login code</button>
      </form>
      <script>
        const form = document.querySelector('form');
        const panel = form.querySelector('section');
        const password = form.querySelector('[type=password]');
        const button = document.querySelector('#password-login');
        window.evidence = { passwordBeforeMode: false, mode: 0, submit: 0, otp: 0 };
        password.oninput = () => { if (panel.getAttribute('aria-hidden') === 'true') evidence.passwordBeforeMode = true; };
        button.onclick = event => {
          if (panel.getAttribute('aria-hidden') === 'false') return;
          event.preventDefault();
          evidence.mode++;
          panel.setAttribute('aria-hidden', 'false');
          panel.style.height = 'auto';
          button.dataset.t = 'login-button';
        };
        form.onsubmit = event => { event.preventDefault(); evidence.submit++; };
        document.querySelector('#otp').onclick = () => { evidence.otp++; };
      </script>`
    }));
    await page.goto('https://sso.crunchyroll.com/login');
    assert.equal(await page.locator('input[type=password]').isVisible(), true);
    await adaptiveSignIn(page, { email: 'owner@example.test', password: 'fixture-secret' }, {
      allowed: url => url.origin === 'https://sso.crunchyroll.com' && url.pathname === '/login',
      verification: async () => false,
      read: value => value,
      delay,
      trace: value => messages.push(value)
    });
    assert.deepEqual(await page.evaluate(() => window.evidence), { passwordBeforeMode: false, mode: 1, submit: 1, otp: 0 });
    assert.ok(messages.indexOf('CR_LOGIN_STEP_PASSWORD_MODE') < messages.indexOf('CR_LOGIN_STEP_PASSWORD_FILLED'));
    assert.ok(messages.includes('CR_LOGIN_STEP_DOM_SUBMIT'));
  } finally { await browser.close(); }
});

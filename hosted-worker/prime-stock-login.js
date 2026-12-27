'use strict';

const { setTimeout: delay } = require('node:timers/promises');

const primeHome = 'https://www.primevideo.com/';
const primeStorefront = new URL('/storefront',primeHome).href;
const primeHosts = new Set(['www.primevideo.com', 'primevideo.com']);
const amazonHosts = new Set(['www.amazon.com', 'www.amazon.co.uk', 'www.amazon.ca', 'www.amazon.de', 'www.amazon.in', 'www.amazon.com.au', 'www.amazon.es', 'amazon.es']);
const accountFlow = /^\/ap\/(?:signin|cvf|mfa|challenge|verify)(?:\/|$)/;
const profilesPath = /^\/(?:region\/[a-z]+\/)?profiles\/?$/;
const regionalPrefix = /^\/region\/[a-z]+(?=\/|$)/;
const authPath = /(?:^|\/)(?:ap|ax|auth(?:[-_][a-z]+)?|signin|sign-in|oauth2?|callback|verify|challenge|mfa)(?=\/|$)/i;
const nativeSubmit = 'button:where(:not([type]), [type="submit"]), input[type="submit"]';

function secureUrl(value, base) {
  try {
    const url = new URL(value, base);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port) return url;
  } catch { /* Invalid URLs cannot receive credentials. */ }
  return null;
}

function isSignIn(url) {
  return url && (amazonHosts.has(url.hostname) || primeHosts.has(url.hostname)) &&
    /^\/ap\/signin\/?$/.test(url.pathname);
}

async function oneVisible(locator) {
  const visible = locator.filter({ visible: true });
  return await visible.count() === 1 ? visible : null;
}

async function verifySubmitTarget(submit, signInOrigin, step, report) {
  const target = await submit.evaluate(button => ({
    action: button.hasAttribute('formaction') ? button.formAction : button.form?.action,
    method: button.hasAttribute('formmethod') ? button.formMethod : button.form?.method,
  }));
  const destination = secureUrl(target.action);
  const approvedHost = destination && (amazonHosts.has(destination.hostname) || primeHosts.has(destination.hostname));
  const route = approvedHost && /^\/(?:ap|ax)\/[a-z-]{1,24}\/?$/i.test(destination.pathname) ? destination.pathname : 'other';
  const host = approvedHost ? destination.hostname : 'unrecognized';
  const method = target.method === 'post' ? 'POST' : target.method === 'get' ? 'GET' : 'OTHER';
  const sameOrigin = destination?.origin === signInOrigin.origin;
  if (report) report(`FORM_TARGET ${host} ${route} ${method} ${sameOrigin ? 'SAME_ORIGIN' : 'OTHER_ORIGIN'}`);
  // Amazon can use a separate endpoint to look up an account before asking for its password.
  const amazonEmailLookup = step === 'email' && amazonHosts.has(signInOrigin.hostname);
  if (method !== 'POST' || !sameOrigin || (!amazonEmailLookup && !isSignIn(destination))) {
    throw Error('PRIME_SIGN_IN_FORM_UNSAFE');
  }
  return destination;
}

async function submitField(field, value, step, signInOrigin, report, email) {
  const form = field.locator('xpath=ancestor::form[1]');
  const controls = form.locator(nativeSubmit).filter({ visible: true });
  const id = step === 'email' ? '#continue' : '#signInSubmit';
  const label = step === 'email' ? /^continue$/i : /^sign[ -]?in$/i;
  const designated = controls.and(form.locator(`${id}, ${id} :is(${nativeSubmit})`));
  const labeled = controls.and(form.getByRole('button', { name: label }));
  const submit = await oneVisible(designated) || await oneVisible(labeled) || await oneVisible(controls);
  if (!submit) {
    report(`NATIVE_SUBMIT_UNAVAILABLE ${step.toUpperCase()}`);
    throw Error('PRIME_SIGN_IN_CONTINUE_UNAVAILABLE');
  }
  await verifySubmitTarget(submit, signInOrigin, step, report);
  if (new URL(field.page().url()).href !== signInOrigin.href) throw Error('PRIME_SIGN_IN_PAGE_CHANGED');
  if (email) {
    const account = await oneVisible(form.locator('#ap_email, #ap_email_login'));
    if (!account) throw Error('PRIME_SIGN_IN_ACCOUNT_FIELD_MISSING');
    await account.fill(email);
  }
  await field.fill(value);
  try {
    await submit.click({ trial: true, timeout: 10000 });
  } catch (error) {
    if (error?.name !== 'TimeoutError') throw error;
    report(`NATIVE_SUBMIT_NOT_READY ${step.toUpperCase()}`);
    throw Error('PRIME_SIGN_IN_CONTINUE_UNAVAILABLE');
  }
  const destination = await verifySubmitTarget(submit, signInOrigin, step);
  await submit.click({ timeout: 10000 });
  return destination;
}

async function fitDesktopWindow(context, page, report) {
  let session;
  try {
    session = await context.newCDPSession(page);
    const { windowId } = await session.send('Browser.getWindowForTarget');
    await session.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'maximized' } });
    await page.bringToFront();
    report('AUTOMATION_WINDOW_MAXIMIZED');
  } catch {
    report('AUTOMATION_WINDOW_MAXIMIZE_UNAVAILABLE');
  } finally {
    if (session) await session.detach().catch(() => {});
  }
}

async function openPrimeHome(page, timeout, report) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const response = await page.goto(primeHome, { waitUntil: 'domcontentloaded', timeout });
    const status = response?.status();
    if (!status || status < 400) return;
    if (![502, 503, 504].includes(status)) break;

    const advice = await response.headerValue('retry-after');
    const suggestedDelay = /^\d+$/.test(advice || '') ? Number(advice) * 1000 : Date.parse(advice || '') - Date.now();
    if (suggestedDelay > 10000) break;
    if (attempt === 3) {
      if (suggestedDelay > 0) await delay(suggestedDelay);
      report(`HOME_STOREFRONT_FALLBACK ${status}`);
      const storefront = await page.goto(primeStorefront,{waitUntil:'domcontentloaded',timeout}).catch(() => null);
      if (storefront?.ok() && primeHosts.has(secureUrl(page.url())?.hostname)) return;
      report(`HOME_STOREFRONT_UNAVAILABLE ${storefront?.status() || 'NAVIGATION'}`);
      break;
    }
    const wait = Math.max(attempt * 1000, suggestedDelay || 0);
    report(`HOME_RETRY ${status} ${attempt + 1}`);
    await delay(wait);
  }
  throw Error('PRIME_HOME_HTTP_ERROR');
}

async function openPrimeStockSession(browser, credentials, {
  onStatus = async () => {},
  report = () => {},
  signInTimeoutMs = 30000,
  approvalTimeoutMs = 240000,
} = {}) {
  const { email, password } = credentials || {};
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      typeof password !== 'string' || !password) throw Error('PRIME_STOCK_CREDENTIALS_REQUIRED');

  // Isolate the account, but use the real Chrome window size shown on the desktop.
  const context = await browser.newContext({ viewport: null });
  try {
    const page = await context.newPage();
    await fitDesktopWindow(context, page, report);
    let navigationFailed = false;
    let primeDocument;
    page.on('response', response => {
      const url = secureUrl(response.url());
      const request = response.request();
      if (!url || !request.isNavigationRequest()) return;
      try {
        if (request.frame() !== page.mainFrame()) return;
      } catch {
        return;
      }
      const service = primeHosts.has(url.hostname) ? 'PRIME_VIDEO' : amazonHosts.has(url.hostname) ? 'AMAZON' : 'OTHER';
      const screen = isSignIn(url) ? 'SIGN_IN' : accountFlow.test(url.pathname) ? 'VERIFICATION' : 'OTHER';
      navigationFailed = response.status() >= 400;
      if (service === 'PRIME_VIDEO' && response.ok()) primeDocument = { href: url.href, at: Date.now() };
      report(`NAVIGATION ${service} ${screen} ${response.status()}`);
    });
    await openPrimeHome(page, signInTimeoutMs, report);
    const links = page.getByRole('link', { name: /^sign in$/i }).filter({ visible: true });
    try {
      await links.first().waitFor({ state: 'visible', timeout: signInTimeoutMs });
    } catch (error) {
      if (error?.name !== 'TimeoutError') throw error;
      throw Error('PRIME_SIGN_IN_ENTRY_MISSING');
    }
    const destinations = await links.evaluateAll(nodes => nodes.map(node => node.href));
    const entries = destinations.map(value => secureUrl(value));
    const start = entries[0];
    if (!start || !primeHosts.has(start.hostname) || !/^\/(?:region\/[a-z]+\/)?auth-redirect\/?$/.test(start.pathname) ||
        entries.some(url => !url || url.origin !== start.origin || url.pathname !== start.pathname)) {
      throw Error('PRIME_SIGN_IN_ENTRY_UNSAFE');
    }
    report('ENTRY_FOUND');
    await links.first().click({ timeout: signInTimeoutMs });
    let deadline = Date.now() + signInTimeoutMs;
    let emailSubmitted = false;
    let emailDestination;
    let passwordSubmitted = false;
    let awaitingApproval;
    let awaitingContinue = false;
    let continued = false;
    let reachedSignIn = false;
    let openedProfileList = false;
    let screen;
    while (Date.now() < deadline) {
      if (navigationFailed) throw Error('PRIME_SIGN_IN_HTTP_ERROR');
      const url = secureUrl(page.url());
      if (!url || (!primeHosts.has(url.hostname) && !amazonHosts.has(url.hostname))) throw Error('PRIME_SIGN_IN_UNEXPECTED_ORIGIN');
      const credentialPage = isSignIn(url) ||
        (emailDestination && url.origin === emailDestination.origin && url.pathname === emailDestination.pathname);
      const continueControl = page.getByRole('button', { name: /^continue shopping$/i })
        .or(page.getByRole('link', { name: /^continue shopping$/i })).filter({ visible: true });
      const continueShopping = amazonHosts.has(url.hostname) && isSignIn(url) &&
        await continueControl.count() > 0;
      if (continueShopping) {
        if (continued) throw Error('PRIME_SIGN_IN_CONTINUE_REQUIRED');
        if (!awaitingContinue && !continued) {
          awaitingContinue = true;
          deadline = Date.now() + approvalTimeoutMs;
          report('CONTINUE_SHOPPING_REQUIRED');
          await onStatus('awaiting_continue', page);
        }
        await delay(250);
        continue;
      }
      if (awaitingContinue) {
        awaitingContinue = false;
        continued = true;
        deadline = Date.now() + signInTimeoutMs;
        report('CONTINUE_SHOPPING_CLEARED');
        await onStatus('signing_in');
      }
      const picker = page.getByText(/^who['’]s watching\??$/i, { exact: true }).filter({ visible: true });
      if (passwordSubmitted && primeHosts.has(url.hostname) && !authPath.test(url.pathname)) {
        const onProfiles = profilesPath.test(url.pathname);
        const manager = page.getByRole('heading', { name: 'Manage profiles', exact: true }).filter({ visible: true });
        if (await picker.count() === 1 || (onProfiles && await manager.count() === 1)) {
          await onStatus('signed_in');
          report(onProfiles && await manager.count() === 1 ? 'PROFILE_MANAGER_VERIFIED' : 'PROFILE_PICKER_VERIFIED');
          return { context, page };
        }
        if (!onProfiles && !openedProfileList && primeDocument?.href === url.href &&
            Date.now() - primeDocument.at >= 750 && await page.evaluate(() => document.readyState !== 'loading')) {
          openedProfileList = true;
          const prefix = regionalPrefix.exec(url.pathname)?.[0] || '';
          const profiles = new URL(prefix + '/profiles', url.origin);
          profiles.searchParams.set('step', 'manage');
          const territory = url.searchParams.get('tr');
          if (/^[a-z]{2}$/i.test(territory || '')) profiles.searchParams.set('tr', territory);
          report(`OPEN_PROFILE_LIST_AFTER_RETURN ${prefix ? 'REGIONAL' : 'DEFAULT'}`);
          await page.goto(profiles.href, { waitUntil: 'domcontentloaded', timeout: signInTimeoutMs });
          continue;
        }
      }

      const puzzle = amazonHosts.has(url.hostname) && await page.locator(
        '#captcha, #captchacharacters, input[name="cvf_captcha_input"], iframe[title*="captcha" i], iframe[title*="puzzle" i]'
      ).or(page.getByText(/^(?:solve (?:this |the )?puzzle|solve (?:this |the )?challenge|verify you(?: are|'re) human)$/i)).filter({visible:true}).count() > 0;
      if (credentialPage || accountFlow.test(url.pathname) || puzzle) {
        const approval = page.locator('#auth-mfa-otpcode, input[name="otpCode"], input[autocomplete="one-time-code"]')
          .or(page.getByText(/^(?:enter (?:your )?(?:one-time password|verification code)|approve (?:this|the) sign-in|two-step verification)$/i))
          .filter({ visible: true });
        if (puzzle || await approval.count() || ((emailSubmitted || passwordSubmitted) && !credentialPage)) {
          const state = puzzle ? 'awaiting_puzzle' : 'awaiting_approval';
          if (state !== awaitingApproval) {
            if (!awaitingApproval) deadline = Date.now() + approvalTimeoutMs;
            awaitingApproval = state;
            report(puzzle ? 'OWNER_PUZZLE_REQUIRED' : 'OWNER_APPROVAL_REQUIRED');
            await onStatus(state, page);
          }
        } else if (credentialPage && (!awaitingApproval || !passwordSubmitted)) {
          reachedSignIn = true;
          const id = await oneVisible(page.locator('#ap_email, #ap_email_login'));
          const secret = await oneVisible(page.locator('#ap_password'));
          if (awaitingApproval && (id || secret)) {
            awaitingApproval = undefined;
            deadline = Date.now() + signInTimeoutMs;
            await onStatus('signing_in');
          }
          if (openedProfileList && (id || secret)) throw Error('PRIME_SESSION_NOT_ESTABLISHED');
          const currentScreen = secret ? (id ? 'EMAIL_AND_PASSWORD' : 'PASSWORD') : id ? 'EMAIL' : 'NO_RECOGNIZED_FIELDS';
          if (currentScreen !== screen) {
            screen = currentScreen;
            report('FORM '+screen);
          }
          const error = await page.locator('#auth-error-message-box').filter({ visible: true }).count();
          if (error) throw Error('PRIME_SIGN_IN_REJECTED');
          if (secret && !passwordSubmitted) {
            if (!id && !emailSubmitted) throw Error('PRIME_SIGN_IN_ACCOUNT_FIELD_MISSING');
            await submitField(secret, password, 'password', url, report, id && !emailSubmitted ? email : undefined);
            passwordSubmitted = true;
            report('PASSWORD_SUBMITTED');
          } else if (id && !secret && !emailSubmitted) {
            emailDestination = await submitField(id, email, 'email', url, report);
            emailSubmitted = true;
            report('EMAIL_SUBMITTED');
          }
        }
      }
      await delay(250);
    }
    if (awaitingContinue) throw Error('PRIME_SIGN_IN_CONTINUE_REQUIRED');
    if (awaitingApproval) throw Error(awaitingApproval === 'awaiting_puzzle' ? 'PRIME_SIGN_IN_PUZZLE_TIMEOUT' : 'PRIME_SIGN_IN_APPROVAL_TIMEOUT');
    if (passwordSubmitted) throw Error('PRIME_PROFILE_PICKER_UNCONFIRMED');
    if (emailSubmitted) throw Error('PRIME_PASSWORD_FORM_NOT_REACHED');
    throw Error(reachedSignIn ? 'PRIME_SIGN_IN_FIELDS_NOT_FOUND' : 'PRIME_SIGN_IN_PAGE_NOT_REACHED');
  } catch (error) {
    await context.close().catch(() => {});
    const reason = /^PRIME_[A-Z0-9_]+$/.test(error?.message || '') ? error.message : 'PRIME_SIGN_IN_BROWSER_FAILED';
    throw Error(reason);
  }
}

async function reauthenticatePrimeProfile(page, expected, { email, password }, {
  onStatus = async () => {}, report = () => {}, approvalTimeoutMs = 240000,
} = {}) {
  let deadline = Date.now() + 20000;
  let submitted = false;
  let emailDestination;
  let handedOff = false;
  while (Date.now() < deadline) {
    const url = secureUrl(page.url());
    if (!url || (!primeHosts.has(url.hostname) && !amazonHosts.has(url.hostname))) throw Error('PRIME_PROFILE_REAUTH_ORIGIN_UNEXPECTED');
    if (primeHosts.has(url.hostname) && await expected.count() === 1) {
      if (handedOff) await onStatus('signed_in');
      return;
    }
    const credentialPage = isSignIn(url) ||
      (emailDestination && url.origin === emailDestination.origin && url.pathname === emailDestination.pathname);
    const accountScreen = credentialPage || accountFlow.test(url.pathname);
    if (accountScreen) {
      const challenge = page.locator('#auth-mfa-otpcode, input[autocomplete="one-time-code"], #captcha, #captchacharacters, iframe[title*="captcha" i], iframe[title*="puzzle" i]')
        .or(page.getByText(/^(?:solve (?:this |the )?puzzle|approve (?:this|the) sign-in|two-step verification)$/i))
        .filter({ visible: true });
      if (!handedOff && (await challenge.count() || !credentialPage)) {
        handedOff = true;
        deadline = Date.now() + approvalTimeoutMs;
        await onStatus('awaiting_approval', page);
      }
      if (credentialPage) {
        if (await page.locator('#auth-error-message-box:visible').count()) throw Error('PRIME_PROFILE_REAUTH_REJECTED');
        const secret = await oneVisible(page.locator('#ap_password'));
        const identifier = await oneVisible(page.locator('#ap_email, #ap_email_login'));
        if (!submitted && secret && !await challenge.count()) {
          await submitField(secret, password, 'password', url, report, identifier ? email : undefined);
          submitted = true;
          report('PROFILE_REAUTH_SUBMITTED');
        } else if (!submitted && !emailDestination && identifier && !await challenge.count()) {
          emailDestination = await submitField(identifier,email,'email',url,report);
          report('PROFILE_REAUTH_EMAIL_SUBMITTED');
        }
      }
    }
    await delay(250);
  }
  throw Error('PRIME_PROFILE_REAUTH_NOT_COMPLETED');
}

module.exports = { openPrimeStockSession, reauthenticatePrimeProfile };

// Runs beside the signed-in Chrome session, separate from the Telegram server.
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.argv[2] || 'playwright');
const origin = 'https://www.crunchyroll.com';
const manage = '/profiles/manage';
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

function stopUnless(condition, code) {
  if (!condition) throw Error(code);
}

async function openChrome(environment) {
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
  const tabs = browser.contexts().flatMap(context => context.pages()).filter(page => new URL(page.url()).origin === origin);
  stopUnless(tabs.length === 1, 'KEEP_ONE_CRUNCHYROLL_TAB');
  tabs[0].setDefaultTimeout(12000);
  return tabs[0];
}

function controller(page) {
  const text = label => page.getByText(label, { exact: true }).filter({ visible: true });
  const deleteProfile = text(/^delete profile$/i);
  const field = page.getByLabel(/^profile name$/i).or(text(/^profile name$/i)
    .locator('xpath=ancestor::*[.//input][1]').locator('input')).filter({ visible: true });
  const done = text(/^done$/i);
  const save = page.getByRole('button', { name: /^(save(?: changes| profile)?|create(?: profile)?|add profile)$/i });

  async function guard() {
    const url = new URL(page.url());
    stopUnless(url.origin === origin && !/^\/(?:login|signin)(?:\/|$)/.test(url.pathname), 'SIGN_IN_REQUIRED');
    stopUnless(!/^just a moment/i.test(await page.title()) &&
      !await text(/^(verify you are human|performing security verification|automated browser detected)$/i).count(),
    'VERIFICATION_REQUIRED');
  }
  async function open(route) {
    await guard();
    if (new URL(page.url()).pathname !== route) await page.goto(origin + route, { waitUntil: 'domcontentloaded' });
    await guard();
  }
  async function accountEmail() {
    await open('/account/email');
    await page.getByText(/@[a-z\d.-]+\.[a-z]{2,}/i).filter({ visible: true }).first()
      .waitFor({ timeout: 10000 }).catch(() => {});
    await guard();
    stopUnless(/^\/account\/email\/?$/.test(new URL(page.url()).pathname), 'OPEN_A_PROFILE_BEFORE_ACCOUNT_SETTINGS');
    const main = page.getByRole('main').filter({ visible: true });
    const content = await (await main.count() === 1 ? main : page.locator('body')).innerText();
    const addresses = new Set(content.split(/[\s<>()\[\],:]+/)
      .map(word => word.replace(/^["']+|["'.]+$/g, '').toLowerCase())
      .filter(word => /^[a-z\d.!#$%&'+/=?^_`{|}~-]+@[a-z\d-]+(?:\.[a-z\d-]+)+$/i.test(word)));
    stopUnless(addresses.size === 1, 'ACCOUNT_EMAIL_NOT_VISIBLE_OR_AMBIGUOUS');
    return [...addresses][0];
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
    stopUnless(await tile.count() === 1, 'STOCK_PROFILE_NOT_FOUND_ON_SITE');
    await tile.click();
    await text(/^edit profile$/i).waitFor();
    await guard();
    const route = new URL(page.url()).pathname;
    stopUnless(/^\/profiles\/manage\/[\w-]+$/.test(route) && (await field.inputValue()).trim() === name, 'EDIT_TARGET_MISMATCH');
    return { route, primary: await deleteProfile.count() === 0 };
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
    stopUnless(result === 'closed', 'SITE_DELETE_REJECTED');
  }

  async function captureDeleteDialog() {
    const title = text(/^delete this profile\?$/i);
    if (await title.count() !== 1) return;
    const buttons = 'descendant::*[self::button or @role="button"]';
    const lowerText = 'translate(normalize-space(), "ABCDEFGHIJKLMNOPQRSTUVWXYZ", "abcdefghijklmnopqrstuvwxyz")';
    const panel = title.locator(`xpath=ancestor::*[${buttons}[${lowerText}="delete"] and ${buttons}[${lowerText}="cancel"]][1]`);
    const notice = await deleteError.count() === 1 ? await deleteError.innerText({ timeout: 1000 }) : '';
    const dialog = notice && !/@|\b(?:pin|password|worker key)\b/i.test(notice) ? deleteError : panel;
    if (await dialog.count() !== 1) return;
    const bounds = await dialog.boundingBox({ timeout: 1500 });
    if (!bounds || bounds.width > 1100 || bounds.height > 550) return;
    await guard();
    const image = await dialog.screenshot({ type: 'jpeg', quality: 70, scale: 'css', timeout: 2500,
      mask: [dialog.locator('input, textarea, [contenteditable]')] });
    if (image.length <= 135000) return image.toString('base64');
  }

  async function checkProfileReview(job) {
    try {
      stopUnless(await accountEmail() === job.email, 'ACCOUNT_EMAIL_MISMATCH');
      await showManage();
      const target = job.targets[0];
      const oldName = target.liveName || target.oldName;
      const count = await text(oldName).count();
      if (job.reviewMode === 'rename') {
        const name = job.names[0];
        stopUnless(name && name !== oldName && count === 0 && await text(name).count() === 1,
          'RENAMED_PROFILE_NOT_UNIQUE');
        const { primary } = await readTile(name);
        return { outcome: 'renameVerified', primary };
      }
      stopUnless(count <= 1, 'DUPLICATE_OLD_PROFILE_NAME');
      const replacement = job.names[0];
      stopUnless(!replacement || replacement === oldName || !await text(replacement).count(), 'REPLACEMENT_NAME_ALREADY_EXISTS');
      if (count === 0) return { outcome: 'missing' };
      const profile = await readTile(oldName);
      stopUnless(!profile.primary, 'PRIMARY_PROFILE_NOT_DELETABLE');
      return { outcome: 'present' };
    } catch (error) {
      const reason = /^[A-Z][A-Z0-9_]{0,55}$/.test(error.message) ? error.message : 'CHECK_MANAGE_PROFILES_FAILED';
      return { outcome: 'uncertain', reason };
    }
  }

  async function createProfile(name, beforeSubmit) {
    await done.click();
    await text(/^who['’]s going on an adventure\?$/i).waitFor();
    const add = text(/^add new(?: profile)?$/i);
    stopUnless(await add.count() === 1, 'NO_FREE_CRUNCHYROLL_PROFILE_SLOT');
    await add.click();
    await field.fill(name);
    await save.click({ trial: true });
    await guard();
    beforeSubmit();
    await save.click();
    await text(name).waitFor();
    return readTile(name);
  }

  async function replace(job, report = async () => {}) {
    const emit = async (code, target, name) => {
      try { await report({ code, profileId: target?.profileId, name }); }
      catch { console.error('PROGRESS_DELIVERY_FAILED', code); }
    };
    let sentMutation = false;
    let stage = 'VERIFY_ACCOUNT';
    try {
      stopUnless(await accountEmail() === job.email, 'ACCOUNT_EMAIL_MISMATCH');
      await emit('account');
      await showManage();
      const rename = job.mode === 'rename';
      const remove = job.mode === 'remove';
      const primaryFirst = job.all && !rename && !remove;
      if (job.mode === 'add') {
        const [target] = job.targets;
        const [name] = job.names;
        stage = 'OPEN_ADD_PROFILE';
        if (target.oldName) {
          stopUnless(await text(target.oldName).count() === 0, 'STOCK_NAME_STILL_EXISTS_ON_SITE');
          for (const current of job.roster) {
            if (current !== target.oldName) stopUnless(await text(current).count() === 1, 'OTHER_STOCK_PROFILE_MISMATCH');
          }
          await emit('roster');
        }
        stopUnless(await text(name).count() === 0, 'NEW_NAME_ALREADY_EXISTS_ON_SITE');
        await emit('adding', target, name);
        const created = await createProfile(name, () => { stage = 'CREATE_PROFILE'; sentMutation = true; });
        stopUnless(!created.primary, 'CREATION_NOT_VERIFIED');
        await emit('created', target, name);
        await emit('verified');
        return { outcome: 'success', changes: [{ profileId: target.profileId, name, primary: false }] };
      }
      stage = 'READ_STOCK_PROFILES';
      const targets = [];
      for (const [index, target] of job.targets.entries()) {
        if (target.liveName) {
          stopUnless(target.liveName === target.oldName || await text(target.oldName).count() === 0, 'STOCK_NAME_STILL_EXISTS_ON_SITE');
          targets.push({ ...target, ...await readTile(target.liveName) });
        } else if (await text(target.oldName).count() === 0) {
          stopUnless(!remove, 'STOCK_NAME_MISMATCH');
          const name = job.names[index];
          stopUnless(!rename && !primaryFirst && await text(name).count() === 1, 'STOCK_NAME_MISMATCH');
          targets.push({ ...target, ...await readTile(name), adopted: true });
        } else {
          targets.push({ ...target, ...await readTile(target.oldName) });
        }
        await showManage();
      }
      if (remove) stopUnless(targets.every(target => !target.primary), 'PRIMARY_PROFILE_CANNOT_BE_REMOVED');
      for (const name of job.names) {
        stopUnless(await text(name).count() === Number(targets.some((t, index) => t.adopted && job.names[index] === name)),
          'NEW_NAME_ALREADY_EXISTS_ON_SITE');
      }
      stopUnless(new Set(targets.map(target => target.route)).size === targets.length, 'EDIT_TARGETS_AMBIGUOUS');
      if (primaryFirst) {
        stopUnless(targets.length === 5 && targets.filter(target => target.primary).length === 1, 'PRIMARY_PROFILE_AMBIGUOUS');
        targets.sort((a, b) => Number(b.primary) - Number(a.primary));
      }
      await emit('roster');
      const changes = [];
      for (const [index, target] of targets.entries()) {
        const name = job.names[index];
        stage = 'OPEN_EDIT_PROFILE';
        if (target.adopted) {
          await showManage();
          stopUnless(await text(target.oldName).count() === 0, 'EDIT_TARGET_CHANGED');
          stopUnless(await edit(target.route) === name, 'ADOPTED_NAME_CHANGED');
          await emit('adopted', target, name);
          changes.push({ profileId: target.profileId, name, primary: target.primary });
          continue;
        }
        const oldName = target.liveName || target.oldName;
        stopUnless(await edit(target.route) === oldName, 'EDIT_TARGET_CHANGED');
        stopUnless(await deleteProfile.count() === Number(!target.primary), 'PROFILE_TYPE_CHANGED');
        await emit('opened', target);
        if (target.primary || rename) {
          stage = 'SAVE_PROFILE_NAME';
          await field.fill(name);
          await guard();
          sentMutation = true;
          await save.click();
          await showManage();
          stopUnless(await edit(target.route) === name && await deleteProfile.count() === Number(!target.primary), 'RENAME_NOT_VERIFIED');
          await emit('renamed', target, name);
        } else {
          stage = 'DISMISS_COOKIE_NOTICE';
          await dismissCookieNotice();
          stage = 'CONFIRM_DELETE';
          await deleteProfile.click();
          const dialog = text(/^delete this profile\?$/i);
          await dialog.waitFor();
          const confirm = page.getByRole('button', { name: /^delete$/i });
          await confirm.click({ trial: true });
          await emit('deleting', target);
          await guard();
          sentMutation = true;
          await confirm.click();
          await waitForDeleteResult(dialog);
          await showManage();
          stopUnless(await text(oldName).count() === 0, 'REMOVAL_NOT_VERIFIED');
          await emit('removed', target);
          if (remove) {
            changes.push({ profileId: target.profileId, removed: true });
            continue;
          }
          await emit('adding', target, name);
          stage = 'OPEN_ADD_PROFILE';
          const newProfile = await createProfile(name, () => { stage = 'CREATE_PROFILE'; });
          stopUnless(!newProfile.primary && newProfile.route !== target.route, 'CREATION_NOT_VERIFIED');
          await emit('created', target, name);
        }
        changes.push({ profileId: target.profileId, name, primary: target.primary });
      }
      stage = 'VERIFY_FINAL_NAMES';
      await showManage();
      for (const name of job.names) stopUnless(await text(name).count() === 1, 'FINAL_NAMES_NOT_VERIFIED');
      if (remove) {
        for (const target of targets) stopUnless(await text(target.oldName).count() === 0, 'REMOVAL_NOT_VERIFIED');
      }
      await emit(remove ? 'removalVerified' : 'verified');
      return { outcome: 'success', changes };
    } catch (error) {
      let reason = /^[A-Z][A-Z0-9_]+$/.test(error.message) ? error.message : stage + '_FAILED';
      try { await guard(); } catch (guardError) { reason = guardError.message; }
      const deleteScreenshot = sentMutation && /^(CONFIRM_DELETE|SEND_DELETE_CONFIRMATION|WAIT_DELETE_DIALOG_CLOSE)$/.test(stage)
        ? await captureDeleteDialog().catch(() => undefined) : undefined;
      return { outcome: sentMutation ? 'review' : 'stopped', reason, ...(deleteScreenshot ? { deleteScreenshot } : {}) };
    }
  }

  return { accountEmail, checkProfileReview, replace };
}

async function run() {
  const base = new URL(process.env.CRUNCHYROLL_BOT_URL || '');
  const token = process.env.CRUNCHYROLL_WORKER_TOKEN || '';
  stopUnless(base.protocol === 'https:' && token.length >= 32, 'SET_HTTPS_BOT_URL_AND_WORKER_TOKEN');
  async function post(action, body) {
    const response = await fetch(new URL('/api/cr-worker/' + action, base), {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!response.ok) throw Error('WORKER_HTTP_' + response.status);
    return response.json();
  }
  const session = controller(await openChrome(process.env));
  const email = await session.accountEmail();
  console.log('BROWSER_WORKER_READY');
  do {
    const { job } = await post('claim', { email, version: 7 });
    if (job) {
      if (job.mode === 'review-check') {
        const result = await session.checkProfileReview(job);
        await post('review-result', { id: job.id, checkId: job.checkId, ...result });
        console.log('DELETION_REVIEW_CHECKED', result.outcome, result.reason || '');
        if (!process.argv.includes('--once')) await delay(5000);
        continue;
      }
      const result = await session.replace(job, step => post('progress', { id: job.id, ...step }));
      for (let attempt = 1; ; attempt++) {
        try {
          const { status } = await post('result', { id: job.id, ...result });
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
      if (result.outcome === 'review') return;
    }
    if (!process.argv.includes('--once')) await delay(5000);
  } while (!process.argv.includes('--once'));
}

if (require.main === module) {
  run().then(() => process.exit(0), error => {
    console.error('WORKER_STOPPED', /^[A-Z][A-Z0-9_]+$/.test(error.message) ? error.message : 'CHECK_CHROME_SESSION_AND_WORKER_SETTINGS');
    process.exit(1);
  });
}

module.exports = { controller };

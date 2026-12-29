'use strict';

const { controller, primeProfileListUrl } = require('../scripts/prime-profile-name-worker');
const { reauthenticatePrimeProfile } = require('./prime-stock-login');

const preMutationSkips = new Set([
  'PRIME_NAME_ALREADY_EXISTS',
  'PRIME_IMPORT_PROFILE_NOT_FOUND',
  'PRIME_IMPORT_PROFILE_NOT_UNIQUE',
  'PRIME_PIN_PROFILE_NOT_UNIQUE',
  'PRIME_PRIMARY_PROFILE_PROTECTED',
  'PRIME_PROFILE_PIN_REQUIRED',
  'PRIME_PROFILE_PIN_NOT_ACCEPTED',
]);

const failureCode = error => /^PRIME_[A-Z0-9_]{1,80}$/.test(error?.message || '')
  ? error.message : 'PRIME_STOCK_ACTION_UNCONFIRMED';

function profileList(page) {
  return page.getByText(/^(?:who['’]s watching\?|manage profiles)$/i).filter({ visible:true });
}

async function restoreProfileList(page, destination) {
  if (page.isClosed()) throw Error('PRIME_PROFILE_TAB_CLOSED');
  if (await profileList(page).count() === 1 && new URL(page.url()).origin === destination.origin) return;
  const response = await page.goto(destination.href,{waitUntil:'domcontentloaded',timeout:12000});
  if (response && !response.ok()) throw Error('PRIME_PROFILE_LIST_HTTP_ERROR');
  await profileList(page).waitFor({timeout:10000});
  if (new URL(page.url()).origin !== destination.origin) throw Error('PRIME_PROFILE_LIST_UNEXPECTED_ORIGIN');
}

async function runPrimeProfileAction(page, credentials, target, {
  verifyAccount, accountPin, accountPinPolicy, onStatus, report, onPinFormHelp,
}) {
  let mutationPossible = false;
  let profileCreated = false;
  let renameVerified = false;
  let crashed = false;
  const crash = () => { crashed = true; report('prime_tab_crashed'); };
  page.once('crash',crash);
  const worker = controller(page,{
    verifyAccount, accountPin, accountPinPolicy, profilePin:credentials.action === 'remove-live' ? target.pin : target.profilePin,
    reauthenticate:(candidate,expected) => reauthenticatePrimeProfile(candidate,expected,credentials,{report,onStatus}),
    onMutation:async () => { mutationPossible = true; },
    onPinFormHelp,
    report:async event => {
      if (event === 'profile_name_verified') profileCreated = true;
      report(event);
    },
  });
  try {
    const { action } = credentials;
    const { name, newName, pin } = target;
    let result;
    if (action === 'import') result = await worker.inspectNamedProfile({name});
    else if (action === 'motherpin') result = await worker.preparePrimaryProfile({name});
    else if (action === 'add') result = await worker.createNamedProfile({name,pin,approved:true,avatar:true});
    else if (action === 'rename') {
      result = await worker.renameNamedProfile({name,newName});
      renameVerified = result.outcome === 'verified';
      if (renameVerified && pin) result = await worker.updateNamedProfile({name:newName,pin,action:'pin'});
    }
    else result = await worker.updateNamedProfile({name,pin,action:action === 'remove-live' ? 'remove' : action});
    const savePin = result.outcome === 'verified' && ['add','pin','rename'].includes(action);
    return { outcome:result.outcome, reason:result.reason || '', mutationPossible, profileCreated,
      ...(action === 'import' ? {access:result.access} : {}),
      ...(renameVerified && result.outcome === 'review' ? {renameVerified:true} : {}),
      pin:action === 'import' || action === 'motherpin' ? result.pin : savePin ? pin : '' };
  } catch (error) {
    let reason = failureCode(error);
    if (crashed) reason = 'PRIME_CHROME_TAB_CRASHED';
    else if (page.isClosed()) reason = 'PRIME_CHROME_TAB_CLOSED';
    else if (reason === 'PRIME_STOCK_ACTION_UNCONFIRMED' && error?.name === 'TimeoutError') reason = 'PRIME_PROFILE_ACTION_TIMEOUT';
    return { outcome:'review', reason, mutationPossible, profileCreated, pin:'',
      ...(renameVerified ? {renameVerified:true} : {}) };
  } finally {
    page.off('crash',crash);
  }
}

async function runPrimeProfileBatch(opened, credentials, pins, options) {
  const { context, page } = opened;
  const destination = primeProfileListUrl(page.url());
  const results = [];
  let reason = '';
  for (let index = 0; index < credentials.names.length; index++) {
    if (index) {
      try { await restoreProfileList(page,destination); }
      catch (error) { reason = failureCode(error); break; }
    }
    options.onProgress(index);
    const target = {name:credentials.names[index],newName:credentials.newNames?.[index],pin:pins[index],profilePin:credentials.profilePins[index]};
    const result = await runPrimeProfileAction(page,credentials,target,{
      ...options,
      verifyAccount:async candidate => candidate === page && candidate.context() === context &&
        !candidate.isClosed() && new URL(candidate.url()).origin === destination.origin,
    });
    results.push({index,...result});
    options.report('profile_action_result '+(index+1)+' '+result.outcome+(result.reason?' '+result.reason:''));
    if (result.outcome !== 'verified' && (result.mutationPossible || !preMutationSkips.has(result.reason))) {
      reason = result.reason;
      break;
    }
  }
  return {results,reason};
}

module.exports = { runPrimeProfileAction, runPrimeProfileBatch, failureCode };

'use strict';

const { lstatSync, mkdirSync, readFileSync, readlinkSync, readdirSync, rmSync, statfsSync, symlinkSync, writeFileSync, renameSync } = require('node:fs');
const { dirname, join } = require('node:path');
const { tmpdir } = require('node:os');
const { execFile } = require('node:child_process');

const caches = ['Cache', 'Code Cache', 'GPUCache', 'ShaderCache', 'GrShaderCache',
  'GraphiteDawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'DawnCache', 'WebGPUCache', 'Media Cache'];
const browserCaches = ['Crash Reports', 'Crashpad', 'BrowserMetrics', 'component_crx_cache',
  'extensions_crx_cache', 'OptimizationHints', 'optimization_guide_model_store', 'OnDeviceHeadSuggestModel'];
const MiB = 1024 * 1024;

function directoryExists(path) {
  try { return lstatSync(path).isDirectory(); }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

function clearBrowserCaches(volume, { activeChrome } = {}) {
  const accounts = join(volume, 'accounts');
  const roots = [volume];
  if (directoryExists(accounts)) {
    for (const entry of readdirSync(accounts, { withFileTypes: true })) {
      if (entry.isDirectory() && /^STK-\d{4}(?:-[a-f0-9]{16})?$/.test(entry.name)) roots.push(join(accounts, entry.name));
    }
  }
  for (const root of roots) {
    const chrome = join(root, 'chrome');
    const home = join(root, 'home');
    if (chrome === activeChrome) continue;
    const oldCache = join(home, '.cache', 'google-chrome');
    if (directoryExists(home) && directoryExists(join(home, '.cache')) && directoryExists(oldCache)) {
      rmSync(oldCache, { recursive: true, force: true });
    }
    if (!directoryExists(chrome)) continue;
    for (const name of browserCaches) {
      const cache = join(chrome, name);
      if (directoryExists(cache)) rmSync(cache, { recursive: true, force: true });
    }
    const profiles = readdirSync(chrome, { withFileTypes: true }).filter(entry => entry.isDirectory() &&
      /^(?:Default|Profile \d+|Guest Profile|System Profile)$/.test(entry.name));
    for (const profile of [chrome, ...profiles.map(entry => join(chrome, entry.name))]) {
      for (const name of caches) {
        const cache = join(profile, name);
        if (directoryExists(cache)) rmSync(cache, { recursive: true, force: true });
      }
      const workerCache = join(profile, 'Service Worker');
      if (directoryExists(workerCache)) {
        for (const name of ['CacheStorage', 'ScriptCache']) {
          const cache = join(workerCache, name);
          if (directoryExists(cache)) rmSync(cache, { recursive: true, force: true });
        }
      }
    }
  }
}

// Move only disposable, known cache directories out of the persistent profile.
// Cookies, Local Storage, IndexedDB, Sessions and other account state remain on /data.
function redirectBrowserCaches(chrome, temporary) {
  const managedPrefix = join(tmpdir(), 'cr-browser-cache-');
  function redirect(source, destination, names) {
    mkdirSync(destination, { recursive: true, mode: 0o700 });
    for (const name of names) {
      const cache = join(source, name);
      const target = join(destination, name);
      try {
        const entry = lstatSync(cache);
        if (entry.isSymbolicLink()) {
          const existing = readlinkSync(cache);
          if (!dirname(dirname(existing)).startsWith(managedPrefix) || existing.split('/').at(-1) !== name) continue;
          rmSync(cache);
        } else if (entry.isDirectory()) {
          rmSync(cache, { recursive: true });
        } else continue;
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
      mkdirSync(target, { recursive: true, mode: 0o700 });
      symlinkSync(target, cache, 'dir');
    }
  }
  redirect(chrome, join(temporary, 'browser'), browserCaches);
  redirect(chrome, join(temporary, 'root-profile'), caches);
  // Prepare the initial profile before Chrome writes its first cache files.
  const defaultProfile=join(chrome,'Default');
  try{mkdirSync(defaultProfile,{mode:0o700});}catch(e){if(e.code!=='EEXIST')throw e;}
  if(!directoryExists(defaultProfile))throw Error('INVALID_DEFAULT_PROFILE_DIRECTORY');
  const profiles = readdirSync(chrome, { withFileTypes: true }).filter(entry => entry.isDirectory() &&
    /^(?:Default|Profile \d+|Guest Profile|System Profile)$/.test(entry.name));
  for (const profile of profiles) {
    const root=join(chrome,profile.name),target=join(temporary,'profiles',profile.name);
    redirect(root,target,caches);
    // Only regenerable compiled/script caches, never service worker database,
    // cookies, local storage, IndexedDB or session storage.
    const serviceWorker=join(root,'Service Worker');
    if(directoryExists(serviceWorker))redirect(serviceWorker,join(target,'service-worker'),['ScriptCache']);
  }
}

// Read only directory sizes, not browser content. Do not follow symlinks.
async function profileStorageUsage(volume, run = execFile) {
  const roots = [{ label: 'Base profile', path: join(volume, 'chrome') }];
  const accounts = join(volume, 'accounts');
  if (directoryExists(accounts)) for (const entry of readdirSync(accounts, { withFileTypes: true })) {
    if (entry.isDirectory() && /^STK-\d{4}(?:-[a-f0-9]{16})?$/.test(entry.name)) roots.push({label:entry.name,path:join(accounts,entry.name,'chrome')});
  }
  const available = roots.filter(r=>directoryExists(r.path));
  if (!available.length) return [];
  return new Promise(resolve=>run('du',['-smx','--',...available.map(r=>r.path)],{timeout:4000,maxBuffer:128*1024},(err,stdout)=>{
    if (err) return resolve(null);
    const sizes = new Map(String(stdout).trim().split('\n').map(line=>{const [size,path]=line.split('\t');return [path,Number(size)];}));
    resolve(available.filter(r=>Number.isFinite(sizes.get(r.path))).map(r=>({label:r.label,miB:sizes.get(r.path)})).sort((a,b)=>b.miB-a.miB));
  }));
}
function browserStorage(volume, stat = statfsSync) {
  try {
    const { blocks, bavail, bsize } = stat(volume);
    const total = blocks * bsize;
    const free = bavail * bsize;
    return { freeMiB: Math.floor(free / MiB), totalMiB: Math.floor(total / MiB),
      low: total > 0 && free < Math.min(2 * 1024 * MiB, total / 10),
      critical: total > 0 && free < 5 * MiB };
  } catch { return null; }
}

// A confirmed browser-only reset is processed before any Chrome process starts.
function resetRequestedProfiles(volume) {
  const state = join(volume, 'runner');
  if (!directoryExists(state)) return false;
  const request = join(state, 'browser-reset-requested');
  try {
    if (!lstatSync(request).isFile() || readFileSync(request, 'utf8') !== 'RESET_BROWSER_PROFILES_V1\n') return false;
  } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  const roots = [volume];
  const accounts = join(volume, 'accounts');
  if (directoryExists(accounts)) {
    for (const entry of readdirSync(accounts, { withFileTypes:true })) {
      if (entry.isDirectory() && /^STK-\d{4}(?:-[a-f0-9]{16})?$/.test(entry.name)) roots.push(join(accounts,entry.name));
    }
  }
  for (const root of roots) {
    const profile=join(root,'chrome');
    // Never follow a symlink or delete a whole account/home directory.
    if(directoryExists(profile)) rmSync(profile,{recursive:true,force:true});
    const home=join(root,'home');
    if(directoryExists(home)) for(const name of ['crunchyroll-last-verified','crunchyroll-worker-key','crunchyroll-worker-paused','crunchyroll-chrome-recovery','crunchyroll-recovery-hold','crunchyroll-selected']) {
      rmSync(join(home,name),{force:true});
      rmSync(join(home,name+'.tmp'),{force:true});
    }
  }
  for (const entry of readdirSync(state,{withFileTypes:true})) {
    if (entry.isFile() && /^(?:youtube-family-(?:chrome(?:-[a-f0-9]{24})?|last-verified(?:-[a-f0-9]{24})?|selected-manager|active-manager|manual-until|overview-url(?:-[a-f0-9]{24})?)|selection|exclusive-service-mode)(?:\.tmp)?$/.test(entry.name)) {
      rmSync(join(state,entry.name),{force:true});
    }
  }
  // After a reset, wait for the administrator to choose and verify a service.
  writeFileSync(join(state,'browser-reset-clean-slate'),'1\n',{mode:0o600});
  writeFileSync(join(state,'browser-reset-hold'),'1\n',{mode:0o600});
  rmSync(request,{force:true});
  console.log('BROWSER_PROFILES_RESET_COMPLETE', 'roots='+roots.length);
  return true;
}

function applyResetNonce(volume,nonce){
  if(!/^reset-[a-z0-9-]{12,80}$/.test(nonce||''))return false;
  const state=join(volume,'runner');
  if(!directoryExists(state))throw Error('RESET_STATE_DIR_MISSING');
  const done=join(state,'browser-reset-completed-nonce');
  try{if(readFileSync(done,'utf8')===nonce+'\n')return false;}catch(e){if(e.code!=='ENOENT')throw e;}
  const request=join(state,'browser-reset-requested');
  writeFileSync(request,'RESET_BROWSER_PROFILES_V1\n',{mode:0o600});
  if(!resetRequestedProfiles(volume))throw Error('RESET_NOT_APPLIED');
  writeFileSync(done+'.tmp',nonce+'\n',{mode:0o600});
  renameSync(done+'.tmp',done);
  return true;
}


// Explicit, one-shot Google/YouTube session reset. Run only before Chrome starts.
// Other services' cookies, Chrome profile folders, passwords and business records remain intact.
function googleSessionHost(value){
  return /(?:^|\.)(?:google\.(?:com|[a-z]{2}|(?:com|co)\.[a-z]{2})|youtube\.com|youtu\.be|googleusercontent\.com)$/i.test(String(value||'').replace(/^\./,''));
}
function applyGoogleSessionReset(volume,nonce,{DatabaseSync}={}){
  if(!/^google-reset-[a-z0-9-]{12,80}$/.test(nonce||''))return false;
  const state=join(volume,'runner');
  if(!directoryExists(state))throw Error('GOOGLE_RESET_STATE_MISSING');
  const done=join(state,'google-session-reset-completed-nonce');
  try{if(lstatSync(done).isFile()&&readFileSync(done,'utf8')===nonce+'\n')return false;}catch(e){if(e.code!=='ENOENT')throw e;}
  const setState=(name,value)=>{
    const target=join(state,name),temp=target+'.google-reset-tmp';
    rmSync(temp,{force:true});writeFileSync(temp,value,{mode:0o600,flag:'wx'});renameSync(temp,target);
  };
  // Hold dispatch until the administrator selects and verifies a fresh manager.
  setState('browser-reset-hold','1\n');
  const roots=[volume],accounts=join(volume,'accounts');
  if(directoryExists(accounts))for(const entry of readdirSync(accounts,{withFileTypes:true})){
    if(entry.isDirectory()&&/^STK-\d{4}(?:-[a-f0-9]{16})?$/.test(entry.name))roots.push(join(accounts,entry.name));
  }
  const SQLite=DatabaseSync||require('node:sqlite').DatabaseSync;
  let databases=0,removed=0;
  for(const root of roots){
    const chrome=join(root,'chrome');if(!directoryExists(chrome))continue;
    const profiles=[chrome,...readdirSync(chrome,{withFileTypes:true}).filter(e=>e.isDirectory()&&/^(?:Default|Profile \d+|Guest Profile|System Profile)$/.test(e.name)).map(e=>join(chrome,e.name))];
    for(const profile of profiles){
      const parents=[profile],network=join(profile,'Network');if(directoryExists(network))parents.push(network);
      for(const parent of parents){
        const cookieFile=join(parent,'Cookies');
        try{if(!lstatSync(cookieFile).isFile())continue;}catch(e){if(e.code==='ENOENT')continue;throw e;}
        const db=new SQLite(cookieFile);
        try{
          db.exec('PRAGMA busy_timeout=5000; BEGIN IMMEDIATE;');
          const hosts=db.prepare('SELECT DISTINCT host_key FROM cookies').all();
          const del=db.prepare('DELETE FROM cookies WHERE host_key = ?');
          for(const {host_key} of hosts)if(googleSessionHost(host_key))removed+=Number(del.run(host_key).changes);
          db.exec('COMMIT;');databases++;
        }catch(e){try{db.exec('ROLLBACK;');}catch{}throw e;}
        finally{db.close();}
      }
    }
  }
  // Clear local manager bindings/proofs, not the registered managers or orders in MongoDB.
  for(const entry of readdirSync(state,{withFileTypes:true})){
    if(entry.isFile()&&/^youtube-family-(?:chrome(?:-[a-f0-9]{24})?|last-verified(?:-[a-f0-9]{24})?|overview-url(?:-[a-f0-9]{24})?|login-attempt(?:-[a-f0-9]{24})?|selected-manager|active-manager|manual-until)(?:\.tmp)?$/.test(entry.name))rmSync(join(state,entry.name),{force:true});
  }
  setState('google-session-reset-completed-nonce',nonce+'\n');
  console.log('GOOGLE_SESSIONS_RESET_COMPLETE','databases='+databases,'cookies='+removed);
  return true;
}

if (require.main === module) {
  const volume = process.argv[2];
  try { applyGoogleSessionReset(volume,process.env.EH_GOOGLE_SESSION_RESET_NONCE); }
  catch(error){ console.error('GOOGLE_SESSION_RESET_FAILED',error.code||error.name);process.exit(1); }
  try {
    const before = browserStorage(volume);
    if(!applyResetNonce(volume,process.env.EH_BROWSER_RESET_NONCE))resetRequestedProfiles(volume);
    clearBrowserCaches(volume);
    const after = browserStorage(volume);
    if (before && after) console.log('CHROME_CACHE_CLEANUP', before.freeMiB, after.freeMiB, after.totalMiB);
  } catch (error) {
    console.error('CHROME_CACHE_CLEANUP_FAILED', error.code || error.name);
    if(process.env.EH_BROWSER_RESET_NONCE)process.exitCode=1;
    // Fail closed if a confirmed reset is incomplete; do not start Chrome mid-reset.
    try { if (lstatSync(join(volume,'runner','browser-reset-requested')).isFile()) process.exitCode=1; } catch {}
  }
}

module.exports = { browserStorage, clearBrowserCaches, redirectBrowserCaches, profileStorageUsage, resetRequestedProfiles, applyResetNonce, applyGoogleSessionReset, googleSessionHost };

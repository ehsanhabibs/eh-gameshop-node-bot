'use strict';

// Called only before the hosted desktop becomes ready. No cookies or profile data are erased.
async function resetChromeTabs(port, request = fetch) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('INVALID_LOCAL_CDP_PORT');
  const endpoint = 'http://127.0.0.1:' + port;
  const validId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id);
  const pages = async () => {
    const response = await request(endpoint + '/json/list', { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw Error('CDP_TARGET_LIST_FAILED');
    const targets = await response.json();
    if (!Array.isArray(targets)) throw Error('CDP_TARGET_LIST_INVALID');
    const tabs = targets.filter(target => target.type === 'page');
    if (tabs.some(target => !validId(target.id))) throw Error('CDP_TARGET_ID_INVALID');
    return tabs;
  };
  const open = async url => {
    const response = await request(endpoint + '/json/new?' + encodeURIComponent(url), { method: 'PUT', signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw Error('CDP_TAB_OPEN_FAILED');
    const target = await response.json();
    if (!validId(target.id)) throw Error('CDP_TARGET_ID_INVALID');
    return target.id;
  };
  const close = async id => {
    const response = await request(endpoint + '/json/close/' + encodeURIComponent(id), { signal: AbortSignal.timeout(5000) });
    if (!response.ok && (await pages()).some(page => page.id === id)) throw Error('CDP_TAB_CLOSE_FAILED');
  };
  const old = await pages();
  const blank = await open('about:blank');
  for (const tab of old) if (tab.id !== blank) await close(tab.id);
  // Keep a blank tab alive until the new page exists so Chrome never exits.
  const fresh = await open('https://www.crunchyroll.com/discover');
  await close(blank);
  for (let i = 0; i < 10; i++) {
    const remaining = await pages();
    if (remaining.length === 1 && remaining[0].id === fresh) return { closed: old.length, remaining: 1 };
    if (i < 9) await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw Error('CDP_TAB_RESET_INCOMPLETE');
}
// Retire only the completed service's renderer pages, not cookies or login
// storage. The gateway must confirm it is idle before each browser action.
async function retireCrunchyrollTabs(port,{request=fetch,canRetire=()=>false}={}){
  if(!Number.isInteger(port)||port<1||port>65535)throw Error('INVALID_LOCAL_CDP_PORT');
  if(!canRetire())return {closed:0,deferred:true};
  const endpoint='http://127.0.0.1:'+port;
  const call=(route,method='GET')=>request(endpoint+route,{method,signal:AbortSignal.timeout(3000)});
  const valid=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(id);
  const pages=async()=>{
    const response=await call('/json/list');
    if(!response.ok)throw Error('CDP_TARGET_LIST_FAILED');
    const rows=await response.json();
    if(!Array.isArray(rows))throw Error('CDP_TARGET_LIST_INVALID');
    const tabs=rows.filter(p=>p.type==='page');
    if(tabs.some(p=>!valid(p.id)))throw Error('CDP_TARGET_ID_INVALID');
    return tabs;
  };
  const crunchyroll=tab=>{
    try{return ['https://www.crunchyroll.com','https://sso.crunchyroll.com','https://crunchyroll.com'].includes(new URL(tab.url).origin);}
    catch{return false;}
  };
  const tabs=await pages(),targets=tabs.filter(crunchyroll);
  if(!targets.length)return {closed:0,deferred:false};
  if(!canRetire())return {closed:0,deferred:true};
  if(targets.length===tabs.length){
    const blank=await call('/json/new?'+encodeURIComponent('about:blank'),'PUT');
    if(!blank.ok||!valid((await blank.json()).id))throw Error('CDP_TAB_OPEN_FAILED');
  }
  let closed=0;
  for(const target of targets){
    if(!canRetire())return {closed,deferred:true};
    // Re-read target identity immediately before closing, since manual
    // navigation can change the service served by a previously seen tab.
    const current=(await pages()).find(p=>p.id===target.id);
    if(!current||!crunchyroll(current))continue;
    if(!canRetire())return {closed,deferred:true};
    const response=await call('/json/close/'+encodeURIComponent(target.id));
    if(!response.ok&&(await pages()).some(p=>p.id===target.id))throw Error('CDP_TAB_CLOSE_FAILED');
    closed++;
  }
  return {closed,deferred:false};
}
module.exports = { resetChromeTabs, retireCrunchyrollTabs };

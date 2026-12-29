'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { runPrimeProfileBatch } = require('../hosted-worker/prime-stock-batch');

const executablePath = process.env.PRIME_TEST_CHROMIUM;
const origin = 'https://www.primevideo.com';
const list = '/region/eu/profiles?step=manage&tr=us';

test('Prime keeps one browser session for multiple adds, PIN updates and removals', {skip:!executablePath}, async () => {
  const {chromium} = require(process.env.PRIME_TEST_PLAYWRIGHT || 'playwright');
  const browser = await chromium.launch({executablePath,args:['--no-sandbox']});
  try {
    const context = await browser.newContext({viewport:{width:1000,height:600}});
    const page = await context.newPage();
    const profiles = new Map();
    const events = [];
    let expectedRemovalFailure = '';
    let expectedPinFailure = '';
    const escape = text => text.replace(/&/g,'&amp;').replace(/"/g,'&quot;');
    const routeFor = (step,name='') => '/region/eu/profiles?step='+step+'&amp;name='+encodeURIComponent(name);
    const picker = () => "<h1>Who's watching?</h1>"+[...profiles].map(([name,p])=>
      '<article><span>'+escape(name)+'</span>'+(p.lock?'<span aria-label="Profile locked">🔒</span>':'')+'</article>').join('')+
      (profiles.size<5?'<a href="'+routeFor(profiles.size === 0 ? 'existing-choice' : 'new')+'">Add new</a>':'')+
      '<a href="'+routeFor('edit')+'">Edit profile</a>';
    const form = (step,name,contents) => '<form method="post" action="'+routeFor(step,name)+'">'+contents+'</form>';
    const bounce = (route,path) => route.fulfill({contentType:'text/html',body:'<script>location.href='+JSON.stringify(path)+'</script>'});
    const existingChoice = () => '<section><h1>New profile</h1><p>Create an Amazon profile for Prime Video or add an existing one below.</p>'+
      '<a href="'+routeFor('restore-existing')+'">Aster</a>'+
      '<a href="'+routeFor('manage')+'">Cancel</a><a href="'+routeFor('create-new')+'">Create profile</a></section>';
    const profileType = () => '<section><h1>Choose a profile type</h1><label><input type="radio" checked>Adult profile</label>'+
      '<a href="'+routeFor('new-with-previous-panels')+'">Continue</a></section>';
    await context.route('**/*',async route => {
      const request=route.request(),url=new URL(request.url());
      const step=url.searchParams.get('step'),name=url.searchParams.get('name')||'';
      const submitted=new URLSearchParams(request.postData()||'');
      if (url.origin!==origin) return route.abort();
      if (url.pathname.endsWith('.png')) return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"></svg>'});
      if (url.pathname!=='/region/eu/profiles') return route.abort();
      const profile=profiles.get(name);
      const pinSettings=()=>'<h1>Profile PIN and locks</h1><section><h2>Prime Video Profile PIN</h2><a href="'+routeFor(profile.pin?'update-pin':'create-pin',name)+'">'+(profile.pin?'Update':'Create')+'</a></section>'+
        form('lock-save',name,'<label>Profile lock <input type="checkbox" name="lock" '+(profile.lock?'checked':'')+' onchange="this.form.querySelector(\'button\').disabled=false"></label><button disabled>Save</button>');
      let body;
      switch(step) {
        case 'manage': body=picker(); break;
        case 'existing-choice':
          body=existingChoice();
          break;
        case 'restore-existing':
          events.push(['restore']);
          return bounce(route,list);
        case 'create-new':
          events.push(['new-profile-choice']);
          body=existingChoice()+profileType();
          break;
        case 'new-with-previous-panels':
        case 'new':
        case 'selected':
          body=(step==='new-with-previous-panels' ? existingChoice()+profileType() : '')+
            '<main><h1>New profile</h1>'+form('create','',
            '<a href="'+routeFor('avatars')+'"><img src="/'+(step==='selected'?'second':'first')+'.png" alt="Profile image"></a>'+
            '<input name="name" placeholder="Enter name"><button>Save changes</button>')+'</main>';
          break;
        case 'avatars':
          body='<main><h1>Change profile image</h1><a href="'+routeFor('selected')+'"><img src="/second.png" alt="Elrond"></a></main>';
          break;
        case 'create': {
          const created=submitted.get('name');
          events.push(['create',created]);
          profiles.set(created,{pin:'',lock:false});
          return bounce(route,list);
        }
        case 'edit':
          body='<h1>Manage profiles</h1>'+[...profiles].map(([n])=>'<article><span>'+escape(n)+'</span><a href="'+routeFor('editing',n)+'" aria-label="Edit '+escape(n)+'">✎</a></article>').join('');
          break;
        case 'editing':
          body='<h1>Edit profile</h1>'+form('rename',name,'<input name="name" value="'+escape(name)+'"><button>Save changes</button>')+
            '<section><h2>Profile PIN and locks</h2>'+(name===expectedPinFailure?'':'<a href="'+routeFor('settings',name)+'">Manage</a>')+'</section>'+
            '<section style="margin-top:550px"><h2>Remove profile</h2><a href="'+routeFor('remove-confirm',name)+'">Remove</a></section>';
          break;
        case 'rename': {
          const newName=submitted.get('name');
          const previous=[...profiles];
          profiles.clear();
          for (const [key,value] of previous) profiles.set(key === name ? newName : key,value);
          return bounce(route,list);
        }
        case 'settings': body=pinSettings(); break;
        case 'create-pin':
        case 'update-pin':
          body=pinSettings()+form('save-pin',name,'<h2>'+(step==='create-pin'?'Create ':'Update ')+escape(name)+' profile PIN</h2><input type="password" name="pin"><button>Submit</button>');
          break;
        case 'save-pin':
          profile.pin=submitted.get('pin');
          events.push(['pin',name]);
          body='<p role="status">PIN successfully saved</p>'+pinSettings();
          break;
        case 'lock-save':
          profile.lock=submitted.has('lock');
          events.push(['lock',name,profile.lock]);
          body='<p role="status">Settings successfully saved</p>'+picker();
          break;
        case 'remove-confirm':
          body=form('remove',name,'<h2>Remove profile</h2><button>Remove profile</button>');
          break;
        case 'remove':
          events.push(['remove',name]);
          if (name!==expectedRemovalFailure) profiles.delete(name);
          body=picker();
          break;
      }
      return body ? route.fulfill({contentType:'text/html',body}) : route.abort();
    });
    const names=['Aster','Kai','Mira Sun'];
    const pins=['01230','01231','01232'];
    const progress=[];
    const stages=[];
    const run=async (action,pinValues)=>{
      await page.goto(origin+list);
      return runPrimeProfileBatch({context,page},{action,names,profilePins:names.map(()=>''),email:'fixture@example.test'},
        pinValues,{onProgress:index=>progress.push(index),report:stage=>stages.push(stage),onStatus:async()=>{}});
    };

    const created=await run('add',pins);
    assert.deepEqual(created.results.map(({outcome,reason})=>[outcome,reason]),[
      ['verified',''],['verified',''],['verified',''],
    ]);
    assert.deepEqual(events.filter(([kind])=>kind === 'new-profile-choice' || kind === 'restore'),[['new-profile-choice']]);
    assert.deepEqual(stages.slice(0,5),[
      'profile_create_new_opening','profile_create_new_selected','profile_adult_type_confirmed','profile_new_form_ready','profile_avatar_opening',
    ]);
    assert.deepEqual([...profiles].map(([name,p])=>[name,p.pin,p.lock]),names.map((name,i)=>[name,pins[i],true]));

    const rename = async (oldNames,newNames,newPins=oldNames.map(()=>'')) => {
      await page.goto(origin+list);
      return runPrimeProfileBatch({context,page},{action:'rename',names:oldNames,newNames,profilePins:oldNames.map(name=>profiles.get(name).pin)},newPins,
        {onProgress(){},report(){},onStatus:async()=>{}});
    };
    const renamed = await rename(['Aster','Kai'],['Aster Vale','Kai Ren'],['01987','']);
    assert.deepEqual(renamed.results.map(row => row.outcome),['verified','verified']);
    assert.deepEqual(renamed.results.map(row => row.pin),['01987','']);
    assert.equal(profiles.has('Aster'),false);
    assert.deepEqual(profiles.get('Aster Vale'),{pin:'01987',lock:true});
    assert.deepEqual(profiles.get('Kai Ren'),{pin:pins[1],lock:true});
    const restored = await rename(['Aster Vale','Kai Ren'],['Aster','Kai']);
    assert.deepEqual(restored.results.map(row => row.outcome),['verified','verified']);

    const changed=await run('pin',['01233','01234','01235']);
    assert.deepEqual(changed.results.map(row=>row.outcome),['verified','verified','verified']);
    assert.equal(profiles.get('Mira Sun').pin,'01235');
    assert.equal(changed.reason,'');

    const unlocked=await run('unpin',['','','']);
    assert.deepEqual(unlocked.results.map(row=>row.outcome),['verified','verified','verified']);
    assert.ok([...profiles.values()].every(p=>!p.lock));

    expectedRemovalFailure='Kai';
    const removed=await run('remove',['','','']);
    assert.deepEqual(removed.results.map(row=>[row.outcome,row.mutationPossible]),[['verified',true],['review',true]]);
    assert.deepEqual(events.filter(row=>row[0]==='remove'),[['remove','Aster'],['remove','Kai']]);
    assert.deepEqual([...profiles.keys()],['Kai','Mira Sun']);
    assert.deepEqual(progress,[0,1,2,0,1,2,0,1,2,0,1]);
    assert.equal(context.pages().length,1);

    expectedPinFailure='Mira Vale';
    const partial=await rename(['Mira Sun'],[expectedPinFailure],['05321']);
    assert.deepEqual(partial.results.map(({outcome,mutationPossible,renameVerified,pin})=>[outcome,mutationPossible,renameVerified,pin]),
      [['review',true,true,'']]);
    assert.equal(profiles.get(expectedPinFailure).pin,'01235');
  } finally {
    await browser.close();
  }
});

test('Prime confirmation keeps each New PIN paired with its batch profile', {skip:!executablePath}, async () => {
  const {chromium}=require(process.env.PRIME_TEST_PLAYWRIGHT || 'playwright');
  const {primeStockPage}=require('../hosted-worker/prime-stock-page');
  const browser=await chromium.launch({executablePath,args:['--no-sandbox']});
  try {
    const page=await browser.newPage();
    page.setDefaultTimeout(6000);
    const task='t'.repeat(43);
    const calls=[];
    await page.route('https://runner.example.test/**', async route=>{
      const {pathname}=new URL(route.request().url());
      calls.push(pathname);
      if(pathname==='/prime-stock')return route.fulfill({contentType:'text/html; charset=utf-8',body:primeStockPage('/desktop')});
      if(pathname==='/prime-stock/info')return route.fulfill({json:{stockId:'STK-0001',action:'pin',names:['Aster','Mira Sun']}});
      if(pathname==='/prime-stock/start'){
        const values=new URLSearchParams(route.request().postData());
        assert.deepEqual(values.getAll('pins'),['01234','02468']);
        assert.equal(values.get('task'),task);
        return route.fulfill({status:202});
      }
      if(pathname==='/prime-stock/status')return route.fulfill({json:{state:'done',names:['Aster','Mira Sun'],completed:2}});
      return route.abort();
    });
    await page.goto('https://runner.example.test/prime-stock#'+'a'.repeat(43)+'&'+task);
    await page.getByLabel('Aster').fill('01234');
    await page.getByLabel('Mira Sun').fill('02468');
    await page.getByRole('button',{name:'PIN সেট নিশ্চিত করো'}).click();
    await page.getByText(/2টি প্রোফাইল · কাজ সম্পন্ন/).waitFor({timeout:3000});
    assert.deepEqual(calls,['/prime-stock','/prime-stock/info','/prime-stock/start','/prime-stock/status']);
  } finally {
    await browser.close();
  }
});

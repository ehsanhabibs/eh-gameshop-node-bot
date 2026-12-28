'use strict';

function primeStockPage(desktopUrl) {
  return `<h1>Prime Video Stock</h1><p id="prime-status" role="status"></p>
    <form id="prime-form" hidden>
      <div id="prime-profiles"></div>
      <details id="prime-account-pin-options"><summary>প্রধান প্রোফাইলের Account PIN (যদি সেট করা থাকে)</summary>
        <label for="account-pin">Prime Video Account PIN</label>
        <input id="account-pin" type="password" inputmode="numeric" pattern="[0-9]{5}" maxlength="5" autocomplete="off">
      </details>
      <button class="button primary" id="prime-submit" type="submit">নিশ্চিত করো</button>
    </form>
    <a id="prime-verification" class="button primary" href="${desktopUrl}" target="_blank" rel="noopener" hidden>Amazon যাচাই খুলুন</a>
    <script>
    (async () => {
      const status = document.getElementById('prime-status');
      const form = document.getElementById('prime-form');
      const profiles = document.getElementById('prime-profiles');
      const accountPin = document.getElementById('account-pin');
      const verification = document.getElementById('prime-verification');
      const submit = document.getElementById('prime-submit');
      const [access, job] = location.hash.slice(1).split('&');
      history.replaceState(null, '', '/prime-stock');
      const valid = value => /^[A-Za-z0-9_-]{43}$/.test(value || '');
      const task = valid(job) ? job : sessionStorage.getItem('eh-prime-stock-job');
      if (!valid(task)) { status.textContent = 'Telegram থেকে Prime কাজের লিংক খোলো।'; return; }
      const post = (path, fields) => fetch(path, { method: 'POST', body: new URLSearchParams(fields) });
      const request = async (path, fields) => {
        let response = await post(path, fields);
        if ((response.status === 401 || response.status === 403) && valid(access)) {
          const login = await post('/access', { ticket: access });
          if (login.ok) response = await post(path, fields);
        }
        return response;
      };
      const labels = {add:'প্রোফাইল অ্যাড',remove:'প্রোফাইল রিমুভ',pin:'PIN সেট',unpin:'PIN লক বন্ধ',import:'Stock-এ আনো','remove-live':'শুধু Prime Video থেকে রিমুভ'};
      async function watch() {
        const response = await request('/prime-stock/status', { task });
        if (!response.ok) { status.textContent = 'কাজের ফল দেখতে Telegram-এ /primestatus দাও।'; return; }
        const run = await response.json();
        verification.hidden = !run.state.startsWith('awaiting_');
        const count = run.names ? run.names.length : 1;
        const progress = run.names ? (Number.isInteger(run.index) ? (run.index+1)+'/'+count+' · '+run.names[run.index] : count+'টি প্রোফাইল') : run.name;
        if (run.state === 'done') {
          status.textContent = '✅ ' + (run.names ? count+'টি প্রোফাইল' : run.name) + ' · কাজ সম্পন্ন। ' +
            (run.action === 'remove-live' ? 'Prime Video থেকে সরানো হয়েছে।' :
              run.action === 'import' ? 'Stock-এ আনা হয়েছে। ডেলিভারি বন্ধ আছে।' : 'Telegram Stock আপডেট হয়েছে।');
          return;
        }
        if (['review','failed','partial'].includes(run.state)) {
          status.textContent = (run.names && Number.isInteger(run.completed) ? run.completed+'/'+count+' সম্পন্ন' : progress) +
            ' · ' + (run.state === 'review' ? 'যাচাই বাকি' : 'কাজ শেষ') + (run.reason ? ' · '+run.reason : '') + ' · বিস্তারিত Telegram-এ।';
          return;
        }
        const prompts = {
          awaiting_approval:'Amazon-এর যাচাই শেষ করো। Runner একই কাজ থেকে এগোবে।',
          awaiting_continue:'Amazon পেজে Continue shopping চাপো।',
          awaiting_puzzle:'Amazon-এর পাজল শেষ করো। Runner একই কাজ থেকে এগোবে।',
          awaiting_pin_form:'ওই প্রোফাইলের PIN সেটিংসে Create বা Update চাপো। Runner PIN বসাবে।',
          stock_sync:'যাচাই করা ফল Telegram Stock-এ সেভ হচ্ছে…',
        };
        status.textContent = progress+' · '+(prompts[run.state] || (run.state === 'signing_in' ? 'Stock-এর তথ্য দিয়ে Amazon-এ সাইন-ইন হচ্ছে…' : labels[run.action] + ' চলছে…'));
        setTimeout(() => watch().catch(networkError), 2200);
      }
      function networkError() { status.textContent = 'Runner সংযোগ বিচ্ছিন্ন। Telegram-এ /primestatus দিয়ে কাজের অবস্থা দেখো।'; }
      if (!valid(job)) { await watch(); return; }
      const response = await request('/prime-stock/info', { task });
      if (!response.ok) { await watch(); return; }
      const info = await response.json();
      if (info.state) { await watch(); return; }
      const batch = Array.isArray(info.names);
      const names = batch ? info.names : [info.name];
      status.textContent = info.stockId+' · '+labels[info.action]+(batch ? ' · '+names.length+'টি প্রোফাইল' : '');
      document.getElementById('prime-account-pin-options').hidden = info.action === 'import';
      const inputs = names.map((name,index) => {
        const row = document.createElement('div');
        profiles.append(row);
        if (!['add','pin','remove-live'].includes(info.action)) {
          row.textContent = name;
          return null;
        }
        const field = document.createElement('input');
        field.id = 'prime-pin-'+index;
        field.type = 'password';
        field.inputMode = 'numeric';
        field.pattern = '[0-9]{5}';
        field.maxLength = 5;
        field.autocomplete = 'off';
        field.required = info.action === 'pin';
        const existingPin = info.action === 'remove-live';
        field.placeholder = existingPin ? 'বর্তমান Profile PIN (জানা থাকলে)' :
          field.required ? '৫ সংখ্যার PIN' : '৫ সংখ্যার PIN (ঐচ্ছিক)';
        const label = document.createElement('label');
        label.htmlFor = field.id;
        label.textContent = name;
        row.append(label,field);
        return field;
      });
      submit.textContent = labels[info.action] + ' নিশ্চিত করো';
      form.hidden = false;
      form.addEventListener('submit', async event => {
        event.preventDefault();
        submit.disabled = true;
        try {
          const fields = new URLSearchParams({ task, accountPin:accountPin.value });
          for (const field of inputs) fields.append(batch ? 'pins' : 'pin',field?.value || '');
          const result = await request('/prime-stock/start', fields);
          if (!result.ok) {
            status.textContent = result.status === 409 ? 'Runner ব্যস্ত বা Stock পরিবর্তন হয়েছে। আবার চেষ্টা করো, অথবা /primestatus দেখো।' :
              result.status === 422 ? 'PIN ঠিক ৫ সংখ্যার হতে হবে।' : 'কাজ শুরু করা যায়নি। Telegram-এ কাজের অবস্থা দেখো।';
            return;
          }
          accountPin.value = '';
          for (const field of inputs) if (field) field.value = '';
          form.hidden = true;
          sessionStorage.setItem('eh-prime-stock-job', task);
          await watch();
        } catch { networkError(); }
        finally { submit.disabled = false; }
      });
    })().catch(() => { document.getElementById('prime-status').textContent = 'Runner সংযোগ পাওয়া গেল না।'; });
    </script>`;
}

module.exports = { primeStockPage };

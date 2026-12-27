'use strict';

function primeStockPage(desktopUrl) {
  return `<h1>Prime Video Stock</h1><p id="prime-status" role="status"></p>
    <form id="prime-form" hidden>
      <div id="prime-pin-fields" hidden>
        <label for="prime-pin">নতুন ৫ সংখ্যার Profile PIN</label>
        <input id="prime-pin" type="password" inputmode="numeric" pattern="[0-9]{5}" maxlength="5" autocomplete="off">
      </div>
      <details><summary>প্রধান প্রোফাইলের Account PIN (যদি সেট করা থাকে)</summary>
        <label for="account-pin">Amazon Account PIN</label>
        <input id="account-pin" type="password" inputmode="numeric" pattern="[0-9]{5}" maxlength="5" autocomplete="off">
      </details>
      <button class="button primary" id="prime-submit" type="submit">নিশ্চিত করো</button>
    </form>
    <a id="prime-verification" class="button primary" href="${desktopUrl}" target="_blank" rel="noopener" hidden>Amazon যাচাই খুলুন</a>
    <script>
    (async () => {
      const status = document.getElementById('prime-status');
      const form = document.getElementById('prime-form');
      const pinFields = document.getElementById('prime-pin-fields');
      const pin = document.getElementById('prime-pin');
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
      const labels = {add:'প্রোফাইল অ্যাড',remove:'প্রোফাইল রিমুভ',pin:'PIN সেট',unpin:'PIN লক বন্ধ'};
      async function watch() {
        const response = await request('/prime-stock/status', { task });
        if (!response.ok) { status.textContent = 'কাজের ফল দেখতে Telegram-এ /primestatus দাও।'; return; }
        const run = await response.json();
        if (run.state === 'done') { status.textContent = '✅ ' + run.name + ' · কাজ সম্পন্ন। Telegram Stock আপডেট হয়েছে।'; return; }
        if (['review','failed'].includes(run.state)) {
          status.textContent = run.name + ' · ' + (run.state === 'review' ? 'যাচাই বাকি' : 'কাজ থেমেছে') + ' · ' + run.reason;
          return;
        }
        const prompts = {
          awaiting_approval:'Amazon-এর যাচাই শেষ করো। Runner একই কাজ থেকে এগোবে।',
          awaiting_continue:'Amazon পেজে Continue shopping চাপো।',
          awaiting_puzzle:'Amazon-এর পাজল শেষ করো। Runner একই কাজ থেকে এগোবে।',
          awaiting_pin_form:'Prime Video-র PIN সেটিংসে Create চাপো। Runner PIN বসাবে।',
          stock_sync:'যাচাই করা ফল Telegram Stock-এ সেভ হচ্ছে…',
        };
        verification.hidden = !run.state.startsWith('awaiting_');
        status.textContent = prompts[run.state] || (run.state === 'signing_in' ? 'Stock-এর তথ্য দিয়ে Amazon-এ সাইন-ইন হচ্ছে…' : labels[run.action] + ' চলছে…');
        setTimeout(() => watch().catch(networkError), 2200);
      }
      function networkError() { status.textContent = 'Runner সংযোগ বিচ্ছিন্ন। Telegram-এ /primestatus দিয়ে কাজের অবস্থা দেখো।'; }
      if (!valid(job)) { await watch(); return; }
      const response = await request('/prime-stock/info', { task });
      if (!response.ok) { await watch(); return; }
      const info = await response.json();
      if (info.state) { await watch(); return; }
      status.textContent = info.stockId + ' · ' + labels[info.action] + ' · ' + info.name;
      pinFields.hidden = !['add','pin'].includes(info.action);
      pin.required = info.action === 'pin';
      if (info.action === 'add') pin.placeholder = 'ঐচ্ছিক';
      submit.textContent = labels[info.action] + ' নিশ্চিত করো';
      form.hidden = false;
      form.addEventListener('submit', async event => {
        event.preventDefault();
        submit.disabled = true;
        try {
          const result = await request('/prime-stock/start', { task, pin: pin.value, accountPin: accountPin.value });
          if (!result.ok) {
            status.textContent = result.status === 409 ? 'Runner ব্যস্ত বা Stock পরিবর্তন হয়েছে। আবার চেষ্টা করো, অথবা /primestatus দেখো।' :
              result.status === 422 ? 'PIN ঠিক ৫ সংখ্যার হতে হবে।' : 'কাজ শুরু করা যায়নি। Telegram-এ কাজের অবস্থা দেখো।';
            return;
          }
          pin.value = accountPin.value = '';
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

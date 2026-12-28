'use strict';

const resultUrl = 'about:blank#eh-prime-stock-result';
const actionLabels = {
  add:'Create profiles',
  remove:'Remove profiles',
  rename:'Rename profiles',
  pin:'Set profile PIN',
  motherpin:'Verify primary profile PIN',
  unpin:'Turn off profile lock',
  import:'Import profiles to Stock',
  'remove-live':'Remove Prime Video profiles',
};
const states = {
  stock_sync:['Saving result','The browser work has ended. The runner is saving the result.'],
  done:['Completed','The job result is available in Telegram.'],
  partial:['Partially completed','Check the verified and pending profiles in Telegram.'],
  review:['Review needed','Check the result in Telegram before running the command again.'],
  failed:['Stopped','The job stopped. Check the reason in Telegram.'],
};

async function showPrimeStockResult(context, run) {
  const current = context.pages().find(page => !page.isClosed() && page.url() === resultUrl);
  const page = current || await context.newPage();
  try {
    if (!current) await page.goto(resultUrl,{timeout:6000});
    const [title,detail] = states[run.state] || states.review;
    const total = Array.isArray(run.names) ? run.names.length : 1;
    const completed = Number.isInteger(run.completed) && run.completed >= 0 && run.completed <= total
      ? run.completed : run.state === 'done' ? total : run.state === 'failed' ? 0 : null;
    const count = completed === null ? '' : '<p>'+completed+' of '+total+' verified</p>';
    const code = /^PRIME_[A-Z0-9_]{1,80}$/.test(run.reason || '') ? '<p><code>'+run.reason+'</code></p>' : '';
    const explanation = run.reason === 'PRIME_HOME_HTTP_ERROR' ? 'Prime Video was unavailable during sign-in.' : detail;
    await page.setContent(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Prime Video · Job result</title>
      <style>html{color-scheme:dark}body{margin:0;background:#0e1726;color:#f4f7fa;font:16px system-ui}
      main{max-width:560px;margin:12vh auto;padding:30px;border:1px solid #40516a;border-radius:14px}
      h1{font-size:28px;margin:.4em 0}p{line-height:1.5}a{color:#99d7ff}</style>
      <main><strong>Prime Video</strong><h1>${title}</h1><p>${actionLabels[run.action] || 'Profile job'}</p>
      ${count}<p>${explanation}</p>${code}<a href="https://www.primevideo.com/">Open Prime Video</a></main></html>`,
    {waitUntil:'domcontentloaded',timeout:6000});
    await page.bringToFront();
    return page;
  } catch (error) {
    if (!current) await page.close().catch(() => {});
    throw error;
  }
}

module.exports = { showPrimeStockResult };

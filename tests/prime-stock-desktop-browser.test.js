'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { showPrimeStockResult } = require('../hosted-worker/prime-stock-desktop-result');

const executablePath = process.env.PRIME_TEST_CHROMIUM;

test('Prime result stays on the existing desktop after the isolated job and CDP connection close', { skip:!executablePath }, async () => {
  const { chromium } = require(process.env.PRIME_TEST_PLAYWRIGHT || 'playwright');
  const socket = net.createServer();
  await new Promise((resolve,reject) => {
    socket.once('error',reject);
    socket.listen(0,'127.0.0.1',resolve);
  });
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  const chrome = await chromium.launchPersistentContext('',{executablePath,args:['--no-sandbox','--remote-debugging-port='+port]});
  let connection;
  try {
    connection = await chromium.connectOverCDP('http://127.0.0.1:'+port,{timeout:10000});
    const desktop = connection.contexts()[0];
    const job = await connection.newContext();
    await job.newPage();
    const pending = await showPrimeStockResult(desktop,{action:'unpin',state:'stock_sync',names:['Private name','Other private name']});
    assert.match(await pending.title(),/Job result/);
    await job.close();
    const final = await showPrimeStockResult(desktop,{action:'unpin',state:'partial',names:['Private name','Other private name'],completed:1});
    assert.equal(final,pending);
    await connection.close();
    connection = await chromium.connectOverCDP('http://127.0.0.1:'+port,{timeout:10000});
    const pages = connection.contexts()[0].pages().filter(page=>page.url()==='about:blank#eh-prime-stock-result');
    assert.equal(pages.length,1);
    const text = await pages[0].locator('main').innerText();
    assert.match(text,/Partially completed[\s\S]*1 of 2 verified/);
    assert.doesNotMatch(text,/Private name/i);
  } finally {
    if (connection) await connection.close().catch(()=>{});
    await chrome.close();
  }
});

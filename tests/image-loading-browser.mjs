import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {chromium} from 'playwright-core';
import {captureDom} from '../packages/harness-core/browser.js';
import {evaluateCaptures} from '../packages/harness-core/evaluate.js';

test('deferred and pending images do not block review; completed failures still do', async t => {
  const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aJ1cAAAAASUVORK5CYII=', 'base64');
  let lazyRequests = 0, finishPending;
  const server = createServer((request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname;
    if (path === '/lazy.png') lazyRequests++;
    if (path === '/lazy.png' || path === '/pending.png') {
      const send = () => { response.writeHead(200, {'Content-Type':'image/png'}); response.end(pixel); };
      if (path === '/pending.png') finishPending = send;
      else send();
      return;
    }
    if (path === '/broken.png') { response.writeHead(404); response.end(); return; }
    response.writeHead(200, {'Content-Type':'text/html'});
    const images = path === '/lazy'
      ? '<div style="height:12000px"></div><img src="/lazy.png" loading="lazy" width="100" height="100" alt="Deferred image">'
      : path === '/loading'
        ? '<img src="/pending.png" width="100" height="100" alt="Pending image"><img src="/broken.png" width="100" height="100" alt="Failed image">'
        : '';
    response.end('<!doctype html><html lang="en"><title>Image fixture</title><body><h1>Catalog</h1>' + images + '</body></html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  const browser = await chromium.launch({channel:'chrome', headless:true});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:1280,height:800}});
  const url = `http://127.0.0.1:${server.address().port}`;
  const capture = (dom, phase) => ({viewports:{desktop:{width:1280,height:800,status:200,screenshot:`${phase}/desktop.png`,dom}}});

  await page.goto(url, {waitUntil:'domcontentloaded'});
  const before = capture(await captureDom(page), 'before');
  await page.goto(`${url}/lazy`, {waitUntil:'domcontentloaded'});
  const lazy = await captureDom(page);
  assert.equal(lazyRequests, 0, 'offscreen native lazy image has not requested its valid asset');
  assert.deepEqual(await page.locator('img').evaluate(image => [image.complete,image.naturalWidth]), [false,0]);
  assert.deepEqual(lazy.images.broken, []);
  assert.equal(evaluateCaptures(before,capture(lazy,'after')).l1ShortCircuit, undefined);
  await page.locator('img').scrollIntoViewIfNeeded();
  await page.waitForFunction(() => document.querySelector('img').naturalWidth > 0);
  assert.equal(lazyRequests, 1);
  assert.deepEqual((await captureDom(page)).images.broken, []);

  await page.goto(`${url}/loading`, {waitUntil:'domcontentloaded'});
  await page.waitForFunction(() => document.querySelector('img[src="/broken.png"]').complete);
  await page.waitForFunction(() => !document.querySelector('img[src="/pending.png"]').complete);
  const loading = await captureDom(page);
  assert.deepEqual(loading.images.broken, ['/broken.png']);
  const result = evaluateCaptures(before,capture(loading,'after'));
  assert.equal(result.l1ShortCircuit.blocked, true);
  assert.equal(result.l1ShortCircuit.regressions[0].detail, '/broken.png');
  assert.equal(typeof finishPending, 'function');
  finishPending();
  await page.waitForFunction(() => document.querySelector('img[src="/pending.png"]').naturalWidth > 0);
  assert.deepEqual((await captureDom(page)).images.broken, ['/broken.png']);
});

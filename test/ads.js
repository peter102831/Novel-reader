// Real-browser test: a mock novel page with a hostile ad script. Tapping the reader must open no pop-up.
// Usage: PW=... node test/ads.js [path/to/reader.core.js]
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require(process.env.PW || 'playwright');
const MP3 = fs.readFileSync(path.join(__dirname, 'fixtures/tone.mp3'));
const coreFile = process.argv[2] || path.join(__dirname, '..', 'reader.core.js');
const core = fs.readFileSync(coreFile, 'utf8').replace('https://novel-reader.a1028318.workers.dev/tts', 'http://127.0.0.1:8768/tts');
const AD = `
(function () {
  var o = window.open;                                    // cached before the bookmark runs
  function pop(why) { (window.__pops = window.__pops || []).push(why + '@' + Math.round(performance.now())); o.call(window, 'about:blank#ad-' + why); }
  document.addEventListener('click', function () { pop('doc-click'); }, true);
  window.addEventListener('blur', function () { pop('window-blur'); });
  document.addEventListener('touchstart', function () { pop('touch'); }, true);
  setInterval(function () {                                // invisible overlay, re-added forever
    if (document.getElementById('ovl')) return;
    var d = document.createElement('div'); d.id = 'ovl';
    d.setAttribute('style', 'position:fixed!important;inset:0!important;z-index:2147483647!important;background:rgba(0,0,0,0)!important;display:block!important');
    d.addEventListener('click', function () { pop('overlay'); });
    (document.body || document.documentElement).appendChild(d);
  }, 500);
  new MutationObserver(function () {                       // re-arms itself when the page changes
    document.addEventListener('click', function () { pop('observer'); }, true);
    window.onblur = function () { pop('onblur'); };
  }).observe(document, { childList: true, subtree: true });
})();`;
const page = (n, next) => `<html><head><meta charset="utf-8"><title>第${n}章</title><script>${AD}</script></head><body><h1>第${n}章</h1><div id="content">${Array.from({ length: 8 }, (_, i) => `<p>第${n}章第${i + 1}段。${'句子內容在這裡。'.repeat(12)}</p>`).join('')}</div><a href="${next}">下一章</a></body></html>`;
const srv = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/tts') { res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Access-Control-Allow-Origin': '*' }); res.end(MP3); return; }
  if (u.pathname === '/reader.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); res.end(core); return; }
  const m = u.pathname.match(/^\/b\/(\d)\.html$/);
  if (m) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(page(+m[1], m[1] === '1' ? '/b/2.html' : '/b/dir')); return; }
  res.writeHead(404); res.end();
}).listen(8768);
(async () => {
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const ctx = await b.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
  const popups = [];
  const watch = () => ctx.on('page', async pg => { const t = Date.now(); const op = await pg.opener().catch(() => null); popups.push(pg.url()); setTimeout(async () => console.log('  popup:', pg.url(), '| t+', Date.now() - T0), 300); });
  const p = await ctx.newPage();
  const T0 = Date.now();
  watch();
  await p.goto('http://127.0.0.1:8768/b/1.html');
  await p.waitForTimeout(800);
  await p.evaluate(u => { const s = document.createElement('script'); s.src = u; document.body.appendChild(s); }, 'http://127.0.0.1:8768/reader.js'); await p.waitForSelector('#nr-frame');
  await p.waitForTimeout(1200);                             // let the ad script try to re-add its overlay
  const f = p.frameLocator('#nr-frame');
  const tapAt = async (loc) => { const bb = await loc.boundingBox(); const fb = await p.locator('#nr-frame').boundingBox(); await p.touchscreen.tap(fb.x + bb.x + bb.width / 2, fb.y + bb.y + bb.height / 2); await p.waitForTimeout(400); };
  const tap = async (sel, n = 0) => {
    const loc = f.locator(sel).nth(n);
    const bb = await loc.boundingBox();
    await p.touchscreen.tap(bb.x + bb.width / 2, bb.y + bb.height / 2); await p.waitForTimeout(500);
  };
  console.log('before start, ad tried:', (await p.evaluate(() => window.__pops || [])).join(' '));
  await tap('#nr-start button');
  await p.waitForTimeout(1500);
  for (const sel of ['[data-a=pause],[data-a=play]', '[data-a=play]', '[data-a=next]', '[data-a=large]', '[data-a=read]', '[data-a=pgdn]', '[data-a=listen]']) await tap(sel);
  await tap('#nr-body p', 2);
  const st = await p.evaluate(() => {
    const fr = document.getElementById('nr-frame'), top = document.elementFromPoint(180, 400);
    return { overlay: !!document.getElementById('ovl'), topElement: top && (top.id || top.tagName), onBody: document.body.children.length,
      started: !document.getElementById('nr-frame').contentDocument.getElementById('nr-start'),
      on: [...fr.contentDocument.querySelectorAll('#nr-body p')].findIndex(x => x.classList.contains('on')) };
  });
  console.log(path.basename(coreFile), JSON.stringify(st));
  const why = await p.evaluate(() => window.__pops || []);
  console.log('pop-ups opened:', popups.length, '| ad script tried:', why.join(' '));
  const pass = popups.length === 0 && !st.overlay && st.started;
  console.log(pass ? 'PASS no pop-ups, no overlay, reader works' : 'FAIL');
  await b.close(); srv.close();
  process.exit(pass ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });

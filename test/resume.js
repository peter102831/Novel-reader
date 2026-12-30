// Real-browser test of saved reading progress. Usage: PW=... node test/resume.js
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require(process.env.PW || 'playwright');
const MP3 = fs.readFileSync(path.join(__dirname, 'fixtures/tone.mp3'));
const core = fs.readFileSync(path.join(__dirname, '..', 'reader.core.js'), 'utf8').replace('https://novel-reader.a1028318.workers.dev/tts', 'http://127.0.0.1:8766/tts');
const page = (n, next) => `<html><head><meta charset="utf-8"><title>第${n}章</title></head><body><h1>第${n}章</h1><div id="content">${Array.from({ length: 12 }, (_, i) => `<p>第${n}章第${i + 1}段。${'句子內容在這裡。'.repeat(30)}</p>`).join('')}</div><a href="${next}">下一章</a></body></html>`;
const srv = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/tts') { res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Access-Control-Allow-Origin': '*' }); res.end(MP3); return; }
  if (u.pathname === '/reader.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); res.end(core); return; }
  const m = u.pathname.match(/^\/b\/(\d)\.html$/);
  if (m) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(page(+m[1], m[1] === '1' ? '/b/2.html' : '/b/dir')); return; }
  res.writeHead(404); res.end();
}).listen(8766);
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const frameText = p => p.evaluate(() => document.getElementById('nr-frame').contentDocument.body.innerText);
const onPara = p => p.evaluate(() => [...document.getElementById('nr-frame').contentDocument.querySelectorAll('#nr-body p')].findIndex(x => x.className === 'on'));
async function open(p, url) { await p.goto(url); await p.evaluate(u => { const s = document.createElement('script'); s.src = u; document.body.appendChild(s); }, 'http://127.0.0.1:8766/reader.js'); await p.waitForSelector('#nr-frame'); await p.waitForSelector('#nr-frame'); }
(async () => {
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const p = await b.newPage({ viewport: { width: 375, height: 812 } });
  await p.addInitScript(() => { const op = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { if (!this.loop && isFinite(this.duration) === false) {} return op.call(this); }; });
  // 1) Listen to chapter 1 up to paragraph 6, then "leave" (reload).
  await open(p, 'http://127.0.0.1:8766/b/1.html');
  const f = p.frameLocator('#nr-frame');
  ok(!/從上次的地方/.test(await frameText(p)), 'first visit shows plain start button');
  await f.locator('#nr-start button').first().click();
  await f.locator('#nr-body p').nth(5).click();
  await p.waitForTimeout(1500);
  ok(await onPara(p) === 5, 'reading paragraph 6');
  await p.reload(); await open(p, 'http://127.0.0.1:8766/b/1.html');
  const t1 = await frameText(p);
  ok(/從上次的地方/.test(t1) && /第 6 段/.test(t1), 'after reload: offers resume at paragraph 6');
  ok(await onPara(p) === 5, 'after reload: paragraph 6 highlighted behind the button');
  await f.locator('#nr-start button').first().click();
  await p.waitForTimeout(1200);
  ok(await onPara(p) === 5, 'resume continues at paragraph 6');
  // 2) Let it roll into chapter 2, then open chapter 1 again: offers to go back to chapter 2.
  await f.locator('#nr-body p').nth(11).click();
  await p.waitForFunction(() => location.pathname === '/b/2.html', null, { timeout: 30000 });
  await f.locator('#nr-body p').nth(3).click();
  await p.waitForTimeout(1200);
  await p.goto('about:blank'); await open(p, 'http://127.0.0.1:8766/b/1.html');
  if (process.env.SHOT2) await p.screenshot({ path: process.env.SHOT2 });
  const t2 = await frameText(p);
  ok(/回到上次聽的章節/.test(t2) && /第2章　第 4 段/.test(t2), 'on chapter 1: offers to return to chapter 2 paragraph 4');
  await f.getByText('回到上次聽的章節').click();
  await p.waitForFunction(() => location.pathname === '/b/2.html', null, { timeout: 10000 });
  await p.waitForTimeout(1200);
  ok(await onPara(p) === 3, 'jumped back into chapter 2 at paragraph 4');
  ok(/第2章/.test(await p.evaluate(() => document.getElementById('nr-frame').contentDocument.getElementById('nr-top').textContent)), 'title shows chapter 2');
  // 3) "回到目前位置" brings the current paragraph back after scrolling away.
  await p.evaluate(() => { document.getElementById('nr-frame').contentDocument.getElementById('nr-body').scrollTop = 0; });
  await f.locator('[data-a=here]').click(); await p.waitForTimeout(800);
  const vis = await p.evaluate(() => { const d = document.getElementById('nr-frame').contentDocument; const el = d.querySelector('#nr-body p.on').getBoundingClientRect(); return el.top >= 0 && el.top < innerHeight; });
  ok(vis, '回到目前位置 scrolls the current paragraph into view');
  await p.screenshot({ path: process.env.SHOT || '/tmp/resume.png' });
  await b.close(); srv.close();
})().catch(e => { console.error(e); process.exit(1); });

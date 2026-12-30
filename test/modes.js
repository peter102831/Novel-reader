// Real-browser test: switching between listening and reading keeps the same paragraph.
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require(process.env.PW || 'playwright');
const MP3 = fs.readFileSync(path.join(__dirname, 'fixtures/tone.mp3'));
const core = fs.readFileSync(path.join(__dirname, '..', 'reader.core.js'), 'utf8').replace('https://novel-reader.a1028318.workers.dev/tts', 'http://127.0.0.1:8767/tts');
const page = (n, next) => `<html><head><meta charset="utf-8"><title>第${n}章</title></head><body><h1>第${n}章</h1><div id="content">${Array.from({ length: 20 }, (_, i) => `<p>第${n}章第${i + 1}段。${'句子內容在這裡。'.repeat(10 + (i % 4) * 8)}</p>`).join('')}</div><a href="${next}">下一章</a></body></html>`;
const srv = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/tts') { res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Access-Control-Allow-Origin': '*' }); res.end(MP3); return; }
  if (u.pathname === '/reader.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); res.end(core); return; }
  const m = u.pathname.match(/^\/b\/(\d)\.html$/);
  if (m) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(page(+m[1], m[1] === '1' ? '/b/2.html' : '/b/dir')); return; }
  res.writeHead(404); res.end();
}).listen(8767);
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const shot = (p, n) => process.env.SHOTDIR && p.screenshot({ path: path.join(process.env.SHOTDIR, n) });
(async () => {
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const p = await b.newPage({ viewport: { width: 375, height: 812 } });
  await p.addInitScript(() => { const els = new Set(); const op = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { if (!this.loop) els.add(this); return op.call(this); }; window.__playing = () => [...els].some(e => !e.paused); });
  await p.goto('http://127.0.0.1:8767/b/1.html');
  await p.evaluate(u => { const s = document.createElement('script'); s.src = u; document.body.appendChild(s); }, 'http://127.0.0.1:8767/reader.js'); await p.waitForSelector('#nr-frame');
  const f = p.frameLocator('#nr-frame');
  const st = () => p.evaluate(() => {
    const d = document.getElementById('nr-frame').contentDocument, ps = [...d.querySelectorAll('#nr-body p')], bd = d.getElementById('nr-body');
    const audio = [...window.__a || []];
    return { on: ps.findIndex(x => x.classList.contains('on')), rd: ps.findIndex(x => x.classList.contains('rd')), scroll: Math.round(bd.scrollTop),
      top: (i) => 0, mode: d.getElementById('nr').className, title: d.getElementById('nr-top').textContent,
      playing: [...document.querySelectorAll('*')].length && window.__playing(), visible: [...d.querySelectorAll('#nr-bar button')].filter(x => x.offsetParent).map(x => [x.getBoundingClientRect(), x.textContent]).sort((a, b) => (a[0].top - b[0].top) || (a[0].left - b[0].left)).map(x => x[1]) };
  });
  const rowTop = i => p.evaluate(i => Math.round(document.getElementById('nr-frame').contentDocument.querySelectorAll('#nr-body p')[i].getBoundingClientRect().top), i);

  await f.locator('#nr-start button').first().click();
  await f.locator('#nr-body p').nth(7).click();
  await p.waitForTimeout(1500);
  let s = await st();
  ok(s.on === 7 && s.playing, 'listening at paragraph 8');
  const before = s.scroll;
  await f.locator('[data-a=read]').click(); await p.waitForTimeout(800);
  s = await st();
  ok(s.mode === 'm-read' && !s.playing, 'reading mode: audio stopped');
  ok(s.rd === 7 && s.on === -1, 'reading cursor stays on paragraph 8');
  ok(Math.abs(s.scroll - before) <= 2, `page did not move on switch (${before} -> ${s.scroll})`);
  ok(/閱讀模式/.test(s.title) && s.visible.join() === '上一頁,朗讀模式,下一頁,字小,字大,關閉', 'reading bar: ' + s.visible.join(' '));
  await shot(p, 'read.png');

  await f.locator('[data-a=listen]').click(); await p.waitForTimeout(1200);
  s = await st();
  ok(s.mode === 'm-listen' && s.playing && s.on === 7, 'back to listening at the same paragraph 8');

  await f.locator('[data-a=read]').click(); await p.waitForTimeout(500);
  for (let n = 0; n < 3 && (await st()).rd <= 7; n++) { await f.locator('[data-a=pgdn]').click(); await p.waitForTimeout(1200); }
  s = await st();
  const k = s.rd;
  ok(k > 7, `after 下一頁 the cursor moved down to paragraph ${k + 1}`);
  const t0 = await rowTop(k);
  await f.locator('[data-a=large]').click(); await f.locator('[data-a=large]').click(); await p.waitForTimeout(400);
  const t1 = await rowTop(k);
  ok(Math.abs(t1 - t0) <= 3 && (await st()).rd === k, `bigger font keeps paragraph ${k + 1} in place (${t0} -> ${t1})`);
  await f.locator('[data-a=listen]').click(); await p.waitForTimeout(1200);
  s = await st();
  ok(s.on === k && s.playing, `朗讀模式 starts at the paragraph on screen (${k + 1})`);

  await f.locator('[data-a=read]').click(); await p.waitForTimeout(400);
  await f.locator('.nr-nextch').scrollIntoViewIfNeeded(); await f.locator('.nr-nextch').click();
  await p.waitForFunction(() => location.pathname === '/b/2.html');
  await p.waitForTimeout(500);
  s = await st();
  ok(/第2章/.test(s.title) && s.mode === 'm-read' && !s.playing && s.rd === 0, '下一章 in reading mode opens chapter 2 without sound');
  await f.locator('#nr-body p').nth(4).scrollIntoViewIfNeeded(); await p.waitForTimeout(1500);
  const saved = (await st()).rd;
  await p.reload(); await p.evaluate(u => { const s = document.createElement('script'); s.src = u; document.body.appendChild(s); }, 'http://127.0.0.1:8767/reader.js'); await p.waitForSelector('#nr-frame'); await p.waitForTimeout(500);
  const txt = await p.evaluate(() => document.getElementById('nr-frame').contentDocument.getElementById('nr-start').innerText);
  ok(new RegExp('第 ' + (saved + 1) + ' 段').test(txt) && /只看不聽/.test(txt), `reading position saved (paragraph ${saved + 1}) and start screen offers reading mode`);
  await shot(p, 'start.png');
  await f.getByText('只看不聽').click(); await p.waitForTimeout(500);
  s = await st();
  ok(s.mode === 'm-read' && s.rd === saved && !s.playing, 'only-reading start opens at the saved paragraph');
  await b.close(); srv.close();
})().catch(e => { console.error(e); process.exit(1); });

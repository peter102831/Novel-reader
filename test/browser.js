// Real-browser test: local mock novel site + mock TTS returning a real mp3.
// Usage: node test/browser.js   (needs playwright + Chromium)
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require(process.env.PW || 'playwright');
const MP3 = fs.readFileSync(path.join(__dirname, 'fixtures/tone.mp3'));
const core = fs.readFileSync(path.join(__dirname, '..', 'reader.core.js'), 'utf8')
  .replace('https://novel-reader.a1028318.workers.dev/tts', 'http://127.0.0.1:8765/tts');
const para = n => Array.from({ length: n }, (_, i) => `<p>第${i + 1}段。${'短句子。'.repeat(i % 3 ? 3 : 90)}</p>`).join('');
const page = (n, next) => `<html><head><meta charset="utf-8"><title>第${n}章</title></head><body><h1>第${n}章</h1><div id="content">${para(6)}</div><a href="/b/dir">目錄</a><a href="${next}">下一章</a></body></html>`;
const srv = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/tts') { setTimeout(() => { res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Access-Control-Allow-Origin': '*' }); res.end(MP3); }, 300); return; }
  if (u.pathname === '/reader.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); res.end(core); return; }
  const m = u.pathname.match(/^\/b\/(\d)\.html$/);
  if (m) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(page(+m[1], m[1] === '1' ? '/b/2.html' : '/b/dir')); return; }
  res.writeHead(404); res.end();
}).listen(8765);

(async () => {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const p = await browser.newPage();
  await p.addInitScript(() => {
    window.__ev = []; window.__els = new Set(); window.__hid = false; window.__rejectLeft = 0;
    Object.defineProperty(Document.prototype, 'hidden', { get() { return window.__hid; } });
    const op = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (!this.loop) {
        window.__els.add(this);
        if (!this.__h) { this.__h = 1; this.addEventListener('playing', () => __ev.push(['start', performance.now()])); this.addEventListener('ended', () => __ev.push(['end', performance.now()])); }
        if (window.__rejectLeft > 0) { window.__rejectLeft--; return Promise.reject(new DOMException('blocked in background', 'NotAllowedError')); }
      }
      return op.call(this);
    };
  });
  await p.goto('http://127.0.0.1:8765/b/1.html');
  await p.evaluate(u => { const s = document.createElement('script'); s.src = u; document.body.appendChild(s); }, 'http://127.0.0.1:8765/reader.js'); await p.waitForSelector('#nr-frame');
  const f = p.frameLocator('#nr-frame');
  await f.locator('#nr-start button').first().click();
  await p.waitForTimeout(6000);
  // Simulate: page goes to background and the next play() calls are refused twice.
  await p.evaluate(() => { window.__hid = true; window.__rejectLeft = 2; window.__rejAt = performance.now(); });
  await p.waitForFunction(() => /已讀到最後一章/.test(document.getElementById('nr-frame').contentDocument.getElementById('nr-top').textContent), null, { timeout: 90000 });
  const r = await p.evaluate(() => {
    const ev = window.__ev, gaps = [];
    for (let i = 1; i < ev.length; i++) if (ev[i - 1][0] === 'end' && ev[i][0] === 'start') gaps.push(Math.round(ev[i][1] - ev[i - 1][1]));
    return { players: window.__els.size, segments: ev.filter(e => e[0] === 'start').length, gaps, rejectsLeft: window.__rejectLeft, stillHidden: window.__hid, url: location.pathname, deviceSpoke: speechSynthesis.speaking };
  });
  console.log(JSON.stringify(r));
  const sorted = r.gaps.slice().sort((a, b) => a - b), recovered = r.rejectsLeft === 0 && /2\.html/.test(r.url);
  console.log('players used:', r.players, '| segments:', r.segments, '| median gap ms:', sorted[sorted.length >> 1], '| max gap ms:', sorted[sorted.length - 1], '| recovered while hidden:', recovered);
  await browser.close(); srv.close();
  process.exit(r.players === 1 && recovered ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });

// Zwei simulierte Geräte mit gemeinsamer Test-Cloud. Aufruf: node tests/sync.test.js <Repo-Ordner> <Testbild.png>
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = process.argv[2];
const srv = http.createServer((q, r) => {
  let p = decodeURIComponent(q.url.split('?')[0]); if (p === '/') p = '/index.html';
  const f = path.join(ROOT, p);
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  const ext = path.extname(f);
  r.writeHead(200, { 'Content-Type': { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.png': 'image/png' }[ext] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(r);
});
const cloud = new Map(); let rv = 0; const log = [];
function fake(op, p, b, rev) {
  log.push(op + ' ' + p);
  if (op === 'get') return cloud.get(p) || null;
  if (op === 'del') { cloud.delete(p); return null; }
  const cur = cloud.get(p);
  if (rev !== '*' && ((rev === null && cur) || (rev && (!cur || cur.rev !== rev)))) return 'conflict';
  const n = 'r' + (++rv); cloud.set(p, { b, rev: n }); return n;
}
let fails = 0; const ok = (c, m) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fails++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function device(browser, name) {
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true });
  await ctx.exposeFunction('__fc', fake);
  await ctx.addInitScript(() => {
    window.__hnFakeCloud = (...a) => window.__fc(...a); window.__hnWatchMs = 1500;
    window.__dig = 0; const d = crypto.subtle.digest.bind(crypto.subtle);
    crypto.subtle.digest = (...a) => { window.__dig++; return d(...a); };
  });
  const pg = await ctx.newPage(); pg.on('pageerror', e => { console.log(name, 'PAGEERROR', e.message); fails++; });
  await pg.goto('http://localhost:8765/'); await pg.waitForTimeout(800);
  return { ctx, pg, name };
}
async function newLesson(pg) {
  await pg.click('[data-l=addClass]'); await pg.fill('#dlg input[type=text]', '7a'); await pg.click('#dlg [data-d=ok]'); await pg.waitForTimeout(200);
  await pg.click('[data-l=addBook]'); await pg.waitForTimeout(200);
  if (await pg.locator('#dlg.on').count()) { await pg.click('#dlg [data-d=ok]'); await pg.waitForTimeout(300); }
  if (await pg.locator('#lib.on').count()) { const b = pg.locator('#lBooks [data-l=book]').first(); if (await b.count()) await b.click(); }
  await pg.waitForTimeout(400);
}
const badge = pg => pg.evaluate(() => { const b = document.getElementById('cloudB'); return b.hidden ? 'hidden' : b.dataset.s; });
async function stroke(pg, dy = 0) {
  await pg.evaluate(() => document.querySelector('[data-tool=pen]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
  await pg.click('[data-tool=pen]');
  const st = await pg.locator('#stage').boundingBox();
  const x = st.x + 300, y = st.y + 200 + dy;
  const ev = (t, x, y) => pg.evaluate(([t, x, y]) => {
    const el = document.elementFromPoint(x, y);
    el.dispatchEvent(new PointerEvent(t, { bubbles: true, pointerId: 7, pointerType: 'pen', clientX: x, clientY: y, pressure: .5, isPrimary: true, buttons: t === 'pointerup' ? 0 : 1 }));
  }, [t, x, y]);
  await ev('pointerdown', x, y);
  for (let i = 1; i <= 12; i++) await ev('pointermove', x + i * 12, y + i * 4);
  await ev('pointerup', x + 144, y + 48);
}
const nStrokes = pg => pg.evaluate(() => { const b = window.__hn.book(); return b ? b.pages.reduce((a, p) => a + p.s.length, 0) : -1; });

(async () => {
  await new Promise(r => srv.listen(8765, r));
  const browser = await chromium.launch();
  const A = await device(browser, 'A');
  ok(await badge(A.pg) === 'hidden', 'ohne Cloud kein Symbol');
  await newLesson(A.pg);
  ok(!!(await A.pg.evaluate(() => window.__hn.book())), 'A hat eine Stunde offen');
  await A.pg.evaluate(() => window.__hn.login('fake')); await A.pg.waitForTimeout(500);
  ok(await badge(A.pg) === 'ok', 'A nach Anmeldung: ' + await badge(A.pg));
  // Bild einfügen
  await A.pg.evaluate(() => document.querySelectorAll('input[type=file]').forEach((e, i) => e.dataset.i = i));
  const inputs = await A.pg.$$('input[type=file][accept^="image/"]');
  await inputs[0].setInputFiles(process.argv[3]); await A.pg.waitForTimeout(800);
  await stroke(A.pg);
  ok(['wait', 'busy'].includes(await badge(A.pg)), 'A nach Strich: wartet (' + await badge(A.pg) + ')');
  await A.pg.evaluate(() => window.__hn.sync()); await A.pg.waitForTimeout(300);
  ok(await badge(A.pg) === 'ok', 'A nach Abgleich: ' + await badge(A.pg));
  const media = [...cloud.keys()].filter(k => k.startsWith('media/'));
  ok(media.length === 1, 'Bild als eigene Datei: ' + media.join());
  // Hash-Cache: weiterer Strich, Abgleich -> keine neue Hash-Berechnung
  const d0 = await A.pg.evaluate(() => window.__dig);
  await stroke(A.pg, 60); await A.pg.evaluate(() => window.__hn.sync()); await A.pg.waitForTimeout(200);
  const d1 = await A.pg.evaluate(() => window.__dig);
  ok(d1 === d0, 'Bild beim 2. Hochladen nicht neu gehasht (' + (d1 - d0) + ' Hashes)');
  ok(log.filter(l => l.startsWith('put media/')).length === 1, 'Bild nur einmal hochgeladen');
  const nA1 = await nStrokes(A.pg); ok(nA1 >= 2, 'A hat Striche: ' + nA1);

  // Gerät B
  const B = await device(browser, 'B');
  await B.pg.evaluate(() => window.__hn.login('fake')); await B.pg.waitForTimeout(800);
  const titles = await B.pg.evaluate(() => window.__hn.lib().books.map(b => b.title));
  ok(titles.length >= 1, 'B sieht Stunden: ' + titles.join(' | '));
  ok(await badge(B.pg) === 'ok', 'B: ' + await badge(B.pg));

  // Offline auf A
  await A.ctx.setOffline(true); await A.pg.waitForTimeout(100);
  ok(await badge(A.pg) === 'off', 'A offline: ' + await badge(A.pg));
  await stroke(A.pg, 120);
  ok(await badge(A.pg) === 'off', 'A offline nach Strich: ' + await badge(A.pg));
  const nA2 = await nStrokes(A.pg); ok(nA2 > nA1, 'Offline-Strich angekommen');
  const before = log.length;
  await A.ctx.setOffline(false);
  await A.pg.waitForTimeout(3500);
  ok(log.length > before, 'A gleicht nach Netz-Rückkehr von selbst ab');
  ok(await badge(A.pg) === 'ok', 'A wieder ok: ' + await badge(A.pg));
  // B holt die Änderung
  const aid = await A.pg.evaluate(() => window.__hn.book().id);
  await B.pg.evaluate(() => window.__hn.sync()); await B.pg.waitForTimeout(500);
  const bk = await B.pg.evaluate(async id => { const r = indexedDB.open('heftnotizen', 1); const db = await new Promise(s => r.onsuccess = () => s(r.result));
    return await new Promise(s => { const q = db.transaction('kv').objectStore('kv').get('book:' + id); q.onsuccess = () => s(q.result) }) }, aid);
  ok(bk && bk.pages.reduce((a, p) => a + p.s.length, 0) === nA2, 'B hat alle Striche von A (auch den offline gemachten)');
  ok(bk && bk.pages.some(p => (p.img || []).some(m => m.src.startsWith('data:image/'))), 'B hat das Bild');
  // Lokaler Stand von A unverändert (kein media:-Verweis im eigenen Speicher)
  const aImg = await A.pg.evaluate(() => window.__hn.book().pages.flatMap(p => (p.img || []).map(m => m.src.slice(0, 11))));
  ok(aImg.length === 1 && aImg[0] === 'data:image/', 'A behält das Bild lokal als Bilddaten');
  // Gleiche Stunde auf beiden Geräten bearbeitet -> zusammenführen
  await B.pg.evaluate(() => window.__hn.lib().tabs.length || 0);
  await B.pg.evaluate(id => { document.querySelector('#lib.on') || document.querySelector('[data-t=lib]').click() }, aid);
  await B.pg.waitForTimeout(300);
  await B.pg.locator('#lBooks [data-l=book]').first().click(); await B.pg.waitForTimeout(500);
  ok(await nStrokes(B.pg) === nA2, 'B hat die Stunde offen (' + await nStrokes(B.pg) + ' Striche)');
  const delKey = await B.pg.evaluate(() => JSON.stringify(window.__hn.book().pages[0].s[0].p.slice(0, 6)));
  await A.ctx.setOffline(true);
  await stroke(A.pg, 180); await A.pg.waitForTimeout(900);
  const nA3 = await nStrokes(A.pg);
  await B.pg.evaluate(() => { window.__hn.book().pages[0].s.shift(); window.__hn.changed() });
  await stroke(B.pg, 240); await B.pg.evaluate(() => { const b = window.__hn.book(); b.pages.splice(1, 0, { id: 'neu' + Date.now(), tpl: 'karo', s: [] }); window.__hn.changed() }); await B.pg.waitForTimeout(900);
  const nB3 = await nStrokes(B.pg), pB = await B.pg.evaluate(() => window.__hn.book().pages.length);
  await B.pg.evaluate(() => window.__hn.sync()); await B.pg.waitForTimeout(300);
  await A.ctx.setOffline(false); await A.pg.waitForTimeout(3000);
  const sa = await A.pg.evaluate(() => ({ n: window.__hn.book().pages.reduce((a, p) => a + p.s.length, 0), pages: window.__hn.book().pages.length, titles: window.__hn.lib().books.map(b => b.title), first: JSON.stringify(window.__hn.book().pages[0].s.map(s => s.p.slice(0, 6))) }));
  const want = nB3 + (nA3 - nA2);
  ok(sa.n === want, 'A nach Zusammenführen: ' + sa.n + ' Striche (erwartet ' + want + ')');
  ok(sa.pages === pB, 'A hat die neue Seite von B: ' + sa.pages + '/' + pB);
  ok(!sa.titles.some(t => /Konflikt/.test(t)), 'keine Konflikt-Kopie: ' + sa.titles.join(' | '));
  ok(!sa.first.includes(delKey.slice(1, -1)), 'von B gelöschter Strich ist auch auf A weg');
  await B.pg.evaluate(() => window.__hn.sync()); await B.pg.waitForTimeout(500);
  const sb = await B.pg.evaluate(() => ({ n: window.__hn.book().pages.reduce((a, p) => a + p.s.length, 0), pages: window.__hn.book().pages.length }));
  ok(sb.n === want && sb.pages === pB, 'B hat danach denselben Stand: ' + sb.n + ' Striche, ' + sb.pages + ' Seiten');
  ok(await badge(A.pg) === 'ok' && await badge(B.pg) === 'ok', 'beide Symbole grün');

  // Änderung auf B kommt ohne Zutun auf A an (Beobachter)
  await stroke(B.pg, 300); await B.pg.waitForTimeout(900); await B.pg.evaluate(() => window.__hn.sync()); await B.pg.waitForTimeout(300);
  const nB4 = await nStrokes(B.pg); await A.pg.waitForTimeout(3500);
  ok(await nStrokes(A.pg) === nB4, 'A übernimmt Bs neuen Strich von selbst: ' + await nStrokes(A.pg) + '/' + nB4);

  await A.pg.click('#cloudB'); await A.pg.waitForTimeout(300);
  ok(/Cloud: Testwolke/.test(await A.pg.locator('#dlg.on h3').textContent().catch(() => '')), 'Tippen aufs Symbol öffnet den Cloud-Dialog');
  await A.pg.click('#dlg [data-d=no]');
  await A.pg.screenshot({ path: '/home/claude/t/a.png' });
  await browser.close(); srv.close();
  console.log(fails ? fails + ' Fehler' : 'Alles ok'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

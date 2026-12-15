// Dropbox-Anbindung gegen eine nachgebaute Dropbox-API (zwei Geräte, Long-Poll).
// Aufruf: node tests/dropbox.test.js <Repo-Ordner>
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = process.argv[2];
const srv = http.createServer((q, r) => {
  let p = decodeURIComponent(q.url.split('?')[0]); if (p === '/') p = '/index.html';
  const f = path.join(ROOT, p); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript' }[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(r);
});
const files = new Map(); let rv = 0, waiters = [], calls = [];
const changed = () => { const w = waiters; waiters = []; w.forEach(f => f()); };
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, Dropbox-API-Arg', 'Access-Control-Expose-Headers': 'Dropbox-API-Result' };
const json = (route, code, o) => route.fulfill({ status: code, headers: { ...CORS, 'Content-Type': 'application/json' }, body: JSON.stringify(o) });
async function api(route, name) {
  const q = route.request(), u = new URL(q.url());
  if (q.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...CORS, 'Access-Control-Allow-Methods': 'POST' } });
  const ep = u.pathname; calls.push(name + ep.replace('/2/files/', ':'));
  if (ep !== '/2/files/list_folder/longpoll' && q.headers()['authorization'] !== 'Bearer x') return json(route, 401, { error: 'auth' });
  const arg = q.headers()['dropbox-api-arg'] ? JSON.parse(q.headers()['dropbox-api-arg']) : JSON.parse(q.postData() || '{}');
  if (ep === '/2/files/download') { const f = files.get(arg.path); if (!f) return json(route, 409, { error_summary: 'path/not_found/' });
    return route.fulfill({ status: 200, headers: { ...CORS, 'Dropbox-API-Result': JSON.stringify({ rev: f.rev }) }, body: f.body }); }
  if (ep === '/2/files/upload') { const cur = files.get(arg.path), m = arg.mode;
    if ((m['.tag'] === 'add' && cur) || (m['.tag'] === 'update' && (!cur || cur.rev !== m.update))) return json(route, 409, { error_summary: 'path/conflict/' });
    const rev = 'r' + (++rv); files.set(arg.path, { body: q.postDataBuffer(), rev }); if (!arg.path.startsWith('/media/') && !arg.path.includes('/', 1)) changed(); else changed();
    return json(route, 200, { rev }); }
  if (ep === '/2/files/get_metadata') { const f = files.get(arg.path); return f ? json(route, 200, { rev: f.rev }) : json(route, 409, {}); }
  if (ep === '/2/files/delete_v2') { files.delete(arg.path); changed(); return json(route, 200, {}); }
  if (ep === '/2/files/list_folder/get_latest_cursor') return json(route, 200, { cursor: 'c' + rv });
  if (ep === '/2/files/list_folder/longpoll') { const seen = +arg.cursor.slice(1);
    if (rv > seen) return json(route, 200, { changes: true });
    await new Promise(r => { waiters.push(r); setTimeout(r, 8000); });
    return json(route, 200, { changes: rv > seen }); }
  return json(route, 404, {});
}
let fails = 0; const ok = (c, m) => { console.log((c ? 'OK   ' : 'FAIL ') + m); if (!c) fails++; };
async function device(browser, name) {
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 } });
  await ctx.route(/dropboxapi\.com/, r => api(r, name));
  const pg = await ctx.newPage(); pg.on('console', m => m.type() === 'warning' && console.log(name, m.text())); pg.on('pageerror', e => { console.log(name, 'PAGEERROR', e.message); fails++; });
  await pg.goto('http://localhost:8766/'); await pg.waitForTimeout(500);
  await pg.evaluate(() => new Promise(res => { const r = indexedDB.open('heftnotizen', 1); r.onsuccess = () => { const t = r.result.transaction('kv', 'readwrite');
    t.objectStore('kv').put({ prov: 'dropbox', wasIn: true, tok: { at: 'x', rt: 'y', exp: Date.now() + 864e5, rtAt: Date.now() }, base: null, media: {}, rev: null, last: 0 }, 'cloud'); t.oncomplete = res; }; }));
  await pg.reload(); await pg.waitForTimeout(1200);
  return { ctx, pg };
}
(async () => {
  await new Promise(r => srv.listen(8766, r));
  const browser = await chromium.launch();
  const A = await device(browser, 'A');
  ok(files.has('/lib.json'), 'A legt lib.json in Dropbox an');
  ok(await A.pg.evaluate(() => document.getElementById('cloudB').dataset.s) === 'ok', 'Symbol grün');
  // A legt eine Klasse und Stunde an
  await A.pg.click('[data-l=addClass]'); await A.pg.fill('#dlg input[type=text]', '8b'); await A.pg.click('#dlg [data-d=ok]'); await A.pg.waitForTimeout(200);
  await A.pg.click('[data-l=addBook]'); await A.pg.waitForTimeout(300); if (await A.pg.locator('#dlg.on').count()) await A.pg.click('#dlg [data-d=ok]');
  await A.pg.waitForTimeout(900); await A.pg.evaluate(() => window.__hn.sync()); await A.pg.waitForTimeout(400);
  ok([...files.keys()].some(k => k.startsWith('/books/')), 'Stunde als eigene Datei: ' + [...files.keys()].join(' '));
  const B = await device(browser, 'B');
  ok((await B.pg.evaluate(() => window.__hn.lib().books.length)) === 1, 'B lädt die Stunde');
  ok(calls.some(c => c.endsWith('longpoll')), 'Long-Poll läuft');
  // B benennt die Stunde um -> A merkt es per Long-Poll
  await B.pg.evaluate(() => { const m = window.__hn.lib().books[0]; m.title = 'Umbenannt'; m.modified = Date.now(); });
  await B.pg.evaluate(() => window.__hn.sync()); const t0 = Date.now();
  let got = false; while (Date.now() - t0 < 6000) { if ((await A.pg.evaluate(() => window.__hn.lib().books[0].title)) === 'Umbenannt') { got = true; break; } await A.pg.waitForTimeout(200); }
  ok(got, 'A übernimmt die Änderung per Long-Poll in ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s');
  await A.pg.waitForTimeout(1500); const c0 = calls.length; await A.pg.waitForTimeout(4000);
  ok(calls.length - c0 <= 2, 'in Ruhe keine Anfragen-Flut: ' + (calls.length - c0) + ' Anfragen in 4 s');
  await browser.close(); srv.close();
  console.log(fails ? fails + ' Fehler' : 'Alles ok'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

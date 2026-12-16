// GoodNotes-Export: schreibt eine Stunde als .goodnotes-Datei (GoodNotes 6, Schema 24).
// Aufbau nach github.com/Taylor-Nilsen/goodnotes-codec (MIT, Document.new / add_attachment /
// new_stroke / new_image), nach JavaScript übertragen. Das Format ist nicht offiziell dokumentiert.
// build() nimmt Seiten in mm und gibt einen Blob zurück.
(function () {
'use strict';
const te = new TextEncoder();
const SCHEMA = 24, DJB2_EMPTY = 5381;
const U = 72 / 25.4 * 11 / 6;                 // GoodNotes-Seiteneinheiten pro mm
const PSTROKE = 'vuA(v)A(S(uu))A(S(uuuu))vA(f)';

// ---------- Protobuf schreiben: Nachricht = [[feld, typ, wert], ...] ----------
const VARINT = 0, I64 = 1, LEN = 2, I32 = 5;
function varint(out, n) {
  let v = BigInt(n);
  while (v > 127n) { out.push(Number(v & 127n) | 128); v >>= 7n; }
  out.push(Number(v));
}
function enc(msg) {
  const out = [];
  for (const [f, wt, v] of msg) {
    varint(out, f * 8 + wt);
    if (wt === VARINT) varint(out, v);
    else if (wt === I64) { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v, true); out.push(...b); }
    else if (wt === I32) { const b = new Uint8Array(4); new DataView(b.buffer).setFloat32(0, v, true); out.push(...b); }
    else { const b = v instanceof Uint8Array ? v : Array.isArray(v) ? enc(v) : te.encode(v); varint(out, b.length); for (let i = 0; i < b.length; i++) out.push(b[i]); }
  }
  return Uint8Array.from(out);
}
function delimited(msgs) {
  const parts = msgs.map(m => { const b = enc(m), h = []; varint(h, b.length); return [Uint8Array.from(h), b]; }).flat();
  return concat(parts);
}
function concat(parts) { let n = 0; for (const p of parts) n += p.length; const o = new Uint8Array(n); let i = 0; for (const p of parts) { o.set(p, i); i += p.length; } return o; }

// ---------- Hilfen wie im Codec ----------
const uuid = () => crypto.randomUUID().toUpperCase();
function uuidPlus(u, n = 1) {
  const h = ((BigInt('0x' + u.replace(/-/g, '')) + BigInt(n)) % (1n << 128n)).toString(16).padStart(32, '0').toUpperCase();
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
const rnd32 = () => crypto.getRandomValues(new Uint32Array(1))[0];
const rnd63 = () => { const a = crypto.getRandomValues(new Uint32Array(2)); return ((BigInt(a[0] & 0x7fffffff) << 32n) | BigInt(a[1])) || 1n; };
const stamp = (counter = 1) => [...(counter ? [[1, VARINT, counter]] : []), [2, VARINT, rnd32()]];
function lww(value, counter = 0) {
  const m = [];
  if (typeof value === 'string' || value instanceof Uint8Array || Array.isArray(value)) m.push([1, LEN, value]);
  else if (value === true) m.push([1, VARINT, 1]);
  else if (typeof value === 'number' && value) m.push([1, VARINT, value]);
  m.push([2, LEN, stamp(counter)]);
  return m;
}
const color = rgba => rgba.map((c, i) => c ? [i + 1, I32, c] : null).filter(Boolean);
const point = (x, y) => [...(x ? [[1, I32, x]] : []), ...(y ? [[2, I32, y]] : [])];
const set = (m, f, wt, v) => { const i = m.findIndex(e => e[0] === f); if (i >= 0) m[i] = [f, wt, v]; else m.push([f, wt, v]); };
const sorted = m => m.sort((a, b) => a[0] - b[0]);

// Apple-LZ4-Rahmen (bv41) mit reinen Literalen: gültig und einfach
function bv41(body) {
  const parts = [];
  for (let i = 0; i < Math.max(body.length, 1); i += 32768) {
    const chunk = body.subarray(i, i + 32768), n = chunk.length, head = [];
    if (n < 15) head.push(n << 4); else { head.push(0xf0); let r = n - 15; while (r >= 255) { head.push(255); r -= 255; } head.push(r); }
    const payload = concat([Uint8Array.from(head), chunk]), h = new Uint8Array(12), dv = new DataView(h.buffer);
    h.set(te.encode('bv41')); dv.setUint32(4, n, true); dv.setUint32(8, payload.length, true);
    parts.push(h, payload);
  }
  parts.push(te.encode('bv4$'));
  return concat(parts);
}
// tpl-Körper eines Kugelschreiber-Strichs: M- und Q-Befehle
function pstroke(th, cmds) {
  const kinds = [], moves = [], quads = [];
  for (const c of cmds) { if (c[0] === 'M') { kinds.push(0); moves.push(c[1], c[2]); } else { kinds.push(1); quads.push(c[1], c[2], c[3], c[4]); } }
  const schema = te.encode(PSTROKE + '\0'), n = 2 + 4 + 4 + kinds.length * 2 + 4 + moves.length * 4 + 4 + quads.length * 4 + 2 + 4;
  const b = new Uint8Array(8 + schema.length + n), dv = new DataView(b.buffer); let p = 0;
  b.set(te.encode('tpl\0')); dv.setUint32(4, b.length, true); b.set(schema, 8); p = 8 + schema.length;
  dv.setUint16(p, 2, true); p += 2; dv.setFloat32(p, th, true); p += 4;
  dv.setUint32(p, kinds.length, true); p += 4; for (const k of kinds) { dv.setUint16(p, k, true); p += 2; }
  dv.setUint32(p, moves.length / 2, true); p += 4; for (const v of moves) { dv.setFloat32(p, v, true); p += 4; }
  dv.setUint32(p, quads.length / 4, true); p += 4; for (const v of quads) { dv.setFloat32(p, v, true); p += 4; }
  dv.setUint16(p, 1, true); p += 2; dv.setUint32(p, 0, true);
  return b;
}
// Punkte vereinfachen (Ramer-Douglas-Peucker), damit die Datei klein bleibt
function simplify(p, tol) {
  const n = p.length / 2; if (n < 3) return p;
  const keep = new Uint8Array(n); keep[0] = keep[n - 1] = 1; const st = [[0, n - 1]];
  while (st.length) {
    const [a, b] = st.pop(); let md = 0, mi = -1;
    const ax = p[2 * a], ay = p[2 * a + 1], dx = p[2 * b] - ax, dy = p[2 * b + 1] - ay, L = Math.hypot(dx, dy) || 1e-9;
    for (let i = a + 1; i < b; i++) { const d = Math.abs((p[2 * i] - ax) * dy - (p[2 * i + 1] - ay) * dx) / L; if (d > md) { md = d; mi = i; } }
    if (md > tol) { keep[mi] = 1; st.push([a, mi], [mi, b]); }
  }
  const o = []; for (let i = 0; i < n; i++) if (keep[i]) o.push(p[2 * i], p[2 * i + 1]);
  return o;
}
// Glatter Pfad: Quad-Kurven mit den Punkten als Kontrollpunkten, Enden in den Mittelpunkten
function smoothCmds(p) {
  const n = p.length / 2, c = [['M', p[0], p[1]]];
  if (n === 1) { c.push(['Q', p[0], p[1], p[0] + .01, p[1]]); return c; }
  if (n === 2) { c.push(['Q', (p[0] + p[2]) / 2, (p[1] + p[3]) / 2, p[2], p[3]]); return c; }
  let x = p[0], y = p[1];
  for (let i = 1; i < n - 1; i++) {
    const mx = (p[2 * i] + p[2 * i + 2]) / 2, my = (p[2 * i + 1] + p[2 * i + 3]) / 2;
    if (i === 1) { c.push(['Q', (x + p[2]) / 2, (y + p[3]) / 2, p[2], p[3]]); x = p[2]; y = p[3]; c.push(['Q', (x + mx) / 2, (y + my) / 2, mx, my]); }
    else c.push(['Q', p[2 * i], p[2 * i + 1], mx, my]);
    x = mx; y = my;
  }
  c.push(['Q', (x + p[2 * n - 2]) / 2, (y + p[2 * n - 1]) / 2, p[2 * n - 2], p[2 * n - 1]]);
  return c;
}

// Seitenreihenfolge: Bruchindex-Schlüssel, als ASCII verglichen; nächster Schlüssel wie key_between(a, None) im Codec
const KEYS = '!-0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz~';
function keyAfter(a) {
  const d = [...a].map(c => Math.max(0, KEYS.indexOf(c)));
  for (let i = d.length - 1; i >= 0; i--) if (d[i] < KEYS.length - 1) return d.slice(0, i).map(k => KEYS[k]).join('') + KEYS[d[i] + 1] + KEYS[1].repeat(d.length - i - 1);
  return a + KEYS[KEYS.length >> 1];
}

// ---------- ZIP schreiben (deflate über CompressionStream) ----------
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
async function deflate(b) { return new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()); }
async function zip(files) { // [[name, Uint8Array]]
  const parts = [], cd = []; let off = 0;
  const d = new Date(), dt = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)), dd = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate());
  for (const [name, data] of files) {
    const nm = te.encode(name), comp = await deflate(data), crc = crc32(data);
    const h = new Uint8Array(30), v = new DataView(h.buffer);
    v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0x0800, true); v.setUint16(8, 8, true); v.setUint16(10, dt, true); v.setUint16(12, dd, true);
    v.setUint32(14, crc, true); v.setUint32(18, comp.length, true); v.setUint32(22, data.length, true); v.setUint16(26, nm.length, true);
    const c = new Uint8Array(46), w = new DataView(c.buffer);
    w.setUint32(0, 0x02014b50, true); w.setUint16(4, 20, true); w.setUint16(6, 20, true); w.setUint16(8, 0x0800, true); w.setUint16(10, 8, true); w.setUint16(12, dt, true); w.setUint16(14, dd, true);
    w.setUint32(16, crc, true); w.setUint32(20, comp.length, true); w.setUint32(24, data.length, true); w.setUint16(28, nm.length, true); w.setUint32(42, off, true);
    parts.push(h, nm, comp); cd.push(c, nm); off += 30 + nm.length + comp.length;
  }
  const cdb = concat(cd), e = new Uint8Array(22), v = new DataView(e.buffer);
  v.setUint32(0, 0x06054b50, true); v.setUint16(8, files.length, true); v.setUint16(10, files.length, true); v.setUint32(12, cdb.length, true); v.setUint32(16, off, true);
  return new Blob([...parts, cdb, e], { type: 'application/octet-stream' });
}

// ---------- Dokument ----------
// o: {title, bgPdf: Uint8Array (eine PDF-Seite je Heftseite), pages: [{w, h (mm), strokes: [{c:'#rrggbb', w (mm), hl, p:[x,y,…] mm}],
//      images: [{data: Uint8Array, cx, cy, w, h (mm), r}]}]}
async function build(o) {
  const device = rnd63(), now = Date.now(), did = uuid(), events = [], files = new Map();
  const idxNotes = [], idxAtt = [];
  let seq = 0, lamport = now;
  const tail = (body, vf = 15) => { set(body, 10, I64, now); set(body, 11, LEN, uuid()); set(body, 12, LEN, new Uint8Array(0)); set(body, 13, VARINT, device); set(body, 14, VARINT, lamport++); set(body, vf, VARINT, SCHEMA); return body; };
  const event = (kind, target, body, vf = 15) => { set(body, 10, I64, now); set(body, 11, LEN, uuid()); set(body, 13, VARINT, device); set(body, 14, VARINT, lamport++); set(body, vf, VARINT, SCHEMA); events.push([[1, LEN, target], [kind, LEN, body]]); };
  const pdfPages = d => { const s = new TextDecoder('latin1').decode(d); return (s.match(/\/Type\s*\/Page(?![s\w])/g) || []).length || 1; };
  function attachment(data) { // Datei, Index und Ereignis 6, wie GoodNotes es verlangt
    const aid = uuid(), pdf = data[0] === 0x25 && data[1] === 0x50 && data[2] === 0x44 && data[3] === 0x46;
    files.set('attachments/' + aid, data); idxAtt.push([[1, LEN, aid], [2, LEN, 'attachments/' + aid]]);
    const body = [[1, LEN, aid], [2, LEN, aid], [5, VARINT, data.length], [6, LEN, did], [10, I64, now], [11, LEN, uuid()],
      [12, LEN, pdf ? [[1, VARINT, 1], [2, VARINT, pdfPages(data)]] : new Uint8Array(0)], [14, VARINT, device], [15, VARINT, lamport++], [16, VARINT, SCHEMA]];
    events.push([[1, LEN, aid], [6, LEN, body]]);
    if (pdf) event(105, aid, [[2, LEN, did], [3, LEN, aid]]);
    return aid;
  }
  function notesEvents(nid, version) {
    event(105, nid, [[1, VARINT, 1], [2, LEN, did], [4, LEN, nid], ...(version ? [[5, VARINT, version]] : []), [6, LEN, 'auto']]);
    events.push([[1, LEN, nid], [104, LEN, [[1, LEN, did], [2, LEN, nid], [10, I64, now], [11, LEN, uuid()], ...(version ? [[12, VARINT, version]] : []),
      [13, LEN, 'auto'], [14, VARINT, 1], [15, LEN, uuid()], [17, VARINT, device], [18, VARINT, lamport++], [19, VARINT, SCHEMA]]]]);
    const upd = [[1, LEN, nid]]; event(102, nid, upd); upd.push([16, LEN, did]);
  }
  const meta = (id, st, att) => [[1, LEN, id], [2, LEN, st], ...(att ? [[4, LEN, att]] : []), [8, VARINT, device], [9, VARINT, ++seq], [14, VARINT, DJB2_EMPTY], [16, VARINT, SCHEMA]];

  // Dokument-Ereignis (30)
  const folder = uuid(), p0 = o.pages[0];
  const created = [[1, LEN, did], [2, LEN, lww(o.title, 1)], [3, LEN, lww(folder, 1)], [6, LEN, lww(p0.w <= p0.h ? 'P' : 'L', 1)], [7, LEN, lww(folder, 1)], [9, LEN, 'auto']];
  tail(created, 20); created.splice(created.findIndex(e => e[0] === 12), 1);
  created.push([17, LEN, new Uint8Array(0)], [18, LEN, new Uint8Array(0)], [19, LEN, [[2, LEN, stamp(1)]]]);
  events.push([[1, LEN, did], [30, LEN, sorted(created)]]);

  const bgAid = attachment(o.bgPdf);
  let key = '40', firstPid = null;
  for (let i = 0; i < o.pages.length; i++) {
    const pg = o.pages[i], W = pg.w * U, H = pg.h * U, tid = uuid(), pid = uuid(), nid = uuidPlus(pid);
    firstPid = firstPid || pid;
    // Papier (2): Hintergrund = Seite i+1 der Hintergrund-PDF
    const std = [455.04 * 11 / 6, 588.45 * 11 / 6], mx = 44 * W / std[0], my = 58.6667 * H / std[1];
    const area = [[1, LEN, [[1, LEN, point(mx, my)], [2, LEN, point(W - 2 * mx, H - 2 * my)]]], [2, I32, 28.416668], [3, I32, 0.9166667], [5, VARINT, 1]];
    events.push([[1, LEN, tid], [2, LEN, [[1, LEN, did], [2, LEN, tid], [4, LEN, bgAid], [5, VARINT, i + 1], [6, VARINT, 1], [7, I64, 29.33333396911621], [8, LEN, point(W, H)],
      [10, I64, now], [11, LEN, uuid()], [12, LEN, [[1, I64, 29.33333396911621], [2, LEN, stamp(1)]]], [13, LEN, lww(true, 1)], [15, VARINT, device], [16, VARINT, lamport++],
      [17, LEN, lww(1, 1)], [18, LEN, area], [19, LEN, [[2, LEN, stamp(1)]]], [21, VARINT, SCHEMA]]]]);
    // Seite (54)
    const pe = [[1, LEN, did], [2, LEN, pid], [3, LEN, lww(tid, 1)], [4, LEN, lww(key, 1)]]; tail(pe);
    pe.push([17, LEN, [[1, LEN, [[2, LEN, [[1, LEN, color([0.8667, 0.8667, 0.8667, 1])], [2, LEN, color([1, 1, 1, 1])]]]]], [2, LEN, stamp(1)]]]);
    events.push([[1, LEN, pid], [54, LEN, pe]]);
    key = keyAfter(key);
    idxNotes.push([[1, LEN, nid], [2, LEN, 'notes/' + nid]]);
    notesEvents(nid, 0);
    // Elemente: Bilder, dann Striche
    const recs = [];
    for (const im of pg.images || []) {
      const aid = attachment(im.data), iid = uuid(), st = stamp(6), w = im.w * U, h = im.h * U, cx = im.cx * U, cy = im.cy * U, a = im.r || 0;
      const bw = Math.abs(w * Math.cos(a)) + Math.abs(h * Math.sin(a)), bh = Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a));
      const fmt = im.data[0] === 0x89 ? 0 : im.data[0] === 0x25 ? 3 : 1;
      const b = [[1, LEN, iid], [2, LEN, [[1, LEN, point(cx - bw / 2, cy - bh / 2)], [2, LEN, point(bw, bh)]]], [3, LEN, [[1, LEN, point(cx, cy)], [2, LEN, point(w, h)], ...(a ? [[3, I32, a]] : [])]],
        [4, LEN, aid], [5, LEN, [[1, LEN, stamp()]]], ...(fmt ? [[6, VARINT, fmt]] : []), [15, LEN, st], [18, VARINT, SCHEMA]];
      recs.push(meta(iid, st, aid), [[1, LEN, b]]);
    }
    for (const s of pg.strokes) {
      const pts = []; for (let k = 0; k < s.p.length; k++) pts.push(s.p[k] * U);
      const cmds = smoothCmds(simplify(pts, .25)), sid = uuid(), st = stamp();
      const rgb = [1, 3, 5].map(k => parseInt(s.c.slice(k, k + 2), 16) / 255 || 0);
      const b = [[1, LEN, sid], [2, LEN, bv41(pstroke(Math.max(.3, s.w * U), cmds))], [4, LEN, color([...rgb, s.hl ? .5 : 1])], ...(s.hl ? [[5, VARINT, 1]] : []),
        [6, LEN, new Uint8Array(0)], [7, LEN, [[1, LEN, stamp()]]], [9, LEN, new Uint8Array(0)], [15, LEN, st], [20, LEN, new Uint8Array(0)], [21, VARINT, SCHEMA]];
      recs.push(meta(sid, st), [[7, LEN, b]]);
    }
    files.set('notes/' + nid, delimited(recs));
    if (recs.length) notesEvents(nid, rnd63());
  }
  // zuletzt geöffnete Seite (10)
  const cur = [[1, LEN, did], [2, LEN, firstPid], [3, LEN, 'PagingViewServiceUpdater:' + uuid()]]; tail(cur);
  events.push([[1, LEN, did], [10, LEN, cur]]);

  const out = [['schema.pb', enc([[1, VARINT, SCHEMA]])], ['document.info.pb', new Uint8Array(0)], ['index.notes.pb', delimited(idxNotes)],
    ['index.attachments.pb', delimited(idxAtt)], ['index.events.pb', delimited(events)]];
  for (const [n, d] of files) out.push([n, d]);
  return zip(out);
}

window.GNExport = { build };
})();

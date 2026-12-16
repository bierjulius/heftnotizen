// GoodNotes-Import: liest ein .goodnotes-Notizbuch (GoodNotes 6, Schema 24) direkt im Browser.
// Das Format ist nicht offiziell dokumentiert; Aufbau nach eigener Analyse und den Notizen von
// github.com/Taylor-Nilsen/goodnotes-codec (MIT). parse() liefert GoodNotes-Koordinaten (pt, oben links),
// toHeft() wandelt in Heftseiten der App um (Striche bleiben einzeln bearbeitbar).
(function () {
'use strict';
const td = new TextDecoder();

// ---------- ZIP ----------
async function openZip(blob) {
  const tailLen = Math.min(blob.size, 65557);
  const tail = new Uint8Array(await blob.slice(blob.size - tailLen).arrayBuffer());
  let e = -1;
  for (let i = tail.length - 22; i >= 0; i--) if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 5 && tail[i + 3] === 6) { e = i; break; }
  if (e < 0) throw new Error('Keine ZIP-Datei');
  const dv = new DataView(tail.buffer, e);
  const n = dv.getUint16(10, true), cdSize = dv.getUint32(12, true), cdOff = dv.getUint32(16, true);
  const cd = new Uint8Array(await blob.slice(cdOff, cdOff + cdSize).arrayBuffer());
  const cv = new DataView(cd.buffer), files = new Map();
  for (let i = 0, k = 0; k < n; k++) {
    const method = cv.getUint16(i + 10, true), csize = cv.getUint32(i + 20, true), usize = cv.getUint32(i + 24, true);
    const nl = cv.getUint16(i + 28, true), xl = cv.getUint16(i + 30, true), cl = cv.getUint16(i + 32, true), off = cv.getUint32(i + 42, true);
    files.set(td.decode(cd.subarray(i + 46, i + 46 + nl)), { method, csize, usize, off });
    i += 46 + nl + xl + cl;
  }
  async function get(name) {
    const f = files.get(name); if (!f) return null;
    const h = new DataView(await blob.slice(f.off, f.off + 30).arrayBuffer());
    const start = f.off + 30 + h.getUint16(26, true) + h.getUint16(28, true);
    const raw = blob.slice(start, start + f.csize);
    if (f.method === 0) return new Uint8Array(await raw.arrayBuffer());
    if (f.method !== 8) throw new Error('ZIP-Methode ' + f.method);
    const s = raw.stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(s).arrayBuffer());
  }
  return { files, get };
}

// ---------- Protobuf ----------
function varint(b, p) {
  let r = 0, m = 1, c;
  do { c = b[p.i++]; r += (c & 127) * m; m *= 128; } while (c & 128);
  return r; // > 2^53 ungenau, für uns egal
}
function fields(b) { // -> Map feld -> [werte]
  const p = { i: 0 }, out = new Map();
  while (p.i < b.length) {
    const k = varint(b, p), f = Math.floor(k / 8), wt = k & 7; let v;
    if (wt === 0) v = varint(b, p);
    else if (wt === 2) { const n = varint(b, p); v = b.subarray(p.i, p.i + n); p.i += n; }
    else if (wt === 5) { v = new DataView(b.buffer, b.byteOffset + p.i, 4).getFloat32(0, true); p.i += 4; }
    else if (wt === 1) { v = new DataView(b.buffer, b.byteOffset + p.i, 8).getFloat64(0, true); p.i += 8; }
    else throw new Error('wiretype ' + wt);
    if (!out.has(f)) out.set(f, []);
    out.get(f).push(v);
  }
  return out;
}
const one = (m, f) => m && m.has(f) ? m.get(f)[m.get(f).length - 1] : undefined;
const str = v => v ? td.decode(v) : '';
const sub = (m, f) => { const v = one(m, f); return v && v.length !== undefined ? fields(v) : null; };
function records(b) { const p = { i: 0 }, out = []; while (p.i < b.length) { const n = varint(b, p); out.push(b.subarray(p.i, p.i + n)); p.i += n; } return out; }
const xy = m => m ? [one(m, 1) || 0, one(m, 2) || 0] : [0, 0];

// ---------- Apple-LZ4 (bv41) ----------
function lz4(src, size) {
  const dst = new Uint8Array(size); let i = 0, o = 0;
  while (i < src.length) {
    const t = src[i++]; let l = t >> 4;
    if (l === 15) { let c; do { c = src[i++]; l += c; } while (c === 255); }
    dst.set(src.subarray(i, i + l), o); i += l; o += l;
    if (i >= src.length) break;
    const off = src[i] | src[i + 1] << 8; i += 2;
    let m = t & 15; if (m === 15) { let c; do { c = src[i++]; m += c; } while (c === 255); }
    m += 4; for (let k = 0; k < m; k++, o++) dst[o] = dst[o - off];
  }
  return dst.subarray(0, o);
}
function bv41(b) {
  const parts = []; let i = 0, tot = 0; const dv = new DataView(b.buffer, b.byteOffset, b.length);
  while (i < b.length) {
    const tag = td.decode(b.subarray(i, i + 4));
    if (tag === 'bv4$') break;
    if (tag === 'bv41') { const raw = dv.getUint32(i + 4, true), ps = dv.getUint32(i + 8, true); parts.push(lz4(b.subarray(i + 12, i + 12 + ps), raw)); i += 12 + ps; }
    else if (tag === 'bv4-') { const raw = dv.getUint32(i + 4, true); parts.push(b.subarray(i + 8, i + 8 + raw)); i += 8 + raw; }
    else throw new Error('bv41: ' + tag);
    tot += parts[parts.length - 1].length;
  }
  const out = new Uint8Array(tot); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// ---------- tpl (Troy Hanson) ----------
function tpl(d) {
  if (td.decode(d.subarray(0, 3)) !== 'tpl') throw new Error('kein tpl');
  let e = 8; while (d[e]) e++;
  const fmt = td.decode(d.subarray(8, e)), dv = new DataView(d.buffer, d.byteOffset, d.length);
  let pos = e + 1, fi = 0;
  function parse() { // fmt -> Baum
    const out = [];
    while (fi < fmt.length) {
      const c = fmt[fi];
      if (c === 'A' || c === 'S') { fi += 2; out.push({ k: c, s: parse() }); }
      else if (c === ')') { fi++; return out; }
      else { out.push(c); fi++; }
    }
    return out;
  }
  function read(items) {
    const vals = [];
    for (const it of items) {
      if (typeof it === 'object') {
        if (it.k === 'A') { const n = dv.getUint32(pos, true); pos += 4; const a = []; for (let j = 0; j < n; j++) { const v = read(it.s); a.push(v.length > 1 ? v : v[0]); } vals.push(a); }
        else vals.push(read(it.s));
      } else if (it === 'v') { vals.push(dv.getUint16(pos, true)); pos += 2; }
      else if (it === 'u') { vals.push(dv.getFloat32(pos, true)); pos += 4; } // GoodNotes legt Floats als 'u' ab
      else if (it === 'f') { vals.push(dv.getFloat64(pos, true)); pos += 8; }
      else throw new Error('tpl-Typ ' + it);
    }
    return vals;
  }
  return { fmt, v: read(parse()) };
}

// ---------- Geometrie ----------
function quad(out, x0, y0, cx, cy, x1, y1) {
  const n = Math.max(2, Math.ceil(Math.hypot(cx - x0, cy - y0) + Math.hypot(x1 - cx, y1 - cy)) / 2 | 0);
  for (let k = 1; k <= n; k++) { const t = k / n, u = 1 - t; out.push(u * u * x0 + 2 * u * t * cx + t * t * x1, u * u * y0 + 2 * u * t * cy + t * t * y1); }
}
function ellipse(c, r, a) {
  const out = [], n = Math.max(24, Math.ceil((r[0] + r[1]) / 2)), ca = Math.cos(a), sa = Math.sin(a);
  for (let k = 0; k <= n; k++) { const t = k / n * 2 * Math.PI, x = r[0] * Math.cos(t), y = r[1] * Math.sin(t); out.push(c[0] + x * ca - y * sa, c[1] + x * sa + y * ca); }
  return out;
}
function shapePts(sh) { // Formwerkzeug-Striche (ohne eigene Geometrie, nur Beschreibung)
  if (sh.has(1)) { const p = []; for (const q of sh.get(1)[0] ? fields(sh.get(1)[0]).get(1) || [] : []) p.push(...xy(fields(q))); return [p]; } // Linienzug
  if (sh.has(2)) { // Bogen durch Anfang, Mitte und Ende: Parabelstück, das bei t = 1/2 durch den mittleren Punkt geht
    const m = sub(sh, 2), a = xy(sub(m, 1)), b = xy(sub(m, 2)), c = xy(sub(m, 3)), p = [a[0], a[1]];
    quad(p, a[0], a[1], 2 * b[0] - (a[0] + c[0]) / 2, 2 * b[1] - (a[1] + c[1]) / 2, c[0], c[1]); return [p]; }
  if (sh.has(3)) { const m = sub(sh, 3), c = xy(sub(m, 1)), d = xy(sub(m, 2)), x0 = c[0] - d[0] / 2, y0 = c[1] - d[1] / 2, x1 = x0 + d[0], y1 = y0 + d[1]; // Rechteck: Mitte, Größe
    return [[x0, y0, x1, y0, x1, y1, x0, y1, x0, y0]]; }
  if (sh.has(4)) { const m = sub(sh, 4); return [ellipse(xy(sub(m, 1)), xy(sub(m, 2)), one(m, 3) || 0)]; } // Ellipse: Mitte, Halbachsen, Drehung
  return [];
}
function strokeGeom(g) { // -> {paths:[[x,y,..]], w}
  const { fmt, v } = tpl(g);
  if (fmt === 'vuA(v)A(S(uu))A(S(uuuu))vA(f)') { // Kugelschreiber: Quad-Béziers, konstante Breite
    const [, w, types, pts, quads] = v, paths = []; let cur = null, pi = 0, qi = 0, x = 0, y = 0;
    for (const t of types) {
      if (t === 0) { [x, y] = pts[pi++]; cur = [x, y]; paths.push(cur); }
      else if (t === 1) { const q = quads[qi++]; quad(cur, x, y, q[0], q[1], q[2], q[3]); x = q[2]; y = q[3]; }
      else if (t === 2) { [x, y] = pts[pi++]; cur.push(x, y); }
    }
    return { paths, w };
  }
  if (fmt === 'vuA(v)A(u)A(u)A(v)A(v)A(u)A(u)A(u)A(u)A(v)') { // Füller/Pinsel: Mittellinie, Breite je Punkt
    // Typ 0 moveTo(x,y) · 1 quad(cx,cy,x,y) · 2 Punkt(x,y,w) · 3 quad(cx,cy,x,y,w0,w1)
    const types = v[2], p3 = v[3], p6 = v[4], paths = []; let cur = null, i3 = 0, i6 = 0, x = 0, y = 0, ws = 0, wn = 0, bad = false;
    for (const t of types) {
      if (t === 0 || t === 2) { x = p3[i3]; y = p3[i3 + 1]; i3 += 2; if (t === 2) { ws += p3[i3++]; wn++; }
        if (!cur || t === 0) { cur = [x, y]; paths.push(cur); } else cur.push(x, y); }
      else if (t === 1 || t === 3) { const q = p6.slice(i6, i6 + 4); i6 += 4; if (t === 3) { ws += p6[i6] + p6[i6 + 1]; wn += 2; i6 += 2; }
        if (!cur) { cur = [x, y]; paths.push(cur); } quad(cur, x, y, q[0], q[1], q[2], q[3]); x = q[2]; y = q[3]; }
      else bad = true;
    }
    return { paths, w: wn ? ws / wn : 1.5, unknown: bad };
  }
  return { paths: [], w: 1, unknown: fmt };
}
const col = m => { const c = m ? [1, 2, 3, 4].map(k => one(m, k) || 0) : [0, 0, 0, 1]; return { rgb: '#' + c.slice(0, 3).map(x => Math.round(x * 255).toString(16).padStart(2, '0')).join(''), a: c[3] }; };

// ---------- Dokument ----------
async function parse(blob) {
  const z = await openZip(blob), stats = { strokes: 0, deleted: 0, shapes: 0, brush: 0, highlight: 0, images: 0, text: 0, unknown: 0 };
  const attPath = new Map();
  const ai = await z.get('index.attachments.pb');
  if (ai) for (const r of records(ai)) { const m = fields(r); attPath.set(str(one(m, 1)), str(one(m, 2))); }
  const papers = new Map(), pages = new Map();
  for (const r of records(await z.get('index.events.pb'))) {
    const m = fields(r);
    if (m.has(2)) { const e = sub(m, 2), id = str(one(e, 2)); const s = xy(sub(e, 8)); papers.set(id, { att: str(one(e, 4)), pdfPage: one(e, 5) || 1, w: s[0], h: s[1] }); }
    if (m.has(54)) { const e = sub(m, 54), id = str(one(e, 2)), old = pages.get(id) || {}; const p = sub(e, 3), k = sub(e, 4);
      pages.set(id, { paper: p ? str(one(p, 1)) : old.paper, key: k ? str(one(k, 1)) : old.key, t: old.t || one(e, 10) || 0 }); }
  }
  // Striche einer Seite liegen in notes/<Seiten-ID + 1> (128-Bit-Zahl, mit Übertrag)
  const layerOf = id => { const h = ((BigInt('0x' + id.replace(/-/g, '')) + 1n) % (1n << 128n)).toString(16).padStart(32, '0').toUpperCase();
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`; };
  const out = [];
  const order = [...pages.entries()].sort((a, b) => (a[1].key < b[1].key ? -1 : a[1].key > b[1].key ? 1 : 0));
  for (const [id, pg] of order) {
    const paper = papers.get(pg.paper) || { w: 834.24, h: 1078.82 };
    const page = { id, t: pg.t, w: paper.w, h: paper.h, bg: paper.att ? { att: attPath.get(paper.att) || 'attachments/' + paper.att, page: paper.pdfPage } : null, strokes: [], images: [], texts: 0 };
    const nb = await z.get('notes/' + layerOf(id)) || await z.get('notes/' + id.slice(0, -1) + ((parseInt(id.slice(-1), 16) + 1) & 15).toString(16).toUpperCase());
    if (nb) {
      let deleted = new Set();
      for (const r of records(nb)) {
        const m = fields(r);
        if (m.has(16) && m.has(1) && one(m, 3) === 1) { deleted.add(str(one(m, 1))); continue; }
        if (m.has(16)) continue;
        if (m.has(7)) {
          const e = sub(m, 7); if (deleted.has(str(one(e, 1))) || one(e, 14) === 1) { stats.deleted++; continue; }
          const c = col(sub(e, 4)), hl = one(e, 5) === 1, off = xy(sub(e, 6)), sh0 = sub(e, 9), sh = sh0 && sh0.size ? sh0 : null;
          let geo;
          if (sh) { geo = { paths: shapePts(sh), w: one(sh, 15) || 2 }; stats.shapes++; }
          else { geo = strokeGeom(bv41(one(e, 2))); if (one(e, 3) === 4) stats.brush++; }
          if (geo.unknown) stats.unknown++;
          if (hl) stats.highlight++;
          for (const p of geo.paths) {
            if (off[0] || off[1]) for (let i = 0; i < p.length; i += 2) { p[i] += off[0]; p[i + 1] += off[1]; }
            if (p.length >= 2) { page.strokes.push({ c: c.rgb, a: c.a, hl, w: geo.w, p }); stats.strokes++; }
          }
        } else if (m.has(1) || m.has(9)) { // Bilder
          const e = sub(m, m.has(1) ? 1 : 9); if (deleted.has(str(one(e, 1)))) { stats.deleted++; continue; }
          const f = sub(e, 2), o = xy(sub(f, 1)), s = xy(sub(f, 2));
          const rb = sub(e, m.has(1) ? 3 : 4), rot = rb && m.has(1) ? (one(rb, 3) || 0) : 0;
          const att = str(one(e, m.has(1) ? 4 : 5));
          page.images.push({ att: attPath.get(att) || 'attachments/' + att, x: o[0], y: o[1], w: s[0], h: s[1], rot }); stats.images++;
        } else if (m.has(8)) { if (deleted.has(str(one(sub(m, 8), 1)))) continue; page.texts++; stats.text++; }
      }
    }
    out.push(page);
  }
  return { pages: out, stats, zip: z };
}

// ---------- Umwandlung in Heftseiten ----------
const sniff = b => b[0] === 0x25 && b[1] === 0x50 ? 'pdf' : b[0] === 0x89 && b[1] === 0x50 ? 'png' : b[0] === 0xff && b[1] === 0xd8 ? 'jpg' : 'other';
function resample(p, step) { // [x,y,...] -> [x,y,druck,...] mit höchstens step Abstand
  const r = [p[0], p[1], .5];
  for (let i = 2; i < p.length; i += 2) {
    const lx = r[r.length - 3], ly = r[r.length - 2], x = p[i], y = p[i + 1], n = Math.floor(Math.hypot(x - lx, y - ly) / step);
    for (let j = 1; j <= n; j++) { const t = j / (n + 1); r.push(lx + (x - lx) * t, ly + (y - ly) * t, .5); }
    r.push(x, y, .5);
  }
  if (r.length === 3) r.push(p[0] + .01, p[1], .5);
  return r;
}
async function toHeft(gn, o) { // o: {pdfjs, portraitW, landscapeW (Einheiten), progress(i,n)}
  const z = gn.zip, pdfs = new Map(), bgs = new Map(), out = [], st = { pages: 0, strokes: 0, images: 0, missing: 0, texts: 0 };
  async function pdf(path) {
    if (!pdfs.has(path)) { const b = await z.get(path); pdfs.set(path, b && sniff(b) === 'pdf' ? await o.pdfjs.getDocument({ data: b.slice() }).promise.catch(() => null) : null); }
    return pdfs.get(path);
  }
  async function renderPdf(doc, n, maxPx, type) {
    const p = await doc.getPage(Math.min(Math.max(1, n), doc.numPages)), v0 = p.getViewport({ scale: 1 }), v = p.getViewport({ scale: maxPx / Math.max(v0.width, v0.height) });
    const c = document.createElement('canvas'); c.width = Math.round(v.width); c.height = Math.round(v.height);
    const g = c.getContext('2d'); if (type !== 'image/png') { g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); }
    await p.render({ canvasContext: g, viewport: v }).promise; p.cleanup();
    return c.toDataURL(type, .85);
  }
  async function image(path) {
    const b = await z.get(path); if (!b) return null;
    const t = sniff(b);
    if (t === 'pdf') { const d = await pdf(path); return d ? renderPdf(d, 1, 1600, 'image/png') : null; }
    try {
      const bm = await createImageBitmap(new Blob([b])), sc = Math.min(1, 1600 / Math.max(bm.width, bm.height));
      const c = document.createElement('canvas'); c.width = Math.round(bm.width * sc); c.height = Math.round(bm.height * sc);
      const g = c.getContext('2d'); if (t !== 'png') { g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); }
      g.drawImage(bm, 0, 0, c.width, c.height); bm.close && bm.close();
      return c.toDataURL(t === 'png' ? 'image/png' : 'image/jpeg', .85);
    } catch (_) { return null; }
  }
  for (let i = 0; i < gn.pages.length; i++) {
    const P = gn.pages[i]; o.progress && o.progress(i + 1, gn.pages.length);
    const land = P.w > P.h, w = land ? o.landscapeW : o.portraitW, s = w / P.w, h = Math.round(P.h * s);
    const pg = { id: o.uid(), w, h, tpl: 'karo', s: [], _t: P.t }; // _t: Anlagezeitpunkt der Seite in GoodNotes (ms)
    if (P.bg) {
      const key = P.bg.att + '#' + P.bg.page;
      if (!bgs.has(key)) { const d = await pdf(P.bg.att); bgs.set(key, d ? await renderPdf(d, P.bg.page, land ? 2240 : 1600, 'image/jpeg').catch(() => null) : null); }
      const src = bgs.get(key); if (src) { pg.bg = { src, x: 0, y: 0, w, h }; pg.tpl = 'blank'; }
    }
    for (const m of P.images) {
      const src = await image(m.att); if (!src) { st.missing++; continue; }
      (pg.img || (pg.img = [])).push({ id: o.uid(), src, x: m.x * s, y: m.y * s, w: m.w * s, h: m.h * s, ...(m.rot ? { r: m.rot } : {}) }); st.images++;
    }
    for (const k of P.strokes) {
      const p = []; for (let j = 0; j < k.p.length; j++) p.push(k.p[j] * s);
      pg.s.push({ t: k.hl ? 'm' : 'p', c: k.c, w: Math.max(k.hl ? 2 : .6, k.w * s), p: resample(p, 1.5) }); st.strokes++;
    }
    st.texts += P.texts; st.pages++;
    out.push(pg);
  }
  for (const d of pdfs.values()) d && d.destroy && d.destroy();
  return { pages: out, stats: st };
}

window.GNImport = { parse, toHeft };
})();

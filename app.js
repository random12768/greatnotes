/* GreatNotes — offline PDF study editor. */
(() => {
'use strict';
const C = window.GreatNotesCommon;
const $ = (s, r = document) => r.querySelector(s);
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const k in attrs) {
    if (k === 'class') e.className = attrs[k];
    else if (k === 'style') e.style.cssText = attrs[k];
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), attrs[k]);
    else if (k === 'html') e.innerHTML = attrs[k];
    else e.setAttribute(k, attrs[k]);
  }
  for (const c of kids) if (c != null) e.append(c);
  return e;
};
const SVGNS = 'http://www.w3.org/2000/svg';
const sv = (tag, attrs = {}) => { const e = document.createElementNS(SVGNS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
const clone = (o) => JSON.parse(JSON.stringify(o));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ICON = (d) => `<svg class="i" viewBox="0 0 24 24">${d}</svg>`;

pdfjsLib.GlobalWorkerOptions.workerSrc = 'lib/pdf.worker.min.js';
const PDFOPTS = { cMapUrl: 'lib/cmaps/', cMapPacked: true, standardFontDataUrl: 'lib/standard_fonts/', isEvalSupported: false };

/* ---------------- storage ---------------- */
let db;
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('greatnotes', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('files'); r.result.createObjectStore('docs', { keyPath: 'id' }); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
const tx = (store, mode, fn) => new Promise((res, rej) => {
  const t = db.transaction(store, mode); const s = t.objectStore(store); let out;
  const r = fn(s); if (r) r.onsuccess = () => { out = r.result; };
  t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
});
const getDocs = () => tx('docs', 'readonly', s => s.getAll());
const putDoc = (d) => tx('docs', 'readwrite', s => s.put(d));
const getFile = (id) => tx('files', 'readonly', s => s.get(id));

/* ---------------- settings ---------------- */
const HLCOLORS = ['#ffe14d', '#7ee081', '#7cc4ff', '#ff8fc7', '#ffb35c', '#c3a3ff'];
const DEFAULT_LABELS = { '#ffe14d': 'Key fact', '#7ee081': 'Know cold', '#7cc4ff': 'Treatment', '#ff8fc7': 'Weak spot', '#ffb35c': 'Mnemonic', '#c3a3ff': 'Pathophys' };
const PENCOLORS = ['#111111', '#1e4fd8', '#d92b2b', '#1f9d55', '#7b3fe4', '#f08a24'];
let S = {
  pen: { color: '#111111', w: 1.6 }, hl: { color: '#ffe14d', w: 12, snap: true, straight: true },
  text: { color: '#111111', size: 11, bg: null }, shape: { kind: 'arrow', color: '#d92b2b', w: 1.6 },
  white: { color: '#ffffff' }, eraser: { hlOnly: false }, fingerDraw: false, night: false, sideTab: 'toc',
};
try { Object.assign(S, JSON.parse(localStorage.getItem('greatnotes.settings') || '{}')); } catch (e) {}
const saveSettings = () => { try { localStorage.setItem('greatnotes.settings', JSON.stringify(S)); } catch (e) {} };

/* ---------------- ui helpers ---------------- */
let toastT;
function toast(msg, ms = 2400) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toastT); if (ms) toastT = setTimeout(() => t.classList.add('hidden'), ms);
}
function modal(build) {
  return new Promise(res => {
    const m = el('div', { id: 'modal' }); const box = el('div', { class: 'box' }); m.append(box);
    const close = (v) => { m.remove(); res(v); };
    build(box, close); m.addEventListener('pointerdown', e => { if (e.target === m) close(null); });
    document.body.append(m); const inp = box.querySelector('input'); if (inp) setTimeout(() => inp.focus(), 50);
  });
}
function ask(title, value = '', placeholder = '') {
  return modal((b, close) => {
    const inp = el('input', { value, placeholder });
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') close(inp.value); });
    b.append(el('h3', {}, title), inp, el('div', { class: 'acts' },
      el('button', { class: 'btn ghost', onclick: () => close(null) }, 'Cancel'),
      el('button', { class: 'btn', onclick: () => close(inp.value) }, 'OK')));
  });
}
function confirmBox(title, msg, okLabel = 'OK', danger) {
  return modal((b, close) => b.append(el('h3', {}, title), el('p', { style: 'margin:0 0 16px;color:#555' }, msg),
    el('div', { class: 'acts' }, el('button', { class: 'btn ghost', onclick: () => close(false) }, 'Cancel'),
      el('button', { class: 'btn' + (danger ? ' danger' : ''), onclick: () => close(true) }, okLabel))));
}
async function shareOrDownload(bytes, name, mime) {
  const blob = new Blob([bytes], { type: mime });
  try {
    const f = new File([blob], name, { type: mime });
    if (navigator.canShare && navigator.canShare({ files: [f] }) && /iPad|iPhone|Macintosh/.test(navigator.userAgent) && 'ontouchend' in document) {
      await navigator.share({ files: [f], title: name }); return;
    }
  } catch (e) { if (e.name === 'AbortError') return; }
  const a = el('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}

/* ---------------- text measuring ---------------- */
const mctx = document.createElement('canvas').getContext('2d');
const measure = (s, size) => { mctx.font = `${size}px GreatNotesSans, Helvetica, Arial`; return mctx.measureText(s).width; };

/* ================= LIBRARY ================= */
async function showLibrary() {
  $('#reader').classList.add('hidden'); $('#library').classList.remove('hidden');
  const docs = (await getDocs()).sort((a, b) => b.updated - a.updated);
  const g = $('#docgrid'); g.innerHTML = '';
  if (!docs.length) { const e = el('div', { id: 'empty', html: '<div class="art"></div><b>Start with First Aid</b><p>Import any PDF from Files or iCloud. It\'s copied onto this iPad, so you can study with no internet.</p>' }); const b = el('button', { class: 'btn' }, 'Import a PDF'); b.onclick = () => $('#fPdf').click(); e.append(b); g.append(e); }
  for (const d of docs) {
    const n = Object.values(d.ann || {}).reduce((a, l) => a + l.length, 0);
    const card = el('div', { class: 'doccard' },
      el('div', { class: 'th', style: d.thumb ? `background-image:url(${d.thumb})` : '' },
        el('div', { class: 'prog' }, el('i', { style: `width:${Math.round(((d.lastPage || 0) + 1) / d.pages.length * 100)}%` }))),
      el('div', { class: 'nm' }, d.name),
      el('div', { class: 'sub' }, `Page ${(d.lastPage || 0) + 1} of ${d.pages.length}` + (n ? `, ${n} notes` : '')));
    card.addEventListener('click', () => openDoc(d.id));
    const del = el('button', { class: 'del', html: ICON('<path d="M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13"/>') });
    del.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!(await confirmBox('Delete “' + d.name + '”?', 'The PDF and all your notes on it will be removed from this device. Save a sync file first if you want a backup.', 'Delete', true))) return;
      await tx('files', 'readwrite', s => s.delete(d.fileId)); await tx('docs', 'readwrite', s => s.delete(d.id)); showLibrary();
    });
    card.append(del); g.append(card);
  }
  if (navigator.storage && navigator.storage.estimate) {
    const e = await navigator.storage.estimate();
    $('#storage').textContent = `${(e.usage / 1048576).toFixed(0)} MB stored on this iPad. Works offline.`;
  }
}

async function importPdfFile(file) {
  toast(`Importing ${file.name}…`, 0);
  const buf = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ ...PDFOPTS, data: new Uint8Array(buf.slice(0)) }).promise;
  const fp = (pdf.fingerprints && pdf.fingerprints[0]) || pdf.fingerprint || '';
  const existing = (await getDocs()).find(d => d.fp && d.fp === fp);
  if (existing) { toast('This PDF is already in your library — opening it.'); pdf.destroy(); return openDoc(existing.id); }
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const p = await pdf.getPage(i); const v = p.getViewport({ scale: 1 });
    pages.push({ id: C.uid(), src: 'pdf', n: i, w: +v.width.toFixed(2), h: +v.height.toFixed(2) });
    p.cleanup();
    if (i % 25 === 0) toast(`Importing ${file.name}… ${i}/${pdf.numPages}`, 0);
  }
  let thumb = null;
  try {
    const p = await pdf.getPage(1); const v = p.getViewport({ scale: 300 / p.getViewport({ scale: 1 }).width });
    const c = el('canvas'); c.width = v.width; c.height = v.height;
    await p.render({ canvasContext: c.getContext('2d'), viewport: v }).promise; thumb = c.toDataURL('image/jpeg', 0.75);
  } catch (e) {}
  pdf.destroy();
  const fileId = C.uid();
  await tx('files', 'readwrite', s => s.put(new Blob([buf], { type: 'application/pdf' }), fileId));
  const d = { id: C.uid(), name: file.name.replace(/\.pdf$/i, ''), fileId, fp, pages, ann: {}, del: {}, bookmarks: [],
    hlLabels: { ...DEFAULT_LABELS }, lastPage: 0, updated: Date.now(), pagesT: Date.now(), thumb };
  await putDoc(d);
  toast('Imported ✓');
  return d;
}

/* ================= READER STATE ================= */
let doc = null, pdf = null, pvs = [], zoom = 1, baseScale = 1, curIdx = 0;
let tool = 'pen';
let undoSt = [], redoSt = [];
let saveT = null;
const textCache = new Map(); // pdf page n -> items

function sc() { return baseScale * zoom; }

async function openDoc(id) {
  const d = (await getDocs()).find(x => x.id === id); if (!d) return;
  const blob = await getFile(d.fileId);
  if (!blob) { toast('PDF file missing on this device'); return; }
  doc = d; doc.ann = doc.ann || {}; doc.del = doc.del || {}; doc.bookmarks = doc.bookmarks || []; doc.hlLabels = doc.hlLabels || { ...DEFAULT_LABELS };
  if (pdf) { try { pdf.destroy(); } catch (e) {} }
  textCache.clear(); undoSt = []; redoSt = [];
  const buf = await blob.arrayBuffer();
  pdf = await pdfjsLib.getDocument({ ...PDFOPTS, data: new Uint8Array(buf) }).promise;
  $('#library').classList.add('hidden'); $('#reader').classList.remove('hidden');
  $('#docTitle').textContent = doc.name;
  document.body.classList.toggle('night', !!S.night);
  zoom = 1;
  buildPages(); setTool(tool);
  requestAnimationFrame(() => { goPage(doc.lastPage || 0, false); });
  updUndo(); updMark(); if (!$('#sidebar').classList.contains('hidden')) renderSidebar();
  outlineCache = null;
}

function markDirty() {
  doc.updated = Date.now(); clearTimeout(saveT); saveT = setTimeout(flush, 600);
}
function flush() { clearTimeout(saveT); saveT = null; if (doc) return putDoc(doc).catch(e => toast('Save failed: ' + e.message)); }
document.addEventListener('visibilitychange', () => { if (document.hidden && saveT) flush(); });
window.addEventListener('pagehide', () => { if (saveT) flush(); });

/* ---------------- page views ---------------- */
let io;
function buildPages() {
  const host = $('#pages'); host.innerHTML = ''; pvs = [];
  if (io) io.disconnect();
  io = new IntersectionObserver(onIntersect, { root: $('#scroller'), rootMargin: '900px 0px' });
  doc.pages.forEach((entry, idx) => {
    const div = el('div', { class: 'page' });
    const hl = sv('svg', { class: 'ov hlsvg', viewBox: `0 0 ${entry.w} ${entry.h}`, preserveAspectRatio: 'none' });
    const an = sv('svg', { class: 'ov annsvg', viewBox: `0 0 ${entry.w} ${entry.h}`, preserveAspectRatio: 'none' });
    div.append(hl, an, el('div', { class: 'num' }, String(idx + 1)));
    const pv = { entry, idx, el: div, hl, an, canvas: null, scale: 0, task: null, visible: false, annShown: false };
    div._pv = pv; pvs.push(pv); host.append(div); io.observe(div);
    attachPointer(pv);
  });
  layout();
}
function layout() {
  const sw = $('#scroller').clientWidth;
  const maxW = Math.max(...doc.pages.map(p => p.w));
  baseScale = Math.min((sw - 28) / maxW, 1100 / maxW);
  const s = sc();
  for (const pv of pvs) { pv.el.style.width = pv.entry.w * s + 'px'; pv.el.style.height = pv.entry.h * s + 'px'; }
  $('#pages').style.width = Math.max(sw, maxW * s + 28) + 'px';
  scheduleRender();
}
function onIntersect(entries) {
  for (const e of entries) {
    const pv = e.target._pv; pv.visible = e.isIntersecting;
    if (pv.visible && !pv.annShown) renderAnn(pv);
  }
  scheduleRender();
}
let renderBusy = 0;
function scheduleRender() {
  if (!pdf && !doc) return;
  const s = sc();
  // release far pages
  for (const pv of pvs) {
    if (!pv.visible) {
      if (pv.canvas) { if (pv.task) { try { pv.task.cancel(); } catch (e) {} pv.task = null; } pv.canvas.width = 0; pv.canvas.remove(); pv.canvas = null; pv.scale = 0; }
      if (pv.annShown) { pv.hl.textContent = ''; pv.an.textContent = ''; pv.annShown = false; }
    }
  }
  const todo = pvs.filter(pv => pv.visible && Math.abs(pv.scale - s) > 1e-6 && !pv.task)
    .sort((a, b) => Math.abs(a.idx - curIdx) - Math.abs(b.idx - curIdx));
  while (renderBusy < 2 && todo.length) renderPage(todo.shift(), s);
}
const MAXPX = 14e6;
async function renderPage(pv, s) {
  renderBusy++;
  const dpr = window.devicePixelRatio || 1;
  let k = s * dpr; const px = pv.entry.w * pv.entry.h * k * k; if (px > MAXPX) k *= Math.sqrt(MAXPX / px);
  const c = document.createElement('canvas');
  c.width = Math.floor(pv.entry.w * k); c.height = Math.floor(pv.entry.h * k);
  const ctx = c.getContext('2d');
  pv.scale = s;
  try {
    if (pv.entry.src === 'pdf') {
      const page = await pdf.getPage(pv.entry.n);
      const v = page.getViewport({ scale: k });
      pv.task = page.render({ canvasContext: ctx, viewport: v });
      await pv.task.promise;
    } else drawBlank(ctx, pv.entry, k);
    if (pv.visible && pv.scale === s) {
      if (pv.canvas) { pv.canvas.width = 0; pv.canvas.remove(); }
      pv.canvas = c; pv.el.prepend(c);
    } else c.width = 0;
  } catch (e) { if (e && e.name !== 'RenderingCancelledException') console.warn(e); pv.scale = 0; c.width = 0; }
  pv.task = null; renderBusy--;
  scheduleRender();
}
function drawBlank(ctx, e, k) {
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, e.w * k, e.h * k); ctx.save(); ctx.scale(k, k);
  if (e.style === 'lined') {
    ctx.strokeStyle = '#c8d3e6'; ctx.lineWidth = 0.6;
    for (let y = 72; y <= e.h - 36; y += 24) { ctx.beginPath(); ctx.moveTo(36, y); ctx.lineTo(e.w - 36, y); ctx.stroke(); }
    ctx.strokeStyle = '#f0b4b4'; ctx.beginPath(); ctx.moveTo(72, 0); ctx.lineTo(72, e.h); ctx.stroke();
  } else if (e.style === 'grid') {
    ctx.strokeStyle = '#dde3ee'; ctx.lineWidth = 0.5;
    for (let x = 18; x < e.w; x += 18) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, e.h); ctx.stroke(); }
    for (let y = 18; y < e.h; y += 18) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(e.w, y); ctx.stroke(); }
  } else if (e.style === 'dots') {
    ctx.fillStyle = '#b8c0cc';
    for (let x = 18; x < e.w; x += 18) for (let y = 18; y < e.h; y += 18) { ctx.beginPath(); ctx.arc(x, y, 0.8, 0, 7); ctx.fill(); }
  }
  ctx.restore();
}

/* ---------------- annotation rendering ---------------- */
function inkPath(a) {
  const pts = a.pts;
  if (a.tool === 'hl') {
    return 'M' + pts.map(p => p[0].toFixed(2) + ' ' + p[1].toFixed(2)).join('L');
  }
  // pressure outline
  const n = pts.length;
  if (n === 1) { const r = C.penWidth(a.w, pts[0][2]) / 2; const [x, y] = pts[0]; return `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`; }
  // smooth positions and pressures
  const P = pts.map((p, i) => {
    if (i === 0 || i === n - 1) return p;
    const a0 = pts[i - 1], a2 = pts[i + 1];
    return [(a0[0] + 2 * p[0] + a2[0]) / 4, (a0[1] + 2 * p[1] + a2[1]) / 4, (a0[2] + 2 * p[2] + a2[2]) / 4];
  });
  const L = [], R = [];
  for (let i = 0; i < n; i++) {
    const p0 = P[Math.max(0, i - 1)], p1 = P[Math.min(n - 1, i + 1)];
    let dx = p1[0] - p0[0], dy = p1[1] - p0[1]; const len = Math.hypot(dx, dy) || 1; dx /= len; dy /= len;
    const r = C.penWidth(a.w, P[i][2]) / 2;
    L.push([P[i][0] - dy * r, P[i][1] + dx * r]); R.push([P[i][0] + dy * r, P[i][1] - dx * r]);
  }
  const f = (q) => q[0].toFixed(2) + ' ' + q[1].toFixed(2);
  const r0 = C.penWidth(a.w, P[0][2]) / 2, r1 = C.penWidth(a.w, P[n - 1][2]) / 2;
  let d = 'M' + f(L[0]);
  for (let i = 1; i < n; i++) d += 'L' + f(L[i]);
  d += `A${r1.toFixed(2)} ${r1.toFixed(2)} 0 0 1 ${f(R[n - 1])}`;
  for (let i = n - 2; i >= 0; i--) d += 'L' + f(R[i]);
  d += `A${r0.toFixed(2)} ${r0.toFixed(2)} 0 0 1 ${f(L[0])}Z`;
  return d;
}
function textLines(a) { return C.wrapText(a.text, a.w - 2 * C.PAD, a.size, measure); }
function annNode(a) {
  let g;
  switch (a.type) {
    case 'ink':
      if (a.tool === 'hl') g = sv('path', { d: inkPath(a), fill: 'none', stroke: a.color, 'stroke-width': a.w, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: C.HL_ALPHA });
      else g = sv('path', { d: inkPath(a), fill: a.color });
      break;
    case 'hl':
      g = sv('g', { fill: a.color, opacity: C.HL_ALPHA });
      for (const r of a.rects) g.append(sv('rect', { x: r[0], y: r[1], width: r[2], height: r[3], rx: 1 }));
      break;
    case 'white': g = sv('rect', { x: a.x, y: a.y, width: a.w, height: a.h, fill: a.color }); break;
    case 'image': g = sv('image', { x: a.x, y: a.y, width: a.w, height: a.h, href: a.src, preserveAspectRatio: 'none' }); break;
    case 'shape': {
      const st = { stroke: a.color, 'stroke-width': a.w, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
      if (a.kind === 'rect') g = sv('rect', { ...st, x: Math.min(a.x1, a.x2), y: Math.min(a.y1, a.y2), width: Math.abs(a.x2 - a.x1), height: Math.abs(a.y2 - a.y1) });
      else if (a.kind === 'ellipse') g = sv('ellipse', { ...st, cx: (a.x1 + a.x2) / 2, cy: (a.y1 + a.y2) / 2, rx: Math.abs(a.x2 - a.x1) / 2, ry: Math.abs(a.y2 - a.y1) / 2 });
      else {
        let d = `M${a.x1} ${a.y1}L${a.x2} ${a.y2}`;
        if (a.kind === 'arrow') {
          const ang = Math.atan2(a.y2 - a.y1, a.x2 - a.x1), L = C.arrowLen(a.w), h = 28 * Math.PI / 180;
          d += `M${a.x2 - L * Math.cos(ang - h)} ${a.y2 - L * Math.sin(ang - h)}L${a.x2} ${a.y2}L${a.x2 - L * Math.cos(ang + h)} ${a.y2 - L * Math.sin(ang + h)}`;
        }
        g = sv('path', { ...st, d });
      }
      break;
    }
    case 'text': {
      g = sv('g'); const lines = textLines(a); const H = C.textBoxH(a, lines);
      if (a.bg) g.append(sv('rect', { x: a.x, y: a.y, width: a.w, height: H, fill: a.bg }));
      const t = sv('text', { fill: a.color, 'font-size': a.size, 'font-family': 'GreatNotesSans, Helvetica, Arial', 'xml:space': 'preserve' });
      lines.forEach((ln, i) => { const ts = sv('tspan', { x: a.x + C.PAD, y: a.y + C.PAD + a.size * (0.9 + C.LH * i) }); ts.textContent = ln; t.append(ts); });
      g.append(t);
      break;
    }
  }
  if (g) g.setAttribute('data-id', a.id);
  return g;
}
const isHlLayer = (a) => a.type === 'hl' || (a.type === 'ink' && a.tool === 'hl');
function renderAnn(pv) {
  pv.hl.textContent = ''; pv.an.textContent = '';
  for (const a of doc.ann[pv.entry.id] || []) {
    if (editing && editing.a.id === a.id) continue;
    const n = annNode(a); if (n) (isHlLayer(a) ? pv.hl : pv.an).append(n);
  }
  pv.annShown = true;
}
const pvById = (pid) => pvs.find(p => p.entry.id === pid);
function refreshPage(pid) { const pv = pvById(pid); if (pv && pv.visible) renderAnn(pv); }

/* ---------------- undo/redo ---------------- */
function checkpoint(pids, pages) {
  const e = { ann: {} };
  for (const pid of pids) e.ann[pid] = clone(doc.ann[pid] || []);
  if (pages) e.pages = clone(doc.pages);
  undoSt.push(e); if (undoSt.length > 200) undoSt.shift(); redoSt = []; updUndo();
}
function swap(from, to) {
  const e = from.pop(); if (!e) return;
  const back = { ann: {} };
  for (const pid in e.ann) {
    back.ann[pid] = clone(doc.ann[pid] || []);
    const restored = e.ann[pid]; doc.ann[pid] = restored;
    for (const a of restored) if (doc.del[a.id]) { delete doc.del[a.id]; a.t = Date.now(); }
    const curIds = new Set(restored.map(a => a.id));
    for (const a of back.ann[pid]) if (!curIds.has(a.id)) doc.del[a.id] = Date.now();
  }
  if (e.pages) { back.pages = clone(doc.pages); doc.pages = e.pages; doc.pagesT = Date.now(); }
  to.push(back); clearSel();
  if (e.pages) { buildPages(); goPage(curIdx, false); } else for (const pid in e.ann) refreshPage(pid);
  markDirty(); updUndo();
}
function updUndo() { $('#bUndo').disabled = !undoSt.length; $('#bRedo').disabled = !redoSt.length; }
function addAnn(pid, a) { a.id = a.id || C.uid(); a.t = Date.now(); (doc.ann[pid] = doc.ann[pid] || []).push(a); markDirty(); return a; }
function removeAnns(pid, ids) {
  const set = new Set(ids); const now = Date.now();
  doc.ann[pid] = (doc.ann[pid] || []).filter(a => { if (set.has(a.id)) { doc.del[a.id] = now; return false; } return true; });
  markDirty();
}

/* ---------------- geometry ---------------- */
function toPt(e, pv) {
  const r = pv.el.getBoundingClientRect();
  return [(e.clientX - r.left) / r.width * pv.entry.w, (e.clientY - r.top) / r.height * pv.entry.h];
}
function annBox(a) {
  switch (a.type) {
    case 'ink': { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const p of a.pts) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); } const r = a.w / 2; return [x0 - r, y0 - r, x1 - x0 + 2 * r, y1 - y0 + 2 * r]; }
    case 'hl': { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const r of a.rects) { x0 = Math.min(x0, r[0]); y0 = Math.min(y0, r[1]); x1 = Math.max(x1, r[0] + r[2]); y1 = Math.max(y1, r[1] + r[3]); } return [x0, y0, x1 - x0, y1 - y0]; }
    case 'shape': return [Math.min(a.x1, a.x2) - a.w, Math.min(a.y1, a.y2) - a.w, Math.abs(a.x2 - a.x1) + 2 * a.w, Math.abs(a.y2 - a.y1) + 2 * a.w];
    case 'text': return [a.x, a.y, a.w, C.textBoxH(a, textLines(a))];
    default: return [a.x, a.y, a.w, a.h];
  }
}
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  let t = l ? ((px - ax) * dx + (py - ay) * dy) / l : 0; t = clamp(t, 0, 1);
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}
function hitAnn(a, x, y, tol) {
  if (a.type === 'ink') {
    const r = Math.max(a.w / 2, tol);
    for (let i = 0; i < a.pts.length; i++) {
      const p = a.pts[i], q = a.pts[Math.min(i + 1, a.pts.length - 1)];
      if (segDist(x, y, p[0], p[1], q[0], q[1]) <= r) return true;
    }
    return false;
  }
  if (a.type === 'hl') return a.rects.some(r => x >= r[0] - tol && x <= r[0] + r[2] + tol && y >= r[1] - tol && y <= r[1] + r[3] + tol);
  if (a.type === 'shape' && (a.kind === 'line' || a.kind === 'arrow')) return segDist(x, y, a.x1, a.y1, a.x2, a.y2) <= Math.max(tol, a.w);
  const b = annBox(a); return x >= b[0] - tol && x <= b[0] + b[2] + tol && y >= b[1] - tol && y <= b[1] + b[3] + tol;
}
function topHit(pid, x, y, tol = 4, filter) {
  const list = doc.ann[pid] || [];
  for (let i = list.length - 1; i >= 0; i--) if ((!filter || filter(list[i])) && hitAnn(list[i], x, y, tol)) return list[i];
  return null;
}
function moveAnn(a, dx, dy) {
  if (a.type === 'ink') a.pts.forEach(p => { p[0] += dx; p[1] += dy; });
  else if (a.type === 'hl') a.rects.forEach(r => { r[0] += dx; r[1] += dy; });
  else if (a.type === 'shape') { a.x1 += dx; a.x2 += dx; a.y1 += dy; a.y2 += dy; }
  else { a.x += dx; a.y += dy; }
}
function scaleAnn(a, ox, oy, f) {
  const S2 = (x, o) => o + (x - o) * f;
  if (a.type === 'ink') { a.pts.forEach(p => { p[0] = S2(p[0], ox); p[1] = S2(p[1], oy); }); a.w *= f; }
  else if (a.type === 'hl') a.rects.forEach(r => { r[0] = S2(r[0], ox); r[1] = S2(r[1], oy); r[2] *= f; r[3] *= f; });
  else if (a.type === 'shape') { a.x1 = S2(a.x1, ox); a.x2 = S2(a.x2, ox); a.y1 = S2(a.y1, oy); a.y2 = S2(a.y2, oy); a.w *= f; }
  else if (a.type === 'text') { a.x = S2(a.x, ox); a.y = S2(a.y, oy); a.w *= f; a.size *= f; if (a.minH) a.minH *= f; }
  else { a.x = S2(a.x, ox); a.y = S2(a.y, oy); a.w *= f; a.h *= f; }
}
function pip(x, y, poly) {
  let ins = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) ins = !ins;
  }
  return ins;
}

/* ---------------- text layer ---------------- */
async function getText(n) {
  if (textCache.has(n)) return textCache.get(n);
  const page = await pdf.getPage(n); const v = page.getViewport({ scale: 1 });
  const tc = await page.getTextContent();
  const items = [];
  for (const it of tc.items) {
    if (!it.str || !it.str.trim()) continue;
    const t = pdfjsLib.Util.transform(v.transform, it.transform);
    const fh = Math.hypot(t[2], t[3]); if (fh < 1) continue;
    const horiz = Math.abs(t[1]) < 0.01 * fh;
    if (!horiz) continue;
    const w = it.width * (Math.hypot(t[0], t[1]) / Math.hypot(it.transform[0], it.transform[1]) || 1);
    items.push({ str: it.str, x: t[4], y: t[5] - fh * 0.82, w, h: fh * 1.06, fh, base: t[5] });
  }
  textCache.set(n, items); return items;
}
async function itemsFor(pv) { return pv.entry.src === 'pdf' ? getText(pv.entry.n) : []; }
function nearestPos(items, x, y) {
  let best = null, bd = 1e9;
  items.forEach((it, i) => {
    const dy = y < it.y ? it.y - y : y > it.y + it.h ? y - (it.y + it.h) : 0;
    const dx = x < it.x ? it.x - x : x > it.x + it.w ? x - (it.x + it.w) : 0;
    const d = dy * 3 + dx;
    if (d < bd) { bd = d; best = i; }
  });
  if (best == null) return null;
  const it = items[best]; const len = it.str.length;
  const c = clamp(Math.round((x - it.x) / (it.w || 1) * len), 0, len);
  return { i: best, c, d: bd };
}
function textRange(items, A, B) {
  let [s, e] = (A.i < B.i || (A.i === B.i && A.c <= B.c)) ? [A, B] : [B, A];
  const rects = []; const parts = [];
  for (let i = s.i; i <= e.i; i++) {
    const it = items[i]; const len = it.str.length || 1;
    const c0 = i === s.i ? s.c : 0, c1 = i === e.i ? e.c : it.str.length;
    if (c1 <= c0) continue;
    const x0 = it.x + it.w * c0 / len, x1 = it.x + it.w * c1 / len;
    const last = rects[rects.length - 1];
    if (last && Math.abs(last[1] - it.y) < it.h * 0.4 && x0 - (last[0] + last[2]) < it.fh * 1.5 && x0 >= last[0]) last[2] = x1 - last[0];
    else rects.push([x0, it.y, x1 - x0, it.h]);
    parts.push(it.str.slice(c0, c1));
  }
  return { rects, text: parts.join(' ').replace(/\s+/g, ' ').trim() };
}
async function textUnder(pv, box) {
  const items = await itemsFor(pv); const out = [];
  for (const it of items) {
    const cy = it.y + it.h / 2;
    if (cy >= box[1] && cy <= box[1] + box[3] && it.x + it.w >= box[0] && it.x <= box[0] + box[2]) {
      const len = it.str.length, c0 = clamp(Math.floor((box[0] - it.x) / it.w * len), 0, len), c1 = clamp(Math.ceil((box[0] + box[2] - it.x) / it.w * len), 0, len);
      out.push(it.str.slice(c0, c1));
    }
  }
  return out.join(' ').replace(/\s+/g, ' ').trim();
}

/* ================= INPUT ================= */
const DRAW_TOOLS = new Set(['pen', 'hl', 'eraser', 'lasso', 'shape', 'white']);
const TAP_TOOLS = new Set(['text', 'edit', 'lasso', 'eraser', 'hl']);
let gesture = null; // active drawing gesture
let pinchActive = false;

function attachPointer(pv) {
  const n = pv.el;
  n.addEventListener('pointerdown', e => onDown(e, pv));
  n.addEventListener('pointermove', e => onMove(e, pv));
  n.addEventListener('pointerup', e => onUp(e, pv));
  n.addEventListener('pointercancel', e => { if (gesture && gesture.pid === e.pointerId) cancelGesture(); });
}
function canDraw(e) {
  if (tool === 'hand' || pinchActive) return false;
  if (e.pointerType === 'pen' || e.pointerType === 'mouse') return e.button === 0 || e.pointerType === 'pen';
  return S.fingerDraw;
}
function onDown(e, pv) {
  if (e.target.closest('.selbox,textarea')) return;
  if (editing) { commitEdit(); return; }
  if (!canDraw(e)) {
    if (e.pointerType === 'touch' && TAP_TOOLS.has(tool) && !pinchActive) gesture = { kind: 'tap', pid: e.pointerId, pv, x0: e.clientX, y0: e.clientY, t0: Date.now(), touchTap: true };
    return;
  }
  e.preventDefault();
  try { pv.el.setPointerCapture(e.pointerId); } catch (_) {}
  const [x, y] = toPt(e, pv); const p = e.pointerType === 'pen' ? (e.pressure || 0.5) : 0.6;
  clearSel();
  const g = { pid: e.pointerId, pv, x0: e.clientX, y0: e.clientY, t0: Date.now(), sx: x, sy: y, moved: false };
  gesture = g;
  if (tool === 'pen' || (tool === 'hl' && !S.hl.snap)) startInk(g, x, y, p);
  else if (tool === 'hl') {
    g.kind = 'hlpending';
    itemsFor(pv).then(items => {
      if (gesture !== g) return;
      const A = nearestPos(items, x, y);
      if (A && A.d < 14) { g.kind = 'texthl'; g.items = items; g.A = A; g.node = sv('g', { fill: S.hl.color, opacity: C.HL_ALPHA }); pv.hl.append(g.node); updTextHl(g, x, y); }
      else { startInk(g, x, y, p); if (g.pending) { for (const q of g.pending) g.a.pts.push(q); updInk(g); } }
    });
  }
  else if (tool === 'eraser') { g.kind = 'erase'; g.erased = new Set(); g.before = clone(doc.ann[pv.entry.id] || []); eraseAt(g, x, y); }
  else if (tool === 'lasso') { g.kind = 'lasso'; g.poly = [[x, y]]; g.node = sv('path', { fill: 'rgba(47,111,237,.07)', stroke: '#2f6fed', 'stroke-width': 1, 'stroke-dasharray': '4 3', 'vector-effect': 'non-scaling-stroke' }); pv.an.append(g.node); }
  else if (tool === 'shape' || tool === 'white') { g.kind = tool; g.node = null; }
  else if (tool === 'text' || tool === 'edit') { g.kind = 'tap'; }
}
function startInk(g, x, y, p) {
  g.kind = 'ink';
  const isHl = tool === 'hl';
  g.a = { type: 'ink', tool: isHl ? 'hl' : 'pen', color: isHl ? S.hl.color : S.pen.color, w: isHl ? S.hl.w : S.pen.w, pts: [[x, y, p]] };
  g.node = annNode(g.a); (isHl ? g.pv.hl : g.pv.an).append(g.node);
}
function updInk(g) {
  if (g.a.tool === 'hl') g.node.setAttribute('d', inkPath(g.a));
  else g.node.setAttribute('d', inkPath(g.a));
}
function updTextHl(g, x, y) {
  const B = nearestPos(g.items, x, y); if (!B) return;
  const r = textRange(g.items, g.A, B); g.range = r;
  g.node.textContent = '';
  for (const q of r.rects) g.node.append(sv('rect', { x: q[0], y: q[1], width: q[2], height: q[3], rx: 1 }));
}
function onMove(e, pv) {
  const g = gesture; if (!g || g.pid !== e.pointerId || g.pv !== pv) return;
  if (g.kind === 'tap') { if (Math.hypot(e.clientX - g.x0, e.clientY - g.y0) > 10) gesture = null; return; }
  e.preventDefault();
  if (Math.hypot(e.clientX - g.x0, e.clientY - g.y0) > 3) g.moved = true;
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
  const list = evs.length ? evs : [e];
  if (g.kind === 'ink' || g.kind === 'hlpending') {
    for (const ev of list) {
      const [x, y] = toPt(ev, pv); const p = ev.pointerType === 'pen' ? (ev.pressure || 0.5) : 0.6;
      const pts = g.kind === 'ink' ? g.a.pts : (g.pending = g.pending || []);
      const last = pts[pts.length - 1] || [g.sx, g.sy];
      if (Math.hypot(x - last[0], y - last[1]) < 0.35) continue;
      pts.push([+x.toFixed(2), +y.toFixed(2), +p.toFixed(3)]);
    }
    if (g.kind === 'ink') updInk(g);
    return;
  }
  const [x, y] = toPt(e, pv);
  if (g.kind === 'texthl') updTextHl(g, x, y);
  else if (g.kind === 'erase') for (const ev of list) { const q = toPt(ev, pv); eraseAt(g, q[0], q[1]); }
  else if (g.kind === 'lasso') { g.poly.push([x, y]); g.node.setAttribute('d', 'M' + g.poly.map(q => q.join(' ')).join('L') + 'Z'); }
  else if (g.kind === 'shape' || g.kind === 'white') {
    let x2 = x, y2 = y;
    if (e.shiftKey && g.kind === 'shape') { const dx = x - g.sx, dy = y - g.sy; const m = Math.max(Math.abs(dx), Math.abs(dy)); if (S.shape.kind === 'rect' || S.shape.kind === 'ellipse') { x2 = g.sx + Math.sign(dx) * m; y2 = g.sy + Math.sign(dy) * m; } }
    g.a = g.kind === 'white'
      ? { type: 'white', x: Math.min(g.sx, x2), y: Math.min(g.sy, y2), w: Math.abs(x2 - g.sx), h: Math.abs(y2 - g.sy), color: S.white.color }
      : { type: 'shape', kind: S.shape.kind, color: S.shape.color, w: S.shape.w, x1: g.sx, y1: g.sy, x2, y2 };
    if (g.node) g.node.remove(); g.node = annNode(g.a); pv.an.append(g.node);
  }
}
function straighten(a) {
  const pts = a.pts; if (pts.length < 3) return;
  let [x0, y0] = pts[0]; const [x1, y1] = pts[pts.length - 1]; const L = Math.hypot(x1 - x0, y1 - y0);
  if (L < 18) return;
  let dev = 0; for (const p of pts) dev = Math.max(dev, segDist(p[0], p[1], x0, y0, x1, y1));
  if (dev < Math.max(5, L * 0.08)) {
    // snap near-horizontal to horizontal
    let ny1 = y1; if (Math.abs(y1 - y0) < L * 0.12) ny1 = y0 = (y0 + y1) / 2;
    a.pts = [[x0, y0, 0.6], [x1, ny1, 0.6]];
  }
}
async function onUp(e, pv) {
  const g = gesture; if (!g || g.pid !== e.pointerId) return;
  gesture = null;
  const pid = pv.entry.id;
  const [x, y] = toPt(e, pv);
  const isTap = !g.moved && Date.now() - g.t0 < 600 && Math.hypot(e.clientX - g.x0, e.clientY - g.y0) < 10;
  if (g.kind === 'tap' || (isTap && (tool === 'lasso' || tool === 'eraser' || tool === 'hl'))) {
    if (g.node && g.kind !== 'ink') g.node.remove();
    if (g.kind === 'ink' && g.node) { g.node.remove(); }
    if (g.kind === 'erase') { if (g.erased.size) { /* already erased */ undoSt.push({ ann: { [pid]: g.before } }); redoSt = []; updUndo(); } return; }
    return onTap(pv, x, y, g.touchTap);
  }
  if (g.kind === 'hlpending') { /* items never resolved */ return; }
  if (g.kind === 'ink') {
    if (g.a.tool === 'hl' && S.hl.straight) straighten(g.a);
    g.node.remove();
    checkpoint([pid]);
    const a = addAnn(pid, g.a);
    if (a.tool === 'hl') textUnder(pv, annBox(a)).then(t => { if (t) { a.text = t; markDirty(); } });
    renderAnn(pv);
  } else if (g.kind === 'texthl') {
    g.node.remove();
    if (g.range && g.range.rects.length) {
      checkpoint([pid]); addAnn(pid, { type: 'hl', color: S.hl.color, rects: g.range.rects.map(r => r.map(v => +v.toFixed(2))), text: g.range.text });
    }
    renderAnn(pv);
  } else if (g.kind === 'erase') {
    if (g.erased.size) { undoSt.push({ ann: { [pid]: g.before } }); redoSt = []; updUndo(); }
  } else if (g.kind === 'lasso') {
    g.node.remove();
    const ids = (doc.ann[pid] || []).filter(a => {
      if (a.type === 'ink') { const inside = a.pts.filter(p => pip(p[0], p[1], g.poly)).length; return inside >= a.pts.length * 0.5; }
      const b = annBox(a); return pip(b[0] + b[2] / 2, b[1] + b[3] / 2, g.poly);
    }).map(a => a.id);
    if (ids.length) select(pv, ids);
  } else if (g.kind === 'shape' || g.kind === 'white') {
    if (g.node) g.node.remove();
    if (g.a && (Math.abs((g.a.x2 ?? g.a.w) - (g.a.x1 ?? 0)) > 2 || g.a.h > 2 || Math.abs((g.a.y2 ?? 0) - (g.a.y1 ?? 0)) > 2)) { checkpoint([pid]); addAnn(pid, g.a); }
    renderAnn(pv);
  }
}
function cancelGesture() { const g = gesture; gesture = null; if (g && g.node) g.node.remove(); if (g && g.pv) renderAnn(g.pv); }
function eraseAt(g, x, y) {
  const pid = g.pv.entry.id; const tol = 6;
  const list = doc.ann[pid] || [];
  const hits = list.filter(a => !g.erased.has(a.id) && (!S.eraser.hlOnly || isHlLayer(a)) && hitAnn(a, x, y, tol));
  if (!hits.length) return;
  hits.forEach(a => g.erased.add(a.id)); removeAnns(pid, hits.map(a => a.id)); renderAnn(g.pv);
}
async function onTap(pv, x, y, touchTap) {
  const pid = pv.entry.id;
  if (tool === 'text') {
    const hit = topHit(pid, x, y, 3, a => a.type === 'text');
    if (hit) return startEdit(pv, hit);
    const a = { type: 'text', x, y: y - S.text.size * 0.6, w: Math.min(220, pv.entry.w - x - 10), size: S.text.size, color: S.text.color, text: '', bg: S.text.bg };
    if (a.w < 60) { a.w = 160; a.x = pv.entry.w - 170; }
    startEdit(pv, a, true);
  } else if (tool === 'edit') {
    const hit = topHit(pid, x, y, 3, a => a.type === 'text');
    if (hit) return startEdit(pv, hit);
    const items = await itemsFor(pv);
    const it = items.find(i => x >= i.x - 2 && x <= i.x + i.w + 2 && y >= i.y - 2 && y <= i.y + i.h + 2);
    if (!it) return toast('Tap directly on a line of printed text to retype it');
    const size = +(it.fh * 0.98).toFixed(2);
    const a = { type: 'text', x: +(it.x - C.PAD - 0.5).toFixed(2), y: +(it.base - size * 0.9 - C.PAD).toFixed(2), w: +(Math.max(it.w, measure(it.str, size)) + 2 * C.PAD + 3).toFixed(2), size, color: '#000000', text: it.str, bg: '#ffffff', minH: +(it.h + 2).toFixed(2) };
    startEdit(pv, a, true);
  } else if (tool === 'lasso' || (tool === 'hl' && !touchTap) || tool === 'eraser') {
    const hit = topHit(pid, x, y, 5);
    if (!hit) { clearSel(); return; }
    if (tool === 'eraser') { checkpoint([pid]); removeAnns(pid, [hit.id]); renderAnn(pv); return; }
    if (tool === 'lasso') { select(pv, [hit.id]); return; }
    if (tool === 'hl' && isHlLayer(hit)) select(pv, [hit.id]);
  }
}

/* ---------------- text editing ---------------- */
let editing = null;
function startEdit(pv, a, isNew) {
  clearSel();
  editing = { pv, a, isNew, before: clone(doc.ann[pv.entry.id] || []) };
  renderAnn(pv);
  const s = pv.el.getBoundingClientRect().width / pv.entry.w;
  const ta = el('textarea', { class: 'ted', spellcheck: 'true', autocapitalize: 'sentences' });
  ta.value = a.text;
  const place = () => {
    const s2 = pv.el.getBoundingClientRect().width / pv.entry.w;
    if (a.minH && a.bg && !ta.value.includes('\n')) { // retyped printed line: grow sideways, stay one line
      a.w0 = a.w0 || a.w;
      a.w = +Math.min(pv.entry.w - a.x - 4, Math.max(a.w0, measure(ta.value, a.size) + 2 * C.PAD + 3)).toFixed(2);
    }
    const lines = C.wrapText(ta.value || ' ', a.w - 2 * C.PAD, a.size, measure);
    const H = C.textBoxH(a, lines);
    Object.assign(ta.style, { left: a.x * s2 + 'px', top: a.y * s2 + 'px', width: a.w * s2 + 'px', height: (H * s2 + 4) + 'px', fontSize: a.size * s2 + 'px', color: a.color, padding: C.PAD * s2 + 'px', background: a.bg || 'rgba(255,255,255,.92)' });
  };
  ta.addEventListener('input', place);
  ta.addEventListener('keydown', e => { if (e.key === 'Escape') { ta.blur(); } });
  ta.addEventListener('blur', () => setTimeout(() => { if (editing && editing.ta === ta) commitEdit(); }, 80));
  editing.ta = ta; editing.place = place;
  pv.el.append(ta); place(); ta.focus();
  if (isNew && tool === 'edit') { ta.select(); }
  showEditBar();
}
function commitEdit() {
  const ed = editing; if (!ed) return; editing = null;
  const { pv, a, ta } = ed; const pid = pv.entry.id;
  const val = ta.value.replace(/\s+$/, ''); ta.remove(); hideSelbar();
  const list = doc.ann[pid] = doc.ann[pid] || [];
  const exists = list.includes(a);
  if (val === '' && !(a.bg && a.minH)) { if (exists) { undoSt.push({ ann: { [pid]: ed.before } }); redoSt = []; removeAnns(pid, [a.id]); updUndo(); } }
  else if (val !== a.text || !exists) {
    undoSt.push({ ann: { [pid]: ed.before } }); redoSt = []; updUndo();
    a.text = val;
    if (!exists) addAnn(pid, a); else { a.t = Date.now(); markDirty(); }
  }
  renderAnn(pv);
}
function showEditBar() {
  const bar = $('#selbar'); bar.innerHTML = ''; bar.classList.remove('hidden');
  const a = editing.a;
  const mk = (label, fn) => bar.append(el('button', { onpointerdown: (e) => { e.preventDefault(); fn(); } }, label));
  mk('A−', () => { a.size = Math.max(4, +(a.size - 1).toFixed(1)); editing.place(); });
  mk('A+', () => { a.size = +(a.size + 1).toFixed(1); editing.place(); });
  mk('◂▸ Wider', () => { a.w += 30; editing.place(); });
  mk('▸◂', () => { a.w = Math.max(30, a.w - 30); editing.place(); });
  for (const c of ['#111111', '#d92b2b', '#1e4fd8', '#1f9d55']) bar.append(el('button', { class: 'sw', style: `background:${c}`, onpointerdown: (e) => { e.preventDefault(); a.color = c; editing.place(); } }));
  mk(a.bg ? 'No fill' : 'White fill', () => { a.bg = a.bg ? null : '#ffffff'; editing.place(); showEditBar(); });
  mk('Done', () => commitEdit());
  const r = editing.ta.getBoundingClientRect();
  posBar(bar, r);
}
function posBar(bar, r) {
  const bw = bar.offsetWidth, bh = bar.offsetHeight;
  let top = r.top - bh - 10; if (top < 110) top = r.bottom + 10;
  bar.style.top = clamp(top, 60, innerHeight - bh - 10) + 'px';
  bar.style.left = clamp(r.left + r.width / 2 - bw / 2, 8, innerWidth - bw - 8) + 'px';
}

/* ---------------- selection ---------------- */
let sel = null;
function select(pv, ids) {
  clearSel(); sel = { pv, ids };
  const box = el('div', { class: 'selbox' }); const hd = el('div', { class: 'hd' }); box.append(hd);
  pv.el.append(box); sel.box = box; placeSel();
  let drag = null;
  const down = (e, mode) => {
    e.stopPropagation(); e.preventDefault(); box.setPointerCapture(e.pointerId);
    const pid = pv.entry.id;
    drag = { mode, x0: e.clientX, y0: e.clientY, before: clone(doc.ann[pid] || []), orig: clone(selAnns()), b: selBox() };
  };
  box.addEventListener('pointerdown', e => down(e, e.target === hd ? 'scale' : 'move'));
  box.addEventListener('pointermove', e => {
    if (!drag) return; e.preventDefault();
    const s = pv.el.getBoundingClientRect().width / pv.entry.w;
    const dx = (e.clientX - drag.x0) / s, dy = (e.clientY - drag.y0) / s;
    const anns = selAnns();
    anns.forEach((a, i) => { Object.assign(a, clone(drag.orig[i])); });
    if (drag.mode === 'move') anns.forEach(a => moveAnn(a, dx, dy));
    else { const b = drag.b; const f = clamp(Math.max((b[2] + dx) / b[2], (b[3] + dy) / b[3]), 0.1, 20); anns.forEach(a => scaleAnn(a, b[0], b[1], f)); }
    renderAnn(pv); placeSel(); hideSelbar();
  });
  const up = () => {
    if (!drag) return;
    if (JSON.stringify(drag.orig) !== JSON.stringify(selAnns())) { undoSt.push({ ann: { [pv.entry.id]: drag.before } }); redoSt = []; updUndo(); selAnns().forEach(a => a.t = Date.now()); markDirty(); }
    drag = null; showSelbar();
  };
  box.addEventListener('pointerup', up); box.addEventListener('pointercancel', up);
  box.addEventListener('dblclick', () => { const a = selAnns(); if (a.length === 1 && a[0].type === 'text') { const t = a[0]; clearSel(); startEdit(pv, t); } });
  showSelbar();
}
function selAnns() { if (!sel) return []; const set = new Set(sel.ids); return (doc.ann[sel.pv.entry.id] || []).filter(a => set.has(a.id)); }
function selBox() {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const a of selAnns()) { const b = annBox(a); x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[0] + b[2]); y1 = Math.max(y1, b[1] + b[3]); }
  return [x0, y0, Math.max(4, x1 - x0), Math.max(4, y1 - y0)];
}
function placeSel() {
  if (!sel) return; const b = selBox(); const e = sel.pv.entry;
  Object.assign(sel.box.style, { left: (b[0] / e.w * 100) + '%', top: (b[1] / e.h * 100) + '%', width: (b[2] / e.w * 100) + '%', height: (b[3] / e.h * 100) + '%' });
}
function clearSel() { if (sel) { sel.box.remove(); sel = null; } if (!editing) hideSelbar(); }
function hideSelbar() { $('#selbar').classList.add('hidden'); }
function showSelbar() {
  if (!sel) return;
  const bar = $('#selbar'); bar.innerHTML = ''; bar.classList.remove('hidden');
  const pv = sel.pv, pid = pv.entry.id; const anns = selAnns();
  const mk = (label, fn) => bar.append(el('button', { onclick: fn }, label));
  mk('Delete', () => { checkpoint([pid]); removeAnns(pid, sel.ids); clearSel(); renderAnn(pv); });
  mk('Duplicate', () => {
    checkpoint([pid]); const ids = [];
    for (const a of anns) { const c = clone(a); c.id = C.uid(); moveAnn(c, 12, 12); addAnn(pid, c); ids.push(c.id); }
    renderAnn(pv); select(pv, ids);
  });
  if (anns.length === 1 && anns[0].type === 'text') mk('Edit text', () => { const a = anns[0]; clearSel(); startEdit(pv, a); });
  const colors = anns.every(isHlLayer) ? HLCOLORS : PENCOLORS;
  if (anns.some(a => a.type !== 'image' && a.type !== 'white')) {
    for (const c of colors) bar.append(el('button', { class: 'sw', style: `background:${c}`, onclick: () => {
      checkpoint([pid]); for (const a of selAnns()) if (a.color && a.type !== 'white') { a.color = c; a.t = Date.now(); } markDirty(); renderAnn(pv); } }));
  }
  posBar(bar, sel.box.getBoundingClientRect());
}

/* ---------------- pinch zoom / stylus scroll prevention ---------------- */
function setupGestures() {
  const sc_ = $('#scroller'), pages = $('#pages');
  let P = null;
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const mid = (t) => [(t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2];
  sc_.addEventListener('touchstart', e => {
    const stylus = [...e.touches].some(t => t.touchType === 'stylus');
    if (stylus && tool !== 'hand') { e.preventDefault(); return; }
    if (e.touches.length === 2 && !stylus) {
      e.preventDefault();
      if (gesture) cancelGesture();
      const r = sc_.getBoundingClientRect(); const m = mid(e.touches);
      P = { d0: dist(e.touches), m0: m, z0: zoom, sl: sc_.scrollLeft, st: sc_.scrollTop, r, f: 1, m: m };
      pinchActive = true;
    }
  }, { passive: false });
  sc_.addEventListener('touchmove', e => {
    const stylus = [...e.touches].some(t => t.touchType === 'stylus');
    if (stylus && tool !== 'hand') { e.preventDefault(); return; }
    if (P && e.touches.length === 2) {
      e.preventDefault();
      P.f = clamp(dist(e.touches) / P.d0 * P.z0, 0.4, 6) / P.z0; P.m = mid(e.touches);
      const ox = P.m0[0] - P.r.left + P.sl, oy = P.m0[1] - P.r.top + P.st;
      const tx = P.m[0] - P.m0[0], ty = P.m[1] - P.m0[1];
      pages.style.transformOrigin = `${ox}px ${oy}px`;
      pages.style.transform = `translate(${tx}px,${ty}px) scale(${P.f})`;
      zoomInd(P.z0 * P.f);
    }
  }, { passive: false });
  const end = (e) => {
    if (!P || e.touches.length >= 2) return;
    const p = P; P = null;
    pages.style.transform = ''; pages.style.transformOrigin = '';
    const ox = p.m0[0] - p.r.left + p.sl, oy = p.m0[1] - p.r.top + p.st;
    setZoom(p.z0 * p.f, ox, oy, p.m[0] - p.r.left, p.m[1] - p.r.top);
    setTimeout(() => { pinchActive = false; }, 80);
  };
  sc_.addEventListener('touchend', end); sc_.addEventListener('touchcancel', end);
  // Mac trackpad pinch / ctrl+wheel
  sc_.addEventListener('wheel', e => {
    if (!e.ctrlKey && !e.metaKey) return; e.preventDefault();
    const r = sc_.getBoundingClientRect(); const mx = e.clientX - r.left, my = e.clientY - r.top;
    setZoom(zoom * Math.exp(-e.deltaY * 0.01), mx + sc_.scrollLeft, my + sc_.scrollTop, mx, my);
  }, { passive: false });
  let st;
  sc_.addEventListener('scroll', () => { updCur(); clearTimeout(st); st = setTimeout(() => { if (sel) showSelbar(); }, 150); if (sel) hideSelbar(); }, { passive: true });
  // safari desktop gesture events
  document.addEventListener('gesturestart', e => e.preventDefault());
}
function setZoom(z, ox, oy, vx, vy) {
  const sc_ = $('#scroller');
  z = clamp(z, 0.4, 6); const f = z / zoom; zoom = z;
  layout();
  sc_.scrollLeft = ox * f - vx; sc_.scrollTop = oy * f - vy;
  if (sel) placeSel(); if (editing) editing.place();
  zoomInd(z);
}
let zt;
function zoomInd(z) { const n = $('#zoomind'); n.textContent = Math.round(z * 100) + '%'; n.classList.add('show'); clearTimeout(zt); zt = setTimeout(() => n.classList.remove('show'), 900); }

/* ---------------- navigation ---------------- */
function updCur() {
  if (!pvs.length) return;
  const sc_ = $('#scroller'); const mid = sc_.getBoundingClientRect().top + sc_.clientHeight * 0.35;
  let lo = 0, hi = pvs.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (pvs[m].el.getBoundingClientRect().top <= mid) lo = m; else hi = m - 1; }
  if (lo !== curIdx) { curIdx = lo; doc.lastPage = lo; markDirty(); updMark(); highlightThumb(); }
  $('#pageind').textContent = `${curIdx + 1} / ${pvs.length}`;
}
function goPage(i, smooth = true) {
  i = clamp(i | 0, 0, pvs.length - 1); const pv = pvs[i]; if (!pv) return;
  const sc_ = $('#scroller');
  sc_.scrollTo({ top: pv.el.offsetTop - 74, behavior: smooth ? 'smooth' : 'auto' });
  curIdx = i; $('#pageind').textContent = `${i + 1} / ${pvs.length}`; updMark(); highlightThumb();
  if (window.matchMedia('(max-width:820px)').matches) $('#sidebar').classList.add('hidden');
}
function flashRects(pv, rects) {
  for (const r of rects) {
    const f = el('div', { class: 'flash', style: `left:${r[0] / pv.entry.w * 100}%;top:${r[1] / pv.entry.h * 100}%;width:${r[2] / pv.entry.w * 100}%;height:${r[3] / pv.entry.h * 100}%` });
    pv.el.append(f); setTimeout(() => f.remove(), 2400);
  }
}
function updMark() {
  if (!doc || !pvs[curIdx]) return;
  const on = doc.bookmarks.includes(pvs[curIdx].entry.id);
  const b = $('#bMark'); b.classList.toggle('on', on);
  b.querySelector('path').setAttribute('fill', on ? 'currentColor' : 'none');
}

/* ================= TOOLBAR ================= */
const TOOLS = [
  ['hand', 'Read / scroll', '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V11m0-6.5a1.5 1.5 0 0 1 3 0V11m0-5a1.5 1.5 0 0 1 3 0v6m0-3.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-1.5a6 6 0 0 1-5-2.7L4.6 14.6a1.6 1.6 0 0 1 2.6-1.8L8 14"/>'],
  ['pen', 'Pen', '<path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19z"/><path d="M14.5 6.5l3 3"/>'],
  ['hl', 'Highlighter', '<path d="M9 14l-3 3v3h3l3-3"/><path d="M9 14l7.5-9.5a2 2 0 0 1 3 0l1 1a2 2 0 0 1 0 3L12 17"/><path d="M3 21h18" stroke-width="2.5"/>'],
  ['eraser', 'Eraser', '<path d="M7 20h13"/><path d="M4.5 13.5l8-8a2 2 0 0 1 2.8 0l3.2 3.2a2 2 0 0 1 0 2.8L11 19h-4l-2.5-2.5a2 2 0 0 1 0-3z"/>'],
  ['lasso', 'Lasso select', '<path d="M12 4c5 0 8.5 2.3 8.5 5.5S17 15 12 15c-1.3 0-2.6-.2-3.7-.5"/><path d="M5.2 12.5C4 11.6 3.5 10.6 3.5 9.5 3.5 6.3 7 4 12 4" stroke-dasharray="2 2.5"/><circle cx="6.5" cy="15.5" r="2"/><path d="M6.5 17.5c0 2-1 3-2.5 3.5"/>'],
  ['text', 'Text box', '<path d="M5 6V4.5h14V6M12 4.5v15M9 19.5h6"/>'],
  ['edit', 'Edit printed text', '<path d="M3 7V5h9v2M7.5 5v12M5.5 17h4"/><path d="M13 20l.7-3 6-6a1.6 1.6 0 0 1 2.3 2.3l-6 6z"/>'],
  ['shape', 'Shapes & arrows', '<path d="M4 20L15 9"/><path d="M10 9h5v5"/><circle cx="17.5" cy="17.5" r="3"/><rect x="3.5" y="3.5" width="6" height="6" rx="1"/>'],
  ['white', 'Whiteout', '<rect x="3.5" y="6.5" width="17" height="11" rx="1.5"/><path d="M7 10h6M7 13.5h9" stroke-dasharray="1.5 2"/>'],
  ['image', 'Insert image / screenshot', '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="M20.5 16l-5-5-8.5 8.5"/>'],
  ['page', 'Insert blank page', '<path d="M6 3.5h8l4 4v13H6z"/><path d="M14 3.5v4h4M12 11v6M9 14h6"/>'],
];
function buildTools() {
  const host = $('#tools'); host.innerHTML = '';
  for (const [id, title, icon] of TOOLS) {
    const b = el('button', { class: 'tool', title, 'data-t': id, html: ICON(icon) });
    if (id === 'pen' || id === 'hl') b.append(el('span', { class: 'dot' }));
    b.addEventListener('click', () => {
      if (id === 'image') return $('#fImg').click();
      if (id === 'page') return insertBlankMenu(b);
      setTool(id);
    });
    host.append(b);
  }
}
function setTool(id) {
  if (editing) commitEdit();
  tool = id; clearSel();
  document.querySelectorAll('.tool').forEach(b => b.classList.toggle('on', b.dataset.t === id));
  const pd = $('.tool[data-t=pen] .dot'); if (pd) pd.style.background = S.pen.color;
  const hd = $('.tool[data-t=hl] .dot'); if (hd) hd.style.background = S.hl.color;
  const drawCls = S.fingerDraw && DRAW_TOOLS.has(id);
  pvs.forEach(pv => pv.el.classList.toggle('draw', drawCls));
  $('#scroller').style.cursor = id === 'hand' ? '' : 'crosshair';
  buildOpts();
}
function swatches(list, cur, onPick, custom = true, labels) {
  const out = [];
  for (const c of list) {
    const b = el('button', { class: 'sw' + (c === cur ? ' on' : ''), style: `background:${c}`, title: labels ? labels[c] || '' : c });
    b.addEventListener('click', () => onPick(c)); out.push(b);
  }
  if (custom) {
    const b = el('label', { class: 'sw custom' + (list.includes(cur) ? '' : ' on'), title: 'Custom color' });
    const inp = el('input', { type: 'color', value: cur }); inp.addEventListener('input', () => onPick(inp.value)); b.append(inp); out.push(b);
  }
  return out;
}
function widths(list, cur, onPick, isHl) {
  return list.map(w => {
    const b = el('button', { class: 'wd' + (Math.abs(w - cur) < 1e-6 ? ' on' : '') });
    b.append(el('i', { style: `height:${Math.max(1.5, Math.min(12, isHl ? w / 1.6 : w * 1.6))}px;${isHl ? 'opacity:.5;background:' + S.hl.color : ''}` }));
    b.addEventListener('click', () => onPick(w)); return b;
  });
}
function chip(label, on, fn) { const b = el('button', { class: 'chip' + (on ? ' on' : '') }, label); b.addEventListener('click', fn); return b; }
function buildOpts() {
  const o = $('#opts'); o.innerHTML = '';
  const set = (k, v) => { Object.assign(S[k], v); saveSettings(); setTool(tool); };
  if (tool === 'hand') o.append(el('span', { class: 'hint' }, S.fingerDraw ? 'Read mode — scroll with one finger' : 'Read mode. Pencil draws with any tool; fingers always scroll & pinch.'));
  if (tool === 'pen') o.append(...swatches(PENCOLORS, S.pen.color, c => set('pen', { color: c })), el('div', { class: 'sep' }), ...widths([0.8, 1.6, 2.8, 4.5], S.pen.w, w => set('pen', { w })));
  if (tool === 'hl') {
    o.append(...swatches(HLCOLORS, S.hl.color, c => set('hl', { color: c }), true, doc && doc.hlLabels));
    const lab = doc && doc.hlLabels[S.hl.color]; if (lab) o.append(el('span', { class: 'lbl' }, lab));
    o.append(el('div', { class: 'sep' }), chip('Snap to text', S.hl.snap, () => set('hl', { snap: !S.hl.snap })));
    o.append(chip('Straight lines', S.hl.straight, () => set('hl', { straight: !S.hl.straight })));
    o.append(...widths([8, 12, 18], S.hl.w, w => set('hl', { w }), true));
  }
  if (tool === 'eraser') o.append(chip('Erase everything', !S.eraser.hlOnly, () => set('eraser', { hlOnly: false })), chip('Highlights only', S.eraser.hlOnly, () => set('eraser', { hlOnly: true })), el('span', { class: 'hint' }, 'Swipe over marks to remove them'));
  if (tool === 'lasso') o.append(el('span', { class: 'hint' }, 'Circle marks (or tap one) to move, resize, recolor, duplicate or delete'));
  if (tool === 'text') {
    o.append(...swatches(PENCOLORS, S.text.color, c => set('text', { color: c })), el('div', { class: 'sep' }));
    for (const z of [8, 10, 11, 13, 16, 20]) o.append(chip(z + 'pt', S.text.size === z, () => set('text', { size: z })));
    o.append(el('div', { class: 'sep' }), chip('No fill', !S.text.bg, () => set('text', { bg: null })), chip('White', S.text.bg === '#ffffff', () => set('text', { bg: '#ffffff' })), chip('Yellow', S.text.bg === '#fff3b0', () => set('text', { bg: '#fff3b0' })));
  }
  if (tool === 'edit') o.append(el('span', { class: 'hint' }, 'Tap any printed line to white it out and retype it — perfect for updating outdated facts'));
  if (tool === 'shape') {
    for (const [k, l] of [['arrow', 'Arrow'], ['line', 'Line'], ['rect', 'Box'], ['ellipse', 'Circle']]) o.append(chip(l, S.shape.kind === k, () => set('shape', { kind: k })));
    o.append(el('div', { class: 'sep' }), ...swatches(PENCOLORS, S.shape.color, c => set('shape', { color: c })), ...widths([0.8, 1.6, 2.8], S.shape.w, w => set('shape', { w })));
  }
  if (tool === 'white') o.append(...swatches(['#ffffff', '#fdf6e3', '#f2f2f2'], S.white.color, c => set('white', { color: c })), el('span', { class: 'hint' }, 'Drag a box to cover anything'));
}
async function insertBlankMenu(anchor) {
  const style = await menuPick(anchor, [['blank', 'Blank page'], ['lined', 'Lined page'], ['grid', 'Grid page'], ['dots', 'Dotted page']]);
  if (style) insertBlank(curIdx + 1, style);
}
function insertBlank(at, style) {
  const ref = doc.pages[clamp(at - 1, 0, doc.pages.length - 1)];
  checkpoint([], true);
  doc.pages.splice(at, 0, { id: C.uid(), src: 'blank', style, w: ref.w, h: ref.h }); doc.pagesT = Date.now(); markDirty();
  buildPages(); goPage(at); toast(`Inserted ${style} page ${at + 1}`);
  if (S.sideTab === 'pages') renderSidebar();
}

/* ---------------- menus ---------------- */
function menuPick(anchor, items) {
  return new Promise(res => {
    const scrim = el('div', { id: 'scrim' }); const m = el('div', { id: 'menu' });
    const close = (v) => { scrim.remove(); m.remove(); res(v); };
    scrim.addEventListener('pointerdown', () => close(null));
    for (const it of items) {
      if (it === '-') { m.append(el('hr')); continue; }
      const [val, label, toggle] = it;
      const b = el('button', {}, label);
      if (toggle !== undefined) b.append(el('span', { class: 'tg' + (toggle ? ' on' : '') }));
      b.addEventListener('click', () => close(val)); m.append(b);
    }
    document.body.append(scrim, m);
    const r = anchor.getBoundingClientRect();
    m.style.top = Math.min(r.bottom + 6, innerHeight - m.offsetHeight - 10) + 'px';
    m.style.left = clamp(r.right - m.offsetWidth, 8, innerWidth - m.offsetWidth - 8) + 'px';
  });
}
async function moreMenu() {
  const v = await menuPick($('#bMore'), [
    ['export', '⬇︎  Export PDF with my notes'], ['exportRange', '⬇︎  Export some pages…'], ['exportHl', '☰  Export highlights (text)'], '-',
    ['syncSave', '⇪  Save sync file (for MacBook / backup)'], ['syncLoad', '⇩  Load sync file'], '-',
    ['finger', 'Draw with finger', S.fingerDraw], ['night', 'Night mode', S.night], ['fit', '↔  Reset zoom (fit width)'], ['goto', '#  Go to page…'], ['rename', '✎  Rename'],
  ]);
  if (!v) return;
  if (v === 'export') doExport();
  if (v === 'exportRange') {
    const r = await ask('Export pages', `${curIdx + 1}-${Math.min(pvs.length, curIdx + 10)}`, 'e.g. 12-30');
    if (!r) return; const m = r.match(/(\d+)\s*[-–]\s*(\d+)/) || r.match(/(\d+)/);
    if (!m) return; const a = +m[1] - 1, b = m[2] ? +m[2] - 1 : a; doExport(clamp(Math.min(a, b), 0, pvs.length - 1), clamp(Math.max(a, b), 0, pvs.length - 1));
  }
  if (v === 'exportHl') { const md = GreatNotesExport.exportHighlightsMarkdown(doc, i => String(i + 1)); shareOrDownload(new TextEncoder().encode(md), doc.name + ' - highlights.md', 'text/markdown'); }
  if (v === 'syncSave') syncSave();
  if (v === 'syncLoad') $('#fSync').click();
  if (v === 'finger') { S.fingerDraw = !S.fingerDraw; saveSettings(); setTool(tool); toast(S.fingerDraw ? 'Finger draws. Scroll & zoom with two fingers.' : 'Only Apple Pencil draws. Fingers scroll.'); }
  if (v === 'night') { S.night = !S.night; saveSettings(); document.body.classList.toggle('night', S.night); }
  if (v === 'fit') { const sc_ = $('#scroller'); const pv = pvs[curIdx]; zoom = 1; layout(); sc_.scrollLeft = 0; goPage(curIdx, false); }
  if (v === 'goto') gotoPrompt();
  if (v === 'rename') { const n = await ask('Rename', doc.name); if (n) { doc.name = n.trim(); $('#docTitle').textContent = doc.name; markDirty(); } }
}
async function gotoPrompt() { const r = await ask('Go to page', '', `1 – ${pvs.length}`); if (r && +r) goPage(+r - 1); }

/* ---------------- export ---------------- */
async function doExport(from, to) {
  flush();
  toast('Building PDF…', 0);
  try {
    const blob = await getFile(doc.fileId); const bytes = new Uint8Array(await blob.arrayBuffer());
    const out = await GreatNotesExport.exportPdf(bytes, doc, { from, to, onProgress: (d, t) => toast(`Building PDF… ${d}/${t} pages`, 0) });
    toast('PDF ready ✓');
    const nm = doc.name + (from != null ? ` (pages ${from + 1}-${to + 1})` : ' (annotated)') + '.pdf';
    await shareOrDownload(out, nm, 'application/pdf');
  } catch (e) { console.error(e); toast('Export failed: ' + (e.message || e), 6000); }
}

/* ---------------- sync ---------------- */
async function syncSave() {
  await flush();
  const data = { greatnotes: 1, fp: doc.fp, name: doc.name, pages: doc.pages, pagesT: doc.pagesT, ann: doc.ann, del: doc.del, bookmarks: doc.bookmarks, hlLabels: doc.hlLabels, updated: doc.updated, savedAt: Date.now() };
  const nm = doc.name.replace(/[^\w\- ]+/g, '').trim() + '.greatnotes.json';
  await shareOrDownload(new TextEncoder().encode(JSON.stringify(data)), nm, 'application/json');
  toast('Save it to iCloud Drive, then use “Load sync file” on the other device.', 5000);
}
function mergeInto(local, remote) {
  let added = 0, changed = 0;
  const del = { ...(local.del || {}) };
  for (const k in remote.del || {}) del[k] = Math.max(del[k] || 0, remote.del[k]);
  if ((remote.pagesT || 0) > (local.pagesT || 0)) { local.pages = remote.pages; local.pagesT = remote.pagesT; }
  const pids = new Set([...Object.keys(local.ann || {}), ...Object.keys(remote.ann || {})]);
  const ann = {};
  for (const pid of pids) {
    const m = new Map();
    for (const a of local.ann[pid] || []) m.set(a.id, a);
    for (const a of remote.ann[pid] || []) {
      const cur = m.get(a.id);
      if (!cur) { m.set(a.id, a); added++; } else if ((a.t || 0) > (cur.t || 0)) { m.set(a.id, a); changed++; }
    }
    ann[pid] = [...m.values()].filter(a => !(del[a.id] && del[a.id] >= (a.t || 0))).sort((a, b) => (a.t || 0) - (b.t || 0));
  }
  local.ann = ann; local.del = del;
  if ((remote.updated || 0) > (local.updated || 0)) { local.bookmarks = remote.bookmarks || local.bookmarks; local.hlLabels = remote.hlLabels || local.hlLabels; }
  local.updated = Date.now();
  return { added, changed };
}
async function syncLoad(file) {
  let data; try { data = JSON.parse(await file.text()); } catch (e) { return toast('That is not a GreatNotes sync file'); }
  if (!data.greatnotes) return toast('That is not a GreatNotes sync file');
  if (doc) await flush();
  const target = (await getDocs()).find(d => d.fp === data.fp);
  if (!target) return toast(`Import the PDF “${data.name}” on this device first, then load the sync file.`, 6000);
  const r = mergeInto(target, data);
  await putDoc(target);
  toast(`Synced ✓  ${r.added} new, ${r.changed} updated`, 4000);
  if (doc && doc.id === target.id) { const keep = curIdx; await openDoc(target.id); goPage(keep, false); }
  else if (!$('#library').classList.contains('hidden')) showLibrary();
}

/* ================= SIDEBAR ================= */
let outlineCache = null;
async function getOutline() {
  if (outlineCache) return outlineCache;
  const ol = await pdf.getOutline().catch(() => null) || [];
  const resolve = async (items) => {
    const out = [];
    for (const it of items) {
      let n = null;
      try {
        let dest = it.dest; if (typeof dest === 'string') dest = await pdf.getDestination(dest);
        if (Array.isArray(dest)) { const ref = dest[0]; n = typeof ref === 'object' ? (await pdf.getPageIndex(ref)) + 1 : ref + 1; }
      } catch (e) {}
      out.push({ title: it.title, n, kids: it.items && it.items.length ? await resolve(it.items) : [] });
    }
    return out;
  };
  outlineCache = await resolve(ol); return outlineCache;
}
const idxOfPdfPage = (n) => doc.pages.findIndex(p => p.src === 'pdf' && p.n === n);
function renderSidebar() {
  const tab = S.sideTab;
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  const body = $('#sbbody'); body.innerHTML = ''; body.scrollTop = 0;
  ({ toc: sbToc, pages: sbPages, marks: sbMarks, hl: sbHl, search: sbSearch })[tab](body);
}
async function sbToc(body) {
  const ol = await getOutline();
  if (!ol.length) { body.append(el('div', { class: 'muted' }, 'This PDF has no table of contents. Use Search or bookmarks instead.')); return; }
  const mk = (items, host) => {
    for (const it of items) {
      const wrap = el('div', { class: 'ol' }); const kids = el('div', { class: 'kids hidden' });
      const tw = el('span', { class: 'tw' }, it.kids.length ? '▸' : '');
      const idx = it.n ? idxOfPdfPage(it.n) : -1;
      const row = el('div', { class: 'row' }, tw, el('span', {}, it.title), el('span', { class: 'pg' }, idx >= 0 ? String(idx + 1) : ''));
      tw.addEventListener('click', e => { e.stopPropagation(); kids.classList.toggle('hidden'); tw.textContent = kids.classList.contains('hidden') ? '▸' : '▾'; });
      row.addEventListener('click', () => { if (idx >= 0) goPage(idx); });
      wrap.append(row, kids); host.append(wrap);
      if (it.kids.length) mk(it.kids, kids);
    }
  };
  mk(ol, body);
}
let thumbIO, selPages = new Set();
function sbPages(body) {
  const tools = el('div', { class: 'sbtools' });
  const tb = (label, fn, cls = 'ghost') => { const b = el('button', { class: 'btn ' + cls }, label); b.addEventListener('click', fn); tools.append(b); };
  const targets = () => selPages.size ? [...selPages].map(id => doc.pages.findIndex(p => p.id === id)).filter(i => i >= 0).sort((a, b) => a - b) : [curIdx];
  tb('+ Blank after', async (e) => { const s = await menuPick(e.currentTarget, [['blank', 'Blank'], ['lined', 'Lined'], ['grid', 'Grid'], ['dots', 'Dotted']]); if (s) insertBlank(curIdx + 1, s); });
  tb('Duplicate', () => {
    const t = targets(); checkpoint(t.map(i => doc.pages[i].id), true);
    let off = 0;
    for (const i of t) {
      const src = doc.pages[i + off]; const cp = { ...src, id: C.uid() };
      doc.ann[cp.id] = clone(doc.ann[src.id] || []).map(a => ({ ...a, id: C.uid(), t: Date.now() }));
      doc.pages.splice(i + off + 1, 0, cp); off++;
    }
    doc.pagesT = Date.now(); markDirty(); selPages.clear(); buildPages(); goPage(t[0] + 1, false); renderSidebar();
  });
  tb('Move up', () => movePages(-1)); tb('Move down', () => movePages(1));
  tb('Move to…', async () => { const r = await ask('Move selected pages to position', String(curIdx + 1)); if (r && +r) movePagesTo(+r - 1); });
  tb('Delete', async () => {
    const t = targets();
    if (t.length >= doc.pages.length) return toast("Can't delete every page");
    if (!(await confirmBox(`Delete ${t.length} page${t.length > 1 ? 's' : ''}?`, 'You can undo this. The original PDF file is not changed.', 'Delete', true))) return;
    checkpoint([], true); const ids = new Set(t.map(i => doc.pages[i].id));
    doc.pages = doc.pages.filter(p => !ids.has(p.id)); doc.pagesT = Date.now(); doc.bookmarks = doc.bookmarks.filter(b => !ids.has(b));
    selPages.clear(); markDirty(); buildPages(); goPage(Math.min(t[0], doc.pages.length - 1), false); renderSidebar();
  }, 'danger');
  body.append(tools, el('div', { class: 'muted', style: 'padding:6px 12px' }, 'Tap = go to page · long-press = select several'));
  const grid = el('div', { id: 'thumbs' }); body.append(grid);
  if (thumbIO) thumbIO.disconnect();
  thumbIO = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { thumbIO.unobserve(e.target); drawThumb(e.target); } }), { root: body, rootMargin: '300px' });
  doc.pages.forEach((p, i) => {
    const t = el('div', { class: 'thumb' + (i === curIdx ? ' cur' : '') + (selPages.has(p.id) ? ' sel' : ''), 'data-i': i },
      el('div', { class: 'tb', style: `aspect-ratio:${p.w}/${p.h}` }), el('span', {}, String(i + 1) + (p.src === 'blank' ? ' · note' : '')));
    let lp;
    t.addEventListener('pointerdown', () => { lp = setTimeout(() => { lp = 'done'; toggleSelPage(p.id, t); }, 450); });
    t.addEventListener('pointerup', () => { if (lp === 'done') return; clearTimeout(lp); if (selPages.size) toggleSelPage(p.id, t); else goPage(i); });
    t.addEventListener('pointerleave', () => { if (lp !== 'done') clearTimeout(lp); });
    t.addEventListener('contextmenu', e => e.preventDefault());
    grid.append(t); thumbIO.observe(t);
  });
  setTimeout(() => { const c = grid.querySelector('.cur'); if (c) c.scrollIntoView({ block: 'center' }); }, 30);
}
function toggleSelPage(id, t) { if (selPages.has(id)) selPages.delete(id); else selPages.add(id); t.classList.toggle('sel', selPages.has(id)); }
function movePages(dir) {
  const t = selPages.size ? [...selPages].map(id => doc.pages.findIndex(p => p.id === id)).sort((a, b) => a - b) : [curIdx];
  if ((dir < 0 && t[0] === 0) || (dir > 0 && t[t.length - 1] === doc.pages.length - 1)) return;
  checkpoint([], true);
  const order = dir < 0 ? t : t.slice().reverse();
  for (const i of order) { const [p] = doc.pages.splice(i, 1); doc.pages.splice(i + dir, 0, p); }
  doc.pagesT = Date.now(); markDirty(); buildPages(); goPage(t[0] + dir, false); renderSidebar();
}
function movePagesTo(pos) {
  const ids = selPages.size ? [...selPages] : [doc.pages[curIdx].id];
  checkpoint([], true);
  const moving = doc.pages.filter(p => ids.includes(p.id)); const rest = doc.pages.filter(p => !ids.includes(p.id));
  pos = clamp(pos, 0, rest.length); rest.splice(pos, 0, ...moving); doc.pages = rest;
  doc.pagesT = Date.now(); selPages.clear(); markDirty(); buildPages(); goPage(pos, false); renderSidebar();
}
async function drawThumb(t) {
  const i = +t.dataset.i; const p = doc.pages[i]; if (!p) return;
  const W = 140, k = W / p.w; const c = document.createElement('canvas'); c.width = W; c.height = Math.round(p.h * k);
  const ctx = c.getContext('2d');
  try {
    if (p.src === 'pdf') { const pg = await pdf.getPage(p.n); await pg.render({ canvasContext: ctx, viewport: pg.getViewport({ scale: k }) }).promise; }
    else drawBlank(ctx, p, k);
    // annotations overlay (cheap)
    const anns = doc.ann[p.id] || [];
    if (anns.length) {
      const svg = sv('svg', { xmlns: SVGNS, viewBox: `0 0 ${p.w} ${p.h}`, width: c.width, height: c.height });
      for (const a of anns) if (a.type !== 'image') { const n = annNode(a); if (n) svg.append(n); }
      const img = new Image(); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
      await img.decode().catch(() => {}); ctx.globalCompositeOperation = 'multiply'; ctx.drawImage(img, 0, 0);
    }
    c.toBlob(b => { const tb = t.querySelector('.tb'); tb.style.backgroundImage = `url(${URL.createObjectURL(b)})`; }, 'image/jpeg', 0.7);
  } catch (e) {}
}
function highlightThumb() {
  if (S.sideTab !== 'pages' || $('#sidebar').classList.contains('hidden')) return;
  document.querySelectorAll('.thumb.cur').forEach(t => t.classList.remove('cur'));
  const t = document.querySelector(`.thumb[data-i="${curIdx}"]`); if (t) t.classList.add('cur');
}
async function sbMarks(body) {
  const ids = doc.bookmarks.filter(id => doc.pages.some(p => p.id === id));
  if (!ids.length) { body.append(el('div', { class: 'muted' }, 'No bookmarks yet. Tap the bookmark icon at the top to mark the page you are on.')); return; }
  const ol = await getOutline();
  const flat = []; const walk = (l, d) => l.forEach(x => { if (x.n) flat.push({ ...x, d }); walk(x.kids, d + 1); }); walk(ol, 0);
  const rows = ids.map(id => doc.pages.findIndex(p => p.id === id)).sort((a, b) => a - b);
  for (const i of rows) {
    const p = doc.pages[i]; let title = p.src === 'blank' ? 'Note page' : '';
    if (p.src === 'pdf') { const sec = flat.filter(x => x.n <= p.n).pop(); title = sec ? sec.title : ''; try { const it = await getText(p.n); if (it[0]) title = (title ? title + ' — ' : '') + it[0].str.slice(0, 60); } catch (e) {} }
    const row = el('div', { class: 'row' }, el('span', { html: '🔖' }), el('span', {}, title || 'Page ' + (i + 1)), el('span', { class: 'pg' }, String(i + 1)));
    row.addEventListener('click', () => goPage(i)); body.append(row);
  }
}
let hlFilter = null;
function sbHl(body) {
  const all = [];
  doc.pages.forEach((p, i) => (doc.ann[p.id] || []).forEach(a => { if (isHlLayer(a)) all.push({ a, i }); }));
  const f = el('div', { class: 'filters' });
  const counts = {}; all.forEach(x => counts[x.a.color] = (counts[x.a.color] || 0) + 1);
  f.append(chip(`All (${all.length})`, !hlFilter, () => { hlFilter = null; renderSidebar(); }));
  const colors = [...new Set([...Object.keys(doc.hlLabels), ...Object.keys(counts)])];
  for (const c of colors) {
    if (!counts[c]) continue;
    const ch = chip('', hlFilter === c, () => { hlFilter = hlFilter === c ? null : c; renderSidebar(); });
    ch.append(el('i', { style: 'background:' + c }), `${doc.hlLabels[c] || 'Other'} (${counts[c]})`); f.append(ch);
  }
  const ed = el('button', { class: 'chip' }, '✎ Labels'); ed.addEventListener('click', editLabels); f.append(ed);
  const ex = el('button', { class: 'chip' }, '⬇︎ Export'); ex.addEventListener('click', () => shareOrDownload(new TextEncoder().encode(GreatNotesExport.exportHighlightsMarkdown(doc, i => String(i + 1))), doc.name + ' - highlights.md', 'text/markdown')); f.append(ex);
  body.append(f);
  const list = all.filter(x => !hlFilter || x.a.color === hlFilter);
  if (!list.length) body.append(el('div', { class: 'muted' }, 'No highlights yet. Pick the highlighter and drag across text — each color can mean something (e.g. pink = weak spot), and they all collect here.'));
  for (const { a, i } of list) {
    const row = el('div', { class: 'row hlrow' }, el('span', { class: 'bar', style: 'background:' + a.color }),
      el('span', { class: 'tx' }, a.text || '(handwritten highlight)'), el('span', { class: 'pg' }, 'p.' + (i + 1)));
    row.addEventListener('click', () => { goPage(i); setTimeout(() => { const pv = pvs[i]; flashRects(pv, a.type === 'hl' ? a.rects : [annBox(a)]); }, 350); });
    body.append(row);
  }
}
async function editLabels() {
  const res = await modal((b, close) => {
    b.append(el('h3', {}, 'What does each color mean?'));
    const inputs = {};
    for (const c of HLCOLORS) { const inp = el('input', { value: doc.hlLabels[c] || '' }); inputs[c] = inp; b.append(el('div', { class: 'lrow' }, el('i', { style: 'background:' + c }), inp)); }
    b.append(el('div', { class: 'acts' }, el('button', { class: 'btn ghost', onclick: () => close(null) }, 'Cancel'),
      el('button', { class: 'btn', onclick: () => { const o = {}; for (const c in inputs) o[c] = inputs[c].value.trim(); close(o); } }, 'Save')));
  });
  if (res) { doc.hlLabels = { ...doc.hlLabels, ...res }; markDirty(); renderSidebar(); buildOpts(); }
}
let searchToken = 0, lastQuery = '';
function sbSearch(body) {
  const inp = el('input', { type: 'search', placeholder: 'Search the whole PDF + your notes', value: lastQuery, enterkeyhint: 'search' });
  const res = el('div'); const stat = el('div', { class: 'muted', style: 'padding:8px 14px' });
  body.append(el('div', { id: 'searchbox' }, inp), stat, res);
  let t; inp.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => runSearch(inp.value, res, stat), 300); });
  setTimeout(() => inp.focus(), 60);
  if (lastQuery) runSearch(lastQuery, res, stat);
}
async function runSearch(q, res, stat) {
  lastQuery = q; const tok = ++searchToken; res.innerHTML = ''; q = q.trim();
  if (q.length < 2) { stat.textContent = ''; return; }
  const ql = q.toLowerCase(); let hits = 0;
  const snippet = (s, k) => { const a = Math.max(0, k - 40), b = Math.min(s.length, k + q.length + 60); return (a ? '…' : '') + esc(s.slice(a, k)) + '<mark>' + esc(s.slice(k, k + q.length)) + '</mark>' + esc(s.slice(k + q.length, b)) + (b < s.length ? '…' : ''); };
  for (let i = 0; i < doc.pages.length; i++) {
    if (tok !== searchToken) return;
    const p = doc.pages[i];
    // user notes
    for (const a of doc.ann[p.id] || []) {
      const s = a.type === 'text' ? a.text : null; if (!s) continue;
      const k = s.toLowerCase().indexOf(ql); if (k < 0) continue;
      hits++; const row = el('div', { class: 'row res' }, el('span', { class: 'sn', html: '📝 ' + snippet(s, k) }), el('span', { class: 'pg' }, 'p.' + (i + 1)));
      row.addEventListener('click', () => { goPage(i); setTimeout(() => flashRects(pvs[i], [annBox(a)]), 350); }); res.append(row);
    }
    if (p.src !== 'pdf') continue;
    const items = await getText(p.n);
    const full = items.map(x => x.str).join(' '); const fl = full.toLowerCase();
    let k = fl.indexOf(ql), perPage = 0;
    while (k >= 0 && perPage < 5) {
      hits++; perPage++;
      let acc = 0, it = null; for (const x of items) { if (k < acc + x.str.length + 1) { it = x; break; } acc += x.str.length + 1; }
      const row = el('div', { class: 'row res' }, el('span', { class: 'sn', html: snippet(full, k) }), el('span', { class: 'pg' }, 'p.' + (i + 1)));
      const box = it ? [it.x, it.y, it.w, it.h] : null;
      row.addEventListener('click', () => { goPage(i); if (box) setTimeout(() => flashRects(pvs[i], [box]), 350); });
      res.append(row); k = fl.indexOf(ql, k + ql.length);
    }
    if (i % 20 === 0) { stat.textContent = `Searching… page ${i + 1}/${doc.pages.length} · ${hits} found`; await new Promise(r => setTimeout(r, 0)); }
  }
  if (tok === searchToken) stat.textContent = hits ? `${hits} result${hits > 1 ? 's' : ''}` : 'No results';
}

/* ================= IMAGES / PASTE ================= */
async function insertImageFile(file) {
  const url = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(file); });
  const img = new Image(); img.src = url; await img.decode();
  const max = 1600; let w = img.naturalWidth, h = img.naturalHeight; const k = Math.min(1, max / Math.max(w, h));
  const c = el('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
  const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0, c.width, c.height);
  const png = /png|gif/i.test(file.type) && c.width * c.height < 1.5e6;
  const src = c.toDataURL(png ? 'image/png' : 'image/jpeg', 0.85);
  const pv = pvs[curIdx]; const pid = pv.entry.id;
  const W = pv.entry.w * 0.6; const H = W * c.height / c.width;
  // place in the visible part of the page
  const sc_ = $('#scroller').getBoundingClientRect(); const pr = pv.el.getBoundingClientRect();
  const visTop = Math.max(0, (sc_.top - pr.top) / pr.height * pv.entry.h);
  const a = { type: 'image', x: (pv.entry.w - W) / 2, y: clamp(visTop + 40, 10, Math.max(10, pv.entry.h - H - 10)), w: W, h: H, src };
  checkpoint([pid]); addAnn(pid, a); renderAnn(pv); setTool('lasso'); select(pv, [a.id]);
  toast('Image added — drag to move, corner to resize');
}
document.addEventListener('paste', e => {
  if (!doc || $('#reader').classList.contains('hidden') || editing) return;
  const f = [...(e.clipboardData?.files || [])].find(f => f.type.startsWith('image/'));
  if (f) { e.preventDefault(); insertImageFile(f); }
});

/* ================= WIRING ================= */
function init() {
  buildTools(); setupGestures();
  $('#libImport').onclick = () => $('#fPdf').click();
  $('#libSync').onclick = () => $('#fSync').click();
  $('#fPdf').onchange = async (e) => {
    const files = [...e.target.files]; e.target.value = '';
    let last; for (const f of files) { try { last = await importPdfFile(f); } catch (err) { toast('Could not open ' + f.name + ': ' + err.message, 5000); } }
    if (last) openDoc(last.id); else showLibrary();
  };
  $('#fImg').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) insertImageFile(f); };
  $('#fSync').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) syncLoad(f); };
  $('#bBack').onclick = async () => { if (editing) commitEdit(); clearSel(); await flush(); doc = null; showLibrary(); };
  $('#bUndo').onclick = () => { if (editing) commitEdit(); swap(undoSt, redoSt); };
  $('#bRedo').onclick = () => swap(redoSt, undoSt);
  $('#bMore').onclick = moreMenu;
  $('#pageind').onclick = gotoPrompt;
  $('#bMark').onclick = () => {
    const id = pvs[curIdx].entry.id; const i = doc.bookmarks.indexOf(id);
    if (i >= 0) doc.bookmarks.splice(i, 1); else doc.bookmarks.push(id);
    markDirty(); updMark(); toast(i >= 0 ? 'Bookmark removed' : `Page ${curIdx + 1} bookmarked`); if (S.sideTab === 'marks' && !$('#sidebar').classList.contains('hidden')) renderSidebar();
  };
  const toggleSide = (tab) => {
    const sb = $('#sidebar'); const open = !sb.classList.contains('hidden');
    if (open && (!tab || tab === S.sideTab)) { sb.classList.add('hidden'); }
    else { if (tab) S.sideTab = tab; saveSettings(); sb.classList.remove('hidden'); renderSidebar(); }
    requestAnimationFrame(() => { const keep = curIdx; layout(); goPage(keep, false); });
  };
  $('#bSide').onclick = () => toggleSide();
  $('#bSearch').onclick = () => toggleSide('search');
  document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => { S.sideTab = b.dataset.tab; saveSettings(); renderSidebar(); });
  let rt; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (doc) { const k = curIdx; layout(); goPage(k, false); } }, 150); });
  document.addEventListener('keydown', e => {
    if (!doc || e.target.matches('input,textarea')) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? swap(redoSt, undoSt) : swap(undoSt, redoSt); }
    else if (mod && e.key.toLowerCase() === 'f') { e.preventDefault(); toggleSide('search'); }
    else if ((e.key === 'Backspace' || e.key === 'Delete') && sel) { const pid = sel.pv.entry.id; checkpoint([pid]); removeAnns(pid, sel.ids); const pv = sel.pv; clearSel(); renderAnn(pv); }
    else if (e.key === 'Escape') clearSel();
    else if (!mod && !e.altKey) {
      const map = { v: 'hand', p: 'pen', h: 'hl', e: 'eraser', l: 'lasso', t: 'text', s: 'shape' };
      if (map[e.key]) setTool(map[e.key]);
      if (e.key === 'ArrowRight' || e.key === 'PageDown') goPage(curIdx + 1); if (e.key === 'ArrowLeft' || e.key === 'PageUp') goPage(curIdx - 1);
    }
  });
}

(async function main() {
  try { db = await idb(); } catch (e) { toast('Storage unavailable: ' + e.message, 0); return; }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  try { await document.fonts.load('12px GreatNotesSans'); } catch (e) {}
  init(); showLibrary();
  window.__greatnotes = { get doc() { return doc; }, get pvs() { return pvs; }, getText, setTool, goPage, mergeInto, get zoom() { return zoom; }, setZoom };
})();
})();

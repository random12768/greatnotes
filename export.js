// GreatNotes PDF exporter. Spec for doc / coordinates / annotation types: see common.js.
// Browser: needs window.PDFLib and window.GreatNotesCommon loaded first. Node: require('./export.js').
(function (g) {
  'use strict';
  const L = g.PDFLib || require('pdf-lib');
  const C = g.GreatNotesCommon || require('./common.js');
  const CAP = L.LineCapStyle.Round;
  const MULTIPLY = L.BlendMode.Multiply;

  function color(hex) {
    let m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    const v = m ? parseInt(m[1], 16) : 0;
    return L.rgb((v >> 16 & 255) / 255, (v >> 8 & 255) / 255, (v & 255) / 255);
  }

  // Visible box (CropBox clipped to MediaBox, as pdf.js does) + normalized /Rotate.
  function geometry(page) {
    const norm = (b) => ({
      x0: Math.min(b.x, b.x + b.width), y0: Math.min(b.y, b.y + b.height),
      x1: Math.max(b.x, b.x + b.width), y1: Math.max(b.y, b.y + b.height),
    });
    const m = norm(page.getMediaBox()), c = norm(page.getCropBox());
    let b = { x0: Math.max(m.x0, c.x0), y0: Math.max(m.y0, c.y0), x1: Math.min(m.x1, c.x1), y1: Math.min(m.y1, c.y1) };
    if (b.x1 <= b.x0 || b.y1 <= b.y0) b = m;
    let r = ((page.getRotation().angle % 360) + 360) % 360;
    if (r % 90) r = 0;
    return { x0: b.x0, y0: b.y0, W: b.x1 - b.x0, H: b.y1 - b.y0, r };
  }

  function mapPoint(q, x, y) {
    switch (q.r) {
      case 90: return { x: q.x0 + y, y: q.y0 + x };
      case 180: return { x: q.x0 + q.W - x, y: q.y0 + y };
      case 270: return { x: q.x0 + q.W - y, y: q.y0 + q.H - x };
      default: return { x: q.x0 + x, y: q.y0 + q.H - y };
    }
  }

  /** pdf.js scale-1 viewport point (top-left origin) -> pdf-lib user-space point. */
  function viewportToPdf(page, x, y) { return mapPoint(geometry(page), x, y); }

  function mapRect(q, x, y, w, h) {
    const a = mapPoint(q, x, y), b = mapPoint(q, x + w, y + h);
    return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
  }

  function drawBackground(page, p) {
    const q = geometry(page), w = p.w, h = p.h;
    page.drawRectangle({ x: 0, y: 0, width: w, height: h, color: L.rgb(1, 1, 1) });
    // One path per style: much smaller/faster than one draw call per line or dot.
    const stroke = (hex, width, segs, round) => {
      if (!segs.length) return;
      const ops = [L.pushGraphicsState(), L.setStrokingColor(color(hex)), L.setLineWidth(width),
        L.setLineCap(round ? CAP : L.LineCapStyle.Butt)];
      for (const s of segs) {
        const a = mapPoint(q, s[0], s[1]), b = mapPoint(q, s[2], s[3]);
        ops.push(L.moveTo(a.x, a.y), L.lineTo(b.x, b.y));
      }
      ops.push(L.stroke(), L.popGraphicsState());
      page.pushOperators(...ops);
    };
    const segs = [];
    if (p.style === 'lined') {
      for (let y = 72; y <= h - 36; y += 24) segs.push([36, y, w - 36, y]);
      stroke('#c8d3e6', 0.6, segs);
      stroke('#f0b4b4', 0.6, [[72, 0, 72, h]]);
    } else if (p.style === 'grid') {
      for (let x = 18; x < w; x += 18) segs.push([x, 0, x, h]);
      for (let y = 18; y < h; y += 18) segs.push([0, y, w, y]);
      stroke('#dde3ee', 0.5, segs);
    } else if (p.style === 'dots') {
      // near-zero-length round-capped strokes of width 2r render as dots
      for (let x = 18; x < w; x += 18)
        for (let y = 18; y < h; y += 18) segs.push([x, y, x + 0.01, y]);
      stroke('#b8c0cc', 1.6, segs, true);
    }
  }

  // fontkit + DejaVu Sans (Greek, arrows, math), loaded once on first text annotation.
  let unicodeP = null;
  function loadUnicode() {
    return unicodeP || (unicodeP = (async () => {
      if (typeof document === 'undefined' && typeof require === 'function') {
        const path = require('path');
        let fk = g.fontkit;
        if (!fk) { try { fk = require('@pdf-lib/fontkit'); } catch (e) { fk = require('./lib/fontkit.umd.min.js'); } }
        return { fontkit: fk, bytes: require('fs').readFileSync(path.join(__dirname, 'lib/fonts/DejaVuSans.ttf')) };
      }
      if (!g.fontkit) await new Promise((res, rej) => {
        const s = document.createElement('script');
        s.src = 'lib/fontkit.umd.min.js';
        s.onload = res;
        s.onerror = () => { s.remove(); rej(new Error('fontkit failed to load')); };
        document.head.appendChild(s);
      });
      const r = await fetch('lib/fonts/DejaVuSans.ttf');
      if (!r.ok) throw new Error('font fetch failed: ' + r.status);
      return { fontkit: g.fontkit, bytes: new Uint8Array(await r.arrayBuffer()) };
    })().catch((e) => { unicodeP = null; throw e; }));
  }

  async function embedTextFont(out) {
    try {
      const u = await loadUnicode();
      out.registerFontkit(u.fontkit);
      const font = await out.embedFont(u.bytes, { subset: true });
      return { font, clean: makeSanitizer(font, new Set(font.getCharacterSet())) };
    } catch (e) {
      console.warn('GreatNotes export: Unicode font unavailable, using Helvetica', e);
      const font = await out.embedFont(L.StandardFonts.Helvetica);
      return { font, clean: makeSanitizer(font) };
    }
  }

  // charset: code points the font has (custom fonts don't throw on missing glyphs)
  function makeSanitizer(font, charset) {
    const ok = new Map();
    return (text) => {
      let out = '';
      for (const ch of String(text == null ? '' : text).replace(/\r\n?/g, '\n').replace(/\t/g, '    ')) {
        if (ch === '\n') { out += ch; continue; }
        let good = ok.get(ch);
        if (good === undefined) {
          try { if (charset && !charset.has(ch.codePointAt(0))) throw 0; font.encodeText(ch); good = true; } catch (e) { good = false; }
          ok.set(ch, good);
        }
        out += good ? ch : '?';
      }
      return out;
    };
  }

  function dataUrlBytes(s) {
    const i = s.indexOf(',');
    const bin = atob(s.slice(i + 1));
    const u = new Uint8Array(bin.length);
    for (let k = 0; k < bin.length; k++) u[k] = bin.charCodeAt(k);
    return u;
  }

  async function drawAnnotation(ctx, page, q, a) {
    const col = color(a.color);
    const rotate = L.degrees(q.r);
    const line = (x1, y1, x2, y2, thickness) => page.drawLine({
      start: mapPoint(q, x1, y1), end: mapPoint(q, x2, y2), thickness, color: col, lineCap: CAP,
    });
    switch (a.type) {
      case 'ink': {
        const pts = a.pts || [];
        if (!pts.length) return;
        const isHl = a.tool === 'hl';
        if (pts.length === 1) {
          const c = mapPoint(q, pts[0][0], pts[0][1]);
          const o = { x: c.x, y: c.y, size: (isHl ? a.w : C.penWidth(a.w, pts[0][2])) / 2, color: col };
          if (isHl) { o.opacity = C.HL_ALPHA; o.blendMode = MULTIPLY; }
          page.drawCircle(o);
        } else if (isHl) {
          // A single stroked path, so joints don't get double-darkened by the alpha.
          const d = pts.map((p, i) => {
            const m = mapPoint(q, p[0], p[1]);
            return (i ? 'L' : 'M') + m.x.toFixed(2) + ' ' + (-m.y).toFixed(2);
          }).join(' ');
          page.pushOperators(L.pushGraphicsState(), L.setLineJoin(L.LineJoinStyle.Round));
          page.drawSvgPath(d, { x: 0, y: 0, borderColor: col, borderWidth: a.w,
            borderOpacity: C.HL_ALPHA, borderLineCap: CAP, blendMode: MULTIPLY });
          page.pushOperators(L.popGraphicsState());
        } else {
          for (let i = 0; i + 1 < pts.length; i++) {
            const s = pts[i], e = pts[i + 1];
            const p = ((s[2] == null ? 0.6 : s[2]) + (e[2] == null ? 0.6 : e[2])) / 2;
            line(s[0], s[1], e[0], e[1], C.penWidth(a.w, p));
          }
        }
        return;
      }
      case 'hl':
        for (const r of a.rects || [])
          page.drawRectangle({ ...mapRect(q, r[0], r[1], r[2], r[3]), color: col, opacity: C.HL_ALPHA, blendMode: MULTIPLY });
        return;
      case 'white':
        page.drawRectangle({ ...mapRect(q, a.x, a.y, a.w, a.h), color: color(a.color || '#ffffff') });
        return;
      case 'shape': {
        const { x1, y1, x2, y2, w } = a;
        if (a.kind === 'line' || a.kind === 'arrow') {
          line(x1, y1, x2, y2, w);
          if (a.kind === 'arrow') {
            const back = Math.atan2(y2 - y1, x2 - x1) + Math.PI, len = C.arrowLen(w);
            for (const s of [-1, 1]) {
              const t = back + s * 28 * Math.PI / 180;
              line(x2, y2, x2 + len * Math.cos(t), y2 + len * Math.sin(t), w);
            }
          }
        } else {
          const r = mapRect(q, Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
          const o = { borderColor: col, borderWidth: w };
          if (a.fill) o.color = color(a.fill);
          if (a.kind === 'rect') page.drawRectangle({ ...r, ...o });
          else if (a.kind === 'ellipse') page.drawEllipse({
            x: r.x + r.width / 2, y: r.y + r.height / 2,
            xScale: Math.max(r.width / 2, 0.01), yScale: Math.max(r.height / 2, 0.01), ...o });
        }
        return;
      }
      case 'text': {
        const { font, clean } = await ctx.getFont();
        const lines = C.wrapText(clean(a.text), a.w - 2 * C.PAD, a.size, (s, size) => font.widthOfTextAtSize(s, size));
        if (a.bg) page.drawRectangle({ ...mapRect(q, a.x, a.y, a.w, C.textBoxH(a, lines)), color: color(a.bg) });
        lines.forEach((t, i) => {
          if (!t) return;
          const b = mapPoint(q, a.x + C.PAD, a.y + C.PAD + a.size * (0.9 + C.LH * i));
          page.drawText(t, { x: b.x, y: b.y, size: a.size, font, color: col, rotate });
        });
        return;
      }
      case 'image': {
        const img = await ctx.getImage(a.src);
        if (!img) return;
        const o = mapPoint(q, a.x, a.y + a.h);
        page.drawImage(img, { x: o.x, y: o.y, width: a.w, height: a.h, rotate });
        return;
      }
    }
  }

  async function exportPdf(pdfBytes, doc, opts = {}) {
    const total0 = doc.pages.length;
    const from = Math.max(0, opts.from == null ? 0 : opts.from);
    const to = Math.min(total0 - 1, opts.to == null ? total0 - 1 : opts.to);
    const entries = doc.pages.slice(from, to + 1);
    if (!entries.length) throw new Error('No pages to export');

    const out = await L.PDFDocument.create();
    const copied = new Array(entries.length);
    if (entries.some((e) => e.src === 'pdf')) {
      const src = await L.PDFDocument.load(pdfBytes, { ignoreEncryption: true });
      const count = src.getPageCount();
      // copyPages dedupes within one call, so the k-th repeat of a page goes in batch k.
      const seen = new Map(), batches = [];
      entries.forEach((e, i) => {
        if (e.src !== 'pdf') return;
        if (!(e.n >= 1 && e.n <= count)) throw new Error(`Source PDF has no page ${e.n}`);
        const k = seen.get(e.n) || 0;
        seen.set(e.n, k + 1);
        (batches[k] || (batches[k] = [])).push(i);
      });
      for (const b of batches) {
        const pages = await out.copyPages(src, b.map((i) => entries[i].n - 1));
        b.forEach((i, j) => {
          const pg = pages[j];
          // give each page its own Contents array, in case the source shared one
          const c = pg.node.Contents();
          if (c instanceof L.PDFArray) pg.node.set(L.PDFName.of('Contents'), out.context.obj(c.asArray()));
          copied[i] = pg;
        });
      }
    }

    let fontP = null;
    const images = new Map();
    const ctx = {
      getFont() {
        return fontP || (fontP = embedTextFont(out));
      },
      async getImage(src) {
        if (images.has(src)) return images.get(src);
        let img = null;
        try {
          const mime = (/^data:([^;,]+)/.exec(src) || [])[1];
          if (/^image\/png$/i.test(mime)) img = await out.embedPng(dataUrlBytes(src));
          else if (/^image\/jpe?g$/i.test(mime)) img = await out.embedJpg(dataUrlBytes(src));
          else console.warn('GreatNotes export: unsupported image type', mime);
        } catch (e) { console.warn('GreatNotes export: could not embed image', e); }
        images.set(src, img);
        return img;
      },
    };

    const del = doc.del || {}, ann = doc.ann || {};
    const total = entries.length;
    for (let i = 0; i < total; i++) {
      const e = entries[i];
      let page;
      if (e.src === 'pdf') page = out.addPage(copied[i]);
      else { page = out.addPage([e.w, e.h]); drawBackground(page, e); }
      const q = geometry(page);
      for (const a of ann[e.id] || []) {
        if (!a || Object.prototype.hasOwnProperty.call(del, a.id)) continue;
        await drawAnnotation(ctx, page, q, a);
      }
      const done = i + 1;
      if (opts.onProgress && (done % 10 === 0 || done === total)) opts.onProgress(done, total);
      if (done % 20 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    return await out.save({ useObjectStreams: true });
  }

  function exportHighlightsMarkdown(doc, pageLabelFn) {
    const labels = doc.hlLabels || {}, del = doc.del || {};
    const groups = new Map();
    const names = new Map();
    for (const k of Object.keys(labels)) { groups.set(k.toLowerCase(), []); names.set(k.toLowerCase(), labels[k] || k); }
    (doc.pages || []).forEach((p, i) => {
      for (const a of (doc.ann && doc.ann[p.id]) || []) {
        if (!a || Object.prototype.hasOwnProperty.call(del, a.id)) continue;
        let text;
        if (a.type === 'hl') text = String(a.text || '').replace(/\s+/g, ' ').trim() || '(highlight)';
        else if (a.type === 'ink' && a.tool === 'hl') text = '(handwritten highlight)';
        else continue;
        const k = String(a.color || '').toLowerCase();
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(`- p.${pageLabelFn ? pageLabelFn(i) : i + 1}: ${text}`);
      }
    });
    const out = [`# Highlights${doc.name ? ' — ' + doc.name : ''}`];
    for (const [k, lines] of groups)
      if (lines.length) out.push('', `## ${names.get(k) || k || 'Other'}`, '', ...lines);
    return out.join('\n') + '\n';
  }

  g.GreatNotesExport = { exportPdf, exportHighlightsMarkdown, viewportToPdf };
  if (typeof module !== 'undefined') module.exports = g.GreatNotesExport;
})(typeof window !== 'undefined' ? window : globalThis);

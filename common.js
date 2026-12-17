// Shared spec + helpers used by the editor (app.js) and the exporter (export.js).
// COORDINATES: every annotation is stored in PDF points, origin = TOP-LEFT of the
// page as pdf.js shows it at scale 1 (page.getViewport({scale:1})). Page entry w/h are
// in the same units.
//
// doc = { id, name, fileId, fp, pages:[PageEntry], ann:{[pageId]:[Annotation]}, del:{[annId]:t},
//         bookmarks:[pageId], hlLabels:{[color]:label}, lastPage, updated, pagesT }
// PageEntry = {id, src:'pdf', n /*1-based page in source pdf*/, w, h}
//           | {id, src:'blank', style:'blank'|'lined'|'grid'|'dots', w, h}
// Annotation (all have id, t = last-modified ms):
//   ink   {type:'ink', tool:'pen'|'hl', color, w, pts:[[x,y,p]]}   p = pressure 0..1
//          pen: segment i->i+1 width = penWidth(w, p_avg); round caps; opacity 1
//          hl : constant width w, opacity HL_ALPHA, multiply blend, round caps
//   hl    {type:'hl', color, rects:[[x,y,w,h]], text}               opacity HL_ALPHA, multiply
//   shape {type:'shape', kind:'line'|'arrow'|'rect'|'ellipse', color, w, x1,y1,x2,y2, fill?:null}
//          arrow: head at (x2,y2), length arrowLen(w), half-angle 28deg, two lines
//   text  {type:'text', x,y,w, size, color, text, bg:null|'#rrggbb', minH?:number}
//          lines = wrapText(text, w-2*PAD, size, measure); height = textBoxH(...)
//          bg filled rect (x,y,w,height) first; line i baseline = y+PAD+size*(0.9+LH*i), left x+PAD
//          font Helvetica (pdf-lib StandardFonts.Helvetica / canvas "Helvetica, Arial")
//   image {type:'image', x,y,w,h, src:dataURL (png or jpeg)}
//   white {type:'white', x,y,w,h, color}                            opaque rect
// Blank page backgrounds: white fill, then
//   lined: horizontal lines every 24pt from y=72 to h-36, x 36..w-36, #c8d3e6, 0.6pt; red margin x=72 #f0b4b4 0.6pt
//   grid : lines every 18pt both directions over whole page, #dde3ee, 0.5pt
//   dots : dot r=0.8 every 18pt, #b8c0cc
(function (g) {
  const C = {
    PAD: 2, LH: 1.2, HL_ALPHA: 0.38,
    penWidth: (w, p) => w * (0.35 + 0.65 * (p == null ? 0.6 : p)),
    arrowLen: (w) => Math.max(8, w * 4),
    wrapText(text, maxW, size, measure) {
      const out = [];
      for (const para of String(text).split('\n')) {
        if (para === '') { out.push(''); continue; }
        let line = '';
        for (const word of para.split(/(\s+)/)) {
          const tryL = line + word;
          if (measure(tryL, size) <= maxW || line === '') {
            if (line === '' && measure(word, size) > maxW) { // hard-break long word
              let chunk = '';
              for (const ch of word) {
                if (measure(chunk + ch, size) > maxW && chunk) { out.push(chunk); chunk = ''; }
                chunk += ch;
              }
              line = chunk;
            } else line = tryL;
          } else { out.push(line.replace(/\s+$/, '')); line = word.replace(/^\s+/, ''); }
        }
        out.push(line.replace(/\s+$/, ''));
      }
      return out;
    },
    textBoxH(a, lines) { return Math.max(a.minH || 0, 2 * C.PAD + Math.max(1, lines.length) * a.size * C.LH); },
    uid: () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4),
  };
  g.GreatNotesCommon = C;
  if (typeof module !== 'undefined') module.exports = C;
})(typeof window !== 'undefined' ? window : globalThis);

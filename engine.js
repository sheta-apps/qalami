/* ============ محرك الرسم والتحرير ============ */
const Engine = (() => {
  const cv = document.getElementById('cv');
  const ctx = cv.getContext('2d');
  let ov, octx;                       // طبقة التحديد والمعاينة
  let page = null;
  let view = { s: 1, x: 0, y: 0 };
  let dpr = 1;
  let tool = 'pen';
  let hooks = {};
  let drawing = null;                 // ضربة جارية
  let selection = null;               // {strokes:[], objs:[], bbox}
  let gesture = null;                 // سحب/تحجيم/تدوير
  let pointers = new Map();
  let pinch = null;
  let undoStack = [], redoStack = [];
  const imgCache = new Map();
  const bgCache = new Map();
  let rafPending = false;

  const opts = {
    penStyle: 'fountain',
    color: '#1b1b1b',
    size: 6,
    hlColor: '#f2d30a',
    hlSize: 32,
    eraserMode: 'stroke',
    eraserSize: 30,
    shape: 'rect',
    shapeFill: false,
    textFont: 'cairo',
    textSize: 40,
    textColor: '#1b1b1b',
    penOnly: false,
    snap: true,
    reviewMode: false,
    playMode: false
  };

  /* ---------- تهيئة ---------- */
  function init(h) {
    hooks = h || {};
    ov = document.createElement('canvas');
    ov.id = 'ov';
    ov.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:3';
    document.getElementById('canvasWrap').appendChild(ov);
    octx = ov.getContext('2d');
    cv.addEventListener('pointerdown', onDown);
    cv.addEventListener('pointermove', onMove);
    cv.addEventListener('pointerup', onUp);
    cv.addEventListener('pointercancel', onUp);
    cv.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('resize', () => { resize(); render(); });
  }

  function resize() {
    const W = cv.clientWidth || 1, H = cv.clientHeight || 1;
    dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) {
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      ov.width = cv.width; ov.height = cv.height;
    }
  }

  /* ---------- أدوات مساعدة ---------- */
  const FONTS = { cairo: "'Cairo',sans-serif", ruqaa: "'Aref Ruqaa',serif", amiri: "'Amiri',serif" };

  function toPage(sx, sy) { return { x: (sx - view.x) / view.s, y: (sy - view.y) / view.s }; }
  function toScreen(px, py) { return { x: px * view.s + view.x, y: py * view.s + view.y }; }

  function setPage(p) {
    page = p;
    selection = null; gesture = null; drawing = null;
    undoStack = []; redoStack = [];
    fit();
    render();
    emit();
  }

  function fit() {
    if (!page) return;
    const W = cv.clientWidth || 320, H = cv.clientHeight || 400;
    const pad = 16;
    const s = Math.min((W - pad * 2) / page.w, (H - pad * 2) / page.h);
    view.s = Math.max(0.15, s);
    view.x = (W - page.w * view.s) / 2;
    view.y = (H - page.h * view.s) / 2;
  }

  function zoomBy(f, cx, cy) {
    const W = cv.clientWidth, H = cv.clientHeight;
    cx = cx == null ? W / 2 : cx; cy = cy == null ? H / 2 : cy;
    const before = toPage(cx, cy);
    view.s = Math.min(6, Math.max(0.2, view.s * f));
    const after = toPage(cx, cy);
    view.x += (after.x - before.x) * view.s;
    view.y += (after.y - before.y) * view.s;
    render();
  }

  /* ---------- رسم الصفحة ---------- */
  const TEMPLATE_LINE = '#c9d3de', TEMPLATE_BOLD = '#a8b8c8', TEMPLATE_MARGIN = '#e8b4b4';

  function drawTemplate(c, p) {
    const W = p.w, H = p.h;
    c.save();
    c.lineWidth = 1.4;
    c.strokeStyle = TEMPLATE_LINE;
    const t = p.template || 'lined';
    if (t === 'lined' || t === 'cornell') {
      const gap = 52;
      for (let y = 120; y < H - 60; y += gap) {
        c.beginPath(); c.moveTo(70, y); c.lineTo(W - 70, y); c.stroke();
      }
      c.strokeStyle = TEMPLATE_MARGIN;
      c.beginPath(); c.moveTo(W - 110, 90); c.lineTo(W - 110, H - 60); c.stroke();
      if (t === 'cornell') {
        c.strokeStyle = TEMPLATE_BOLD; c.lineWidth = 2;
        c.beginPath(); c.moveTo(70, H - 300); c.lineTo(W - 70, H - 300); c.stroke();
      }
    } else if (t === 'grid') {
      const gap = 48;
      for (let x = 48; x < W; x += gap) { c.beginPath(); c.moveTo(x, 48); c.lineTo(x, H - 48); c.stroke(); }
      for (let y = 48; y < H; y += gap) { c.beginPath(); c.moveTo(48, y); c.lineTo(W - 48, y); c.stroke(); }
    } else if (t === 'graph') {
      for (let x = 24; x < W; x += 24) { c.strokeStyle = (x % 120 === 0) ? TEMPLATE_BOLD : TEMPLATE_LINE; c.lineWidth = (x % 120 === 0) ? 1.6 : 1; c.beginPath(); c.moveTo(x, 0); c.lineTo(x, H); c.stroke(); }
      for (let y = 24; y < H; y += 24) { c.strokeStyle = (y % 120 === 0) ? TEMPLATE_BOLD : TEMPLATE_LINE; c.lineWidth = (y % 120 === 0) ? 1.6 : 1; c.beginPath(); c.moveTo(0, y); c.lineTo(W, y); c.stroke(); }
    } else if (t === 'dots') {
      c.fillStyle = '#b9c6d3';
      for (let x = 48; x < W; x += 48) for (let y = 48; y < H; y += 48) {
        c.beginPath(); c.arc(x, y, 2.1, 0, 7); c.fill();
      }
    } else if (t === 'music') {
      c.strokeStyle = TEMPLATE_LINE;
      const gap = 170;
      for (let top = 120; top < H - 100; top += gap) {
        for (let i = 0; i < 5; i++) {
          const y = top + i * 16;
          c.beginPath(); c.moveTo(70, y); c.lineTo(W - 70, y); c.stroke();
        }
      }
    } else if (t === 'planner') {
      c.strokeStyle = TEMPLATE_BOLD; c.lineWidth = 2;
      c.strokeRect(60, 100, W - 120, 110);
      c.beginPath(); c.moveTo(60, 210); c.lineTo(W - 60, 210); c.stroke();
      const cols = 2, rows = 3, top = 240, bh = (H - top - 80) / rows, bw = (W - 120) / cols;
      for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) c.strokeRect(60 + k * bw, top + r * bh, bw, bh);
    } else if (t === 'calligraphy') {
      c.strokeStyle = '#dbe3ec';
      const gap = 60;
      for (let y = 120; y < H - 60; y += gap) {
        c.beginPath(); c.moveTo(70, y); c.lineTo(W - 70, y); c.stroke();
        c.beginPath(); c.moveTo(70, y + 18); c.lineTo(W - 70, y + 18); c.stroke();
        c.setLineDash([8, 10]);
        c.beginPath(); c.moveTo(70, y + 36); c.lineTo(W - 70, y + 36); c.stroke();
        c.setLineDash([]);
      }
    } else if (t === 'review') {
      c.strokeStyle = TEMPLATE_BOLD; c.lineWidth = 2;
      c.strokeRect(60, 90, W - 120, 90);
      c.fillStyle = '#8fa3b8'; c.font = '28px sans-serif'; c.textAlign = 'right'; c.direction = 'rtl';
      c.fillText('السؤال', W - 90, 150);
      const half = W / 2;
      c.strokeStyle = TEMPLATE_LINE; c.lineWidth = 1.4;
      c.beginPath(); c.moveTo(half, 200); c.lineTo(half, H - 70); c.stroke();
      c.fillStyle = '#8fa3b8'; c.fillText('الإجابة', half - 40, 250);
      for (let y = 210; y < H - 70; y += 52) {
        c.beginPath(); c.moveTo(70, y); c.lineTo(half - 30, y); c.stroke();
        c.beginPath(); c.moveTo(half + 30, y); c.lineTo(W - 70, y); c.stroke();
      }
    } else if (t === 'dental') {
      const cx = W / 2, bw = 58, bh = 64;
      c.strokeStyle = TEMPLATE_BOLD; c.lineWidth = 1.4;
      c.font = '20px sans-serif'; c.textAlign = 'center'; c.direction = 'ltr';
      const topNums = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28];
      const botNums = [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38];
      const drawRow = (nums, baseY, dir) => {
        nums.forEach((num, i) => {
          const k = i < 8 ? i : i - 8;
          const side = i < 8 ? 1 : -1;
          const x = cx + side * (14 + k * (bw + 6)) - (side < 0 ? bw : 0);
          const y = baseY + dir * Math.pow(Math.abs(k - 3.5), 1.4) * 6;
          c.fillStyle = '#eef3f6'; c.fillRect(x, y, bw, bh);
          c.strokeStyle = TEMPLATE_BOLD; c.strokeRect(x, y, bw, bh);
          c.fillStyle = '#8497a8'; c.fillText(String(num), x + bw / 2, y + bh / 2 + 7);
        });
      };
      drawRow(topNums, 165, -1);
      drawRow(botNums, 355, 1);
      c.fillStyle = '#93a6b8'; c.font = '22px sans-serif'; c.textAlign = 'right'; c.direction = 'rtl';
      c.fillText('الفك العلوي', W - 70, 130);
      c.fillText('الفك السفلي', W - 70, 470);
      c.strokeStyle = TEMPLATE_LINE; c.lineWidth = 1.2;
      for (let y = 540; y < H - 60; y += 52) { c.beginPath(); c.moveTo(70, y); c.lineTo(W - 70, y); c.stroke(); }
    } else if (t === 'patient') {
      c.strokeStyle = TEMPLATE_BOLD; c.lineWidth = 2;
      const rows = ['الاسم', 'السن', 'التاريخ', 'الشكوى', 'التشخيص', 'الخطة'];
      let y = 110;
      c.font = '26px sans-serif'; c.textAlign = 'right'; c.direction = 'rtl';
      for (const r of rows) {
        const h = r === 'الشكوى' || r === 'الخطة' ? 180 : 100;
        c.strokeRect(70, y, W - 140, h);
        c.fillStyle = '#8fa3b8'; c.fillText(r, W - 90, y + 40);
        y += h + 12;
      }
    }
    c.restore();
  }

  function strokeWidth(st, pr) {
    const base = st.size;
    switch (st.style) {
      case 'ball': return base * (0.85 + 0.35 * pr);
      case 'pencil': return base * (0.6 + 0.6 * pr);
      case 'brush': return base * (0.25 + 1.7 * pr);
      case 'marker': return base * 1.25;
      default: return base * (0.42 + 1.0 * pr);
    }
  }

  function drawStroke(c, st, mul) {
    const pts = st.pts;
    if (!pts || !pts.length) return;
    c.save();
    c.lineCap = 'round'; c.lineJoin = 'round';
    c.strokeStyle = st.color;
    if (st.tool === 'hl') {
      c.globalAlpha = 0.3;
      c.globalCompositeOperation = 'multiply';
    } else if (st.style === 'pencil') {
      c.globalAlpha = 0.82;
    }
    if (pts.length === 1) {
      const w = strokeWidth(st, pts[0].p || 0.5);
      c.fillStyle = st.color;
      c.beginPath(); c.arc(pts[0].x, pts[0].y, Math.max(0.6, w / 2), 0, 7); c.fill();
      c.restore(); return;
    }
    if (st.tool === 'hl' || st.style === 'marker' || st.style === 'ball') {
      c.lineWidth = st.tool === 'hl' ? st.size : strokeWidth(st, 0.6);
      c.beginPath(); c.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i].x + pts[i + 1].x) / 2, my = (pts[i].y + pts[i + 1].y) / 2;
        c.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
      }
      const last = pts[pts.length - 1];
      c.lineTo(last.x, last.y);
      c.stroke();
    } else {
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i];
        const pr = ((a.p == null ? 0.5 : a.p) + (b.p == null ? 0.5 : b.p)) / 2;
        c.lineWidth = Math.max(0.5, strokeWidth(st, pr));
        c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke();
        if (st.style === 'pencil') {
          c.globalAlpha = 0.3;
          c.beginPath(); c.moveTo(a.x + 1.1, a.y - 0.8); c.lineTo(b.x + 1.1, b.y - 0.8); c.stroke();
          c.globalAlpha = 0.82;
        }
      }
    }
    c.restore();
  }

  function wrapText(c, text, maxW) {
    const out = [];
    for (const para of String(text).split('\n')) {
      if (!para.trim()) { out.push(''); continue; }
      let line = '';
      for (const word of para.split(/\s+/)) {
        const test = line ? line + ' ' + word : word;
        if (c.measureText(test).width > maxW && line) { out.push(line); line = word; }
        else line = test;
      }
      out.push(line);
    }
    return out;
  }

  function textMetrics(c, o) {
    c.save();
    c.font = `${o.size}px ${FONTS[o.font] || FONTS.cairo}`;
    const lines = wrapText(c, o.text, o.w);
    const lh = o.size * 1.6;
    c.restore();
    return { lines, lh, h: Math.max(lh, lines.length * lh) };
  }

  function drawTextObj(c, o) {
    c.save();
    c.font = `${o.size}px ${FONTS[o.font] || FONTS.cairo}`;
    c.fillStyle = o.color;
    c.textBaseline = 'top';
    c.direction = 'rtl';
    if (o.quran) {
      c.textAlign = 'center';
      const { lines } = textMetrics(c, o);
      const lh = o.size * 2.3;
      lines.forEach((ln, i) => c.fillText(ln, o.x + o.w / 2, o.y + i * lh));
      c.restore();
      return;
    }
    c.textAlign = o.align === 'center' ? 'center' : (o.align === 'left' ? 'left' : 'right');
    const x = o.align === 'center' ? o.x + o.w / 2 : (o.align === 'left' ? o.x : o.x + o.w);
    const { lines, lh } = textMetrics(c, o);
    lines.forEach((ln, i) => c.fillText(ln, x, o.y + i * lh));
    c.restore();
  }

  function roundRect(c, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  function drawQaObj(c, o) {
    c.save();
    const pad = 18, size = o.size || 30;
    c.font = `${size}px ${FONTS[o.font] || FONTS.cairo}`;
    c.textBaseline = 'top'; c.direction = 'rtl'; c.textAlign = 'right';
    const qLines = wrapText(c, o.q || '', o.w - pad * 2);
    const lh = size * 1.55;
    let y = o.y + pad;
    c.fillStyle = o.color || '#1b1b1b';
    qLines.forEach((ln, i) => c.fillText(ln, o.x + o.w - pad, y + i * lh));
    y += qLines.length * lh + 10;
    c.strokeStyle = '#dfe6ec'; c.lineWidth = 1.2;
    c.beginPath(); c.moveTo(o.x + pad, y); c.lineTo(o.x + o.w - pad, y); c.stroke();
    y += 12;
    if (o.revealed) {
      c.fillStyle = '#0f6b5f';
      const aLines = wrapText(c, o.a || '', o.w - pad * 2);
      aLines.forEach((ln, i) => c.fillText(ln, o.x + o.w - pad, y + i * lh));
      o._h = (y + aLines.length * lh + pad) - o.y;
    } else {
      const coverH = Math.max(90, (o.h || 200) - (y - o.y) - pad);
      c.fillStyle = '#eef4f2';
      roundRect(c, o.x + pad, y, o.w - pad * 2, coverH, 12); c.fill();
      c.fillStyle = '#8aa39d'; c.font = `${Math.round(size * 0.7)}px ${FONTS.cairo}`; c.textAlign = 'center';
      c.fillText('اضغط للكشف', o.x + o.w / 2, y + coverH / 2 - size * 0.35);
      o._h = (y + coverH + pad) - o.y;
    }
    c.restore();
  }

  function drawCoverObj(c, o) {
    c.save();
    if (o.revealed) c.globalAlpha = 0.15;
    c.fillStyle = o.fill || '#fdfbf4';
    roundRect(c, o.x, o.y, o.w, o.h, 8); c.fill();
    if (!o.revealed) {
      c.strokeStyle = '#e6e0d2'; c.lineWidth = 1.2; c.stroke();
      if (o.label) {
        c.fillStyle = '#b3ab99'; c.font = `${Math.min(26, o.h * 0.4)}px ${FONTS.cairo}`;
        c.textAlign = 'center'; c.textBaseline = 'middle';
        c.fillText(o.label, o.x + o.w / 2, o.y + o.h / 2);
      }
    }
    c.restore();
  }

  function drawShapeObj(c, o) {
    c.save();
    c.strokeStyle = o.color; c.lineWidth = o.size; c.lineJoin = 'round'; c.lineCap = 'round';
    if (o.fill) c.fillStyle = o.color;
    const x = Math.min(o.x1, o.x2), y = Math.min(o.y1, o.y2);
    const w = Math.abs(o.x2 - o.x1), h = Math.abs(o.y2 - o.y1);
    c.beginPath();
    if (o.shape === 'rect') { c.rect(x, y, w, h); }
    else if (o.shape === 'ellipse') { c.ellipse(x + w / 2, y + h / 2, Math.max(1, w / 2), Math.max(1, h / 2), 0, 0, 7); }
    else if (o.shape === 'line') { c.moveTo(o.x1, o.y1); c.lineTo(o.x2, o.y2); }
    else if (o.shape === 'arrow') {
      c.moveTo(o.x1, o.y1); c.lineTo(o.x2, o.y2);
      const ang = Math.atan2(o.y2 - o.y1, o.x2 - o.x1), len = 14 + o.size * 2;
      c.moveTo(o.x2, o.y2); c.lineTo(o.x2 - len * Math.cos(ang - 0.4), o.y2 - len * Math.sin(ang - 0.4));
      c.moveTo(o.x2, o.y2); c.lineTo(o.x2 - len * Math.cos(ang + 0.4), o.y2 - len * Math.sin(ang + 0.4));
    }
    if (o.fill && o.shape !== 'line' && o.shape !== 'arrow') c.fill(); else c.stroke();
    c.restore();
  }

  function drawImageObj(c, o) {
    const img = imgCache.get(o.blobId);
    if (!img || !img.complete) {
      c.save(); c.strokeStyle = '#cbd5e1'; c.setLineDash([6, 6]); c.strokeRect(o.x, o.y, o.w, o.h); c.restore();
      return;
    }
    c.save();
    if (o.rot) {
      c.translate(o.x + o.w / 2, o.y + o.h / 2); c.rotate(o.rot);
      c.drawImage(img, -o.w / 2, -o.h / 2, o.w, o.h);
    } else {
      c.drawImage(img, o.x, o.y, o.w, o.h);
    }
    c.restore();
  }

  function drawContent(c, p) {
    // الخلفية
    c.fillStyle = '#ffffff';
    c.fillRect(0, 0, p.w, p.h);
    if (p.bgKind === 'pdf') {
      const bgi = p.bgId ? bgCache.get(p.bgId) : null;
      if (bgi) c.drawImage(bgi, 0, 0, p.w, p.h);
    } else if (p.bgKind === 'image') {
      const bgi = p.bgId ? bgCache.get(p.bgId) : null;
      if (bgi) {
        const r = Math.min(p.w / bgi.width, p.h / bgi.height);
        const w = bgi.width * r, h = bgi.height * r;
        c.save(); c.globalAlpha = p.bgOpacity == null ? 0.55 : p.bgOpacity;
        c.drawImage(bgi, (p.w - w) / 2, (p.h - h) / 2, w, h);
        c.restore();
      }
      if (p.template && p.template !== 'blank') { c.save(); c.globalAlpha = 0.45; drawTemplate(c, p); c.restore(); }
    } else {
      drawTemplate(c, p);
    }
    for (const o of p.objs) {
      if (o.type === 'image') drawImageObj(c, o);
      else if (o.type === 'shape') drawShapeObj(c, o);
      else if (o.type === 'text') drawTextObj(c, o);
      else if (o.type === 'qa') drawQaObj(c, o);
      else if (o.type === 'cover') drawCoverObj(c, o);
    }
    for (const st of p.strokes) drawStroke(c, st);
  }

  function render() {
    if (!page) return;
    resize();
    const W = cv.clientWidth, H = cv.clientHeight;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const px = view.x, py = view.y, pw = page.w * view.s, ph = page.h * view.s;
    ctx.save();
    ctx.shadowColor = 'rgba(20,20,15,.22)'; ctx.shadowBlur = 16; ctx.shadowOffsetY = 5;
    ctx.fillStyle = '#fff'; ctx.fillRect(px, py, pw, ph);
    ctx.restore();
    ctx.save();
    ctx.beginPath(); ctx.rect(px, py, pw, ph); ctx.clip();
    ctx.translate(px, py); ctx.scale(view.s, view.s);
    drawContent(ctx, page);
    ctx.restore();
    drawOverlay();
  }

  function drawOverlay() {
    if (!octx) return;
    octx.setTransform(dpr, 0, 0, dpr, 0, 0);
    octx.clearRect(0, 0, cv.clientWidth, cv.clientHeight);
    if (!page) return;
    if (drawing && drawing.tool === 'lasso' && drawing.pts.length > 1) {
      octx.save();
      octx.strokeStyle = '#12786a'; octx.lineWidth = 1.6; octx.setLineDash([6, 5]);
      octx.beginPath();
      const p0 = toScreen(drawing.pts[0].x, drawing.pts[0].y);
      octx.moveTo(p0.x, p0.y);
      for (const p of drawing.pts.slice(1)) { const s = toScreen(p.x, p.y); octx.lineTo(s.x, s.y); }
      octx.closePath(); octx.stroke();
      octx.fillStyle = 'rgba(18,120,106,.08)'; octx.fill();
      octx.restore();
    }
    if (drawing && drawing.snapBox) {
      const b = drawing.snapBox;
      const a = toScreen(b.x, b.y), c2 = toScreen(b.x + b.w, b.y + b.h);
      octx.save();
      octx.strokeStyle = '#12786a'; octx.lineWidth = 2; octx.setLineDash([6, 5]);
      octx.beginPath();
      if (drawing.snapped === 'rect') octx.rect(a.x, a.y, c2.x - a.x, c2.y - a.y);
      else octx.ellipse((a.x + c2.x) / 2, (a.y + c2.y) / 2, Math.abs(c2.x - a.x) / 2, Math.abs(c2.y - a.y) / 2, 0, 0, 7);
      octx.stroke(); octx.restore();
    }
    if (drawing && drawing.tool === 'shape' && drawing.preview) {
      octx.save();
      octx.strokeStyle = opts.color; octx.lineWidth = Math.max(1, opts.size * view.s);
      octx.setLineDash([5, 4]);
      const a = toScreen(drawing.start.x, drawing.start.y), b = toScreen(drawing.cur.x, drawing.cur.y);
      octx.beginPath();
      if (opts.shape === 'rect') octx.rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      else if (opts.shape === 'ellipse') octx.ellipse((a.x + b.x) / 2, (a.y + b.y) / 2, Math.abs(b.x - a.x) / 2, Math.abs(b.y - a.y) / 2, 0, 0, 7);
      else { octx.moveTo(a.x, a.y); octx.lineTo(b.x, b.y); }
      octx.stroke(); octx.restore();
    }
    if (selection) {
      const b = selection.bbox;
      const a = toScreen(b.x, b.y), c2 = toScreen(b.x + b.w, b.y + b.h);
      octx.save();
      octx.strokeStyle = '#12786a'; octx.lineWidth = 1.6; octx.setLineDash([5, 4]);
      octx.strokeRect(a.x, a.y, c2.x - a.x, c2.y - a.y);
      octx.setLineDash([]);
      octx.fillStyle = '#12786a';
      const hs = 9;
      const corners = [[a.x, a.y], [c2.x, a.y], [a.x, c2.y], [c2.x, c2.y]];
      for (const [x, y] of corners) { octx.beginPath(); octx.arc(x, y, hs / 2, 0, 7); octx.fill(); }
      octx.restore();
    }
  }

  /* ---------- تثبيت الأشكال (امسك القلم ثانية) ---------- */
  let snapTimer = null;

  function scheduleSnap() {
    clearTimeout(snapTimer);
    if (!opts.snap || !drawing || drawing.tool !== 'pen' || drawing.snapped) return;
    snapTimer = setTimeout(trySnap, 620);
  }

  function pathStats(pts) {
    let len = 0;
    for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    const first = pts[0], last = pts[pts.length - 1];
    const chord = Math.hypot(last.x - first.x, last.y - first.y);
    const diag = Math.hypot(x1 - x0, y1 - y0) || 1;
    let area = 0;
    for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; area += a.x * b.y - b.x * a.y; }
    area = Math.abs(area / 2);
    return { len, x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, chord, diag, area, closed: chord < diag * 0.32, fill: area / (((x1 - x0) * (y1 - y0)) || 1) };
  }

  function trySnap() {
    if (!drawing || drawing.tool !== 'pen' || drawing.snapped) return;
    const pts = drawing.pts;
    if (pts.length < 5) return;
    const s = pathStats(pts);
    if (s.len < 45) return;
    const straight = s.chord / (s.len || 1);
    if (!s.closed && straight > 0.93) {
      drawing.orig = pts.map(p => ({ ...p }));
      drawing.snapped = 'line';
      drawing.pts = [{ x: pts[0].x, y: pts[0].y, p: 0.6 }, { x: pts[pts.length - 1].x, y: pts[pts.length - 1].y, p: 0.6 }];
      render(); toast('خط مستقيم');
      return;
    }
    if (s.closed && s.diag > 70) {
      const shape = s.fill > 0.87 ? 'rect' : 'ellipse';
      drawing.orig = pts.map(p => ({ ...p }));
      drawing.snapped = shape;
      drawing.snapBox = { x: s.x0, y: s.y0, w: s.w, h: s.h };
      render();
      toast(shape === 'rect' ? 'مستطيل' : 'دائرة');
    }
  }

  function nearestStrokeWithTime(pt, r) {
    let best = null, bd = r * r;
    for (const st of page.strokes) {
      if (st.t == null) continue;
      for (const p of st.pts) {
        const d = (p.x - pt.x) * (p.x - pt.x) + (p.y - pt.y) * (p.y - pt.y);
        if (d <= bd) { bd = d; best = st; }
      }
    }
    return best;
  }

  /* ---------- تجميل الخط ---------- */
  function smoothPts(pts, passes) {
    let out = pts.map(p => ({ ...p }));
    for (let k = 0; k < passes; k++) {
      out = out.map((p, i) => {
        if (i === 0 || i === out.length - 1) return { ...p };
        return { x: (out[i - 1].x + 2 * p.x + out[i + 1].x) / 4, y: (out[i - 1].y + 2 * p.y + out[i + 1].y) / 4, p: p.p };
      });
    }
    return out;
  }

  function beautifyStrokes(list, mode) {
    for (const st of list) {
      if (!st || st.tool === 'hl') continue;
      const pts = st.pts || [];
      if (pts.length < 3) continue;
      if (mode === 'neat') {
        const s = pathStats(pts);
        const straight = s.chord / (s.len || 1);
        if (!s.closed && straight > 0.86 && s.len > 30) {
          const a = pts[0], b = pts[pts.length - 1];
          let bx = b.x, by = b.y;
          const ang = Math.abs(Math.atan2(b.y - a.y, b.x - a.x));
          if (ang < 0.16 || ang > Math.PI - 0.16) by = (a.y + b.y) / 2;
          if (Math.abs(ang - Math.PI / 2) < 0.16) bx = (a.x + b.x) / 2;
          st.pts = [{ x: a.x, y: a.y, p: 0.6 }, { x: bx, y: by, p: 0.6 }];
          continue;
        }
        st.pts = smoothPts(pts, 2);
        st.size = Math.round((st.size || 4) * 10) / 10;
      } else {
        st.pts = smoothPts(pts, 3);
      }
    }
  }

  function beautify(mode) {
    if (!page) return 0;
    const sel = selection;
    const list = sel && sel.strokes.length ? sel.strokes.map(i => page.strokes[i]) : page.strokes;
    pushHistory();
    beautifyStrokes(list, mode || 'smooth');
    render(); emit();
    return list.length;
  }

  /* ---------- التاريخ ---------- */
  function snapshot() {
    return JSON.stringify({ strokes: page.strokes, objs: page.objs });
  }
  function pushHistory() {
    if (!page) return;
    undoStack.push(snapshot());
    if (undoStack.length > 60) undoStack.shift();
    redoStack.length = 0;
    emit();
  }
  function restore(str) {
    const d = JSON.parse(str);
    page.strokes = d.strokes; page.objs = d.objs;
    selection = null;
    render(); emit();
  }
  function undo() {
    if (!undoStack.length) return;
    redoStack.push(snapshot());
    restore(undoStack.pop());
  }
  function redo() {
    if (!redoStack.length) return;
    undoStack.push(snapshot());
    restore(redoStack.pop());
  }

  let saveTimer = null;
  function emit() {
    if (hooks.onChange) {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => hooks.onChange(page), 350);
    }
    if (hooks.onHistory) hooks.onHistory(undoStack.length > 0, redoStack.length > 0);
  }

  /* ---------- إدخال ---------- */
  function pressureOf(e) {
    if (e.pointerType === 'mouse') return 0.5;
    return (e.pressure && e.pressure > 0) ? e.pressure : 0.5;
  }

  function onDown(e) {
    if (!page) return;
    if (opts.reviewMode) {
      const pt0 = toPage(e.offsetX, e.offsetY);
      const o = hitObject(pt0);
      if (o && (o.type === 'qa' || o.type === 'cover')) { o.revealed = !o.revealed; render(); }
      return;
    }
    if (opts.playMode) {
      const pt0 = toPage(e.offsetX, e.offsetY);
      const st = nearestStrokeWithTime(pt0, 40 / view.s);
      if (st && st.t != null && hooks.onSeekAudio) hooks.onSeekAudio(st.t);
      else toast('امسك على كلمة مسجلة');
      return;
    }
    if (e.pointerType === 'touch' && opts.penOnly && tool !== 'pan') {
      // رفض راحة اليد: نقبل اللمس فقط للتمرير بإصبعين
      pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY, type: e.pointerType });
      if (pointers.size >= 2) startPinch();
      return;
    }
    pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY, type: e.pointerType });
    if (pointers.size === 2) { startPinch(); cancelDraw(); return; }
    if (pointers.size > 2) return;

    const pt = toPage(e.offsetX, e.offsetY);
    if (tool === 'pan') { gesture = { kind: 'pan', sx: e.offsetX, sy: e.offsetY, vx: view.x, vy: view.y }; return; }

    // مقابض التحديد
    if (selection && tool !== 'text') {
      const hit = hitSelectionHandle(e.offsetX, e.offsetY);
      if (hit) {
        gesture = { kind: hit, start: pt, base: cloneSelection(), center: centerOf(selection.bbox) };
        return;
      }
      if (insideBBox(selection.bbox, pt)) {
        gesture = { kind: 'move', start: pt, base: cloneSelection(), moved: false };
        return;
      }
      selection = null; drawOverlay();
    }

    if (tool === 'pen' || tool === 'highlighter') {
      const st = {
        tool: tool === 'highlighter' ? 'hl' : 'pen',
        style: tool === 'highlighter' ? 'marker' : opts.penStyle,
        color: tool === 'highlighter' ? opts.hlColor : opts.color,
        size: tool === 'highlighter' ? opts.hlSize : opts.size,
        pts: [{ x: pt.x, y: pt.y, p: pressureOf(e) }]
      };
      pushHistory();
      if (hooks.recTime) { const t0 = hooks.recTime(); if (t0 != null) st.t = t0; }
      page.strokes.push(st);
      drawing = st;
      render();
      scheduleSnap();
    } else if (tool === 'eraser') {
      pushHistory();
      drawing = { tool: 'eraser', pts: [pt] };
      eraseAt(pt);
    } else if (tool === 'lasso') {
      drawing = { tool: 'lasso', pts: [pt] };
    } else if (tool === 'shape') {
      drawing = { tool: 'shape', start: pt, cur: pt, preview: true };
    } else if (tool === 'text') {
      const hitObj = hitObject(pt);
      if (hitObj && hitObj.type === 'text') { hooks.editText && hooks.editText(hitObj); return; }
      if (hitObj) { selectObj(hitObj); return; }
      const o = {
        type: 'text', id: uid(), x: Math.max(20, pt.x), y: Math.max(20, pt.y),
        w: Math.max(120, Math.min(page.w - pt.x - 30, page.w * 0.62)),
        text: '', font: opts.textFont, size: opts.textSize, color: opts.textColor, align: 'right'
      };
      pushHistory();
      page.objs.push(o);
      render();
      hooks.editText && hooks.editText(o, true);
    } else if (tool === 'image') {
      // الضغط على صورة موجودة يحددها
      const hitObj = hitObject(pt);
      if (hitObj) selectObj(hitObj);
    }
  }

  function onMove(e) {
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY, type: e.pointerType });
    if (pinch) { updatePinch(); return; }
    const pt = toPage(e.offsetX, e.offsetY);
    if (gesture) {
      if (gesture.kind === 'pan') {
        view.x = gesture.vx + (e.offsetX - gesture.sx);
        view.y = gesture.vy + (e.offsetY - gesture.sy);
        render();
      } else doGesture(pt);
      return;
    }
    if (!drawing) return;
    if (drawing.tool === 'pen' || drawing.tool === 'hl') {
      const last = drawing.pts[drawing.pts.length - 1];
      const dx = pt.x - last.x, dy = pt.y - last.y;
      if (drawing.snapped) {
        if (Math.hypot(dx, dy) < 9) return;
        drawing.pts = drawing.orig.map(p => ({ ...p }));
        drawing.snapped = null; drawing.snapBox = null;
        render();
      }
      if (dx * dx + dy * dy < 0.6) return;
      drawing.pts.push({ x: pt.x, y: pt.y, p: pressureOf(e) });
      scheduleSnap();
      // رسم الجزء الجديد فقط على القماش
      ctx.save();
      ctx.setTransform(dpr * view.s, 0, 0, dpr * view.s, dpr * view.x, dpr * view.y);
      const n = drawing.pts.length;
      if (n >= 2) {
        const a = drawing.pts[n - 2], b = drawing.pts[n - 1];
        drawStroke(ctx, { tool: drawing.tool, style: drawing.style, color: drawing.color, size: drawing.size, pts: [a, b] });
      }
      ctx.restore();
    } else if (drawing.tool === 'eraser') {
      drawing.pts.push(pt);
      eraseAt(pt);
    } else if (drawing.tool === 'lasso') {
      drawing.pts.push(pt);
      drawOverlay();
    } else if (drawing.tool === 'shape') {
      drawing.cur = pt;
      drawOverlay();
    }
  }

  function onUp(e) {
    pointers.delete(e.pointerId);
    if (pinch && pointers.size < 2) { pinch = null; }
    if (gesture) {
      if (gesture.kind === 'move' && !gesture.moved) { /* مجرد لمس */ }
      gesture = null;
      emit(); render(); return;
    }
    if (!drawing) return;
    clearTimeout(snapTimer);
    if (drawing.tool === 'pen' || drawing.tool === 'hl') {
      if (drawing.pts.length === 1) {
        const p = drawing.pts[0];
        drawing.pts.push({ x: p.x + 0.1, y: p.y + 0.1, p: p.p });
      }
      if (drawing.snapBox) {
        const i = page.strokes.indexOf(drawing);
        if (i >= 0) page.strokes.splice(i, 1);
        const b = drawing.snapBox;
        page.objs.push({ type: 'shape', id: uid(), shape: drawing.snapped, x1: b.x, y1: b.y, x2: b.x + b.w, y2: b.y + b.h, color: drawing.color, size: drawing.size, fill: false });
      }
      render();
    } else if (drawing.tool === 'eraser') {
      render();
    } else if (drawing.tool === 'lasso') {
      finishLasso();
    } else if (drawing.tool === 'shape') {
      const d = drawing;
      if (Math.abs(d.cur.x - d.start.x) > 4 || Math.abs(d.cur.y - d.start.y) > 4) {
        pushHistory();
        page.objs.push({
          type: 'shape', id: uid(), shape: opts.shape,
          x1: d.start.x, y1: d.start.y, x2: d.cur.x, y2: d.cur.y,
          color: opts.color, size: opts.size, fill: opts.shapeFill
        });
      }
    }
    drawing = null;
    render();
  }

  function cancelDraw() {
    if (drawing && (drawing.tool === 'pen' || drawing.tool === 'hl')) {
      const i = page.strokes.indexOf(drawing);
      if (i >= 0) page.strokes.splice(i, 1);
    }
    drawing = null;
    render();
  }

  function startPinch() {
    const pts = [...pointers.values()];
    if (pts.length < 2) return;
    const [a, b] = pts;
    pinch = {
      d: Math.hypot(a.x - b.x, a.y - b.y) || 1,
      mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      s: view.s, vx: view.x, vy: view.y
    };
  }
  function updatePinch() {
    const pts = [...pointers.values()];
    if (pts.length < 2 || !pinch) return;
    const [a, b] = pts;
    const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const f = d / pinch.d;
    const ns = Math.min(6, Math.max(0.2, pinch.s * f));
    // نقطة التثبيت: منتصف الإصبعين
    const anchor = { x: (pinch.mid.x - pinch.vx) / pinch.s, y: (pinch.mid.y - pinch.vy) / pinch.s };
    view.s = ns;
    view.x = mid.x - anchor.x * ns;
    view.y = mid.y - anchor.y * ns;
    render();
  }

  function onWheel(e) {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      zoomBy(e.deltaY > 0 ? 0.92 : 1.08, e.offsetX, e.offsetY);
    } else {
      e.preventDefault();
      view.y -= e.deltaY;
      view.x -= e.deltaX;
      render();
    }
  }

  /* ---------- ممحاة ---------- */
  function eraseAt(pt) {
    const r = opts.eraserSize;
    let removed = false;
    if (opts.eraserMode === 'stroke') {
      for (let i = page.strokes.length - 1; i >= 0; i--) {
        const st = page.strokes[i];
        if (strokeHits(st, pt, r)) { page.strokes.splice(i, 1); removed = true; }
      }
      // إزالة الأشكال والنصوص التي تلمس الممحاة
      for (let i = page.objs.length - 1; i >= 0; i--) {
        const o = page.objs[i];
        if (o.type === 'text' || o.type === 'image') {
          if (pt.x > o.x - r && pt.x < o.x + o.w + r && pt.y > o.y - r && pt.y < o.y + o.h + r) { page.objs.splice(i, 1); removed = true; }
        } else if (o.type === 'shape') {
          const b = shapeBBox(o);
          if (pt.x > b.x - r && pt.x < b.x + b.w + r && pt.y > b.y - r && pt.y < b.y + b.h + r) { page.objs.splice(i, 1); removed = true; }
        }
      }
    } else {
      // ممحاة دقيقة: تقص الضربة إلى أجزاء
      for (let i = page.strokes.length - 1; i >= 0; i--) {
        const st = page.strokes[i];
        if (!strokeHits(st, pt, r)) continue;
        const parts = splitStroke(st, pt, r);
        page.strokes.splice(i, 1, ...parts);
        removed = true;
      }
    }
    if (removed) render();
  }

  function strokeHits(st, pt, r) {
    const pts = st.pts;
    const rr = r + (st.size || 2) / 2;
    for (let i = 0; i < pts.length; i++) {
      const dx = pts[i].x - pt.x, dy = pts[i].y - pt.y;
      if (dx * dx + dy * dy <= rr * rr) return true;
      if (i > 0) {
        const a = pts[i - 1], b = pts[i];
        const vx = b.x - a.x, vy = b.y - a.y;
        const len2 = vx * vx + vy * vy;
        if (len2 > 0) {
          let t = ((pt.x - a.x) * vx + (pt.y - a.y) * vy) / len2;
          t = Math.max(0, Math.min(1, t));
          const cx = a.x + t * vx, cy = a.y + t * vy;
          const ddx = cx - pt.x, ddy = cy - pt.y;
          if (ddx * ddx + ddy * ddy <= rr * rr) return true;
        }
      }
    }
    return false;
  }

  function splitStroke(st, pt, r) {
    const parts = [];
    let cur = null;
    for (const p of st.pts) {
      const inside = Math.hypot(p.x - pt.x, p.y - pt.y) <= r + (st.size || 2) / 2;
      if (inside) { if (cur && cur.pts.length > 1) parts.push(cur); cur = null; }
      else {
        if (!cur) cur = { ...st, pts: [] };
        cur.pts.push(p);
      }
    }
    if (cur && cur.pts.length > 1) parts.push(cur);
    return parts;
  }

  /* ---------- لاسو وتحديد ---------- */
  function pointInPoly(pt, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
      if (((yi > pt.y) !== (yj > pt.y)) && (pt.x < (xj - xi) * (pt.y - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  }

  function finishLasso() {
    const poly = drawing.pts;
    if (poly.length < 3) { drawing = null; return; }
    const si = [], oi = [];
    page.strokes.forEach((st, i) => {
      if (st.pts.every(p => pointInPoly(p, poly))) si.push(i);
    });
    page.objs.forEach((o, i) => {
      const b = objBBox(o);
      if (pointInPoly({ x: b.x + b.w / 2, y: b.y + b.h / 2 }, poly)) oi.push(i);
    });
    drawing = null;
    if (!si.length && !oi.length) { selection = null; render(); toast('مفيش حاجة محددة'); return; }
    selection = { strokes: si, objs: oi };
    selection.bbox = selectionBBox(selection);
    render();
    toast('تم التحديد — اسحب لنقله أو استخدم المقابض');
  }

  function objBBox(o) {
    if (o.type === 'shape') return shapeBBox(o);
    return { x: o.x, y: o.y, w: o.w, h: o.h };
  }
  function shapeBBox(o) {
    return { x: Math.min(o.x1, o.x2), y: Math.min(o.y1, o.y2), w: Math.abs(o.x2 - o.x1), h: Math.abs(o.y2 - o.y1) };
  }
  function selectionBBox(sel) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const i of sel.strokes) for (const p of page.strokes[i].pts) {
      x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
    }
    for (const i of sel.objs) {
      const b = objBBox(page.objs[i]);
      x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h);
    }
    if (x0 === Infinity) return { x: 0, y: 0, w: 0, h: 0 };
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  function centerOf(b) { return { x: b.x + b.w / 2, y: b.y + b.h / 2 }; }
  function insideBBox(b, pt) { return pt.x >= b.x - 8 && pt.x <= b.x + b.w + 8 && pt.y >= b.y - 8 && pt.y <= b.y + b.h + 8; }

  function cloneSelection() {
    const strokes = selection.strokes.map(i => JSON.parse(JSON.stringify(page.strokes[i])));
    const objs = selection.objs.map(i => JSON.parse(JSON.stringify(page.objs[i])));
    return { strokes, objs, bbox: { ...selection.bbox } };
  }

  function hitSelectionHandle(sx, sy) {
    const b = selection.bbox;
    const a = toScreen(b.x, b.y), c = toScreen(b.x + b.w, b.y + b.h);
    const pts = [[a.x, a.y], [c.x, a.y], [a.x, c.y], [c.x, c.y]];
    for (const [x, y] of pts) if (Math.hypot(sx - x, sy - y) < 20) return 'scale';
    return null;
  }

  function doGesture(pt) {
    const g = gesture;
    if (g.kind === 'pan') {
      view.x = g.vx + 0; // محجوز
      return;
    }
    if (g.kind === 'move') {
      const dx = pt.x - g.start.x, dy = pt.y - g.start.y;
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) g.moved = true;
      applyTransform(t => ({ x: t.x + dx, y: t.y + dy }), null, { dx, dy });
      selection.bbox = { ...g.base.bbox, x: g.base.bbox.x + dx, y: g.base.bbox.y + dy };
      render();
      return;
    }
    if (g.kind === 'scale') {
      const c = g.center;
      const d0 = Math.hypot(g.start.x - c.x, g.start.y - c.y) || 1;
      const d1 = Math.hypot(pt.x - c.x, pt.y - c.y);
      const k = Math.max(0.15, Math.min(8, d1 / d0));
      applyTransform(t => ({ x: c.x + (t.x - c.x) * k, y: c.y + (t.y - c.y) * k }), k);
      const b = g.base.bbox;
      selection.bbox = { x: c.x + (b.x - c.x) * k, y: c.y + (b.y - c.y) * k, w: b.w * k, h: b.h * k };
      render();
    }
  }

  function applyTransform(fn, scaleK, move) {
    const base = gesture.base;
    // الضربات
    selection.strokes.forEach((idx, k) => {
      const src = base.strokes[k];
      const dst = page.strokes[idx];
      dst.pts = src.pts.map(p => { const q = fn({ x: p.x, y: p.y }); return { x: q.x, y: q.y, p: p.p }; });
      if (scaleK) dst.size = Math.max(0.5, src.size * scaleK);
    });
    selection.objs.forEach((idx, k) => {
      const src = base.objs[k];
      const dst = page.objs[idx];
      if (src.type === 'shape') {
        const a = fn({ x: src.x1, y: src.y1 }), b = fn({ x: src.x2, y: src.y2 });
        dst.x1 = a.x; dst.y1 = a.y; dst.x2 = b.x; dst.y2 = b.y;
        if (scaleK) dst.size = Math.max(0.5, src.size * scaleK);
      } else {
        const a = fn({ x: src.x, y: src.y });
        dst.x = a.x; dst.y = a.y;
        if (scaleK) { dst.w = src.w * scaleK; dst.h = (src.h || 0) * scaleK; if (src.size) dst.size = src.size * scaleK; }
      }
    });
  }

  function hitObject(pt) {
    for (let i = page.objs.length - 1; i >= 0; i--) {
      const o = page.objs[i];
      const b = objBBox(o);
      if (o.type === 'text') {
        const h = textMetrics(ctx, o).h;
        if (pt.x > b.x - 10 && pt.x < b.x + b.w + 10 && pt.y > b.y - 6 && pt.y < b.y + h + 6) return o;
      } else if (pt.x > b.x && pt.x < b.x + b.w && pt.y > b.y && pt.y < b.y + b.h) return o;
    }
    return null;
  }

  function selectObj(o) {
    const idx = page.objs.indexOf(o);
    if (idx < 0) return;
    selection = { strokes: [], objs: [idx] };
    selection.bbox = selectionBBox(selection);
    render();
  }

  function deleteSelection() {
    if (!selection) return;
    pushHistory();
    const s = new Set(selection.strokes), o = new Set(selection.objs);
    page.strokes = page.strokes.filter((_, i) => !s.has(i));
    page.objs = page.objs.filter((_, i) => !o.has(i));
    selection = null;
    render(); emit();
  }

  function duplicateSelection() {
    if (!selection) return;
    pushHistory();
    const newStrokes = selection.strokes.map(i => {
      const c = JSON.parse(JSON.stringify(page.strokes[i]));
      c.pts = c.pts.map(p => ({ x: p.x + 24, y: p.y + 24, p: p.p }));
      return c;
    });
    const newObjs = selection.objs.map(i => {
      const c = JSON.parse(JSON.stringify(page.objs[i]));
      c.id = uid();
      c.x = (c.x || c.x1) + 24; c.y = (c.y || c.y1) + 24;
      if (c.type === 'shape') { c.x1 += 24; c.y1 += 24; c.x2 += 24; c.y2 += 24; }
      return c;
    });
    page.strokes.push(...newStrokes);
    page.objs.push(...newObjs);
    const sIdx = newStrokes.map((_, k) => page.strokes.length - newStrokes.length + k);
    const oIdx = newObjs.map((_, k) => page.objs.length - newObjs.length + k);
    selection = { strokes: sIdx, objs: oIdx };
    selection.bbox = selectionBBox(selection);
    render(); emit();
  }

  function recolorSelection(color) {
    if (!selection) return;
    pushHistory();
    selection.strokes.forEach(i => { page.strokes[i].color = color; });
    selection.objs.forEach(i => { const o = page.objs[i]; if (o.type !== 'image') o.color = color; });
    render(); emit();
  }

  /* ---------- صور ---------- */
  async function loadImage(blobId) {
    if (imgCache.has(blobId)) return imgCache.get(blobId);
    const blob = await DB.getBlob(blobId);
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
    imgCache.set(blobId, img);
    return img;
  }

  async function preload(pageObj) {
    const ids = pageObj.objs.filter(o => o.type === 'image').map(o => o.blobId);
    for (const id of ids) { try { await loadImage(id); } catch (e) {} }
    if ((pageObj.bgKind === 'pdf' || pageObj.bgKind === 'image') && pageObj.bgId) { try { await loadBg(pageObj); } catch (e) {} }
    render();
  }

  async function loadBg(p) {
    if ((p.bgKind === 'pdf' || p.bgKind === 'image') && p.bgId && !bgCache.has(p.bgId)) {
      try { const img = await loadImage(p.bgId); bgCache.set(p.bgId, img); } catch (e) { return null; }
    }
    return p.bgId ? (bgCache.get(p.bgId) || null) : null;
  }

  /* ---------- تصدير ---------- */
  function renderToCanvas(p, targetW) {
    const scale = targetW / p.w;
    const c = document.createElement('canvas');
    c.width = Math.round(p.w * scale);
    c.height = Math.round(p.h * scale);
    const cx = c.getContext('2d');
    cx.scale(scale, scale);
    drawContent(cx, p);
    return c;
  }

  /* ---------- واجهة عامة ---------- */
  return {
    init, setPage, render, fit, zoomBy, undo, redo,
    setTool: t => { tool = t; if (t !== 'lasso') { selection = null; } render(); },
    getTool: () => tool,
    setOpt: (k, v) => { opts[k] = v; },
    getOpt: k => opts[k],
    deleteSelection, duplicateSelection, recolorSelection,
    getSelection: () => selection,
    clearSelection: () => { selection = null; render(); },
    addObject: o => { pushHistory(); page.objs.push(o); render(); emit(); },
    updateObject: (o, opts2 = {}) => { if (!opts2.noHistory) pushHistory(); render(); emit(); },
    beautify, nearestStrokeWithTime,
    pathStats,
    pushHistory, emit, renderToCanvas,
    preload, loadImage, loadBg,
    getView: () => view, getPage: () => page,
    toScreen, toPage,
    hasSelection: () => !!selection,
    selectObject: o => selectObj(o),
    textMetrics: o => textMetrics(ctx, o)
  };
})();

/* ============ تحويل الخط لنص + تلخيص محلي ============ */
const OCR = (() => {

  /* يجمع ضربات القلم في سطور حسب تقاطع الرؤوس */
  function groupLines(strokes) {
    if (!strokes.length) return [];
    const items = strokes.map(st => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const p of st.pts) {
        if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x;
        if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y;
      }
      return { st, x0, y0, x1, y1, cy: (y0 + y1) / 2, h: Math.max(1, y1 - y0) };
    });
    items.sort((a, b) => a.cy - b.cy);
    const lines = [];
    for (const it of items) {
      let placed = false;
      for (const ln of lines) {
        const overlap = Math.min(ln.y1, it.y1) - Math.max(ln.y0, it.y0);
        if (overlap > 0.35 * Math.min(ln.h, it.h)) {
          ln.items.push(it);
          ln.y0 = Math.min(ln.y0, it.y0); ln.y1 = Math.max(ln.y1, it.y1);
          ln.h = ln.y1 - ln.y0;
          placed = true; break;
        }
      }
      if (!placed) lines.push({ items: [it], y0: it.y0, y1: it.y1, h: it.h });
    }
    lines.forEach(ln => ln.items.sort((a, b) => a.x0 - b.x0));
    return lines;
  }

  function lineInk(line) {
    const W = 400, H = 120;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const it of line.items) for (const p of it.st.pts) {
      if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x;
      if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y;
    }
    const bw = Math.max(1, x1 - x0), bh = Math.max(1, y1 - y0);
    const scale = Math.min((W - 20) / bw, (H - 20) / bh);
    const ink = [];
    for (const it of line.items) {
      const stroke = [];
      for (const p of it.st.pts) {
        stroke.push([Math.round((p.x - x0) * scale + 10), Math.round((p.y - y0) * scale + 10)]);
      }
      if (stroke.length) ink.push(stroke);
    }
    return { ink, W, H };
  }

  async function recognizeStrokes(strokes) {
    const lines = groupLines(strokes);
    if (!lines.length) return [];
    const payload = {
      options: 'enable_pre_space',
      requests: lines.map(ln => {
        const { ink, W, H } = lineInk(ln);
        return { writing_guide: { writing_area_width: W, writing_area_height: H }, ink, language: 'ar' };
      })
    };
    const res = await fetch('https://inputtools.google.com/request?itc=ar-t-i0-handwrit&app=demopage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    if (!Array.isArray(data) || data[0] !== 'SUCCESS') throw new Error('تعذر التعرف على الخط');
    const results = data[1] || [];
    return results.map(r => {
      if (!r) return '';
      const cands = Array.isArray(r[1]) ? r[1].filter(x => typeof x === 'string') : [];
      let t = '';
      // الرد بيرجع [معرّف الطلب, [أفضل التوقعات...], [], {...}]
      const first = typeof r[0] === 'string' ? r[0].trim() : '';
      if (first && !/^[0-9a-f]{16}$/.test(first) && /[\u0600-\u06FFA-Za-z]/.test(first)) t = first;
      if (!t && cands.length) t = String(cands[0]).trim();
      if (!t || !/[\u0600-\u06FFA-Za-z0-9]/.test(t)) return '';
      return t;
    }).filter(Boolean);
  }

  /* ---------- تلخيص محلي ---------- */
  const STOP = new Set(('من في على إلى عن أن إن كان كانت هذا هذه ذلك التي الذي الذين ما لا لم لن قد كل بعض غير بين مع أو ثم حتى إذا كما وهو وهي هو هي هم أنا انت أنت نحن كانوا يكون تكون هناك أيضا ايضا جدا كذلك لكن بل عند لدى بعد قبل فوق تحت أمام خلف حول دون سوى نحو منذ خلال ضد أي أيُّ').split(/\s+/));

  function sentences(text) {
    return String(text || '')
      .replace(/\r/g, '')
      .split(/(?<=[.!؟?؛;])\s+|\n+/)
      .map(s => s.trim())
      .filter(s => s.length > 12);
  }

  function words(s) {
    return (s.toLowerCase().match(/[\u0600-\u06FF\u0750-\u077FA-Za-z0-9]{2,}/g) || []);
  }

  function summarize(text, maxPoints = 5) {
    const sents = sentences(text);
    if (!sents.length) return { points: [], keywords: [] };
    if (sents.length <= maxPoints) {
      return { points: sents, keywords: topKeywords(text, 6) };
    }
    const freq = new Map();
    for (const s of sents) for (const w of words(s)) {
      if (STOP.has(w)) continue;
      freq.set(w, (freq.get(w) || 0) + 1);
    }
    const scored = sents.map((s, i) => {
      const ws = words(s).filter(w => !STOP.has(w));
      let sc = 0;
      for (const w of ws) sc += freq.get(w) || 0;
      sc = sc / Math.sqrt(ws.length + 3);
      return { s, i, sc };
    });
    const top = scored.slice().sort((a, b) => b.sc - a.sc).slice(0, maxPoints)
      .sort((a, b) => a.i - b.i).map(x => x.s);
    return { points: top, keywords: topKeywords(text, 8) };
  }

  function topKeywords(text, n = 8) {
    const freq = new Map();
    for (const w of words(text)) {
      if (STOP.has(w) || w.length < 3) continue;
      freq.set(w, (freq.get(w) || 0) + 1);
    }
    return [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(e => e[0]);
  }

  /* بطاقات مراجعة: سؤال/جواب من النص */
  function flashcards(text, max = 8) {
    const out = [];
    const sents = sentences(text);
    for (const s of sents) {
      const m = s.match(/^(.{3,60}?)\s*[:：]\s*(.{3,})$/);
      if (m) { out.push({ q: 'ما ' + m[1].trim() + '؟', a: m[2].trim() }); continue; }
      const m2 = s.match(/^(.{3,60}?)\s+(هو|هي|يعني|تعني|عبارة عن)\s+(.{3,})$/);
      if (m2) { out.push({ q: 'ما ' + m2[1].trim() + '؟', a: m2[3].trim() }); continue; }
      const kw = words(s).filter(w => !STOP.has(w) && w.length > 3);
      if (kw.length >= 4) {
        const target = kw[Math.floor(kw.length / 2)];
        out.push({ q: s.replace(new RegExp(target, 'u'), 'ـــــ'), a: target });
      }
      if (out.length >= max) break;
    }
    return out.slice(0, max);
  }

  return { recognizeStrokes, groupLines, summarize, flashcards, topKeywords };
})();

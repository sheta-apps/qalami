/* ============ إضافات قلمي ============ */

function arNum(n) {
  const d = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
  return String(n).split('').map(c => d[+c] || c).join('');
}
function todayKey(d) {
  const t = d || new Date();
  return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0');
}
function blobToDataURL(blob) {
  return new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(fr.result);
    fr.onerror = rej;
    fr.readAsDataURL(blob);
  });
}
function dataURLToBlob(dataUrl) {
  const [head, body] = String(dataUrl).split(',');
  const mime = (head.match(/:(.*?);/) || [])[1] || 'application/octet-stream';
  const bin = atob(body || '');
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

/* ============ 1) نسخة احتياطية ============ */
async function exportBackup() {
  loader(true, 'بجهز النسخة الاحتياطية…');
  try {
    const notebooks = await DB.all('notebooks');
    const pages = await DB.all('pages');
    let folders = [];
    try { folders = await DB.all('folders'); } catch (e) {}
    const rawBlobs = await DB.all('blobs');
    const blobs = [];
    for (const b of rawBlobs) {
      if (!b || !b.blob) continue;
      try { blobs.push({ id: b.id, data: await blobToDataURL(b.blob) }); } catch (e) {}
    }
    const meta = {};
    for (const k of ['qalami_quickpens', 'qalami_pomo', 'qalami_reminder', 'qalami_lefty', 'qalami_pin']) {
      const v = localStorage.getItem(k);
      if (v != null) meta[k] = v;
    }
    const data = { app: 'qalami', version: 2, at: nowISO(), notebooks, pages, folders, blobs, meta };
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    downloadBlob(blob, 'qalami-backup-' + todayKey() + '.json');
    toast('النسخة الاحتياطية جاهزة (' + notebooks.length + ' دفتر)');
  } catch (e) {
    console.error(e);
    toast('تعذر عمل النسخة الاحتياطية');
  }
  loader(false);
}

function importBackupSheet() {
  openSheet('استعادة نسخة احتياطية', `
    <p style="font-size:13px;line-height:1.9;margin:0;color:var(--ink-2)">اختار ملف النسخة (اللي نزّلته من «نسخة احتياطية»). الملف بيضيف الدفاتر اللي مش موجودة عندك.</p>
    <div class="sheet-actions"><button class="btn-primary" id="bkPick">اختار الملف</button></div>
  `, body => {
    $('#bkPick', body).onclick = () => { closeSheet(); $('#backupFile').click(); };
  });
}

async function importBackup(file) {
  if (!file) return;
  loader(true, 'بسترجع النسخة…');
  try {
    const txt = await file.text();
    const data = JSON.parse(txt);
    if (!data || data.app !== 'qalami') throw new Error('ملف غلط');
    let added = 0;
    const haveNb = new Set((await DB.all('notebooks')).map(n => n.id));
    for (const f of data.folders || []) {
      try { await DB.put('folders', f); } catch (e) {}
    }
    for (const nb of data.notebooks || []) {
      if (haveNb.has(nb.id)) continue;
      await DB.put('notebooks', nb);
      added++;
    }
    const haveBlob = new Set((await DB.all('blobs')).map(b => b.id));
    for (const b of data.blobs || []) {
      if (haveBlob.has(b.id)) continue;
      try { await DB.put('blobs', { id: b.id, blob: dataURLToBlob(b.data) }); } catch (e) {}
    }
    for (const p of data.pages || []) {
      const ex = await DB.get('pages', p.id);
      if (ex) continue;
      await DB.put('pages', p);
    }
    for (const [k, v] of Object.entries(data.meta || {})) {
      try { if (localStorage.getItem(k) == null) localStorage.setItem(k, v); } catch (e) {}
    }
    await loadLibrary();
    toast(added ? 'تمت استعادة ' + added + ' دفتر' : 'مفيش دفاتر جديدة في الملف');
  } catch (e) {
    console.error(e);
    toast('الملف مش مقروء أو مش نسخة قلمي');
  }
  loader(false);
}

/* ============ 2) المصحف ============ */
let QURAN = null;
async function loadQuran() {
  if (QURAN) return QURAN;
  const res = await fetch('quran.json');
  QURAN = await res.json();
  return QURAN;
}

function quranNorm(s) {
  return String(s)
    .replace(/[\u064B-\u0652\u0670\u06D6-\u06ED\u0640]/g, '')
    .replace(/[\u0625\u0623\u0622]/g, '\u0627')
    .replace(/\u0649/g, '\u064A')
    .replace(/\u0629/g, '\u0647')
    .replace(/\s+/g, ' ')
    .trim();
}

let MUTA_IDX = null;
function buildMutaIndex() {
  if (MUTA_IDX) return MUTA_IDX;
  const idx = new Map();
  QURAN.ayahs.forEach((list, si) => {
    list.forEach((txt, ai) => {
      const w = quranNorm(txt).split(' ');
      for (let i = 0; i + 4 <= w.length; i++) {
        const k = w.slice(i, i + 4).join(' ');
        if (k.length < 12) continue;
        if (!idx.has(k)) idx.set(k, []);
        idx.get(k).push([si + 1, ai + 1]);
      }
    });
  });
  MUTA_IDX = idx;
  return idx;
}

async function quranSheet(prefillSurah) {
  loader(true, 'بفتح المصحف…');
  let q;
  try { q = await loadQuran(); } catch (e) { loader(false); toast('ملف المصحف مش متاح'); return; }
  loader(false);
  const s0 = prefillSurah || 1;
  openSheet('إدراج آية', `
    <div class="field"><label>السورة</label>
      <select id="qS">${q.names.map((n, i) => `<option value="${i + 1}" ${i + 1 === s0 ? 'selected' : ''}>${i + 1}. ${esc(n)}</option>`).join('')}</select>
    </div>
    <div class="panel-row" style="gap:8px">
      <div class="field" style="flex:1"><label>من آية</label><input id="qF" type="number" min="1" value="1" inputmode="numeric"></div>
      <div class="field" style="flex:1"><label>إلى آية</label><input id="qT" type="number" min="1" value="1" inputmode="numeric"></div>
    </div>
    <div class="field"><label>معاينة</label>
      <div class="ai-card" id="qPrev" style="font-family:Amiri,serif;font-size:21px;line-height:2.3;text-align:center;direction:rtl;max-height:220px;overflow:auto"></div>
    </div>
    <div class="sheet-actions">
      <button class="btn-ghost" id="qMuta">المتشابهات</button>
      <button class="btn-primary" id="qIns">إدراج في الصفحة</button>
    </div>
  `, body => {
    const sel = $('#qS', body), f = $('#qF', body), t = $('#qT', body), prev = $('#qPrev', body);
    const refresh = () => {
      const si = +sel.value;
      const arr = q.ayahs[si - 1] || [];
      f.max = arr.length; t.max = arr.length;
      if (+f.value > arr.length) f.value = arr.length;
      if (+t.value > arr.length) t.value = arr.length;
      if (+t.value < +f.value) t.value = f.value;
      const from = Math.max(1, +f.value || 1), to = Math.min(arr.length, Math.max(from, +t.value || from));
      let txt = '';
      for (let i = from; i <= to; i++) txt += (arr[i - 1] || '') + ' ﴿' + arNum(i) + '﴾ ';
      prev.textContent = txt || '—';
    };
    sel.onchange = refresh; f.oninput = refresh; t.oninput = refresh;
    refresh();
    $('#qIns', body).onclick = () => {
      const si = +sel.value;
      const from = Math.max(1, +f.value || 1);
      const to = Math.min((q.ayahs[si - 1] || []).length, Math.max(from, +t.value || from));
      closeSheet();
      insertAyahs(si, from, to);
    };
    $('#qMuta', body).onclick = () => {
      const si = +sel.value;
      const from = Math.max(1, +f.value || 1);
      const to = Math.min((q.ayahs[si - 1] || []).length, Math.max(from, +t.value || from));
      mutashabihatSheet(si, from, to);
    };
  });
}

function contentBottom(pg) {
  let bottom = 60;
  for (const o of pg.objs) {
    if (o.type === 'text') { const m = Engine.textMetrics(o); bottom = Math.max(bottom, o.y + m.h); }
    else if (o.type === 'qa') bottom = Math.max(bottom, o.y + (o.h || 240));
    else if (o.type === 'cover' || o.type === 'image') bottom = Math.max(bottom, o.y + (o.h || 0));
    else if (o.type === 'shape') bottom = Math.max(bottom, Math.max(o.y1, o.y2));
  }
  for (const st of pg.strokes) for (const p of st.pts) bottom = Math.max(bottom, p.y);
  return bottom;
}

async function insertAyahs(si, from, to) {
  const q = QURAN;
  const arr = q.ayahs[si - 1] || [];
  let txt = '';
  for (let i = from; i <= to; i++) txt += (arr[i - 1] || '') + ' ﴿' + arNum(i) + '﴾ ';
  let pg = Engine.getPage();
  if (!pg) return;
  let top = contentBottom(pg) + 40;
  if (top > pg.h - 320) {
    await addPage('blank');
    pg = Engine.getPage();
    top = 80;
  }
  const label = { type: 'text', id: uid(), x: 70, y: top, w: pg.w - 140, text: 'سورة ' + q.names[si - 1] + ' — ' + arNum(from) + (to !== from ? ':' + arNum(to) : ''), font: 'ruqaa', size: 32, color: '#12786a', align: 'center' };
  const obj = { type: 'text', id: uid(), x: 70, y: top + 60, w: pg.w - 140, text: txt.trim(), font: 'amiri', size: 36, color: '#1b1b1b', align: 'center', quran: true };
  Engine.addObject(label);
  Engine.addObject(obj);
  Engine.fit();
  Engine.render();
  toast('الآيات اتنزلت في الصفحة');
}

async function mutashabihatSheet(si, from, to) {
  if (!QURAN) { try { await loadQuran(); } catch (e) { toast('ملف المصحف مش متاح'); return; } }
  const q = QURAN;
  loader(true, 'بدور على المتشابهات…');
  const arr = q.ayahs[si - 1] || [];
  let base = '';
  for (let i = from; i <= to; i++) base += ' ' + (arr[i - 1] || '');
  let idx;
  try { idx = buildMutaIndex(); } catch (e) { loader(false); toast('تعذر البحث'); return; }
  const words = quranNorm(base).split(' ').filter(Boolean);
  const hits = new Map();
  for (let i = 0; i + 4 <= words.length; i++) {
    const k = words.slice(i, i + 4).join(' ');
    const list = idx.get(k);
    if (!list) continue;
    for (const [s2, a2] of list) {
      if (s2 === si && a2 >= from && a2 <= to) continue;
      const key = s2 + ':' + a2;
      hits.set(key, (hits.get(key) || 0) + 1);
    }
  }
  loader(false);
  const top = [...hits.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
  if (!top.length) {
    openSheet('المتشابهات', `<p style="font-size:13.5px;line-height:1.9;margin:0">مفيش آيات متشابهة مع الآية دي في الأربع كلمات المتتالية.</p>
      <div class="sheet-actions"><button class="btn-ghost" data-close="1">تمام</button></div>`);
    return;
  }
  openSheet('متشابهات ' + q.names[si - 1], top.map(([key, n]) => {
    const [s2, a2] = key.split(':').map(Number);
    return `<div class="list-row" data-ins="${s2}:${a2}"><div class="lr-ico">${arNum(n)}</div><div class="lr-txt"><b style="font-family:Amiri,serif;font-size:15px;line-height:1.9">${esc(q.ayahs[s2 - 1][a2 - 1])}</b><span>${esc(q.names[s2 - 1])} — آية ${arNum(a2)}</span></div></div>`;
  }).join('') + `<div class="sheet-actions"><button class="btn-ghost" data-close="1">قفل</button></div>`, body => {
    body.querySelectorAll('[data-ins]').forEach(r => r.onclick = () => {
      const [s2, a2] = r.dataset.ins.split(':').map(Number);
      closeSheet();
      insertAyahs(s2, a2, a2);
    });
  });
}

/* ============ 3) حفظ ومراجعة ============ */
function reviewCardSheet() {
  const pg = Engine.getPage();
  if (!pg) return;
  openSheet('بطاقة سؤال وجواب', `
    <div class="field"><label>السؤال</label><textarea id="qaQ" placeholder="اكتب السؤال"></textarea></div>
    <div class="field"><label>الإجابة (مخفية لحد ما تدوس)</label><textarea id="qaA" placeholder="اكتب الإجابة"></textarea></div>
    <div class="sheet-actions"><button class="btn-ghost" data-close="1">إلغاء</button><button class="btn-primary" id="qaOk">إضافة</button></div>
  `, body => {
    $('#qaOk', body).onclick = () => {
      const q = $('#qaQ', body).value.trim();
      const a = $('#qaA', body).value.trim();
      if (!q) return;
      const w = Math.round(pg.w * 0.82);
      const base = pg.template === 'review' ? 220 : 60;
      const top = Math.max(base, contentBottom(pg) + 40);
      Engine.addObject({
        type: 'qa', id: uid(), x: (pg.w - w) / 2, y: top, w, h: 260,
        q, a, revealed: false, font: 'cairo', size: 30, color: '#1b1b1b'
      });
      closeSheet();
      toast('البطاقة اتضافت — فعّل «مراجعة» لتكشف الإجابة');
    };
  });
}

function toggleReviewMode(force) {
  const on = force == null ? !Engine.getOpt('reviewMode') : !!force;
  Engine.setOpt('reviewMode', on);
  Engine.setOpt('playMode', false);
  const b = $('#btnReview');
  if (b) b.classList.toggle('active', on);
  toast(on ? 'وضع المراجعة: دوس على البطاقة أو الغطاء تكشفه' : 'رجعت للكتابة');
}

function addCoverAt(x, y, w, h, label) {
  Engine.addObject({ type: 'cover', id: uid(), x, y, w, h, label: label || 'اضغط للكشف', revealed: false, fill: '#fdfbf4' });
}

function coverPageContent() {
  const pg = Engine.getPage();
  if (!pg) return;
  if (pg.strokes.length) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const st of pg.strokes) for (const p of st.pts) {
      x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
    }
    if (x0 < Infinity) addCoverAt(x0 - 12, y0 - 12, (x1 - x0) + 24, (y1 - y0) + 24, 'غطاء الكتابة');
  }
  for (const o of pg.objs) {
    if (o.type === 'text' && !o.revealed) {
      const m = Engine.textMetrics(o);
      addCoverAt(o.x - 8, o.y - 8, o.w + 16, m.h + 16, 'غطاء النص');
    }
  }
  toast('اتغطى — فعّل «مراجعة» واكشف واحدة واحدة');
}

function clearCovers() {
  const pg = Engine.getPage();
  if (!pg) return;
  const before = pg.objs.length;
  pg.objs = pg.objs.filter(o => o.type !== 'cover');
  Engine.render(); Engine.emit();
  toast(before === pg.objs.length ? 'مفيش أغطية' : 'الأغطية اتشالت');
}

function hifzSheet() {
  const pg = Engine.getPage();
  const r = pg.review || null;
  openSheet('وضع الحفظ', `
    <div class="list-row" data-act="cover"><div class="lr-ico">▭</div><div class="lr-txt"><b>غطِّ الصفحة</b><span>غطاء فوق الكتابة والنصوص — تكشفه بلمسة</span></div><div class="lr-chev">›</div></div>
    <div class="list-row" data-act="review"><div class="lr-ico">👁</div><div class="lr-txt"><b>${Engine.getOpt('reviewMode') ? 'إيقاف وضع المراجعة' : 'تشغيل وضع المراجعة'}</b><span>اللمس يكشف الغطاء</span></div><div class="lr-chev">›</div></div>
    <div class="list-row" data-act="clear"><div class="lr-ico">✕</div><div class="lr-txt"><b>امسح الأغطية</b></div><div class="lr-chev">›</div></div>
    <div class="list-row" data-act="grade"><div class="lr-ico">★</div><div class="lr-txt"><b>جدولة مراجعة الصفحة</b><span>${r ? 'المراجعة الجاية: ' + r.due : 'لسه مش مجدولة'}</span></div><div class="lr-chev">›</div></div>
    <div class="sheet-actions">
      <button class="btn-ghost" id="hzGood">حفظتها كويس</button>
      <button class="btn-primary" id="hzHard">صعبة</button>
    </div>
  `, body => {
    body.querySelectorAll('[data-act]').forEach(row => row.onclick = () => {
      const a = row.dataset.act;
      closeSheet();
      if (a === 'cover') coverPageContent();
      if (a === 'review') toggleReviewMode();
      if (a === 'clear') clearCovers();
      if (a === 'grade') reviewScheduleSheet();
    });
    $('#hzGood', body).onclick = () => { closeSheet(); gradeReviewPage(pg, true); };
    $('#hzHard', body).onclick = () => { closeSheet(); gradeReviewPage(pg, false); };
  });
}

async function gradeReviewPage(pg, good) {
  const r = pg.review || { reps: 0, interval: 0, ease: 2.5 };
  if (good) {
    r.reps = (r.reps || 0) + 1;
    r.interval = r.reps === 1 ? 1 : r.reps === 2 ? 3 : Math.max(1, Math.round((r.interval || 1) * (r.ease || 2.5)));
    r.ease = Math.min(3.2, (r.ease || 2.5) + 0.05);
  } else {
    r.reps = 0;
    r.interval = 1;
    r.ease = Math.max(1.6, (r.ease || 2.5) - 0.2);
  }
  const d = new Date();
  d.setDate(d.getDate() + r.interval);
  r.due = todayKey(d);
  pg.review = r;
  await DB.put('pages', pg);
  toast(good ? 'تمام — المراجعة الجاية بعد ' + r.interval + ' يوم' : 'هنراجعها بكره');
}

async function reviewScheduleSheet() {
  loader(true, 'بجمع المراجعات…');
  const all = await DB.all('pages');
  const nbs = await DB.all('notebooks');
  const nbMap = new Map(nbs.map(n => [n.id, n]));
  const today = todayKey();
  const due = all.filter(p => p.review && p.review.due && p.review.due <= today)
    .sort((a, b) => (a.review.due || '').localeCompare(b.review.due || ''));
  loader(false);
  if (!due.length) {
    openSheet('مراجعة اليوم', `<p style="font-size:13.5px;line-height:1.9;margin:0">مفيش صفحات مستحقة النهاردة. غطّي صفحة من «وضع الحفظ» واضغط «حفظتها كويس» عشان تدخل جدول المراجعة.</p>
      <div class="sheet-actions"><button class="btn-ghost" data-close="1">تمام</button></div>`);
    return;
  }
  openSheet('مراجعة اليوم (' + due.length + ')', due.slice(0, 40).map(p => {
    const nb = nbMap.get(p.nb);
    return `<div class="list-row" data-open="${p.nb}:${p.idx}"><div class="lr-ico">📄</div><div class="lr-txt"><b>${esc((nb && nb.title) || 'دفتر')} — صفحة ${p.idx + 1}</b><span>مستحقة ${p.review.due}</span></div><div class="lr-chev">›</div></div>`;
  }).join(''), body => {
    body.querySelectorAll('[data-open]').forEach(r => r.onclick = async () => {
      const [nbId, idx] = r.dataset.open.split(':');
      closeSheet();
      await openNotebook(nbId);
      await showPage(+idx);
    });
  });
}

/* ---------- الصوت مع الكتابة ---------- */
let playAudio = null;
async function seekAudio(t) {
  const pg = Engine.getPage();
  const list = (pg && pg.audio) || [];
  if (!list.length) { toast('مفيش تسجيل في الصفحة دي'); return; }
  const a = list[list.length - 1];
  const blob = await DB.getBlob(a.blobId);
  if (!blob) return;
  if (playAudio) { playAudio.pause(); }
  playAudio = new Audio(URL.createObjectURL(blob));
  const go = () => { try { playAudio.currentTime = Math.max(0, t / 1000); } catch (e) {} playAudio.play().catch(() => {}); };
  if (playAudio.readyState >= 1) go(); else playAudio.onloadedmetadata = go;
  toast('بيتشغل من الدقيقة ' + Math.floor(t / 60000) + ':' + String(Math.floor((t % 60000) / 1000)).padStart(2, '0'));
}

function togglePlayMode() {
  const on = !Engine.getOpt('playMode');
  Engine.setOpt('playMode', on);
  if (on) Engine.setOpt('reviewMode', false);
  toast(on ? 'وضع الاستماع: دوس على أي كلمة تسمع اللي اتقال وقتها' : 'رجعت للكتابة');
}

/* ============ 4) مرجع PDF جانبًا ============ */
let refDoc = null, refPageNo = 1, refTotal = 0, refName = '';
function refPaneEl() { return document.getElementById('refPane'); }

function openRefPane() {
  const el = refPaneEl();
  if (!el) return;
  el.classList.remove('hidden');
  if (!refDoc) { toast('اختار ملف PDF للمرجع'); document.getElementById('refFile').click(); }
  else refRender();
}
function closeRefPane() {
  const el = refPaneEl();
  if (el) el.classList.add('hidden');
}
async function refLoadPdf(file) {
  if (!file) return;
  loader(true, 'بجهز المرجع…');
  try {
    const pdfjs = await getPdfjs();
    const buf = await file.arrayBuffer();
    refDoc = await pdfjs.getDocument({ data: buf }).promise;
    refTotal = refDoc.numPages;
    refPageNo = 1;
    refName = (file.name || 'مرجع').replace(/\.pdf$/i, '');
    refPaneEl().classList.remove('hidden');
    await refRender();
  } catch (e) {
    console.error(e);
    toast('تعذر قراءة الملف');
  }
  loader(false);
}
async function refRender() {
  if (!refDoc) return;
  const cv = document.getElementById('refCv');
  const pane = refPaneEl();
  if (!cv || !pane) return;
  const page = await refDoc.getPage(refPageNo);
  const vp1 = page.getViewport({ scale: 1 });
  const w = Math.max(240, pane.clientWidth - 12);
  const scale = w / vp1.width;
  const vp = page.getViewport({ scale });
  cv.width = Math.round(vp.width);
  cv.height = Math.round(vp.height);
  const cx = cv.getContext('2d');
  cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height);
  await page.render({ canvasContext: cx, viewport: vp }).promise;
  const num = document.getElementById('refNum');
  if (num) num.textContent = refPageNo + '/' + refTotal;
  const ttl = document.getElementById('refTitle');
  if (ttl) ttl.textContent = refName || 'مرجع';
}
function refStep(d) {
  if (!refDoc) return;
  refPageNo = Math.min(refTotal, Math.max(1, refPageNo + d));
  refRender();
}

/* ============ 5) قفل التطبيق ============ */
async function sha256(s) {
  if (!crypto.subtle) return 'x' + s.length + s;
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function pinHash(pin) { return sha256('qalami::' + pin); }
function hasPin() { try { return !!localStorage.getItem('qalami_pin'); } catch (e) { return false; } }

let lockBuffer = '';
function lockNow() {
  if (!hasPin()) return;
  lockBuffer = '';
  paintLockDots();
  const el = document.getElementById('lockScreen');
  if (el) el.classList.remove('hidden');
}
function paintLockDots() {
  const host = document.getElementById('lockDots');
  if (!host) return;
  const n = Math.max(4, lockBuffer.length);
  host.innerHTML = Array.from({ length: n }).map((_, i) => `<span class="lock-dot ${i < lockBuffer.length ? 'on' : ''}"></span>`).join('');
  const err = document.getElementById('lockErr');
  if (err) err.textContent = '';
}
async function lockKey(k) {
  if (k === 'del') { lockBuffer = lockBuffer.slice(0, -1); paintLockDots(); return; }
  if (k === 'ok') { await tryUnlock(); return; }
  if (lockBuffer.length >= 8) return;
  lockBuffer += k;
  paintLockDots();
  if (lockBuffer.length >= 4) await tryUnlock();
}
async function tryUnlock() {
  const stored = localStorage.getItem('qalami_pin');
  const h = await pinHash(lockBuffer);
  if (h === stored) {
    document.getElementById('lockScreen').classList.add('hidden');
    lockBuffer = '';
    paintLockDots();
  } else {
    const err = document.getElementById('lockErr');
    if (err) err.textContent = 'الرقم غلط، جرّب تاني';
    lockBuffer = '';
    setTimeout(paintLockDots, 600);
  }
}
function pinSheet() {
  const on = hasPin();
  openSheet('قفل التطبيق', `
    <div class="list-row"><div class="lr-ico">🔒</div><div class="lr-txt"><b>${on ? 'القفل شغال' : 'القفل مقفول'}</b><span>${on ? 'التطبيق بيسأل على الرقم لما تفتحه' : 'فعّله عشان دفاترك تبقى سرية'}</span></div></div>
    <div class="field"><label>${on ? 'الرقم الحالي' : 'اختار رقم سري (4 أرقام أو أكتر)'}</label><input id="pnOld" type="password" inputmode="numeric" maxlength="8"></div>
    <div class="field"><label>${on ? 'الرقم الجديد' : 'أكد الرقم'}</label><input id="pnNew" type="password" inputmode="numeric" maxlength="8"></div>
    <div class="sheet-actions">
      ${on ? '<button class="btn-danger" id="pnOff">إيقاف القفل</button>' : ''}
      <button class="btn-primary" id="pnSave">${on ? 'تغيير الرقم' : 'تشغيل القفل'}</button>
    </div>
  `, body => {
    const save = $('#pnSave', body);
    save.onclick = async () => {
      const oldV = $('#pnOld', body).value.trim();
      const newV = $('#pnNew', body).value.trim();
      if (on) {
        if (await pinHash(oldV) !== localStorage.getItem('qalami_pin')) { toast('الرقم الحالي غلط'); return; }
        if (newV.length < 4) { toast('الرقم الجديد قصير'); return; }
        localStorage.setItem('qalami_pin', await pinHash(newV));
      } else {
        if (newV.length < 4) { toast('اختار 4 أرقام على الأقل'); return; }
        localStorage.setItem('qalami_pin', await pinHash(newV));
      }
      closeSheet();
      toast('تم');
    };
    const off = $('#pnOff', body);
    if (off) off.onclick = async () => {
      const oldV = $('#pnOld', body).value.trim();
      if (await pinHash(oldV) !== localStorage.getItem('qalami_pin')) { toast('الرقم الحالي غلط'); return; }
      localStorage.removeItem('qalami_pin');
      closeSheet();
      toast('القفل اتوقف');
    };
  });
}

/* ============ 6) مؤقت مذاكرة وإحصائية ============ */
const POMO = { running: false, left: 25 * 60, total: 25 * 60, mode: 'work', timer: null, spent: 0 };
function pomoLabel() {
  const m = Math.floor(POMO.left / 60), s = POMO.left % 60;
  return m + ':' + String(s).padStart(2, '0');
}
function pomoBadge() {
  const el = document.getElementById('pomoBadge');
  if (!el) return;
  el.classList.toggle('hidden', !POMO.running);
  if (POMO.running) el.textContent = (POMO.mode === 'work' ? '⏱ ' : '☕ ') + pomoLabel();
}
function pomoStart() {
  if (POMO.running) return;
  POMO.running = true;
  POMO.timer = setInterval(() => {
    POMO.left--;
    if (POMO.mode === 'work') POMO.spent++;
    if (POMO.left <= 0) {
      clearInterval(POMO.timer);
      POMO.running = false;
      if (POMO.mode === 'work') {
        logStudy(Math.round(POMO.spent / 60));
        POMO.spent = 0;
        notify('خلصت جلسة مذاكرة', 'خد ٥ دقايق راحة');
        POMO.mode = 'rest'; POMO.total = 5 * 60; POMO.left = 5 * 60;
      } else {
        notify('خلصت الراحة', 'يلا نكمل');
        POMO.mode = 'work'; POMO.total = 25 * 60; POMO.left = 25 * 60;
      }
    }
    pomoBadge();
    const t = document.getElementById('pomoTime');
    if (t) t.textContent = pomoLabel();
  }, 1000);
  pomoBadge();
}
function pomoStop() {
  if (POMO.timer) clearInterval(POMO.timer);
  POMO.running = false;
  if (POMO.mode === 'work' && POMO.spent > 30) { logStudy(Math.round(POMO.spent / 60)); }
  POMO.spent = 0;
  pomoBadge();
}
function pomoReset() {
  pomoStop();
  POMO.mode = 'work'; POMO.total = 25 * 60; POMO.left = 25 * 60;
  const t = document.getElementById('pomoTime');
  if (t) t.textContent = pomoLabel();
}
function logStudy(min) {
  if (min < 1) return;
  let log = [];
  try { log = JSON.parse(localStorage.getItem('qalami_pomo') || '[]'); } catch (e) {}
  log.push({ d: todayKey(), m: min });
  try { localStorage.setItem('qalami_pomo', JSON.stringify(log)); } catch (e) {}
}
function studyLog() {
  try { return JSON.parse(localStorage.getItem('qalami_pomo') || '[]'); } catch (e) { return []; }
}
function pomoSheet() {
  openSheet('مؤقت مذاكرة', `
    <div style="display:flex;flex-direction:column;align-items:center;gap:6px;padding:6px 0 2px">
      <div id="pomoTime" style="font-size:44px;font-weight:700;letter-spacing:1px">${pomoLabel()}</div>
      <div style="font-size:12px;color:var(--ink-3)">${POMO.mode === 'work' ? 'وقت المذاكرة — ٢٥ دقيقة' : 'راحة — ٥ دقايق'}</div>
    </div>
    <div class="sheet-actions">
      <button class="btn-ghost" id="pmReset">تصفير</button>
      <button class="btn-primary" id="pmToggle">${POMO.running ? 'إيقاف' : 'ابدأ'}</button>
    </div>
    <div class="list-row" data-act="stats"><div class="lr-ico">📊</div><div class="lr-txt"><b>إحصائية المذاكرة</b><span>ساعاتك آخر أسبوع</span></div><div class="lr-chev">›</div></div>
  `, body => {
    $('#pmToggle', body).onclick = e => {
      if (POMO.running) { pomoStop(); e.currentTarget.textContent = 'ابدأ'; }
      else { pomoStart(); e.currentTarget.textContent = 'إيقاف'; }
    };
    $('#pmReset', body).onclick = () => { pomoReset(); closeSheet(); pomoSheet(); };
    body.querySelector('[data-act=stats]').onclick = () => { closeSheet(); statsSheet(); };
  });
}
function statsSheet() {
  const log = studyLog();
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(); d.setDate(d.getDate() - i);
    const k = todayKey(d);
    const min = log.filter(x => x.d === k).reduce((a, b) => a + (b.m || 0), 0);
    days.push({ k, min, label: ['أحد', 'إتنين', 'تلات', 'أربع', 'خميس', 'جمعة', 'سبت'][d.getDay()] });
  }
  const max = Math.max(30, ...days.map(d => d.min));
  const total = days.reduce((a, b) => a + b.min, 0);
  openSheet('إحصائية المذاكرة', `
    <div style="font-size:13px;color:var(--ink-2)">إجمالي آخر ٧ أيام: <b style="color:var(--accent-2)">${Math.floor(total / 60)} س ${total % 60} د</b></div>
    <div style="display:flex;align-items:flex-end;gap:8px;height:160px;padding:10px 4px 0">
      ${days.map(d => `<div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:6px;height:100%;justify-content:flex-end">
        <div style="font-size:10px;color:var(--ink-3)">${d.min ? d.min + 'د' : ''}</div>
        <div style="width:100%;border-radius:8px 8px 0 0;background:linear-gradient(180deg,var(--accent),var(--accent-2));height:${Math.max(3, (d.min / max) * 110)}px"></div>
        <div style="font-size:10.5px;color:var(--ink-2)">${d.label}</div>
      </div>`).join('')}
    </div>
    <div class="sheet-actions"><button class="btn-ghost" data-close="1">قفل</button></div>
  `);
}

/* ============ 7) مشاركة الصفحة ============ */
async function pagePNGBlob() {
  const p = Engine.getPage();
  await Engine.preload(p);
  const c = Engine.renderToCanvas(p, 1800);
  return await new Promise(res => c.toBlob(res, 'image/png'));
}
async function sharePageImage() {
  const p = Engine.getPage();
  if (!p) return;
  loader(true, 'بجهز الصورة…');
  try {
    const blob = await pagePNGBlob();
    const name = ((App.nb && App.nb.title) || 'qalami') + '-' + (App.pageIdx + 1) + '.png';
    const file = new File([blob], name, { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: name });
    } else {
      downloadBlob(blob, name);
      toast('الصورة اتحفظت — تقدر تبعتها من المعرض');
    }
  } catch (e) { console.error(e); toast('تعذر المشاركة'); }
  loader(false);
}
async function sharePagePDF() {
  const p = Engine.getPage();
  if (!p) return;
  loader(true, 'بجهز PDF…');
  try {
    const c = Engine.renderToCanvas(p, 1500);
    const { jsPDF } = window.jspdf;
    const wpt = 595.28, hpt = wpt * (p.h / p.w);
    const doc = new jsPDF({ unit: 'pt', format: [wpt, hpt], orientation: hpt > wpt ? 'portrait' : 'landscape' });
    doc.addImage(c.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, wpt, hpt);
    const blob = doc.output('blob');
    const name = ((App.nb && App.nb.title) || 'qalami') + '-' + (App.pageIdx + 1) + '.pdf';
    const file = new File([blob], name, { type: 'application/pdf' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: name });
    } else {
      downloadBlob(blob, name);
      toast('الملف اتحفظ');
    }
  } catch (e) { console.error(e); toast('تعذر المشاركة'); }
  loader(false);
}

/* ============ 8) خلفية من صورة ============ */
async function setPhotoBg(file, fromCamera) {
  if (!file) return;
  const id = await DB.putBlob(file);
  const pg = Engine.getPage();
  if (!pg) return;
  pg.bgKind = 'image';
  pg.bgId = id;
  pg.bgOpacity = 0.6;
  await Engine.preload(pg);
  Engine.render(); Engine.emit();
  toast('الصورة بقت خلفية الصفحة — اكتب فوقها');
}

/* ============ 9) تجميل الخط ============ */
function beautifySheet() {
  openSheet('تجميل الخط', `
    <p style="font-size:13px;line-height:1.9;margin:0;color:var(--ink-2)">يظبط خط يدك من غير ما يتحول لنص. لو في تحديد بيتطبق على المحدد بس.</p>
    <div class="sheet-actions">
      <button class="btn-ghost" id="bfSmooth">خط أنعم</button>
      <button class="btn-primary" id="bfNeat">مرتب (خطوط مستقيمة)</button>
    </div>
  `, body => {
    $('#bfSmooth', body).onclick = () => { const n = Engine.beautify('smooth'); closeSheet(); toast('اتظبط — ' + n + ' ضربة'); };
    $('#bfNeat', body).onclick = () => { const n = Engine.beautify('neat'); closeSheet(); toast('اتظبط — ' + n + ' ضربة'); };
  });
}

/* ============ 10) تذكير المراجعة ============ */
function getReminder() {
  try { return JSON.parse(localStorage.getItem('qalami_reminder') || 'null') || { on: false, time: '19:00' }; }
  catch (e) { return { on: false, time: '19:00' }; }
}
function notify(title, body) {
  try {
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification(title, { body, icon: 'icon-192.png' });
      return;
    }
  } catch (e) {}
  toast(title + ' — ' + body, 3500);
}
function reminderSheet() {
  const r = getReminder();
  openSheet('تذكير المراجعة', `
    <div class="list-row"><div class="lr-ico">🔔</div><div class="lr-txt"><b>تذكير يومي</b><span>يفكرك بالمراجعة في الوقت اللي تختاره</span></div><button class="switch ${r.on ? 'on' : ''}" id="rmSw"></button></div>
    <div class="field"><label>الوقت</label><input id="rmTime" type="time" value="${r.time}"></div>
    <div class="sheet-actions"><button class="btn-primary" id="rmSave">حفظ</button></div>
    <p style="font-size:11.5px;color:var(--ink-3);line-height:1.8;margin:0">التذكير بيظهر لما تفتح التطبيق بعد الوقت ده (مفيش سيرفر). لو سمحت للإشعارات هيوصلك كإشعار كمان.</p>
  `, body => {
    const sw = $('#rmSw', body);
    sw.onclick = () => sw.classList.toggle('on');
    $('#rmSave', body).onclick = async () => {
      const on = sw.classList.contains('on');
      const time = $('#rmTime', body).value || '19:00';
      localStorage.setItem('qalami_reminder', JSON.stringify({ on, time }));
      if (on && 'Notification' in window && Notification.permission === 'default') {
        try { await Notification.requestPermission(); } catch (e) {}
      }
      closeSheet();
      toast(on ? 'هنفكرك الساعة ' + time : 'التذكير اتوقف');
    };
  });
}
function checkReminder() {
  const r = getReminder();
  if (!r.on) return;
  const now = new Date();
  const [h, m] = String(r.time || '19:00').split(':').map(Number);
  const due = now.getHours() * 60 + now.getMinutes() >= (h || 0) * 60 + (m || 0);
  if (!due) return;
  if (localStorage.getItem('qalami_reminder_last') === todayKey()) return;
  localStorage.setItem('qalami_reminder_last', todayKey());
  notify('وقت المراجعة', 'افتح قلمي وشوف صفحات المراجعة النهاردة');
}

/* ============ 11) فهرسة خط اليد للبحث ============ */
async function indexHandwriting() {
  if (!App.nb) return;
  const todo = App.pages.filter(p => p.strokes && p.strokes.length && !p.ocr);
  if (!todo.length) { toast('كل الصفحات متفهّرة بالفعل'); return; }
  loader(true, 'بفهرس خط اليد…');
  let done = 0;
  for (const pg of todo) {
    try {
      const lines = await OCR.recognizeStrokes(pg.strokes);
      if (lines && lines.length) { pg.ocr = lines.join('\n'); await DB.put('pages', pg); done++; }
    } catch (e) { console.error(e); break; }
    loader(true, 'بفهرس خط اليد… ' + done + '/' + todo.length);
  }
  loader(false);
  await savePageNow();
  toast(done ? 'اتفهرست ' + done + ' صفحة — ابحث من المكتبة' : 'معرفتش أقرأ الصفحات');
}

/* ============ 12) ابعت الصفحة لـ Instinct ============ */
function pagePlainText(pgArg) {
  const p = pgArg || Engine.getPage();
  if (!p) return '';
  const parts = [];
  if (p.ocr) parts.push(p.ocr);
  (p.objs || []).forEach(o => {
    if (o.type === 'text' && o.text) parts.push(o.text);
    if (o.type === 'qa') parts.push('س: ' + (o.q || '') + '\nج: ' + (o.a || ''));
  });
  return parts.join('\n').trim();
}
function sendToInstinct() {
  const txt = pagePlainText();
  if (!txt) { toast('مفيش نص في الصفحة — اضغط «لنص» الأول'); return; }
  const title = (App.nb && App.nb.title) || 'صفحة';
  const body = 'ملخص من قلمي — ' + title + ' (صفحة ' + (App.pageIdx + 1) + '):\n' + txt;
  const url = 'https://wa.me/201203741733?text=' + encodeURIComponent(body.slice(0, 3500));
  try { navigator.clipboard.writeText(body); } catch (e) {}
  const w = window.open(url, '_blank');
  if (!w) { toast('النص اتنسخ — الصقه في واتساب'); }
}

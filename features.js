/* ============ صفحات، تصدير، PDF، OCR، ملخص، صوت ============ */
let pdfjsLib = null;
async function getPdfjs() {
  if (pdfjsLib) return pdfjsLib;
  const base = document.baseURI;
  pdfjsLib = await import(new URL('pdf.min.mjs', base).href);
  pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('14-pdf.worker.min.mjs', base).href;
  return pdfjsLib;
}

/* ---------- محرر النص ---------- */
let editingObj = null;
function openTextEditor(obj, isNew) {
  const ed = $('#textEditor');
  const p = Engine.getPage();
  const v = Engine.getView();
  const s = Engine.toScreen(obj.x, obj.y);
  editingObj = { obj, isNew: !!isNew };
  ed.classList.remove('hidden');
  ed.style.left = s.x + 'px';
  ed.style.top = s.y + 'px';
  ed.style.width = Math.max(80, obj.w * v.s) + 'px';
  ed.style.fontSize = (obj.size * v.s) + 'px';
  ed.style.fontFamily = obj.font === 'ruqaa' ? "'Aref Ruqaa',serif" : obj.font === 'amiri' ? "'Amiri',serif" : "'Cairo',sans-serif";
  ed.style.color = obj.color;
  ed.style.lineHeight = '1.6';
  ed.style.textAlign = 'right';
  ed.textContent = obj.text || '';
  setTimeout(() => {
    ed.focus();
    const r = document.createRange(); r.selectNodeContents(ed);
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
  }, 30);
  ed.oninput = () => { obj.text = ed.innerText.replace(/\u00a0/g, ' '); Engine.render(); };
  ed.onblur = () => finishTextEdit();
  ed.onkeydown = e => { if (e.key === 'Escape') { e.preventDefault(); ed.blur(); } };
}

function finishTextEdit() {
  const ed = $('#textEditor');
  ed.classList.add('hidden');
  ed.oninput = ed.onblur = ed.onkeydown = null;
  if (editingObj) {
    const { obj } = editingObj;
    const txt = (obj.text || '').trim();
    const p = Engine.getPage();
    if (!txt) {
      const i = p.objs.indexOf(obj);
      if (i >= 0) p.objs.splice(i, 1);
    }
    Engine.render(); Engine.emit();
    editingObj = null;
  }
}

/* ---------- صفحات ---------- */
async function pagesSheet() {
  const p = Engine.getPage();
  openSheet('الصفحات', `
    <div class="pages-strip" id="pgStrip"></div>
    <div class="sheet-actions">
      <button class="btn-ghost" id="pgAdd">+ صفحة جديدة</button>
      <button class="btn-ghost" id="pgDup">نسخة من الصفحة</button>
    </div>
    <div class="field" style="margin-top:6px"><label>ورق الصفحة الحالية</label>
      <div class="tpl-grid" id="pgTpl">${TEMPLATES.map(t => `<button class="tpl-cell ${p.template === t.id && p.bgKind !== 'pdf' ? 'active' : ''}" data-tpl="${t.id}"><canvas width="60" height="80" data-prev="${t.id}"></canvas><span class="tpl-name">${t.name}</span></button>`).join('')}</div>
    </div>
  `, body => {
    drawTemplatePreviews($('#pgTpl', body));
    const strip = $('#pgStrip', body);
    App.pages.forEach((pg, i) => {
      const d = document.createElement('div');
      d.className = 'page-thumb' + (i === App.pageIdx ? ' active' : '');
      d.innerHTML = `<canvas width="120" height="170"></canvas><div class="pt-num">${i + 1}</div>${App.pages.length > 1 ? '<button class="pt-del">✕</button>' : ''}`;
      strip.appendChild(d);
      renderThumb(pg, $('canvas', d));
      d.addEventListener('click', async e => {
        if (e.target.classList.contains('pt-del')) {
          e.stopPropagation();
          await deletePage(i);
          closeSheet(); pagesSheet();
          return;
        }
        await showPage(i); closeSheet();
      });
    });
    $('#pgAdd', body).onclick = async () => { await addPage(); closeSheet(); pagesSheet(); };
    $('#pgDup', body).onclick = async () => { await duplicatePage(); closeSheet(); pagesSheet(); };
    $('#pgTpl', body).addEventListener('click', async e => {
      const b = e.target.closest('[data-tpl]'); if (!b) return;
      const pg = Engine.getPage();
      Engine.pushHistory();
      pg.template = b.dataset.tpl;
      pg.bgKind = 'template'; pg.bgId = null;
      Engine.render(); Engine.emit();
      $$('#pgTpl .tpl-cell', body).forEach(x => x.classList.remove('active'));
      b.classList.add('active');
      toast('تم تغيير الورق');
    });
  });
}

async function renderThumb(pg, canvas) {
  try {
    if (pg.bgKind === 'pdf' && pg.bgId) { try { await Engine.loadBg(pg); } catch (e) {} }
    const tmp = Engine.renderToCanvas(pg, 240);
    const cx = canvas.getContext('2d');
    cx.fillStyle = '#fff'; cx.fillRect(0, 0, canvas.width, canvas.height);
    const r = Math.min(canvas.width / tmp.width, canvas.height / tmp.height);
    const w = tmp.width * r, h = tmp.height * r;
    cx.drawImage(tmp, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
  } catch (e) {}
}

async function addPage(template) {
  const cur = App.page || App.pages[0];
  const pg = {
    id: uid(), nb: App.nb.id, idx: App.pages.length,
    w: cur.w, h: cur.h, template: template || cur.template || 'lined',
    bgKind: 'template', bgId: null, strokes: [], objs: [], audio: [], ocr: '', updated: nowISO()
  };
  App.pages.push(pg);
  await DB.put('pages', pg);
  await savePageNow();
  await showPage(App.pages.length - 1);
  toast('صفحة جديدة');
}

async function duplicatePage() {
  const src = App.page;
  const pg = JSON.parse(JSON.stringify(src));
  pg.id = uid(); pg.idx = App.pages.length; pg.updated = nowISO();
  App.pages.push(pg);
  await DB.put('pages', pg);
  await savePageNow();
  await showPage(App.pages.length - 1);
  toast('تم نسخ الصفحة');
}

async function deletePage(i) {
  if (App.pages.length <= 1) { toast('لازم تفضل صفحة واحدة على الأقل'); return; }
  const pg = App.pages[i];
  await DB.del('pages', pg.id);
  App.pages.splice(i, 1);
  App.pages.forEach((p, k) => p.idx = k);
  for (const p of App.pages) await DB.put('pages', p);
  await savePageNow();
  await showPage(Math.max(0, i - 1));
}

/* ---------- صور ---------- */
async function insertImage(file) {
  if (!file) return;
  const blobId = await DB.putBlob(file);
  const img = await Engine.loadImage(blobId);
  const p = Engine.getPage();
  const ratio = img ? img.naturalHeight / img.naturalWidth : 0.7;
  let w = p.w * 0.55;
  let h = w * ratio;
  if (h > p.h * 0.7) { h = p.h * 0.7; w = h / ratio; }
  const obj = { type: 'image', id: uid(), blobId, x: (p.w - w) / 2, y: (p.h - h) / 3, w, h };
  Engine.addObject(obj);
  setTool('lasso');
  Engine.selectObject(obj);
  toast('الصورة اتضافت — اسحبها من أي مكان لتتحرك');
}

/* ---------- تصدير ---------- */
function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
}

async function exportPagePNG() {
  const p = Engine.getPage();
  await Engine.preload(p);
  const c = Engine.renderToCanvas(p, 2000);
  c.toBlob(b => downloadBlob(b, (App.nb.title || 'page') + '-' + (App.pageIdx + 1) + '.png'), 'image/png');
  toast('اتحفظت الصورة');
}

async function exportNotebookPDF(nbArg) {
  const nb = nbArg || App.nb;
  if (!nb) return;
  loader(true, 'بجهز ملف PDF…');
  try {
    const pages = (await DB.byIndex('pages', 'nb', nb.id)).sort((a, b) => a.idx - b.idx);
    const { jsPDF } = window.jspdf;
    let doc = null;
    for (let i = 0; i < pages.length; i++) {
      const pg = pages[i];
      if (pg.bgKind === 'pdf' && pg.bgId) { try { await Engine.loadBg(pg); } catch (e) {} }
      const c = Engine.renderToCanvas(pg, 1500);
      const data = c.toDataURL('image/jpeg', 0.9);
      const wpt = 595.28, hpt = wpt * (pg.h / pg.w);
      if (!doc) doc = new jsPDF({ unit: 'pt', format: [wpt, hpt], orientation: hpt > wpt ? 'portrait' : 'landscape' });
      else doc.addPage([wpt, hpt], hpt > wpt ? 'portrait' : 'landscape');
      doc.addImage(data, 'JPEG', 0, 0, wpt, hpt);
      loader(true, `بجهز PDF… ${i + 1}/${pages.length}`);
    }
    if (doc) doc.save((nb.title || 'notebook') + '.pdf');
    toast('ملف PDF جاهز');
  } catch (e) {
    console.error(e); toast('تعذر تصدير PDF');
  }
  loader(false);
}

function shareTextOfPage() {
  const p = Engine.getPage();
  const parts = [p.ocr || ''];
  (p.objs || []).filter(o => o.type === 'text').forEach(o => parts.push(o.text));
  const txt = parts.join('\n').trim();
  if (!txt) { toast('مفيش نص في الصفحة — استخدم «لنص» الأول'); return; }
  if (navigator.share) navigator.share({ text: txt }).catch(() => {});
  else { navigator.clipboard.writeText(txt).then(() => toast('اتنسخ النص')); }
}

/* ---------- استيراد PDF ---------- */
async function importPDF(file) {
  if (!file) return;
  loader(true, 'بقرأ ملف PDF…');
  try {
    const pdfjs = await getPdfjs();
    const buf = await file.arrayBuffer();
    const doc = await pdfjs.getDocument({ data: buf }).promise;
    const total = Math.min(doc.numPages, 80);
    const nb = {
      id: uid(), title: (file.name || 'ملف PDF').replace(/\.pdf$/i, '').slice(0, 40),
      cover: COVERS[4], created: nowISO(), updated: nowISO(), pageCount: total, searchText: ''
    };
    await DB.put('notebooks', nb);
    for (let i = 1; i <= total; i++) {
      loader(true, `بجهز صفحة ${i} من ${total}…`);
      const pdfPage = await doc.getPage(i);
      const vp1 = pdfPage.getViewport({ scale: 1 });
      const targetW = 1240;
      const scale = targetW / vp1.width;
      const vp = pdfPage.getViewport({ scale });
      const c = document.createElement('canvas');
      c.width = Math.round(vp.width); c.height = Math.round(vp.height);
      const cx = c.getContext('2d');
      cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, c.height);
      await pdfPage.render({ canvasContext: cx, viewport: vp }).promise;
      const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.85));
      const bgId = await DB.putBlob(blob);
      const pg = {
        id: uid(), nb: nb.id, idx: i - 1, w: c.width, h: c.height,
        template: 'blank', bgKind: 'pdf', bgId, strokes: [], objs: [], audio: [], ocr: '', updated: nowISO()
      };
      await DB.put('pages', pg);
    }
    await loadLibrary();
    loader(false);
    toast(`تم استيراد ${total} صفحة`);
    openNotebook(nb.id);
  } catch (e) {
    console.error(e);
    loader(false);
    toast('تعذر قراءة الملف');
  }
}

/* ---------- تحويل الخط لنص ---------- */
async function ocrSheet() {
  const p = Engine.getPage();
  const sel = Engine.getSelection();
  const strokes = sel && sel.strokes.length ? sel.strokes.map(i => p.strokes[i]) : p.strokes;
  if (!strokes.length) { toast('مفيش كتابة باليد في الصفحة'); return; }
  loader(true, 'بتعرف على الخط…');
  let lines = [];
  try {
    lines = await OCR.recognizeStrokes(strokes);
  } catch (e) {
    loader(false);
    openSheet('تحويل الخط لنص', `<p style="font-size:13.5px;line-height:1.9;margin:0">معلش، خدمة التعرف على الخط مش متاحة دلوقتي (محتاجة إنترنت). جرّب تاني بعد شوية.</p>
      <div class="sheet-actions"><button class="btn-ghost" data-close="1">تمام</button></div>`);
    return;
  }
  loader(false);
  if (!lines.length) { toast('معرفتش أقرأ الكتابة، جرّب تكتب أوضح'); return; }
  const text = lines.join('\n');
  openSheet('تحويل الخط لنص', `
    <div class="ocr-lines" id="ocrLines">${lines.map(l => `<div class="ocr-line">${esc(l)}</div>`).join('')}</div>
    <div class="sheet-actions">
      <button class="btn-ghost" id="ocrCopy">نسخ</button>
      <button class="btn-primary" id="ocrInsert">إدراج في الصفحة</button>
    </div>
    <button class="btn-ghost" id="ocrSave" style="height:44px;border-radius:12px">حفظ للبحث في الدفتر</button>
  `, body => {
    $('#ocrCopy', body).onclick = () => { navigator.clipboard.writeText(text).then(() => toast('اتنسخ')); };
    $('#ocrInsert', body).onclick = () => {
      const pg = Engine.getPage();
      const obj = {
        type: 'text', id: uid(), x: 60, y: 60, w: pg.w - 120,
        text, font: 'cairo', size: 40, color: '#1b1b1b', align: 'right'
      };
      Engine.addObject(obj);
      closeSheet();
      toast('النص اتحول واتحط في الصفحة');
    };
    $('#ocrSave', body).onclick = async () => {
      const pg = Engine.getPage();
      pg.ocr = (pg.ocr ? pg.ocr + '\n' : '') + text;
      await savePageNow();
      closeSheet();
      toast('اتحفظ للبحث');
    };
  });
}

/* ---------- الملخص والبطاقات ---------- */
function notebookText(allPages) {
  const list = allPages ? App.pages : [App.page];
  const parts = [];
  for (const p of list) {
    if (p.ocr) parts.push(p.ocr);
    (p.objs || []).filter(o => o.type === 'text' && o.text).forEach(o => parts.push(o.text));
  }
  return parts.join('\n');
}

function aiSheet() {
  const pageText = notebookText(false);
  const allText = notebookText(true);
  if (!pageText.trim() && !allText.trim()) {
    openSheet('ملخص ومراجعة', `<p style="font-size:13.5px;line-height:1.9;margin:0">لسه مفيش نص في الملاحظات. حوّل خطك لنص من زرار «لنص» أو اكتب بنص، وبعدها أقدر ألخص وأعمل بطاقات مراجعة.</p>
      <div class="sheet-actions"><button class="btn-ghost" data-close="1">تمام</button></div>`);
    return;
  }
  const useAll = allText.trim().length > pageText.trim().length * 1.5;
  const text = useAll ? allText : pageText;
  const sum = OCR.summarize(text, 6);
  const cards = OCR.flashcards(text, 8);
  openSheet('ملخص ومراجعة', `
    <div class="panel-row" style="gap:6px">
      <div class="seg"><button class="${useAll ? '' : 'active'}">الصفحة الحالية</button><button class="${useAll ? 'active' : ''}">الدفتر كله</button></div>
    </div>
    <div class="field"><label>أهم النقاط</label>
      <div class="ai-card">${sum.points.length ? sum.points.map((s, i) => `${i + 1}. ${esc(s)}`).join('\n') : '—'}</div>
    </div>
    ${sum.keywords.length ? `<div class="field"><label>كلمات مفتاحية</label><div>${sum.keywords.map(k => `<span class="ai-chip">${esc(k)}</span>`).join('')}</div></div>` : ''}
    ${cards.length ? `<div class="field"><label>بطاقات مراجعة</label>${cards.map(c => `<div class="qa-item"><b>${esc(c.q)}</b>${esc(c.a)}</div>`).join('')}</div>` : ''}
    <div class="sheet-actions"><button class="btn-ghost" id="aiCopy">نسخ الملخص</button><button class="btn-primary" id="aiPage">صفحة مراجعة</button></div>
  `, body => {
    const out = sum.points.map((s, i) => `${i + 1}. ${s}`).join('\n') + (cards.length ? '\n\nبطاقات:\n' + cards.map(c => `س: ${c.q}\nج: ${c.a}`).join('\n') : '');
    $('#aiCopy', body).onclick = () => navigator.clipboard.writeText(out).then(() => toast('اتنسخ'));
    $('#aiPage', body).onclick = async () => {
      closeSheet();
      await addPage('blank');
      const pg = Engine.getPage();
      const objs = [];
      objs.push({ type: 'text', id: uid(), x: 60, y: 50, w: pg.w - 120, text: 'ملخص ومراجعة', font: 'ruqaa', size: 44, color: '#12786a', align: 'right' });
      objs.push({ type: 'text', id: uid(), x: 60, y: 140, w: pg.w - 120, text: sum.points.map((s, i) => `${i + 1}. ${s}`).join('\n'), font: 'cairo', size: 34, color: '#1b1b1b', align: 'right' });
      if (cards.length) {
        objs.push({ type: 'text', id: uid(), x: 60, y: pg.h * 0.55, w: pg.w - 120, text: 'أسئلة للمراجعة\n' + cards.map((c, i) => `${i + 1}. ${c.q}`).join('\n'), font: 'cairo', size: 30, color: '#c0392b', align: 'right' });
      }
      pg.objs.push(...objs);
      Engine.render(); Engine.emit();
      toast('صفحة المراجعة جاهزة');
    };
  });
}

/* ---------- تسجيل صوتي ---------- */
let recorder = null, recChunks = [], recStart = 0, recTimer = null;

async function toggleRecording() {
  const p = Engine.getPage();
  if (recorder && recorder.state === 'recording') { recorder.stop(); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recorder = new MediaRecorder(stream);
    recChunks = [];
    recorder.ondataavailable = e => { if (e.data.size) recChunks.push(e.data); };
    recorder.onstop = async () => {
      clearInterval(recTimer);
      $('#recBadge').classList.add('hidden');
      stream.getTracks().forEach(t => t.stop());
      const blob = new Blob(recChunks, { type: recorder.mimeType || 'audio/webm' });
      const blobId = await DB.putBlob(blob);
      p.audio = p.audio || [];
      p.audio.push({ id: uid(), blobId, dur: Math.round((Date.now() - recStart) / 1000), created: nowISO() });
      await savePageNow();
      toast('التسجيل اتحفظ في الصفحة');
      recorder = null;
    };
    recStart = Date.now();
    recorder.start();
    $('#recBadge').classList.remove('hidden');
    recTimer = setInterval(() => {
      const s = Math.round((Date.now() - recStart) / 1000);
      $('#recTime').textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    }, 500);
  } catch (e) {
    toast('محتاج إذن الميكروفون');
  }
}

async function audioSheet() {
  const p = Engine.getPage();
  const list = p.audio || [];
  openSheet('تسجيل صوتي', `
    <p style="font-size:13px;line-height:1.8;margin:0;color:var(--ink-2)">سجّل المحاضرة وانت بتكتب، والتسجيل بيتحفظ مع الصفحة.</p>
    <div class="sheet-actions"><button class="btn-primary" id="recBtn">${recorder && recorder.state === 'recording' ? 'إيقاف التسجيل' : 'ابدأ تسجيل'}</button></div>
    ${list.length ? list.map(a => `<div class="list-row"><div class="lr-ico">▶</div><div class="lr-txt"><b>تسجيل ${Math.floor(a.dur / 60)}:${String(a.dur % 60).padStart(2, '0')}</b><span>${fmtDate(a.created)}</span></div><button data-play="${a.id}" style="font-size:18px">▶</button><button data-del="${a.id}" style="font-size:15px;color:#c0392b">✕</button></div>`).join('') : '<div style="font-size:13px;color:var(--ink-3)">مفيش تسجيلات في الصفحة دي</div>'}
  `, body => {
    $('#recBtn', body).onclick = async () => { closeSheet(); await toggleRecording(); };
    let audioEl = null;
    body.querySelectorAll('[data-play]').forEach(b => b.onclick = async () => {
      const a = list.find(x => x.id === b.dataset.play);
      const blob = await DB.getBlob(a.blobId);
      if (audioEl) { audioEl.pause(); }
      audioEl = new Audio(URL.createObjectURL(blob));
      audioEl.play();
    });
    body.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
      const i = list.findIndex(x => x.id === b.dataset.del);
      if (i >= 0) { list.splice(i, 1); await savePageNow(); closeSheet(); audioSheet(); }
    });
  });
}

function updateRecUI() {
  $('#recBadge').classList.toggle('hidden', !(recorder && recorder.state === 'recording'));
}

/* ---------- قائمة المحرر ---------- */
function editorMenu() {
  openSheet('المزيد', `
    <div class="list-row" data-act="pdf"><div class="lr-ico">⬇</div><div class="lr-txt"><b>تصدير الدفتر PDF</b><span>كل الصفحات</span></div><div class="lr-chev">›</div></div>
    <div class="list-row" data-act="png"><div class="lr-ico">🖼</div><div class="lr-txt"><b>حفظ الصفحة صورة</b><span>PNG</span></div><div class="lr-chev">›</div></div>
    <div class="list-row" data-act="share"><div class="lr-ico">↗</div><div class="lr-txt"><b>مشاركة نص الصفحة</b></div><div class="lr-chev">›</div></div>
    <div class="list-row" data-act="image"><div class="lr-ico">🖼</div><div class="lr-txt"><b>إدراج صورة</b></div><div class="lr-chev">›</div></div>
    <div class="list-row" data-act="audio"><div class="lr-ico">🎙</div><div class="lr-txt"><b>تسجيل صوتي</b><span>مع الصفحة</span></div><div class="lr-chev">›</div></div>
    <div class="list-row" data-act="pdfimport"><div class="lr-ico">📄</div><div class="lr-txt"><b>استيراد ملف PDF</b><span>دفتر جديد من ملف</span></div><div class="lr-chev">›</div></div>
    <div class="list-row" data-act="rename"><div class="lr-ico">✏️</div><div class="lr-txt"><b>تغيير اسم الدفتر</b></div><div class="lr-chev">›</div></div>
    <div class="list-row" data-act="settings"><div class="lr-ico">⚙</div><div class="lr-txt"><b>الإعدادات</b></div><div class="lr-chev">›</div></div>
  `, body => {
    body.addEventListener('click', e => {
      const row = e.target.closest('[data-act]'); if (!row) return;
      const a = row.dataset.act;
      closeSheet();
      if (a === 'pdf') exportNotebookPDF();
      if (a === 'png') exportPagePNG();
      if (a === 'share') shareTextOfPage();
      if (a === 'image') $('#imgFile').click();
      if (a === 'audio') audioSheet();
      if (a === 'pdfimport') $('#pdfFile').click();
      if (a === 'rename') renameNotebook(App.nb);
      if (a === 'settings') settingsSheet();
    });
  });
}

function settingsSheet() {
  openSheet('الإعدادات', `
    <div class="list-row"><div class="lr-ico">◐</div><div class="lr-txt"><b>الوضع الليلي</b><span>مريح للعين بالليل</span></div><button class="switch ${App.theme === 'dark' ? 'on' : ''}" id="swTheme"></button></div>
    <div class="list-row"><div class="lr-ico">✋</div><div class="lr-txt"><b>رفض راحة اليد</b><span>اللمس ميرسمش، القلم بس</span></div><button class="switch ${Engine.getOpt('penOnly') ? 'on' : ''}" id="swPalm"></button></div>
    <div class="list-row"><div class="lr-ico">ℹ️</div><div class="lr-txt"><b>عن قلمي</b><span>النسخة 1.0 — كل المميزات مجانية، والبيانات على جهازك</span></div></div>
  `, body => {
    $('#swTheme', body).onclick = e => {
      const on = !e.currentTarget.classList.contains('on');
      e.currentTarget.classList.toggle('on', on);
      applyTheme(on ? 'dark' : 'light');
    };
    $('#swPalm', body).onclick = e => {
      const on = !e.currentTarget.classList.contains('on');
      e.currentTarget.classList.toggle('on', on);
      Engine.setOpt('penOnly', on);
      try { localStorage.setItem('qalami_palm', on ? '1' : '0'); } catch (er) {}
    };
  });
}

/* ---------- تشغيل ---------- */
function boot() {
  try {
    const t = localStorage.getItem('qalami_theme');
    applyTheme(t || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
    Engine.setOpt('penOnly', localStorage.getItem('qalami_palm') === '1');
  } catch (e) { applyTheme('light'); }

  Engine.init({
    onChange: () => savePageDebounced(),
    onHistory: (cu, cr) => { $('#btnUndo').disabled = !cu; $('#btnRedo').disabled = !cr; },
    editText: (obj, isNew) => openTextEditor(obj, isNew)
  });

  // مخفي: ملفات
  const mk = (id, attrs) => {
    const el = document.createElement('input');
    el.type = 'file'; el.id = id; el.style.display = 'none';
    Object.entries(attrs || {}).forEach(([k, v]) => el.setAttribute(k, v));
    document.body.appendChild(el);
    return el;
  };
  mk('imgFile', { accept: 'image/*' });
  mk('camFile', { accept: 'image/*', capture: 'environment' });
  mk('pdfFile', { accept: 'application/pdf' });

  $('#imgFile').addEventListener('change', e => { insertImage(e.target.files[0]); e.target.value = ''; });
  $('#camFile').addEventListener('change', e => { insertImage(e.target.files[0]); e.target.value = ''; });
  $('#pdfFile').addEventListener('change', e => { importPDF(e.target.files[0]); e.target.value = ''; });

  // المكتبة
  $('#btnTheme').onclick = () => applyTheme(App.theme === 'dark' ? 'light' : 'dark');
  $('#btnSettings').onclick = settingsSheet;
  $('#fabNew').onclick = newNotebookSheet;
  $('#btnEmptyNew').onclick = newNotebookSheet;
  $('#libSearch').oninput = e => renderLibrary(e.target.value);
  $('#btnImportPdfTop').onclick = () => $('#pdfFile').click();

  // المحرر
  $('#btnBack').onclick = async () => {
    finishTextEdit();
    await savePageNow();
    $('#editor').classList.add('hidden');
    $('#library').classList.remove('hidden');
    App.nb = null; App.page = null; App.pages = [];
    await loadLibrary();
  };
  $('#nbTitle').onchange = async e => {
    if (!App.nb) return;
    App.nb.title = e.target.value.trim() || App.nb.title;
    App.nb.updated = nowISO();
    await DB.put('notebooks', App.nb);
  };
  $('#btnUndo').onclick = () => Engine.undo();
  $('#btnRedo').onclick = () => Engine.redo();
  $('#btnMenu').onclick = editorMenu;
  $$('.tool').forEach(b => b.onclick = () => setTool(b.dataset.tool));
  $('#btnPages').onclick = pagesSheet;
  $('#btnAddPage').onclick = () => addPage();
  $('#btnFit').onclick = () => { Engine.fit(); Engine.render(); };
  $('#btnOcr').onclick = ocrSheet;
  $('#btnAi').onclick = aiSheet;
  $('#recStop').onclick = () => { if (recorder) recorder.stop(); };

  // اختصارات لوحة المفاتيح
  document.addEventListener('keydown', e => {
    if (e.target.matches('input,textarea,[contenteditable]')) return;
    if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); e.shiftKey ? Engine.redo() : Engine.undo(); }
    if (e.key === 'Delete' || e.key === 'Backspace') { if (Engine.hasSelection()) { e.preventDefault(); Engine.deleteSelection(); } }
    if (e.key === 'Escape') Engine.clearSelection();
  });

  setTool('pen');
  loadLibrary();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

document.addEventListener('DOMContentLoaded', boot);

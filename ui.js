/* ============ واجهة التطبيق ============ */
const App = {
  notebooks: [], nb: null, pages: [], pageIdx: 0, page: null,
  theme: 'light', saveTimer: null, folders: [], folder: 'all', search: ''
};

const PALETTE = ['#1b1b1b', '#5b6470', '#c0392b', '#e67e22', '#f1c40f', '#27ae60', '#12786a', '#2980b9', '#8e44ad', '#c2185b'];
const HL_PALETTE = ['#f2d30a', '#8ce99a', '#a5d8ff', '#ffc9c9', '#e9b5ff', '#ffd8a8'];
const COVERS = [
  ['#12786a', '#0a4f47'], ['#1f3a5f', '#0f1f33'], ['#8e44ad', '#5b2c6f'],
  ['#c0392b', '#7b241c'], ['#d68910', '#9c640c'], ['#2c3e50', '#1b2631'],
  ['#16a085', '#0e6655'], ['#b03a5b', '#6e2239']
];
const SIZES = [
  { id: 'a4', name: 'A4', w: 1240, h: 1754 },
  { id: 'a5', name: 'A5', w: 880, h: 1240 },
  { id: 'sq', name: 'مربع', w: 1240, h: 1240 },
  { id: 'wide', name: 'أفقي', w: 1754, h: 1240 }
];
const TEMPLATES = [
  { id: 'blank', name: 'سادة' }, { id: 'lined', name: 'سطور' },
  { id: 'grid', name: 'مربعات' }, { id: 'dots', name: 'نقاط' },
  { id: 'graph', name: 'رسم بياني' }, { id: 'cornell', name: 'كورنيل' },
  { id: 'music', name: 'نوتة موسيقية' }, { id: 'planner', name: 'مخطط' },
  { id: 'calligraphy', name: 'خط' }, { id: 'review', name: 'مراجعة' },
  { id: 'dental', name: 'أسنان' }, { id: 'patient', name: 'حالة مريض' }
];

/* ---------- أدوات واجهة ---------- */
function $(s, r) { return (r || document).querySelector(s); }
function $$(s, r) { return [...(r || document).querySelectorAll(s)]; }

function openSheet(title, html, onMount) {
  const host = $('#sheetHost');
  $('#sheetTitle').textContent = title;
  $('#sheetBody').innerHTML = html;
  host.classList.remove('hidden');
  if (onMount) onMount($('#sheetBody'));
}
function closeSheet() { $('#sheetHost').classList.add('hidden'); }

document.addEventListener('click', e => {
  if (e.target.dataset && e.target.dataset.close) closeSheet();
});

function applyTheme(t) {
  App.theme = t;
  document.documentElement.setAttribute('data-theme', t === 'dark' ? 'dark' : 'light');
  const meta = document.querySelector('meta[name=theme-color]');
  if (meta) meta.setAttribute('content', t === 'dark' ? '#14140f' : '#f7f5f0');
  try { localStorage.setItem('qalami_theme', t); } catch (e) {}
}

/* ---------- المكتبة ---------- */
async function loadLibrary() {
  App.notebooks = (await DB.all('notebooks')).sort((a, b) => (b.updated || '').localeCompare(a.updated || ''));
  try { App.folders = (await DB.all('folders')).sort((a, b) => (a.created || '').localeCompare(b.created || '')); } catch (e) { App.folders = []; }
  if (App.folder !== 'all' && !App.folders.some(f => f.id === App.folder)) App.folder = 'all';
  renderFolders();
  renderLibrary(App.search);
}

function renderFolders() {
  const host = $('#folderBar');
  if (!host) return;
  const chips = [`<button class="fold-chip ${App.folder === 'all' ? 'active' : ''}" data-folder="all">كل الدفاتر</button>`]
    .concat(App.folders.map(f => `<button class="fold-chip ${App.folder === f.id ? 'active' : ''}" data-folder="${f.id}">${esc(f.name)}</button>`))
    .concat(['<button class="fold-chip add" data-folder="__new">+ مجلد</button>']);
  host.innerHTML = chips.join('');
  host.querySelectorAll('[data-folder]').forEach(b => {
    b.onclick = () => {
      const v = b.dataset.folder;
      if (v === '__new') { newFolderSheet(); return; }
      App.folder = v; renderFolders(); renderLibrary(App.search);
    };
  });
}

function nbCardHTML(nb) {
  const c = nb.cover || COVERS[0];
  const folder = (App.folders || []).find(f => f.id === nb.folderId);
  return `<article class="nb-card" data-id="${nb.id}">
    <div class="nb-cover" style="background:linear-gradient(150deg,${c[0]},${c[1]})">
      <div class="cover-spine"></div>
      ${nb.pinned ? '<div class="cover-pin">★</div>' : ''}
      <div class="cover-label">${esc(nb.title)}</div>
      <div class="cover-pages">${nb.pageCount || 1} صفحة</div>
      <button class="nb-menu-btn" data-menu="${nb.id}" aria-label="خيارات">⋮</button>
    </div>
    <div class="nb-meta"><b>${esc(nb.title)}</b><span>${folder ? esc(folder.name) + ' · ' : ''}${fmtDate(nb.updated || nb.created)}</span></div>
  </article>`;
}

function renderLibrary(filter) {
  const grid = $('#nbGrid');
  App.search = filter || '';
  let list = App.notebooks.slice();
  if (App.folder !== 'all') list = list.filter(nb => nb.folderId === App.folder);
  if (filter && filter.trim()) {
    const q = filter.trim().toLowerCase();
    list = list.filter(nb => (nb.title || '').toLowerCase().includes(q) || (nb.searchText || '').toLowerCase().includes(q));
  }
  list.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));
  grid.innerHTML = list.map(nbCardHTML).join('');
  $('#libEmpty').classList.toggle('hidden', App.notebooks.length > 0);
  grid.classList.toggle('hidden', App.notebooks.length === 0 && !(filter && filter.trim()));

  $$('.nb-card', grid).forEach(card => {
    card.addEventListener('click', e => {
      if (e.target.dataset.menu) return;
      openNotebook(card.dataset.id);
    });
  });
  $$('[data-menu]', grid).forEach(btn => {
    btn.addEventListener('click', e => { e.stopPropagation(); notebookMenu(btn.dataset.menu); });
  });
}

function notebookMenu(id) {
  const nb = App.notebooks.find(n => n.id === id);
  if (!nb) return;
  openSheet(nb.title, `
    <div class="list-row" data-act="open"><div class="lr-ico">✎</div><div class="lr-txt"><b>فتح الدفتر</b></div><div class="lr-chev">›</div></div>
    <div class="list-row" data-act="pin"><div class="lr-ico">★</div><div class="lr-txt"><b>${nb.pinned ? 'إلغاء التثبيت' : 'تثبيت في الأعلى'}</b></div><div class="lr-chev">›</div></div>
    <div class="list-row" data-act="folder"><div class="lr-ico">🗂</div><div class="lr-txt"><b>نقل لمجلد</b><span>${esc(((App.folders || []).find(f => f.id === nb.folderId) || {}).name || 'بدون مجلد')}</span></div><div class="lr-chev">›</div></div>
    <div class="list-row" data-act="cover"><div class="lr-ico">🎨</div><div class="lr-txt"><b>الغلاف واللون</b></div><div class="lr-chev">›</div></div>
    <div class="list-row" data-act="rename"><div class="lr-ico">✏️</div><div class="lr-txt"><b>تغيير الاسم</b></div><div class="lr-chev">›</div></div>
    <div class="list-row" data-act="dup"><div class="lr-ico">⧉</div><div class="lr-txt"><b>نسخة من الدفتر</b></div><div class="lr-chev">›</div></div>
    <div class="list-row" data-act="pdf"><div class="lr-ico">⬇</div><div class="lr-txt"><b>تصدير PDF</b><span>كل الصفحات في ملف واحد</span></div><div class="lr-chev">›</div></div>
    <div class="list-row" data-act="del"><div class="lr-ico" style="color:#c0392b">🗑</div><div class="lr-txt"><b style="color:#c0392b">حذف الدفتر</b></div><div class="lr-chev">›</div></div>
  `, body => {
    body.addEventListener('click', async e => {
      const row = e.target.closest('[data-act]');
      if (!row) return;
      const act = row.dataset.act;
      closeSheet();
      if (act === 'open') openNotebook(id);
      if (act === 'pin') { nb.pinned = !nb.pinned; nb.updated = nowISO(); await DB.put('notebooks', nb); loadLibrary(); }
      if (act === 'folder') moveFolderSheet(nb);
      if (act === 'cover') coverSheet(nb);
      if (act === 'rename') renameNotebook(nb);
      if (act === 'dup') duplicateNotebook(nb);
      if (act === 'pdf') exportNotebookPDF(nb);
      if (act === 'del') deleteNotebook(nb);
    });
  });
}

function renameNotebook(nb) {
  openSheet('اسم الدفتر', `
    <div class="field"><label>الاسم</label><input id="rnInput" value="${esc(nb.title)}"></div>
    <div class="sheet-actions"><button class="btn-ghost" data-close="1">إلغاء</button><button class="btn-primary" id="rnSave">حفظ</button></div>
  `, body => {
    $('#rnInput', body).focus();
    $('#rnSave', body).onclick = async () => {
      const v = $('#rnInput', body).value.trim();
      if (v) { nb.title = v; nb.updated = nowISO(); await DB.put('notebooks', nb); }
      closeSheet(); loadLibrary();
      if (App.nb && App.nb.id === nb.id) $('#nbTitle').value = nb.title;
    };
  });
}

async function duplicateNotebook(nb) {
  loader(true, 'بنسخ الدفتر…');
  try {
    const pages = (await DB.byIndex('pages', 'nb', nb.id)).sort((a, b) => a.idx - b.idx);
    const copy = { ...nb, id: uid(), title: nb.title + ' — نسخة', created: nowISO(), updated: nowISO() };
    await DB.put('notebooks', copy);
    for (const p of pages) {
      const np = JSON.parse(JSON.stringify(p));
      np.id = uid(); np.nb = copy.id;
      await DB.put('pages', np);
    }
    await loadLibrary();
    toast('تم إنشاء نسخة');
  } catch (e) { toast('تعذر النسخ'); }
  loader(false);
}

async function deleteNotebook(nb) {
  openSheet('حذف الدفتر', `<p style="font-size:14px;line-height:1.8;margin:0">هتحذف «${esc(nb.title)}» وكل صفحاته. مفيش رجوع بعد الحذف.</p>
    <div class="sheet-actions"><button class="btn-ghost" data-close="1">إلغاء</button><button class="btn-danger" id="delOk">حذف</button></div>`,
    body => {
      $('#delOk', body).onclick = async () => {
        const pages = await DB.byIndex('pages', 'nb', nb.id);
        for (const p of pages) await DB.del('pages', p.id);
        await DB.del('notebooks', nb.id);
        closeSheet(); loadLibrary(); toast('تم الحذف');
      };
    });
}

/* ---------- دفتر جديد ---------- */
function newNotebookSheet() {
  const st = { template: 'lined', cover: 0, size: 'a4', folderId: App.folder !== 'all' ? App.folder : '' };
  openSheet('دفتر جديد', `
    <div class="field"><label>اسم الدفتر</label><input id="nnTitle" placeholder="مثال: محاضرة التشريح"></div>
    <div class="field"><label>مقاس الصفحة</label>
      <div class="seg" id="nnSizes">${SIZES.map((s, i) => `<button data-size="${s.id}" class="${i === 0 ? 'active' : ''}">${s.name}</button>`).join('')}</div>
    </div>
    <div class="field"><label>الغلاف</label><div class="cover-grid" id="nnCovers">
      ${COVERS.map((c, i) => `<button class="cover-dot ${i === 0 ? 'active' : ''}" data-cover="${i}" style="background:linear-gradient(150deg,${c[0]},${c[1]})"></button>`).join('')}
      <button class="cover-dot custom" data-cover="__custom" title="لونين بنفسك">+</button>
    </div></div>
    <div class="field"><label>المجلد</label><div class="seg" id="nnFolders" style="flex-wrap:wrap">
      <button data-fd="" class="${!st.folderId ? 'active' : ''}">بدون</button>
      ${(App.folders || []).map(f => `<button data-fd="${f.id}" class="${st.folderId === f.id ? 'active' : ''}">${esc(f.name)}</button>`).join('')}
      <button data-fd="__new">+ مجلد</button>
    </div></div>
    <div class="field"><label>نوع الورق</label><div class="tpl-grid" id="nnTpl">
      ${TEMPLATES.map((t, i) => `<button class="tpl-cell ${t.id === 'lined' ? 'active' : ''}" data-tpl="${t.id}"><canvas width="60" height="80" data-prev="${t.id}"></canvas><span class="tpl-name">${t.name}</span></button>`).join('')}
    </div></div>
    <div class="sheet-actions"><button class="btn-ghost" data-close="1">إلغاء</button><button class="btn-primary" id="nnCreate">إنشاء</button></div>
  `, body => {
    drawTemplatePreviews($('#nnTpl', body));
    $('#nnTpl', body).addEventListener('click', e => {
      const b = e.target.closest('[data-tpl]'); if (!b) return;
      $$('.tpl-cell', body).forEach(x => x.classList.remove('active'));
      b.classList.add('active'); st.template = b.dataset.tpl;
    });
    $('#nnCovers', body).addEventListener('click', e => {
      const b = e.target.closest('[data-cover]'); if (!b) return;
      if (b.dataset.cover === '__custom') {
        const input = document.createElement('input');
        input.type = 'color'; input.value = '#12786a';
        input.style.cssText = 'position:fixed;left:50%;top:40%;opacity:0';
        document.body.appendChild(input); input.click();
        input.oninput = () => { st.cover = [input.value, shade(input.value, -35)]; };
        return;
      }
      $$('.cover-dot', body).forEach(x => x.classList.remove('active'));
      b.classList.add('active'); st.cover = +b.dataset.cover;
    });
    $('#nnFolders', body).addEventListener('click', e => {
      const b = e.target.closest('[data-fd]'); if (!b) return;
      if (b.dataset.fd === '__new') { closeSheet(); newFolderSheet(); return; }
      $$('#nnFolders button', body).forEach(x => x.classList.remove('active'));
      b.classList.add('active'); st.folderId = b.dataset.fd;
    });
    $('#nnSizes', body).addEventListener('click', e => {
      const b = e.target.closest('[data-size]'); if (!b) return;
      $$('#nnSizes button', body).forEach(x => x.classList.remove('active'));
      b.classList.add('active'); st.size = b.dataset.size;
    });
    $('#nnCreate', body).onclick = () => {
      const title = $('#nnTitle', body).value.trim() || 'دفتر ' + new Date().getDate() + ' ' + AR_MONTHS[new Date().getMonth()];
      closeSheet();
      createNotebook(title, st);
    };
  });
}

function drawTemplatePreviews(host) {
  $$('canvas[data-prev]', host).forEach(c => {
    const p = { w: 300, h: 400, template: c.dataset.prev, objs: [], strokes: [] };
    const tmp = Engine.renderToCanvas(p, 120);
    const cx = c.getContext('2d');
    cx.drawImage(tmp, 0, 0, c.width, c.height);
  });
}

async function createNotebook(title, opts) {
  const size = SIZES.find(s => s.id === (opts.size || 'a4')) || SIZES[0];
  const nb = {
    id: uid(), title, cover: Array.isArray(opts.cover) ? opts.cover : COVERS[opts.cover || 0],
    folderId: opts.folderId || null, pinned: false,
    created: nowISO(), updated: nowISO(), pageCount: 1, searchText: ''
  };
  const page = {
    id: uid(), nb: nb.id, idx: 0, w: size.w, h: size.h,
    template: opts.template || 'lined', bgKind: 'template', bgId: null,
    strokes: [], objs: [], audio: [], ocr: '', updated: nowISO()
  };
  await DB.put('notebooks', nb);
  await DB.put('pages', page);
  await loadLibrary();
  openNotebook(nb.id);
}

/* ---------- فتح دفتر ---------- */
async function openNotebook(id) {
  loader(true, 'بفتح الدفتر…');
  try {
    const nb = await DB.get('notebooks', id);
    if (!nb) { toast('الدفتر غير موجود'); return; }
    App.nb = nb;
    App.pages = (await DB.byIndex('pages', 'nb', id)).sort((a, b) => a.idx - b.idx);
    if (!App.pages.length) {
      App.pages = [{ id: uid(), nb: id, idx: 0, w: 1240, h: 1754, template: 'lined', bgKind: 'template', strokes: [], objs: [], audio: [], ocr: '', updated: nowISO() }];
      await DB.put('pages', App.pages[0]);
    }
    $('#library').classList.add('hidden');
    $('#editor').classList.remove('hidden');
    $('#nbTitle').value = nb.title;
    await showPage(0);
    setTimeout(() => { Engine.fit(); Engine.render(); }, 60);
  } catch (e) {
    console.error(e); toast('تعذر فتح الدفتر');
  }
  loader(false);
}

async function showPage(idx) {
  App.pageIdx = Math.max(0, Math.min(idx, App.pages.length - 1));
  App.page = App.pages[App.pageIdx];
  Engine.setPage(App.page);
  await Engine.preload(App.page);
  Engine.render();
  updateHistoryButtons();
  buildToolPanel();
  updateRecUI();
}

function savePageDebounced() {
  clearTimeout(App.saveTimer);
  App.saveTimer = setTimeout(savePageNow, 400);
}

async function savePageNow() {
  if (!App.page || !App.nb) return;
  App.page.updated = nowISO();
  await DB.put('pages', App.page);
  App.nb.updated = nowISO();
  App.nb.pageCount = App.pages.length;
  App.nb.searchText = App.pages.map(p => (p.ocr || '') + ' ' + (p.objs || []).filter(o => o.type === 'text').map(o => o.text).join(' ')).join(' ').slice(0, 4000);
  await DB.put('notebooks', App.nb);
}

function updateHistoryButtons() {
  const p = Engine.getPage();
  $('#btnUndo').disabled = false;
  $('#btnRedo').disabled = false;
}

/* ---------- أدوات المحرر ---------- */
function setTool(t) {
  Engine.setTool(t);
  $$('.tool').forEach(b => b.classList.toggle('active', b.dataset.tool === t));
  buildToolPanel();
  if (t === 'image') $('#imgFile').click();
}

function buildToolPanel() {
  const panel = $('#toolPanel');
  const t = Engine.getTool();
  if (t === 'pan') { panel.classList.add('hidden'); return; }
  panel.classList.remove('hidden');
  const sel = Engine.getSelection();
  let html = '';

  const colorRow = (colors, cur, key, extra = '') => `
    <div class="panel-row">${colors.map(c => `<button class="swatch ${c.toLowerCase() === String(cur).toLowerCase() ? 'active' : ''}" data-opt="${key}" data-val="${c}" style="background:${c}"></button>`).join('')}
    <button class="swatch custom" data-custom="${key}" title="لون مخصص">+</button>${extra}</div>`;

  const sizeRow = (cur, key, list) => `<div class="panel-row">
    ${(list || [3, 6, 10, 16, 26, 40]).map(s => `<button class="size-dot ${s === cur ? 'active' : ''}" data-opt="${key}" data-val="${s}"><i style="width:${Math.max(3, Math.min(20, s * 0.5))}px;height:${Math.max(3, Math.min(20, s * 0.5))}px"></i></button>`).join('')}
  </div>`;

  if (t === 'pen') {
    const styles = [['fountain', 'ريشة'], ['ball', 'جاف'], ['pencil', 'رصاص'], ['brush', 'فرشاة'], ['marker', 'ماركر']];
    html += `<div class="panel-row"><div class="seg">${styles.map(([v, n]) => `<button data-opt="penStyle" data-val="${v}" class="${Engine.getOpt('penStyle') === v ? 'active' : ''}">${n}</button>`).join('')}</div></div>`;
    html += colorRow(PALETTE, Engine.getOpt('color'), 'color');
    html += sizeRow(Engine.getOpt('size'), 'size');
  } else if (t === 'highlighter') {
    html += colorRow(HL_PALETTE, Engine.getOpt('hlColor'), 'hlColor');
    html += sizeRow(Engine.getOpt('hlSize'), 'hlSize', [12, 20, 32, 48, 70, 96]);
  } else if (t === 'eraser') {
    html += `<div class="panel-row"><div class="seg">
      <button data-opt="eraserMode" data-val="stroke" class="${Engine.getOpt('eraserMode') === 'stroke' ? 'active' : ''}">تمسح الضربة كلها</button>
      <button data-opt="eraserMode" data-val="fine" class="${Engine.getOpt('eraserMode') === 'fine' ? 'active' : ''}">دقيقة</button></div></div>`;
    html += sizeRow(Engine.getOpt('eraserSize'), 'eraserSize', [10, 18, 30, 46, 64, 90]);
  } else if (t === 'shape') {
    const shapes = [['rect', 'مستطيل'], ['ellipse', 'دائرة'], ['line', 'خط'], ['arrow', 'سهم']];
    html += `<div class="panel-row"><div class="seg">${shapes.map(([v, n]) => `<button data-opt="shape" data-val="${v}" class="${Engine.getOpt('shape') === v ? 'active' : ''}">${n}</button>`).join('')}</div>
      <div class="seg"><button data-opt="shapeFill" data-val="toggle" class="${Engine.getOpt('shapeFill') ? 'active' : ''}">ممتلئ</button></div></div>`;
    html += colorRow(PALETTE, Engine.getOpt('color'), 'color');
    html += sizeRow(Engine.getOpt('size'), 'size');
  } else if (t === 'text') {
    const fonts = [['cairo', 'كايرو'], ['ruqaa', 'رقعة'], ['amiri', 'نسخ']];
    html += `<div class="panel-row"><div class="seg">${fonts.map(([v, n]) => `<button data-opt="textFont" data-val="${v}" class="${Engine.getOpt('textFont') === v ? 'active' : ''}">${n}</button>`).join('')}</div>
      <div class="seg">${[28, 40, 56, 80].map(s => `<button data-opt="textSize" data-val="${s}" class="${Engine.getOpt('textSize') === s ? 'active' : ''}">${s}</button>`).join('')}</div></div>`;
    html += colorRow(PALETTE, Engine.getOpt('textColor'), 'textColor');
  } else if (t === 'lasso') {
    if (sel) {
      html += `<div class="panel-row"><div class="seg">
        <button data-act="dup">نسخ</button><button data-act="del">حذف</button><button data-act="rot">تدوير ٩٠°</button>
        <button data-act="recolor">لون</button></div></div>`;
    } else {
      html += `<div class="panel-row" style="color:var(--ink-3);font-size:12.5px">ارسم دائرة حوالين اللي عايز تحدده (خط أو صورة أو نص)</div>`;
    }
  } else if (t === 'image') {
    html += `<div class="panel-row"><button class="seg" data-act="pickimg" style="padding:8px 14px">إدراج صورة من الجهاز</button>
      <button class="seg" data-act="camera" style="padding:8px 14px">كاميرا</button></div>`;
  }

  panel.innerHTML = html;

  panel.querySelectorAll('[data-opt]').forEach(btn => {
    btn.onclick = () => {
      const k = btn.dataset.opt, v = btn.dataset.val;
      if (k === 'shapeFill') Engine.setOpt('shapeFill', !Engine.getOpt('shapeFill'));
      else if (['size', 'hlSize', 'eraserSize', 'textSize'].includes(k)) Engine.setOpt(k, +v);
      else Engine.setOpt(k, v);
      buildToolPanel();
    };
  });
  panel.querySelectorAll('[data-custom]').forEach(btn => {
    btn.onclick = () => {
      const k = btn.dataset.custom;
      const input = document.createElement('input');
      input.type = 'color';
      input.value = Engine.getOpt(k) || '#000000';
      input.style.cssText = 'position:fixed;left:50%;top:40%;opacity:0';
      document.body.appendChild(input);
      input.click();
      input.oninput = () => { Engine.setOpt(k, input.value); buildToolPanel(); };
      setTimeout(() => input.remove(), 60000);
    };
  });
  panel.querySelectorAll('[data-act]').forEach(btn => {
    btn.onclick = () => {
      const a = btn.dataset.act;
      if (a === 'dup') Engine.duplicateSelection();
      if (a === 'del') Engine.deleteSelection();
      if (a === 'recolor') {
        const c = prompt('كود اللون (مثال #c0392b):', '#c0392b');
        if (c) Engine.recolorSelection(c);
      }
      if (a === 'rot') rotateSelection();
      if (a === 'pickimg') $('#imgFile').click();
      if (a === 'camera') $('#camFile').click();
      buildToolPanel();
    };
  });
}

function rotateSelection() {
  const sel = Engine.getSelection();
  if (!sel) return;
  const p = Engine.getPage();
  Engine.pushHistory();
  const b = sel.bbox, cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  sel.strokes.forEach(i => {
    p.strokes[i].pts = p.strokes[i].pts.map(pt => {
      const dx = pt.x - cx, dy = pt.y - cy;
      return { x: cx - dy, y: cy + dx, p: pt.p };
    });
  });
  sel.objs.forEach(i => {
    const o = p.objs[i];
    if (o.type === 'shape') {
      const rot = (x, y) => { const dx = x - cx, dy = y - cy; return { x: cx - dy, y: cy + dx }; };
      const a = rot(o.x1, o.y1), c = rot(o.x2, o.y2);
      o.x1 = a.x; o.y1 = a.y; o.x2 = c.x; o.y2 = c.y;
    } else {
      const dx = (o.x + (o.w || 0) / 2) - cx, dy = (o.y + (o.h || 0) / 2) - cy;
      const ncx = cx - dy, ncy = cy + dx;
      o.x = ncx - (o.h || 0) / 2;
      o.y = ncy - (o.w || 0) / 2;
      const t = o.w; o.w = o.h || o.w; o.h = t;
      o.rot = (o.rot || 0) + Math.PI / 2;
    }
  });
  Engine.clearSelection();
  Engine.render(); Engine.emit();
}

/* ---------- مجلدات ---------- */
function newFolderSheet() {
  openSheet('مجلد جديد', `
    <div class="field"><label>اسم المجلد</label><input id="fdName" placeholder="أسنان، قرآن، شغل…"></div>
    <div class="sheet-actions"><button class="btn-ghost" data-close="1">إلغاء</button><button class="btn-primary" id="fdSave">إنشاء</button></div>
  `, body => {
    $('#fdName', body).focus();
    $('#fdSave', body).onclick = async () => {
      const name = $('#fdName', body).value.trim();
      if (!name) return;
      const f = { id: uid(), name, created: nowISO() };
      await DB.put('folders', f);
      App.folder = f.id;
      closeSheet(); await loadLibrary();
    };
  });
}

function moveFolderSheet(nb) {
  const rows = [`<div class="list-row" data-fid=""><div class="lr-ico">—</div><div class="lr-txt"><b>بدون مجلد</b></div></div>`]
    .concat((App.folders || []).map(f => `<div class="list-row" data-fid="${f.id}"><div class="lr-ico">🗂</div><div class="lr-txt"><b>${esc(f.name)}</b></div></div>`));
  openSheet('نقل لمجلد', rows.join('') + `
    <div class="sheet-actions"><button class="btn-ghost" id="fdNew">+ مجلد جديد</button></div>
  `, body => {
    body.querySelectorAll('[data-fid]').forEach(r => r.onclick = async () => {
      nb.folderId = r.dataset.fid || null;
      nb.updated = nowISO();
      await DB.put('notebooks', nb);
      closeSheet(); loadLibrary();
      toast('اتنقل');
    });
    $('#fdNew', body).onclick = () => { closeSheet(); newFolderSheet(); };
  });
}

/* ---------- غلاف ---------- */
function coverSheet(nb) {
  const cur = nb.cover || COVERS[0];
  openSheet('الغلاف', `
    <div class="cover-grid" id="cvDots">${COVERS.map((c, i) => `<button class="cover-dot" data-cover="${i}" style="background:linear-gradient(150deg,${c[0]},${c[1]})"></button>`).join('')}</div>
    <div class="field"><label>أو اختار لونين بنفسك</label>
      <div style="display:flex;gap:10px;align-items:center">
        <input type="color" id="cvC1" value="${cur[0]}" style="width:56px;height:46px;border-radius:12px;border:1px solid var(--line);background:var(--bg)">
        <input type="color" id="cvC2" value="${cur[1]}" style="width:56px;height:46px;border-radius:12px;border:1px solid var(--line);background:var(--bg)">
        <div id="cvPrev" style="flex:1;height:46px;border-radius:12px;background:linear-gradient(150deg,${cur[0]},${cur[1]})"></div>
      </div>
    </div>
    <div class="sheet-actions"><button class="btn-ghost" data-close="1">إلغاء</button><button class="btn-primary" id="cvSave">حفظ</button></div>
  `, body => {
    const c1 = $('#cvC1', body), c2 = $('#cvC2', body), prev = $('#cvPrev', body);
    const paint = () => prev.style.background = `linear-gradient(150deg,${c1.value},${c2.value})`;
    c1.oninput = paint; c2.oninput = paint;
    body.querySelectorAll('[data-cover]').forEach(b => b.onclick = () => {
      const c = COVERS[+b.dataset.cover];
      c1.value = c[0]; c2.value = c[1]; paint();
    });
    $('#cvSave', body).onclick = async () => {
      nb.cover = [c1.value, c2.value];
      nb.updated = nowISO();
      await DB.put('notebooks', nb);
      closeSheet(); loadLibrary(); toast('الغلاف اتغير');
    };
  });
}

/* ---------- أقلام سريعة ---------- */
const QUICK_DEFAULT = [
  { c: '#1b1b1b', s: 6 }, { c: '#c0392b', s: 6 }, { c: '#2980b9', s: 4 },
  { c: '#12786a', s: 8 }, { c: '#f1c40f', s: 30 }
];
function quickPens() {
  try {
    const raw = localStorage.getItem('qalami_quickpens');
    if (raw) { const a = JSON.parse(raw); if (Array.isArray(a) && a.length) return a; }
  } catch (e) {}
  return QUICK_DEFAULT.map(x => ({ ...x }));
}
function saveQuickPens(list) {
  try { localStorage.setItem('qalami_quickpens', JSON.stringify(list)); } catch (e) {}
}
function renderQuickPens() {
  const host = $('#quickPens');
  if (!host) return;
  const list = quickPens();
  host.innerHTML = list.map((q, i) => `<button class="qp" data-qp="${i}" title="اضغط مطولاً لحفظ القلم الحالي"><i style="background:${q.c};width:${Math.max(8, Math.min(22, q.s))}px;height:${Math.max(8, Math.min(22, q.s))}px"></i></button>`).join('')
    + `<button class="qp add" data-qp="__add">+</button>`;
  host.querySelectorAll('[data-qp]').forEach(b => {
    let lp = null;
    const i = b.dataset.qp;
    b.onclick = () => {
      if (i === '__add') { toast('اضغط مطولاً على أي قلم لحفظ القلم الحالي مكانه'); return; }
      const q = quickPens()[+i];
      Engine.setOpt('color', q.c);
      Engine.setOpt('size', q.s);
      setTool('pen');
      toast('قلم ' + (Number(i) + 1));
    };
    b.onpointerdown = () => {
      lp = setTimeout(() => {
        lp = null;
        if (i === '__add') return;
        const list = quickPens();
        list[+i] = { c: Engine.getOpt('color'), s: Engine.getOpt('size') };
        saveQuickPens(list); renderQuickPens(); toast('القلم الحالي اتحفظ في المكان ده');
      }, 550);
    };
    b.onpointerup = b.onpointerleave = () => { if (lp) { clearTimeout(lp); lp = null; } };
  });
}

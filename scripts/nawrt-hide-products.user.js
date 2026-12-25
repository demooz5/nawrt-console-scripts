// ==UserScript==
// @name         Nawrt – إخفاء / Sold-out لمنتجات الفروع (من أي صفحة)
// @namespace    mahmoud.nawrt.tools
// @version      3.2
// @updateURL    https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-hide-products.user.js
// @downloadURL  https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-hide-products.user.js
// @description  أيقونة عايمة في كل صفحات لوحة نورت: اختار فرع أو أكتر، حدد المنتجات، وخفيها أو خليها Sold-out أو رجّعها
// @match        https://console.kattoya.com/*
// @match        https://console.nawrt.com/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  const API_HOST = /(^|\.)nawrt\.com$/.test(location.host) ? 'api.nawrt.com' : 'api.kattoya.com'; // برودكشن أو ستيج
  const API = 'https://' + API_HOST;
  const PANEL_ID = 'nawrt-hide-panel';
  const FAB_ID = 'nawrt-hide-fab';

  // ---------- التقاط هيدرز التطبيق (التوكن وغيره) من أول طلب API ----------
  // السكريبت بيستخدم نفس الهيدرز اللي الموقع بيبعتها، فمفيش حاجة بتتخزّن أو تتبعت لأي مكان تاني
  let HDRS = null;
  const origFetch = window.fetch;
  window.fetch = function (input, init) {
    try {
      const url = typeof input === 'string' ? input : input && input.url;
      if (url && url.indexOf(API_HOST) !== -1) {
        const h = {};
        const src = (init && init.headers) || (input instanceof Request ? input.headers : null);
        if (src instanceof Headers) src.forEach((v, k) => (h[k.toLowerCase()] = v));
        else if (src) Object.keys(src).forEach((k) => (h[k.toLowerCase()] = src[k]));
        if (h['x-authorization-employee-token']) HDRS = h;
      }
    } catch (e) { /* ignore */ }
    return origFetch.apply(this, arguments);
  };

  async function api(path, opts) {
    if (!HDRS) throw new Error('لسه ما التقطتش بيانات الدخول — اعمل Refresh للصفحة وجرّب تاني');
    const r = await origFetch(API + path, Object.assign({ headers: HDRS }, opts || {}));
    let j = null;
    try { j = await r.json(); } catch (e) { /* no body */ }
    if (!r.ok) throw new Error(`HTTP ${r.status}` + (j && j.message ? ` – ${j.message}` : ''));
    return j;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const norm = (s) =>
    (s || '')
      .replace(/[ً-ْـ]/g, '')
      .replace(/[أإآ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ة/g, 'ه')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();

  // ---------- قراءة البيانات ----------
  async function loadBranches() {
    const j = await api('/api/v1/branch/branches');
    return (j.data || []).map((b) => ({ id: b.id, name: b.name, menu_id: b.menu_id }));
  }

  // حالة منتج في فرع معين من الـ exceptions
  function stateOf(item, branchId) {
    const exc = [];
    for (const k of Object.keys(item)) {
      if (/xception/i.test(k) && Array.isArray(item[k])) {
        for (const e of item[k]) {
          if (e && e.branch_id === branchId && !e.e_menu_id && e.status !== 0) exc.push(e);
        }
      }
    }
    if (!exc.length) return { mode: 'visible', ids: [] };
    const main = exc.find((e) => !e.sales_channel_id) || exc[0];
    return { mode: main.mode === 'sold_out' ? 'sold_out' : 'hide', ids: exc.map((e) => e.id) };
  }

  async function loadBranchMenu(branch) {
    const j = await api(
      `/api/v1/menu/frontend/branch-menu?viewHidden=1&menu_id=${branch.menu_id}&branch_id=${branch.id}`
    );
    const groups = ((j.data && j.data.groups) || []).map((g) => ({
      title: typeof g.name === 'string' ? g.name : (g.name && (g.name.ar || g.name.en)) || '',
      items: (g.items || []).map((it) => ({
        id: it.id,
        name: typeof it.name === 'string' ? it.name : (it.name && (it.name.ar || it.name.en)) || '',
        ...stateOf(it, branch.id),
      })),
    }));
    return groups;
  }

  // ---------- تنفيذ ----------
  async function deleteExceptions(ids) {
    for (const id of ids) {
      await api('/api/v1/menu/branch-menu-item-exceptions/delete/' + id, { method: 'DELETE' });
    }
  }

  async function applyAction(branchId, cell, action, minutes) {
    // cell: { id, mode, ids }
    if (action === 'restore') {
      if (!cell.ids.length) return 'skip';
      await deleteExceptions(cell.ids);
      return 'ok';
    }
    if (cell.mode === action) return 'skip';
    if (cell.ids.length) await deleteExceptions(cell.ids); // نشيل الحالة القديمة الأول
    const body = {
      entity_type: 'item',
      entity_id: cell.id,
      mode: action, // 'hide' | 'sold_out'
      sales_channel_id: null, // كل القنوات
      branch_id: branchId,
    };
    if (minutes > 0) {
      body.until = 'duration';
      body.duration_minutes = minutes;
    } else {
      body.until = 'manual';
    }
    await api('/api/v1/menu/availability/overrides', { method: 'POST', body: JSON.stringify(body) });
    return 'ok';
  }

  // ---------- هوية نورت (بتقرأ متغيرات ألوان اللوحة نفسها، وفيه قيم احتياطية) ----------
  const EYE_SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="{S}" height="{S}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/>' +
    '<path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/>' +
    '<path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';
  const eye = (n) => EYE_SVG.replace(/\{S\}/g, n);

  function injectStyle() {
    if (document.getElementById('nhp-style') || !document.head) return;
    const st = document.createElement('style');
    st.id = 'nhp-style';
    st.textContent = `
#${FAB_ID}{position:fixed;left:16px;bottom:16px;z-index:99998;width:46px;height:46px;border-radius:50%;border:0;padding:0;
  display:flex;align-items:center;justify-content:center;cursor:pointer;color:#fff;
  background:var(--primary_color,#b42025);box-shadow:0 4px 14px rgba(var(--primary_color_rgb,180,32,37),.4);transition:background .15s,transform .15s}
#${FAB_ID}:hover{background:var(--primary_color_hover,#8f181c);transform:translateY(-1px)}

#${PANEL_ID}{position:fixed;inset:0;z-index:99999;display:none;align-items:center;justify-content:center;background:rgba(0,0,0,.5);
  font-family:"IBM Plex Sans Arabic",sans-serif;font-size:14px;color:var(--text_body,#5e5873);direction:rtl}
#${PANEL_ID} *{box-sizing:border-box;font-family:inherit}
#${PANEL_ID} .nhp-box{width:min(1080px,94vw);height:min(84vh,780px);background:#fff;border-radius:16px;
  box-shadow:0 20px 60px rgba(15,23,42,.35);display:flex;flex-direction:column;overflow:hidden}
#${PANEL_ID} .nhp-top{display:flex;align-items:center;gap:12px;padding:16px 20px;border-bottom:1px solid #eef0f4}
#${PANEL_ID} .nhp-top-icon{width:40px;height:40px;border-radius:12px;display:flex;align-items:center;justify-content:center;
  background:rgba(var(--primary_color_rgb,180,32,37),.1);color:var(--primary_color,#b42025);flex:none}
#${PANEL_ID} .nhp-eyebrow{font-size:10px;font-weight:700;letter-spacing:.6px;color:#94a3b8}
#${PANEL_ID} .nhp-title{font-size:16px;font-weight:700;color:#0f172a;line-height:1.3}
#${PANEL_ID} .nhp-x{margin-inline-start:auto;display:flex;gap:4px}
#${PANEL_ID} .nhp-icon-btn{width:34px;height:34px;border:0;border-radius:10px;background:transparent;color:#64748b;font-size:17px;cursor:pointer}
#${PANEL_ID} .nhp-icon-btn:hover{background:#f1f5f9;color:#0f172a}

#${PANEL_ID} .nhp-body{flex:1;min-height:0;display:flex}
#${PANEL_ID} .nhp-side{width:310px;flex:none;display:flex;flex-direction:column;gap:8px;padding:16px 20px;background:var(--subtle_bg,#f5f5f9);
  border-inline-end:1px solid #eef0f4;overflow:auto}
#${PANEL_ID} .nhp-main{flex:1;min-width:0;display:flex;flex-direction:column;padding:16px 20px;gap:10px}
#${PANEL_ID} .nhp-sec{font-size:11px;font-weight:700;letter-spacing:.5px;color:#475569;margin-top:6px}
#${PANEL_ID} .nhp-sec:first-child{margin-top:0}

#${PANEL_ID} .nhp-chips{display:flex;flex-wrap:wrap;gap:6px}
#${PANEL_ID} .nhp-chip{position:relative;display:inline-flex;align-items:center;padding:6px 14px;border-radius:999px;cursor:pointer;
  background:#fff;border:1px solid var(--input_border,#e0dfe2);color:#475569;font-size:13px;font-weight:500;user-select:none;transition:all .12s}
#${PANEL_ID} .nhp-chip input{position:absolute;opacity:0;pointer-events:none}
#${PANEL_ID} .nhp-chip:hover{border-color:var(--primary_color,#b42025)}
#${PANEL_ID} .nhp-chip:has(input:checked){background:var(--primary_color,#b42025);border-color:var(--primary_color,#b42025);color:#fff}

#${PANEL_ID} .nhp-opt{display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:12px;cursor:pointer;background:#fff;
  border:2px solid #e2e8f0;transition:all .12s;--c:220,38,38;--ct:185,28,28}
#${PANEL_ID} .nhp-opt input{position:absolute;opacity:0;pointer-events:none}
#${PANEL_ID} .nhp-opt--sold{--c:245,158,11;--ct:180,83,9}
#${PANEL_ID} .nhp-opt--restore{--c:22,163,74;--ct:21,128,61}
#${PANEL_ID} .nhp-opt-ic{width:34px;height:34px;border-radius:10px;display:flex;align-items:center;justify-content:center;flex:none;
  background:rgba(var(--c),.12);color:rgb(var(--ct));font-size:15px;font-weight:700}
#${PANEL_ID} .nhp-opt-t{font-size:14px;font-weight:700;color:#0f172a;line-height:1.3}
#${PANEL_ID} .nhp-opt-h{font-size:11px;color:#64748b;line-height:1.4}
#${PANEL_ID} .nhp-opt:hover{border-color:rgba(var(--c),.5)}
#${PANEL_ID} .nhp-opt:has(input:checked){border-color:rgb(var(--c));background:rgba(var(--c),.05)}
#${PANEL_ID}:has(input[name=nhp-action][value=restore]:checked) .nhp-dur{display:none}

#${PANEL_ID} .nhp-btn{border:0;border-radius:10px;padding:10px 20px;font-size:14px;font-weight:600;cursor:pointer;transition:background .15s}
#${PANEL_ID} .nhp-btn--primary{background:var(--primary_color,#b42025);color:#fff;flex:1}
#${PANEL_ID} .nhp-btn--primary:hover:not(:disabled){background:var(--primary_color_hover,#8f181c)}
#${PANEL_ID} .nhp-btn--ghost{background:#e2e8f0;color:#475569}
#${PANEL_ID} .nhp-btn--ghost:hover:not(:disabled){background:#cbd5e1}
#${PANEL_ID} .nhp-btn:disabled{opacity:.5;cursor:not-allowed}
#${PANEL_ID} .nhp-actions{display:flex;gap:8px;margin-top:auto;padding-top:6px}
#${PANEL_ID} .nhp-log{display:none;max-height:140px;min-height:50px;overflow:auto;background:#fff;border:1px solid #e2e8f0;border-radius:10px;
  padding:8px 10px;white-space:pre-wrap;font-size:12px;color:#475569}

#${PANEL_ID} .nhp-bar{display:flex;gap:12px;align-items:center}
#${PANEL_ID} .nhp-search{flex:1;padding:9px 12px;border-radius:10px;border:1px solid var(--input_border,#e0dfe2);background:#fff;color:#0f172a;font-size:14px;outline:none}
#${PANEL_ID} .nhp-search:focus{border-color:var(--primary_color,#b42025);box-shadow:0 0 0 3px rgba(var(--primary_color_rgb,180,32,37),.12)}
#${PANEL_ID} .nhp-all{display:flex;align-items:center;gap:6px;white-space:nowrap;cursor:pointer;font-weight:600;color:#0f172a}
#${PANEL_ID} input[type=checkbox]{accent-color:var(--primary_color,#b42025);width:16px;height:16px;margin:0}

#${PANEL_ID} .nhp-list{flex:1;min-height:0;overflow:auto;display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));
  gap:8px;align-content:start;padding:2px}
#${PANEL_ID} .nhp-msg{grid-column:1/-1;color:#94a3b8;padding:12px 4px}
#${PANEL_ID} .nhp-head{grid-column:1/-1;display:flex;align-items:center;gap:8px;margin-top:10px;padding-bottom:6px;border-bottom:1px solid #eef0f4}
#${PANEL_ID} .nhp-head:first-child{margin-top:0}
#${PANEL_ID} .nhp-head label{display:flex;align-items:center;gap:8px;cursor:pointer;font-size:14px;font-weight:700;color:var(--text_primary,#2f3349)}
#${PANEL_ID} .nhp-count{font-size:11px;font-weight:600;padding:2px 8px;border-radius:999px;background:#f1f5f9;color:#64748b}

#${PANEL_ID} .nhp-card{display:flex;align-items:center;gap:8px;padding:10px 12px;border-radius:12px;cursor:pointer;background:#fff;
  border:1px solid var(--border_color,#eae8ed);transition:all .12s}
#${PANEL_ID} .nhp-card:hover{border-color:rgba(var(--primary_color_rgb,180,32,37),.5)}
#${PANEL_ID} .nhp-card:has(input:checked){border-color:var(--primary_color,#b42025);background:rgba(var(--primary_color_rgb,180,32,37),.04)}
#${PANEL_ID} .nhp-card-name{flex:1;min-width:0;font-size:14px;font-weight:600;color:var(--text_primary,#2f3349);line-height:1.4}
#${PANEL_ID} .nhp-badge{flex:none;font-size:11px;font-weight:600;padding:2px 8px;border-radius:999px}
#${PANEL_ID} .nhp-badge--hide{background:rgba(220,38,38,.12);color:#b91c1c}
#${PANEL_ID} .nhp-badge--sold{background:rgba(245,158,11,.14);color:#b45309}

@media (max-width:760px){#${PANEL_ID} .nhp-body{flex-direction:column}#${PANEL_ID} .nhp-side{width:auto;max-height:46%}}
`;
    document.head.appendChild(st);
  }

  // ---------- الواجهة ----------
  const LABEL = { hide: 'مخفي', sold_out: 'Sold-out' };
  const ACTION_LABEL = { hide: 'إخفاء', sold_out: 'Sold-out', restore: 'إرجاع متاح' };

  function buildPanel() {
    let p = document.getElementById(PANEL_ID);
    if (p) return p;

    p = document.createElement('div');
    p.id = PANEL_ID;
    p.dir = 'rtl';
    injectStyle();
    p.innerHTML = `
      <div class="nhp-box">
        <div class="nhp-top">
          <div class="nhp-top-icon">${eye(20)}</div>
          <div>
            <div class="nhp-eyebrow">حالة المنتجات</div>
            <div class="nhp-title">التحكم في منتجات الفروع</div>
          </div>
          <div class="nhp-x">
            <button class="nhp-icon-btn" id="nhp-refresh" title="تحديث">⟳</button>
            <button class="nhp-icon-btn" id="nhp-close" title="إغلاق (Esc)">✕</button>
          </div>
        </div>
        <div class="nhp-body">
          <aside class="nhp-side">
            <div class="nhp-sec">١) الفرع / الفروع</div>
            <div class="nhp-chips" id="nhp-branches"><span class="nhp-msg" style="padding:0">جاري التحميل...</span></div>

            <div class="nhp-sec">٢) الإجراء</div>
            <label class="nhp-opt"><input type="radio" name="nhp-action" value="hide" checked>
              <span class="nhp-opt-ic">${eye(17)}</span>
              <span><div class="nhp-opt-t">إخفاء</div><div class="nhp-opt-h">العميل مش هيشوف المنتج في المنيو</div></span></label>
            <label class="nhp-opt nhp-opt--sold"><input type="radio" name="nhp-action" value="sold_out">
              <span class="nhp-opt-ic">!</span>
              <span><div class="nhp-opt-t">Sold-out</div><div class="nhp-opt-h">ظاهر في المنيو بس متعلّم إنه غير متاح</div></span></label>
            <label class="nhp-opt nhp-opt--restore"><input type="radio" name="nhp-action" value="restore">
              <span class="nhp-opt-ic">✓</span>
              <span><div class="nhp-opt-t">إرجاع متاح</div><div class="nhp-opt-h">إلغاء الإخفاء / الـ Sold-out</div></span></label>

            <div class="nhp-dur">
              <div class="nhp-sec" style="margin-bottom:6px">٣) المدة</div>
              <div class="nhp-chips">
                <label class="nhp-chip"><input type="radio" name="nhp-dur" value="0" checked>لحد ما أغيّرها</label>
                <label class="nhp-chip"><input type="radio" name="nhp-dur" value="60">ساعة</label>
                <label class="nhp-chip"><input type="radio" name="nhp-dur" value="240">4 ساعات</label>
                <label class="nhp-chip"><input type="radio" name="nhp-dur" value="720">12 ساعة</label>
                <label class="nhp-chip"><input type="radio" name="nhp-dur" value="1440">24 ساعة</label>
              </div>
            </div>

            <div class="nhp-log" id="nhp-log"></div>
            <div class="nhp-actions">
              <button class="nhp-btn nhp-btn--primary" id="nhp-run">تنفيذ (0)</button>
              <button class="nhp-btn nhp-btn--ghost" id="nhp-stop" disabled>إيقاف</button>
            </div>
          </aside>
          <main class="nhp-main">
            <div class="nhp-bar">
              <input class="nhp-search" id="nhp-search" placeholder="ابحث في المنتجات...">
              <label class="nhp-all"><input type="checkbox" id="nhp-all"> تحديد كل المعروض</label>
            </div>
            <div class="nhp-list" id="nhp-list"><span class="nhp-msg">اختار فرع الأول</span></div>
          </main>
        </div>
      </div>`;
    p.addEventListener('mousedown', (e) => { if (e.target === p) p.style.display = 'none'; });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && p.style.display === 'flex') p.style.display = 'none'; });
    document.body.appendChild(p);

    const $ = (s) => p.querySelector(s);
    const logBox = $('#nhp-log');
    const log = (m) => {
      logBox.style.display = 'block';
      logBox.textContent += m + '\n';
      logBox.scrollTop = logBox.scrollHeight;
    };

    let branches = [];
    const menus = {}; // branchId -> groups
    let rowsData = []; // [{group,name,cells:{branchId:{id,mode,ids}}}]

    const list = $('#nhp-list');
    const rows = () => [...list.querySelectorAll('.nhp-row')];
    const visibleRows = () => rows().filter((r) => r.style.display !== 'none');
    const checkedRows = () => rows().filter((r) => r.querySelector('input').checked);
    const selectedBranches = () =>
      [...$('#nhp-branches').querySelectorAll('input:checked')].map((i) => branches.find((b) => b.id === i.value));
    const action = () => p.querySelector('input[name="nhp-action"]:checked').value;
    const duration = () => parseInt(p.querySelector('input[name="nhp-dur"]:checked').value, 10) || 0;

    function updateCount() {
      $('#nhp-run').textContent = `تنفيذ (${checkedRows().length})`;
    }

    function renderBranches() {
      const box = $('#nhp-branches');
      box.textContent = '';
      if (!branches.length) { box.innerHTML = '<span class="nhp-msg" style="padding:0">التاجر ده مالوش فروع، فمفيش منتجات فروع تتخفي.</span>'; return; }
      for (const b of branches) {
        const l = document.createElement('label');
        l.className = 'nhp-chip';
        const c = document.createElement('input');
        c.type = 'checkbox';
        c.value = b.id;
        c.onchange = loadSelected;
        l.append(c, b.name);
        box.appendChild(l);
      }
    }

    function applyFilter() {
      const q = norm($('#nhp-search').value);
      rows().forEach((r) => (r.style.display = !q || r._key.includes(q) ? 'flex' : 'none'));
      list.querySelectorAll('.nhp-head').forEach((h) => {
        h.style.display = h._rows.some((r) => r.style.display !== 'none') ? '' : 'none';
      });
    }

    function render() {
      list.textContent = '';
      const sel = selectedBranches();
      if (!sel.length) {
        list.innerHTML = '<span class="nhp-msg">اختار فرع الأول</span>';
        updateCount();
        return;
      }
      // نجمع المنتجات من كل الفروع المختارة بالاسم + القسم
      const byGroup = new Map();
      for (const b of sel) {
        for (const g of menus[b.id] || []) {
          if (!byGroup.has(g.title)) byGroup.set(g.title, new Map());
          const m = byGroup.get(g.title);
          for (const it of g.items) {
            if (!m.has(it.name)) m.set(it.name, {});
            m.get(it.name)[b.id] = { id: it.id, mode: it.mode, ids: it.ids };
          }
        }
      }
      rowsData = [];
      for (const [title, m] of byGroup) {
        const head = document.createElement('div');
        head.className = 'nhp-head';
        const gl = document.createElement('label');
        const gc = document.createElement('input');
        gc.type = 'checkbox';
        const cnt = document.createElement('span');
        cnt.className = 'nhp-count';
        cnt.textContent = m.size;
        gl.append(gc, title);
        head.append(gl, cnt);
        list.appendChild(head);

        const groupRows = [];
        for (const [name, cells] of m) {
          const row = document.createElement('label');
          row.className = 'nhp-row nhp-card';
          row._data = { group: title, name, cells };
          row._key = norm(name + ' ' + title);
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.onchange = updateCount;
          const nm = document.createElement('span');
          nm.className = 'nhp-card-name';
          nm.textContent = name;
          row.append(cb, nm);

          // badge الحالة
          const modes = sel.map((b) => (cells[b.id] ? cells[b.id].mode : null)).filter(Boolean);
          for (const mode of ['hide', 'sold_out']) {
            const n = modes.filter((x) => x === mode).length;
            if (!n) continue;
            const badge = document.createElement('span');
            badge.className = 'nhp-badge ' + (mode === 'hide' ? 'nhp-badge--hide' : 'nhp-badge--sold');
            badge.textContent = LABEL[mode] + (sel.length > 1 ? ` ${n}/${sel.length}` : '');
            row.appendChild(badge);
          }
          list.appendChild(row);
          groupRows.push(row);
        }
        gc.onchange = () => {
          groupRows.forEach((r) => {
            if (r.style.display !== 'none') r.querySelector('input').checked = gc.checked;
          });
          updateCount();
        };
        head._rows = groupRows;
      }
      $('#nhp-all').checked = false;
      applyFilter();
      updateCount();
    }

    let loadTimer = null;
    function loadSelected(force) {
      clearTimeout(loadTimer);
      loadTimer = setTimeout(async () => {
        const sel = selectedBranches();
        if (!sel.length) return render();
        list.innerHTML = '<span class="nhp-msg">جاري تحميل المنتجات...</span>';
        try {
          await Promise.all(
            sel.map(async (b) => {
              if (force === true || !menus[b.id]) menus[b.id] = await loadBranchMenu(b);
            })
          );
        } catch (e) {
          list.innerHTML = ''; const er = document.createElement('span'); er.className = 'nhp-msg'; er.textContent = 'تعذّر التحميل: ' + e.message; list.appendChild(er);
          return;
        }
        render();
      }, 250);
    }

    async function init() {
      try {
        branches = await loadBranches();
        renderBranches();
      } catch (e) {
        $('#nhp-branches').textContent = 'تعذّر تحميل الفروع: ' + e.message;
      }
    }

    $('#nhp-search').oninput = applyFilter;
    $('#nhp-all').onchange = (e) => {
      visibleRows().forEach((r) => (r.querySelector('input').checked = e.target.checked));
      updateCount();
    };
    $('#nhp-close').onclick = () => (p.style.display = 'none');
    $('#nhp-refresh').onclick = async () => {
      const keep = selectedBranches().map((b) => b.id);
      Object.keys(menus).forEach((k) => delete menus[k]);
      await init();
      $('#nhp-branches').querySelectorAll('input').forEach((i) => (i.checked = keep.includes(i.value)));
      loadSelected(true);
    };

    let stop = false;
    $('#nhp-stop').onclick = () => (stop = true);

    $('#nhp-run').onclick = async () => {
      const act = action();
      const minutes = duration();
      const sel = selectedBranches();
      const chosen = checkedRows().map((r) => r._data);
      logBox.textContent = '';
      if (!sel.length) return log('اختار فرع واحد على الأقل.');
      if (!chosen.length) return log('اختار منتج واحد على الأقل.');
      const msg =
        `${ACTION_LABEL[act]} ${chosen.length} منتج في ${sel.length} فرع؟\n` + sel.map((b) => '• ' + b.name).join('\n');
      if (!confirm(msg)) return;

      stop = false;
      $('#nhp-run').disabled = true;
      $('#nhp-stop').disabled = false;
      let ok = 0, skipped = 0, fail = 0;

      outer: for (const row of chosen) {
        for (const b of sel) {
          if (stop) { log('⏹ اتوقف.'); break outer; }
          const cell = row.cells[b.id];
          if (!cell) { continue; }
          try {
            const r = await applyAction(b.id, cell, act, minutes);
            if (r === 'ok') { ok++; log(`✔ ${row.name}  (${b.name})`); }
            else { skipped++; }
          } catch (e) {
            fail++;
            log(`✖ ${row.name} (${b.name}): ${e.message}`);
          }
          await sleep(120);
        }
      }
      log(`خلص. تم: ${ok} | اتخطّى (بالفعل على الحالة): ${skipped} | فشل: ${fail}`);
      if (ok) log('لو صفحة المنتجات مفتوحة، اعمل Refresh عشان تشوف التغيير.');
      $('#nhp-run').disabled = false;
      $('#nhp-stop').disabled = true;
      loadSelected(true); // تحديث الحالات
    };

    p._open = () => {
      p.style.display = 'flex';
      if (!branches.length) init();
    };
    return p;
  }

  // ---------- الأيقونة العايمة (في كل الصفحات) ----------
  function buildFab() {
    if (!document.body || document.getElementById(FAB_ID)) return;
    const f = document.createElement('button');
    f.id = FAB_ID;
    f.type = 'button';
    f.title = 'التحكم في منتجات الفروع (إخفاء / Sold-out)';
    injectStyle();
    f.innerHTML = eye(22);
    f.onclick = () => {
      const p = buildPanel();
      if (p.style.display === 'flex') p.style.display = 'none';
      else p._open();
    };
    document.body.appendChild(f);
  }

  setInterval(buildFab, 800); // الموقع SPA، فبنتأكد إن الأيقونة موجودة
  buildFab();
})();

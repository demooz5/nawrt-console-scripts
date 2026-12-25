// ==UserScript==
// @name         Nawrt – أسعار حسب نوع الطلب (توصيل / استلام / محلي)
// @namespace    mahmoud.nawrt.tools
// @version      1.1
// @updateURL    https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-order-type-prices.user.js
// @downloadURL  https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-order-type-prices.user.js
// @description  يحدد سعر مختلف عن السعر الأساسي لمنتجات متعددة حسب نوع الطلب (توصيل/استلام/محلي/ع الطاير) والقناة والفرع، من تاب "التسعير" في إعدادات المنتج
// @match        https://console.kattoya.com/*
// @match        https://console.nawrt.com/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  const API_HOST = /(^|\.)nawrt\.com$/.test(location.host) ? 'api.nawrt.com' : 'api.kattoya.com'; // برودكشن أو ستيج
  const API = 'https://' + API_HOST;
  const PANEL_ID = 'nawrt-price-panel';
  const FAB_ID = 'nawrt-price-fab';
  const STYLE_ID = 'npp-style';

  const ORDER_TYPES = [
    { id: 'delivery', name: 'توصيل' },
    { id: 'pickup', name: 'استلام' },
    { id: 'dinein', name: 'محلي' },
    { id: 'drivethru', name: 'ع الطاير' },
  ];

  // ---------- التقاط هيدرز التطبيق + مراقبة طلب حفظ المنتج ----------
  let HDRS = null;
  const updateWaiters = [];
  const origFetch = window.fetch;
  window.fetch = function (input, init) {
    let url = '', method = 'GET';
    try {
      url = typeof input === 'string' ? input : (input && input.url) || '';
      method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
      if (url.indexOf(API_HOST) !== -1) {
        const h = {};
        const src = (init && init.headers) || (input instanceof Request ? input.headers : null);
        if (src instanceof Headers) src.forEach((v, k) => (h[k.toLowerCase()] = v));
        else if (src) Object.keys(src).forEach((k) => (h[k.toLowerCase()] = src[k]));
        if (h['x-authorization-employee-token']) HDRS = h;
      }
    } catch (e) { /* ignore */ }
    const p = origFetch.apply(this, arguments);
    if (method === 'PUT' && /\/menu\/menu-items\/update(\?|$)/.test(url)) {
      p.then(async (r) => {
        let msg = '';
        try { const j = await r.clone().json(); msg = (j && j.message) || ''; } catch (e) { /* no body */ }
        updateWaiters.splice(0).forEach((w) => w({ ok: r.ok, status: r.status, msg }));
      }).catch((e) => updateWaiters.splice(0).forEach((w) => w({ ok: false, status: 0, msg: String(e) })));
    }
    return p;
  };
  const waitUpdate = (ms) =>
    new Promise((res) => {
      const t = setTimeout(() => res({ ok: false, status: 0, msg: 'مفيش رد من الحفظ' }), ms);
      updateWaiters.push((r) => { clearTimeout(t); res(r); });
    });

  async function api(path) {
    if (!HDRS) throw new Error('لسه ما التقطتش بيانات الدخول — اعمل Refresh للصفحة وجرّب تاني');
    const r = await origFetch(API + path, { headers: HDRS });
    let j = null;
    try { j = await r.json(); } catch (e) { /* no body */ }
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return j;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function waitFor(fn, timeout = 8000, step = 100) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      const v = fn();
      if (v) return v;
      await sleep(step);
    }
    return null;
  }
  const norm = (s) =>
    (s || '')
      .replace(/[ً-ْـ]/g, '')
      .replace(/[أإآ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ة/g, 'ه')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  const lname = (n) => (typeof n === 'string' ? n : (n && (n.ar || n.en)) || '');

  // ---------- قراءة البيانات ----------
  async function loadBranches() {
    const j = await api('/api/v1/branch/branches');
    return (j.data || []).map((b) => ({ id: b.id, name: lname(b.name), menu_id: b.menu_id }));
  }
  async function loadChannels() {
    const j = await api('/api/v1/tenant/sales-channels');
    return (j.data || []).filter((c) => c.status !== false).map((c) => ({ id: c.id, name: lname(c.name) }));
  }
  async function loadProducts(branches) {
    const byMenu = new Map();
    branches.forEach((b) => { if (b.menu_id && !byMenu.has(b.menu_id)) byMenu.set(b.menu_id, b); });
    const out = [];
    for (const [menuId, b] of byMenu) {
      const j = await api(`/api/v1/menu/frontend/branch-menu?viewHidden=1&menu_id=${menuId}&branch_id=${b.id}`);
      for (const g of (j.data && j.data.groups) || []) {
        const gt = lname(g.name);
        for (const it of g.items || []) {
          out.push({ id: it.id, name: lname(it.name), group: gt, groupId: it.group_id || g.id, menuId });
        }
      }
    }
    return out;
  }

  // ---------- التحكم في فورم المنتج (بنفس خطوات المستخدم) ----------
  const router = () => {
    const app = document.querySelector('#__nuxt') && document.querySelector('#__nuxt').__vue_app__;
    const r = app && app.config.globalProperties.$router;
    if (!r) throw new Error('مقدرتش أوصل لراوتر الموقع');
    return r;
  };
  const setVal = (el, v) => {
    const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, String(v));
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const priceRows = () => [...document.querySelectorAll('input.cp-price')].map((i) => i.closest('tr')).filter(Boolean);
  const rowSels = (r) => r.querySelectorAll('select.cp-select');
  const ALL_BRANCH = 'كل الفروع';
  const ALL_TYPES = 'كل أنواع الطلبات';

  async function openProduct(prod, acceptNames) {
    const url = `/menus/${prod.menuId}/groups/${prod.groupId}/products/${prod.id}/edit`;
    if (location.pathname !== url) await router().push(url);
    // أمان: ما نحفظش غير لما اسم المنتج المفتوح يتطابق (عشان ما نكتبش على منتج غلط)
    const ok = await waitFor(
      () =>
        location.pathname === url &&
        document.querySelector('button.pf-tab') &&
        [...document.querySelectorAll('input,textarea')].some((i) => acceptNames.includes(norm(i.value))),
      15000
    );
    if (!ok) throw new Error('صفحة المنتج ما حمّلتش أو الاسم ما اتطابقش');
    await sleep(400);
    const tab = [...document.querySelectorAll('button.pf-tab')].find((b) => b.textContent.trim() === 'التسعير');
    if (!tab) throw new Error('تاب التسعير مش موجود');
    tab.click();
    if (!(await waitFor(() => [...document.querySelectorAll('button')].some((b) => b.textContent.includes('إضافة سعر')), 6000)))
      throw new Error('قسم أسعار القنوات ما ظهرش');
    await sleep(200);
  }

  function readBase() {
    const el = [...document.querySelectorAll('input[type=number]')].find((i) => i.offsetParent && !i.classList.contains('cp-price'));
    const v = el ? parseFloat(el.value) : NaN;
    if (!(v >= 0)) throw new Error('مقدرتش أقرأ السعر الأساسي');
    return v;
  }

  function findRow(channelId, branchVal, typeVal) {
    return priceRows().find((r) => {
      const s = rowSels(r);
      return s[0].value === channelId && s[1].value === branchVal && s[2].value === typeVal;
    });
  }

  function calcPrice(base, cfg) {
    let p;
    if (cfg.mode === 'fixed') p = cfg.value;
    else if (cfg.mode === 'pct') p = base * (1 + cfg.value / 100);
    else p = base + cfg.value; // add
    return Math.max(0, Math.round(p * 100) / 100);
  }

  async function processProduct(prod, cfg) {
    // أسماء المنتج المقبولة (عربي/إنجليزي) للتأكد إننا على المنتج الصح
    const d = ((await api('/api/v1/menu/menu-items/' + prod.id)).data) || {};
    const names = new Set([norm(prod.name)]);
    if (d.names && typeof d.names === 'object') Object.values(d.names).forEach((n) => n && names.add(norm(String(n))));
    if (typeof d.name === 'string') names.add(norm(d.name));
    await openProduct(prod, [...names]);

    const base = readBase();
    const branchVal = cfg.branchId || ALL_BRANCH;
    let changed = 0;

    for (const ch of cfg.channels) {
      for (const ot of cfg.orderTypes) {
        const existing = findRow(ch.id, branchVal, ot.id);
        if (cfg.mode === 'remove') {
          if (existing) {
            const del = existing.querySelector('button[title="حذف"]');
            if (del) { del.click(); await sleep(200); changed++; }
          }
          continue;
        }
        const price = calcPrice(base, cfg).toFixed(2);
        if (existing) {
          const inp = existing.querySelector('input.cp-price');
          if (parseFloat(inp.value) !== parseFloat(price)) { setVal(inp, price); changed++; }
          continue;
        }
        const n = priceRows().length;
        [...document.querySelectorAll('button')].find((b) => b.textContent.includes('إضافة سعر')).click();
        if (!(await waitFor(() => priceRows().length > n, 4000))) throw new Error('صف السعر ما اتضافش');
        const row = priceRows()[priceRows().length - 1];
        const sels = rowSels(row);
        setVal(sels[0], ch.id);
        setVal(sels[1], branchVal);
        setVal(sels[2], ot.id);
        if (sels[0].value !== ch.id || sels[1].value !== branchVal || sels[2].value !== ot.id)
          throw new Error('القناة/الفرع/نوع الطلب مش متاحين في فورم المنتج');
        setVal(row.querySelector('input.cp-price'), price);
        changed++;
      }
    }
    if (!changed) return { changed: 0, base };

    const waiter = waitUpdate(20000);
    const save = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'حفظ' && !b.disabled);
    if (!save) throw new Error('زر الحفظ مش متاح');
    save.click();
    const res = await waiter;
    if (!res.ok) throw new Error(`الحفظ فشل (${res.status}) ${res.msg}`);
    await sleep(700);
    return { changed, base };
  }

  // ---------- الواجهة (هوية نورت) ----------
  const EYE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="{S}" height="{S}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/></svg>';
  const icon = (n) => EYE_SVG.replace(/\{S\}/g, n);

  function injectStyle() {
    if (document.getElementById(STYLE_ID) || !document.head) return;
    const st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = `
#${FAB_ID}{position:fixed;left:16px;bottom:72px;z-index:99998;width:46px;height:46px;border-radius:50%;border:0;padding:0;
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

#${PANEL_ID} .nhp-val{width:100%;padding:9px 12px;border-radius:10px;border:1px solid var(--input_border,#e0dfe2);background:#fff;color:#0f172a;font-size:15px;font-weight:600;outline:none}
#${PANEL_ID} .nhp-val:focus{border-color:var(--primary_color,#b42025);box-shadow:0 0 0 3px rgba(var(--primary_color_rgb,180,32,37),.12)}
#${PANEL_ID} .nhp-hint{font-size:11px;color:#64748b;line-height:1.5}
#${PANEL_ID}:has(input[name=nhp-mode][value=remove]:checked) .nhp-valbox{display:none}
#${PANEL_ID} .nhp-opt--remove{--c:100,116,139;--ct:71,85,105}
#${PANEL_ID} .nhp-actions{position:sticky;bottom:-16px;margin-top:auto;padding:10px 0 4px;background:var(--subtle_bg,#f5f5f9)}
`;
    document.head.appendChild(st);
  }

  const MODE_LABEL = { fixed: 'سعر ثابت', pct: 'زيادة/خصم %', add: 'زيادة/خصم مبلغ', remove: 'حذف السعر المخصص' };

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
          <div class="nhp-top-icon">${icon(20)}</div>
          <div>
            <div class="nhp-eyebrow">إعدادات المنتج · التسعير</div>
            <div class="nhp-title">أسعار حسب نوع الطلب</div>
          </div>
          <div class="nhp-x">
            <button class="nhp-icon-btn" id="nhp-refresh" title="تحديث">⟳</button>
            <button class="nhp-icon-btn" id="nhp-close" title="إغلاق (Esc)">✕</button>
          </div>
        </div>
        <div class="nhp-body">
          <aside class="nhp-side">
            <div class="nhp-sec">١) نوع الطلب</div>
            <div class="nhp-chips" id="nhp-types"></div>

            <div class="nhp-sec">٢) القنوات</div>
            <div class="nhp-chips" id="nhp-channels"><span class="nhp-hint">جاري التحميل...</span></div>

            <div class="nhp-sec">٣) الفرع</div>
            <div class="nhp-chips" id="nhp-branches"><span class="nhp-hint">جاري التحميل...</span></div>

            <div class="nhp-sec">٤) السعر</div>
            <label class="nhp-opt"><input type="radio" name="nhp-mode" value="fixed" checked>
              <span class="nhp-opt-ic">=</span><span><div class="nhp-opt-t">سعر ثابت</div><div class="nhp-opt-h">نفس السعر لكل المنتجات المحددة</div></span></label>
            <label class="nhp-opt"><input type="radio" name="nhp-mode" value="pct">
              <span class="nhp-opt-ic">%</span><span><div class="nhp-opt-t">نسبة من السعر الأساسي</div><div class="nhp-opt-h">زيادة (+10) أو خصم (-10) على سعر كل منتج</div></span></label>
            <label class="nhp-opt"><input type="radio" name="nhp-mode" value="add">
              <span class="nhp-opt-ic">±</span><span><div class="nhp-opt-t">مبلغ على السعر الأساسي</div><div class="nhp-opt-h">زيادة (+5) أو خصم (-5) بالجنيه</div></span></label>
            <label class="nhp-opt nhp-opt--remove"><input type="radio" name="nhp-mode" value="remove">
              <span class="nhp-opt-ic">✕</span><span><div class="nhp-opt-t">حذف السعر المخصص</div><div class="nhp-opt-h">يرجّع السعر الأساسي للاختيارات دي</div></span></label>
            <div class="nhp-valbox"><input class="nhp-val" id="nhp-val" type="number" step="any" placeholder="القيمة"></div>

            <div class="nhp-log" id="nhp-log"></div>
            <div class="nhp-actions">
              <button class="nhp-btn nhp-btn--primary" id="nhp-run">تنفيذ (0)</button>
              <button class="nhp-btn nhp-btn--ghost" id="nhp-stop" disabled>إيقاف</button>
            </div>
            <div class="nhp-hint">تغييرات الأسعار بتنتظر موافقة إدارة نورت قبل ما تتنشر.</div>
          </aside>
          <main class="nhp-main">
            <div class="nhp-bar">
              <input class="nhp-search" id="nhp-search" placeholder="ابحث في المنتجات...">
              <label class="nhp-all"><input type="checkbox" id="nhp-all"> تحديد كل المعروض</label>
            </div>
            <div class="nhp-list" id="nhp-list"><span class="nhp-msg">جاري تحميل المنتجات...</span></div>
          </main>
        </div>
      </div>`;
    p.addEventListener('mousedown', (e) => { if (e.target === p && !running) p.style.display = 'none'; });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && p.style.display === 'flex' && !running) p.style.display = 'none'; });
    document.body.appendChild(p);

    const $ = (s) => p.querySelector(s);
    const logBox = $('#nhp-log');
    const log = (m) => { logBox.style.display = 'block'; logBox.textContent += m + '\n'; logBox.scrollTop = logBox.scrollHeight; };
    const list = $('#nhp-list');
    const rows = () => [...list.querySelectorAll('.nhp-row')];
    const checkedRows = () => rows().filter((r) => r.querySelector('input').checked);
    const updateCount = () => { $('#nhp-run').textContent = `تنفيذ (${checkedRows().length})`; };

    let branches = [], channels = [], products = [], running = false, stop = false;

    // أنواع الطلب (اختيار متعدد)
    const typesBox = $('#nhp-types');
    ORDER_TYPES.forEach((t) => {
      const l = document.createElement('label');
      l.className = 'nhp-chip';
      const c = document.createElement('input');
      c.type = 'checkbox'; c.value = t.id;
      l.append(c, t.name);
      typesBox.appendChild(l);
    });

    function renderChips(box, items, type, name, withAll) {
      box.textContent = '';
      if (withAll) {
        const l = document.createElement('label');
        l.className = 'nhp-chip';
        const c = document.createElement('input');
        c.type = 'radio'; c.name = name; c.value = ''; c.checked = true;
        l.append(c, 'كل الفروع');
        box.appendChild(l);
      }
      items.forEach((it) => {
        const l = document.createElement('label');
        l.className = 'nhp-chip';
        const c = document.createElement('input');
        c.type = type; c.value = it.id;
        if (type === 'radio') c.name = name;
        if (type === 'checkbox') c.checked = true; // كل القنوات مختارة افتراضياً
        l.append(c, it.name);
        box.appendChild(l);
      });
    }

    function renderProducts() {
      list.textContent = '';
      if (!products.length) { list.innerHTML = '<span class="nhp-msg">مفيش منتجات</span>'; return; }
      const byGroup = new Map();
      products.forEach((pr) => {
        const k = pr.menuId + '|' + pr.group;
        if (!byGroup.has(k)) byGroup.set(k, { title: pr.group, items: [] });
        byGroup.get(k).items.push(pr);
      });
      for (const g of byGroup.values()) {
        const head = document.createElement('div');
        head.className = 'nhp-head';
        const gl = document.createElement('label');
        const gc = document.createElement('input');
        gc.type = 'checkbox';
        const cnt = document.createElement('span');
        cnt.className = 'nhp-count'; cnt.textContent = g.items.length;
        gl.append(gc, g.title);
        head.append(gl, cnt);
        list.appendChild(head);
        const groupRows = [];
        for (const pr of g.items) {
          const row = document.createElement('label');
          row.className = 'nhp-row nhp-card';
          row._prod = pr;
          row._key = norm(pr.name + ' ' + pr.group);
          const cb = document.createElement('input');
          cb.type = 'checkbox'; cb.onchange = updateCount;
          const nm = document.createElement('span');
          nm.className = 'nhp-card-name'; nm.textContent = pr.name;
          row.append(cb, nm);
          list.appendChild(row);
          groupRows.push(row);
        }
        gc.onchange = () => {
          groupRows.forEach((r) => { if (r.style.display !== 'none') r.querySelector('input').checked = gc.checked; });
          updateCount();
        };
        head._rows = groupRows;
      }
      applyFilter();
      updateCount();
    }

    function applyFilter() {
      const q = norm($('#nhp-search').value);
      rows().forEach((r) => (r.style.display = !q || r._key.includes(q) ? 'flex' : 'none'));
      list.querySelectorAll('.nhp-head').forEach((h) => {
        h.style.display = h._rows.some((r) => r.style.display !== 'none') ? '' : 'none';
      });
    }

    async function init() {
      try {
        [branches, channels] = await Promise.all([loadBranches(), loadChannels()]);
        renderChips($('#nhp-channels'), channels, 'checkbox', 'nhp-ch', false);
        renderChips($('#nhp-branches'), branches, 'radio', 'nhp-br', true);
        products = await loadProducts(branches);
        renderProducts();
      } catch (e) {
        list.innerHTML = '';
        const er = document.createElement('span');
        er.className = 'nhp-msg'; er.textContent = 'تعذّر التحميل: ' + e.message;
        list.appendChild(er);
      }
    }

    $('#nhp-search').oninput = applyFilter;
    $('#nhp-all').onchange = (e) => {
      rows().filter((r) => r.style.display !== 'none').forEach((r) => (r.querySelector('input').checked = e.target.checked));
      updateCount();
    };
    $('#nhp-close').onclick = () => { if (!running) p.style.display = 'none'; };
    $('#nhp-refresh').onclick = () => { if (!running) { list.innerHTML = '<span class="nhp-msg">جاري تحميل المنتجات...</span>'; init(); } };
    $('#nhp-stop').onclick = () => (stop = true);

    $('#nhp-run').onclick = async () => {
      const mode = p.querySelector('input[name="nhp-mode"]:checked').value;
      const value = parseFloat($('#nhp-val').value);
      const orderTypes = ORDER_TYPES.filter((t) => typesBox.querySelector(`input[value="${t.id}"]`).checked);
      const chs = channels.filter((c) => $('#nhp-channels').querySelector(`input[value="${c.id}"]`).checked);
      const branchId = ($('#nhp-branches').querySelector('input:checked') || {}).value || '';
      const branchName = branchId ? (branches.find((b) => b.id === branchId) || {}).name : 'كل الفروع';
      const chosen = checkedRows().map((r) => r._prod);
      logBox.textContent = '';
      if (!orderTypes.length) return log('اختار نوع طلب واحد على الأقل.');
      if (!chs.length) return log('اختار قناة واحدة على الأقل.');
      if (!chosen.length) return log('اختار منتج واحد على الأقل.');
      if (mode === 'fixed' && !(value >= 0)) return log('اكتب السعر (رقم صفر أو أكبر).');
      if ((mode === 'pct' || mode === 'add') && !isFinite(value)) return log('اكتب القيمة (رقم، سالب للخصم).');

      const cfg = { mode, value, orderTypes, channels: chs, branchId };
      const desc =
        mode === 'fixed' ? `سعر ثابت ${value}` : mode === 'pct' ? `${value > 0 ? '+' : ''}${value}% على الأساسي` : mode === 'add' ? `${value > 0 ? '+' : ''}${value} جنيه على الأساسي` : 'حذف السعر المخصص';
      const msg = `${MODE_LABEL[mode]}: ${desc}\nأنواع الطلب: ${orderTypes.map((t) => t.name).join('، ')}\nالقنوات: ${chs.map((c) => c.name).join('، ')}\nالفرع: ${branchName}\nعلى ${chosen.length} منتج؟\n\n(هيفتح صفحة كل منتج ويحفظه — متقفلش الصفحة لحد ما يخلص)`;
      if (!confirm(msg)) return;

      running = true; stop = false;
      $('#nhp-run').disabled = true; $('#nhp-stop').disabled = false;
      let ok = 0, same = 0, fail = 0, i = 0;
      for (const pr of chosen) {
        if (stop) { log('⏹ اتوقف.'); break; }
        i++;
        try {
          const r = await processProduct(pr, cfg);
          if (r.changed) { ok++; log(`✔ ${pr.name}  (${i}/${chosen.length})`); }
          else { same++; log(`– ${pr.name}: مفيش تغيير مطلوب`); }
        } catch (e) {
          fail++; log(`✖ ${pr.name}: ${e.message}`);
        }
      }
      log(`خلص. اتحفظ: ${ok} | من غير تغيير: ${same} | فشل: ${fail}`);
      running = false;
      $('#nhp-run').disabled = false; $('#nhp-stop').disabled = true;
    };

    p._open = () => { p.style.display = 'flex'; if (!products.length) init(); };
    return p;
  }

  function buildFab() {
    if (!document.body || document.getElementById(FAB_ID)) return;
    const f = document.createElement('button');
    f.id = FAB_ID; f.type = 'button';
    f.title = 'أسعار حسب نوع الطلب';
    injectStyle();
    f.innerHTML = icon(22);
    f.onclick = () => {
      const p = buildPanel();
      if (p.style.display === 'flex') p.style.display = 'none';
      else p._open();
    };
    document.body.appendChild(f);
  }
  setInterval(buildFab, 800);
  buildFab();
})();

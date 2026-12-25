// ==UserScript==
// @name         Nawrt – زونات المدن (الأدمن)
// @namespace    nawrt-zones
// @version      4.3
// @updateURL    https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-zones.user.js
// @downloadURL  https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-zones.user.js
// @description  الأدمن بس: رسم زونات من GeoJSON/جدول، تعديل/نسخ/حذف زونات المدن، وإضافة زونات لتاجر (Allowed zones) من شيت — ستيج وبرودكشن
// @match        https://admin-area.kattoya.com/*
// @match        https://admin-area.nawrt.com/*
// @grant        none
// @run-at       document-start
// ==/UserScript==

(function () {
  'use strict';
  // ===== بيشتغل على الستيج (kattoya) والبرودكشن (nawrt) — كل واحد بالـAPI بتاعه =====
  const HOST = location.host;
  const isAdmin = HOST === 'admin-area.kattoya.com' || HOST === 'admin-area.nawrt.com';
  const isConsole = false; // أسعار وتفعيل الزونات في الفروع بقت في سكريبت «زونات التوصيل في الفرع» بس
  const IS_PROD = /(^|\.)nawrt\.com$/.test(HOST);
  console.log('[Nawrt Zone Tools] v4.3 loaded on', HOST, IS_PROD ? '(PRODUCTION)' : '(staging)');
  if (!isAdmin) return;

  // ---------- التقاط هيدرز الدخول من طلبات الأدمن نفسه (لقائمة المدن) ----------
  const API_HOST = IS_PROD ? 'api.nawrt.com' : 'api.kattoya.com';
  const API = 'https://' + API_HOST;
  let HDRS = null;
  const _fetch = window.fetch;
  {
    window.fetch = function (input, init) {
      try {
        const url = typeof input === 'string' ? input : (input && input.url) || '';
        if (url.indexOf(API_HOST) !== -1) {
          const src = (init && init.headers) || (input instanceof Request ? input.headers : null);
          const h = {};
          if (src instanceof Headers) src.forEach((v, k) => (h[k.toLowerCase()] = v));
          else if (src) Object.keys(src).forEach((k) => (h[k.toLowerCase()] = src[k]));
          if (h['x-authorization-employee-token']) HDRS = h;
        }
      } catch (e) { /* ignore */ }
      return _fetch.apply(this, arguments);
    };
  }
  let CITIES = null; // [{id, ar, en, count}]
  async function loadCities() {
    if (CITIES) return CITIES;
    const t0 = Date.now();
    while (!HDRS && Date.now() - t0 < 6000) await new Promise((r) => setTimeout(r, 150));
    if (!HDRS) throw new Error('لسه ما التقطتش بيانات الدخول — اعمل Refresh للصفحة وجرّب تاني');
    const all = [];
    for (let page = 1; page <= 20; page++) {
      const r = await _fetch(`${API}/api/v1/branch/op/cities?page=${page}&per_page=100`, { headers: HDRS });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      (j.data || []).forEach((c) => all.push({ id: c.id, ar: (c.names && c.names.ar) || c.name || '', en: (c.names && c.names.en) || c.name || '', count: c.areasCount || 0 }));
      if (!j.meta || page >= (j.meta.last_page || 1)) break;
    }
    CITIES = all.sort((a, b) => a.ar.localeCompare(b.ar, 'ar'));
    return CITIES;
  }

  const PANEL_ID = 'nawrt-zonetools-panel';
  const FAB_ID = 'nawrt-zonetools-fab';
  const STYLE_ID = 'nzt2-style';

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitFor = async (fn, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = fn(); if (v) return v; await sleep(150); } return null; };
  const setVal = (el, v) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, String(v));
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const norm = (s) => (s || '').replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim().toLowerCase();

  // ---------- قراءة الإدخال: JSON أو لصق من الشيت (أعمدة مفصولة بتاب أو | أو ,) ----------
  function parseRows(text) {
    const t = (text || '').trim();
    if (!t) return [];
    if (t[0] === '[' || t[0] === '{') {
      const j = JSON.parse(t);
      return Array.isArray(j) ? j : (j.list || []);
    }
    return t.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => l.split(/\t|\s*\|\s*/).map((x) => x.trim()));
  }

  // ======================================================
  // 1) ADMIN: رسم/حذف/نسخ زونات — بنكلم نفس الـAPI اللي صفحة «Add Area» بتستخدمه
  // ======================================================
  async function api(path, method, body) {
    const t0 = Date.now();
    while (!HDRS && Date.now() - t0 < 6000) await sleep(150);
    if (!HDRS) throw new Error('لسه ما التقطتش بيانات الدخول — اعمل Refresh للصفحة');
    const headers = Object.assign({}, HDRS);
    if (body) headers['content-type'] = 'application/json';
    const r = await _fetch(API + path, { method: method || 'GET', headers, body: body ? JSON.stringify(body) : undefined });
    let j = null;
    try { j = await r.json(); } catch (e) { /* no body */ }
    if (!r.ok) {
      let m = j && (j.detail || j.message || j.error);
      if (j && j.errors && typeof j.errors === 'object') m = Object.values(j.errors).flat().join(' · ') || m;
      throw new Error(m ? String(m) : 'HTTP ' + r.status);
    }
    return j;
  }

  // مربع حوالين نقطة — km = طول الضلع
  function squareRing(lat, lon, km) {
    const h = km / 2, dl = h / 111.32, dn = h / (111.32 * Math.cos((lat * Math.PI) / 180));
    return [[lat - dl, lon - dn], [lat - dl, lon + dn], [lat + dl, lon + dn], [lat + dl, lon - dn]];
  }

  // z = {ar, en, city, ring:[[lat,lon],...]} — بيرجّع 'ok' أو سبب الفشل
  async function createZone(z) {
    const { ar, en, city, ring } = z;
    if (!ar || !en || !city || !ring || ring.length < 3) return 'بيانات ناقصة';
    try {
      await api('/api/v1/branch/op/areas/create', 'POST', {
        city_id: city, name: { ar: String(ar).trim(), en: String(en).trim() },
        polygon_color: z.color || '#FF0000', activate_map: true,
        polygon: ring.map(([la, lo]) => [+(+la).toFixed(7), +(+lo).toFixed(7)]),
      });
      return 'ok';
    } catch (e) { return e.message; }
  }
  // زونات مدينة — الـAPI بيرجّع المضلع GeoJSON [lng,lat] فبنقلبه [lat,lng]
  async function loadAreas(cityId) {
    const j = await api(`/api/v1/branch/op/cities/${cityId}?areas=1`);
    const d = (j && j.data) || {};
    return (d.areas || []).map((a) => {
      const raw = (a.polygon && a.polygon.coordinates && a.polygon.coordinates[0]) || [];
      const ring = raw.map(([lng, lat]) => [lat, lng]);
      if (ring.length > 1) { const f = ring[0], l = ring[ring.length - 1]; if (f[0] === l[0] && f[1] === l[1]) ring.pop(); }
      const ar = (a.names && a.names.ar) || a.name || '', en = (a.names && a.names.en) || a.name || '';
      return { id: a.id, ar, en, nar: ar, nen: en, color: a.polygon_color, map: !!a.activate_map || ring.length >= 3, ring };
    }).sort((x, y) => x.ar.localeCompare(y.ar, 'ar', { numeric: true }));
  }
  const deleteArea = (id) => api('/api/v1/branch/op/areas/delete/' + id, 'DELETE');
  // تعديل اسم زون موجودة — نفس الطلب اللي صفحة «Edit Area» بتبعته، والشكل بيتبعت زي ما هو عشان ما يتغيرش
  const updateArea = (a, cityId) => api('/api/v1/branch/op/areas/update', 'PUT', {
    id: a.id, city_id: cityId, name: { ar: a.nar.trim(), en: a.nen.trim() }, polygon_color: a.color || '#FF0000',
    activate_map: a.map && a.ring.length >= 3, polygon: a.map && a.ring.length >= 3 ? a.ring : null,
  });

  // ---------- GeoJSON ----------
  function geoFeatures(text) {
    const g = JSON.parse(text);
    const fs = g.type === 'FeatureCollection' ? g.features : g.type === 'Feature' ? [g] : Array.isArray(g) ? g : [{ type: 'Feature', geometry: g, properties: {} }];
    return (fs || []).filter((f) => f && f.geometry);
  }
  const ringArea = (r) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]); return Math.abs(a / 2); };
  // بيرجّع المضلع الخارجي [[lat,lon],...] (لو MultiPolygon بياخد الأكبر) أو null لو نقطة
  function outerRing(geom) {
    let ring = null;
    if (geom.type === 'Polygon') ring = geom.coordinates[0];
    else if (geom.type === 'MultiPolygon') ring = geom.coordinates.map((p) => p[0]).sort((x, y) => ringArea(y) - ringArea(x))[0];
    if (!ring) return null;
    const out = ring.map(([lon, lat]) => [lat, lon]);
    const f = out[0], l = out[out.length - 1];
    if (out.length > 1 && f[0] === l[0] && f[1] === l[1]) out.pop();
    return out;
  }
  function geomCenter(geom) {
    if (geom.type === 'Point') return [geom.coordinates[1], geom.coordinates[0]];
    const r = outerRing(geom); if (!r || !r.length) return null;
    let a = 90, b = -90, c = 180, d = -180;
    r.forEach(([la, lo]) => { a = Math.min(a, la); b = Math.max(b, la); c = Math.min(c, lo); d = Math.max(d, lo); });
    return [(a + b) / 2, (c + d) / 2];
  }

  // ======================================================
  // 2) CONSOLE: تفعيل وتسعير زونات في فرع — نفس منطق النسخة الأولى
  // ======================================================
  const zoneRows = () => {
    const out = [];
    for (const e of [...document.querySelectorAll('*')].filter((x) => x.children.length === 0)) {
      const nx = e.nextElementSibling;
      if (nx && /^\(.+\)$/.test(nx.textContent.trim())) {
        let c = e; for (let i = 0; i < 8; i++) { c = c.parentElement; if (c.querySelectorAll('input').length >= 3) break; }
        out.push({ name: e.textContent.trim(), city: nx.textContent.trim().slice(1, -1), el: c });
      }
    }
    return out;
  };

  // ---------- الواجهة (هوية نورت) ----------
  const ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="{S}" height="{S}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M9 3 3 6v15l6-3 6 3 6-3V3l-6 3-6-3z"/><path d="M9 3v15"/><path d="M15 6v15"/></svg>';
  const icon = (n) => ICON.replace(/\{S\}/g, n);

  function injectStyle() {
    if (document.getElementById(STYLE_ID) || !document.head) return;
    const P = '#' + PANEL_ID;
    const st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = `
#${FAB_ID}{position:fixed;top:14px;left:calc(50% - 19px);z-index:99998;width:38px;height:38px;border-radius:12px;border:0;padding:0;
  display:flex;align-items:center;justify-content:center;cursor:pointer;color:#fff;touch-action:none;user-select:none;
  background:var(--primary_color,#b42025);box-shadow:0 3px 10px rgba(var(--primary_color_rgb,180,32,37),.35);transition:background .15s,box-shadow .15s}
#${FAB_ID}:hover{background:var(--primary_color_hover,#8f181c)}
#${FAB_ID}.is-drag{cursor:grabbing;box-shadow:0 8px 24px rgba(15,23,42,.35);transition:none}

${P}{position:fixed;inset:0;z-index:99999;display:none;align-items:center;justify-content:center;background:rgba(0,0,0,.5);
  font-family:"IBM Plex Sans Arabic",sans-serif;font-size:14px;color:var(--text_body,#5e5873);direction:rtl}
${P} *{box-sizing:border-box;font-family:inherit}
${P} .nhp-box{width:min(1080px,94vw);height:min(84vh,780px);background:#fff;border-radius:16px;
  box-shadow:0 20px 60px rgba(15,23,42,.35);display:flex;flex-direction:column;overflow:hidden}
${P} .nhp-top{display:flex;align-items:center;gap:12px;padding:16px 20px;border-bottom:1px solid #eef0f4}
${P} .nhp-top-icon{width:40px;height:40px;border-radius:12px;display:flex;align-items:center;justify-content:center;
  background:rgba(var(--primary_color_rgb,180,32,37),.1);color:var(--primary_color,#b42025);flex:none}
${P} .nhp-eyebrow{font-size:10px;font-weight:700;letter-spacing:.6px;color:#94a3b8}
${P} .nhp-title{font-size:16px;font-weight:700;color:#0f172a;line-height:1.3}
${P} .nhp-x{margin-inline-start:auto;display:flex;gap:4px}
${P} .nhp-icon-btn{width:34px;height:34px;border:0;border-radius:10px;background:transparent;color:#64748b;font-size:17px;cursor:pointer}
${P} .nhp-icon-btn:hover{background:#f1f5f9;color:#0f172a}
${P} .nhp-body{flex:1;min-height:0;display:flex}
${P} .nhp-side{width:330px;flex:none;display:flex;flex-direction:column;gap:8px;padding:16px 20px;background:var(--subtle_bg,#f5f5f9);
  border-inline-end:1px solid #eef0f4;overflow:auto}
${P} .nhp-main{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;padding:16px 20px;gap:10px}
${P} .nhp-sec{font-size:11px;font-weight:700;letter-spacing:.5px;color:#475569;margin-top:6px}
${P} .nhp-sec:first-child{margin-top:0}
${P} .nhp-val{width:100%;padding:9px 12px;border-radius:10px;border:1px solid var(--input_border,#e0dfe2);background:#fff;color:#0f172a;font-size:14px;font-weight:600;outline:none}
${P} .nhp-val:focus{border-color:var(--primary_color,#b42025);box-shadow:0 0 0 3px rgba(var(--primary_color_rgb,180,32,37),.12)}
${P} textarea.nhp-val{flex:none;height:190px;resize:vertical;direction:ltr;text-align:left;font-family:ui-monospace,Consolas,monospace;font-size:12px;font-weight:500;line-height:1.6}
${P} .nhp-hint{font-size:11px;color:#64748b;line-height:1.6}
${P} .nhp-hint code{direction:ltr;unicode-bidi:embed;background:#e2e8f0;border-radius:4px;padding:0 4px;font-size:11px}
${P} .nhp-btn{border:0;border-radius:10px;padding:10px 20px;font-size:14px;font-weight:600;cursor:pointer;transition:background .15s;white-space:nowrap}
${P} .nhp-btn--primary{background:var(--primary_color,#b42025);color:#fff;flex:1}
${P} .nhp-btn--primary:hover:not(:disabled){background:var(--primary_color_hover,#8f181c)}
${P} .nhp-btn--ghost{background:#e2e8f0;color:#475569}
${P} .nhp-btn--ghost:hover:not(:disabled){background:#cbd5e1}
${P} .nhp-btn--sm{padding:6px 12px;font-size:12px;flex:none}
${P} .nhp-btn:disabled{opacity:.5;cursor:not-allowed}
${P} .nhp-actions{display:flex;gap:8px;margin-top:auto;padding-top:8px}
${P} .nhp-log{display:none;max-height:160px;min-height:50px;overflow:auto;background:#fff;border:1px solid #e2e8f0;border-radius:10px;
  padding:8px 10px;white-space:pre-wrap;font-size:12px;color:#475569;flex:none}
${P} .nhp-warn{padding:10px 12px;border-radius:10px;background:rgba(245,158,11,.12);color:#b45309;font-size:12px;font-weight:600}

${P} .nhp-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
${P} .nhp-count{font-size:11px;font-weight:600;padding:2px 8px;border-radius:999px;background:#f1f5f9;color:#64748b}
${P} .nzz-list{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:6px;padding:2px}
${P} .nzz-msg{color:#94a3b8;padding:12px 4px}
${P} .nzz-row{display:grid;gap:10px;align-items:center;padding:10px 12px;border-radius:12px;background:#fff;border:1px solid var(--border_color,#eae8ed)}
${P} .nzz-row--console{grid-template-columns:28px 1.6fr 90px auto}
${P} .nzz-n{font-size:11px;font-weight:700;color:#94a3b8;text-align:center}
${P} .nzz-name{font-size:14px;font-weight:600;color:var(--text_primary,#2f3349);line-height:1.4;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
${P} .nzz-sub{font-size:11px;color:#64748b;direction:ltr;text-align:right;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
${P} .nzz-price{font-size:14px;font-weight:700;color:#0f172a;text-align:center}
${P} .nhp-badge{flex:none;justify-self:end;font-size:11px;font-weight:600;padding:2px 10px;border-radius:999px;white-space:nowrap}
${P} .nhp-badge--wait{background:#f1f5f9;color:#64748b}
${P} .nhp-badge--ok{background:rgba(22,163,74,.12);color:#15803d}
${P} .nhp-badge--bad{background:rgba(220,38,38,.12);color:#b91c1c}
${P} .nhp-badge--mid{background:rgba(245,158,11,.14);color:#b45309}
${P} .nhp-badge--run{background:rgba(var(--primary_color_rgb,180,32,37),.1);color:var(--primary_color,#b42025)}
${P} .nhp-chips{display:flex;flex-wrap:wrap;gap:6px}
${P} .nhp-chip{position:relative;display:inline-flex;align-items:center;padding:6px 14px;border-radius:999px;cursor:pointer;
  background:#fff;border:1px solid var(--input_border,#e0dfe2);color:#475569;font-size:13px;font-weight:500;user-select:none;transition:all .12s}
${P} .nhp-chip input{position:absolute;opacity:0;pointer-events:none}
${P} .nhp-chip:hover{border-color:var(--primary_color,#b42025)}
${P} .nhp-chip:has(input:checked){background:var(--primary_color,#b42025);border-color:var(--primary_color,#b42025);color:#fff}
${P} .nhp-side > *,${P} .nzz-geo > *{flex-shrink:0}
${P} select.nzz-city-list{padding:4px;font-weight:500;height:180px;flex:none}
${P} select.nzz-city-list option{padding:6px 8px;border-radius:6px}
${P} select.nzz-city-list option:checked{background:var(--primary_color,#b42025) linear-gradient(0deg,var(--primary_color,#b42025),var(--primary_color,#b42025));color:#fff}
${P} .nzz-lbl{display:flex;flex-direction:column;gap:4px;font-size:11px;font-weight:600;color:#64748b}
${P} select.nhp-val{padding:8px 10px}
${P} .nzz-km{display:flex;align-items:center;gap:8px}${P} .nzz-km .nhp-val{width:90px}
${P} .nzz-geo{display:flex;flex-direction:column;gap:8px}
${P}:has(input[name=nzz-src][value=tbl]:checked) .nzz-geo{display:none}
${P}:has(input[name=nzz-src][value=geo]:checked) .nzz-tbl{display:none}
${P}:has(input[name=nzz-shape][value=orig]:checked) .nzz-km{display:none}
${P} .nzt-tabs{display:flex;gap:4px;background:#f1f5f9;padding:4px;border-radius:12px;margin-inline-start:16px}
${P} .nzt-tab{position:relative;padding:7px 16px;border-radius:9px;cursor:pointer;font-size:13px;font-weight:700;color:#64748b;user-select:none}
${P} .nzt-tab input{position:absolute;opacity:0;pointer-events:none}
${P} .nzt-tab:has(input:checked){background:#fff;color:var(--primary_color,#b42025);box-shadow:0 1px 3px rgba(15,23,42,.12)}
${P}:has(input[name=nzz-tab][value=draw]:checked) .nzz-t--city,
${P}:has(input[name=nzz-tab][value=draw]:checked) .nzz-t--tenant,
${P}:has(input[name=nzz-tab][value=city]:checked) .nzz-t--draw,
${P}:has(input[name=nzz-tab][value=city]:checked) .nzz-t--tenant,
${P}:has(input[name=nzz-tab][value=tenant]:checked) .nzz-t--draw,
${P}:has(input[name=nzz-tab][value=tenant]:checked) .nzz-t--city,
${P}:has(input[name=nzz-tab][value=tenant]:checked) .nzz-t--notenant{display:none !important}
${P} .nzz-row--ten{grid-template-columns:28px minmax(0,.9fr) minmax(0,1.4fr) minmax(0,1fr) 70px 190px;gap:8px;padding:8px 10px}
${P} .nzz-row--ten.nzz-head{border:1px solid transparent;background:#fff;font-size:11px;font-weight:700;color:#64748b;padding-top:0;padding-bottom:0;position:sticky;top:0;z-index:1}
${P}:has(input[name=nzz-tn-view][value=sheet]:checked) .nzz-tn-havebar{display:none}
${P} .nzz-row--have{grid-template-columns:24px minmax(0,1.4fr) minmax(0,1.2fr) minmax(0,1fr);gap:8px;padding:7px 10px;cursor:pointer}
${P} .nzz-row--have.nzz-head{border:1px solid transparent;background:#fff;font-size:11px;font-weight:700;color:#64748b;padding-top:0;padding-bottom:0;position:sticky;top:0;z-index:1;cursor:default}
${P} .nzz-row--ten .nhp-badge{justify-self:stretch;text-align:center;overflow:hidden;text-overflow:ellipsis}
${P} .nzz-drop.is-over textarea{border:2px dashed var(--primary_color,#b42025);background:rgba(var(--primary_color_rgb,180,32,37),.04)}
${P} .nzz-col{display:flex;flex-direction:column;gap:8px}
${P} .nzz-fill{flex:1;min-height:0}
${P} .nzz-row--admin{grid-template-columns:28px minmax(0,1.2fr) minmax(0,1fr) minmax(0,.8fr) minmax(0,1fr) auto 30px;gap:8px;padding:8px 10px}
${P} .nzz-row--area{grid-template-columns:24px minmax(0,1.3fr) minmax(0,1.2fr) 70px auto;gap:8px;padding:8px 10px;cursor:pointer}
${P} .nzz-row--area.is-dirty{border-color:#f59e0b;background:#fffbeb}
${P} .nzz-row .nhp-val{padding:6px 8px;font-size:13px;border-radius:8px}
${P} .nzz-row.is-off{opacity:.5;background:#f8fafc}
${P} .nzz-row.is-off .nhp-val{text-decoration:line-through}
${P} .nzz-row.is-sel{border-color:var(--primary_color,#b42025);background:rgba(var(--primary_color_rgb,180,32,37),.04)}
${P} .nzz-x{border:0;background:#f1f5f9;border-radius:8px;width:30px;height:30px;cursor:pointer;color:#64748b;font-size:13px}
${P} .nzz-x:hover{background:#fee2e2;color:#b42020}
${P} .nzz-row.is-off .nzz-x{background:#e2e8f0;color:#0f172a}
${P} .nzz-danger{background:#fee2e2;color:#b91c1c}
${P} .nzz-danger:hover:not(:disabled){background:#fecaca}
${P} .nte-tg{display:flex;align-items:center;gap:6px;font-size:12px;font-weight:600;white-space:nowrap;cursor:pointer;color:#0f172a}
${P} .nzz-row--bz{grid-template-columns:96px minmax(0,1.5fr) minmax(0,1fr) repeat(4,96px);gap:8px;padding:8px 12px}
${P} .nzz-row--bz.nzz-head{border:1px solid transparent;background:#fff;font-size:11px;font-weight:700;color:#64748b;padding-top:0;padding-bottom:0;position:sticky;top:0;z-index:1}
${P} .nzz-row--bz.is-lock .nte-tg{opacity:.5}
${P} .nzz-lock{font-size:10px;font-weight:700;color:#b45309}
${P} .nzz-row--bz .nzz-num{display:flex;align-items:center;gap:4px;font-size:11px;color:#64748b}
${P} .nzz-row--bz .nzz-num .nhp-val{text-align:center;padding:6px 4px}
${P} .nzz-row.is-dirty{border-color:#f59e0b;background:#fffbeb}
${P} .nzz-row--bz.is-offz .nzz-name{color:#94a3b8}
${P} .nzz-prod{display:inline-block;margin-inline-start:8px;padding:2px 10px;border-radius:999px;background:#b91c1c;color:#fff;font-size:11px;font-weight:700;vertical-align:middle}
${P} .nhp-two{display:grid;grid-template-columns:1fr 1fr;gap:6px}
${P} .nzz-search{width:auto;flex:1;min-width:140px;padding:7px 10px;font-size:13px}
@media (max-width:760px){${P} .nhp-body{flex-direction:column}${P} .nhp-side{width:auto;max-height:50%}}
`;
    document.head.appendChild(st);
  }

  // ---------- Excel (.xlsx) من غير مكتبات ----------
  const XCRC = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const xcrc = (u8) => { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = XCRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  function xzip(files) {
    const enc = new TextEncoder(), parts = [], central = [];
    let off = 0;
    for (const f of files) {
      const data = enc.encode(f.data), name = enc.encode(f.name), crc = xcrc(data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
      lh.setUint16(12, 0x21, true); lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, name.length, true);
      parts.push(lh.buffer, name, data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
      ch.setUint16(14, 0x21, true); ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true); ch.setUint32(42, off, true);
      central.push(ch.buffer, name);
      off += 30 + name.length + data.length;
    }
    const csize = central.reduce((a, b) => a + (b.byteLength || b.length), 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, csize, true); end.setUint32(16, off, true);
    return new Blob([...parts, ...central, end.buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }
  // rows: أول صف عناوين. الأرقام بتتكتب أرقام، والباقي نص. الشيت من اليمين للشمال والعناوين ثابتة فوق.
  function xlsxBlob(rows, sheetName) {
    const x = (v) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const col = (i) => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
    const n = Math.max(1, ...rows.map((r) => r.length));
    const widths = Array.from({ length: n }, (_, i) => Math.min(60, Math.max(8, ...rows.map((r) => String(r[i] == null ? '' : r[i]).length + 3))));
    const cell = (v, ref, head) => {
      const s = head ? ' s="1"' : '';
      if (!head && typeof v === 'number' && isFinite(v)) return `<c r="${ref}"${s}><v>${v}</v></c>`;
      return `<c r="${ref}" t="inlineStr"${s}><is><t xml:space="preserve">${x(v)}</t></is></c>`;
    };
    const data = rows.map((r, ri) => `<row r="${ri + 1}">` + r.map((v, ci) => cell(v, col(ci) + (ri + 1), ri === 0)).join('') + '</row>').join('');
    const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', RNS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const name = String(sheetName || 'Report').replace(/[\[\]:*?\/\\]/g, ' ').slice(0, 31) || 'Report';
    return xzip([
      { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>' },
      { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
      { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="${NS}" xmlns:r="${RNS}"><sheets><sheet name="${x(name)}" sheetId="1" r:id="rId1"/></sheets></workbook>` },
      { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
      { name: 'xl/styles.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="${NS}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFB42025"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>` },
      { name: 'xl/worksheets/sheet1.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="${NS}"><sheetViews><sheetView rightToLeft="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${data}</sheetData></worksheet>` },
    ]);
  }
  function saveXlsx(rows, fileBase, sheetName) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(xlsxBlob(rows, sheetName));
    a.download = `${fileBase}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.xlsx`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function buildPanel() {
    let p = document.getElementById(PANEL_ID);
    if (p) return p;
    injectStyle();
    p = document.createElement('div');
    p.id = PANEL_ID;
    p.dir = 'rtl';

    const sideAdmin = `
      <div class="nzz-t--notenant nzz-col">
      <div class="nhp-sec">المدينة اللي الزونات هتتضاف فيها</div>
      <input class="nhp-val" id="nzz-city-q" placeholder="دوّر على مدينة...">
      <select class="nhp-val nzz-city-list" id="nzz-city-sel" size="7"><option value="">جاري تحميل المدن...</option></select>
      <div class="nhp-hint" id="nzz-city-msg"></div>
      </div>

      <div class="nzz-t nzz-t--tenant nzz-col">
        <div class="nhp-sec">التاجر</div>
        <input class="nhp-val" id="nzz-tn-q" placeholder="دوّر بالاسم أو الـslug...">
        <select class="nhp-val nzz-city-list" id="nzz-tn-sel" size="6"><option value="">جاري تحميل التجار...</option></select>
        <div class="nhp-hint" id="nzz-tn-msg"></div>
        <div class="nhp-sec">الشيت</div>
        <input type="file" id="nzz-tn-file" accept=".csv,.tsv,.txt,text/csv" style="display:none">
        <button class="nhp-btn nhp-btn--ghost nhp-btn--sm" id="nzz-tn-pick" type="button" style="align-self:flex-start">اختار ملف CSV…</button>
        <div class="nzz-drop" id="nzz-tn-drop"><textarea class="nhp-val" id="nzz-tn-in" placeholder="اسحب CSV هنا أو الصق من الشيت&#10;&#10;الفرع	اسم الزون	السعر	المدينة"></textarea></div>
        <div class="nhp-hint">4 أعمدة: <b>الفرع · اسم الزون · السعر · المدينة</b> (المدينة زي ما هي في الأدمن، عربي أو إنجليزي). لو أول صف عناوين بيتقري بيها. الزون بتتطابق بالاسم جوه مدينتها بعد توحيد الهمزات والتاء المربوطة.</div>
        <button class="nhp-btn nhp-btn--primary" id="nzz-tn-run" type="button">إضافة الزونات للتاجر</button>
        <button class="nhp-btn nhp-btn--ghost nhp-btn--sm" id="nzz-tn-console" type="button" style="align-self:flex-start">نزّل شيت الكونسول (للتفعيل والتسعير)</button>
        <div class="nhp-hint">الحفظ بيبعت كل زونات التاجر (القديمة + الجديدة) عشان ما يتشالش أي حاجة كانت موجودة، وبعد الحفظ بيرجع يقرا ويتأكد. التفعيل والتسعير في الفروع من سكريبت «زونات التوصيل في الفرع» في الكونسول بنفس الشيت.</div>
      </div>

      <div class="nzz-t nzz-t--draw nzz-col">
      <div class="nhp-chips" style="margin-top:6px">
        <label class="nhp-chip"><input type="radio" name="nzz-src" value="geo" checked>GeoJSON</label>
        <label class="nhp-chip"><input type="radio" name="nzz-src" value="tbl">لصق جدول</label>
      </div>

      <div class="nzz-geo">
        <div class="nhp-sec">ملف GeoJSON</div>
        <input type="file" id="nzz-file" accept=".geojson,.json,application/geo+json,application/json" style="display:none">
        <button class="nhp-btn nhp-btn--ghost" id="nzz-pick" type="button">اختار ملف…</button>
        <div class="nhp-hint">أو الصق محتوى الملف في الخانة تحت.</div>
      </div>
      <textarea class="nhp-val" id="nzz-in" placeholder="GeoJSON  /  ar	en	cityId	lon	lat"></textarea>

      <div class="nzz-geo">
        <div class="nhp-sec">الأسماء والمدينة من خصائص الملف</div>
        <label class="nzz-lbl">الاسم العربي<select class="nhp-val" id="nzz-k-ar"></select></label>
        <label class="nzz-lbl">الاسم الإنجليزي<select class="nhp-val" id="nzz-k-en"></select></label>
        <input class="nhp-val" id="nzz-suf" placeholder="لاحقة للاسم الإنجليزي (اختياري) مثال:  - Lebanese">
        <label class="nzz-lbl">مدينة مختلفة لكل زون من خاصية في الملف (اختياري)<select class="nhp-val" id="nzz-k-city"></select></label>
        <div class="nhp-hint">الخاصية ممكن يكون فيها اسم المدينة أو الـID. الزون اللي مالهاش قيمة بتروح للمدينة المختارة فوق.</div>

        <div class="nhp-sec">شكل الزون</div>
        <div class="nhp-chips">
          <label class="nhp-chip"><input type="radio" name="nzz-shape" value="sq" checked>مربع حوالين المركز</label>
          <label class="nhp-chip"><input type="radio" name="nzz-shape" value="orig">الشكل زي ما هو</label>
        </div>
        <div class="nzz-km"><input class="nhp-val" id="nzz-km" type="number" min="0.1" step="0.1" value="1"><span class="nhp-hint">كم (طول الضلع)</span></div>
      </div>

      <div class="nhp-hint nzz-tbl">
        أعمدة من الشيت بالترتيب: <b>الاسم العربي · الاسم الإنجليزي · lon · lat</b> — كلها بتروح للمدينة المختارة فوق.<br>أو 5 أعمدة لو عاوز مدينة لكل صف: <b>عربي · إنجليزي · المدينة (اسم أو ID) · lon · lat</b>. كل زون بتترسم مربع 1×1 كم حوالين النقطة.
      </div>
      <div class="nhp-hint">تقدر تعدّل اسم أي زون أو تشيلها (✕) من المعاينة قبل التنفيذ، من غير ما تغيّر الملف.</div>
      </div>

      <div class="nzz-t nzz-t--city nzz-col">
        <div class="nhp-sec">نسخ المحدد لمدينة تانية</div>
        <select class="nhp-val" id="nzz-copy-to"><option value="">— اختار المدينة —</option></select>
        <input class="nhp-val" id="nzz-copy-ar" placeholder="كلمة تتضاف للاسم العربي (اختياري)">
        <input class="nhp-val" id="nzz-copy-en" placeholder="كلمة تتضاف للاسم الإنجليزي (اختياري)">
        <button class="nhp-btn nhp-btn--primary" id="nzz-copy" type="button">نسخ المحدد</button>
        <div class="nhp-hint">بيعمل زونات جديدة في المدينة التانية بنفس الشكل والاسم، والأصلية بتفضل زي ما هي.</div>
        <div class="nhp-sec">تعديل الأسماء</div>
        <button class="nhp-btn nhp-btn--primary" id="nzz-save-names" type="button" disabled>حفظ تعديلات الأسماء</button>
        <button class="nhp-btn nhp-btn--ghost nhp-btn--sm" id="nzz-undo-names" type="button" style="display:none">تراجع عن التعديلات</button>
        <div class="nhp-hint">اكتب الاسم الجديد في الخانة جنب الزون على طول — الزون المتعدّلة بتتلوّن أصفر لحد ما تحفظ.</div>
        <div class="nhp-sec">حذف</div>
        <button class="nhp-btn nzz-danger" id="nzz-del" type="button">حذف المحدد نهائيًا</button>
        <div class="nhp-hint">الحذف من الأدمن نهائي ومش بيرجع، والزون بتختفي من أي فرع مفعّلها.</div>
      </div>`;
    const sideConsole = `
      <div class="nhp-sec">الفرع</div>
      <input class="nhp-val" id="nzz-br-q" placeholder="دوّر على فرع...">
      <select class="nhp-val nzz-city-list" id="nzz-br-sel" size="6"><option value="">جاري تحميل الفروع...</option></select>
      <div class="nhp-hint" id="nzz-br-msg"></div>

      <div class="nzz-t nzz-t--draw nzz-col">
      <div class="nhp-sec">المدينة (اختياري)</div>
      <input class="nhp-val" id="nzz-city" placeholder="مثال: نورت القاهرة شرق">
      <div class="nhp-hint">اسم المدينة اللي بيظهر جنب اسم الزون — مهم بس لو فيه زونات بنفس الاسم في مدن مختلفة.</div>
      <div class="nhp-sec">الزونات والأسعار</div>
      <textarea class="nhp-val" id="nzz-in" placeholder="اسم الزون	55"></textarea>
      <div class="nhp-hint">
        الصق عمودين من الشيت: <b>اسم الزون · رسوم التوصيل</b> (أو JSON: <code dir="ltr">{"city":"...","list":[["اسم",55],...]}</code>).<br>
        الزون بيتفعّل ويتحط سعره في الفرع المختار، والوقت والحد الأدنى بيفضلوا زي ما هما.
      </div>
      </div>
      <div class="nzz-t nzz-t--city nzz-col">
        <div class="nhp-sec">المدينة</div>
        <select class="nhp-val" id="nzz-bz-city"><option value="">كل المدن</option></select>
        <div class="nhp-chips">
          <label class="nhp-chip"><input type="radio" name="nzz-bz-st" value="all" checked>الكل</label>
          <label class="nhp-chip"><input type="radio" name="nzz-bz-st" value="on">المفعّلة</label>
          <label class="nhp-chip"><input type="radio" name="nzz-bz-st" value="off">المقفولة</label>
        </div>
        <div class="nhp-sec">تغيير جماعي للظاهر في الليستة</div>
        <div class="nhp-two">
          <input class="nhp-val" id="nzz-bz-fee" type="number" min="0" placeholder="السعر">
          <input class="nhp-val" id="nzz-bz-time" type="number" min="0" placeholder="الوقت (دقيقة)">
          <input class="nhp-val" id="nzz-bz-min" type="number" min="0" placeholder="الحد الأدنى">
          <input class="nhp-val" id="nzz-bz-under" type="number" min="0" placeholder="رسوم أقل من الحد">
        </div>
        <div class="nhp-chips">
          <button class="nhp-btn nhp-btn--ghost nhp-btn--sm" id="nzz-bz-apply" type="button">طبّق</button>
          <button class="nhp-btn nhp-btn--ghost nhp-btn--sm" id="nzz-bz-on" type="button">فعّل الكل</button>
          <button class="nhp-btn nhp-btn--ghost nhp-btn--sm" id="nzz-bz-off" type="button">اقفل الكل</button>
        </div>
        <div class="nhp-hint">السعر والوقت والحد الأدنى والتفعيل هنا خاصين بالفرع المختار بس. اسم الزون نفسه بيتعدّل من الأدمن.</div>
        <button class="nhp-btn nhp-btn--primary" id="nzz-bz-save" type="button" disabled>حفظ التعديلات</button>
        <button class="nhp-btn nhp-btn--ghost" id="nzz-bz-reset" type="button">تراجع</button>
      </div>
      `;

    p.innerHTML = `
      <div class="nhp-box">
        <div class="nhp-top">
          <div class="nhp-top-icon">${icon(20)}</div>
          <div>
            <div class="nhp-eyebrow">${isAdmin ? 'الأدمن · المدن والمناطق' : 'الفروع · مناطق التوصيل'}</div>
            <div class="nhp-title">${isAdmin ? 'زونات المدن' : 'زونات الفرع'}${IS_PROD ? ' <span class="nzz-prod">برودكشن — بيانات حقيقية</span>' : ''}</div>
          </div>
          ${isAdmin ? `<div class="nzt-tabs">
            <label class="nzt-tab"><input type="radio" name="nzz-tab" value="draw" checked>رسم زونات جديدة</label>
            <label class="nzt-tab"><input type="radio" name="nzz-tab" value="city">زونات المدينة (تعديل / حذف / نسخ)</label>
            <label class="nzt-tab"><input type="radio" name="nzz-tab" value="tenant">زونات تاجر</label>
          </div>` : `<div class="nzt-tabs">
            <label class="nzt-tab"><input type="radio" name="nzz-tab" value="city" checked>تعديل زونات الفرع</label>
            <label class="nzt-tab"><input type="radio" name="nzz-tab" value="draw">تسعير من شيت</label>
          </div>`}
          <div class="nhp-x">
            <button class="nhp-icon-btn" id="nzz-close" title="إغلاق (Esc)">✕</button>
          </div>
        </div>
        <div class="nhp-body">
          <aside class="nhp-side">
            ${isAdmin ? sideAdmin : sideConsole}
            <div class="nhp-actions">
              <button class="nhp-btn nhp-btn--primary nzz-t--draw" id="nzz-run">تنفيذ</button>
              <button class="nhp-btn nhp-btn--ghost" id="nzz-stop" disabled>إيقاف</button>
            </div>
          </aside>
          <main class="nhp-main">
            <div class="nhp-bar nzz-after" style="display:none">
              <span class="nhp-hint" id="nzz-after-t">آخر عملية:</span>
              <button class="nhp-btn nhp-btn--ghost nhp-btn--sm" id="nzz-retry">أعد الفاشلة</button>
              <button class="nhp-btn nhp-btn--primary nhp-btn--sm" id="nzz-xlsx">نزّل التقرير (Excel)</button>
              <button class="nhp-btn nhp-btn--ghost nhp-btn--sm" id="nzz-csv">CSV</button>
            </div>
            <div class="nhp-log" id="nzz-log"></div>
            ${isAdmin ? `<div class="nzz-t nzz-t--tenant nzz-col nzz-fill">
              <div class="nhp-bar">
                <div class="nhp-sec" style="margin:0" id="nzz-tn-title">زونات التاجر</div>
                <div class="nhp-chips">
                  <label class="nhp-chip"><input type="radio" name="nzz-tn-view" value="have" checked>الزونات الحالية</label>
                  <label class="nhp-chip"><input type="radio" name="nzz-tn-view" value="sheet">معاينة الشيت</label>
                </div>
                <span class="nhp-count" id="nzz-tn-count">0</span>
                <span class="nhp-hint" id="nzz-tn-sum" style="margin-inline-start:auto"></span>
              </div>
              <div class="nhp-bar nzz-tn-havebar">
                <input class="nhp-val nzz-search" id="nzz-tn-hq" placeholder="دوّر في زونات التاجر...">
                <select class="nhp-val" id="nzz-tn-hcity" style="width:auto;min-width:160px"><option value="">كل المدن</option></select>
                <label class="nte-tg"><input type="checkbox" id="nzz-tn-hall"> تحديد الظاهر</label>
                <button class="nhp-btn nzz-danger nhp-btn--sm" id="nzz-tn-remove" type="button" disabled>شيل المحدد من التاجر</button>
              </div>
              <div class="nzz-list" id="nzz-tn-list"><div class="nzz-msg">اختار التاجر.</div></div>
            </div>` : ''}
            <div class="nzz-t nzz-t--draw nzz-col nzz-fill">
              <div class="nhp-bar">
                <div class="nhp-sec" style="margin:0">معاينة</div>
                <span class="nhp-count" id="nzz-count">0</span>
                <span class="nhp-hint" id="nzz-sum" style="margin-inline-start:auto"></span>
              </div>
              <div class="nzz-list" id="nzz-list"><div class="nzz-msg">الصق البيانات على اليمين وهتظهر هنا قبل التنفيذ.</div></div>
            </div>
            ${isAdmin ? `            <div class="nzz-t nzz-t--city nzz-col nzz-fill">
              <div class="nhp-bar">
                <div class="nhp-sec" style="margin:0" id="nzz-cz-title">زونات المدينة</div>
                <span class="nhp-count" id="nzz-cz-count">0</span>
                <input class="nhp-val nzz-search" id="nzz-cz-q" placeholder="دوّر على زون...">
                <label class="nte-tg"><input type="checkbox" id="nzz-cz-all"> تحديد الكل</label>
                <button class="nhp-icon-btn" id="nzz-cz-reload" title="تحديث" type="button">⟳</button>
              </div>
              <div class="nzz-list" id="nzz-cz-list"><div class="nzz-msg">اختار مدينة من اليمين.</div></div>
            </div>` : `
            <div class="nzz-t nzz-t--city nzz-col nzz-fill">
              <div class="nhp-bar">
                <div class="nhp-sec" style="margin:0" id="nzz-bz-title">زونات الفرع</div>
                <span class="nhp-count" id="nzz-bz-count">0</span>
                <input class="nhp-val nzz-search" id="nzz-bz-q" placeholder="دوّر على زون...">
                <span class="nhp-hint" id="nzz-bz-sum"></span>
                <button class="nhp-icon-btn" id="nzz-bz-reload" title="تحديث من السيرفر" type="button">⟳</button>
              </div>
              <div class="nzz-list" id="nzz-bz-list"></div>
            </div>`}
          </main>
        </div>
      </div>`;

    let running = false, stop = false;
    p.addEventListener('mousedown', (e) => { if (e.target === p && !running) p.style.display = 'none'; });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && p.style.display === 'flex' && !running) p.style.display = 'none'; });
    document.body.appendChild(p);

    const $ = (s) => p.querySelector(s);
    const logBox = $('#nzz-log');
    const log = (m) => { logBox.style.display = 'block'; logBox.textContent += m + '\n'; logBox.scrollTop = logBox.scrollHeight; };
    const radio = (n) => (p.querySelector(`input[name="${n}"]:checked`) || {}).value;
    const busy = (on) => {
      running = on; if (on) stop = false;
      p.querySelectorAll('#nzz-run,#nzz-copy,#nzz-del,#nzz-retry,#nzz-save-names,#nzz-bz-save,#nzz-tn-run,#nzz-tn-remove').forEach((x) => (x.disabled = on));
      if (!on && isAdmin) updNames();
      $('#nzz-stop').disabled = !on;
    };
    const badge = (el, cls, txt) => { el.className = 'nhp-badge nhp-badge--' + cls; el.textContent = txt; };

    let items = []; // {z, b, el, ok}
    const ovr = new Map(); let lastRaw = null; // تعديلات المعاينة (اسم / شيل) — بتتمسح لما الملف يتغير
    function evalRow(it) {
      const z = it.z;
      const okData = z.ar && z.en && z.city && z.ring && z.ring.length >= 3;
      it.el.classList.toggle('is-off', !!z.del);
      it.el.querySelector('.nzz-x').textContent = z.del ? '↺' : '✕';
      it.el.querySelector('.nzz-x').title = z.del ? 'رجّعها' : 'شيل الزون دي من الرفع';
      it.ok = false;
      if (z.del) badge(it.b, 'wait', 'متشالة');
      else if (z.err) badge(it.b, 'bad', z.err);
      else if (!okData) badge(it.b, 'bad', !z.city ? 'مفيش مدينة' : !z.ar || !z.en ? 'الاسم ناقص' : 'بيانات ناقصة');
      else { it.ok = true; if (!/[؀-ۿ]/.test(z.ar)) badge(it.b, 'mid', 'اسم لاتيني بس'); else badge(it.b, 'wait', 'جاهز'); }
    }
    function updSum() {
      const ok = items.filter((x) => x.ok).length, off = items.filter((x) => x.z.del).length, bad = items.length - ok - off;
      const latin = items.filter((x) => x.ok && !/[؀-ۿ]/.test(x.z.ar)).length;
      $('#nzz-sum').textContent = `هيترسم ${ok}` + (off ? ` · متشالة ${off}` : '') + (bad ? ` · ناقص ${bad}` : '') + (latin ? ` · ${latin} اسم لاتيني (غالبًا هيترفض)` : '');
    }

    // ---------- معاينة ----------
    let lastKeys = '';
    function fillKeys(feats) {
      const keys = [...new Set(feats.slice(0, 200).flatMap((f) => Object.keys(f.properties || {})))];
      const sig = keys.join('|');
      if (sig === lastKeys) return;
      lastKeys = sig;
      const guess = (re) => keys.find((k) => re.test(k)) || '';
      const setOpts = (id, def) => {
        const sel = $(id), cur = sel.value;
        sel.innerHTML = '<option value="">— مفيش —</option>' + keys.map((k) => `<option value="${esc(k)}">${esc(k)}</option>`).join('');
        sel.value = keys.includes(cur) ? cur : def;
      };
      setOpts('#nzz-k-ar', guess(/(^|_)ar($|_)|arabic|name_?ar|ar_?name|الاسم|عربي/i) || guess(/^name$/i));
      setOpts('#nzz-k-en', guess(/(^|_)en($|_)|english|name_?en|en_?name/i) || guess(/^name$/i));
      setOpts('#nzz-k-city', '');
    }
    const selCity = () => $('#nzz-city-sel').value;
    function resolveCity(v) {
      v = (v || '').trim();
      if (!v) return '';
      const L = CITIES || [];
      const c = L.find((x) => x.id === v) || L.find((x) => norm(x.ar) === norm(v) || norm(x.en) === norm(v));
      return c ? c.id : (L.length ? '' : v);
    }
    const cityLabel = (id) => { const c = (CITIES || []).find((x) => x.id === id); return c ? (c.ar || c.en) : id; };
    function readGeo(raw) {
      const feats = geoFeatures(raw);
      fillKeys(feats);
      const kAr = $('#nzz-k-ar').value, kEn = $('#nzz-k-en').value, kCity = $('#nzz-k-city').value;
      const suf = $('#nzz-suf').value, fixed = selCity();
      const sq = radio('nzz-shape') === 'sq', km = Math.max(0.1, parseFloat($('#nzz-km').value) || 1);
      return feats.map((f) => {
        const pr = f.properties || {}, g = f.geometry;
        const pv = (k) => (k && pr[k] != null ? String(pr[k]).trim() : '');
        const raw = pv(kCity), city = raw ? resolveCity(raw) : fixed;
        const ar = pv(kAr), enBase = pv(kEn);
        const z = { ar, en: enBase ? enBase + suf : '', city };
        if (raw && !city) z.err = 'المدينة مش موجودة: ' + raw;
        const c = geomCenter(g);
        if (!c) { z.err = 'شكل مش مدعوم'; return z; }
        if (sq || g.type === 'Point') { z.ring = squareRing(c[0], c[1], km); z.info = `مربع ${km} كم · ${c[0].toFixed(5)}, ${c[1].toFixed(5)}`; }
        else { z.ring = outerRing(g); z.info = `مضلع ${z.ring ? z.ring.length : 0} نقطة`; }
        return z;
      });
    }
    function readInput() {
      let rows = [], city = isConsole ? $('#nzz-city').value.trim() : '';
      const raw = $('#nzz-in').value;
      if (isAdmin) {
        try {
          if (radio('nzz-src') === 'geo') return { rows: raw.trim() ? readGeo(raw) : [] };
          return { rows: parseRows(raw).map((r) => {
            let ar, en, cid = '', lon, lat;
            if (r.length >= 5) [ar, en, cid, lon, lat] = r; else [ar, en, lon, lat] = r;
            lon = parseFloat(lon); lat = parseFloat(lat);
            const ok = !isNaN(lon) && !isNaN(lat);
            const city = cid ? resolveCity(cid) : selCity();
            const z = { ar, en, city, ring: ok ? squareRing(lat, lon, 1) : null, info: ok ? `مربع 1 كم · ${lat}, ${lon}` : '' };
            if (cid && !city) z.err = 'المدينة مش موجودة';
            return z;
          }) };
        } catch (e) { return { err: 'الملف/الـJSON فيه غلط: ' + e.message }; }
      }
      try {
        const t = raw.trim();
        if (isConsole && t[0] === '{') { const j = JSON.parse(t); if (j.city && !city) { city = j.city; $('#nzz-city').value = city; } rows = j.list || []; }
        else rows = parseRows(raw);
      } catch (e) { return { err: 'صيغة الـJSON فيها غلط: ' + e.message }; }
      return { rows, city };
    }

    function render() {
      const box = $('#nzz-list');
      box.textContent = '';
      items = [];
      const { rows, city, err } = readInput();
      if (err) { box.innerHTML = `<div class="nzz-msg">${esc(err)}</div>`; $('#nzz-count').textContent = '0'; $('#nzz-sum').textContent = ''; return; }
      $('#nzz-count').textContent = rows.length;
      if (!rows.length) { box.innerHTML = '<div class="nzz-msg">الصق البيانات على اليمين وهتظهر هنا قبل التنفيذ.</div>'; $('#nzz-sum').textContent = ''; return; }

      if (isAdmin) {
        const raw = $('#nzz-in').value;
        if (raw !== lastRaw) { ovr.clear(); lastRaw = raw; }
        rows.forEach((z, i) => {
          const o = ovr.get(i) || {};
          if (o.ar != null) z.ar = o.ar;
          if (o.en != null) z.en = o.en;
          z.del = !!o.del;
          const el = document.createElement('div');
          el.className = 'nzz-row nzz-row--admin';
          el.innerHTML = `<span class="nzz-n">${i + 1}</span>
            <input class="nhp-val" data-k="ar" placeholder="الاسم العربي">
            <input class="nhp-val" data-k="en" placeholder="English" dir="ltr">
            <div class="nzz-sub" style="text-align:center">${esc(z.city ? cityLabel(z.city) : '— اختار مدينة —')}</div>
            <div class="nzz-sub">${esc(z.info || '')}</div>
            <span></span>
            <button class="nzz-x" type="button" title="شيل الزون دي من الرفع">✕</button>`;
          const b = el.children[5];
          const it = { z, b, el, ok: false, i };
          el.querySelectorAll('input').forEach((inp) => {
            inp.value = z[inp.dataset.k] || '';
            inp.oninput = () => { z[inp.dataset.k] = inp.value; ovr.set(i, Object.assign(ovr.get(i) || {}, { [inp.dataset.k]: inp.value })); evalRow(it); updSum(); };
          });
          el.querySelector('.nzz-x').onclick = () => { z.del = !z.del; ovr.set(i, Object.assign(ovr.get(i) || {}, { del: z.del })); evalRow(it); updSum(); };
          box.appendChild(el);
          items.push(it);
          evalRow(it);
        });
        updSum();
            } else {
        if (!bzBranch) { box.innerHTML = '<div class="nzz-msg">اختار الفرع من اليمين الأول.</div>'; $('#nzz-sum').textContent = ''; return; }
        let found = 0, miss = 0, dup = 0;
        rows.forEach((r, i) => {
          const [name, price] = r;
          const nm = norm(name);
          const m = bz.filter((z) => (norm(z.name) === nm || norm(z.ar) === nm || norm(z.en) === nm) && (!city || norm(z.city) === norm(city)));
          const el = document.createElement('div');
          el.className = 'nzz-row nzz-row--console';
          el.innerHTML = `<span class="nzz-n">${i + 1}</span><div class="nzz-name">${esc(name)}</div><div class="nzz-price">${esc(price)}</div><span></span>`;
          const b = el.lastElementChild;
          const priceOk = price !== undefined && price !== '' && !isNaN(parseFloat(price));
          if (!priceOk) { badge(b, 'bad', 'السعر غلط'); miss++; }
          else if (m.length === 1 && m[0].locked && !m[0].on) { badge(b, 'mid', 'مقفولة (مفعّلة في فرع تاني)'); miss++; }
          else if (m.length === 1) { badge(b, 'ok', 'موجود'); found++; }
          else if (m.length > 1) { badge(b, 'mid', `متكرر (${m.length}) — حط المدينة`); dup++; }
          else { badge(b, 'bad', 'مش موجود في الفرع'); miss++; }
          box.appendChild(el);
          items.push({ name: String(name).trim(), price: priceOk ? parseFloat(price) : null, b, match: m.length === 1 && !(m[0].locked && !m[0].on) ? m[0] : null });
        });
        $('#nzz-sum').textContent = `موجود ${found} · مش موجود ${miss} · متكرر ${dup}`;
      }
    }

    // ---------- التنفيذ ----------
    const REASONS = {
      noForm: 'صفحة الإضافة ما فتحتش', noInputs: 'خانات الاسم مش لاقيها', noLeaflet: 'الخريطة ما اتحمّلتش',
      noMap: 'الخريطة ما اتحمّلتش', noSave: 'زرار الحفظ مش موجود', noToast: 'السيرفر رفض الحفظ (اسم متكرر أو لاتيني بس؟)',
    };
    let report = [], lastFailed = [], lastVerb = 'رسم';
    const CITY_CACHE = new Map();
    function showAfter() {
      p.querySelector('.nzz-after').style.display = report.length ? 'flex' : 'none';
      $('#nzz-retry').style.display = lastFailed.length ? '' : 'none';
      $('#nzz-retry').textContent = `أعد الفاشلة (${lastFailed.length})`;
      $('#nzz-after-t').textContent = `آخر عملية: ${lastVerb}`;
    }
    function downloadReport() {
      const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
      const lines = [['#', 'الاسم العربي', 'الاسم الإنجليزي', 'المدينة', 'الحالة', 'السبب'].map(q).join(',')];
      report.forEach((r, i) => lines.push([i + 1, r.z.ar, r.z.en, cityLabel(r.z.city), r.status, r.reason].map(q).join(',')));
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
      a.download = `zones-report-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.csv`;
      document.body.appendChild(a); a.click(); a.remove();
    }
    // بيرسم/ينسخ ليستة زونات ويكتب التقرير — مشترك بين «رسم» و«نسخ» و«أعد الفاشلة»
    async function drawItems(todo, pre, verb) {
      report = pre || []; lastFailed = []; lastVerb = verb;
      let ok = 0, fail = 0, done = 0;
      for (let i = 0; i < todo.length && !stop; i++) {
        const it = todo[i];
        badge(it.b, 'run', `جاري... ${i + 1}/${todo.length}`);
        const r = await createZone(it.z);
        done++;
        if (r === 'ok') { ok++; badge(it.b, 'ok', verb === 'نسخ' ? 'اتنسخت' : 'اترسمت'); report.push({ z: it.z, status: verb === 'نسخ' ? 'اتنسخت' : 'اترسمت', reason: '' }); continue; }
        fail++;
        badge(it.b, 'bad', 'فشل: ' + r);
        report.push({ z: it.z, status: 'فشل', reason: r });
        lastFailed.push(it);
        log(`✖ ${it.z.ar}${it.z.en ? ' / ' + it.z.en : ''} — ${r}`);
        await sleep(120);
      }
      todo.slice(done).forEach((it) => { report.push({ z: it.z, status: 'ما اتنفذتش (إيقاف)', reason: '' }); lastFailed.push(it); badge(it.b, 'wait', 'ما اتنفذتش'); });
      const skipped = report.filter((r) => r.status === 'اتخطّت' || r.status === 'متشالة').length;
      log(`${stop ? '⏹ اتوقف. ' : ''}${verb === 'نسخ' ? 'اتنسخ' : 'اترسم'}: ${ok} | فشل: ${fail}${skipped ? ` | ما اتبعتش: ${skipped}` : ''}`);
      if (fail) log('دوس «أعد الفاشلة» تجربهم تاني، أو «نزّل التقرير» عشان تشوفهم كلهم.');
      CITY_CACHE.clear();
      showAfter();
    }
    async function run(retry) {
      logBox.textContent = '';
      if (!retry) render();
      if (!items.length) return log('مفيش بيانات.');
      busy(true);
      try {
        if (isAdmin) {
          const todo = retry ? lastFailed.slice() : items.filter((x) => x.ok);
          if (!todo.length) return log('مفيش زونات جاهزة للرسم.');
          const cs = [...new Set(todo.map((x) => cityLabel(x.z.city)))];
          if (!confirm(`هرسم ${todo.length} زون في: ${cs.join('، ')}.\nاللي يفشل هيتخطّى ويتكتب في التقرير.`)) return;
          const pre = retry ? report.filter((r) => !todo.some((t) => t.z === r.z))
            : items.filter((x) => !x.ok).map((x) => ({ z: x.z, status: x.z.del ? 'متشالة' : 'اتخطّت', reason: x.z.del ? 'شلتها من المعاينة' : (x.z.err || (!x.z.city ? 'مفيش مدينة' : 'بيانات ناقصة')) }));
          await drawItems(todo, pre, 'رسم');
        } else {
          if (!bzBranch) return log('اختار الفرع الأول.');
          const todo = items.filter((x) => x.match && x.price !== null);
          if (!todo.length) return log('مفيش ولا زون مطابق.');
          if (!confirm(`${IS_PROD ? '⚠ أنت على البرودكشن.\n' : ''}هفعّل وأسعّر ${todo.length} زون في «${branchLabel(bzBranch)}».\n(${items.length - todo.length} هيتخطّوا)`)) return;
          todo.forEach((it) => { it.match.n.on = true; it.match.n.fee = String(it.price); });
          await putBranchAreas();
          todo.forEach((it) => badge(it.b, 'ok', 'اتعدّل'));
          log(`✔ اتفعّل واتسعّر ${todo.length} زون في «${branchLabel(bzBranch)}».`);
          await loadBranchZones(true);
        }
      } catch (e) { log('✖ ' + e.message); }
      finally { busy(false); }
    }

    // ---------- زونات المدينة (عرض / حذف / نسخ) ----------
    let czAreas = [], czCity = null;
    const czSel = new Set();
    const czCount = () => { $('#nzz-cz-count').textContent = czSel.size ? `${czSel.size} محدد من ${czAreas.length}` : czAreas.length; };
    async function loadCityAreas(force) {
      const id = selCity();
      const box = $('#nzz-cz-list');
      if (!id) { czAreas = []; czCity = null; czSel.clear(); box.innerHTML = '<div class="nzz-msg">اختار مدينة من اليمين.</div>'; czCount(); return; }
      if (!force && czCity === id) return renderCityAreas();
      if (czCity && czCity !== id && dirtyAreas().length && !confirm(`فيه ${dirtyAreas().length} اسم متعدّل في «${cityLabel(czCity)}» لسه ما اتحفظش — تسيبهم؟`)) { $('#nzz-city-sel').value = czCity; return; }
      const sameCity = czCity === id;
      czSel.clear(); $('#nzz-cz-all').checked = false;
      $('#nzz-cz-title').textContent = 'زونات ' + cityLabel(id);
      box.innerHTML = '<div class="nzz-msg">جاري التحميل...</div>';
      const keep = sameCity ? new Map(dirtyAreas().map((x) => [x.id, x])) : new Map(); // نحافظ على الأسماء المتعدّلة لو بنحدّث نفس المدينة
      try { czAreas = await loadAreas(id); czAreas.forEach((x) => { const k = keep.get(x.id); if (k) { x.nar = k.nar; x.nen = k.nen; } }); czCity = id; }
      catch (e) { czAreas = []; box.innerHTML = `<div class="nzz-msg">تعذّر التحميل: ${esc(e.message)}</div>`; czCount(); return; }
      const c = (CITIES || []).find((x) => x.id === id); if (c) c.count = czAreas.length;
      fillCopyTo();
      renderCityAreas();
    }
    const czVisible = () => { const q = norm($('#nzz-cz-q').value); return czAreas.filter((a) => !q || norm(a.ar).includes(q) || norm(a.en).includes(q) || norm(a.nar).includes(q)); };
    function renderCityAreas() {
      const box = $('#nzz-cz-list');
      box.textContent = '';
      czCount();
      const list = czVisible();
      if (!list.length) { box.innerHTML = `<div class="nzz-msg">${czAreas.length ? 'مفيش نتايج' : 'المدينة دي مفيهاش زونات'}</div>`; return; }
      list.forEach((a) => {
        const el = document.createElement('div');
        el.className = 'nzz-row nzz-row--area';
        el.innerHTML = `<input type="checkbox"><input class="nhp-val" data-k="nar" placeholder="الاسم العربي"><input class="nhp-val" data-k="nen" placeholder="English" dir="ltr">
          <div class="nzz-sub" style="text-align:center">${a.ring.length >= 3 ? a.ring.length + ' نقطة' : 'من غير شكل'}</div><span class="nhp-badge nhp-badge--wait" style="display:none"></span>`;
        const paintDirty = () => el.classList.toggle('is-dirty', a.nar !== a.ar || a.nen !== a.en);
        el.querySelectorAll('input.nhp-val').forEach((inp) => {
          inp.value = a[inp.dataset.k];
          inp.onclick = (e) => e.stopPropagation();
          inp.oninput = () => { a[inp.dataset.k] = inp.value; paintDirty(); updNames(); };
        });
        paintDirty();
        const cb = el.firstElementChild;
        const set = (v) => { if (v) czSel.add(a.id); else czSel.delete(a.id); cb.checked = v; el.classList.toggle('is-sel', v); czCount(); };
        set(czSel.has(a.id));
        cb.onclick = (e) => { e.stopPropagation(); set(cb.checked); };
        el.onclick = () => set(!czSel.has(a.id));
        a._b = el.lastElementChild; a._set = set;
        box.appendChild(el);
      });
      updNames();
    }
    const dirtyAreas = () => czAreas.filter((a) => a.nar !== a.ar || a.nen !== a.en);
    function updNames() {
      const n = dirtyAreas().length;
      $('#nzz-save-names').disabled = running || !n;
      $('#nzz-save-names').textContent = n ? `حفظ تعديلات الأسماء (${n})` : 'حفظ تعديلات الأسماء';
      $('#nzz-undo-names').style.display = n ? '' : 'none';
    }
    async function saveNames(retry) {
      logBox.textContent = '';
      let todo, pre = [];
      if (retry) { todo = lastFailed.slice(); pre = report.filter((r) => !todo.some((t) => t.z === r.z)); }
      else {
        const list = dirtyAreas();
        if (!list.length) return log('مفيش تعديلات.');
        const empty = list.filter((a) => !a.nar.trim() || !a.nen.trim());
        if (empty.length) return log('فيه زون اسمها فاضي: ' + empty.map((a) => a.ar).join('، '));
        todo = list.map((a) => ({ z: { id: a.id, ar: a.nar, en: a.nen, city: czCity, old: a.ar }, a, b: rowBadge(a) }));
      }
      if (!confirm(`هعدّل أسماء ${todo.length} زون في «${cityLabel(czCity)}».\n\nتكمل؟`)) return;
      busy(true);
      report = pre; lastFailed = []; lastVerb = 'تعديل أسماء';
      let ok = 0, fail = 0, done = 0;
      try {
        for (let i = 0; i < todo.length && !stop; i++) {
          const it = todo[i];
          badge(it.b, 'run', `جاري... ${i + 1}/${todo.length}`);
          try {
            await updateArea(it.a, czCity);
            it.a.ar = it.a.nar; it.a.en = it.a.nen; ok++;
            badge(it.b, 'ok', 'اتعدّلت');
            report.push({ z: it.z, status: 'اتعدّلت', reason: 'كانت: ' + it.z.old });
          } catch (e) { fail++; badge(it.b, 'bad', 'فشل: ' + e.message); report.push({ z: it.z, status: 'فشل', reason: e.message }); lastFailed.push(it); log(`✖ ${it.z.old} → ${it.z.ar} — ${e.message}`); }
          done++;
          await sleep(120);
        }
        todo.slice(done).forEach((it) => { report.push({ z: it.z, status: 'ما اتنفذتش (إيقاف)', reason: '' }); lastFailed.push(it); });
        log(`${stop ? '⏹ اتوقف. ' : ''}اتعدّل: ${ok} | فشل: ${fail}`);
        showAfter();
      } finally { busy(false); }
      czAreas.forEach((a) => a._b && a._b.parentElement && a._b.parentElement.classList.toggle('is-dirty', a.nar !== a.ar || a.nen !== a.en));
      updNames();
    }
    function fillCopyTo() {
      const sel = $('#nzz-copy-to'), cur = sel.value;
      sel.innerHTML = '<option value="">— اختار المدينة —</option>' + (CITIES || []).filter((c) => c.id !== czCity)
        .map((c) => `<option value="${esc(c.id)}">${esc(c.ar)}${c.en && c.en !== c.ar ? ' — ' + esc(c.en) : ''}</option>`).join('');
      if (cur && cur !== czCity) sel.value = cur;
    }
    const rowBadge = (a) => { a._b.style.display = ''; return a._b; };

    async function copySelected(retry) {
      logBox.textContent = '';
      let todo, pre;
      if (retry) { todo = lastFailed.slice(); pre = report.filter((r) => !todo.some((t) => t.z === r.z)); }
      else {
        const to = $('#nzz-copy-to').value, picked = czAreas.filter((a) => czSel.has(a.id));
        if (!picked.length) return log('حدد الزونات اللي عاوز تنسخها الأول.');
        if (!to) return log('اختار المدينة اللي هتنسخ ليها.');
        const sa = $('#nzz-copy-ar').value, se = $('#nzz-copy-en').value;
        const noShape = picked.filter((a) => a.ring.length < 3);
        todo = picked.filter((a) => a.ring.length >= 3).map((a) => ({ z: { ar: a.ar + sa, en: (a.en || a.ar) + se, city: to, ring: a.ring, color: a.color }, b: rowBadge(a) }));
        pre = noShape.map((a) => ({ z: { ar: a.ar, en: a.en, city: to }, status: 'اتخطّت', reason: 'الزون مالهاش شكل على الخريطة' }));
        if (!todo.length) return log('الزونات المحددة مالهاش شكل على الخريطة.');
        if (!confirm(`هنسخ ${todo.length} زون من «${cityLabel(czCity)}» لـ«${cityLabel(to)}».${noShape.length ? `\n(${noShape.length} مالهمش شكل وهيتخطّوا)` : ''}`)) return;
      }
      busy(true);
      try { await drawItems(todo, pre, 'نسخ'); } finally { busy(false); }
      czAreas.forEach((a) => a._set && czSel.has(a.id) && a._set(false)); // بنلغي التحديد عشان ما يتحذفش بالغلط بعد النسخ
    }

    async function delSelected(retry) {
      logBox.textContent = '';
      let todo, pre = [];
      if (retry) { todo = lastFailed.slice(); pre = report.filter((r) => !todo.some((t) => t.z === r.z)); }
      else {
        const picked = czAreas.filter((a) => czSel.has(a.id));
        if (!picked.length) return log('حدد الزونات اللي عاوز تحذفها الأول.');
        todo = picked.map((a) => ({ z: { id: a.id, ar: a.ar, en: a.en, city: czCity }, b: rowBadge(a) }));
      }
      if (!confirm(`${IS_PROD ? '⚠ أنت على البرودكشن.\n' : ''}هحذف ${todo.length} زون من «${cityLabel(todo[0].z.city)}» نهائيًا.\nالحذف مش بيرجع، والزونات هتختفي من أي فرع مفعّلها.\n\nمتأكد؟`)) return;
      busy(true);
      report = pre; lastFailed = []; lastVerb = 'حذف';
      let ok = 0, fail = 0, done = 0;
      try {
        for (let i = 0; i < todo.length && !stop; i++) {
          const it = todo[i];
          badge(it.b, 'run', `جاري... ${i + 1}/${todo.length}`);
          try { await deleteArea(it.z.id); ok++; badge(it.b, 'ok', 'اتحذفت'); report.push({ z: it.z, status: 'اتحذفت', reason: '' }); }
          catch (e) { fail++; badge(it.b, 'bad', 'فشل: ' + e.message); report.push({ z: it.z, status: 'فشل', reason: e.message }); lastFailed.push(it); log(`✖ ${it.z.ar} — ${e.message}`); }
          done++;
          await sleep(120);
        }
        todo.slice(done).forEach((it) => { report.push({ z: it.z, status: 'ما اتنفذتش (إيقاف)', reason: '' }); lastFailed.push(it); });
        log(`${stop ? '⏹ اتوقف. ' : ''}اتحذف: ${ok} | فشل: ${fail}`);
        showAfter();
        await sleep(400);
        await loadCityAreas(true);
      } finally { busy(false); }
    }

    $('#nzz-in').addEventListener('input', render);
    if (isAdmin) {
      ['#nzz-k-ar', '#nzz-k-en', '#nzz-k-city'].forEach((s) => $(s).addEventListener('change', render));
      ['#nzz-suf', '#nzz-km'].forEach((s) => $(s).addEventListener('input', render));
      const fillCities = () => {
        const q = norm($('#nzz-city-q').value), sel = $('#nzz-city-sel'), cur = sel.value;
        const list = (CITIES || []).filter((c) => !q || norm(c.ar).includes(q) || norm(c.en).includes(q));
        sel.innerHTML = list.map((c) => `<option value="${esc(c.id)}">${esc(c.ar)}${c.en && c.en !== c.ar ? ' — ' + esc(c.en) : ''}  (${c.count})</option>`).join('') || '<option value="" disabled>مفيش نتايج</option>';
        if (list.some((c) => c.id === cur)) sel.value = cur;
        else if (list.length === 1) sel.value = list[0].id;
      };
      $('#nzz-city-q').addEventListener('input', () => { fillCities(); render(); });
      const cityTab = () => radio('nzz-tab') === 'city';
      $('#nzz-city-sel').addEventListener('change', () => {
        const c = (CITIES || []).find((x) => x.id === selCity());
        $('#nzz-city-msg').textContent = c ? `المختارة: ${c.ar || c.en} — فيها ${c.count} منطقة` : '';
        render();
        if (cityTab()) loadCityAreas();
      });
      p.querySelectorAll('input[name=nzz-tab]').forEach((i) => i.addEventListener('change', () => { if (cityTab()) loadCityAreas(); }));
      $('#nzz-cz-q').addEventListener('input', renderCityAreas);
      $('#nzz-cz-all').addEventListener('change', (e) => { czVisible().forEach((a) => (e.target.checked ? czSel.add(a.id) : czSel.delete(a.id))); renderCityAreas(); });
      $('#nzz-cz-reload').onclick = () => { if (!running) loadCityAreas(true); };
      $('#nzz-copy').onclick = () => { if (!running) copySelected(false); };
      $('#nzz-del').onclick = () => { if (!running) delSelected(false); };
      $('#nzz-save-names').onclick = () => { if (!running) saveNames(false); };
      $('#nzz-undo-names').onclick = () => { if (running) return; czAreas.forEach((a) => { a.nar = a.ar; a.nen = a.en; }); renderCityAreas(); };
      p._loadCities = async () => {
        try { await loadCities(); fillCities(); $('#nzz-city-msg').textContent = `${CITIES.length} مدينة — اختار واحدة.`; render(); }
        catch (e) { $('#nzz-city-sel').innerHTML = '<option value="" disabled>تعذّر التحميل</option>'; $('#nzz-city-msg').textContent = e.message; }
      };
      p.querySelectorAll('input[name=nzz-src],input[name=nzz-shape]').forEach((i) => i.addEventListener('change', render));
      $('#nzz-pick').onclick = () => $('#nzz-file').click();
      $('#nzz-file').onchange = async (e) => {
        const f = e.target.files[0]; if (!f) return;
        $('#nzz-in').value = await f.text();
        $('#nzz-pick').textContent = f.name;
        p.querySelector('input[name=nzz-src][value=geo]').checked = true;
        render();
      };
    }
    if (isConsole) $('#nzz-city').addEventListener('input', render);

    // ---------- تعديل زونات الفرع — بنكلم نفس الـAPI اللي صفحة الفرع بتستخدمه، فمش لازم تفتح الفرع ----------
    let bz = [], bzBranch = null, BRANCH_LIST = null;
    const branchLabel = (id) => ((BRANCH_LIST || []).find((b) => b.id === id) || {}).name || id;
    const BR_KEY = 'nzt-last-branch-' + HOST;
    async function loadBranchList() {
      const j = await api('/api/v1/branch/branches/index');
      const arr = Array.isArray(j.data) ? j.data : (j.data && j.data.branches) || [];
      BRANCH_LIST = arr.map((b) => ({ id: b.id, name: (typeof b.name === 'string' ? b.name : (b.name && (b.name.ar || b.name.en))) || b.label || b.id }));
      fillBranches();
      const m = location.pathname.match(/\/branches\/([0-9a-f-]{36})/i);
      let pick = m && BRANCH_LIST.some((b) => b.id === m[1]) ? m[1] : null;
      if (!pick) { try { const last = localStorage.getItem(BR_KEY); if (last && BRANCH_LIST.some((b) => b.id === last)) pick = last; } catch (e) { /* ignore */ } }
      if (pick) { $('#nzz-br-sel').value = pick; await selectBranch(pick); }
      else $('#nzz-br-msg').textContent = `${BRANCH_LIST.length} فرع — اختار واحد.`;
    }
    function fillBranches() {
      const q = norm($('#nzz-br-q').value), sel = $('#nzz-br-sel'), cur = sel.value || bzBranch;
      const list = (BRANCH_LIST || []).filter((b) => !q || norm(b.name).includes(q));
      sel.innerHTML = list.map((b) => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('') || '<option value="" disabled>مفيش نتايج</option>';
      if (list.some((b) => b.id === cur)) sel.value = cur;
    }
    async function selectBranch(id) {
      if (bzBranch && bzBranch !== id && bz.some(bzDirty) && !confirm(`فيه ${bz.filter(bzDirty).length} زون متعدّلة في «${branchLabel(bzBranch)}» لسه ما اتحفظتش — تسيبها؟`)) { $('#nzz-br-sel').value = bzBranch; return; }
      bzBranch = id;
      try { localStorage.setItem(BR_KEY, id); } catch (e) { /* ignore */ }
      $('#nzz-br-msg').textContent = 'الفرع: ' + branchLabel(id);
      $('#nzz-bz-title').textContent = 'زونات ' + branchLabel(id);
      await loadBranchZones(true);
    }
    async function loadBranchZones() {
      const box = $('#nzz-bz-list');
      if (!bzBranch) { bz = []; box.innerHTML = '<div class="nzz-msg">اختار الفرع من اليمين.</div>'; updBZ(); return; }
      box.innerHTML = '<div class="nzz-msg">جاري تحميل زونات الفرع...</div>';
      const id = bzBranch;
      try {
        const [b, av] = await Promise.all([api(`/api/v1/branch/branches/${id}?new=1`), api(`/api/v1/branch/branch-areas/available/${id}`)]);
        if (id !== bzBranch) return;
        const bd = b && b.branch_areas ? b : (b && b.data) || {};
        const have = new Map((bd.branch_areas || []).map((x) => [x.area_id, x]));
        // نفس طريقة صفحة الفرع: كل الزونات المتاحة للفرع، واللي مالهاش إعدادات بتبدأ مقفولة بأصفار
        bz = ((av && av.data) || []).map((e) => {
          const n = have.get(e.id) || { delivery_time: 0, delivery_fee: 0, delivery_minimum: 0, delivery_fee_under_minimum: 0, status: 0 };
          const o = { area_id: e.id, name: e.name || (e.names && e.names.ar) || '', ar: (e.names && e.names.ar) || '', en: (e.names && e.names.en) || '', city: e.city_name || '',
            on: !!Number(n.status || 0), locked: !!e.enabled_on_sibling && !Number(n.status || 0),
            time: String(Number(n.delivery_time) || 0), fee: String(Number(n.delivery_fee) || 0), min: String(Number(n.delivery_minimum) || 0), under: String(Number(n.delivery_fee_under_minimum) || 0), busy_to: n.busy_to || null };
          o.n = { on: o.on, time: o.time, fee: o.fee, min: o.min, under: o.under };
          return o;
        }).sort((x, y) => Number(y.on) - Number(x.on) || x.name.localeCompare(y.name, 'ar'));
      } catch (e) { bz = []; box.innerHTML = `<div class="nzz-msg">تعذّر التحميل: ${esc(e.message)}</div>`; updBZ(); return; }
      const cities = [...new Set(bz.map((o) => o.city))].sort((x, y) => x.localeCompare(y, 'ar'));
      const sel = $('#nzz-bz-city'), cur = sel.value;
      sel.innerHTML = '<option value="">كل المدن</option>' + cities.map((c) => `<option value="${esc(c)}">${esc(c || '—')} (${bz.filter((o) => o.city === c).length})</option>`).join('');
      if (cities.includes(cur)) sel.value = cur;
      $('#nzz-br-msg').textContent = `الفرع: ${branchLabel(bzBranch)} — ${bz.length} زون متاحة، مفعّل ${bz.filter((o) => o.on).length}`;
      renderBZ();
      render();
    }
    const BZ_K = ['time', 'fee', 'min', 'under'];
    const bzDirty = (o) => o.n.on !== o.on || BZ_K.some((k) => String(o.n[k]) !== String(o[k]));
    function bzVisible() {
      const c = $('#nzz-bz-city').value, st = radio('nzz-bz-st'), q = norm($('#nzz-bz-q').value);
      return bz.filter((o) => (!c || o.city === c) && (st === 'all' || (st === 'on' ? o.n.on : !o.n.on)) && (!q || norm(o.name).includes(q) || norm(o.ar).includes(q) || norm(o.en).includes(q)));
    }
    function updBZ() {
      const d = bz.filter(bzDirty).length;
      $('#nzz-bz-save').disabled = running || !d;
      $('#nzz-bz-save').textContent = d ? `حفظ التعديلات (${d})` : 'حفظ التعديلات';
      const v = bzVisible();
      $('#nzz-bz-count').textContent = v.length === bz.length ? bz.length : `${v.length} من ${bz.length}`;
      $('#nzz-bz-sum').textContent = `مفعّل ${v.filter((o) => o.n.on).length}` + (d ? ` · متعدّل ${d}` : '');
    }
    function renderBZ() {
      const box = $('#nzz-bz-list');
      box.textContent = '';
      if (!bzBranch) { box.innerHTML = '<div class="nzz-msg">اختار الفرع من اليمين.</div>'; updBZ(); return; }
      if (!bz.length) { box.innerHTML = '<div class="nzz-msg">مفيش زونات متاحة للفرع ده (لازم تتضاف للتاجر من الأدمن الأول).</div>'; updBZ(); return; }
      const list = bzVisible();
      if (!list.length) { box.innerHTML = '<div class="nzz-msg">مفيش نتايج</div>'; updBZ(); return; }
      const head = document.createElement('div');
      head.className = 'nzz-row nzz-row--bz nzz-head';
      ['التفعيل', 'الزون', 'المدينة', 'الوقت (د)', 'السعر', 'الحد الأدنى', 'أقل من الحد'].forEach((h) => { const x = document.createElement('span'); x.textContent = h; head.appendChild(x); });
      box.appendChild(head);
      list.slice(0, 600).forEach((o) => {
        const el = document.createElement('div');
        el.className = 'nzz-row nzz-row--bz' + (o.locked ? ' is-lock' : '');
        el.innerHTML = `<label class="nte-tg"><input type="checkbox"> مفعّلة</label><div class="nzz-name"></div><div class="nzz-sub" style="direction:rtl"></div>
          <input class="nhp-val" data-k="time" type="number" min="0"><input class="nhp-val" data-k="fee" type="number" min="0">
          <input class="nhp-val" data-k="min" type="number" min="0"><input class="nhp-val" data-k="under" type="number" min="0">`;
        el.children[1].textContent = o.name; el.children[1].title = [o.ar, o.en].filter(Boolean).join(' / ');
        el.children[2].textContent = o.city;
        if (o.locked) el.children[2].innerHTML += ' <span class="nzz-lock">مفعّلة في فرع تاني</span>';
        const paint = () => { el.classList.toggle('is-dirty', bzDirty(o)); el.classList.toggle('is-offz', !o.n.on); updBZ(); };
        const cb = el.querySelector('input[type=checkbox]');
        cb.checked = o.n.on; cb.disabled = o.locked && !o.on;
        cb.onchange = () => { o.n.on = cb.checked; paint(); };
        el.querySelectorAll('input[data-k]').forEach((inp) => { inp.value = o.n[inp.dataset.k]; inp.oninput = () => { o.n[inp.dataset.k] = inp.value; paint(); }; });
        box.appendChild(el);
        paint();
      });
      if (list.length > 600) { const m = document.createElement('div'); m.className = 'nzz-msg'; m.textContent = `ظاهر أول 600 من ${list.length} — استخدم البحث أو فلتر المدينة.`; box.appendChild(m); }
      updBZ();
    }
    // نفس طلب «حفظ» في صفحة الفرع: كل زونات الفرع بقيمها (المتعدّلة والباقي زي ما هو)
    async function putBranchAreas() {
      await api('/api/v1/branch/branches/update', 'PUT', {
        id: bzBranch,
        areas: bz.map((o) => ({
          area_id: o.area_id, delivery_time: Number(o.n.time) || 0, delivery_fee: Number(o.n.fee) || 0,
          delivery_minimum: Number(o.n.min) || 0, delivery_fee_under_minimum: Number(o.n.under) || 0,
          status: o.n.on ? 1 : 0, busy_to: o.busy_to || null,
        })),
      });
    }
    async function saveBZ() {
      logBox.textContent = '';
      const todo = bz.filter(bzDirty);
      if (!todo.length) return log('مفيش تعديلات.');
      if (todo.some((o) => o.n.on && (o.n.fee === '' || isNaN(parseFloat(o.n.fee))))) return log('فيه زون مفعّلة من غير سعر — اكتب السعر الأول.');
      if (!confirm(`${IS_PROD ? '⚠ أنت على البرودكشن.\n' : ''}هحفظ تعديلات ${todo.length} زون في «${branchLabel(bzBranch)}».`)) return;
      busy(true);
      try {
        await putBranchAreas();
        log(`✔ اتحفظ ${todo.length} زون في «${branchLabel(bzBranch)}».`);
        await loadBranchZones(true);
      } catch (e) { log('✖ ' + e.message); }
      finally { busy(false); updBZ(); }
    }
    if (isConsole) {
      $('#nzz-br-q').addEventListener('input', fillBranches);
      $('#nzz-br-sel').addEventListener('change', () => { const id = $('#nzz-br-sel').value; if (id && id !== bzBranch && !running) selectBranch(id); });
      ['#nzz-bz-city'].forEach((x) => $(x).addEventListener('change', renderBZ));
      p.querySelectorAll('input[name=nzz-bz-st]').forEach((x) => x.addEventListener('change', renderBZ));
      $('#nzz-bz-q').addEventListener('input', renderBZ);
      $('#nzz-bz-reload').onclick = () => { if (!running) loadBranchZones(true); };
      $('#nzz-bz-reset').onclick = () => { if (running) return; bz.forEach((o) => { o.n = { on: o.on, time: o.time, fee: o.fee, min: o.min, under: o.under }; }); renderBZ(); };
      $('#nzz-bz-apply').onclick = () => {
        const v = { fee: $('#nzz-bz-fee').value, time: $('#nzz-bz-time').value, min: $('#nzz-bz-min').value, under: $('#nzz-bz-under').value };
        if (Object.values(v).every((x) => x === '')) return log('اكتب السعر أو الوقت أو الحد الأدنى الأول.');
        bzVisible().forEach((o) => BZ_K.forEach((k) => { if (v[k] !== '') o.n[k] = v[k]; }));
        renderBZ();
      };
      $('#nzz-bz-on').onclick = () => { bzVisible().forEach((o) => { if (!(o.locked && !o.on)) o.n.on = true; }); renderBZ(); };
      $('#nzz-bz-off').onclick = () => { bzVisible().forEach((o) => (o.n.on = false)); renderBZ(); };
      $('#nzz-bz-save').onclick = () => { if (!running) saveBZ(); };
    }
    // ---------- زونات تاجر (Allowed zones) — نفس طلبات dialog «Allowed zones» في Featured ----------
    let TENANTS = null, tnSlug = null, tnHave = null, tnRows = [];
    const AREA_CACHE = new Map(); // cityId -> areas
    async function cityAreas(id) { if (!AREA_CACHE.has(id)) AREA_CACHE.set(id, await loadAreas(id)); return AREA_CACHE.get(id); }
    const tnLabel = (slug) => { const t = (TENANTS || []).find((x) => x.slug === slug); return t ? `${t.name} (${t.slug})` : slug; };
    async function loadTenants() {
      if (TENANTS) return;
      const j = await api('/api/v1/tenant/super-tenant/directory');
      TENANTS = ((j && j.data) || []).map((t) => ({ slug: t.tenant_slug, name: (typeof t.tenant_name === 'string' ? t.tenant_name : (t.tenant_name && (t.tenant_name.ar || t.tenant_name.en))) || t.tenant_slug })).filter((t) => t.slug)
        .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
      fillTenants();
      $('#nzz-tn-msg').textContent = `${TENANTS.length} تاجر.`;
    }
    function fillTenants() {
      const q = norm($('#nzz-tn-q').value), sel = $('#nzz-tn-sel'), cur = sel.value || tnSlug;
      const list = (TENANTS || []).filter((t) => !q || norm(t.name).includes(q) || norm(t.slug).includes(q));
      sel.innerHTML = list.map((t) => `<option value="${esc(t.slug)}">${esc(t.name)} — ${esc(t.slug)}</option>`).join('') || `<option value="${esc($('#nzz-tn-q').value.trim())}">استخدم «${esc($('#nzz-tn-q').value.trim())}» كـ slug</option>`;
      if ([...sel.options].some((o) => o.value === cur)) sel.value = cur;
    }
    // كل زونات الأدمن (id → اسم ومدينة) — نفس اللي dialog «Allowed zones» بيحمّله
    let ALL_AREAS = null;
    async function loadAllAreas(onProgress) {
      if (ALL_AREAS) return ALL_AREAS;
      const m = new Map();
      for (let page = 1; page <= 100; page++) {
        const j = await api(`/api/v1/branch/areas?lean=1&per_page=500&page=${page}`);
        ((j && j.data) || []).forEach((a) => m.set(a.id, { id: a.id, ar: (a.names && a.names.ar) || (typeof a.name === 'string' ? a.name : '') || '', en: (a.names && a.names.en) || '', city: a.city_id }));
        const last = Number((j && j.meta && j.meta.last_page) || 1);
        if (onProgress) onProgress(page, last);
        if (page >= last) break;
      }
      ALL_AREAS = m;
      return m;
    }
    const tnSel = new Set();
    function haveRows() {
      if (!tnHave) return [];
      return [...tnHave].map((id) => { const a = ALL_AREAS && ALL_AREAS.get(id); return { id, ar: a ? a.ar : '', en: a ? a.en : '', city: a ? a.city : '', unknown: !a }; })
        .sort((x, y) => cityLabel(x.city).localeCompare(cityLabel(y.city), 'ar') || x.ar.localeCompare(y.ar, 'ar', { numeric: true }));
    }
    function haveVisible() {
      const q = norm($('#nzz-tn-hq').value), c = $('#nzz-tn-hcity').value;
      return haveRows().filter((r) => (!c || r.city === c) && (!q || norm(r.ar).includes(q) || norm(r.en).includes(q) || norm(cityLabel(r.city)).includes(q)));
    }
    async function renderHave() {
      const box = $('#nzz-tn-list');
      if (!tnSlug) { box.innerHTML = '<div class="nzz-msg">اختار التاجر.</div>'; return; }
      if (!tnHave) { box.innerHTML = '<div class="nzz-msg">جاري قراءة زونات التاجر...</div>'; return; }
      if (!ALL_AREAS) {
        box.innerHTML = '<div class="nzz-msg">جاري تحميل أسماء الزونات من الأدمن...</div>';
        try { if (!CITIES) await loadCities(); await loadAllAreas((pg, last) => { box.innerHTML = `<div class="nzz-msg">جاري تحميل أسماء الزونات... ${pg}/${last}</div>`; }); }
        catch (e) { box.innerHTML = `<div class="nzz-msg">تعذّر تحميل أسماء الزونات: ${esc(e.message)}</div>`; return; }
      }
      const all = haveRows();
      const cities = [...new Set(all.map((r) => r.city))];
      const hc = $('#nzz-tn-hcity'), cur = hc.value;
      hc.innerHTML = '<option value="">كل المدن</option>' + cities.map((c) => `<option value="${esc(c)}">${esc(c ? cityLabel(c) : 'مش معروفة')} (${all.filter((r) => r.city === c).length})</option>`).join('');
      if (cities.includes(cur)) hc.value = cur;
      const list = haveVisible();
      box.textContent = '';
      $('#nzz-tn-count').textContent = list.length === all.length ? all.length : `${list.length} من ${all.length}`;
      $('#nzz-tn-sum').textContent = tnSel.size ? `محدد ${tnSel.size}` : '';
      $('#nzz-tn-remove').disabled = running || !tnSel.size;
      if (!all.length) { box.innerHTML = '<div class="nzz-msg">التاجر ده مالوش زونات مسموحة.</div>'; return; }
      const head = document.createElement('div'); head.className = 'nzz-row nzz-row--have nzz-head';
      ['', 'الزون', 'English', 'المدينة'].forEach((h) => { const x = document.createElement('span'); x.textContent = h; head.appendChild(x); });
      box.appendChild(head);
      list.slice(0, 1500).forEach((r) => {
        const el = document.createElement('div'); el.className = 'nzz-row nzz-row--have';
        el.innerHTML = '<input type="checkbox"><div class="nzz-name"></div><div class="nzz-sub"></div><div class="nzz-sub" style="direction:rtl"></div>';
        el.children[1].textContent = r.unknown ? '(زون مش موجودة في الأدمن) ' + r.id : r.ar;
        el.children[2].textContent = r.en; el.children[3].textContent = r.city ? cityLabel(r.city) : '—';
        const cb = el.firstElementChild;
        const set = (v) => { if (v) tnSel.add(r.id); else tnSel.delete(r.id); cb.checked = v; el.classList.toggle('is-sel', v); $('#nzz-tn-sum').textContent = tnSel.size ? `محدد ${tnSel.size}` : ''; $('#nzz-tn-remove').disabled = running || !tnSel.size; };
        set(tnSel.has(r.id));
        cb.onclick = (e) => { e.stopPropagation(); set(cb.checked); };
        el.onclick = () => set(!tnSel.has(r.id));
        box.appendChild(el);
      });
      if (list.length > 1500) { const m = document.createElement('div'); m.className = 'nzz-msg'; m.textContent = `ظاهر أول 1500 من ${list.length} — استخدم البحث أو المدينة.`; box.appendChild(m); }
    }
    const tnView = () => radio('nzz-tn-view');
    function tnRefresh() { if (tnView() === 'have') renderHave(); else renderTenant(); }
    async function removeSelected() {
      logBox.textContent = '';
      if (!tnSlug || !tnSel.size) return;
      const names = [...tnSel].slice(0, 8).map((id) => { const a = ALL_AREAS && ALL_AREAS.get(id); return a ? a.ar : id; });
      if (!confirm(`${IS_PROD ? '⚠ أنت على البرودكشن.\n' : ''}هشيل ${tnSel.size} زون من الزونات المسموحة لـ «${tnLabel(tnSlug)}»:\n${names.join('، ')}${tnSel.size > 8 ? ' ...' : ''}\n\nالزونات دي هتختفي من فروع التاجر. تكمل؟`)) return;
      busy(true);
      try {
        const fresh = new Set(((await api('/api/v1/branch/op/tenant-areas/' + encodeURIComponent(tnSlug))) || {}).data || []);
        const ids = [...fresh].filter((x) => !tnSel.has(x));
        await api('/api/v1/branch/op/tenant-areas/' + encodeURIComponent(tnSlug), 'PUT', { area_ids: ids });
        tnHave = new Set(((await api('/api/v1/branch/op/tenant-areas/' + encodeURIComponent(tnSlug))) || {}).data || []);
        const still = [...tnSel].filter((x) => tnHave.has(x)).length;
        log(`✔ Zones updated — اتشال ${tnSel.size - still} زون. التاجر دلوقتي عنده ${tnHave.size}.` + (still ? ` (${still} لسه موجودين!)` : ''));
        tnSel.clear();
        $('#nzz-tn-msg').textContent = `${tnLabel(tnSlug)} — عنده ${tnHave.size} زون مسموحة.`;
      } catch (e) { log('✖ ' + e.message); }
      finally { busy(false); renderHave(); }
    }

    async function pickTenant(slug) {
      tnSel.clear();
      tnSlug = slug; tnHave = null;
      $('#nzz-tn-title').textContent = 'زونات التاجر: ' + tnLabel(slug);
      $('#nzz-tn-msg').textContent = 'جاري قراءة زونات التاجر...';
      try { const j = await api('/api/v1/branch/op/tenant-areas/' + encodeURIComponent(slug)); tnHave = new Set((j && j.data) || []); $('#nzz-tn-msg').textContent = `${tnLabel(slug)} — عنده ${tnHave.size} زون مسموحة.`; }
      catch (e) { $('#nzz-tn-msg').textContent = 'تعذّر قراءة زونات التاجر: ' + e.message; }
      if (tnView() === 'have') renderHave(); else await previewTenant();
    }
    const TN_COLS = { branch: ['الفرع', 'branch'], zone: ['اسم الزون', 'الزون', 'المنطقة', 'zone', 'area'], price: ['السعر', 'الرسوم', 'سعر التوصيل', 'price', 'fee'], city: ['المدينة', 'city'] };
    function parseTenantSheet(text) {
      const lines = String(text || '').replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
      if (!lines.length) return [];
      const sep = lines[0].includes('\t') ? '\t' : ',';
      const split = (l) => { if (sep === '\t') return l.split('\t').map((x) => x.trim()); const o = []; let c = '', q = false; for (let i = 0; i < l.length; i++) { const ch = l[i]; if (q) { if (ch === '"' && l[i + 1] === '"') { c += '"'; i++; } else if (ch === '"') q = false; else c += ch; } else if (ch === '"') q = true; else if (ch === sep) { o.push(c.trim()); c = ''; } else c += ch; } o.push(c.trim()); return o; };
      const rows = lines.map(split);
      const keyOf = (h) => Object.keys(TN_COLS).find((k) => TN_COLS[k].some((a) => norm(a) === norm(h)));
      let order = ['branch', 'zone', 'price', 'city'];
      if (rows[0].some((h) => keyOf(h))) order = rows.shift().map(keyOf);
      return rows.map((r) => { const o = {}; order.forEach((k, i) => { if (k) o[k] = r[i] || ''; }); return o; }).filter((o) => o.zone);
    }
    function findCity(v) {
      const n = norm(v); if (!n) return null;
      const L = CITIES || [];
      return L.find((c) => c.id === v.trim() || norm(c.ar) === n || norm(c.en) === n) || (L.filter((c) => norm(c.ar).includes(n) || norm(c.en).includes(n)).length === 1 ? L.find((c) => norm(c.ar).includes(n) || norm(c.en).includes(n)) : null);
    }
    async function previewTenant() {
      const box = $('#nzz-tn-list');
      const rows = parseTenantSheet($('#nzz-tn-in').value);
      if (rows.length && tnView() !== 'sheet') p.querySelector('input[name=nzz-tn-view][value=sheet]').checked = true;
      tnRows = [];
      if (!rows.length) { if (tnView() === 'have') return renderHave(); box.innerHTML = '<div class="nzz-msg">الصق الشيت أو اسحب ملف CSV على اليمين.</div>'; $('#nzz-tn-count').textContent = '0'; $('#nzz-tn-sum').textContent = ''; return; }
      box.innerHTML = '<div class="nzz-msg">جاري مطابقة الزونات بمدنها...</div>';
      if (!CITIES) { try { await loadCities(); } catch (e) { box.innerHTML = `<div class="nzz-msg">تعذّر تحميل المدن: ${esc(e.message)}</div>`; return; } }
      for (const o of rows) {
        const r = { o, status: '', reason: '', area: null, city: null };
        const c = findCity(o.city);
        if (!o.city) { r.status = 'bad'; r.reason = 'المدينة فاضية في الشيت'; }
        else if (!c) { r.status = 'bad'; r.reason = 'المدينة مش موجودة في الأدمن: ' + o.city; }
        else {
          r.city = c;
          let areas = [];
          try { areas = await cityAreas(c.id); } catch (e) { r.status = 'bad'; r.reason = 'تعذّر تحميل زونات المدينة'; }
          if (!r.status) {
            const n = norm(o.zone);
            let m = areas.filter((a) => norm(a.ar) === n || norm(a.en) === n);
            if (!m.length) {
              const near = areas.filter((a) => norm(a.ar).includes(n) || norm(a.en).includes(n) || (norm(a.ar) && n.includes(norm(a.ar))));
              r.status = 'bad'; r.reason = 'مش موجودة في المدينة' + (near.length ? ' — قريب منها: ' + near.slice(0, 3).map((a) => a.ar || a.en).join('، ') : '');
            } else if (m.length > 1) { r.status = 'mid'; r.reason = `فيه ${m.length} زون بنفس الاسم في المدينة — مش هتتضاف`; }
            else { r.area = m[0]; r.status = tnHave && tnHave.has(m[0].id) ? 'have' : 'new'; }
          }
        }
        tnRows.push(r);
      }
      renderTenant();
    }
    function renderTenant() {
      const box = $('#nzz-tn-list');
      box.textContent = '';
      const head = document.createElement('div');
      head.className = 'nzz-row nzz-row--ten nzz-head';
      ['#', 'الفرع', 'الزون', 'المدينة', 'السعر', 'الحالة'].forEach((h) => { const x = document.createElement('span'); x.textContent = h; head.appendChild(x); });
      box.appendChild(head);
      tnRows.forEach((r, i) => {
        const el = document.createElement('div');
        el.className = 'nzz-row nzz-row--ten';
        el.innerHTML = '<span class="nzz-n"></span><div class="nzz-name"></div><div class="nzz-name"></div><div class="nzz-sub" style="direction:rtl"></div><div class="nzz-price"></div><span></span>';
        el.children[0].textContent = i + 1; el.children[1].textContent = r.o.branch || '—';
        el.children[2].textContent = r.o.zone; el.children[2].title = r.area ? `${r.area.ar} / ${r.area.en}` : '';
        el.children[3].textContent = r.city ? (r.city.ar || r.city.en) : r.o.city;
        el.children[4].textContent = r.o.price;
        const b = el.children[5]; r.b = b;
        const map = { new: ['ok', tnHave ? 'هتتضاف' : 'موجودة في الأدمن'], have: ['wait', 'مضافة للتاجر قبل كده'], bad: ['bad', r.reason], mid: ['mid', r.reason] };
        const [c, t] = map[r.status] || ['wait', r.status]; badge(b, c, t); b.title = r.reason || t;
        box.appendChild(el);
      });
      const nw = new Set(tnRows.filter((r) => r.status === 'new').map((r) => r.area.id)).size;
      const hv = tnRows.filter((r) => r.status === 'have').length, bad = tnRows.filter((r) => r.status === 'bad' || r.status === 'mid').length;
      $('#nzz-tn-count').textContent = tnRows.length;
      $('#nzz-tn-sum').textContent = `جديد ${nw} · موجود عند التاجر ${hv} · مش لاقيها ${bad}` + (tnHave ? ` · التاجر بعد الحفظ: ${tnHave.size + nw} زون` : ' · اختار التاجر');
    }
    async function runTenant() {
      logBox.textContent = '';
      if (!tnSlug) return log('اختار التاجر الأول.');
      if (!tnHave) return log('ما قدرتش أقرا زونات التاجر الحالية — مش هحفظ عشان ما أمسحش حاجة. اعمل Refresh وجرّب تاني.');
      await previewTenant();
      const add = [...new Set(tnRows.filter((r) => r.status === 'new').map((r) => r.area.id))];
      const bad = tnRows.filter((r) => r.status === 'bad' || r.status === 'mid');
      if (!add.length) { log('مفيش زونات جديدة تتضاف' + (bad.length ? ` (${bad.length} مش لاقيها — شوف المعاينة).` : '.')); finishTenantReport(); return; }
      if (!confirm(`${IS_PROD ? '⚠ أنت على البرودكشن.\n' : ''}التاجر: ${tnLabel(tnSlug)}\nعنده ${tnHave.size} زون، هضيف ${add.length} جديدة → ${tnHave.size + add.length}.${bad.length ? `\n(${bad.length} صف مش لاقي زونه — مش هيتضاف)` : ''}\n\nتكمل؟`)) return;
      busy(true);
      try {
        const fresh = await api('/api/v1/branch/op/tenant-areas/' + encodeURIComponent(tnSlug)); // آخر نسخة قبل الحفظ
        const before = new Set((fresh && fresh.data) || []);
        const ids = [...new Set([...before, ...add])];
        await api('/api/v1/branch/op/tenant-areas/' + encodeURIComponent(tnSlug), 'PUT', { area_ids: ids });
        const after = new Set(((await api('/api/v1/branch/op/tenant-areas/' + encodeURIComponent(tnSlug))) || {}).data || []);
        const lostOld = [...before].filter((x) => !after.has(x)), missingNew = add.filter((x) => !after.has(x));
        tnHave = after;
        tnRows.forEach((r) => { if (r.status === 'new') { if (after.has(r.area.id)) { r.status = 'added'; badge(r.b, 'ok', 'اتضافت ✔'); } else { r.status = 'fail'; badge(r.b, 'bad', 'ما اتضافتش'); } } });
        log(`✔ Zones updated — التاجر دلوقتي عنده ${after.size} زون (كان ${before.size}).`);
        if (missingNew.length) log(`⚠ ${missingNew.length} زون ما ظهرتش بعد الحفظ.`);
        if (lostOld.length) log(`⚠ ${lostOld.length} زون قديمة مش ظاهرة بعد الحفظ — راجعها!`);
        $('#nzz-tn-msg').textContent = `${tnLabel(tnSlug)} — عنده ${after.size} زون مسموحة.`;
      } catch (e) { log('✖ ' + e.message); }
      finally { busy(false); finishTenantReport(); }
    }
    function finishTenantReport() {
      const st = { new: 'هتتضاف', added: 'اتضافت', have: 'كانت مضافة', bad: 'مش لاقيها', mid: 'مش متأكد', fail: 'فشل' };
      report = tnRows.map((r) => ({ z: { ar: r.o.zone, en: r.o.branch ? 'الفرع: ' + r.o.branch : '', city: r.city ? r.city.id : r.o.city }, status: st[r.status] || r.status, reason: r.reason }));
      lastFailed = []; lastVerb = 'زونات تاجر';
      showAfter();
    }
    function downloadConsoleSheet() {
      if (!tnRows.length) return log('مفيش شيت.');
      const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
      const ok = tnRows.filter((r) => r.area);
      const lines = [['الفرع', 'اسم الزون', 'السعر', 'المدينة', 'area_id'].map(q).join(',')].concat(ok.map((r) => [r.o.branch, r.area.ar || r.o.zone, r.o.price, r.city ? (r.city.ar || r.city.en) : r.o.city, r.area.id].map(q).join(',')));
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
      a.download = `console-zones-${tnSlug || 'tenant'}.csv`;
      document.body.appendChild(a); a.click(); a.remove();
      log(`نزل ${ok.length} صف — ارفعه في سكريبت «زونات التوصيل في الفرع» في الكونسول (بعد Open Dashboard).`);
    }
    if (isAdmin) {
      $('#nzz-tn-q').addEventListener('input', fillTenants);
      $('#nzz-tn-sel').addEventListener('change', () => { const v = $('#nzz-tn-sel').value; if (v && !running) pickTenant(v); });
      let tnT = null;
      $('#nzz-tn-in').addEventListener('input', () => { clearTimeout(tnT); tnT = setTimeout(previewTenant, 500); });
      $('#nzz-tn-pick').onclick = () => $('#nzz-tn-file').click();
      $('#nzz-tn-file').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; $('#nzz-tn-in').value = await f.text(); $('#nzz-tn-pick').textContent = f.name; e.target.value = ''; previewTenant(); };
      const dz = $('#nzz-tn-drop');
      ['dragenter', 'dragover'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('is-over'); }));
      ['dragleave', 'dragend'].forEach((ev) => dz.addEventListener(ev, () => dz.classList.remove('is-over')));
      dz.addEventListener('drop', async (e) => { e.preventDefault(); dz.classList.remove('is-over'); const f = e.dataTransfer.files && e.dataTransfer.files[0]; if (!f) return; if (/\.xlsx?$/i.test(f.name)) return log('احفظ الشيت CSV الأول.'); $('#nzz-tn-in').value = await f.text(); previewTenant(); });
      $('#nzz-tn-run').onclick = () => { if (!running) runTenant(); };
      p.querySelectorAll('input[name=nzz-tn-view]').forEach((i) => i.addEventListener('change', () => { if (tnView() === 'have') renderHave(); else previewTenant(); }));
      $('#nzz-tn-hq').addEventListener('input', renderHave);
      $('#nzz-tn-hcity').addEventListener('change', renderHave);
      $('#nzz-tn-hall').addEventListener('change', (e) => { haveVisible().forEach((r) => (e.target.checked ? tnSel.add(r.id) : tnSel.delete(r.id))); renderHave(); });
      $('#nzz-tn-remove').onclick = () => { if (!running) removeSelected(); };
      $('#nzz-tn-console').onclick = downloadConsoleSheet;
      p.querySelectorAll('input[name=nzz-tab]').forEach((i) => i.addEventListener('change', () => { if (radio('nzz-tab') === 'tenant') loadTenants().catch((e) => { $('#nzz-tn-msg').textContent = 'تعذّر تحميل التجار: ' + e.message; }); }));
    }

    $('#nzz-run').onclick = () => run(false);
    $('#nzz-retry').onclick = () => { if (running) return; if (lastVerb === 'زونات تاجر') return runTenant(); if (lastVerb === 'حذف') delSelected(true); else if (lastVerb === 'تعديل أسماء') saveNames(true); else if (lastVerb === 'نسخ') copySelected(true); else run(true); };
    $('#nzz-csv').onclick = downloadReport;
    $('#nzz-xlsx').onclick = () => saveXlsx([['#', 'الاسم العربي', 'الاسم الإنجليزي', 'المدينة', 'الحالة', 'السبب']].concat(report.map((r, i) => [i + 1, r.z.ar, r.z.en, cityLabel(r.z.city), r.status, r.reason])), 'zones-report', 'تقرير ' + lastVerb);
    $('#nzz-stop').onclick = () => (stop = true);
    $('#nzz-close').onclick = () => { if (!running) p.style.display = 'none'; };
    p._open = () => {
      p.style.display = 'flex';
      if (isAdmin && !CITIES) p._loadCities();
      render();
      if (isConsole && !BRANCH_LIST) loadBranchList().catch((e) => { $('#nzz-br-sel').innerHTML = '<option value="" disabled>تعذّر التحميل</option>'; $('#nzz-br-msg').textContent = e.message; });
    };
    return p;
  }

  // ---------- زرار الفتح ----------
  // ---------- زرار الفتح ----------
  // مكانه الافتراضي في نص الهيدر فوق (فاضي في الأدمن والكونسول). تقدر تسحبه لأي مكان فاضي وبيفتكر مكانه، وكليك يمين يرجّعه.
  const POS_KEY = 'nzt-fab-pos-' + location.host;
  function placeFab(f) {
    let pos = null;
    try { pos = JSON.parse(localStorage.getItem(POS_KEY) || 'null'); } catch (e) { /* ignore */ }
    if (pos && typeof pos.x === 'number') {
      const x = Math.min(Math.max(4, pos.x * innerWidth), innerWidth - f.offsetWidth - 4);
      const y = Math.min(Math.max(4, pos.y * innerHeight), innerHeight - f.offsetHeight - 4);
      f.style.left = x + 'px'; f.style.top = y + 'px';
    } else { f.style.left = ''; f.style.top = ''; }
  }
  function buildFab() {
    if (!document.body || document.getElementById(FAB_ID)) return;
    injectStyle();
    const f = document.createElement('button');
    f.id = FAB_ID; f.type = 'button';
    f.title = (isAdmin ? 'رسم زونات' : 'تفعيل وتسعير زونات') + ' — اسحبه لأي مكان فاضي، وكليك يمين يرجّعه مكانه';
    f.innerHTML = icon(20);
    let drag = null, moved = false;
    f.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const r = f.getBoundingClientRect();
      drag = { dx: e.clientX - r.left, dy: e.clientY - r.top, sx: e.clientX, sy: e.clientY };
      moved = false;
      f.setPointerCapture(e.pointerId);
    });
    f.addEventListener('pointermove', (e) => {
      if (!drag) return;
      if (!moved && Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) < 5) return;
      moved = true; f.classList.add('is-drag');
      const x = Math.min(Math.max(4, e.clientX - drag.dx), innerWidth - f.offsetWidth - 4);
      const y = Math.min(Math.max(4, e.clientY - drag.dy), innerHeight - f.offsetHeight - 4);
      f.style.left = x + 'px'; f.style.top = y + 'px';
    });
    f.addEventListener('pointerup', () => {
      if (drag && moved) {
        const r = f.getBoundingClientRect();
        try { localStorage.setItem(POS_KEY, JSON.stringify({ x: r.left / innerWidth, y: r.top / innerHeight })); } catch (e) { /* ignore */ }
      }
      drag = null; f.classList.remove('is-drag');
    });
    f.addEventListener('click', (e) => {
      if (moved) { moved = false; e.preventDefault(); return; }
      const p = buildPanel();
      if (p.style.display === 'flex') p.style.display = 'none';
      else p._open();
    });
    f.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      try { localStorage.removeItem(POS_KEY); } catch (e) { /* ignore */ }
      placeFab(f);
      const p = document.getElementById(PANEL_ID); if (p) p.style.display = 'none';
    });
    document.body.appendChild(f);
    placeFab(f);
  }
  addEventListener('resize', () => { const f = document.getElementById(FAB_ID); if (f) placeFab(f); });
  setInterval(buildFab, 1000);
  buildFab();
})();

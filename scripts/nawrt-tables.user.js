// ==UserScript==
// @name         Nawrt – مناطق وطاولات (إضافة + تعديل + QR)
// @namespace    mahmoud.nawrt.tools
// @version      2.5
// @updateURL    https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-tables.user.js
// @downloadURL  https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-tables.user.js
// @description  إضافة مناطق وطاولات بالترقيم، تعديل/حذف طاولات المناطق الموجودة، إتاحة المنطقة/الطاولة للحجز أو لنقطة البيع، وتنزيل QR كل الطاولات في ZIP مقسّم بالمناطق
// @match        https://console.kattoya.com/*
// @match        https://console.nawrt.com/*
// @require      https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js
// @run-at       document-start
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  const API_HOST = /(^|\.)nawrt\.com$/.test(location.host) ? 'api.nawrt.com' : 'api.kattoya.com'; // برودكشن أو ستيج
  const API = 'https://' + API_HOST;
  const PANEL_ID = 'nawrt-tables-panel';
  const FAB_ID = 'nawrt-tables-fab';
  const STYLE_ID = 'nzt-style';

  // ---------- التقاط هيدرز الدخول من طلبات الكونسول نفسه ----------
  let HDRS = null;
  const _fetch = window.fetch;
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

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function waitFor(fn, timeout = 8000, step = 100) {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) { const v = fn(); if (v) return v; await sleep(step); }
    return null;
  }

  async function api(path, method, body) {
    if (!HDRS) await waitFor(() => HDRS, 5000);
    if (!HDRS) throw new Error('لسه ما التقطتش بيانات الدخول — اعمل Refresh للصفحة وجرّب تاني');
    const headers = Object.assign({}, HDRS);
    if (body) headers['content-type'] = 'application/json';
    const r = await _fetch(API + path, { method: method || 'GET', headers, body: body ? JSON.stringify(body) : undefined });
    let j = null;
    try { j = await r.json(); } catch (e) { /* no body */ }
    if (!r.ok) throw new Error(`HTTP ${r.status}${j && j.message ? ' — ' + j.message : ''}`);
    return j;
  }

  const norm = (s) => (s || '').replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim().toLowerCase();
  const lname = (n) => (typeof n === 'string' ? n : (n && (n.ar || n.en)) || '');
  const byName = (a, b) => (a.ar || '').localeCompare(b.ar || '', 'ar', { numeric: true });
  const safeName = (s) => (s || 'x').replace(/[\\/:*?"<>|]+/g, '-').trim().slice(0, 60) || 'x';
  const frontDomain = () => {
    try { const d = window.__NUXT__.config.public.frontendDomain; if (d) return d.replace(/\/$/, ''); } catch (e) { /* ignore */ }
    return /(^|\.)nawrt\.com$/.test(location.host) ? 'https://nawrt.com' : 'https://kattoya.com';
  };

  // ---------- ZIP (بدون ضغط، بدون مكتبات) ----------
  const CRC_T = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = (u8) => { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC_T[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  async function makeZip(files) {
    const enc = new TextEncoder(), parts = [], central = [];
    let off = 0;
    const d = new Date();
    const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    for (const f of files) {
      const data = new Uint8Array(await f.blob.arrayBuffer());
      const name = enc.encode(f.name), crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
      lh.setUint16(10, time, true); lh.setUint16(12, date, true);
      lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true);
      lh.setUint16(26, name.length, true);
      parts.push(lh.buffer, name, data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
      ch.setUint16(12, time, true); ch.setUint16(14, date, true);
      ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true);
      ch.setUint16(28, name.length, true); ch.setUint32(42, off, true);
      central.push(ch.buffer, name);
      off += 30 + name.length + data.length;
    }
    const csize = central.reduce((a, b) => a + (b.byteLength || b.length), 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
    end.setUint32(12, csize, true); end.setUint32(16, off, true);
    return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
  }
  function saveBlob(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }

  // ---------- QR: بنولّده محليًا من رابط الطاولة (نفس رابط نورت: /t/<qr_code>) ----------
  function qrBlob(text, label) {
    if (typeof qrcode !== 'function') throw new Error('مكتبة QR ما اتحمّلتش — اتأكد إن سطر @require موجود في السكريبت');
    const q = qrcode(0, 'M'); q.addData(text); q.make();
    const n = q.getModuleCount(), quiet = 4;
    const scale = Math.max(6, Math.floor(1000 / (n + quiet * 2)));
    const size = (n + quiet * 2) * scale;
    const extra = label ? Math.round(size * 0.13) : 0;
    const cv = document.createElement('canvas');
    cv.width = size; cv.height = size + extra;
    const g = cv.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
    g.fillStyle = '#000';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) g.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);
    if (label) {
      g.font = `700 ${Math.round(extra * 0.55)}px "IBM Plex Sans Arabic", Tahoma, sans-serif`;
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.direction = 'rtl';
      g.fillText(label, size / 2, size + extra * 0.3);
    }
    return new Promise((res) => cv.toBlob(res, 'image/png'));
  }
  async function qrFiles(sec, tables, files, withLabel, log) {
    const dom = frontDomain();
    let n = 0;
    for (const t of tables.slice().sort(byName)) {
      if (!t.qr_code) { log(`   – ${t.ar}: مالهاش qr_code، اتخطّيت`); continue; }
      files.push({ name: `${safeName(sec.ar)}/${safeName(t.ar)}.png`, blob: await qrBlob(`${dom}/t/${t.qr_code}`, withLabel ? t.ar : '') });
      n++;
    }
    return n;
  }
  async function downloadQrZip(branchName, files, log) {
    if (!files.length) return log('مفيش QR اتجمّع.');
    saveBlob(await makeZip(files), `qr-${safeName(branchName)}-${new Date().toISOString().slice(0, 10)}.zip`);
    log(`💾 اتحفظ ZIP فيه ${files.length} كود QR (في التنزيلات).`);
  }

  // ---------- قراءة البيانات ----------
  async function loadBranches() {
    const j = await api('/api/v1/branch/branches');
    return (j.data || []).map((b) => ({ id: b.id, name: lname(b.name) || b.id }));
  }
  const flag = (v) => (v == null ? true : !!Number(v)); // نفس منطق الكونسول: فاضي = متاح
  async function loadSections(branchId) {
    const j = await api('/api/v1/branch/sections?filter%5Bbranch_id%5D=' + encodeURIComponent(branchId));
    return (j.data || []).map((s) => ({ id: s.id, ar: (s.names && s.names.ar) || lname(s.name), en: (s.names && s.names.en) || '', count: s.tablesCount || 0, names: s.names, status: flag(s.status), pos: flag(s.pos_available) }));
  }
  async function loadTables(sectionId) {
    const j = await api('/api/v1/branch/sections/' + sectionId);
    return ((j.data && j.data.tables) || []).map((t) => ({
      id: t.id, ar: (t.names && t.names.ar) || lname(t.name), en: (t.names && t.names.en) || '',
      cap: t.capacity || 1, from: t.allow_from || 0, to: t.allow_to || 0,
      active: flag(t.status), online: !!Number(t.allow_online_reservation), pos: flag(t.pos_available),
      qr_code: t.qr_code, section_id: t.section_id, branch_id: t.branch_id,
      description: (t.descriptions && !Array.isArray(t.descriptions)) ? t.descriptions : { ar: t.description || '', en: '' },
    })).sort(byName);
  }

  // ---------- الواجهة (هوية نورت) ----------
  const ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="{S}" height="{S}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M3 9h18"/><path d="M5 9l-1 11"/><path d="M19 9l1 11"/><path d="M12 9v11"/><path d="M4 9c0-2 3.5-4 8-4s8 2 8 4"/></svg>';
  const icon = (n) => ICON.replace(/\{S\}/g, n);

  function injectStyle() {
    if (document.getElementById(STYLE_ID) || !document.head) return;
    const P = '#' + PANEL_ID;
    const st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = `
#${FAB_ID}{position:fixed;left:16px;bottom:240px;z-index:99998;width:46px;height:46px;border-radius:50%;border:0;padding:0;
  display:flex;align-items:center;justify-content:center;cursor:pointer;color:#fff;
  background:var(--primary_color,#b42025);box-shadow:0 4px 14px rgba(var(--primary_color_rgb,180,32,37),.4);transition:background .15s,transform .15s}
#${FAB_ID}:hover{background:var(--primary_color_hover,#8f181c);transform:translateY(-1px)}

${P}{position:fixed;inset:0;z-index:99999;display:none;align-items:center;justify-content:center;background:rgba(0,0,0,.5);
  font-family:"IBM Plex Sans Arabic",sans-serif;font-size:14px;color:var(--text_body,#5e5873);direction:rtl}
${P} *{box-sizing:border-box;font-family:inherit}
${P} .nhp-box{width:min(1180px,96vw);height:min(88vh,820px);background:#fff;border-radius:16px;
  box-shadow:0 20px 60px rgba(15,23,42,.35);display:flex;flex-direction:column;overflow:hidden}
${P} .nhp-top{display:flex;align-items:center;gap:12px;padding:14px 20px;border-bottom:1px solid #eef0f4}
${P} .nhp-top-icon{width:40px;height:40px;border-radius:12px;display:flex;align-items:center;justify-content:center;
  background:rgba(var(--primary_color_rgb,180,32,37),.1);color:var(--primary_color,#b42025);flex:none}
${P} .nhp-eyebrow{font-size:10px;font-weight:700;letter-spacing:.6px;color:#94a3b8}
${P} .nhp-title{font-size:16px;font-weight:700;color:#0f172a;line-height:1.3}
${P} .nhp-x{margin-inline-start:auto;display:flex;gap:4px}
${P} .nhp-icon-btn{width:34px;height:34px;border:0;border-radius:10px;background:transparent;color:#64748b;font-size:17px;cursor:pointer}
${P} .nhp-icon-btn:hover{background:#f1f5f9;color:#0f172a}

${P} .nhp-body{flex:1;min-height:0;display:flex}
${P} .nhp-side{width:320px;flex:none;display:flex;flex-direction:column;gap:8px;padding:16px 20px;background:var(--subtle_bg,#f5f5f9);
  border-inline-end:1px solid #eef0f4;overflow:auto}
${P} .nhp-main{flex:1;min-width:0;display:flex;flex-direction:column;padding:16px 20px;gap:10px;min-height:0}
${P} .nhp-sec{font-size:11px;font-weight:700;letter-spacing:.5px;color:#475569;margin-top:6px}

${P} .nhp-chips{display:flex;flex-wrap:wrap;gap:6px}
${P} .nhp-chip{position:relative;display:inline-flex;align-items:center;padding:6px 14px;border-radius:999px;cursor:pointer;
  background:#fff;border:1px solid var(--input_border,#e0dfe2);color:#475569;font-size:13px;font-weight:500;user-select:none;transition:all .12s}
${P} .nhp-chip input{position:absolute;opacity:0;pointer-events:none}
${P} .nhp-chip:hover{border-color:var(--primary_color,#b42025)}
${P} .nhp-chip:has(input:checked){background:var(--primary_color,#b42025);border-color:var(--primary_color,#b42025);color:#fff}

${P} .nhp-btn{border:0;border-radius:10px;padding:10px 18px;font-size:14px;font-weight:600;cursor:pointer;transition:background .15s;white-space:nowrap}
${P} .nhp-btn--primary{background:var(--primary_color,#b42025);color:#fff;flex:1}
${P} .nhp-btn--primary:hover:not(:disabled){background:var(--primary_color_hover,#8f181c)}
${P} .nhp-btn--ghost{background:#e2e8f0;color:#475569}
${P} .nhp-btn--ghost:hover:not(:disabled){background:#cbd5e1}
${P} .nhp-btn--sm{padding:7px 12px;font-size:12px}
${P} .nhp-btn:disabled{opacity:.5;cursor:not-allowed}
${P} .nhp-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:auto;padding-top:8px}
${P} .nhp-log{display:none;max-height:150px;min-height:50px;overflow:auto;background:#fff;border:1px solid #e2e8f0;border-radius:10px;
  padding:8px 10px;white-space:pre-wrap;font-size:12px;color:#475569;flex:none}
${P} .nhp-val{width:100%;padding:9px 12px;border-radius:10px;border:1px solid var(--input_border,#e0dfe2);background:#fff;color:#0f172a;font-size:14px;font-weight:600;outline:none}
${P} .nhp-val:focus{border-color:var(--primary_color,#b42025);box-shadow:0 0 0 3px rgba(var(--primary_color_rgb,180,32,37),.12)}
${P} .nhp-hint{font-size:11px;color:#64748b;line-height:1.5}
${P} .nhp-msg{color:#94a3b8;padding:8px 4px}
${P} .nhp-two{display:grid;grid-template-columns:1fr 1fr;gap:6px}
${P} input[type=checkbox]{accent-color:var(--primary_color,#b42025);width:16px;height:16px;margin:0}

/* التابات */
${P} .nzt-tabs{display:flex;gap:4px;background:#f1f5f9;padding:4px;border-radius:12px;margin-inline-start:16px}
${P} .nzt-tab{position:relative;padding:7px 16px;border-radius:9px;cursor:pointer;font-size:13px;font-weight:700;color:#64748b;user-select:none}
${P} .nzt-tab input{position:absolute;opacity:0;pointer-events:none}
${P} .nzt-tab:has(input:checked){background:#fff;color:var(--primary_color,#b42025);box-shadow:0 1px 3px rgba(15,23,42,.12)}
${P} .nzt-s,${P} .nzt-m{display:none;flex-direction:column;gap:8px}
${P} .nzt-m{flex:1;min-height:0;gap:10px}
${P}:has(input[name=nzt-tab][value=add]:checked) .nzt-s--add,
${P}:has(input[name=nzt-tab][value=add]:checked) .nzt-m--add,
${P}:has(input[name=nzt-tab][value=edit]:checked) .nzt-s--edit,
${P}:has(input[name=nzt-tab][value=edit]:checked) .nzt-m--edit,
${P}:has(input[name=nzt-tab][value=del]:checked) .nzt-s--del,
${P}:has(input[name=nzt-tab][value=del]:checked) .nzt-m--del{display:flex}
${P} .nzd-list{flex:1;min-height:0;overflow:auto;display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:8px;align-content:start;padding:2px}
${P} .nzd-card{display:flex;align-items:center;gap:10px;padding:12px 14px;border:1px solid #e5e7ee;border-radius:12px;background:#fff;cursor:pointer}
${P} .nzd-card:has(input:checked){border-color:#b42020;background:#fef2f2}
${P} .nzd-card.is-gone{opacity:.45;text-decoration:line-through}
${P} .nzd-name{flex:1;font-weight:700;color:#0f172a}
${P} .nzd-meta{font-size:11px;color:#64748b;font-weight:500}
${P} .nhp-btn--danger{background:#b42020;color:#fff;flex:1}
${P} .nhp-btn--danger:hover:not(:disabled){background:#8f181c}
${P} .nzt-m--add{overflow:auto}

/* وضع الإضافة */
${P} .nzt-plan{display:flex;flex-direction:column;gap:10px}
${P} .nzt-row{border:1px solid #e5e7ee;background:#fff;border-radius:12px;padding:12px 14px;display:grid;grid-template-columns:1.4fr 1.4fr .7fr .7fr auto;gap:10px;align-items:end}
${P} .nzt-row label{display:flex;flex-direction:column;gap:4px;font-size:11px;color:#64748b;font-weight:600}
${P} .nzt-prev{grid-column:1/-1;font-size:12px;color:#475569;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
${P} .nzt-tag{font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;background:rgba(22,163,74,.12);color:#15803d}
${P} .nzt-tag--new{background:rgba(180,32,32,.1);color:#b42020}
${P} .nzt-del{border:0;background:#f1f5f9;border-radius:8px;width:34px;height:34px;cursor:pointer;color:#64748b;font-size:15px}
${P} .nzt-del:hover{background:#fee2e2;color:#b42020}
${P} .nzt-add{align-self:flex-start}

/* وضع التعديل */
${P} .nte-bar{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
${P} .nte-bar .nhp-hint{margin-inline-start:auto}
${P} .nte-list{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:6px;padding:2px}
${P} .nte-row{display:grid;grid-template-columns:26px 1.3fr 1.1fr 62px 56px 56px 70px 76px 74px 34px;gap:6px;align-items:center;
  padding:6px 8px;border:1px solid #e5e7ee;border-radius:10px;background:#fff}
${P} .nte-row .nhp-val{padding:6px 8px;font-size:13px;border-radius:8px}
${P} .nte-head{background:transparent;border:0;font-size:11px;font-weight:700;color:#64748b;padding-top:0;padding-bottom:0;position:sticky;top:0;z-index:1;background:#fff}
${P} .nte-row.is-dirty{border-color:#f59e0b;background:#fffbeb}
${P} .nte-row.is-del{background:#fef2f2;border-color:#fca5a5}
${P} .nte-row.is-del .nhp-val{text-decoration:line-through;opacity:.55}
${P} .nte-tg{display:flex;align-items:center;gap:4px;font-size:12px;white-space:nowrap;cursor:pointer}
${P} .nte-row .nzt-del.on{background:#b42020;color:#fff}
${P} select.nhp-val{padding:8px 10px}
@media (max-width:860px){${P} .nhp-body{flex-direction:column}${P} .nhp-side{width:auto;max-height:46%}}
`;
    document.head.appendChild(st);
  }

  function buildPanel() {
    let p = document.getElementById(PANEL_ID);
    if (p) return p;
    injectStyle();
    p = document.createElement('div');
    p.id = PANEL_ID;
    p.dir = 'rtl';
    p.innerHTML = `
      <div class="nhp-box">
        <div class="nhp-top">
          <div class="nhp-top-icon">${icon(20)}</div>
          <div>
            <div class="nhp-eyebrow">الفروع · مناطق الجلوس والطاولات</div>
            <div class="nhp-title">المناطق والطاولات</div>
          </div>
          <div class="nzt-tabs">
            <label class="nzt-tab"><input type="radio" name="nzt-tab" value="add" checked>إضافة</label>
            <label class="nzt-tab"><input type="radio" name="nzt-tab" value="edit">تعديل الطاولات</label>
            <label class="nzt-tab"><input type="radio" name="nzt-tab" value="del">حذف</label>
          </div>
          <div class="nhp-x">
            <button class="nhp-icon-btn" id="nhp-refresh" title="تحديث">⟳</button>
            <button class="nhp-icon-btn" id="nhp-close" title="إغلاق (Esc)">✕</button>
          </div>
        </div>
        <div class="nhp-body">
          <aside class="nhp-side">
            <div class="nhp-sec" style="margin-top:0">الفرع</div>
            <div class="nhp-chips" id="nhp-branches"><span class="nhp-msg">جاري التحميل...</span></div>

            <!-- ===== جانب الإضافة ===== -->
            <div class="nzt-s nzt-s--add">
              <div class="nhp-sec">كلمة قبل الرقم</div>
              <input class="nhp-val" id="nhp-pre" placeholder="مثال: طاولة  (فاضية = أرقام بس)">
              <input class="nhp-val" id="nhp-pre-en" placeholder="بالإنجليزي (اختياري) مثال: Table ">
              <div class="nhp-hint">المسافة بعد الكلمة بتتحفظ زي ما هي.</div>

              <div class="nhp-sec">الترقيم</div>
              <div class="nhp-chips">
                <label class="nhp-chip"><input type="radio" name="nhp-cont" value="1" checked>متصل بين المناطق</label>
                <label class="nhp-chip"><input type="radio" name="nhp-cont" value="0">من جديد في كل منطقة</label>
              </div>
              <input class="nhp-val" id="nhp-start" type="number" min="0" step="1" value="1" placeholder="أول رقم">
              <div class="nhp-chips">
                <label class="nhp-chip"><input type="radio" name="nhp-pad" value="0" checked>1 2 3</label>
                <label class="nhp-chip"><input type="radio" name="nhp-pad" value="2">01 02</label>
                <label class="nhp-chip"><input type="radio" name="nhp-pad" value="3">001 002</label>
              </div>
              <div class="nhp-chips">
                <label class="nhp-chip"><input type="radio" name="nhp-dir" value="up" checked>تصاعدي ↑ (1، 2، 3…)</label>
                <label class="nhp-chip"><input type="radio" name="nhp-dir" value="down">تنازلي ↓ (17، 16… 1)</label>
              </div>
              <div class="nhp-hint" id="nhp-dir-hint" style="display:none">في التنازلي «أول رقم» هو أكبر رقم — مثال: أول رقم 17 وعدد 17 طاولة = 17 لحد 1.</div>

              <div class="nhp-sec">إعدادات الطاولة</div>
              <input class="nhp-val" id="nhp-cap" type="number" min="1" step="1" value="4" placeholder="عدد المقاعد">
              <div class="nhp-chips">
                <label class="nhp-chip"><input type="checkbox" id="nhp-active" checked>متاحة للحجز</label>
                <label class="nhp-chip"><input type="checkbox" id="nhp-pos" checked>متاحة في نقطة البيع</label>
                <label class="nhp-chip"><input type="checkbox" id="nhp-online" checked>حجز أونلاين</label>
              </div>
              <div class="nhp-hint">«متاحة للحجز» و«نقطة البيع» بيتطبقوا على المناطق الجديدة وطاولاتها. المناطق الموجودة إتاحتها بتتغير من تبويب «تعديل الطاولات».</div>
              <div class="nhp-two">
                <input class="nhp-val" id="nhp-from" type="number" min="0" step="1" value="0" placeholder="حجز من (أشخاص)">
                <input class="nhp-val" id="nhp-to" type="number" min="0" step="1" value="0" placeholder="حجز إلى">
              </div>
              <label class="nhp-chip" style="margin-top:6px"><input type="checkbox" id="nhp-order" checked>رتّب الطاولات في الكونسول بالأرقام</label>
              <div class="nhp-hint">الكونسول بيعرض الأحدث الأول، فالسكريبت بيضيف من آخر رقم لأول رقم بفرق ثانية بين كل طاولة — أبطأ شوية بس الترتيب بيطلع 1، 2، 3…</div>
              <label class="nhp-chip" style="margin-top:6px"><input type="checkbox" id="nhp-qr" checked>نزّل QR الطاولات (ZIP) بعد ما يخلص</label>
              <div class="nhp-actions">
                <button class="nhp-btn nhp-btn--primary" id="nhp-run">تنفيذ</button>
                <button class="nhp-btn nhp-btn--ghost" id="nhp-stop" disabled>إيقاف</button>
              </div>
            </div>

            <!-- ===== جانب التعديل ===== -->
            <div class="nzt-s nzt-s--edit">
              <div class="nhp-sec">إتاحة المنطقة المختارة</div>
              <div class="nhp-chips">
                <label class="nhp-chip"><input type="checkbox" id="nse-res">متاحة للحجز</label>
                <label class="nhp-chip"><input type="checkbox" id="nse-pos">متاحة في نقطة البيع</label>
              </div>
              <div class="nhp-hint" id="nse-hint">اختار منطقة الأول. التغيير هنا بيتحفظ على طول.</div>

              <div class="nhp-sec">إعادة ترقيم المحدد</div>
              <div class="nhp-two">
                <input class="nhp-val" id="nte-pre" placeholder="كلمة: طاولة ">
                <input class="nhp-val" id="nte-pre-en" placeholder="EN: Table ">
              </div>
              <div class="nhp-two">
                <input class="nhp-val" id="nte-start" type="number" min="0" step="1" value="1" placeholder="أول رقم">
                <select class="nhp-val" id="nte-pad"><option value="0">1 2 3</option><option value="2">01 02</option><option value="3">001 002</option></select>
              </div>
              <div class="nhp-two">
                <select class="nhp-val" id="nte-dir"><option value="up">تصاعدي ↑</option><option value="down">تنازلي ↓</option></select>
                <span></span>
              </div>
              <button class="nhp-btn nhp-btn--ghost nhp-btn--sm" id="nte-renum">طبّق الترقيم</button>

              <div class="nhp-sec">تغيير جماعي للمحدد</div>
              <div class="nhp-two">
                <input class="nhp-val" id="nte-cap" type="number" min="1" step="1" placeholder="المقاعد (فاضي = زي ما هو)">
                <select class="nhp-val" id="nte-act"><option value="">الحجز: زي ما هو</option><option value="1">متاحة للحجز</option><option value="0">مش متاحة للحجز</option></select>
              </div>
              <select class="nhp-val" id="nte-pos"><option value="">نقطة البيع: زي ما هي</option><option value="1">متاحة في نقطة البيع</option><option value="0">مش متاحة في نقطة البيع</option></select>
              <div class="nhp-two">
                <select class="nhp-val" id="nte-onl"><option value="">أونلاين: زي ما هو</option><option value="1">يقبل حجز</option><option value="0">لا يقبل</option></select>
                <div class="nhp-two">
                  <input class="nhp-val" id="nte-from" type="number" min="0" placeholder="من">
                  <input class="nhp-val" id="nte-to" type="number" min="0" placeholder="إلى">
                </div>
              </div>
              <div class="nhp-chips">
                <button class="nhp-btn nhp-btn--ghost nhp-btn--sm" id="nte-bulk">طبّق على المحدد</button>
                <button class="nhp-btn nhp-btn--ghost nhp-btn--sm" id="nte-delsel">حذف المحدد</button>
              </div>
              <div class="nhp-hint">لو مفيش طاولات محددة، التغيير بيتطبق على كل طاولات المنطقة. التعديلات مش بتتحفظ غير لما تدوس «حفظ».</div>

              <label class="nhp-chip" style="margin-top:6px"><input type="checkbox" id="nte-label" checked>اكتب اسم الطاولة تحت الـQR</label>
              <div class="nhp-actions">
                <button class="nhp-btn nhp-btn--primary" id="nte-save">حفظ التعديلات</button>
                <button class="nhp-btn nhp-btn--ghost" id="nte-reset">تراجع</button>
                <button class="nhp-btn nhp-btn--ghost nhp-btn--sm" id="nte-qr">QR المنطقة</button>
                <button class="nhp-btn nhp-btn--ghost nhp-btn--sm" id="nte-qr-all">QR كل المناطق</button>
              </div>
            </div>

            <!-- ===== جانب الحذف ===== -->
            <div class="nzt-s nzt-s--del">
              <div class="nhp-sec">هتمسح إيه؟</div>
              <div class="nhp-chips">
                <label class="nhp-chip"><input type="radio" name="nzd-mode" value="all" checked>المنطقة وطاولاتها</label>
                <label class="nhp-chip"><input type="radio" name="nzd-mode" value="tables">الطاولات بس (المنطقة تفضل)</label>
              </div>
              <label class="nhp-chip" style="margin-top:6px"><input type="checkbox" id="nzd-backup" checked>نزّل نسخة (CSV) بالمناطق وطاولاتها قبل المسح</label>
              <div class="nhp-hint">الحذف نهائي ومش بيرجع، وأكواد الـQR بتاعة الطاولات اللي اتمسحت بتبطل تشتغل. لو هتعمل الطاولات تاني، الـQR بيتغيّر ولازم يتطبع من جديد.</div>
              <div class="nhp-actions">
                <button class="nhp-btn nhp-btn--danger" id="nzd-run" type="button">امسح المحدد (0)</button>
                <button class="nhp-btn nhp-btn--ghost" id="nzd-stop" type="button" disabled>إيقاف</button>
              </div>
            </div>

            <div class="nhp-log" id="nhp-log"></div>
          </aside>

          <main class="nhp-main">
            <!-- ===== الإضافة ===== -->
            <div class="nzt-m nzt-m--add">
              <div class="nhp-sec" style="margin-top:0">المناطق الموجودة (اضغط لإضافتها للخطة)</div>
              <div class="nhp-chips" id="nhp-existing"></div>
              <div class="nzt-plan" id="nhp-plan"></div>
              <button class="nhp-btn nhp-btn--ghost nzt-add" id="nhp-add">+ منطقة جديدة</button>
              <div class="nhp-hint">اسم المنطقة لو مطابق لمنطقة موجودة هيتضاف عليها بدل ما يعمل واحدة جديدة. عدد طاولات صفر = تنزيل QR بتاعها بس.</div>
            </div>
            <!-- ===== الحذف ===== -->
            <div class="nzt-m nzt-m--del">
              <div class="nte-bar">
                <label class="nte-tg"><input type="checkbox" id="nzd-all"> تحديد الكل</label>
                <span class="nhp-hint" id="nzd-info"></span>
              </div>
              <div class="nzd-list" id="nzd-list"><span class="nhp-msg">اختار الفرع الأول</span></div>
            </div>
            <!-- ===== التعديل ===== -->
            <div class="nzt-m nzt-m--edit">
              <div class="nhp-sec" style="margin-top:0">اختار المنطقة</div>
              <div class="nhp-chips" id="nte-secs"><span class="nhp-msg">اختار الفرع الأول</span></div>
              <div class="nte-bar">
                <label class="nte-tg"><input type="checkbox" id="nte-all"> تحديد الكل</label>
                <span class="nhp-hint" id="nte-info"></span>
              </div>
              <div class="nte-list" id="nte-list"></div>
            </div>
          </main>
        </div>
      </div>`;

    let running = false, stop = false;
    p.addEventListener('mousedown', (e) => { if (e.target === p && !running) p.style.display = 'none'; });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && p.style.display === 'flex' && !running) p.style.display = 'none'; });
    document.body.appendChild(p);

    const $ = (s) => p.querySelector(s);
    const logBox = $('#nhp-log');
    const log = (m) => { logBox.style.display = 'block'; logBox.textContent += m + '\n'; logBox.scrollTop = logBox.scrollHeight; };
    const clearLog = () => { logBox.textContent = ''; };
    const radio = (n) => (p.querySelector(`input[name="${n}"]:checked`) || {}).value;
    const busy = (on) => {
      running = on;
      p.querySelectorAll('.nhp-actions .nhp-btn, #nte-renum, #nte-bulk, #nte-delsel').forEach((b) => { if (b.id !== 'nhp-stop') b.disabled = on; });
      $('#nhp-stop').disabled = !on;
    };

    let branches = [], branchId = null, sections = [];
    const branchName = () => (branches.find((b) => b.id === branchId) || {}).name || 'branch';

    // ================= وضع الإضافة =================
    let plan = []; // {ar, en, count, start}
    const pad = (num, w) => String(num).padStart(parseInt(w, 10) || 0, '0');
    function labels(row, startNum) {
      const preAr = $('#nhp-pre').value, preEn = $('#nhp-pre-en').value || preAr, w = radio('nhp-pad'), step = radio('nhp-dir') === 'down' ? -1 : 1;
      return Array.from({ length: row.count }, (_, i) => startNum + step * i).filter((n) => n >= 0).map((n) => ({ ar: preAr + pad(n, w), en: preEn + pad(n, w) }));
    }
    function startsFor() {
      const cont = radio('nhp-cont') === '1';
      let cur = parseInt($('#nhp-start').value, 10); if (isNaN(cur)) cur = 1;
      const down = radio('nhp-dir') === 'down';
      return plan.map((r) => { if (cont) { const s = cur; cur += down ? -r.count : r.count; return s; } return r.start; });
    }
    function renderPlan() {
      const box = $('#nhp-plan');
      box.textContent = '';
      const cont = radio('nhp-cont') === '1';
      const updaters = [];
      const refreshAll = () => { const st = startsFor(); updaters.forEach((u, i) => u(st[i])); };
      const starts = startsFor();
      plan.forEach((row, idx) => {
        const el = document.createElement('div');
        el.className = 'nzt-row';
        el.innerHTML = `
          <label>اسم المنطقة (عربي)<input class="nhp-val" data-k="ar"></label>
          <label>الاسم بالإنجليزي (اختياري)<input class="nhp-val" data-k="en"></label>
          <label>عدد الطاولات<input class="nhp-val" data-k="count" type="number" min="0" step="1"></label>
          <label>${cont ? 'أول رقم' : radio('nhp-dir') === 'down' ? 'يبدأ من (الأكبر)' : 'يبدأ من'}<input class="nhp-val" data-k="start" type="number" min="0" step="1" ${cont ? 'disabled' : ''}></label>
          <button class="nzt-del" title="شيل">✕</button>
          <div class="nzt-prev"></div>`;
        el.querySelector('[data-k=ar]').value = row.ar;
        el.querySelector('[data-k=en]').value = row.en;
        el.querySelector('[data-k=count]').value = row.count;
        const startInp = el.querySelector('[data-k=start]');
        startInp.value = cont ? starts[idx] : row.start;
        const prev = el.querySelector('.nzt-prev');
        const upd = (sn) => {
          const ex = sections.find((s) => norm(s.ar) === norm(row.ar));
          if (cont) startInp.value = sn;
          const L = labels(row, sn);
          const short = row.count - L.length;
          prev.textContent = '';
          const tag = document.createElement('span');
          tag.className = 'nzt-tag' + (ex ? '' : ' nzt-tag--new');
          tag.textContent = ex ? 'منطقة موجودة' : 'منطقة جديدة';
          const t = document.createElement('span');
          t.textContent = L.length ? (L.length > 3 ? `${L[0].ar} ، ${L[1].ar} … ${L[L.length - 1].ar}  (${L.length} طاولة)` : L.map((x) => x.ar).join(' ، ')) : 'من غير إضافة طاولات';
          prev.append(tag, t);
          if (short > 0) { const w = document.createElement('span'); w.className = 'nzt-tag nzt-tag--new'; w.textContent = `الأرقام خلصت عند 0 — ناقص ${short} طاولة، كبّر أول رقم`; prev.appendChild(w); }
        };
        el.querySelectorAll('input').forEach((inp) => {
          inp.oninput = () => {
            const k = inp.dataset.k;
            row[k] = k === 'count' || k === 'start' ? Math.max(0, parseInt(inp.value, 10) || 0) : inp.value;
            refreshAll();
          };
        });
        el.querySelector('.nzt-del').onclick = () => { plan.splice(idx, 1); renderPlan(); };
        box.appendChild(el);
        updaters.push(upd);
        upd(starts[idx]);
      });
    }
    function renderExisting() {
      const box = $('#nhp-existing');
      box.textContent = '';
      if (!branchId) { box.innerHTML = '<span class="nhp-msg">اختار الفرع الأول</span>'; return; }
      if (!sections.length) { box.innerHTML = '<span class="nhp-msg">مفيش مناطق في الفرع ده لسه</span>'; return; }
      sections.forEach((s) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'nhp-chip';
        b.textContent = `${s.ar} (${s.count})`;
        b.onclick = () => { if (!plan.some((r) => norm(r.ar) === norm(s.ar))) { plan.push({ ar: s.ar, en: s.en, count: 0, start: 1 }); renderPlan(); } };
        box.appendChild(b);
      });
    }

    async function runAdd() {
      clearLog();
      if (!branchId) return log('اختار الفرع الأول.');
      const rows = plan.filter((r) => r.ar.trim());
      if (!rows.length) return log('ضيف منطقة واحدة على الأقل (واكتب اسمها).');
      const starts = startsFor();
      const totalNew = plan.reduce((a, r, i) => a + (r.ar.trim() ? labels(r, starts[i]).length : 0), 0);
      const wantQr = $('#nhp-qr').checked;
      if (!confirm(`هضيف ${totalNew} طاولة في ${rows.length} منطقة${wantQr ? '\nوبعدها هنزّل QR الطاولات (ZIP)' : ''}`)) return;
      busy(true); stop = false;
      const cap = Math.max(1, parseInt($('#nhp-cap').value, 10) || 1);
      const active = $('#nhp-active').checked, online = $('#nhp-online').checked, pos = $('#nhp-pos').checked;
      const from = parseInt($('#nhp-from').value, 10) || 0, to = parseInt($('#nhp-to').value, 10) || 0;
      const touched = [], ordered = $('#nhp-order').checked;
      let made = 0, skipped = 0, failed = 0, lastAt = 0;
      try {
        sections = await loadSections(branchId);
        for (let ri = 0; ri < plan.length; ri++) {
          const row = plan[ri];
          if (!row.ar.trim()) continue;
          if (stop) { log('⏹ اتوقف.'); break; }
          let sec = sections.find((s) => norm(s.ar) === norm(row.ar));
          try {
            if (!sec) {
              const before = new Set(sections.map((s) => s.id));
              await api('/api/v1/branch/sections/create', 'POST', { branch_id: branchId, name: { ar: row.ar.trim(), en: (row.en || row.ar).trim() }, status: active, pos_available: pos });
              sections = await loadSections(branchId);
              sec = sections.find((s) => !before.has(s.id) && norm(s.ar) === norm(row.ar)) || sections.find((s) => norm(s.ar) === norm(row.ar));
              if (!sec) throw new Error('المنطقة اتعملت بس ما لقيتهاش في القائمة');
              log(`✔ منطقة جديدة: ${row.ar}`);
            } else log(`• منطقة موجودة: ${sec.ar}`);
            if (!touched.some((s) => s.id === sec.id)) touched.push(sec);
            const have = new Set((await loadTables(sec.id)).map((t) => norm(t.ar)));
            const list = labels(row, starts[ri]);
            if (ordered) list.reverse(); // الأحدث بيظهر الأول في الكونسول
            for (const L of list) {
              if (stop) break;
              if (have.has(norm(L.ar))) { skipped++; log(`   – ${L.ar}: موجودة، اتخطّيت`); continue; }
              // ثانية كاملة بين كل طاولة عشان وقت الإنشاء ما يتساواش والترتيب ما يتلخبطش
              if (ordered && lastAt) { const w = 1100 - (Date.now() - lastAt); if (w > 0) await sleep(w); }
              try {
                await api('/api/v1/branch/section-tables/create', 'POST', {
                  name: { en: L.en, ar: L.ar }, description: { en: '', ar: '' },
                  allow_from: from, allow_to: to, capacity: cap,
                  section_id: sec.id, branch_id: branchId, status: active, allow_online_reservation: online, pos_available: pos,
                });
                made++; lastAt = Date.now();
                if (!ordered) await sleep(150);
              } catch (e) { failed++; log(`   ✖ ${L.ar}: ${e.message}`); }
            }
          } catch (e) { failed++; log(`✖ ${row.ar}: ${e.message}`); }
        }
        log(`خلصت الإضافة. اتضافت: ${made} | متخطّاة: ${skipped} | فشل: ${failed}`);

        if (wantQr && touched.length && !stop) {
          log('بجهّز QR...');
          const files = [];
          for (const s of touched) {
            try { const n = await qrFiles(s, await loadTables(s.id), files, true, log); log(`   QR ${s.ar}: ${n}`); } catch (e) { log(`✖ QR ${s.ar}: ${e.message}`); }
          }
          await downloadQrZip(branchName(), files, log);
        }
        sections = await loadSections(branchId); renderExisting(); renderSecPicker();
      } catch (e) { log('✖ ' + e.message); }
      busy(false);
    }

    // ================= وضع التعديل =================
    let editSec = null;
    let rows = []; // {t: original, cur: {...}, sel, del}
    const FIELDS = ['ar', 'en', 'cap', 'from', 'to', 'active', 'pos', 'online'];
    const isDirty = (r) => FIELDS.some((k) => r.cur[k] !== r.t[k]);
    const targets = () => { const s = rows.filter((r) => r.sel); return s.length ? s : rows; };

    function renderSecPicker() {
      const box = $('#nte-secs');
      box.textContent = '';
      if (!branchId) { box.innerHTML = '<span class="nhp-msg">اختار الفرع الأول</span>'; return; }
      if (!sections.length) { box.innerHTML = '<span class="nhp-msg">مفيش مناطق في الفرع ده</span>'; return; }
      sections.forEach((s) => {
        const l = document.createElement('label'); l.className = 'nhp-chip';
        const r = document.createElement('input'); r.type = 'radio'; r.name = 'nte-sec'; r.value = s.id;
        if (editSec && editSec.id === s.id) r.checked = true;
        r.onchange = () => openSection(s);
        const tag = !s.status && !s.pos ? ' · مقفولة' : !s.status ? ' · كاشير بس' : !s.pos ? ' · حجز بس' : '';
        l.append(r, `${s.ar} (${s.count})${tag}`); box.appendChild(l);
      });
    }

    async function openSection(s) {
      if (rows.some((r) => r.del || isDirty(r)) && !confirm('فيه تعديلات لسه ما اتحفظتش في المنطقة الحالية — تسيبها؟')) { renderSecPicker(); return; }
      editSec = s; rows = []; paintSecAvail();
      $('#nte-list').innerHTML = '<span class="nhp-msg">جاري تحميل الطاولات...</span>';
      try {
        const ts = await loadTables(s.id);
        rows = ts.map((t) => ({ t, cur: Object.assign({}, t), sel: false, del: false }));
      } catch (e) { log('تعذّر تحميل الطاولات: ' + e.message); }
      $('#nte-all').checked = false;
      renderRows();
    }

    function updInfo() {
      const d = rows.filter((r) => !r.del && isDirty(r)).length, x = rows.filter((r) => r.del).length, s = rows.filter((r) => r.sel).length;
      $('#nte-info').textContent = editSec ? `${rows.length} طاولة · محدد ${s} · متعدّل ${d} · للحذف ${x}` : '';
    }

    function renderRows() {
      const box = $('#nte-list');
      box.textContent = '';
      if (!editSec) { box.innerHTML = '<span class="nhp-msg">اختار منطقة عشان تعدّل طاولاتها</span>'; updInfo(); return; }
      if (!rows.length) { box.innerHTML = '<span class="nhp-msg">المنطقة دي مفيهاش طاولات</span>'; updInfo(); return; }
      const head = document.createElement('div');
      head.className = 'nte-row nte-head';
      ['', 'الاسم (عربي)', 'الاسم (إنجليزي)', 'المقاعد', 'حجز من', 'إلى', 'الحجز', 'نقطة البيع', 'أونلاين', ''].forEach((h) => { const s = document.createElement('span'); s.textContent = h; head.appendChild(s); });
      box.appendChild(head);
      rows.forEach((r) => {
        const el = document.createElement('div');
        el.className = 'nte-row';
        const mk = (k, type) => { const i = document.createElement('input'); i.className = 'nhp-val'; if (type) { i.type = type; i.min = '0'; } i.value = r.cur[k]; i.oninput = () => { r.cur[k] = type ? (parseInt(i.value, 10) || 0) : i.value; paint(); }; return i; };
        const chk = (k, txt) => { const l = document.createElement('label'); l.className = 'nte-tg'; const c = document.createElement('input'); c.type = 'checkbox'; c.checked = r.cur[k]; c.onchange = () => { r.cur[k] = c.checked; paint(); }; l.append(c, txt); return l; };
        const sel = document.createElement('input'); sel.type = 'checkbox'; sel.checked = r.sel; sel.onchange = () => { r.sel = sel.checked; updInfo(); };
        const del = document.createElement('button'); del.className = 'nzt-del'; del.title = 'حذف'; del.textContent = '🗑';
        del.onclick = () => { r.del = !r.del; paint(); };
        const paint = () => { el.classList.toggle('is-dirty', !r.del && isDirty(r)); el.classList.toggle('is-del', r.del); del.classList.toggle('on', r.del); updInfo(); };
        el.append(sel, mk('ar'), mk('en'), mk('cap', 'number'), mk('from', 'number'), mk('to', 'number'), chk('active', 'للحجز'), chk('pos', 'الكاشير'), chk('online', 'أونلاين'), del);
        box.appendChild(el);
        paint();
      });
      updInfo();
    }

    const _rsp = renderSecPicker;
    renderSecPicker = function () { _rsp(); if (typeof renderDel === 'function') try { renderDel(); } catch (e) { /* قبل التعريف */ } };
    $('#nte-all').onchange = (e) => { rows.forEach((r) => (r.sel = e.target.checked)); renderRows(); };
    $('#nte-renum').onclick = () => {
      if (!rows.length) return;
      const preAr = $('#nte-pre').value, preEn = $('#nte-pre-en').value || preAr, w = $('#nte-pad').value;
      let n = parseInt($('#nte-start').value, 10); if (isNaN(n)) n = 1;
      const step = $('#nte-dir').value === 'down' ? -1 : 1;
      targets().filter((r) => !r.del).forEach((r) => { const k = Math.max(0, n); r.cur.ar = preAr + pad(k, w); r.cur.en = preEn + pad(k, w); n += step; });
      renderRows();
    };
    $('#nte-bulk').onclick = () => {
      const cap = parseInt($('#nte-cap').value, 10), act = $('#nte-act').value, onl = $('#nte-onl').value, posv = $('#nte-pos').value;
      const from = $('#nte-from').value, to = $('#nte-to').value;
      targets().forEach((r) => {
        if (cap > 0) r.cur.cap = cap;
        if (act !== '') r.cur.active = act === '1';
        if (onl !== '') r.cur.online = onl === '1';
        if (posv !== '') r.cur.pos = posv === '1';
        if (from !== '') r.cur.from = parseInt(from, 10) || 0;
        if (to !== '') r.cur.to = parseInt(to, 10) || 0;
      });
      renderRows();
    };
    $('#nte-delsel').onclick = () => {
      const s = rows.filter((r) => r.sel);
      if (!s.length) return log('حدد الطاولات اللي عاوز تحذفها الأول.');
      const all = s.every((r) => r.del);
      s.forEach((r) => (r.del = !all));
      renderRows();
    };
    $('#nte-reset').onclick = () => { if (editSec && !running) { rows.forEach((r) => { r.cur = Object.assign({}, r.t); r.del = false; }); renderRows(); } };

    async function saveEdits() {
      clearLog();
      if (!editSec) return log('اختار منطقة الأول.');
      const dirty = rows.filter((r) => !r.del && isDirty(r));
      const dels = rows.filter((r) => r.del);
      if (!dirty.length && !dels.length) return log('مفيش تعديلات.');
      if (dirty.some((r) => !r.cur.ar.trim())) return log('فيه طاولة اسمها العربي فاضي — اكتبه الأول.');
      const keep = rows.filter((r) => !r.del).map((r) => norm(r.cur.ar));
      const dup = keep.filter((n, i) => keep.indexOf(n) !== i);
      if (dup.length && !confirm(`تنبيه: فيه أسماء متكررة في المنطقة (${[...new Set(dup)].join('، ')}). تكمل؟`)) return;
      if (!confirm(`منطقة «${editSec.ar}»:\nهعدّل ${dirty.length} طاولة${dels.length ? `\nوهحذف ${dels.length} طاولة نهائيًا (مش هينفع ترجع)` : ''}\n\nتكمل؟`)) return;
      busy(true); stop = false;
      let ok = 0, rm = 0, failed = 0;
      for (const r of dirty) {
        if (stop) break;
        try {
          await api('/api/v1/branch/section-tables/update', 'PUT', {
            id: r.t.id, name: { ar: r.cur.ar.trim(), en: (r.cur.en || r.cur.ar).trim() }, description: r.t.description,
            capacity: Math.max(1, r.cur.cap), allow_from: r.cur.from, allow_to: r.cur.to,
            status: r.cur.active, allow_online_reservation: r.cur.online, pos_available: r.cur.pos,
            section_id: r.t.section_id || editSec.id, branch_id: r.t.branch_id || branchId,
          });
          ok++; await sleep(120);
        } catch (e) { failed++; log(`✖ ${r.t.ar}: ${e.message}`); }
      }
      for (const r of dels) {
        if (stop) break;
        try { await api('/api/v1/branch/section-tables/delete/' + r.t.id, 'DELETE'); rm++; await sleep(120); } catch (e) { failed++; log(`✖ حذف ${r.t.ar}: ${e.message}`); }
      }
      log(`${stop ? '⏹ اتوقف. ' : ''}اتعدّل: ${ok} | اتحذف: ${rm} | فشل: ${failed}`);
      try {
        sections = await loadSections(branchId);
        const s = sections.find((x) => x.id === editSec.id) || editSec;
        rows = []; await openSection(s); renderSecPicker(); renderExisting();
      } catch (e) { log('✖ ' + e.message); }
      busy(false);
    }
    $('#nte-save').onclick = saveEdits;

    // ---------- إتاحة المنطقة: للحجز / لنقطة البيع ----------
    function paintSecAvail() {
      const on = !!editSec;
      $('#nse-res').disabled = !on; $('#nse-pos').disabled = !on;
      $('#nse-res').checked = on && editSec.status; $('#nse-pos').checked = on && editSec.pos;
      $('#nse-hint').textContent = !on ? 'اختار منطقة الأول. التغيير هنا بيتحفظ على طول.'
        : editSec.status && editSec.pos ? 'متاحة للحجز ولنقطة البيع.'
        : editSec.status ? 'متاحة للحجز بس — مش هتظهر في الكاشير.'
        : editSec.pos ? 'متاحة لنقطة البيع بس — مش هتظهر في الحجز.'
        : 'مقفولة للحجز ولنقطة البيع.';
      $('#nse-hint').textContent += on ? ' (الطاولة بتبقى متاحة لو هي والمنطقة الاتنين متاحين)' : '';
    }
    async function saveSecAvail(key, input) {
      if (!editSec || running) { input.checked = !input.checked; return; }
      const next = { status: key === 'status' ? input.checked : editSec.status, pos: key === 'pos' ? input.checked : editSec.pos };
      const what = key === 'status' ? 'الحجز' : 'نقطة البيع';
      if (!next.status && !next.pos && !confirm(`كده المنطقة «${editSec.ar}» هتتقفل للحجز ولنقطة البيع الاتنين. تكمل؟`)) { input.checked = !input.checked; return; }
      input.disabled = true;
      try {
        await api('/api/v1/branch/sections/update', 'PUT', { id: editSec.id, branch_id: branchId, name: editSec.names && typeof editSec.names === 'object' ? editSec.names : { ar: editSec.ar, en: editSec.en || editSec.ar }, status: next.status, pos_available: next.pos });
        editSec.status = next.status; editSec.pos = next.pos;
        const s2 = sections.find((x) => x.id === editSec.id); if (s2) { s2.status = next.status; s2.pos = next.pos; }
        log(`✔ «${editSec.ar}»: ${what} ${input.checked ? 'اتفعّل' : 'اتقفل'}`);
      } catch (e) { input.checked = !input.checked; log(`✖ «${editSec.ar}»: ${e.message}`); }
      input.disabled = false; paintSecAvail(); renderSecPicker();
    }
    $('#nse-res').onchange = (e) => saveSecAvail('status', e.target);
    $('#nse-pos').onchange = (e) => saveSecAvail('pos', e.target);

    async function qrDownload(list) {
      clearLog();
      if (!list.length) return log('اختار منطقة الأول.');
      busy(true); stop = false;
      const files = [];
      const withLabel = $('#nte-label').checked;
      for (const s of list) {
        if (stop) break;
        try { const n = await qrFiles(s, await loadTables(s.id), files, withLabel, log); log(`QR ${s.ar}: ${n}`); } catch (e) { log(`✖ QR ${s.ar}: ${e.message}`); }
      }
      try { await downloadQrZip(branchName(), files, log); } catch (e) { log('✖ ' + e.message); }
      busy(false);
    }
    $('#nte-qr').onclick = () => qrDownload(editSec ? [editSec] : []);
    $('#nte-qr-all').onclick = () => qrDownload(sections);

    // ================= وضع الحذف =================
    const delSel = new Set();
    function renderDel() {
      const box = $('#nzd-list');
      box.textContent = '';
      if (!branchId) { box.innerHTML = '<span class="nhp-msg">اختار الفرع الأول</span>'; return updDel(); }
      if (!sections.length) { box.innerHTML = '<span class="nhp-msg">مفيش مناطق في الفرع ده</span>'; return updDel(); }
      [...delSel].forEach((id) => { if (!sections.some((s) => s.id === id)) delSel.delete(id); });
      sections.forEach((s) => {
        const l = document.createElement('label'); l.className = 'nzd-card';
        const c = document.createElement('input'); c.type = 'checkbox'; c.checked = delSel.has(s.id);
        c.onchange = () => { c.checked ? delSel.add(s.id) : delSel.delete(s.id); updDel(); };
        const nm = document.createElement('span'); nm.className = 'nzd-name'; nm.textContent = s.ar;
        const mt = document.createElement('div'); mt.className = 'nzd-meta';
        mt.textContent = `${s.count} طاولة` + (!s.status && !s.pos ? ' · مقفولة' : !s.status ? ' · كاشير بس' : !s.pos ? ' · حجز بس' : '');
        nm.appendChild(mt);
        l.append(c, nm); box.appendChild(l);
      });
      updDel();
    }
    function updDel() {
      const chosen = sections.filter((s) => delSel.has(s.id)), t = chosen.reduce((a, s) => a + s.count, 0);
      $('#nzd-run').textContent = `امسح المحدد (${chosen.length})`;
      $('#nzd-info').textContent = branchId ? `${sections.length} منطقة · محدد ${chosen.length} فيهم ${t} طاولة` : '';
      $('#nzd-all').checked = !!sections.length && chosen.length === sections.length;
    }
    $('#nzd-all').onchange = (e) => { delSel.clear(); if (e.target.checked) sections.forEach((s) => delSel.add(s.id)); renderDel(); };

    async function runDelete() {
      clearLog();
      if (!branchId) return log('اختار الفرع الأول.');
      const chosen = sections.filter((s) => delSel.has(s.id));
      if (!chosen.length) return log('حدد المناطق اللي عاوز تمسحها.');
      const onlyTables = radio('nzd-mode') === 'tables';
      const nT = chosen.reduce((a, s) => a + s.count, 0);
      const prod = /(^|\.)nawrt\.com$/.test(location.host);
      const msg = `${prod ? '⚠ أنت على البرودكشن.\n' : ''}الفرع: ${branchName()}\n` +
        (onlyTables ? `هتمسح ${nT} طاولة من ${chosen.length} منطقة (المناطق نفسها تفضل)` : `هتمسح ${chosen.length} منطقة و${nT} طاولة جواهم`) +
        `:\n${chosen.map((s) => `• ${s.ar} (${s.count})`).join('\n')}\n\nالحذف نهائي ومش بيرجع، والـQR بتاع الطاولات دي هيبطل يشتغل.`;
      if (!confirm(msg)) return;
      if (nT >= 20 || chosen.length > 1) {
        const typed = prompt(`للتأكيد اكتب عدد الطاولات اللي هتتمسح (${nT}):`);
        if (typed === null || String(typed).trim() !== String(nT)) return log('اتلغى — الرقم مش مطابق.');
      }
      busy(true); stop = false; $('#nzd-stop').disabled = false; $('#nzd-run').disabled = true;
      let tOk = 0, sOk = 0, failed = 0;
      const backup = [];
      try {
        for (const s of chosen) {
          if (stop) { log('⏹ اتوقف.'); break; }
          let ts = [];
          try { ts = await loadTables(s.id); } catch (e) { failed++; log(`✖ ${s.ar}: مقدرتش أجيب الطاولات — ${e.message}`); continue; }
          ts.forEach((t) => backup.push([s.ar, s.en, s.status ? 1 : 0, s.pos ? 1 : 0, t.ar, t.en, t.cap, t.from, t.to, t.active ? 1 : 0, t.pos ? 1 : 0, t.online ? 1 : 0, t.qr_code || '']));
          if (!ts.length) backup.push([s.ar, s.en, s.status ? 1 : 0, s.pos ? 1 : 0, '', '', '', '', '', '', '', '', '']);
          log(`• ${s.ar}: ${ts.length} طاولة`);
          let left = 0;
          for (const t of ts) {
            if (stop) break;
            try { await api('/api/v1/branch/section-tables/delete/' + t.id, 'DELETE'); tOk++; await sleep(100); }
            catch (e) { failed++; left++; log(`   ✖ ${t.ar}: ${e.message}`); }
          }
          if (stop) { log('⏹ اتوقف.'); break; }
          if (!onlyTables) {
            if (left) { log(`   – المنطقة «${s.ar}» ما اتمسحتش لأن فيه ${left} طاولة ما اتمسحتش`); continue; }
            try { await api('/api/v1/branch/sections/delete/' + s.id, 'DELETE'); sOk++; delSel.delete(s.id); log(`   ✔ اتمسحت المنطقة «${s.ar}»`); }
            catch (e) { failed++; log(`   ✖ المنطقة «${s.ar}»: ${e.message}`); }
          }
        }
        if (backup.length && $('#nzd-backup').checked) {
          const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
          const head = ['المنطقة', 'المنطقة EN', 'المنطقة للحجز', 'المنطقة لنقطة البيع', 'الطاولة', 'الطاولة EN', 'المقاعد', 'حجز من', 'إلى', 'للحجز', 'لنقطة البيع', 'أونلاين', 'qr_code'];
          saveBlob(new Blob(['\ufeff' + [head, ...backup].map((r) => r.map(q).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }), `deleted-sections-${safeName(branchName())}-${new Date().toISOString().slice(0, 10)}.csv`);
          log('💾 اتحفظت نسخة CSV بالمناطق والطاولات (في التنزيلات).');
        }
        log(`خلص. طاولات اتمسحت: ${tOk}${onlyTables ? '' : ` | مناطق اتمسحت: ${sOk}`} | فشل: ${failed}`);
      } catch (e) { log('✖ ' + e.message); }
      try { sections = await loadSections(branchId); } catch (e) { /* ignore */ }
      if (editSec && !sections.some((x) => x.id === editSec.id)) { editSec = null; rows = []; renderRows(); paintSecAvail(); }
      renderExisting(); renderSecPicker(); renderDel();
      busy(false); $('#nzd-stop').disabled = true; $('#nzd-run').disabled = false;
    }
    $('#nzd-run').onclick = () => { if (!running) runDelete(); };
    $('#nzd-stop').onclick = () => (stop = true);

    // ================= مشترك =================
    async function loadBranchData() {
      sections = []; editSec = null; rows = [];
      delSel.clear();
      renderExisting(); renderSecPicker(); renderRows(); paintSecAvail(); renderDel();
      if (!branchId) return;
      try { sections = await loadSections(branchId); } catch (e) { log('تعذّر تحميل المناطق: ' + e.message); }
      renderExisting(); renderPlan(); renderSecPicker(); renderDel();
    }
    async function init() {
      const bx = $('#nhp-branches');
      bx.innerHTML = '<span class="nhp-msg">جاري التحميل...</span>';
      try {
        branches = await loadBranches();
        bx.textContent = '';
        branches.forEach((b) => {
          const l = document.createElement('label'); l.className = 'nhp-chip';
          const r = document.createElement('input'); r.type = 'radio'; r.name = 'nhp-br'; r.value = b.id;
          r.onchange = () => { branchId = b.id; loadBranchData(); };
          l.append(r, b.name); bx.appendChild(l);
        });
        if (!branches.length) bx.textContent = 'مفيش فروع';
      } catch (e) { bx.textContent = 'تعذّر التحميل: ' + e.message; }
    }

    $('#nhp-add').onclick = () => { plan.push({ ar: '', en: '', count: 10, start: 1 }); renderPlan(); };
    ['#nhp-pre', '#nhp-pre-en', '#nhp-start'].forEach((s) => ($(s).oninput = renderPlan));
    p.querySelectorAll('input[name="nhp-cont"],input[name="nhp-pad"],input[name="nhp-dir"]').forEach((i) => (i.onchange = () => { $('#nhp-dir-hint').style.display = radio('nhp-dir') === 'down' ? '' : 'none'; renderPlan(); }));
    $('#nhp-close').onclick = () => { if (!running) p.style.display = 'none'; };
    $('#nhp-refresh').onclick = () => { if (!running) { branchId = null; plan = []; renderPlan(); loadBranchData(); init(); } };
    $('#nhp-stop').onclick = () => (stop = true);
    $('#nhp-run').onclick = runAdd;

    renderExisting(); renderSecPicker(); renderRows(); paintSecAvail();
    p._open = () => { p.style.display = 'flex'; if (!branches.length) init(); };
    return p;
  }

  // ---------- زرار الفتح ----------
  // الكونسول Nuxt والسكريبت بيشتغل document-start، فالـbody ممكن يكون لسه مش موجود أول ما يشتغل.
  // عشان كده بنعيد المحاولة كل ثانية (ولو الزرار موجود بيرجع فورًا بدون أي شغل).
  function buildFab() {
    if (!document.body || document.getElementById(FAB_ID)) return;
    injectStyle();
    const f = document.createElement('button');
    f.id = FAB_ID; f.type = 'button';
    f.title = 'المناطق والطاولات';
    f.innerHTML = icon(22);
    f.onclick = () => {
      const p = buildPanel();
      if (p.style.display === 'flex') p.style.display = 'none';
      else p._open();
    };
    document.body.appendChild(f);
  }
  setInterval(buildFab, 1000);
  document.addEventListener('DOMContentLoaded', buildFab);
  buildFab();
})();

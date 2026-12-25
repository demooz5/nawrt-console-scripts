// ==UserScript==
// @name         Nawrt – الموظفين (إضافة جماعية + تعديل حسب الدور)
// @namespace    mahmoud.nawrt.tools
// @version      1.3
// @updateURL    https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-employees.user.js
// @downloadURL  https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-employees.user.js
// @description  إضافة موظفين واحد أو بالجملة من شيت، وعرض موظفين أي دور وتعديل بياناتهم من الجدول أو من شيت (تحديث بس، من غير إضافة)
// @match        https://console.kattoya.com/*
// @match        https://console.nawrt.com/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  const API_HOST = /(^|\.)nawrt\.com$/.test(location.host) ? 'api.nawrt.com' : 'api.kattoya.com'; // برودكشن أو ستيج
  const API = 'https://' + API_HOST;
  const PANEL_ID = 'nawrt-emp-panel';
  const FAB_ID = 'nawrt-emp-fab';
  const STYLE_ID = 'nemp-style';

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
  const norm = (s) => String(s == null ? '' : s).replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim().toLowerCase();
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const digits = (s) => String(s == null ? '' : s).replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
  const lname = (n) => (typeof n === 'string' ? n : (n && (n.ar || n.en)) || '');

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
      let m = j && (typeof j.errors === 'string' ? j.errors : (j.message || j.error));
      if (j && j.errors && typeof j.errors === 'object') m = Object.values(j.errors).flat().join(' · ') || m;
      throw new Error(m ? String(m) : 'HTTP ' + r.status);
    }
    return j;
  }

  // ---------- بيانات مرجعية ----------
  let ROLES = null, BRANCHES = null, CHANNELS = [], COUNTRY = 'EG';
  async function loadRefs(force) {
    if (ROLES && BRANCHES && !force) return;
    const [r, b] = await Promise.all([api('/api/v1/user/roles/all'), api('/api/v1/branch/branches/index')]);
    ROLES = (r.data || []).map((x) => ({ id: x.id, name: x.name || lname(x.names) || x.label || x.slug, slug: x.slug, names: x.names || {}, count: x.employees_count || 0 }));
    const arr = Array.isArray(b.data) ? b.data : (b.data && b.data.branches) || [];
    BRANCHES = arr.map((x) => ({ id: x.id, name: lname(x.name) || x.label || x.id }));
    try { COUNTRY = document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$store.state.tenant.country || 'EG'; } catch (e) { /* ignore */ }
    try { const c = await api('/api/v1/tenant/sales-channels'); CHANNELS = (c.data || []).map((x) => ({ id: x.id, slug: x.slug, name: lname(x.name) || x.slug })); } catch (e) { CHANNELS = []; }
  }
  const ORDER_TYPES = [['delivery', 'توصيل'], ['pickup', 'استلام'], ['dinein', 'داخل المطعم'], ['drivethru', 'ع الطاير']];
  const REPORT_COLS = [['order_value', 'قيمة الطلب / الإيرادات'], ['customer_contact', 'بيانات تواصل العميل'], ['payment_method', 'طريقة الدفع'], ['staff', 'أسماء الموظفين'], ['discounts', 'الخصومات'], ['comps', 'ضيافة / ترضية']];
  const REPORT_DEFAULT = ['payment_method', 'staff', 'discounts', 'comps']; // نفس افتراضي فورم الكونسول للموظف الجديد
  const isAll = (a) => !Array.isArray(a) || a.includes('*');
  const roleById = (id) => (ROLES || []).find((r) => r.id === id);
  function resolveRole(v) {
    const s = norm(v);
    if (!s) return null;
    return (ROLES || []).find((r) => r.id === String(v).trim() || norm(r.name) === s || norm(r.slug) === s || norm(r.names.ar) === s || norm(r.names.en) === s) || null;
  }
  const ALL_WORDS = ['الكل', 'كل الفروع', 'all', '*'];
  // بيرجّع {all:true} أو {ids:[...]} أو {err}
  function resolveBranches(v) {
    const s = String(v == null ? '' : v).trim();
    if (!s || ALL_WORDS.includes(norm(s))) return { all: true };
    const parts = s.split(/[,،;|\n]+/).map((x) => x.trim()).filter(Boolean);
    const ids = [], bad = [];
    parts.forEach((p) => {
      const b = (BRANCHES || []).find((x) => x.id === p || norm(x.name) === norm(p));
      if (b) { if (!ids.includes(b.id)) ids.push(b.id); } else bad.push(p);
    });
    if (bad.length) return { err: 'فرع مش موجود: ' + bad.join('، ') };
    return ids.length ? { ids } : { all: true };
  }
  const branchesText = (sel) => (sel.all ? 'الكل' : sel.ids.map((id) => (BRANCHES.find((b) => b.id === id) || {}).name || id).join('، '));

  // ---------- قراءة الشيت (لصق من Excel/Sheets أو CSV) ----------
  const COLS = {
    id: ['id', 'المعرف', 'رقم الموظف'],
    name: ['الاسم', 'name', 'اسم الموظف'],
    email: ['البريد', 'البريد الالكتروني', 'البريد الإلكتروني', 'الايميل', 'الإيميل', 'email', 'e-mail'],
    username: ['اسم المستخدم', 'username', 'user', 'يوزر'],
    password: ['كلمة المرور', 'كلمه المرور', 'الباسورد', 'password'],
    pin: ['pin', 'رمز الكاشير', 'الرمز', 'رمز الكاشير (pin)'],
    mobile: ['الهاتف', 'الموبايل', 'رقم الهاتف', 'mobile', 'phone'],
    role: ['الدور', 'role'],
    branches: ['الفروع', 'الفرع', 'branches', 'branch'],
  };
  function splitLine(line, sep) {
    if (sep === '\t') return line.split('\t');
    const out = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
      else if (c === '"') q = true; else if (c === sep) { out.push(cur); cur = ''; } else cur += c;
    }
    out.push(cur);
    return out;
  }
  // بيرجّع ليستة objects بمفاتيح COLS. لو أول صف عناوين بيقرا بيها، وإلا بالترتيب الافتراضي
  function parseSheet(text, defaultOrder) {
    const lines = String(text || '').replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
    if (!lines.length) return [];
    const sep = lines[0].includes('\t') ? '\t' : ',';
    const rows = lines.map((l) => splitLine(l, sep).map((x) => x.trim()));
    const head = rows[0].map(norm);
    let order = null;
    const keyOf = (h) => Object.keys(COLS).find((k) => COLS[k].some((a) => norm(a) === h));
    if (head.some((h) => keyOf(h))) { order = head.map(keyOf); rows.shift(); }
    else order = defaultOrder;
    return rows.map((r) => { const o = {}; order.forEach((k, i) => { if (k) o[k] = r[i] == null ? '' : r[i]; }); return o; });
  }
  function downloadCSV(name, header, rows) {
    const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const lines = [header.map(q).join(',')].concat(rows.map((r) => r.map(q).join(',')));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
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

  // ---------- الواجهة (هوية نورت) ----------
  const ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="{S}" height="{S}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6"/><path d="M22 11h-6"/></svg>';
  const icon = (n) => ICON.replace(/\{S\}/g, n);

  function injectStyle() {
    if (document.getElementById(STYLE_ID) || !document.head) return;
    const P = '#' + PANEL_ID;
    const st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = `
#${FAB_ID}{position:fixed;top:14px;left:calc(50% + 26px);z-index:99998;width:38px;height:38px;border-radius:12px;border:0;padding:0;
  display:flex;align-items:center;justify-content:center;cursor:pointer;color:#fff;touch-action:none;user-select:none;
  background:var(--primary_color,#b42025);box-shadow:0 3px 10px rgba(var(--primary_color_rgb,180,32,37),.35);transition:background .15s,box-shadow .15s}
#${FAB_ID}:hover{background:var(--primary_color_hover,#8f181c)}
#${FAB_ID}.is-drag{cursor:grabbing;box-shadow:0 8px 24px rgba(15,23,42,.35);transition:none}

${P}{position:fixed;inset:0;z-index:99999;display:none;align-items:center;justify-content:center;background:rgba(0,0,0,.5);
  font-family:"IBM Plex Sans Arabic",sans-serif;font-size:14px;color:var(--text_body,#5e5873);direction:rtl}
${P} *{box-sizing:border-box;font-family:inherit}
${P} .nhp-box{position:relative;width:min(1280px,96vw);height:min(88vh,840px);background:#fff;border-radius:16px;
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
${P} .nhp-side > *{flex-shrink:0}
${P} .nhp-main{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;padding:16px 20px;gap:10px}
${P} .nhp-sec{font-size:11px;font-weight:700;letter-spacing:.5px;color:#475569;margin-top:6px}
${P} .nhp-val{width:100%;padding:9px 12px;border-radius:10px;border:1px solid var(--input_border,#e0dfe2);background:#fff;color:#0f172a;font-size:14px;font-weight:600;outline:none}
${P} .nhp-val:focus{border-color:var(--primary_color,#b42025);box-shadow:0 0 0 3px rgba(var(--primary_color_rgb,180,32,37),.12)}
${P} textarea.nhp-val{height:130px;resize:vertical;direction:ltr;text-align:left;font-family:ui-monospace,Consolas,monospace;font-size:12px;font-weight:500;line-height:1.6}
${P} select.nhp-val{padding:8px 10px}
${P} .nhp-hint{font-size:11px;color:#64748b;line-height:1.6}
${P} .nhp-btn{border:0;border-radius:10px;padding:10px 18px;font-size:14px;font-weight:600;cursor:pointer;transition:background .15s;white-space:nowrap}
${P} .nhp-btn--primary{background:var(--primary_color,#b42025);color:#fff}
${P} .nhp-btn--primary:hover:not(:disabled){background:var(--primary_color_hover,#8f181c)}
${P} .nhp-btn--ghost{background:#e2e8f0;color:#475569}
${P} .nhp-btn--ghost:hover:not(:disabled){background:#cbd5e1}
${P} .nhp-btn--sm{padding:6px 12px;font-size:12px}
${P} .nhp-btn:disabled{opacity:.5;cursor:not-allowed}
${P} .nhp-actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:auto;padding-top:8px}
${P} .nhp-actions .nhp-btn--primary{flex:1}
${P} .nhp-log{display:none;max-height:150px;min-height:44px;overflow:auto;background:#fff;border:1px solid #e2e8f0;border-radius:10px;
  padding:8px 10px;white-space:pre-wrap;font-size:12px;color:#475569;flex:none}
${P} .nhp-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
${P} .nhp-count{font-size:11px;font-weight:600;padding:2px 8px;border-radius:999px;background:#f1f5f9;color:#64748b}
${P} .nhp-chips{display:flex;flex-wrap:wrap;gap:6px}
${P} .nhp-chip{position:relative;display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:999px;cursor:pointer;
  background:#fff;border:1px solid var(--input_border,#e0dfe2);color:#475569;font-size:13px;font-weight:500;user-select:none;transition:all .12s}
${P} .nhp-chip input{position:absolute;opacity:0;pointer-events:none}
${P} .nhp-chip:hover{border-color:var(--primary_color,#b42025)}
${P} .nhp-chip:has(input:checked){background:var(--primary_color,#b42025);border-color:var(--primary_color,#b42025);color:#fff}
${P} .nhp-chip small{font-size:11px;opacity:.75}
${P} .nzt-tabs{display:flex;gap:4px;background:#f1f5f9;padding:4px;border-radius:12px;margin-inline-start:16px}
${P} .nzt-tab{position:relative;padding:7px 16px;border-radius:9px;cursor:pointer;font-size:13px;font-weight:700;color:#64748b;user-select:none}
${P} .nzt-tab input{position:absolute;opacity:0;pointer-events:none}
${P} .nzt-tab:has(input:checked){background:#fff;color:var(--primary_color,#b42025);box-shadow:0 1px 3px rgba(15,23,42,.12)}
${P}:has(input[name=nemp-tab][value=add]:checked) .nemp-t--edit,
${P}:has(input[name=nemp-tab][value=edit]:checked) .nemp-t--add{display:none !important}
${P} .nemp-col{display:flex;flex-direction:column;gap:8px}
${P} .nemp-fill{flex:1;min-height:0}
${P} .nemp-list{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:6px;padding:2px}
${P} .nemp-msg{color:#94a3b8;padding:12px 4px}
${P} .nemp-row{display:grid;gap:6px;align-items:center;padding:7px 8px;border-radius:12px;background:#fff;border:1px solid var(--border_color,#eae8ed)}
${P} .nemp-row--add{grid-template-columns:24px minmax(0,1.1fr) minmax(0,1.3fr) minmax(0,1fr) minmax(0,.9fr) 72px minmax(0,.9fr) minmax(0,1fr) minmax(0,1fr) 150px 30px}
${P} .nemp-row--edit{grid-template-columns:minmax(0,1.1fr) minmax(0,1.3fr) minmax(0,1fr) minmax(0,.9fr) minmax(0,1fr) minmax(0,1fr) minmax(0,.9fr) 72px 120px 96px}
${P} .nemp-row > *{min-width:0}
${P} .nemp-head{border:1px solid transparent;font-size:11px;font-weight:700;color:#64748b;padding-top:2px;padding-bottom:2px;position:sticky;top:0;z-index:1;background:#fff}
${P} .nemp-head > span{padding-inline-start:8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
${P} .nemp-head > span:first-child{padding-inline-start:0}
${P} .nemp-row--add.nemp-head > span:first-child{text-align:center}
${P} .nemp-row .nhp-badge{justify-self:stretch;text-align:center;max-width:none}
${P} .nemp-acc{border:0;border-radius:8px;padding:6px 8px;font-size:12px;font-weight:700;cursor:pointer;background:rgba(var(--primary_color_rgb,180,32,37),.1);color:var(--primary_color,#b42025);white-space:nowrap}
${P} .nemp-acc:hover{background:rgba(var(--primary_color_rgb,180,32,37),.18)}
${P} .nemp-drop{position:relative}
${P} .nemp-drop.is-over textarea{border:2px dashed var(--primary_color,#b42025);background:rgba(var(--primary_color_rgb,180,32,37),.04)}
${P} .nemp-drop.is-over::after{content:"سيب الملف هنا";position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:700;color:var(--primary_color,#b42025);pointer-events:none}
${P} .nemp-dlg{position:absolute;inset:0;z-index:5;display:none;align-items:center;justify-content:center;background:rgba(15,23,42,.35);border-radius:16px}
${P} .nemp-dlg.is-open{display:flex}
${P} .nemp-dlg-box{width:min(760px,92%);max-height:92%;background:#fff;border-radius:14px;box-shadow:0 16px 48px rgba(15,23,42,.3);display:flex;flex-direction:column;overflow:hidden}
${P} .nemp-dlg-head{display:flex;align-items:center;gap:10px;padding:14px 18px;border-bottom:1px solid #eef0f4}
${P} .nemp-dlg-body{flex:1;min-height:0;overflow:auto;padding:14px 18px;display:grid;grid-template-columns:1fr 1fr;gap:14px 18px}
${P} .nemp-dlg-foot{display:flex;gap:8px;padding:12px 18px;border-top:1px solid #eef0f4;align-items:center}
${P} .nemp-f{display:flex;flex-direction:column;gap:6px;min-width:0}
${P} .nemp-f--wide{grid-column:1/-1}
${P} .nemp-f > b{font-size:12px;color:#0f172a}
${P} .nemp-opts{display:flex;flex-wrap:wrap;gap:6px 14px}
${P} .nemp-opts label{display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer;color:#334155}
${P} .nemp-opts label.is-dis{opacity:.45;pointer-events:none}
${P} .nemp-tree{max-height:170px;overflow:auto;border:1px solid #e2e8f0;border-radius:10px;padding:6px 10px;display:flex;flex-direction:column;gap:3px}
${P} .nemp-tree .sec{font-weight:700;font-size:12px;color:#0f172a;margin-top:4px}
${P} .nemp-tree label{display:flex;align-items:center;gap:6px;font-size:12px;cursor:pointer}
${P} .nemp-tree .tb{padding-inline-start:20px}
${P} .nemp-row .nhp-val{padding:6px 7px;font-size:12px;border-radius:8px;font-weight:600}
${P} .nemp-row .nhp-val.is-bad{border-color:#f87171;background:#fef2f2}
${P} .nemp-row.is-dirty{border-color:#f59e0b;background:#fffbeb}
${P} .nemp-row.is-off{opacity:.45}
${P} .nemp-n{font-size:11px;font-weight:700;color:#94a3b8;text-align:center}
${P} .nemp-x{border:0;background:#f1f5f9;border-radius:8px;width:28px;height:28px;cursor:pointer;color:#64748b;font-size:12px}
${P} .nemp-x:hover{background:#fee2e2;color:#b42020}
${P} .nhp-badge{flex:none;justify-self:end;font-size:11px;font-weight:600;padding:2px 9px;border-radius:999px;white-space:nowrap;max-width:190px;overflow:hidden;text-overflow:ellipsis}
${P} .nhp-badge--wait{background:#f1f5f9;color:#64748b}
${P} .nhp-badge--ok{background:rgba(22,163,74,.12);color:#15803d}
${P} .nhp-badge--bad{background:rgba(220,38,38,.12);color:#b91c1c}
${P} .nhp-badge--mid{background:rgba(245,158,11,.14);color:#b45309}
${P} .nhp-badge--run{background:rgba(var(--primary_color_rgb,180,32,37),.1);color:var(--primary_color,#b42025)}
${P} .nemp-search{width:auto;flex:1;min-width:160px;padding:7px 10px;font-size:13px}
${P} .nemp-roles{display:flex;flex-direction:column;gap:4px;max-height:260px;overflow:auto}
${P} .nemp-roles .nhp-chip{justify-content:space-between;border-radius:10px}
${P} .nemp-brs{display:flex;flex-direction:column;gap:2px;max-height:150px;overflow:auto;background:#fff;border:1px solid #e2e8f0;border-radius:10px;padding:6px 8px}
${P} .nemp-brs label{display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer}
${P} input[type=checkbox]{accent-color:var(--primary_color,#b42025);width:15px;height:15px;margin:0}
@media (max-width:900px){${P} .nhp-body{flex-direction:column}${P} .nhp-side{width:auto;max-height:45%}}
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
            <div class="nhp-eyebrow">الموظفين والأدوار</div>
            <div class="nhp-title">الموظفين</div>
          </div>
          <div class="nzt-tabs">
            <label class="nzt-tab"><input type="radio" name="nemp-tab" value="add" checked>إضافة موظفين</label>
            <label class="nzt-tab"><input type="radio" name="nemp-tab" value="edit">تعديل حسب الدور</label>
          </div>
          <div class="nhp-x"><button class="nhp-icon-btn" id="nemp-close" title="إغلاق (Esc)" type="button">✕</button></div>
        </div>
        <div class="nhp-body">
          <aside class="nhp-side">
            <!-- ===== إضافة ===== -->
            <div class="nemp-t--add nemp-col">
              <div class="nhp-sec" style="margin-top:0">الدور الافتراضي</div>
              <select class="nhp-val" id="nemp-def-role"><option value="">— اختار —</option></select>
              <div class="nhp-sec">الفروع الافتراضية</div>
              <div class="nhp-chips">
                <label class="nhp-chip"><input type="radio" name="nemp-def-br" value="all" checked>كل الفروع</label>
                <label class="nhp-chip"><input type="radio" name="nemp-def-br" value="some">فروع محددة</label>
              </div>
              <div class="nemp-brs" id="nemp-def-brs" style="display:none"></div>
              <div class="nhp-hint">بيتحطوا لأي صف جديد أو صف في الشيت الدور أو الفروع فيه فاضيين.</div>

              <div class="nhp-sec">إضافة بالجملة من شيت</div>
              <input type="file" id="nemp-add-file" accept=".csv,.tsv,.txt,text/csv" style="display:none">
              <div class="nhp-chips">
                <button class="nhp-btn nhp-btn--ghost nhp-btn--sm" id="nemp-add-pick" type="button">اختار ملف CSV…</button>
                <button class="nhp-btn nhp-btn--ghost nhp-btn--sm" id="nemp-add-tpl" type="button">نزّل القالب</button>
              </div>
              <div class="nemp-drop" id="nemp-add-drop"><textarea class="nhp-val" id="nemp-add-in" placeholder="اسحب ملف CSV هنا، أو الصق من الشيت&#10;&#10;الاسم	البريد	اسم المستخدم	كلمة المرور	PIN	الهاتف	الدور	الفروع"></textarea></div>
              <button class="nhp-btn nhp-btn--ghost nhp-btn--sm" id="nemp-add-load" type="button">حط الشيت في الجدول</button>
              <div class="nhp-hint">
                الصق من Excel/Sheets بأي ترتيب لو أول صف فيه العناوين (الاسم، البريد، اسم المستخدم، كلمة المرور، PIN، الهاتف، الدور، الفروع).
                من غير عناوين بيتقري بالترتيب ده. الفروع: «الكل» أو أسماء مفصولة بـ «،». الدور بالاسم زي ما هو في الكونسول.
              </div>
              <div class="nhp-actions">
                <button class="nhp-btn nhp-btn--primary" id="nemp-add-run" type="button">إضافة الموظفين</button>
              </div>
            </div>

            <!-- ===== تعديل ===== -->
            <div class="nemp-t--edit nemp-col">
              <div class="nhp-sec" style="margin-top:0">اختار الدور</div>
              <div class="nemp-roles" id="nemp-roles"><span class="nemp-msg">جاري التحميل...</span></div>

              <div class="nhp-sec">تعديل من شيت (تحديث بس)</div>
              <div class="nhp-chips">
                <button class="nhp-btn nhp-btn--ghost nhp-btn--sm" id="nemp-exp" type="button">نزّل موظفين الدور (CSV)</button>
                <button class="nhp-btn nhp-btn--ghost nhp-btn--sm" id="nemp-imp-pick" type="button">اختار ملف…</button>
              </div>
              <input type="file" id="nemp-imp-file" accept=".csv,.tsv,.txt,text/csv" style="display:none">
              <div class="nemp-drop" id="nemp-imp-drop"><textarea class="nhp-val" id="nemp-imp-in" placeholder="اسحب ملف CSV هنا، أو الصق من الشيت&#10;&#10;id	الاسم	البريد	اسم المستخدم	الهاتف	الدور	الفروع	كلمة المرور	PIN"></textarea></div>
              <button class="nhp-btn nhp-btn--ghost nhp-btn--sm" id="nemp-imp-apply" type="button">طبّق الشيت على الجدول</button>
              <div class="nhp-hint">
                نزّل الشيت، عدّل فيه، وارفعه أو الصقه هنا. كل صف بيتطابق مع موظف موجود بالـid (أو اسم المستخدم أو البريد)، والخانة الفاضية = زي ما هي.
                الصف اللي مش لاقي موظفه بيتخطّى — مفيش أي إضافة جديدة. التعديلات بتظهر في الجدول ومش بتتحفظ غير لما تدوس «حفظ».
              </div>
              <div class="nhp-actions">
                <button class="nhp-btn nhp-btn--primary" id="nemp-save" type="button" disabled>حفظ التعديلات</button>
                <button class="nhp-btn nhp-btn--ghost" id="nemp-reset" type="button">تراجع</button>
              </div>
            </div>

            <button class="nhp-btn nhp-btn--ghost" id="nemp-stop" type="button" disabled>إيقاف</button>
          </aside>

          <main class="nhp-main">
            <div class="nhp-bar nemp-after" style="display:none">
              <span class="nhp-hint" id="nemp-after-t"></span>
              <button class="nhp-btn nhp-btn--ghost nhp-btn--sm" id="nemp-retry" type="button">أعد الفاشلة</button>
              <button class="nhp-btn nhp-btn--primary nhp-btn--sm" id="nemp-xlsx" type="button">نزّل التقرير (Excel)</button>
              <button class="nhp-btn nhp-btn--ghost nhp-btn--sm" id="nemp-csv" type="button">CSV</button>
            </div>
            <div class="nhp-log" id="nemp-log"></div>

            <div class="nemp-t--add nemp-col nemp-fill">
              <div class="nhp-bar">
                <div class="nhp-sec" style="margin:0">الموظفين الجداد</div>
                <span class="nhp-count" id="nemp-add-count">0</span>
                <span class="nhp-hint" id="nemp-add-sum" style="margin-inline-start:auto"></span>
                <button class="nhp-btn nhp-btn--ghost nhp-btn--sm" id="nemp-add-row" type="button">+ موظف</button>
                <button class="nhp-btn nhp-btn--ghost nhp-btn--sm" id="nemp-add-clear" type="button">مسح الكل</button>
              </div>
              <div class="nemp-list" id="nemp-add-list"></div>
            </div>

            <div class="nemp-t--edit nemp-col nemp-fill">
              <div class="nhp-bar">
                <div class="nhp-sec" style="margin:0" id="nemp-ed-title">موظفين الدور</div>
                <span class="nhp-count" id="nemp-ed-count">0</span>
                <input class="nhp-val nemp-search" id="nemp-ed-q" placeholder="دوّر بالاسم أو اسم المستخدم أو الهاتف...">
                <span class="nhp-hint" id="nemp-ed-sum"></span>
                <button class="nhp-icon-btn" id="nemp-ed-reload" title="تحديث" type="button">⟳</button>
              </div>
              <div class="nemp-list" id="nemp-ed-list"><div class="nemp-msg">اختار دور من اليمين.</div></div>
            </div>
          </main>
        </div>
        <div class="nemp-dlg" id="nemp-dlg">
          <div class="nemp-dlg-box">
            <div class="nemp-dlg-head">
              <div><div class="nhp-eyebrow">نطاقات الوصول وإعدادات الكاشير</div><div class="nhp-title" id="nemp-dlg-title"></div></div>
              <div class="nhp-x"><button class="nhp-icon-btn" id="nemp-dlg-x" type="button">✕</button></div>
            </div>
            <div class="nemp-dlg-body" id="nemp-dlg-body"></div>
            <div class="nemp-dlg-foot">
              <button class="nhp-btn nhp-btn--primary" id="nemp-dlg-save" type="button">حفظ نطاقات الموظف</button>
              <button class="nhp-btn nhp-btn--ghost" id="nemp-dlg-cancel" type="button">إلغاء</button>
              <span class="nhp-hint" id="nemp-dlg-msg" style="margin-inline-start:auto"></span>
            </div>
          </div>
        </div>
      </div>`;

    let running = false, stop = false;
    p.addEventListener('mousedown', (e) => { if (e.target === p && !running) p.style.display = 'none'; });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || p.style.display !== 'flex' || running) return;
      const d = p.querySelector('#nemp-dlg');
      if (d && d.classList.contains('is-open')) d.classList.remove('is-open'); else p.style.display = 'none';
    });
    document.body.appendChild(p);

    const $ = (s) => p.querySelector(s);
    const radio = (n) => (p.querySelector(`input[name="${n}"]:checked`) || {}).value;
    const logBox = $('#nemp-log');
    const log = (m) => { logBox.style.display = 'block'; logBox.textContent += m + '\n'; logBox.scrollTop = logBox.scrollHeight; };
    const clearLog = () => { logBox.textContent = ''; logBox.style.display = 'none'; };
    const badge = (el, cls, txt) => { el.className = 'nhp-badge nhp-badge--' + cls; el.textContent = txt; el.title = txt; };
    const busy = (on) => {
      running = on; if (on) stop = false;
      p.querySelectorAll('#nemp-add-run,#nemp-save,#nemp-retry,#nemp-imp-apply,#nemp-add-load').forEach((x) => (x.disabled = on));
      $('#nemp-stop').disabled = !on;
      if (!on) updEdit();
    };
    $('#nemp-stop').onclick = () => (stop = true);
    $('#nemp-close').onclick = () => { if (!running) p.style.display = 'none'; };

    // ---------- التقرير ----------
    let report = [], lastFailed = [], lastVerb = '';
    function showAfter() {
      p.querySelector('.nemp-after').style.display = report.length ? 'flex' : 'none';
      $('#nemp-retry').style.display = lastFailed.length ? '' : 'none';
      $('#nemp-retry').textContent = `أعد الفاشلة (${lastFailed.length})`;
      $('#nemp-after-t').textContent = 'آخر عملية: ' + lastVerb;
    }
    $('#nemp-csv').onclick = () => downloadCSV(`employees-report-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.csv`,
      ['#', 'الاسم', 'اسم المستخدم', 'البريد', 'الحالة', 'السبب'],
      report.map((r, i) => [i + 1, r.name, r.username, r.email, r.status, r.reason]));
    $('#nemp-xlsx').onclick = () => saveXlsx([['#', 'الاسم', 'اسم المستخدم', 'البريد', 'الحالة', 'السبب']].concat(report.map((r, i) => [i + 1, r.name, r.username, r.email, r.status, r.reason])), 'employees-report', 'تقرير ' + lastVerb);
    $('#nemp-retry').onclick = () => { if (running) return; if (lastVerb === 'إضافة') runAdd(true); else saveEdits(true); };

    const roleOptions = (sel) => '<option value="">— الدور —</option>' + (ROLES || []).map((r) => `<option value="${esc(r.id)}"${r.id === sel ? ' selected' : ''}>${esc(r.name)}</option>`).join('');

    // ================= إضافة =================
    let addRows = []; // {name,email,username,password,pin,mobile,role_id,branches(text),del,el,b,ok,err}
    const defRole = () => $('#nemp-def-role').value;
    const defBranchesText = () => {
      if (radio('nemp-def-br') !== 'some') return 'الكل';
      const ids = [...p.querySelectorAll('#nemp-def-brs input:checked')].map((x) => x.value);
      return ids.length ? branchesText({ ids }) : 'الكل';
    };
    function newAddRow(o) {
      o = o || {};
      const role = o.role ? resolveRole(o.role) : null;
      return {
        name: o.name || '', email: o.email || '', username: o.username || '', password: o.password || '', pin: digits(o.pin || ''),
        mobile: digits(o.mobile || ''), role_id: role ? role.id : (o.role ? '' : defRole()), roleRaw: o.role && !role ? o.role : '',
        branches: o.branches != null && String(o.branches).trim() !== '' ? String(o.branches).trim() : defBranchesText(), del: false,
      };
    }
    function validateAdd(r) {
      const errs = [];
      if (!r.name.trim()) errs.push('الاسم');
      if (!/^\S+@\S+\.\S+$/.test(r.email.trim())) errs.push('البريد');
      if (!/^[A-Za-z0-9_.\-]{3,32}$/.test(r.username.trim())) errs.push('اسم المستخدم (3–32 حرف/رقم)');
      if (!r.password) errs.push('كلمة المرور');
      if (r.pin && !/^\d{6}$/.test(r.pin)) errs.push('PIN لازم 6 أرقام');
      if (!r.role_id) errs.push(r.roleRaw ? 'دور مش موجود: ' + r.roleRaw : 'الدور');
      const br = resolveBranches(r.branches);
      if (br.err) errs.push(br.err);
      const dupU = addRows.filter((x) => !x.del && x !== r && r.username.trim() && norm(x.username) === norm(r.username)).length;
      if (dupU) errs.push('اسم المستخدم متكرر في الجدول');
      return errs;
    }
    const ADD_FIELDS = [['name', 'الاسم'], ['email', 'البريد', 'ltr'], ['username', 'اسم المستخدم', 'ltr'], ['password', 'كلمة المرور', 'ltr', 'password'], ['pin', 'PIN', 'ltr'], ['mobile', 'الهاتف', 'ltr']];
    function evalAdd(r) {
      if (!r.el) return;
      r.el.classList.toggle('is-off', r.del);
      r.el.querySelector('.nemp-x').textContent = r.del ? '↺' : '✕';
      const errs = r.del ? [] : validateAdd(r);
      r.ok = !r.del && !errs.length;
      r.el.querySelectorAll('[data-k]').forEach((inp) => {
        const k = inp.dataset.k;
        inp.classList.toggle('is-bad', !r.del && errs.some((e) => (k === 'role_id' && e.includes('دور')) || (k === 'branches' && e.includes('فرع')) || e.startsWith(({ name: 'الاسم', email: 'البريد', username: 'اسم المستخدم', password: 'كلمة المرور', pin: 'PIN' })[k] || '§')));
      });
      if (r.del) badge(r.b, 'wait', 'متشال');
      else if (errs.length) badge(r.b, 'bad', 'ناقص: ' + errs.join('، '));
      else if (!r.status) badge(r.b, 'wait', 'جاهز');
    }
    function updAddSum() {
      const ok = addRows.filter((r) => r.ok).length, off = addRows.filter((r) => r.del).length, bad = addRows.length - ok - off;
      $('#nemp-add-count').textContent = addRows.length;
      $('#nemp-add-sum').textContent = addRows.length ? `جاهز ${ok}` + (bad ? ` · ناقص ${bad}` : '') + (off ? ` · متشال ${off}` : '') : '';
    }
    function renderAdd() {
      const box = $('#nemp-add-list');
      box.textContent = '';
      if (!addRows.length) { box.innerHTML = '<div class="nemp-msg">دوس «+ موظف» عشان تضيف واحد، أو الصق شيت على اليمين ودوس «حط الشيت في الجدول».</div>'; updAddSum(); return; }
      const head = document.createElement('div');
      head.className = 'nemp-row nemp-row--add nemp-head';
      ['#', 'الاسم *', 'البريد *', 'اسم المستخدم *', 'كلمة المرور *', 'PIN', 'الهاتف', 'الدور *', 'الفروع', 'الحالة', ''].forEach((h) => { const s = document.createElement('span'); s.textContent = h; head.appendChild(s); });
      box.appendChild(head);
      addRows.forEach((r, i) => {
        const el = document.createElement('div');
        el.className = 'nemp-row nemp-row--add';
        const n = document.createElement('span'); n.className = 'nemp-n'; n.textContent = i + 1; el.appendChild(n);
        ADD_FIELDS.forEach(([k, ph, dir, type]) => {
          const inp = document.createElement('input');
          inp.className = 'nhp-val'; inp.dataset.k = k; inp.placeholder = ph; if (dir) inp.dir = dir; if (type) inp.type = type;
          inp.value = r[k]; inp.autocomplete = 'off';
          inp.oninput = () => { r[k] = k === 'pin' || k === 'mobile' ? digits(inp.value) : inp.value; r.status = ''; addRows.forEach(evalAdd); updAddSum(); };
          el.appendChild(inp);
        });
        const rs = document.createElement('select'); rs.className = 'nhp-val'; rs.dataset.k = 'role_id';
        rs.innerHTML = roleOptions(r.role_id);
        rs.onchange = () => { r.role_id = rs.value; r.roleRaw = ''; r.status = ''; evalAdd(r); updAddSum(); };
        el.appendChild(rs);
        const bi = document.createElement('input'); bi.className = 'nhp-val'; bi.dataset.k = 'branches'; bi.placeholder = 'الكل'; bi.value = r.branches;
        bi.title = 'الكل، أو أسماء الفروع مفصولة بـ ،\n' + (BRANCHES || []).map((b) => b.name).join('، ');
        bi.oninput = () => { r.branches = bi.value; r.status = ''; evalAdd(r); updAddSum(); };
        el.appendChild(bi);
        const b = document.createElement('span'); el.appendChild(b);
        const x = document.createElement('button'); x.type = 'button'; x.className = 'nemp-x'; x.title = 'شيل / رجّع';
        x.onclick = () => { r.del = !r.del; addRows.forEach(evalAdd); updAddSum(); };
        el.appendChild(x);
        r.el = el; r.b = b;
        box.appendChild(el);
      });
      addRows.forEach(evalAdd);
      updAddSum();
    }
    $('#nemp-add-row').onclick = () => { addRows.push(newAddRow()); renderAdd(); const l = $('#nemp-add-list'); l.scrollTop = l.scrollHeight; };
    $('#nemp-add-clear').onclick = () => { if (running) return; if (addRows.length && !confirm('تمسح كل الصفوف من الجدول؟')) return; addRows = []; renderAdd(); };
    $('#nemp-add-tpl').onclick = () => downloadCSV('employees-template.csv', ['الاسم', 'البريد', 'اسم المستخدم', 'كلمة المرور', 'PIN', 'الهاتف', 'الدور', 'الفروع'],
      [['موظف تجريبي', 'test@example.com', 'test01', '', '', '01000000000', (ROLES && ROLES[0] && ROLES[0].name) || 'كاشير', 'الكل']]);
    $('#nemp-add-pick').onclick = () => $('#nemp-add-file').click();
    $('#nemp-add-file').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; $('#nemp-add-in').value = await f.text(); $('#nemp-add-pick').textContent = f.name; e.target.value = ''; if (!running) $('#nemp-add-load').click(); };
    $('#nemp-add-load').onclick = () => {
      clearLog();
      const rows = parseSheet($('#nemp-add-in').value, ['name', 'email', 'username', 'password', 'pin', 'mobile', 'role', 'branches']);
      if (!rows.length) return log('الشيت فاضي.');
      const empty = addRows.filter((r) => !r.name && !r.email && !r.username);
      addRows = addRows.filter((r) => !empty.includes(r)).concat(rows.filter((o) => Object.values(o).some((v) => String(v).trim())).map(newAddRow));
      renderAdd();
      log(`اتحط ${rows.length} صف في الجدول — راجعهم ودوس «إضافة الموظفين».`);
    };
    $('#nemp-def-role').onchange = () => { addRows.forEach((r) => { if (!r.role_id && !r.roleRaw) r.role_id = defRole(); }); renderAdd(); };
    p.querySelectorAll('input[name=nemp-def-br]').forEach((x) => x.addEventListener('change', () => { $('#nemp-def-brs').style.display = radio('nemp-def-br') === 'some' ? 'flex' : 'none'; }));

    function addBody(r) {
      const role = roleById(r.role_id);
      const br = resolveBranches(r.branches);
      const body = {
        name: r.name.trim(), email: r.email.trim() || null, username: r.username.trim() || null, password: r.password || null, pin: r.pin || null,
        mobile: r.mobile || null, country_code: COUNTRY, role_id: r.role_id, maximum_active_orders: 0, working_time_id: null, customer_group_ids: [],
        branches: br.all ? [] : br.ids, scopes: { branch: br.all ? ['*'] : null, report_column: REPORT_DEFAULT.slice() },
      };
      if (!role || role.slug !== 'super_admin') Object.assign(body, {
        pos_defaults: { order_type: null, channel: null, lock_order_type: false, lock_channel: false },
        sign_in_rules: { single_device: false, device_ids: null, branch_network_only: false, gps_only: false },
        auto_signout: { after_send_or_print: false, idle_minutes: null },
      });
      return body;
    }
    async function runAdd(retry) {
      clearLog();
      addRows.forEach(evalAdd);
      const todo = retry ? lastFailed.filter((r) => addRows.includes(r) && r.ok) : addRows.filter((r) => r.ok && r.status !== 'ok');
      if (!todo.length) return log(addRows.length ? 'مفيش صفوف جاهزة — كمّل الخانات الحمرا.' : 'الجدول فاضي.');
      const notReady = addRows.filter((r) => !r.del && !r.ok).length;
      if (!confirm(`هضيف ${todo.length} موظف${notReady ? `\n(${notReady} صف ناقص هيتخطّى)` : ''}\n\nتكمل؟`)) return;
      busy(true);
      report = retry ? report.filter((x) => !todo.some((t) => t.username === x.username)) : addRows.filter((r) => !r.del && !r.ok).map((r) => ({ name: r.name, username: r.username, email: r.email, status: 'اتخطّى', reason: r.b.textContent }));
      lastFailed = []; lastVerb = 'إضافة';
      let ok = 0, fail = 0, done = 0;
      try {
        for (let i = 0; i < todo.length && !stop; i++) {
          const r = todo[i];
          badge(r.b, 'run', `جاري... ${i + 1}/${todo.length}`);
          try {
            await api('/api/v1/user/employees/create', 'POST', addBody(r));
            ok++; r.status = 'ok'; badge(r.b, 'ok', 'اتضاف');
            report.push({ name: r.name, username: r.username, email: r.email, status: 'اتضاف', reason: '' });
          } catch (e) {
            fail++; r.status = 'fail'; badge(r.b, 'bad', 'فشل: ' + e.message);
            report.push({ name: r.name, username: r.username, email: r.email, status: 'فشل', reason: e.message });
            lastFailed.push(r); log(`✖ ${r.name} (${r.username}) — ${e.message}`);
          }
          done++;
          await sleep(150);
        }
        todo.slice(done).forEach((r) => { lastFailed.push(r); report.push({ name: r.name, username: r.username, email: r.email, status: 'ما اتنفذش (إيقاف)', reason: '' }); });
        log(`${stop ? '⏹ اتوقف. ' : ''}اتضاف: ${ok} | فشل: ${fail}`);
        if (ok) { ROLES = null; loadRefs(true).then(renderRoles).catch(() => {}); }
      } finally { busy(false); showAfter(); }
    }
    $('#nemp-add-run').onclick = () => { if (!running) runAdd(false); };

    // ================= تعديل حسب الدور =================
    let edRole = null, emps = []; // {id, v(view), o(original), n(new), el, b}
    const ED_FIELDS = ['name', 'email', 'username', 'mobile', 'role_id', 'branches', 'password', 'pin'];
    const empDirty = (e) => ED_FIELDS.some((k) => String(e.n[k] == null ? '' : e.n[k]) !== String(e.o[k] == null ? '' : e.o[k]));
    function renderRoles() {
      const box = $('#nemp-roles');
      if (!ROLES) return;
      box.textContent = '';
      ROLES.forEach((r) => {
        const l = document.createElement('label'); l.className = 'nhp-chip';
        const i = document.createElement('input'); i.type = 'radio'; i.name = 'nemp-role'; i.value = r.id; if (edRole === r.id) i.checked = true;
        i.onchange = () => openRole(r.id);
        const s = document.createElement('small'); s.textContent = r.count;
        l.append(i, r.name, s); box.appendChild(l);
      });
      $('#nemp-def-role').innerHTML = roleOptions($('#nemp-def-role').value || '');
      $('#nemp-def-brs').innerHTML = (BRANCHES || []).map((b) => `<label><input type="checkbox" value="${esc(b.id)}"> ${esc(b.name)}</label>`).join('');
    }
    async function openRole(roleId, force) {
      if (!force && emps.some(empDirty) && !confirm('فيه تعديلات لسه ما اتحفظتش — تسيبها؟')) { renderRoles(); return; }
      edRole = roleId; emps = [];
      const r = roleById(roleId);
      $('#nemp-ed-title').textContent = 'موظفين: ' + (r ? r.name : '');
      const box = $('#nemp-ed-list');
      box.innerHTML = '<div class="nemp-msg">جاري تحميل الموظفين...</div>';
      try {
        const tz = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone || 'Africa/Cairo');
        let list = [];
        for (let page = 1; page <= 50; page++) {
          const j = await api(`/api/v1/user/employees/search?time_zone=${tz}&role_id=${encodeURIComponent(roleId)}&page=${page}`);
          list = list.concat(j.data || []);
          if (!j.meta || page >= (j.meta.last_page || 1)) break;
        }
        list = list.filter((x) => !x.role_id || x.role_id === roleId);
        box.innerHTML = `<div class="nemp-msg">جاري تحميل بيانات ${list.length} موظف...</div>`;
        const views = new Array(list.length);
        for (let i = 0; i < list.length; i += 5) {
          await Promise.all(list.slice(i, i + 5).map(async (x, k) => { views[i + k] = (await api('/api/v1/user/employees/view/' + x.id)).data; }));
          if (edRole !== roleId) return;
        }
        emps = views.map((v) => {
          const brSel = v.scopes && !Array.isArray(v.scopes) && Array.isArray(v.scopes.branch) && v.scopes.branch.includes('*') ? { all: true }
            : (v.employeeBranches || []).length ? { ids: v.employeeBranches.slice() } : { all: true };
          const o = { name: v.name || '', email: v.email || '', username: v.username || '', mobile: v.mobile == null ? '' : String(v.mobile), role_id: v.role_id || roleId, branches: branchesText(brSel), password: '', pin: '' };
          return { id: v.id, v, o, n: Object.assign({}, o) };
        }).sort((a, b) => a.o.name.localeCompare(b.o.name, 'ar'));
      } catch (e) { box.innerHTML = `<div class="nemp-msg">تعذّر التحميل: ${esc(e.message)}</div>`; return; }
      renderEdit();
    }
    function edVisible() {
      const q = norm($('#nemp-ed-q').value);
      return emps.filter((e) => !q || [e.n.name, e.n.username, e.n.email, e.n.mobile].some((x) => norm(x).includes(q)));
    }
    function evalEdit(e) {
      if (!e.el) return;
      const errs = [];
      if (!e.n.name.trim()) errs.push('الاسم');
      if (e.n.email && !/^\S+@\S+\.\S+$/.test(e.n.email.trim())) errs.push('البريد');
      if (e.n.username && !/^[A-Za-z0-9_.\-]{3,32}$/.test(e.n.username.trim())) errs.push('اسم المستخدم');
      if (e.n.pin && !/^\d{6}$/.test(e.n.pin)) errs.push('PIN لازم 6 أرقام');
      if (!e.n.role_id) errs.push('الدور');
      const br = resolveBranches(e.n.branches); if (br.err) errs.push(br.err);
      e.errs = errs;
      const d = empDirty(e);
      e.el.classList.toggle('is-dirty', d);
      e.el.querySelectorAll('[data-k]').forEach((inp) => inp.classList.toggle('is-bad', errs.some((x) => (inp.dataset.k === 'branches' && x.includes('فرع')) || x.startsWith(({ name: 'الاسم', email: 'البريد', username: 'اسم المستخدم', pin: 'PIN', role_id: 'الدور' })[inp.dataset.k] || '§'))));
      if (errs.length) badge(e.b, 'bad', 'غلط: ' + errs.join('، '));
      else if (e.status === 'ok' && !d) badge(e.b, 'ok', 'اتحفظ');
      else if (d) badge(e.b, 'mid', 'متعدّل');
      else badge(e.b, 'wait', '—');
    }
    function updEdit() {
      if (!$('#nemp-save')) return;
      const d = emps.filter(empDirty).length, bad = emps.filter((e) => empDirty(e) && e.errs && e.errs.length).length;
      $('#nemp-save').disabled = running || !d;
      $('#nemp-save').textContent = d ? `حفظ التعديلات (${d})` : 'حفظ التعديلات';
      const v = edVisible().length;
      $('#nemp-ed-count').textContent = v === emps.length ? emps.length : `${v} من ${emps.length}`;
      $('#nemp-ed-sum').textContent = (d ? `متعدّل ${d}` : '') + (bad ? ` · فيهم غلط ${bad}` : '');
    }
    const ED_COLS = [['name', 'الاسم'], ['email', 'البريد', 'ltr'], ['username', 'اسم المستخدم', 'ltr'], ['mobile', 'الهاتف', 'ltr']];
    function renderEdit() {
      const box = $('#nemp-ed-list');
      box.textContent = '';
      if (!edRole) { box.innerHTML = '<div class="nemp-msg">اختار دور من اليمين.</div>'; updEdit(); return; }
      if (!emps.length) { box.innerHTML = '<div class="nemp-msg">مفيش موظفين في الدور ده.</div>'; updEdit(); return; }
      const head = document.createElement('div');
      head.className = 'nemp-row nemp-row--edit nemp-head';
      ['الاسم', 'البريد', 'اسم المستخدم', 'الهاتف', 'الدور', 'الفروع', 'كلمة مرور جديدة', 'PIN جديد', 'الحالة', 'الوصول'].forEach((h) => { const s = document.createElement('span'); s.textContent = h; head.appendChild(s); });
      box.appendChild(head);
      edVisible().forEach((e) => {
        const el = document.createElement('div');
        el.className = 'nemp-row nemp-row--edit';
        const mk = (k, ph, dir, type) => {
          const inp = document.createElement('input'); inp.className = 'nhp-val'; inp.dataset.k = k; inp.placeholder = ph; inp.autocomplete = 'off';
          if (dir) inp.dir = dir; if (type) inp.type = type;
          inp.value = e.n[k];
          inp.oninput = () => { e.n[k] = k === 'pin' || k === 'mobile' ? digits(inp.value) : inp.value; e.status = ''; evalEdit(e); updEdit(); };
          return inp;
        };
        ED_COLS.forEach(([k, ph, dir]) => el.appendChild(mk(k, ph, dir)));
        const rs = document.createElement('select'); rs.className = 'nhp-val'; rs.dataset.k = 'role_id'; rs.innerHTML = roleOptions(e.n.role_id);
        rs.onchange = () => { e.n.role_id = rs.value; e.status = ''; evalEdit(e); updEdit(); };
        el.appendChild(rs);
        const bi = mk('branches', 'الكل'); bi.title = 'الكل، أو أسماء الفروع مفصولة بـ ،\n' + (BRANCHES || []).map((b) => b.name).join('، ');
        el.appendChild(bi);
        el.appendChild(mk('password', 'زي ما هي', 'ltr', 'password'));
        el.appendChild(mk('pin', 'زي ما هو', 'ltr'));
        const b = document.createElement('span'); el.appendChild(b);
        const acc = document.createElement('button'); acc.type = 'button'; acc.className = 'nemp-acc'; acc.textContent = 'نطاقات الوصول';
        acc.title = 'الفروع، أنواع الطلبات، قنوات البيع، الطاولات، التقارير، إعدادات الكاشير وتسجيل الدخول';
        acc.onclick = () => { if (!running) openAccess(e); };
        el.appendChild(acc);
        e.el = el; e.b = b;
        box.appendChild(el);
        evalEdit(e);
      });
      updEdit();
    }
    $('#nemp-ed-q').addEventListener('input', renderEdit);
    $('#nemp-ed-reload').onclick = () => { if (!running && edRole) openRole(edRole); };
    $('#nemp-reset').onclick = () => { if (running) return; emps.forEach((e) => { e.n = Object.assign({}, e.o); e.status = ''; }); renderEdit(); };

    $('#nemp-exp').onclick = () => {
      if (!edRole || !emps.length) return log('اختار دور فيه موظفين الأول.');
      const r = roleById(edRole);
      downloadCSV(`employees-${(r && r.name || 'role').replace(/[\\/:*?"<>|]+/g, '-')}.csv`,
        ['id', 'الاسم', 'البريد', 'اسم المستخدم', 'الهاتف', 'الدور', 'الفروع', 'كلمة المرور', 'PIN'],
        emps.map((e) => [e.id, e.o.name, e.o.email, e.o.username, e.o.mobile, (roleById(e.o.role_id) || {}).name || '', e.o.branches, '', '']));
    };
    $('#nemp-imp-pick').onclick = () => $('#nemp-imp-file').click();
    $('#nemp-imp-file').onchange = async (ev) => { const f = ev.target.files[0]; if (!f) return; $('#nemp-imp-in').value = await f.text(); $('#nemp-imp-pick').textContent = f.name; ev.target.value = ''; if (!running) $('#nemp-imp-apply').click(); };
    $('#nemp-imp-apply').onclick = () => {
      clearLog();
      if (!edRole || !emps.length) return log('اختار الدور الأول عشان الشيت يتطابق مع موظفينه.');
      const rows = parseSheet($('#nemp-imp-in').value, ['id', 'name', 'email', 'username', 'mobile', 'role', 'branches', 'password', 'pin']);
      if (!rows.length) return log('الشيت فاضي.');
      let matched = 0, changed = 0;
      const miss = [];
      rows.forEach((o, i) => {
        const e = (o.id && emps.find((x) => x.id === String(o.id).trim()))
          || (o.username && emps.find((x) => norm(x.o.username) === norm(o.username)))
          || (o.email && emps.find((x) => norm(x.o.email) === norm(o.email)));
        if (!e) { miss.push(`صف ${i + 2}: ${o.name || o.username || o.email || o.id || '؟'}`); return; }
        matched++;
        const before = JSON.stringify(e.n);
        ['name', 'email', 'username', 'branches', 'password'].forEach((k) => { if (o[k] != null && String(o[k]).trim() !== '') e.n[k] = String(o[k]).trim(); });
        ['mobile', 'pin'].forEach((k) => { if (o[k] != null && String(o[k]).trim() !== '') e.n[k] = digits(String(o[k]).trim()); });
        if (o.role != null && String(o.role).trim() !== '') { const r = resolveRole(o.role); if (r) e.n.role_id = r.id; else miss.push(`صف ${i + 2}: دور مش موجود «${o.role}» — الدور ما اتغيرش`); }
        if (JSON.stringify(e.n) !== before) { changed++; e.status = ''; }
      });
      renderEdit();
      log(`اتطابق ${matched} من ${rows.length} صف · فيهم تعديلات: ${changed}.` + (miss.length ? `\nاتخطّى (مش موجودين في الدور ده):\n  ${miss.join('\n  ')}` : '') + '\nراجع الصفوف الصفرا ودوس «حفظ التعديلات».');
    };

    function updateBody(e) {
      const v = e.v, n = e.n;
      const role = roleById(n.role_id);
      let scopes = v.scopes && !Array.isArray(v.scopes) ? Object.assign({}, v.scopes) : {};
      let branches = (v.employeeBranches || []).slice();
      if (n.branches !== e.o.branches) {
        const br = resolveBranches(n.branches);
        if (br.all) { scopes.branch = ['*']; branches = []; }
        else { scopes.branch = null; branches = br.ids; }
      }
      const body = {
        id: e.id, name: n.name.trim(), email: n.email.trim() || null, username: n.username.trim() || null,
        password: n.password || undefined, pin: n.pin || undefined, mobile: n.mobile || null,
        country_code: v.countryCode || COUNTRY, role_id: n.role_id, maximum_active_orders: v.maximum_active_orders || 0,
        working_time_id: v.working_time_id == null ? null : v.working_time_id, customer_group_ids: v.employeeCustomerGroupIds || v.customer_group_ids || [],
        branches, scopes,
      };
      if (!role || role.slug !== 'super_admin') Object.assign(body, {
        pos_defaults: Object.assign({ order_type: null, channel: null, lock_order_type: false, lock_channel: false }, v.pos_defaults || {}),
        sign_in_rules: Object.assign({ single_device: false, device_ids: null, branch_network_only: false, gps_only: false }, v.sign_in_rules || {}),
        auto_signout: { after_send_or_print: !!(v.auto_signout && v.auto_signout.after_send_or_print), idle_minutes: (v.auto_signout && v.auto_signout.idle_minutes) || null },
      });
      return body;
    }
    async function saveEdits(retry) {
      clearLog();
      emps.forEach(evalEdit);
      const dirty = retry ? lastFailed.filter((e) => emps.includes(e) && empDirty(e)) : emps.filter(empDirty);
      const todo = dirty.filter((e) => !e.errs || !e.errs.length);
      if (!todo.length) return log(dirty.length ? 'كل التعديلات فيها غلط — صلّح الخانات الحمرا.' : 'مفيش تعديلات.');
      const moved = todo.filter((e) => e.n.role_id !== e.o.role_id).length;
      if (!confirm(`هحفظ تعديلات ${todo.length} موظف${moved ? `\n(${moved} هيتنقلوا لدور تاني)` : ''}${dirty.length - todo.length ? `\n(${dirty.length - todo.length} فيهم غلط هيتخطّوا)` : ''}\n\nتكمل؟`)) return;
      busy(true);
      report = retry ? report.filter((x) => !todo.some((t) => t.id === x.id)) : dirty.filter((e) => e.errs && e.errs.length).map((e) => ({ id: e.id, name: e.n.name, username: e.n.username, email: e.n.email, status: 'اتخطّى', reason: e.errs.join('، ') }));
      lastFailed = []; lastVerb = 'تعديل';
      let ok = 0, fail = 0, done = 0;
      try {
        for (let i = 0; i < todo.length && !stop; i++) {
          const e = todo[i];
          if (e.b) badge(e.b, 'run', `جاري... ${i + 1}/${todo.length}`);
          try {
            e.v = (await api('/api/v1/user/employees/view/' + e.id)).data; // آخر نسخة قبل التعديل
            await api('/api/v1/user/employees/update', 'PUT', updateBody(e));
            ok++; e.status = 'ok';
            report.push({ id: e.id, name: e.n.name, username: e.n.username, email: e.n.email, status: 'اتعدّل', reason: '' });
            e.o = Object.assign({}, e.n, { password: '', pin: '' }); e.n.password = ''; e.n.pin = '';
          } catch (err) {
            fail++; e.status = 'fail'; if (e.b) badge(e.b, 'bad', 'فشل: ' + err.message);
            report.push({ id: e.id, name: e.n.name, username: e.n.username, email: e.n.email, status: 'فشل', reason: err.message });
            lastFailed.push(e); log(`✖ ${e.n.name} (${e.n.username}) — ${err.message}`);
          }
          done++;
          await sleep(150);
        }
        todo.slice(done).forEach((e) => { lastFailed.push(e); report.push({ id: e.id, name: e.n.name, username: e.n.username, email: e.n.email, status: 'ما اتنفذش (إيقاف)', reason: '' }); });
        log(`${stop ? '⏹ اتوقف. ' : ''}اتعدّل: ${ok} | فشل: ${fail}`);
        if (moved && ok) { await loadRefs(true); renderRoles(); emps = emps.filter((e) => e.o.role_id === edRole); }
        renderEdit();
      } finally { busy(false); showAfter(); }
    }
    $('#nemp-save').onclick = () => { if (!running) saveEdits(false); };

    // ================= نطاقات الوصول لموظف واحد =================
    let accEmp = null;
    const secCache = new Map(); // branchId -> sections[{id,name,tables:[{id,name}]}]
    async function sectionsFor(ids) {
      const out = [];
      for (const id of ids) {
        if (!secCache.has(id)) {
          try {
            const j = await api('/api/v1/branch/sections?branch_id=' + encodeURIComponent(id));
            const arr = Array.isArray(j.data) ? j.data : (j.data && j.data.data) || [];
            secCache.set(id, arr.map((s) => ({ id: s.id, name: (s.names && s.names.ar) || lname(s.name), tables: (s.tables || []).map((t) => ({ id: t.id, name: (t.names && t.names.ar) || lname(t.name) })) })));
          } catch (e) { secCache.set(id, []); }
        }
        const bn = (BRANCHES.find((b) => b.id === id) || {}).name || '';
        secCache.get(id).forEach((s) => out.push(Object.assign({ branch: bn }, s)));
      }
      return out;
    }
    const chk = (name, value, checked, label, extra) => `<label${extra || ''}><input type="checkbox" data-g="${name}" value="${esc(value)}"${checked ? ' checked' : ''}> ${esc(label)}</label>`;
    async function openAccess(e) {
      accEmp = e;
      const dlg = $('#nemp-dlg'), body = $('#nemp-dlg-body');
      $('#nemp-dlg-title').textContent = `${e.n.name || e.o.name} — ${e.n.username || e.o.username || ''}`;
      $('#nemp-dlg-msg').textContent = '';
      body.innerHTML = '<div class="nemp-msg">جاري التحميل...</div>';
      dlg.classList.add('is-open');
      let v;
      try { v = (await api('/api/v1/user/employees/view/' + e.id)).data; e.v = v; }
      catch (err) { body.innerHTML = `<div class="nemp-msg">تعذّر التحميل: ${esc(err.message)}</div>`; return; }
      const sc = v.scopes && !Array.isArray(v.scopes) ? v.scopes : {};
      const brAll = Array.isArray(sc.branch) ? sc.branch.includes('*') : !(v.employeeBranches || []).length;
      const brIds = v.employeeBranches || [];
      const otAll = isAll(sc.order_type), ot = otAll ? [] : sc.order_type;
      const chAll = isAll(sc.channel), ch = chAll ? [] : sc.channel;
      const tbAll = isAll(sc.table) && isAll(sc.section);
      const rc = Array.isArray(sc.report_column) ? (sc.report_column.includes('*') ? REPORT_COLS.map((x) => x[0]) : sc.report_column) : REPORT_COLS.map((x) => x[0]);
      const one = (x) => (Array.isArray(x) ? x[0] : x);
      const pd = Object.assign({ order_type: null, channel: null, lock_order_type: false, lock_channel: false }, v.pos_defaults || {});
      const sr = Object.assign({ single_device: false, device_ids: null, branch_network_only: false, gps_only: false }, v.sign_in_rules || {});
      const ao = Object.assign({ after_send_or_print: false, idle_minutes: null }, v.auto_signout || {});
      body.innerHTML = `
        <div class="nemp-f nemp-f--wide"><b>الفروع</b>
          <div class="nemp-opts"><label><input type="radio" name="nemp-a-br" value="all"${brAll ? ' checked' : ''}> كل الفروع</label><label><input type="radio" name="nemp-a-br" value="some"${brAll ? '' : ' checked'}> فروع محددة</label></div>
          <div class="nemp-opts" id="nemp-a-brs">${BRANCHES.map((b) => chk('br', b.id, brIds.includes(b.id), b.name)).join('')}</div>
        </div>
        <div class="nemp-f"><b>أنواع الطلبات</b>
          <div class="nemp-opts">${chk('ot-all', '*', otAll, 'كل أنواع الطلبات')}${ORDER_TYPES.map(([k, l]) => chk('ot', k, ot.includes(k), l, ' class="ot"')).join('')}</div>
        </div>
        <div class="nemp-f"><b>قنوات البيع</b>
          <div class="nemp-opts">${chk('ch-all', '*', chAll, 'كل قنوات البيع')}${CHANNELS.map((c) => chk('ch', c.id, ch.includes(c.id), c.name, ' class="ch"')).join('')}</div>
        </div>
        <div class="nemp-f nemp-f--wide"><b>الطاولات</b>
          <div class="nemp-opts">${chk('tb-all', '*', tbAll, 'كل الأقسام والطاولات')}</div>
          <div class="nemp-tree" id="nemp-a-tree" style="display:none"></div>
        </div>
        <div class="nemp-f nemp-f--wide"><b>أعمدة التقارير</b>
          <div class="nemp-opts">${REPORT_COLS.map(([k, l]) => chk('rc', k, rc.includes(k), l)).join('')}</div>
          <div class="nhp-hint">الأعمدة غير المحددة بتتخفى في التقارير للموظف ده.</div>
        </div>
        <div class="nemp-f"><b>مدى التقارير للخلف (بالأيام)</b><input class="nhp-val" id="nemp-a-rd" type="number" min="1" placeholder="فاضي = بلا حد" value="${esc(one(sc.report_range_days) || '')}"></div>
        <div class="nemp-f"><b>مدى الطلبات المكتملة في الكاشير (بالأيام)</b><input class="nhp-val" id="nemp-a-cd" type="number" min="1" placeholder="فاضي = بلا حد" value="${esc(one(sc.completed_orders_days) || '')}"></div>
        <div class="nemp-f"><b>نوع الطلب الافتراضي في الكاشير</b>
          <select class="nhp-val" id="nemp-a-pot"><option value="">لا شيء</option>${ORDER_TYPES.map(([k, l]) => `<option value="${k}"${pd.order_type === k ? ' selected' : ''}>${l}</option>`).join('')}</select>
          <div class="nemp-opts"><label><input type="checkbox" id="nemp-a-lot"${pd.lock_order_type ? ' checked' : ''}> تثبيت نوع الطلب</label></div>
        </div>
        <div class="nemp-f"><b>قناة البيع الافتراضية</b>
          <select class="nhp-val" id="nemp-a-pch"><option value="">لا شيء</option>${CHANNELS.map((c) => `<option value="${esc(c.slug)}"${pd.channel === c.slug ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
          <div class="nemp-opts"><label><input type="checkbox" id="nemp-a-lch"${pd.lock_channel ? ' checked' : ''}> تثبيت قناة البيع</label></div>
        </div>
        <div class="nemp-f"><b>قواعد تسجيل الدخول</b>
          <div class="nemp-opts" style="flex-direction:column">
            <label><input type="checkbox" id="nemp-a-sd"${sr.single_device ? ' checked' : ''}> جهاز واحد في كل مرة</label>
            <label><input type="checkbox" id="nemp-a-bn"${sr.branch_network_only ? ' checked' : ''}> من شبكة الفرع فقط</label>
            <label><input type="checkbox" id="nemp-a-gps"${sr.gps_only ? ' checked' : ''}> بالقرب من الفرع فقط (GPS)</label>
          </div>
          ${sr.device_ids && sr.device_ids.length ? `<div class="nhp-hint">مربوط بـ ${sr.device_ids.length} جهاز — بيفضل زي ما هو.</div>` : ''}
        </div>
        <div class="nemp-f"><b>تسجيل الخروج التلقائي (الكاشير)</b>
          <div class="nemp-opts"><label><input type="checkbox" id="nemp-a-asp"${ao.after_send_or_print ? ' checked' : ''}> بعد الإرسال للمطبخ أو الطباعة</label></div>
          <input class="nhp-val" id="nemp-a-idle" type="number" min="1" placeholder="بعد كام دقيقة بدون نشاط (فاضي = لا)" value="${esc(ao.idle_minutes || '')}">
        </div>`;
      const q = (sel) => body.querySelector(sel);
      const groupAll = (allName, name) => {
        const all = q(`input[data-g="${allName}"]`);
        const sync = () => body.querySelectorAll(`input[data-g="${name}"]`).forEach((i) => i.closest('label').classList.toggle('is-dis', all.checked));
        all.onchange = sync; sync();
      };
      groupAll('ot-all', 'ot'); groupAll('ch-all', 'ch');
      const brsBox = q('#nemp-a-brs');
      const syncBr = () => { brsBox.style.display = q('input[name=nemp-a-br]:checked').value === 'some' ? 'flex' : 'none'; loadTree(); };
      body.querySelectorAll('input[name=nemp-a-br]').forEach((i) => (i.onchange = syncBr));
      brsBox.querySelectorAll('input').forEach((i) => (i.onchange = loadTree));
      const secSel = new Set(tbAll || !Array.isArray(sc.section) ? [] : sc.section), tabSel = new Set(tbAll || !Array.isArray(sc.table) ? [] : sc.table);
      async function loadTree() {
        const tree = q('#nemp-a-tree'), all = q('input[data-g="tb-all"]').checked;
        tree.style.display = all ? 'none' : 'flex';
        if (all) return;
        body.querySelectorAll('#nemp-a-tree input').forEach((i) => (i.dataset.g === 'sec' ? (i.checked ? secSel.add(i.value) : secSel.delete(i.value)) : (i.checked ? tabSel.add(i.value) : tabSel.delete(i.value))));
        tree.innerHTML = '<span class="nemp-msg">جاري تحميل الأقسام...</span>';
        const some = q('input[name=nemp-a-br]:checked').value === 'some';
        const ids = some ? [...brsBox.querySelectorAll('input:checked')].map((i) => i.value) : BRANCHES.map((b) => b.id);
        const secs = await sectionsFor(ids);
        if (q('input[data-g="tb-all"]').checked) return;
        tree.innerHTML = secs.length ? secs.map((s) => `<div class="sec">${chk('sec', s.id, secSel.has(s.id), `${s.branch} — ${s.name}`)}</div>` + s.tables.map((t) => `<div class="tb">${chk('tab', t.id, tabSel.has(t.id), t.name)}</div>`).join('')).join('')
          : '<span class="nemp-msg">مفيش أقسام في الفروع دي.</span>';
      }
      q('input[data-g="tb-all"]').onchange = loadTree;
      syncBr();
    }
    function closeAccess() { $('#nemp-dlg').classList.remove('is-open'); accEmp = null; }
    $('#nemp-dlg-x').onclick = () => { if (!running) closeAccess(); };
    $('#nemp-dlg-cancel').onclick = () => { if (!running) closeAccess(); };
    $('#nemp-dlg-save').onclick = async () => {
      const e = accEmp; if (!e || running) return;
      const body = $('#nemp-dlg-body'), q = (sel) => body.querySelector(sel);
      const vals = (g) => [...body.querySelectorAll(`input[data-g="${g}"]:checked`)].map((i) => i.value);
      const some = q('input[name=nemp-a-br]:checked').value === 'some';
      const brIds = vals('br');
      if (some && !brIds.length) { $('#nemp-dlg-msg').textContent = 'اختار فرع واحد على الأقل.'; return; }
      const otAll = q('input[data-g="ot-all"]').checked, chAll = q('input[data-g="ch-all"]').checked, tbAll = q('input[data-g="tb-all"]').checked;
      if (!otAll && !vals('ot').length) { $('#nemp-dlg-msg').textContent = 'اختار نوع طلب واحد على الأقل أو «كل أنواع الطلبات».'; return; }
      if (!chAll && !vals('ch').length) { $('#nemp-dlg-msg').textContent = 'اختار قناة بيع واحدة على الأقل أو «كل قنوات البيع».'; return; }
      const num = (sel) => { const n = parseInt(q(sel).value, 10); return Number.isFinite(n) && n > 0 ? n : null; };
      busy(true); $('#nemp-dlg-save').disabled = true;
      $('#nemp-dlg-msg').textContent = 'جاري الحفظ...';
      try {
        const v = (await api('/api/v1/user/employees/view/' + e.id)).data; // آخر نسخة
        const { payment_method: _pm, ...rest } = v.scopes && !Array.isArray(v.scopes) ? v.scopes : {};
        const scopes = Object.assign({}, rest, {
          branch: some ? null : ['*'],
          order_type: otAll ? ['*'] : vals('ot'),
          channel: chAll ? ['*'] : vals('ch'),
          section: tbAll ? ['*'] : vals('sec'),
          table: tbAll ? ['*'] : vals('tab'),
          report_column: vals('rc'),
          report_range_days: num('#nemp-a-rd'),
          completed_orders_days: num('#nemp-a-cd'),
        });
        const role = roleById(v.role_id);
        const reqBody = {
          id: e.id, name: v.name, email: v.email || null, username: v.username || null, mobile: v.mobile == null ? null : v.mobile,
          country_code: v.countryCode || COUNTRY, role_id: v.role_id, maximum_active_orders: v.maximum_active_orders || 0,
          working_time_id: v.working_time_id == null ? null : v.working_time_id, customer_group_ids: v.employeeCustomerGroupIds || v.customer_group_ids || [],
          branches: some ? brIds : [], scopes,
        };
        if (!role || role.slug !== 'super_admin') Object.assign(reqBody, {
          pos_defaults: { order_type: q('#nemp-a-pot').value || null, channel: q('#nemp-a-pch').value || null, lock_order_type: q('#nemp-a-lot').checked, lock_channel: q('#nemp-a-lch').checked },
          sign_in_rules: { single_device: q('#nemp-a-sd').checked, device_ids: (v.sign_in_rules && v.sign_in_rules.device_ids && v.sign_in_rules.device_ids.length) ? v.sign_in_rules.device_ids : null, branch_network_only: q('#nemp-a-bn').checked, gps_only: q('#nemp-a-gps').checked },
          auto_signout: { after_send_or_print: q('#nemp-a-asp').checked, idle_minutes: num('#nemp-a-idle') },
        });
        await api('/api/v1/user/employees/update', 'PUT', reqBody);
        // نحدّث خانة الفروع في الجدول من غير ما نلمس أي تعديل تاني لسه ما اتحفظش
        const newBr = some ? branchesText({ ids: brIds }) : 'الكل';
        if (e.n.branches === e.o.branches) e.n.branches = newBr;
        e.o.branches = newBr;
        e.v = Object.assign({}, v, { scopes, employeeBranches: some ? brIds : [] });
        log(`✔ اتحفظت نطاقات ${v.name}.`);
        closeAccess();
        renderEdit();
      } catch (err) {
        $('#nemp-dlg-msg').textContent = 'فشل: ' + err.message;
      } finally { busy(false); $('#nemp-dlg-save').disabled = false; }
    };

    // ================= سحب وإفلات ملف CSV =================
    function dropZone(zoneSel, inSel, after) {
      const z = $(zoneSel);
      ['dragenter', 'dragover'].forEach((ev) => z.addEventListener(ev, (e) => { if ([...(e.dataTransfer.types || [])].includes('Files')) { e.preventDefault(); z.classList.add('is-over'); } }));
      ['dragleave', 'dragend'].forEach((ev) => z.addEventListener(ev, (e) => { if (!z.contains(e.relatedTarget)) z.classList.remove('is-over'); }));
      z.addEventListener('drop', async (e) => {
        e.preventDefault(); z.classList.remove('is-over');
        const f = e.dataTransfer.files && e.dataTransfer.files[0];
        if (!f) return;
        if (/\.(xlsx?|numbers)$/i.test(f.name)) { clearLog(); log('الملف ده Excel — احفظه CSV (File › Download › CSV) وارميه تاني، أو انسخ الخلايا والصقها.'); return; }
        $(inSel).value = await f.text();
        if (after) after(f);
      });
    }
    dropZone('#nemp-add-drop', '#nemp-add-in', (f) => { $('#nemp-add-pick').textContent = f.name; if (!running) $('#nemp-add-load').click(); });
    dropZone('#nemp-imp-drop', '#nemp-imp-in', (f) => { $('#nemp-imp-pick').textContent = f.name; if (!running) $('#nemp-imp-apply').click(); });
    // ملف اترمى برّه الخانة جوه البوب أب: منمنعش المتصفح يفتحه
    p.addEventListener('dragover', (e) => e.preventDefault());
    p.addEventListener('drop', (e) => e.preventDefault());

    p._open = async () => {
      p.style.display = 'flex';
      if (!ROLES || !BRANCHES) {
        try { await loadRefs(); renderRoles(); renderAdd(); }
        catch (e) { $('#nemp-roles').innerHTML = `<span class="nemp-msg">تعذّر التحميل: ${esc(e.message)}</span>`; }
      }
    };
    renderAdd();
    return p;
  }

  // ---------- زرار الفتح (في الهيدر، يتسحب، وكليك يمين يرجّعه) ----------
  const POS_KEY = 'nemp-fab-pos-' + location.host;
  function placeFab(f) {
    let pos = null;
    try { pos = JSON.parse(localStorage.getItem(POS_KEY) || 'null'); } catch (e) { /* ignore */ }
    if (pos && typeof pos.x === 'number') {
      f.style.left = Math.min(Math.max(4, pos.x * innerWidth), innerWidth - f.offsetWidth - 4) + 'px';
      f.style.top = Math.min(Math.max(4, pos.y * innerHeight), innerHeight - f.offsetHeight - 4) + 'px';
    } else { f.style.left = ''; f.style.top = ''; }
  }
  function buildFab() {
    if (!document.body || document.getElementById(FAB_ID)) return;
    injectStyle();
    const f = document.createElement('button');
    f.id = FAB_ID; f.type = 'button';
    f.title = 'الموظفين — اسحبه لأي مكان فاضي، وكليك يمين يرجّعه مكانه';
    f.innerHTML = icon(20);
    let drag = null, moved = false;
    f.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const r = f.getBoundingClientRect();
      drag = { dx: e.clientX - r.left, dy: e.clientY - r.top, sx: e.clientX, sy: e.clientY }; moved = false;
      f.setPointerCapture(e.pointerId);
    });
    f.addEventListener('pointermove', (e) => {
      if (!drag) return;
      if (!moved && Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) < 5) return;
      moved = true; f.classList.add('is-drag');
      f.style.left = Math.min(Math.max(4, e.clientX - drag.dx), innerWidth - f.offsetWidth - 4) + 'px';
      f.style.top = Math.min(Math.max(4, e.clientY - drag.dy), innerHeight - f.offsetHeight - 4) + 'px';
    });
    f.addEventListener('pointerup', () => {
      if (drag && moved) { const r = f.getBoundingClientRect(); try { localStorage.setItem(POS_KEY, JSON.stringify({ x: r.left / innerWidth, y: r.top / innerHeight })); } catch (e) { /* ignore */ } }
      drag = null; f.classList.remove('is-drag');
    });
    f.addEventListener('click', (e) => {
      if (moved) { moved = false; e.preventDefault(); return; }
      const p = buildPanel();
      if (p.style.display === 'flex') p.style.display = 'none'; else p._open();
    });
    f.addEventListener('contextmenu', (e) => { e.preventDefault(); try { localStorage.removeItem(POS_KEY); } catch (er) { /* ignore */ } placeFab(f); });
    document.body.appendChild(f);
    placeFab(f);
  }
  addEventListener('resize', () => { const f = document.getElementById(FAB_ID); if (f) placeFab(f); });
  setInterval(buildFab, 1000);
  buildFab();
})();

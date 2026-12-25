// ==UserScript==
// @name         Nawrt – تغيير حالة الطلبات بالجملة
// @namespace    nawrt-cancel-orders
// @version      3.0
// @updateURL    https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-cancel-orders.user.js
// @downloadURL  https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-cancel-orders.user.js
// @description  نفس شكل صفحة الطلبات (تابات + فلاتر + جدول) وتحدد طلبات أو كل النتايج وتغيّر حالتها مرة واحدة، مع تقرير Excel/CSV
// @match        https://console.kattoya.com/*
// @match        https://console.nawrt.com/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';
  if (window.__nawrtStatusBulk) return;
  window.__nawrtStatusBulk = true;

  const FAB_ID = 'nawrt-cancel-fab', PANEL_ID = 'nawrt-cancel-panel', STYLE_ID = 'nst-style', POS_KEY = 'ncx-fab-pos';
  const TERMINAL = ['delivered', 'canceled', 'missed', 'refunded'];
  // نفس أسماء الكونسول
  const ST_AR = { created: 'جديد', pending: 'جديد', callcenter_pending: 'مستني الكول سنتر', b2b_pending: 'مستني (B2B)', accepted: 'قيد التحضير', ready: 'جاهز', outdelivery: 'خرج للتوصيل', delivered: 'مكتمل', canceled: 'ملغي', missed: 'فائت', refunded: 'مسترجع', waiting_payment: 'في انتظار الدفع', expired_payment: 'الدفع انتهى' };
  const ST_COLOR = { created: '#f59e0b', accepted: '#3b82f6', ready: '#0ea5e9', outdelivery: '#8b5cf6', delivered: '#16a34a', canceled: '#b42025', missed: '#6b7280', refunded: '#6b7280' };
  const TYPE_AR = { pickup: 'استلام من الفرع', delivery: 'توصيل', drivethru: 'ع الطاير', dinein: 'الطلب المحلي' };
  const SRC_AR = { web: 'Web', mobile: 'Mobile', callcenter: 'مركز الاتصال', pos: 'Pos' };
  const PAY_AR = { online: 'دفع إلكتروني', offline: 'دفع عند الاستلام' };
  const TARGETS = ['accepted', 'ready', 'outdelivery', 'delivered', 'canceled', 'missed'];
  const VERB = { accepted: 'اتقبل', ready: 'بقى جاهز', outdelivery: 'خرج للتوصيل', delivered: 'بقى مكتمل', canceled: 'اتلغى', missed: 'بقى فائت' };
  const TABS = [
    ['active', 'نشط', '/api/v1/order/orders/getAllActiveForOperator'],
    ['today', 'اليوم', '/api/v1/order/orders/getAllToDayForOperator'],
    ['scheduled', 'مجدول', '/api/v1/order/orders/getAllScheduledForOperator'],
    ['waiting_payment', 'طلبات في انتظار الدفع', '/api/v1/order/orders/getAllWaitingPaymentForOperator'],
    ['expired_payment', 'منتهية', '/api/v1/order/orders/getAllExpiredPaymentForOperator'],
    ['all', 'الكل', '/api/v1/order/orders/getAllForOperator'],
  ];
  const tabUrl = (k) => (TABS.find((t) => t[0] === k) || TABS[5])[2];

  /* ---------- API ---------- */
  const ax = () => {
    const el = document.querySelector('#__nuxt');
    const a = el && el.__vue_app__ && el.__vue_app__.config.globalProperties.$axios;
    if (!a) throw new Error('لوحة التحكم لسه ما حمّلتش، استنى ثانية وجرّب تاني');
    return a;
  };
  const errData = (e) => (e && (e.data || (e.response && (e.response._data || e.response.data)))) || {};
  const errMsg = (e) => { const d = errData(e); return d.message || (d.errors && JSON.stringify(d.errors)) || (e && e.message) || String(e); };
  const getOrder = (id) => ax().$get('/api/v1/order/orders/getForOperator/' + id).then((r) => (r && r.data) || r);
  const setStatus = (id, status, extra) => ax().$post('/api/v1/order/orders/updateStatus/' + id, Object.assign({ order_status: status }, extra || {}, { source: 'web', os: navigator.platform, device: navigator.userAgent, version: '1.0.0' }));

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


  /* ---------- helpers ---------- */
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nm = (o) => (o && typeof o === 'object' ? o.ar || o.en || '' : o == null ? '' : o);
  const stAr = (s) => ST_AR[s] || s || '';
  const pad = (n) => String(n).padStart(2, '0');
  const fmt = (v) => { if (!v) return ''; const d = new Date(/Z|[+-]\d\d:?\d\d$/.test(v) ? v : String(v).replace(' ', 'T') + 'Z'); if (isNaN(d)) return v; return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${d.getHours() % 12 || 12}:${pad(d.getMinutes())} ${d.getHours() < 12 ? 'ص' : 'م'}`; };
  const ago = (v) => { if (!v) return ''; const d = new Date(/Z|[+-]\d\d:?\d\d$/.test(v) ? v : String(v).replace(' ', 'T') + 'Z'); const days = Math.floor((Date.now() - d) / 86400000); return days >= 1 ? `${days} يوم` : ''; };
  const parseNos = (txt) => [...new Set(String(txt || '').split(/[\s,;،]+/).map((x) => x.replace(/^#/, '').trim()).filter((x) => /^\d{1,12}$/.test(x)))];
  const dt = (v, end) => (v ? v.replace('T', ' ') + (v.length === 16 ? (end ? ':59' : ':00') : '') : '');
  const local = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /* ---------- state ---------- */
  const F0 = { order_no: '', customer_mobile: '', created_from: '', created_to: '', branch_id: '', order_status: '', holding_money: '', order_type: '', order_source: '', payment_type: '' };
  const S = {
    tab: 'active', f: Object.assign({}, F0), page: 1, per: 50, rows: [], total: 0, last: 1, counts: {}, branches: [],
    sel: new Map(), allMode: false, target: 'delivered', reopen: false, addons: true,
    busy: false, stop: false, report: [], failed: [], loading: false,
  };

  /* ---------- styles ---------- */
  const CSS = `
  @import url('https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&display=swap');
  #${FAB_ID}{position:fixed;left:16px;bottom:360px;z-index:99998;width:48px;height:48px;border-radius:50%;background:#b42025;color:#fff;border:0;display:flex;align-items:center;justify-content:center;cursor:grab;box-shadow:0 4px 14px rgba(180,32,37,.35);touch-action:none}
  #${FAB_ID}:hover{background:#8f181c}
  #${PANEL_ID}{position:fixed;inset:0;background:rgba(20,20,30,.55);z-index:99999;display:flex;align-items:center;justify-content:center}
  #${PANEL_ID} .nst{font-family:'IBM Plex Sans Arabic',sans-serif;direction:rtl;color:#2f3349;background:#f8f7fa;width:min(1360px,97vw);height:94vh;border-radius:14px;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,.25)}
  #${PANEL_ID} *{box-sizing:border-box;font-family:inherit}
  .nst-hd{display:flex;align-items:center;gap:10px;padding:12px 18px;background:#fff;border-bottom:1px solid #eae8ed;flex-wrap:wrap}
  .nst-hd h2{margin:0;font-size:20px;font-weight:700}
  .nst-tabs{display:flex;gap:6px;flex-wrap:wrap;margin-inline-start:12px;flex:1}
  .nst-tab{display:inline-flex;align-items:center;gap:6px;border:1px solid #eae8ed;background:#fff;border-radius:10px;padding:6px 12px;font-size:13px;cursor:pointer;color:#475569}
  .nst-tab b{background:#fde8e8;color:#b42025;border-radius:999px;padding:0 8px;font-size:12px}
  .nst-tab.on{border-color:#b42025;color:#b42025;box-shadow:0 0 0 1px #b42025 inset}
  .nst-x{border:0;background:#f4f3f6;width:34px;height:34px;border-radius:8px;cursor:pointer;font-size:18px;color:#2f3349}
  .nst-scroll{flex:1;overflow:auto;padding:14px 18px;display:flex;flex-direction:column;gap:12px}
  .nst-card{background:#fff;border:1px solid #eae8ed;border-radius:12px;padding:14px}
  .nst-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
  .nst-in{display:flex;align-items:center;gap:6px;border:1px solid #e0dfe2;border-radius:10px;background:#fff;padding:0 10px;height:42px}
  .nst-in:focus-within{border-color:#b42025;box-shadow:0 0 0 3px rgba(180,32,37,.1)}
  .nst-in.on{border-color:#e7a3a5;background:#fff8f8}
  .nst-in i{color:#94a3b8;font-style:normal;font-size:14px;width:16px;text-align:center}
  #${PANEL_ID} .nst-in input,#${PANEL_ID} .nst-in select{border:0;outline:0;background:transparent;font-size:14px;color:#2f3349;flex:1;min-width:0;height:100%}
  #${PANEL_ID} .nst-in input[type=datetime-local]{font-size:12px}
  .nst-chips{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-top:12px;padding-top:10px;border-top:1px dashed #eae8ed;font-size:13px;color:#6d6b77}
  .nst-chip{display:inline-flex;align-items:center;gap:6px;background:#fde8e8;color:#b42025;border-radius:999px;padding:3px 10px;font-size:12px}
  .nst-chip button{border:0;background:transparent;color:#b42025;cursor:pointer;font-size:13px;padding:0}
  .nst-btn{border:0;border-radius:9px;padding:8px 14px;font-size:14px;font-weight:600;cursor:pointer;background:#b42025;color:#fff;white-space:nowrap}
  .nst-btn:hover{background:#8f181c}.nst-btn:disabled{opacity:.5;cursor:default}
  .nst-btn.ghost{background:#fff;color:#2f3349;border:1px solid #e0dfe2}.nst-btn.ghost:hover{background:#f4f3f6}
  .nst-btn.sm{padding:5px 10px;font-size:12px;font-weight:500}
  .nst-act{display:flex;gap:8px;align-items:center;flex-wrap:wrap;position:sticky;top:-14px;z-index:3;background:#fff;border:1px solid #eae8ed;border-radius:12px;padding:10px 14px;box-shadow:0 2px 8px rgba(15,23,42,.05)}
  .nst-act.has{border-color:#b42025}
  .nst-act .sp{flex:1}
  #${PANEL_ID} .nst-act select{border:1px solid #e0dfe2;border-radius:9px;height:36px;padding:0 8px;font-size:14px;background:#fff}
  .nst-chk{display:flex;gap:6px;align-items:center;font-size:13px;cursor:pointer}
  .nst-chk input,.nst-tbl input{accent-color:#b42025;width:16px;height:16px}
  .nst-tbl{width:100%;border-collapse:collapse;font-size:13px;background:#fff;border-radius:12px;overflow:hidden;border:1px solid #eae8ed}
  .nst-tbl th{background:#f8f7fa;color:#6d6b77;font-weight:600;font-size:12px;padding:10px 8px;text-align:right;white-space:nowrap}
  .nst-tbl td{border-top:1px solid #f0eef3;padding:10px 8px;vertical-align:middle}
  .nst-tbl tr:hover td{background:#fcfbfd}
  .nst-tbl tr.sel td{background:#fff6f6}
  .nst-tbl tr.off td{color:#a5a3ae}
  .nst-badge{display:inline-block;border-radius:6px;padding:2px 8px;font-size:12px;font-weight:600;background:#eef2ff;color:#3b82f6}
  .nst-money{color:#b42025;font-weight:700}.nst-money small{color:#94a3b8;font-weight:500;margin-inline-start:3px}
  .nst-sub{font-size:11px;color:#94a3b8}
  .nst-res{display:inline-block;border-radius:999px;padding:1px 8px;font-size:11px}
  .nst-res.ok{background:#e3f5ea;color:#1f8a4c}.nst-res.bad{background:#fde8e8;color:#b42025}.nst-res.skip{background:#f4f3f6;color:#6d6b77}
  .nst-pg{display:flex;gap:8px;align-items:center;justify-content:center;font-size:13px;color:#6d6b77}
  .nst-empty{text-align:center;color:#6d6b77;padding:60px 20px}
  .nst-ft{display:flex;gap:10px;align-items:center;padding:10px 18px;border-top:1px solid #eae8ed;background:#fff;flex-wrap:wrap}
  .nst-ft .sp{flex:1;font-size:13px;color:#6d6b77}
  .nst-bar{width:220px;height:8px;background:#eee;border-radius:999px;overflow:hidden;display:none}
  .nst-bar i{display:block;height:100%;width:0;background:#b42025;transition:width .2s}
  .nst-log{max-height:110px;overflow:auto;font-size:12px;line-height:1.8;background:#fff;border:1px solid #eae8ed;border-radius:10px;padding:6px 10px;display:none;white-space:pre-wrap}
  @media (max-width:900px){.nst-grid{grid-template-columns:1fr 1fr}}
  `;
  const ICON = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6a2 2 0 0 1 2 2v1H7V5a2 2 0 0 1 2-2z"/><path d="M5 6h14v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z"/><path d="M9 13l2 2 4-4"/></svg>';

  /* ---------- FAB ---------- */
  function mountFab() {
    if (document.getElementById(FAB_ID) || !document.body) return;
    if (!document.getElementById(STYLE_ID)) { const st = document.createElement('style'); st.id = STYLE_ID; st.textContent = CSS; document.head.appendChild(st); }
    const b = document.createElement('button'); b.id = FAB_ID; b.title = 'تغيير حالة الطلبات بالجملة (اسحبه لأي مكان، كليك يمين يرجّعه)'; b.innerHTML = ICON;
    try { const p = JSON.parse(localStorage.getItem(POS_KEY) || 'null'); if (p) { b.style.left = p.x + 'px'; b.style.top = p.y + 'px'; b.style.bottom = 'auto'; } } catch (e) {}
    let drag = null, moved = false;
    b.addEventListener('pointerdown', (e) => { drag = { dx: e.clientX - b.getBoundingClientRect().left, dy: e.clientY - b.getBoundingClientRect().top }; moved = false; b.setPointerCapture(e.pointerId); });
    b.addEventListener('pointermove', (e) => { if (!drag) return; const x = Math.min(innerWidth - 50, Math.max(2, e.clientX - drag.dx)), y = Math.min(innerHeight - 50, Math.max(2, e.clientY - drag.dy)); if (Math.abs(x - b.offsetLeft) + Math.abs(y - b.offsetTop) > 3) moved = true; b.style.left = x + 'px'; b.style.top = y + 'px'; b.style.bottom = 'auto'; });
    b.addEventListener('pointerup', () => { if (drag && moved) { try { localStorage.setItem(POS_KEY, JSON.stringify({ x: b.offsetLeft, y: b.offsetTop })); } catch (e) {} } drag = null; });
    b.addEventListener('click', () => { if (!moved) openPanel(); });
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); localStorage.removeItem(POS_KEY); b.style.left = '16px'; b.style.top = ''; b.style.bottom = '360px'; });
    document.body.appendChild(b);
  }

  /* ---------- Panel ---------- */
  let P = null;
  const $ = (s) => P.querySelector(s);
  function openPanel() {
    if (P) return;
    P = document.createElement('div'); P.id = PANEL_ID;
    const sel = (k, icon, first, opts) => `<label class="nst-in" data-k="${k}"><i>${icon}</i><select data-f="${k}"><option value="">${first}</option>${opts.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('')}</select></label>`;
    P.innerHTML = `
    <div class="nst">
      <div class="nst-hd">
        <h2>تغيير حالة الطلبات</h2>
        <div class="nst-tabs" id="nst-tabs"></div>
        <button class="nst-btn ghost sm" id="nst-refresh">تحديث</button>
        <button class="nst-x" id="nst-close">×</button>
      </div>
      <div class="nst-scroll" id="nst-scroll">
        <div class="nst-card">
          <div class="nst-grid">
            <label class="nst-in" data-k="order_no"><i>#</i><input data-f="order_no" placeholder="رقم الطلب (أو أكتر من رقم بفاصلة)"></label>
            <label class="nst-in" data-k="customer_mobile"><i>☏</i><input data-f="customer_mobile" placeholder="جوال العميل" dir="ltr" style="text-align:right"></label>
            <label class="nst-in" data-k="created_from"><i>📅</i><input type="datetime-local" data-f="created_from" title="من"><span style="color:#94a3b8">~</span><input type="datetime-local" data-f="created_to" title="لحد"></label>
            ${sel('branch_id', '⌂', 'جميع الفروع', [])}
            ${sel('order_status', '⚑', 'كل الحالات', ['created', 'accepted', 'ready', 'outdelivery', 'delivered', 'canceled', 'missed'].map((s) => [s, stAr(s)]))}
            ${sel('holding_money', '₤', 'كل المبالغ', [['1', 'ملغية وما زال عليها مبلغ']])}
            ${sel('order_type', '▣', 'كل الأنواع', Object.entries(TYPE_AR))}
            ${sel('order_source', '◎', 'كل المصادر', [['web', 'Web'], ['mobile', 'Mobile'], ['callcenter', 'مركز الاتصال']])}
            ${sel('payment_type', '▭', 'كل طرق الدفع', Object.entries(PAY_AR))}
          </div>
          <div style="display:flex;gap:6px;margin-top:10px;flex-wrap:wrap">
            <span class="nst-sub" style="align-self:center">تاريخ سريع:</span>
            <button class="nst-btn ghost sm" data-q="today">النهارده</button>
            <button class="nst-btn ghost sm" data-q="yesterday">امبارح</button>
            <button class="nst-btn ghost sm" data-q="7">آخر 7 أيام</button>
            <button class="nst-btn ghost sm" data-q="month">الشهر ده</button>
            <button class="nst-btn ghost sm" data-q="lastmonth">الشهر اللي فات</button>
          </div>
          <div class="nst-chips" id="nst-chips"></div>
        </div>
        <div class="nst-act" id="nst-act">
          <label class="nst-chk"><input type="checkbox" id="nst-pageall">تحديد الصفحة</label>
          <span id="nst-selinfo" class="nst-sub"></span>
          <button class="nst-btn ghost sm" id="nst-allmode" style="display:none"></button>
          <span class="sp"></span>
          <span style="font-size:13px">غيّر إلى</span>
          <select id="nst-target">${TARGETS.map((t) => `<option value="${t}" ${t === 'delivered' ? 'selected' : ''}>${stAr(t)}</option>`).join('')}</select>
          <label class="nst-chk" title="الطلبات المكتملة/الملغية/الفائتة بتتخطّى إلا لو علّمت هنا"><input type="checkbox" id="nst-reopen">اسمح بإعادة فتح المقفول</label>
          <label class="nst-chk" id="nst-addons-l" style="display:none"><input type="checkbox" id="nst-addons" checked>الغي طلبات الإضافة معاه</label>
          <button class="nst-btn" id="nst-run" disabled>غيّر الحالة</button>
        </div>
        <div id="nst-table"></div>
        <div class="nst-pg" id="nst-pg"></div>
        <div class="nst-log" id="nst-log"></div>
      </div>
      <div class="nst-ft">
        <span class="sp" id="nst-sum"></span>
        <div class="nst-bar" id="nst-bar"><i></i></div>
        <button class="nst-btn ghost sm" id="nst-stop" style="display:none">وقّف</button>
        <button class="nst-btn ghost sm" id="nst-xlsx" style="display:none">نزّل التقرير (Excel)</button>
        <button class="nst-btn ghost sm" id="nst-csv" style="display:none">CSV</button>
        <button class="nst-btn ghost sm" id="nst-retry" style="display:none">أعد محاولة الفاشل</button>
      </div>
    </div>`;
    document.body.appendChild(P);
    P.addEventListener('mousedown', (e) => { if (e.target === P && !S.busy) closePanel(); });
    $('#nst-close').onclick = () => { if (S.busy && !confirm('فيه تغيير شغال. تقفل وتوقفه؟')) return; S.stop = true; closePanel(); };
    $('#nst-refresh').onclick = () => { if (!S.busy) { loadCounts(); load(); } };
    // الفلاتر
    let qT;
    P.querySelectorAll('[data-f]').forEach((el) => {
      const ev = el.tagName === 'SELECT' || el.type === 'datetime-local' ? 'change' : 'input';
      el.addEventListener(ev, () => { S.f[el.dataset.f] = el.value; clearTimeout(qT); qT = setTimeout(() => { S.page = 1; clearSel(); load(); }, ev === 'input' ? 450 : 0); });
    });
    P.querySelectorAll('[data-q]').forEach((b) => (b.onclick = () => quickDate(b.dataset.q)));
    $('#nst-pageall').onchange = (e) => { S.allMode = false; S.rows.forEach((r) => { if (elig(r).ok) e.target.checked ? S.sel.set(r.id, r) : S.sel.delete(r.id); }); renderTable(); };
    $('#nst-allmode').onclick = () => { S.allMode = !S.allMode; if (!S.allMode) clearSel(); renderTable(); };
    $('#nst-target').onchange = (e) => { S.target = e.target.value; renderTable(); };
    $('#nst-reopen').onchange = (e) => { S.reopen = e.target.checked; renderTable(); };
    $('#nst-addons').onchange = (e) => { S.addons = e.target.checked; };
    $('#nst-run').onclick = run;
    $('#nst-stop').onclick = () => { S.stop = true; log('⏹ هيقف بعد الطلبات اللي شغالة دلوقتي…'); };
    $('#nst-xlsx').onclick = () => saveXlsx([REPORT_HEAD].concat(S.report.map(reportRow)), 'orders-status-report', 'تقرير تغيير الحالة');
    $('#nst-csv').onclick = downloadCsv;
    $('#nst-retry').onclick = () => { if (!S.failed.length || S.busy) return; S.allMode = false; S.sel = new Map(S.failed.map((r) => [r.id, r])); S.reopen = S.reopen; run(true); };
    renderTabs(); loadBranches(); loadCounts(); load();
  }
  function closePanel() { if (P) P.remove(); P = null; }
  const log = (t) => { if (!P) return; const L = $('#nst-log'); L.style.display = 'block'; L.textContent += t + '\n'; L.scrollTop = L.scrollHeight; };
  const clearSel = () => { S.sel = new Map(); S.allMode = false; };

  function quickDate(q) {
    const now = new Date(), d0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()), day = 86400000;
    let f, t;
    if (q === 'today') { f = d0; t = new Date(+d0 + day - 60000); }
    if (q === 'yesterday') { f = new Date(+d0 - day); t = new Date(+d0 - 60000); }
    if (q === '7') { f = new Date(+d0 - 6 * day); t = new Date(+d0 + day - 60000); }
    if (q === 'month') { f = new Date(now.getFullYear(), now.getMonth(), 1); t = new Date(+d0 + day - 60000); }
    if (q === 'lastmonth') { f = new Date(now.getFullYear(), now.getMonth() - 1, 1); t = new Date(+new Date(now.getFullYear(), now.getMonth(), 1) - 60000); }
    S.f.created_from = local(f); S.f.created_to = local(t);
    $('[data-f=created_from]').value = S.f.created_from; $('[data-f=created_to]').value = S.f.created_to;
    S.page = 1; clearSel(); load();
  }
  async function loadBranches() {
    try {
      let r; try { r = await ax().$get('/api/v1/branch/op/branches'); } catch (e) { r = await ax().$get('/api/v1/branch/branches'); }
      S.branches = ((r && r.data) || []).map((b) => ({ id: b.id, name: nm(b.label) || nm(b.names) || nm(b.name) || b.id }));
      if (P) { const s = $('[data-f=branch_id]'); s.innerHTML = '<option value="">جميع الفروع</option>' + S.branches.map((b) => `<option value="${b.id}">${esc(b.name)}</option>`).join(''); s.value = S.f.branch_id; }
    } catch (e) { /* القايمة تفضل فاضية */ }
  }
  async function loadCounts() {
    try { const r = await ax().$get('/api/v1/order/orders/getOperatorOrdersCounts'); S.counts = (r && r.data) || {}; renderTabs(); } catch (e) { /* */ }
  }
  function renderTabs() {
    if (!P) return;
    $('#nst-tabs').innerHTML = TABS.map(([k, l]) => `<button class="nst-tab ${S.tab === k ? 'on' : ''}" data-tab="${k}">${l}${S.counts[k] != null ? ` <b>${S.counts[k]}</b>` : ''}</button>`).join('');
    P.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => { if (S.busy) return; S.tab = b.dataset.tab; S.page = 1; clearSel(); renderTabs(); load(); }));
  }
  function params() {
    const p = {};
    Object.entries(S.f).forEach(([k, v]) => { if (!v || k === 'order_no') return; p[k] = k === 'created_from' ? dt(v) : k === 'created_to' ? dt(v, true) : v; });
    const nos = parseNos(S.f.order_no);
    if (nos.length === 1) p.order_no = nos[0];
    return p;
  }
  function renderChips() {
    const L = { order_no: 'رقم الطلب', customer_mobile: 'الجوال', branch_id: 'الفرع', order_status: 'الحالة', holding_money: 'المبالغ', order_type: 'النوع', order_source: 'المصدر', payment_type: 'الدفع' };
    const val = (k, v) => k === 'branch_id' ? ((S.branches.find((b) => b.id === v) || {}).name || v) : k === 'order_status' ? stAr(v) : k === 'order_type' ? TYPE_AR[v] || v : k === 'order_source' ? SRC_AR[v] || v : k === 'payment_type' ? PAY_AR[v] || v : k === 'holding_money' ? 'ملغية وعليها مبلغ' : v;
    const chips = Object.entries(S.f).filter(([k, v]) => v && k !== 'created_to' && k !== 'created_from').map(([k, v]) => [k, `${L[k]}: ${val(k, v)}`]);
    if (S.f.created_from || S.f.created_to) chips.push(['date', `التاريخ: ${(S.f.created_from || '…').replace('T', ' ')} → ${(S.f.created_to || '…').replace('T', ' ')}`]);
    P.querySelectorAll('.nst-in[data-k]').forEach((el) => el.classList.toggle('on', !!S.f[el.dataset.k] || (el.dataset.k === 'created_from' && !!S.f.created_to)));
    $('#nst-chips').innerHTML = chips.length ? `<span>الفلاتر المطبّقة <b>${chips.length}</b></span>` + chips.map(([k, t]) => `<span class="nst-chip">${esc(t)} <button data-rm="${k}">×</button></span>`).join('') + '<span style="flex:1"></span><button class="nst-btn ghost sm" id="nst-clear">مسح الكل</button>' : '';
    P.querySelectorAll('[data-rm]').forEach((b) => (b.onclick = () => { const k = b.dataset.rm; if (k === 'date') { S.f.created_from = S.f.created_to = ''; } else S.f[k] = ''; syncInputs(); S.page = 1; clearSel(); load(); }));
    const c = $('#nst-clear'); if (c) c.onclick = () => { S.f = Object.assign({}, F0); syncInputs(); S.page = 1; clearSel(); load(); };
  }
  const syncInputs = () => P.querySelectorAll('[data-f]').forEach((el) => (el.value = S.f[el.dataset.f] || ''));

  async function load() {
    if (!P) return;
    S.loading = true; renderChips();
    $('#nst-table').innerHTML = '<div class="nst-empty">جاري التحميل…</div>';
    try {
      const nos = parseNos(S.f.order_no);
      if (nos.length > 1) {
        // أكتر من رقم: ندوّر على كل رقم
        const out = [], seen = new Set();
        for (const no of nos) {
          const r = await ax().$get(tabUrl('all'), { params: Object.assign({}, params(), { order_no: no, per_page: 20 }) });
          ((r && r.data) || []).filter((o) => String(o.order_number) === no || String(o.order_code) === no).forEach((o) => { if (!seen.has(o.id)) { seen.add(o.id); out.push(o); } });
        }
        S.rows = out; S.total = out.length; S.last = 1;
      } else {
        const r = await ax().$get(tabUrl(S.tab), { params: Object.assign({ page: S.page, per_page: S.per }, params()) });
        S.rows = (r && r.data) || []; S.total = (r.meta && r.meta.total) || S.rows.length; S.last = (r.meta && r.meta.last_page) || 1;
      }
    } catch (e) { S.rows = []; S.total = 0; $('#nst-table').innerHTML = `<div class="nst-empty">✖ ${esc(errMsg(e))}</div>`; S.loading = false; return; }
    S.loading = false; renderTable();
  }

  /* ---------- الجدول ---------- */
  function elig(r) {
    const t = S.target, st = r.order_status;
    if (st === t) return { ok: false, why: stAr(t) + ' بالفعل' };
    if (st === 'refunded') return { ok: false, why: 'مسترجع' };
    if (t === 'outdelivery' && r.order_type && r.order_type !== 'delivery') return { ok: false, why: 'مش توصيل' };
    if (TERMINAL.includes(st) && !S.reopen) return { ok: false, why: 'مقفول (' + stAr(st) + ')' };
    return { ok: true };
  }
  function renderTable() {
    if (!P) return;
    const rows = S.rows;
    if (!rows.length) { $('#nst-table').innerHTML = '<div class="nst-empty">مفيش طلبات بالفلاتر دي.</div>'; $('#nst-pg').innerHTML = ''; updateAct(); return; }
    $('#nst-table').innerHTML = `<table class="nst-tbl"><thead><tr><th style="width:30px"></th><th>#</th><th>العميل</th><th>الحالة</th><th>النوع</th><th>الفرع</th><th>الإجمالي</th><th>الدفع</th><th>المصدر</th><th>تاريخ الإنشاء</th><th>تاريخ القبول</th><th>تاريخ التجهيز</th><th>النتيجة</th></tr></thead><tbody>${rows.map((r) => {
      const E = elig(r), on = S.allMode ? E.ok : S.sel.has(r.id), res = r.__res;
      const col = ST_COLOR[r.order_status] || '#3b82f6';
      return `<tr class="${on ? 'sel' : ''} ${E.ok ? '' : 'off'}">
        <td><input type="checkbox" data-id="${r.id}" ${on ? 'checked' : ''} ${!E.ok || S.busy || S.allMode ? 'disabled' : ''}></td>
        <td><b>${esc(r.order_number != null ? r.order_number : r.order_code)}</b></td>
        <td><b>${esc(r.customer_name || 'Walk-in')}</b>${r.customer_mobile ? `<div class="nst-sub" dir="ltr" style="text-align:right">${esc(r.customer_mobile)}</div>` : ''}</td>
        <td><span class="nst-badge" style="background:${col}1a;color:${col}">${esc(stAr(r.order_status))}</span></td>
        <td>${esc(TYPE_AR[r.order_type] || r.order_type || '')}</td>
        <td>${esc(r.branch_name || '')}</td>
        <td class="nst-money">${esc(r.total_order != null ? Number(r.total_order).toFixed(2) : '')}<small>EGP</small></td>
        <td style="color:${r.payment_type === 'online' ? '#3b82f6' : '#16a34a'}">${esc(r.payment_method_name || PAY_AR[r.payment_type] || '')}</td>
        <td>${esc(SRC_AR[r.order_source] || r.order_source || '')}</td>
        <td>${esc(fmt(r.created_at))}<div class="nst-sub">${esc(ago(r.created_at))}</div></td>
        <td>${esc(fmt(r.accepted_at))}</td>
        <td>${esc(fmt(r.ready_at))}</td>
        <td>${res ? `<span class="nst-res ${res.cls}">${esc(res.t)}</span>` : E.ok ? '' : `<span class="nst-res skip">${esc(E.why)}</span>`}</td>
      </tr>`;
    }).join('')}</tbody></table>`;
    $('#nst-table').querySelectorAll('[data-id]').forEach((c) => (c.onchange = () => { const r = S.rows.find((x) => x.id === c.dataset.id); c.checked ? S.sel.set(r.id, r) : S.sel.delete(r.id); renderTable(); }));
    $('#nst-pg').innerHTML = parseNos(S.f.order_no).length > 1 ? `${S.total} طلب` : `<button class="nst-btn ghost sm" id="nst-prev" ${S.page <= 1 ? 'disabled' : ''}>السابق</button> صفحة ${S.page} من ${S.last} · ${S.total} طلب <button class="nst-btn ghost sm" id="nst-next" ${S.page >= S.last ? 'disabled' : ''}>التالي</button>`;
    const pv = $('#nst-prev'), nx = $('#nst-next');
    if (pv) pv.onclick = () => { S.page--; load(); };
    if (nx) nx.onclick = () => { S.page++; load(); };
    updateAct();
  }
  function updateAct() {
    if (!P) return;
    const pageOk = S.rows.filter((r) => elig(r).ok), n = S.allMode ? S.total : [...S.sel.values()].filter((r) => elig(r).ok).length;
    $('#nst-pageall').checked = !S.allMode && pageOk.length > 0 && pageOk.every((r) => S.sel.has(r.id));
    $('#nst-pageall').disabled = S.allMode || S.busy;
    $('#nst-selinfo').textContent = S.allMode ? `كل نتايج الفلتر (${S.total}) — اللي ينفع يتغير بس` : `محدد ${n}`;
    const showAll = !parseNos(S.f.order_no).length && S.total > S.rows.length && (S.allMode || $('#nst-pageall').checked);
    $('#nst-allmode').style.display = showAll || S.allMode ? '' : 'none';
    $('#nst-allmode').textContent = S.allMode ? 'رجوع للتحديد اليدوي' : `حدد كل النتايج (${S.total})`;
    $('#nst-act').classList.toggle('has', n > 0);
    $('#nst-addons-l').style.display = ['canceled', 'missed'].includes(S.target) ? '' : 'none';
    $('#nst-run').disabled = S.busy || !n;
    $('#nst-run').textContent = n ? `غيّر ${S.allMode ? 'كل النتايج' : n + ' طلب'} لـ «${stAr(S.target)}»` : 'غيّر الحالة';
    if (!S.busy) $('#nst-sum').textContent = `${TABS.find((t) => t[0] === S.tab)[1]} · ${S.total} طلب${S.lastMsg ? ' — آخر عملية: ' + S.lastMsg : ''}`;
  }

  /* ---------- التنفيذ ---------- */
  async function collectAll() {
    // كل النتايج بنفس الفلاتر (100 في الصفحة)
    const out = [], p = params();
    let page = 1, last = 1;
    do {
      const r = await ax().$get(tabUrl(S.tab), { params: Object.assign({ page, per_page: 100 }, p) });
      ((r && r.data) || []).forEach((o) => out.push(o));
      last = (r.meta && r.meta.last_page) || 1;
      $('#nst-sum').textContent = `بجمع الطلبات… ${out.length} من ${(r.meta && r.meta.total) || '?'}`;
      page++;
    } while (page <= last && !S.stop && P);
    return out;
  }
  async function run(isRetry) {
    if (S.busy) return;
    const T = S.target, TL = stAr(T);
    let total = S.allMode ? S.total : [...S.sel.values()].filter((r) => elig(r).ok).length;
    if (!total) return;
    const br = S.f.branch_id ? ((S.branches.find((b) => b.id === S.f.branch_id) || {}).name || '') : 'كل الفروع';
    if (isRetry !== true) {
      if (!confirm(`هتغيّر ${S.allMode ? `كل نتايج الفلتر (لحد ${total} طلب)` : total + ' طلب'} لـ «${TL}»\n${br}${S.f.created_from || S.f.created_to ? `\nمن ${(S.f.created_from || '…').replace('T', ' ')} لحد ${(S.f.created_to || '…').replace('T', ' ')}` : ''}\n${S.reopen ? 'الطلبات المقفولة هتتفتح وتتغير.' : 'المكتمل والملغي والفائت مش هيتلمسوا.'}${T === 'delivered' ? '\n«مكتمل» ممكن يبعت إشعار للعميل ويأثر على التقارير زي الكونسول.' : ''}\n\nتكمل؟`)) return;
      if (total > 20) { const t = prompt(`للتأكيد اكتب العدد (${total}):`); if (t === null || String(t).trim() !== String(total)) return log('اتلغى — الرقم مش مطابق.'); }
    }
    S.busy = true; S.stop = false; S.report = []; S.failed = [];
    ['#nst-xlsx', '#nst-csv', '#nst-retry'].forEach((s) => ($(s).style.display = 'none'));
    $('#nst-stop').style.display = ''; $('#nst-bar').style.display = 'block'; $('#nst-log').textContent = '';
    renderTable();
    let list;
    try { list = S.allMode ? await collectAll() : [...S.sel.values()]; } catch (e) { log('✖ ' + errMsg(e)); list = []; }
    list = list.filter((r) => elig(r).ok);
    total = list.length;
    let ok = 0, fail = 0, skip = 0, n = 0;
    const paint = () => { $('#nst-bar').firstElementChild.style.width = Math.round((n / Math.max(1, total)) * 100) + '%'; $('#nst-sum').textContent = `${VERB[T]} ${ok} · فشل ${fail} · اتخطّى ${skip} — من ${total}`; };
    const isCancel = ['canceled', 'missed'].includes(T);
    const one = async (r) => {
      const before = r.order_status;
      const mark = (cls, t) => { const row = S.rows.find((x) => x.id === r.id); if (row) row.__res = { cls, t }; };
      try {
        let o = null;
        if (isCancel || TERMINAL.includes(before)) { o = await getOrder(r.id).catch(() => null); if (o && o.order_status) r.order_status = o.order_status; }
        const E = elig(r);
        if (!E.ok) { skip++; mark('skip', E.why); S.report.push({ r, before, status: 'اتخطّى', reason: E.why }); return; }
        if (isCancel && o && o.cancel_lock) throw new Error('عليه قفل إلغاء من السيستم');
        const extra = {};
        if (TERMINAL.includes(r.order_status)) extra.reopen = true;
        if (isCancel && o && o.cancel_notice) { if (!S.addons) throw new Error('معاه طلبات إضافة مفتوحة'); extra.confirm_addons = (o.cancel_notice.addons || []).map((a) => a.id); }
        try { await setStatus(r.id, T, extra); }
        catch (e) {
          const d = errData(e);
          if (isCancel && d.reason === 'main_has_open_addons' && d.cancel_notice && S.addons && !extra.confirm_addons) await setStatus(r.id, T, Object.assign({}, extra, { confirm_addons: (d.cancel_notice.addons || []).map((a) => a.id) }));
          else if (!isCancel && ['created', 'pending', 'callcenter_pending', 'b2b_pending'].includes(r.order_status) && T !== 'accepted') { await setStatus(r.id, 'accepted', extra); await setStatus(r.id, T, {}); }
          else throw e;
        }
        ok++; r.order_status = T; mark('ok', VERB[T] + (extra.reopen ? ' (اتفتح)' : ''));
        S.report.push({ r, before, status: VERB[T], reason: extra.reopen ? 'كان مقفول واتفتح' : '' });
      } catch (e) {
        fail++; S.failed.push(r); mark('bad', 'فشل: ' + errMsg(e));
        S.report.push({ r, before, status: 'فشل', reason: errMsg(e) });
        if (fail <= 30) log(`✖ #${r.order_number}: ${errMsg(e)}`); else if (fail === 31) log('… باقي الأخطاء في التقرير');
      }
    };
    for (let i = 0; i < list.length && !S.stop; i += 5) {
      await Promise.all(list.slice(i, i + 5).map(one));
      n = Math.min(list.length, i + 5); paint();
      if (i % 50 === 0) renderTable();
    }
    S.busy = false; paint();
    const msg = `${VERB[T]}: ${ok} | فشل: ${fail}${skip ? ` | اتخطّى: ${skip}` : ''}${S.stop ? ' | اتوقف' : ''}`;
    log(msg); S.lastMsg = msg; $('#nst-sum').textContent = msg;
    $('#nst-stop').style.display = 'none';
    ['#nst-xlsx', '#nst-csv'].forEach((s) => ($(s).style.display = ''));
    $('#nst-retry').style.display = S.failed.length ? '' : 'none';
    clearSel(); loadCounts(); renderTable();
  }

  /* ---------- التقرير ---------- */
  const REPORT_HEAD = ['#', 'رقم الطلب', 'العميل', 'الجوال', 'الفرع', 'النوع', 'المصدر', 'الإجمالي', 'تاريخ الإنشاء', 'الحالة قبل', 'النتيجة', 'ملاحظات'];
  const reportRow = (x, i) => [i + 1, Number(x.r.order_number) || x.r.order_code, x.r.customer_name || 'Walk-in', x.r.customer_mobile || '', x.r.branch_name || '', TYPE_AR[x.r.order_type] || x.r.order_type || '', SRC_AR[x.r.order_source] || x.r.order_source || '', x.r.total_order != null && isFinite(+x.r.total_order) ? +x.r.total_order : '', fmt(x.r.created_at), stAr(x.before), x.status, x.reason || ''];
  function downloadCsv() {
    const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + [REPORT_HEAD].concat(S.report.map(reportRow)).map((r) => r.map(q).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = `orders-status-report-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
  }

  setInterval(() => { if (document.body && document.querySelector('#__nuxt')) mountFab(); }, 800);
})();

// ==UserScript==
// @name         Nawrt – تحميل الطلبات (Excel)
// @namespace    nawrt-export-orders
// @version      1.0
// @updateURL    https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-export-orders.user.js
// @downloadURL  https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-export-orders.user.js
// @description  تحميل الطلبات Excel بفلاتر (الفرع، الحالة، النوع، المصدر، التاريخ، موبايل العميل)، ومعاها شيت بأصناف كل طلب لو عاوز
// @match        https://console.kattoya.com/*
// @match        https://console.nawrt.com/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';
  if (window.__nawrtExportOrders) return;
  window.__nawrtExportOrders = true;

  const FAB_ID = 'nawrt-export-fab', PANEL_ID = 'nawrt-export-panel', STYLE_ID = 'nox-style', POS_KEY = 'nox-fab-pos';
  const ST_AR = { pending: 'جديد', new: 'جديد', accepted: 'مقبول', in_kitchen: 'في المطبخ', preparing: 'بيتحضّر', ready: 'جاهز', on_way: 'في الطريق', out_for_delivery: 'خرج للتوصيل', delivered: 'اتسلّم', canceled: 'ملغي', missed: 'فايت', refunded: 'مسترجع', waiting_payment: 'مستني الدفع', expired_payment: 'الدفع انتهى' };
  const TYPE_AR = { delivery: 'توصيل', pickup: 'استلام', dinein: 'محلي', dine_in: 'محلي', drivethru: 'ع الطاير', drive_thru: 'ع الطاير' };
  const LISTS = {
    all: '/api/v1/order/orders/getAllForOperator',
    active: '/api/v1/order/orders/getAllActiveForOperator',
    today: '/api/v1/order/orders/getAllToDayForOperator',
    scheduled: '/api/v1/order/orders/getAllScheduledForOperator',
    waiting_payment: '/api/v1/order/orders/getAllWaitingPaymentForOperator',
  };

  /* ---------- API (axios بتاع لوحة التحكم: نفس الحساب ونفس السيرفر، استيج أو برودكشن) ---------- */
  const ax = () => {
    const el = document.querySelector('#__nuxt');
    const a = el && el.__vue_app__ && el.__vue_app__.config.globalProperties.$axios;
    if (!a) throw new Error('لوحة التحكم لسه ما حمّلتش، استنى ثانية وجرّب تاني');
    return a;
  };
  const errMsg = (e) => { const d = (e && (e.data || (e.response && (e.response._data || e.response.data)))) || {}; return d.message || (e && e.message) || String(e); };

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
  // sheets: [{name, rows}] — أول صف في كل شيت عناوين. الأرقام أرقام والباقي نص، من اليمين للشمال والعناوين ثابتة.
  function xlsxBook(sheets) {
    const x = (v) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const col = (i) => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
    const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', RNS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const used = new Set();
    const sheetXml = (rows) => {
      const n = Math.max(1, ...rows.map((r) => r.length)), sample = rows.slice(0, 400);
      const widths = Array.from({ length: n }, (_, i) => Math.min(50, Math.max(8, ...sample.map((r) => String(r[i] == null ? '' : r[i]).length + 3))));
      const out = [];
      rows.forEach((r, ri) => {
        let row = `<row r="${ri + 1}">`;
        for (let ci = 0; ci < r.length; ci++) {
          const v = r[ci]; if (v === '' || v == null) continue;
          const ref = col(ci) + (ri + 1), s = ri === 0 ? ' s="1"' : '';
          row += ri && typeof v === 'number' && isFinite(v) ? `<c r="${ref}"${s}><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"${s}><is><t xml:space="preserve">${x(v)}</t></is></c>`;
        }
        out.push(row + '</row>');
      });
      return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="${NS}"><sheetViews><sheetView rightToLeft="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${out.join('')}</sheetData>${rows.length > 1 ? `<autoFilter ref="A1:${col(n - 1)}${rows.length}"/>` : ''}</worksheet>`;
    };
    const names = sheets.map((sh, i) => { let nm = String(sh.name || 'Sheet' + (i + 1)).replace(/[\[\]:*?\/\\]/g, ' ').slice(0, 31) || 'Sheet' + (i + 1); while (used.has(nm)) nm = nm.slice(0, 28) + ' ' + (i + 1); used.add(nm); return nm; });
    const files = [
      { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' + sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>' },
      { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
      { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="${NS}" xmlns:r="${RNS}"><sheets>${names.map((nm, i) => `<sheet name="${x(nm)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${sheets.map((sh, i) => sh.rows.length > 1 ? `<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${x(names[i]).replace(/'/g, "''")}'!$A$1:$${col(Math.max(1, ...sh.rows.map((r) => r.length)) - 1)}$${sh.rows.length}</definedName></definedNames>` : '').join('').replace(/<\/definedNames><definedNames>/g, '')}</workbook>` },
      { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') + `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
      { name: 'xl/styles.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="${NS}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFB42025"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>` },
    ].concat(sheets.map((sh, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(sh.rows) })));
    return xzip(files);
  }
  function saveBook(sheets, fileBase) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(xlsxBook(sheets));
    a.download = `${fileBase}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.xlsx`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }


  /* ---------- تحويل الطلب لصف ---------- */
  const nm = (o) => (o && typeof o === 'object' ? o.ar || o.en || o.name || '' : o == null ? '' : o);
  const pick = (o, paths) => { for (const p of paths) { const v = p.split('.').reduce((a, k) => (a == null ? a : a[k]), o); if (v != null && v !== '') return v; } return ''; };
  const pad = (n) => String(n).padStart(2, '0');
  const isDateStr = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(v);
  const fmtDate = (v) => { if (!isDateStr(v)) return v; const d = new Date(/Z|[+-]\d\d:?\d\d$/.test(v) ? v : v.replace(' ', 'T') + 'Z'); return isNaN(d) ? v : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  // رقم حقيقي بس (مش موبايل يبدأ بصفر ولا ID طويل)
  const num = (v) => (typeof v === 'number' ? v : typeof v === 'string' && /^-?(0|[1-9]\d{0,11})(\.\d+)?$/.test(v.trim()) ? +v : v);
  const val = (v) => { if (v == null) return ''; if (typeof v === 'boolean') return v ? 'نعم' : 'لا'; if (isDateStr(v)) return fmtDate(v); return num(v); };

  // الأعمدة الأساسية بالعربي (أول اسم موجود في الطلب هو اللي بيتاخد)
  const MAIN = [
    ['رقم الطلب', ['order_number', 'order_code', 'number']],
    ['الرقم اليومي', ['daily_number']],
    ['رقم الفاتورة', ['invoice_number']],
    ['الفرع', ['branch_name', 'branch.name']],
    ['القناة', ['channel.name', 'channel.slug', 'channel_name']],
    ['النوع', ['order_type'], (v) => TYPE_AR[v] || v],
    ['الحالة', ['order_status', 'status'], (v) => ST_AR[v] || v],
    ['المصدر', ['order_source', 'source']],
    ['العميل', ['customer_name', 'customer.name', 'customer.full_name', 'user.name', 'client_name']],
    ['موبايل العميل', ['customer_mobile', 'customer_phone', 'customer.mobile', 'customer.phone', 'user.mobile', 'mobile', 'phone']],
    ['طريقة الدفع', ['payment_method_name', 'payment_type', 'payment_method', 'payment.type']],
    ['حالة الدفع', ['payment_status', 'is_paid']],
    ['قبل الخصم', ['sub_total', 'subtotal', 'sub_total_price', 'items_total']],
    ['الخصم', ['discount', 'discount_amount', 'total_discount', 'coupon_discount']],
    ['رسوم التوصيل', ['delivery_fee', 'delivery_price', 'delivery_cost', 'shipping_fee']],
    ['الضريبة', ['tax', 'vat', 'tax_amount', 'total_tax']],
    ['الإجمالي', ['total_order', 'total', 'grand_total', 'total_price', 'final_total', 'net_total', 'amount']],
    ['وقت الطلب', ['created_at', 'order_date']],
    ['وقت التحضير', ['preparation_date']],
    ['مجدول', ['is_scheduled']],
    ['ملاحظات', ['notes', 'note', 'customer_notes', 'comment']],
    ['العنوان', ['address.address', 'address.full_address', 'delivery_address', 'address_text', 'customer_address']],
    ['الزون', ['area_name', 'address.area_name', 'area.name', 'zone_name']],
  ];
  const SKIP_KEYS = /^(id|tenant|app_id|branch_id|channel_id|customer_id|user_id|replaced_by_id|.*_lat|.*_long|.*_lng|.*latitude|.*longitude|.*token|.*password|.*_url|.*image.*|.*logo.*)$/i;
  // باقي الحقول البسيطة (مستوى واحد جوه الكائنات) — للخيار «كل الحقول»
  function flatExtra(o, used) {
    const out = {};
    const walk = (obj, pre, depth) => {
      for (const [k, v] of Object.entries(obj || {})) {
        const key = pre ? pre + '.' + k : k;
        if (SKIP_KEYS.test(k) || used.has(key)) continue;
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          if (('ar' in v || 'en' in v) && depth < 2) { out[key] = nm(v); continue; }
          if (depth < 1) walk(v, key, depth + 1);
        } else if (!Array.isArray(v)) out[key] = val(v);
      }
    };
    walk(o, '', 0);
    return out;
  }
  // أصناف الطلب من تفاصيله
  const ITEM_ARR = ['items', 'order_items', 'orderItems', 'products', 'cart', 'details', 'lines'];
  function itemsOf(d) {
    for (const k of ITEM_ARR) { const v = d && d[k]; const arr = Array.isArray(v) ? v : v && Array.isArray(v.data) ? v.data : null; if (arr) return arr; }
    return [];
  }
  function itemRow(it) {
    const addons = pick(it, ['addons', 'modifiers', 'options', 'extras', 'item_addons']);
    const addonTxt = Array.isArray(addons) ? addons.map((a) => { const n = nm(pick(a, ['name', 'addon.name', 'modifier.name', 'title'])); const q = pick(a, ['quantity', 'qty']); return n + (q && +q > 1 ? ` ×${q}` : ''); }).filter(Boolean).join('، ') : '';
    return {
      name: nm(pick(it, ['name', 'item_name', 'menu_item.name', 'product.name', 'menuItem.name', 'title'])),
      size: nm(pick(it, ['size.name', 'size_name', 'variant.name', 'variant_name'])),
      qty: num(pick(it, ['quantity', 'qty', 'count'])),
      price: num(pick(it, ['price', 'unit_price', 'item_price'])),
      total: num(pick(it, ['total', 'total_price', 'line_total', 'sub_total', 'subtotal'])),
      addons: addonTxt,
      notes: pick(it, ['notes', 'note', 'comment']),
    };
  }

  /* ---------- styles (هوية نورت) ---------- */
  const CSS = `
  @import url('https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&display=swap');
  #${FAB_ID}{position:fixed;left:16px;bottom:420px;z-index:99998;width:48px;height:48px;border-radius:50%;background:#b42025;color:#fff;border:0;display:flex;align-items:center;justify-content:center;cursor:grab;box-shadow:0 4px 14px rgba(180,32,37,.35);touch-action:none}
  #${FAB_ID}:hover{background:#8f181c}
  #${PANEL_ID}{position:fixed;inset:0;background:rgba(20,20,30,.55);z-index:99999;display:flex;align-items:center;justify-content:center}
  #${PANEL_ID} .nox{font-family:'IBM Plex Sans Arabic',sans-serif;direction:rtl;color:#2f3349;background:#fff;width:min(760px,96vw);max-height:92vh;border-radius:14px;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,.25)}
  #${PANEL_ID} *{box-sizing:border-box;font-family:inherit}
  .nox-hd{display:flex;align-items:center;gap:12px;padding:16px 20px;border-bottom:1px solid #eae8ed}
  .nox-hd h2{margin:0;font-size:18px;font-weight:700;flex:1;display:flex;align-items:center;gap:8px}
  .nox-ic{width:40px;height:40px;border-radius:12px;display:flex;align-items:center;justify-content:center;background:rgba(180,32,37,.1);color:#b42025}
  .nox-x{border:0;background:#f4f3f6;width:34px;height:34px;border-radius:8px;cursor:pointer;font-size:18px;color:#2f3349}
  .nox-body{padding:18px 20px;overflow:auto;display:flex;flex-direction:column;gap:14px;background:#fafafb}
  .nox-sec{font-size:13px;font-weight:700;color:#475569}
  .nox-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
  .nox-f{display:flex;flex-direction:column;gap:4px;font-size:12px;color:#6d6b77}
  #${PANEL_ID} select,#${PANEL_ID} input[type=text],#${PANEL_ID} input[type=datetime-local]{border:1px solid #eae8ed;border-radius:8px;padding:8px 10px;font-size:14px;color:#2f3349;background:#fff;width:100%}
  #${PANEL_ID} select:focus,#${PANEL_ID} input:focus{outline:2px solid rgba(180,32,37,.25);border-color:#b42025}
  .nox-chips{display:flex;flex-wrap:wrap;gap:6px}
  .nox-chip{position:relative;display:inline-flex;align-items:center;padding:6px 14px;border-radius:999px;cursor:pointer;background:#fff;border:1px solid #e0dfe2;color:#475569;font-size:13px;font-weight:500;user-select:none}
  .nox-chip input{position:absolute;opacity:0;pointer-events:none}
  .nox-chip:has(input:checked){background:#b42025;border-color:#b42025;color:#fff}
  .nox-chk{display:flex;gap:8px;align-items:flex-start;font-size:13px;cursor:pointer;color:#2f3349;line-height:1.6}
  .nox-chk input{accent-color:#b42025;margin-top:4px}
  .nox-hint{font-size:12px;color:#6d6b77;line-height:1.7}
  .nox-ft{display:flex;gap:10px;align-items:center;padding:12px 20px;border-top:1px solid #eae8ed;background:#fff}
  .nox-ft .sp{flex:1;font-size:13px;color:#6d6b77}
  .nox-btn{border:0;border-radius:8px;padding:10px 18px;font-size:14px;font-weight:600;cursor:pointer;background:#b42025;color:#fff}
  .nox-btn:hover{background:#8f181c}.nox-btn:disabled{opacity:.5;cursor:default}
  .nox-btn.ghost{background:#fff;color:#2f3349;border:1px solid #eae8ed}.nox-btn.ghost:hover{background:#f4f3f6}
  .nox-bar{height:6px;border-radius:999px;background:#eee;overflow:hidden;display:none}
  .nox-bar i{display:block;height:100%;width:0;background:#b42025;transition:width .2s}
  .nox-log{font-size:12px;max-height:120px;overflow:auto;background:#fff;border:1px solid #eae8ed;border-radius:8px;padding:6px 8px;line-height:1.8;display:none;white-space:pre-wrap}
  `;
  const ICON = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M12 11v6M9 14l3 3 3-3"/></svg>';

  /* ---------- FAB (draggable) ---------- */
  function mountFab() {
    if (document.getElementById(FAB_ID) || !document.body) return;
    if (!document.getElementById(STYLE_ID)) { const st = document.createElement('style'); st.id = STYLE_ID; st.textContent = CSS; document.head.appendChild(st); }
    const b = document.createElement('button'); b.id = FAB_ID; b.title = 'تحميل الطلبات Excel (اسحبه لأي مكان، كليك يمين يرجّعه)'; b.innerHTML = ICON;
    try { const p = JSON.parse(localStorage.getItem(POS_KEY) || 'null'); if (p) { b.style.left = p.x + 'px'; b.style.top = p.y + 'px'; b.style.bottom = 'auto'; } } catch (e) {}
    let drag = null, moved = false;
    b.addEventListener('pointerdown', (e) => { drag = { dx: e.clientX - b.getBoundingClientRect().left, dy: e.clientY - b.getBoundingClientRect().top }; moved = false; b.setPointerCapture(e.pointerId); });
    b.addEventListener('pointermove', (e) => { if (!drag) return; const x = Math.min(innerWidth - 50, Math.max(2, e.clientX - drag.dx)), y = Math.min(innerHeight - 50, Math.max(2, e.clientY - drag.dy)); if (Math.abs(x - b.offsetLeft) + Math.abs(y - b.offsetTop) > 3) moved = true; b.style.left = x + 'px'; b.style.top = y + 'px'; b.style.bottom = 'auto'; });
    b.addEventListener('pointerup', () => { if (drag && moved) { try { localStorage.setItem(POS_KEY, JSON.stringify({ x: b.offsetLeft, y: b.offsetTop })); } catch (e) {} } drag = null; });
    b.addEventListener('click', () => { if (!moved) openPanel(); });
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); localStorage.removeItem(POS_KEY); b.style.left = '16px'; b.style.top = ''; b.style.bottom = '420px'; });
    document.body.appendChild(b);
  }

  /* ---------- Panel ---------- */
  let P = null, busy = false, stop = false;
  const $ = (s) => P.querySelector(s);
  const todayStart = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T00:00`; };
  function openPanel() {
    if (P) return;
    P = document.createElement('div'); P.id = PANEL_ID;
    P.innerHTML = `
    <div class="nox">
      <div class="nox-hd"><span class="nox-ic">${ICON}</span><h2>تحميل الطلبات Excel</h2><button class="nox-x" id="nox-close">×</button></div>
      <div class="nox-body">
        <div class="nox-sec">الفترة</div>
        <div class="nox-chips" id="nox-quick">
          <label class="nox-chip"><input type="radio" name="nox-q" value="today" checked>النهارده</label>
          <label class="nox-chip"><input type="radio" name="nox-q" value="yesterday">امبارح</label>
          <label class="nox-chip"><input type="radio" name="nox-q" value="7">آخر 7 أيام</label>
          <label class="nox-chip"><input type="radio" name="nox-q" value="month">الشهر ده</label>
          <label class="nox-chip"><input type="radio" name="nox-q" value="lastmonth">الشهر اللي فات</label>
          <label class="nox-chip"><input type="radio" name="nox-q" value="custom">تاريخ مخصص</label>
          <label class="nox-chip"><input type="radio" name="nox-q" value="any">من غير تاريخ</label>
        </div>
        <div class="nox-grid">
          <label class="nox-f">من<input type="datetime-local" id="nox-from"></label>
          <label class="nox-f">لحد<input type="datetime-local" id="nox-to"></label>
        </div>
        <div class="nox-sec">فلاتر</div>
        <div class="nox-grid">
          <label class="nox-f">القايمة<select id="nox-list"><option value="all">كل الطلبات</option><option value="active">النشطة</option><option value="today">النهارده</option><option value="scheduled">المجدولة</option><option value="waiting_payment">مستنية الدفع</option></select></label>
          <label class="nox-f">الفرع<select id="nox-branch"><option value="">كل الفروع</option></select></label>
          <label class="nox-f">الحالة<select id="nox-status"><option value="">أي حالة</option>${['pending', 'accepted', 'ready', 'on_way', 'delivered', 'canceled', 'missed', 'refunded'].map((s) => `<option value="${s}">${ST_AR[s]}</option>`).join('')}</select></label>
          <label class="nox-f">نوع الطلب<select id="nox-type"><option value="">أي نوع</option>${['delivery', 'pickup', 'dinein', 'drivethru'].map((k) => `<option value="${k}">${TYPE_AR[k]}</option>`).join('')}</select></label>
          <label class="nox-f">المصدر<select id="nox-source"><option value="">أي مصدر</option><option value="pos">الكاشير (POS)</option><option value="web">الموقع</option><option value="app">التطبيق</option></select></label>
          <label class="nox-f">موبايل العميل (اختياري)<input type="text" id="nox-mobile" dir="ltr"></label>
        </div>
        <div class="nox-sec">المحتوى</div>
        <label class="nox-chk"><input type="checkbox" id="nox-items">شيت تاني بأصناف كل طلب (الصنف، الحجم، الكمية، السعر، الإضافات)<br><span class="nox-hint">أبطأ: بيفتح تفاصيل كل طلب لوحده.</span></label>
        <label class="nox-chk"><input type="checkbox" id="nox-extra">كل الحقول التانية كمان (للتحليل)</label>
        <div class="nox-bar" id="nox-bar"><i></i></div>
        <div class="nox-log" id="nox-log"></div>
      </div>
      <div class="nox-ft">
        <span class="sp" id="nox-sum">اختار الفترة والفلاتر ودوس تحميل.</span>
        <button class="nox-btn ghost" id="nox-stop" style="display:none">وقّف</button>
        <button class="nox-btn" id="nox-go">تحميل Excel</button>
      </div>
    </div>`;
    document.body.appendChild(P);
    P.addEventListener('mousedown', (e) => { if (e.target === P && !busy) closePanel(); });
    $('#nox-close').onclick = () => { if (!busy) closePanel(); };
    P.querySelectorAll('input[name=nox-q]').forEach((i) => (i.onchange = setQuick));
    ['#nox-from', '#nox-to'].forEach((s) => $(s).addEventListener('input', () => { P.querySelector('input[name=nox-q][value=custom]').checked = true; }));
    $('#nox-go').onclick = run;
    $('#nox-stop').onclick = () => { stop = true; log('⏹ هيقف ويحمّل اللي اتجاب لحد دلوقتي…'); };
    setQuick();
    loadBranches();
  }
  function closePanel() { if (P) P.remove(); P = null; }
  const log = (t) => { if (!P) return; const L = $('#nox-log'); L.style.display = 'block'; L.textContent += t + '\n'; L.scrollTop = L.scrollHeight; };
  const prog = (p) => { if (!P) return; const b = $('#nox-bar'); b.style.display = 'block'; b.firstElementChild.style.width = Math.round(p * 100) + '%'; };
  const local = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  function setQuick() {
    const q = (P.querySelector('input[name=nox-q]:checked') || {}).value, now = new Date(), d0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    let f = null, t = null;
    if (q === 'today') { f = d0; t = new Date(d0.getTime() + 86400000 - 60000); }
    if (q === 'yesterday') { f = new Date(d0.getTime() - 86400000); t = new Date(d0.getTime() - 60000); }
    if (q === '7') { f = new Date(d0.getTime() - 6 * 86400000); t = new Date(d0.getTime() + 86400000 - 60000); }
    if (q === 'month') { f = new Date(now.getFullYear(), now.getMonth(), 1); t = new Date(d0.getTime() + 86400000 - 60000); }
    if (q === 'lastmonth') { f = new Date(now.getFullYear(), now.getMonth() - 1, 1); t = new Date(new Date(now.getFullYear(), now.getMonth(), 1).getTime() - 60000); }
    if (q === 'custom') return;
    $('#nox-from').value = f ? local(f) : ''; $('#nox-to').value = t ? local(t) : '';
  }
  async function loadBranches() {
    try {
      const r = await ax().$get('/api/v1/branch/branches');
      const list = (r && r.data) || r || [];
      if (P) $('#nox-branch').innerHTML = '<option value="">كل الفروع</option>' + list.map((b) => `<option value="${b.id}">${String(nm(b.names) || nm(b.name) || b.id).replace(/[&<>"]/g, '')}</option>`).join('');
    } catch (e) { log('ما قدرتش أجيب الفروع: ' + errMsg(e)); }
  }
  // التاريخ بيتبعت زي ما لوحة التحكم بتبعته: "YYYY-MM-DD HH:mm:ss"
  const dt = (v, end) => (v ? v.replace('T', ' ') + (v.length === 16 ? (end ? ':59' : ':00') : '') : '');

  async function run() {
    if (busy) return;
    const params = { per_page: 100 };
    const set = (k, v) => { if (v) params[k] = v; };
    set('branch_id', $('#nox-branch').value); set('order_status', $('#nox-status').value); set('order_type', $('#nox-type').value);
    set('order_source', $('#nox-source').value); set('customer_mobile', $('#nox-mobile').value.trim());
    set('created_from', dt($('#nox-from').value)); set('created_to', dt($('#nox-to').value, true));
    const url = LISTS[$('#nox-list').value], withItems = $('#nox-items').checked, withExtra = $('#nox-extra').checked;
    busy = true; stop = false; $('#nox-go').disabled = true; $('#nox-stop').style.display = ''; $('#nox-log').textContent = ''; prog(0);
    const orders = [];
    try {
      let page = 1, last = 1, total = 0;
      do {
        const r = await ax().$get(url, { params: Object.assign({ page }, params) });
        ((r && r.data) || []).forEach((o) => orders.push(o));
        last = (r.meta && r.meta.last_page) || 1; total = (r.meta && r.meta.total) || orders.length;
        $('#nox-sum').textContent = `بجيب الطلبات… ${orders.length} من ${total}`;
        prog(withItems ? (page / last) * 0.3 : page / last);
        page++;
      } while (page <= last && !stop && P);
      if (!orders.length) { log('مفيش طلبات بالفلاتر دي.'); return; }
      log(`✔ جبت ${orders.length} طلب`);

      // الأصناف: تفاصيل كل طلب (4 في نفس الوقت)
      const itemRows = [], failed = [];
      if (withItems && !stop) {
        let done = 0;
        const queue = orders.slice();
        const worker = async () => {
          while (queue.length && !stop) {
            const o = queue.shift();
            try {
              const d = await ax().$get('/api/v1/order/orders/getForOperator/' + o.id);
              const det = (d && d.data) || d || {};
              o.__det = det;
              itemsOf(det).forEach((it) => itemRows.push([o, itemRow(it)]));
            } catch (e) { failed.push(pick(o, ['order_number', 'order_code'])); }
            done++;
            if (done % 5 === 0 || done === orders.length) { $('#nox-sum').textContent = `بجيب الأصناف… ${done} من ${orders.length}`; prog(0.3 + (done / orders.length) * 0.7); }
          }
        };
        await Promise.all([worker(), worker(), worker(), worker()]);
        if (failed.length) log(`⚠ ما قدرتش أجيب أصناف ${failed.length} طلب: ${failed.slice(0, 15).join('، ')}${failed.length > 15 ? '…' : ''}`);
        if (!itemRows.length) log('⚠ مالقيتش أصناف في تفاصيل الطلبات.');
      }

      // شيت الطلبات
      const used = new Set(), mainCols = MAIN.filter(([, paths]) => orders.some((o) => { const p = paths.find((x) => pick(o, [x]) !== '' || (o.__det && pick(o.__det, [x]) !== '')); if (p) { used.add(p); return true; } return false; }));
      const src = (o) => { const x = Object.assign({}, o.__det || {}, o); delete x.__det; return x; }; // البيانات من القايمة، والناقص من التفاصيل
      let extraKeys = [];
      if (withExtra) { const ks = new Set(); orders.forEach((o) => Object.keys(flatExtra(src(o), used)).forEach((k) => ks.add(k))); extraKeys = [...ks].filter((k) => !MAIN.some(([, ps]) => ps.includes(k))); }
      const head = mainCols.map(([h]) => h).concat(extraKeys);
      const rows = [head].concat(orders.map((o) => {
        const s = src(o);
        const main = mainCols.map(([, paths, map]) => { let v = pick(s, paths); v = typeof v === 'object' ? nm(v) : v; return val(map ? map(v) : v); });
        if (!withExtra) return main;
        const ex = flatExtra(s, used);
        return main.concat(extraKeys.map((k) => (ex[k] == null ? '' : ex[k])));
      }));
      const sheets = [{ name: 'الطلبات', rows }];
      if (itemRows.length) {
        sheets.push({ name: 'الأصناف', rows: [['رقم الطلب', 'الفرع', 'وقت الطلب', 'الحالة', 'الصنف', 'الحجم', 'الكمية', 'سعر الوحدة', 'الإجمالي', 'الإضافات', 'ملاحظات']].concat(itemRows.map(([o, it]) => [num(pick(o, ['order_number', 'order_code'])), pick(o, ['branch_name']), fmtDate(pick(o, ['created_at'])), ST_AR[o.order_status] || o.order_status || '', it.name, it.size, it.qty, it.price, it.total, it.addons, it.notes])) });
        // ملخص الأصناف: الكمية والمبيعات لكل صنف
        const agg = new Map();
        itemRows.forEach(([o, it]) => { if (['canceled', 'missed', 'refunded'].includes(o.order_status)) return; const k = it.name + (it.size ? ' — ' + it.size : ''); const a = agg.get(k) || { q: 0, t: 0 }; a.q += +it.qty || 0; a.t += +it.total || (+it.price || 0) * (+it.qty || 0); agg.set(k, a); });
        sheets.push({ name: 'ملخص الأصناف', rows: [['الصنف', 'الكمية', 'المبيعات']].concat([...agg].sort((a, b) => b[1].q - a[1].q).map(([k, a]) => [k, a.q, Math.round(a.t * 100) / 100])) });
      }
      // ملخص عام
      const totalOf = (o) => +num(pick(src(o), ['total_order', 'total', 'grand_total', 'total_price', 'final_total', 'net_total', 'amount'])) || 0;
      const by = (f) => { const m = new Map(); orders.forEach((o) => { const k = f(o) || '—'; const a = m.get(k) || [0, 0]; a[0]++; a[1] += totalOf(o); m.set(k, a); }); return [...m].sort((a, b) => b[1][0] - a[1][0]); };
      const sum = [['البند', 'عدد الطلبات', 'الإجمالي']];
      const okO = orders.filter((o) => !['canceled', 'missed', 'refunded'].includes(o.order_status));
      sum.push(['كل الطلبات', orders.length, Math.round(orders.reduce((a, o) => a + totalOf(o), 0) * 100) / 100], ['من غير الملغي / الفايت / المسترجع', okO.length, Math.round(okO.reduce((a, o) => a + totalOf(o), 0) * 100) / 100], ['', '', '']);
      [['الحالة', (o) => ST_AR[o.order_status] || o.order_status], ['النوع', (o) => TYPE_AR[o.order_type] || o.order_type], ['الفرع', (o) => o.branch_name], ['المصدر', (o) => o.order_source]].forEach(([t, f]) => { sum.push(['— ' + t + ' —', '', '']); by(f).forEach(([k, a]) => sum.push([k, a[0], Math.round(a[1] * 100) / 100])); sum.push(['', '', '']); });
      sheets.push({ name: 'ملخص', rows: sum });

      const range = $('#nox-from').value ? `${$('#nox-from').value.slice(0, 10)}_${($('#nox-to').value || '').slice(0, 10)}` : 'all';
      saveBook(sheets, `nawrt-orders-${range}`);
      log(`✔ اتحمّل الملف: ${orders.length} طلب${itemRows.length ? ` · ${itemRows.length} صنف` : ''}${stop ? ' (اتوقف قبل ما يخلص)' : ''}`);
      $('#nox-sum').textContent = 'خلص ✔';
      prog(1);
    } catch (e) {
      log('✖ ' + errMsg(e));
      $('#nox-sum').textContent = 'حصل خطأ';
    } finally {
      busy = false; if (P) { $('#nox-go').disabled = false; $('#nox-stop').style.display = 'none'; }
    }
  }

  /* ---------- Boot ---------- */
  setInterval(() => { if (document.body && document.querySelector('#__nuxt')) mountFab(); }, 800);
})();

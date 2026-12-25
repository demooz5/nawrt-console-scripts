// ==UserScript==
// @name         Nawrt – إعداد المطبخ والطباعة (Kitchen Setup)
// @namespace    nawrt.tools
// @version      1.5
// @updateURL    https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-kitchen-setup.user.js
// @downloadURL  https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-kitchen-setup.user.js
// @description  إعداد محطات المطبخ وتوجيه المجموعات وربط الطابعات والاستثناءات لفرع كامل من شاشة واحدة، مع دليل تعبئة لكل خانة
// @match        https://console.kattoya.com/*
// @match        https://console.nawrt.com/*
// @grant        unsafeWindow
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';
  const W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;

  /* ───────────── API ───────────── */
  const API = {
    ax() {
      const el = W.document.querySelector('#__nuxt');
      const ax = el && el.__vue_app__ && el.__vue_app__.config.globalProperties.$axios;
      if (!ax) throw new Error('لوحة التحكم لسه ما حمّلتش، استنى ثانية وجرّب تاني');
      return ax;
    },
    get: (u, params) => API.ax().$get(u, { params }),
    post: (u, body) => API.ax().$post(u, body),
    put: (u, body) => API.ax().$put(u, body),
    branches: () => API.get('/api/v1/branch/branches'),
    branch: (id) => API.get('/api/v1/branch/branches/' + id),
    groups: (menuId) => API.get('/api/v1/menu/menu-groups', { 'filter[menu_id]': menuId, 'fields[menu_groups]': 'id,name,menu_id,parent_id,sort' }),
    items: (menuId) => API.get('/api/v1/menu/menu-items/list', { 'filter[menu_id]': menuId }),
    stations: (b) => API.get('/api/v1/order/kitchen/stations', { branch_id: b }),
    printers: (b) => API.get('/api/v1/order/printers', { branch_id: b }),
    routes: (b) => API.get('/api/v1/order/kitchen/item-routes', { branch_id: b }),
  };
  const dataOf = (r) => (r && r.data !== undefined ? r.data : r);

  /* ───────────── Constants ───────────── */
  const OT = [
    ['dinein', 'محلي'],
    ['delivery', 'توصيل'],
    ['pickup', 'استلام'],
    ['drivethru', 'ع الطاير'],
  ];
  const ALL_OT = OT.map((o) => o[0]);
  const ROLE_LABEL = { section: 'قسم مطبخ', whole_order: 'الطلب كاملًا', cashier: 'كاشير', driver_slip: 'ورقة السائق' };
  const PRESETS = [
    { ar: 'مشويات', en: 'Grill' },
    { ar: 'شاورما', en: 'Shawarma' },
    { ar: 'بار', en: 'Bar' },
    { ar: 'فرن', en: 'Oven' },
    { ar: 'حلويات', en: 'Desserts' },
    { ar: 'سلطات', en: 'Salads' },
    { ar: 'الكل', en: 'All', catch_all: true },
  ];

  /* ───────────── State ───────────── */
  const S = {
    tab: 'stations',
    branches: [],
    branchId: null,
    menuId: null,
    groups: [],
    items: {},
    stations: [], // working copies {..., _orig, _new}
    printers: [],
    discovered: [],
    routes: [], // {kind:'item'|'group', id, mode, station_ids, _orig, _new}
    loading: false,
    saving: false,
    log: [],
    groupSel: new Set(),
    rsel: new Set(), // استثناءات متحددة للحذف: 'kind:id'
    rq: '', // بحث في الاستثناءات
    imp: null, // معاينة ملف الاستثناءات {rows, name}
    exc: { kind: 'item', q: '', ids: new Set(), stations: new Set(), mode: 'replace' },
    guideOpen: true,
  };
  let tmpSeq = 1;

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nm = (o) => (o && typeof o === 'object' ? o.ar || o.en || '' : o || '');
  const slugify = (s) => String(s || '').trim().replace(/\s+/g, '-').replace(/[^A-Za-z0-9_-]/g, '');
  const clone = (o) => JSON.parse(JSON.stringify(o));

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

  async function xlsxToTsv(file) {
    const buf = new Uint8Array(await file.arrayBuffer()), dv = new DataView(buf.buffer);
    let e = buf.length - 22; while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('الملف مش Excel سليم');
    const cnt = dv.getUint16(e + 10, true); let off = dv.getUint32(e + 16, true);
    const files = {}, dec = new TextDecoder();
    for (let i = 0; i < cnt; i++) {
      const method = dv.getUint16(off + 10, true), csize = dv.getUint32(off + 20, true), nl = dv.getUint16(off + 28, true), xl = dv.getUint16(off + 30, true), cl = dv.getUint16(off + 32, true), lo = dv.getUint32(off + 42, true);
      files[dec.decode(buf.subarray(off + 46, off + 46 + nl))] = { method, csize, lo };
      off += 46 + nl + xl + cl;
    }
    const read = async (name) => {
      const f = files[name]; if (!f) return null;
      const st = f.lo + 30 + dv.getUint16(f.lo + 26, true) + dv.getUint16(f.lo + 28, true);
      const raw = buf.subarray(st, st + f.csize);
      if (f.method === 0) return dec.decode(raw);
      return await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    };
    const X = (t) => new DOMParser().parseFromString(t, 'application/xml');
    const ssx = await read('xl/sharedStrings.xml');
    const ss = ssx ? [...X(ssx).getElementsByTagName('si')].map((si) => [...si.getElementsByTagName('t')].map((t) => t.textContent).join('')) : [];
    let sheet = 'xl/worksheets/sheet1.xml';
    try {
      const wb = X(await read('xl/workbook.xml')), rel = X(await read('xl/_rels/workbook.xml.rels'));
      const rid = wb.getElementsByTagName('sheet')[0].getAttribute('r:id');
      const t = [...rel.getElementsByTagName('Relationship')].find((r) => r.getAttribute('Id') === rid).getAttribute('Target');
      sheet = t.startsWith('/') ? t.slice(1) : 'xl/' + t.replace(/^\.\//, '');
    } catch (err) { /* أول شيت */ }
    if (!files[sheet]) sheet = Object.keys(files).filter((n) => /^xl\/worksheets\/[^/]+\.xml$/.test(n)).sort()[0];
    if (!sheet) throw new Error('مالقيتش شيت جوه الملف');
    const doc = X(await read(sheet)), out = [];
    const col = (ref) => { let n = 0; for (const ch of ref.replace(/\d+/g, '')) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
    for (const r of doc.getElementsByTagName('row')) {
      const line = [];
      for (const c of r.getElementsByTagName('c')) {
        const t = c.getAttribute('t'), v = c.getElementsByTagName('v')[0];
        let val = t === 's' ? ss[+((v && v.textContent) || 0)] : t === 'inlineStr' ? [...c.getElementsByTagName('t')].map((x) => x.textContent).join('') : v ? v.textContent : '';
        line[col(c.getAttribute('r') || 'A')] = String(val == null ? '' : val).replace(/[\t\r\n]+/g, ' ');
      }
      if (line.some((x) => x && x.trim())) out.push(Array.from(line, (x) => x || '').join('\t'));
    }
    return out.join('\n');
  }
  const readSheetFile = (f) => (/\.xlsx$/i.test(f.name) ? xlsxToTsv(f) : f.text());

  /* ───────────── استيراد الاستثناءات من Excel / CSV ───────────── */
  const norm = (v) => String(v == null ? '' : v).replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim().toLowerCase();
  const IMP_COLS = {
    kind: ['النوع', 'نوع', 'منتج/مجموعه', 'type', 'kind'],
    name: ['الاسم', 'اسم', 'الصنف', 'المنتج', 'اسم المنتج', 'اسم الصنف', 'name', 'item', 'product'],
    group: ['المجموعه', 'مجموعه', 'group'],
    id: ['كود (ماتعدلوش)', 'كود', 'الكود', 'id', 'code'],
    menu: ['القائمه', 'المنيو', 'menu'],
    now: ['بيروح دلوقتي', 'المحطه الحاليه', 'للعلم (مش بيتقري)', 'للعلم'],
    stations: ['المحطات', 'المحطه', 'محطات', 'محطه', 'الاقسام', 'stations', 'station'],
    mode: ['الطريقه', 'طريقه', 'نوع الاستثناء', 'فقط/ايضا', 'mode'],
  };
  function parseTable(text) {
    text = String(text || '').replace(/^\ufeff/, '');
    const first = text.split(/\r?\n/).find((l) => l.trim()) || '';
    if (!first) return [];
    const sep = first.includes('\t') ? '\t' : first.includes(',') ? ',' : first.includes(';') ? ';' : '\t';
    const rows = []; let row = [], c = '', q = false;
    const endCell = () => { row.push(c.replace(/\s+/g, ' ').trim()); c = ''; };
    const endRow = () => { endCell(); if (row.some((v) => v)) rows.push(row); row = []; };
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) { if (ch === '"' && text[i + 1] === '"') { c += '"'; i++; } else if (ch === '"') q = false; else c += ch; }
      else if (ch === '"' && !c.trim()) q = true;
      else if (ch === sep) endCell();
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; endRow(); }
      else c += ch;
    }
    endRow();
    return rows;
  }
  function buildImport(text, fileName) {
    const rows = parseTable(text);
    if (!rows.length) return { name: fileName, rows: [] };
    const keyOf = (h) => { const n = norm(h); return Object.keys(IMP_COLS).find((k) => IMP_COLS[k].includes(n)); };
    let order = ['kind', 'name', 'stations', 'mode'];
    if (rows[0].some((h) => keyOf(h))) order = rows.shift().map(keyOf);
    if (!order.includes('name')) { const i = order.findIndex((k) => !k); if (i >= 0) order[i] = 'name'; }
    const itemsByName = new Map(); Object.entries(S.items).forEach(([id, n]) => { const k = norm(n); itemsByName.set(k, (itemsByName.get(k) || []).concat(id)); });
    const groupsByName = new Map(); S.groups.forEach((g) => [groupLabel(g), nm(g.names) || g.name].forEach((n) => { const k = norm(n); if (k && !(groupsByName.get(k) || []).includes(g.id)) groupsByName.set(k, (groupsByName.get(k) || []).concat(g.id)); }));
    const stByName = new Map(); S.stations.forEach((st) => [st.name && st.name.ar, st.name && st.name.en, st.slug].forEach((n) => n && stByName.set(norm(n), st.id)));
    const out = []; let skipped = 0;
    rows.forEach((r, ri) => {
      const o = {}; order.forEach((k, i) => { if (k) o[k] = r[i] || ''; });
      if (!o.name) return;
      if (!String(o.stations || '').trim()) { skipped++; return; } // من غير محطات = مش عاوز استثناء للصف ده
      const res = { line: ri + 2, raw: o, kind: null, id: null, mode: 'replace', station_ids: [], st: 'ok', why: '' };
      const kn = norm(o.kind);
      const wantGroup = /مجموع|group|قسم/.test(kn), wantItem = /منتج|صنف|item|product/.test(kn);
      const k = norm(o.name), code = String(o.id || '').trim();
      let iHits = itemsByName.get(k) || [], gHits = groupsByName.get(k) || [];
      // الكود بيحسم (فيه أصناف كتير بنفس الاسم)
      if (code && S.items[code]) iHits = [code];
      else if (code && S.groups.some((g) => g.id === code)) gHits = [code];
      if (wantGroup || (!wantItem && !iHits.length && gHits.length)) { res.kind = 'group'; if (gHits.length === 1) res.id = gHits[0]; }
      else { res.kind = 'item'; if (iHits.length === 1) res.id = iHits[0]; }
      const hits = res.kind === 'group' ? gHits : iHits;
      if (!res.id) { res.st = 'bad'; res.why = hits.length > 1 ? `فيه ${hits.length} ${res.kind === 'group' ? 'مجموعات' : 'أصناف'} بنفس الاسم` : `مالقيتش ${res.kind === 'group' ? 'مجموعة' : 'صنف'} بالاسم ده`; }
      const mn = norm(o.mode);
      res.mode = /ايضا|اضافه|add|also/.test(mn) ? 'add' : 'replace';
      const names = String(o.stations || '').split(/[,،|;\/+\n]+/).map((x) => x.trim()).filter(Boolean);
      const miss = [];
      names.forEach((n) => { const id = stByName.get(norm(n)); if (id) { if (!res.station_ids.includes(id)) res.station_ids.push(id); } else miss.push(n); });
      if (res.st === 'ok' && miss.length) { res.st = 'bad'; res.why = 'محطة مش موجودة: ' + miss.join('، '); }

      if (res.st === 'ok') {
        const ex = S.routes.find((x) => x.kind === res.kind && x.id === res.id);
        const same = ex && ex.mode === res.mode && ex.station_ids.slice().sort().join() === res.station_ids.slice().sort().join();
        res.st = !ex ? 'new' : same ? 'same' : 'upd';
        res.why = !ex ? 'استثناء جديد' : same ? 'زي ما هو' : 'هيتعدّل: ' + (ex.mode === 'add' ? 'أيضًا' : 'فقط') + ' ← ' + ex.station_ids.map(stName).join('، ');
      }
      out.push(res);
    });
    // نفس الصنف مكرر في الشيت: الأخير هو اللي بيتحسب
    const seen = new Map(); out.forEach((r, i) => { if (r.id) { if (seen.has(r.kind + r.id)) { const p = out[seen.get(r.kind + r.id)]; p.st = 'bad'; p.why = 'متكرر في الشيت — اتاخد السطر ' + r.line; } seen.set(r.kind + r.id, i); } });
    return { name: fileName, rows: out, skipped };
  }
  function applyImport() {
    if (!S.imp) return;
    let n = 0;
    S.imp.rows.filter((r) => r.st === 'new' || r.st === 'upd').forEach((r) => {
      const ex = S.routes.find((x) => x.kind === r.kind && x.id === r.id);
      if (ex) { ex.mode = r.mode; ex.station_ids = r.station_ids.slice(); }
      else S.routes.push({ kind: r.kind, id: r.id, mode: r.mode, station_ids: r.station_ids.slice(), _new: true });
      n++;
    });
    S.imp = null;
    toast(`اتضاف ${n} استثناء للقائمة — دوس «حفظ الكل» عشان يتحفظوا`);
    render();
  }
  async function downloadTemplate() {
    const brName = (S.branches.find((b) => b.id === S.branchId) || {}).name || 'branch';
    // نفس شكل الفورم القديم: النوع · الاسم · المجموعة · القائمة · بيروح دلوقتي · المحطات · الطريقة · كود
    let itemGroup = {};
    try {
      const bm = await API.get('/api/v1/menu/frontend/branch-menu', { viewHidden: 1, menu_id: S.menuId, branch_id: S.branchId });
      ((bm && bm.data && bm.data.groups) || []).forEach((g) => (g.items || []).forEach((it) => (itemGroup[it.id] = it.group_id || g.id)));
    } catch (e) { /* من غير المجموعة */ }
    const gName = (gid) => { const g = S.groups.find((x) => x.id === gid); return g ? groupLabel(g) : ''; };
    const menuName = 'Menu';
    const routeOf = new Map(S.routes.map((r) => [r.kind + ':' + r.id, r]));
    const nowOf = (kind, id) => { const r = routeOf.get(kind + ':' + id); if (r) return (r.mode === 'add' ? [(groupStation(kind === 'group' ? id : itemGroup[id]) || {}).name].map(nm).concat(r.station_ids.map(stName)) : r.station_ids.map(stName)).filter(Boolean).join('، '); const st = groupStation(kind === 'group' ? id : itemGroup[id]) || S.stations.find((x) => x.catch_all); return st ? nm(st.name) : ''; };
    const row = (kind, id, name) => { const r = routeOf.get(kind + ':' + id); return [kind === 'group' ? 'مجموعة' : 'منتج', name, kind === 'group' ? gName((S.groups.find((g) => g.id === id) || {}).parent_id) : gName(itemGroup[id]), menuName, nowOf(kind, id), r ? r.station_ids.map(stName).join('، ') : '', r ? (r.mode === 'add' ? 'أيضًا' : 'فقط') : '', id]; };
    const ex = S.routes.map((r) => row(r.kind, r.id, routeName(r)));
    const rest = S.groups.filter((g) => !routeOf.has('group:' + g.id)).map((g) => row('group', g.id, groupLabel(g)))
      .concat(Object.entries(S.items).filter(([id]) => !routeOf.has('item:' + id)).map(([id, n]) => row('item', id, n)))
      .sort((a, b) => String(a[1]).localeCompare(String(b[1]), 'ar'));

    saveBook([
      { name: 'الاستثناءات', rows: [['النوع', 'الاسم', 'المجموعة', 'القائمة', 'بيروح دلوقتي', 'المحطات', 'الطريقة', 'كود (ماتعدلوش)']].concat(ex, rest) },
      { name: 'المحطات', rows: [['المحطة (اكتبها كده في عمود المحطات)', 'English', 'شاملة']].concat(S.stations.map((st) => [st.name.ar || '', st.name.en || '', st.catch_all ? 'نعم' : ''])) },
      { name: 'المنتجات', rows: [['اسم المنتج']].concat(Object.values(S.items).sort((a, b) => String(a).localeCompare(String(b), 'ar')).map((n) => [n])) },
      { name: 'المجموعات', rows: [['اسم المجموعة', 'المحطة الحالية']].concat(S.groups.map((g) => { const st = groupStation(g.id); return [groupLabel(g), st ? nm(st.name) : '']; })) },
      { name: 'طريقة الملء', rows: [['العمود', 'تكتب فيه إيه'], ['النوع', 'منتج أو مجموعة (لو فاضي: بيدوّر في المنتجات الأول)'], ['الاسم', 'اسم المنتج أو المجموعة زي ما هو في المنيو (شوف شيت المنتجات/المجموعات)'], ['المحطات', 'اسم محطة أو أكتر مفصولين بفاصلة: جريل، بار'], ['كود (ماتعدلوش)', 'بيحدد الصنف بالظبط لو فيه أكتر من صنف بنفس الاسم — سيبه زي ما هو'], ['بيروح دلوقتي', 'للعلم بس — مش بيتقري'], ['الطريقة', 'فقط = يروح للمحطات دي بس · أيضًا = يروح لمحطة مجموعته وكمان المحطات دي (فاضي = فقط)'], ['ملحوظة', 'الشيت فيه كل المنتجات والمجموعات. اكتب المحطات قدام اللي عاوز تعمله استثناء بس — الصف اللي المحطات بتاعته فاضية بيتخطّى. فلتر/امسح الصفوف براحتك. حذف صف مش بيمسح استثناء موجود.']] },
    ], 'kitchen-exceptions-' + brName);
  }
  async function readImportFile(f) {
    if (!f) return;
    if (/\.xls$/i.test(f.name)) return toast('صيغة .xls القديمة مش مدعومة — احفظه .xlsx أو CSV', true);
    try { const text = await readSheetFile(f); S.imp = buildImport(text, f.name); if (!S.imp.rows.length && !S.imp.skipped) toast('الملف فاضي أو مالقيتش عمود الاسم', true); render(); }
    catch (e) { toast('مقدرتش أقرا الملف: ' + e.message, true); }
  }
  function impCard() {
    const I = S.imp;
    const head = `<div class="nk-card" data-a="imp-drop">
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <b style="flex:1">من Excel أو CSV</b>
        <button class="nk-btn ghost sm" data-a="imp-tpl">⬇ نزّل تمبلت (كل المنتجات والمجموعات)</button>
        <button class="nk-btn sm" data-a="imp-pick">ارفع ملف</button>
      </div>
      <div class="nk-muted" style="margin-top:6px">اسحب الملف هنا أو ارفعه. الأعمدة: <b>النوع · الاسم · المحطات · الطريقة</b>. اكتب المحطات قدام اللي عاوزه بس (الفاضي بيتخطّى). بعد المعاينة الاستثناءات بتتضاف للقائمة وتتحفظ بـ«حفظ الكل».</div>`;
    if (!I) return head + '</div>';
    const c = (st) => I.rows.filter((r) => r.st === st).length;
    const lbl = { new: ['جديد', ''], upd: ['تعديل', ''], same: ['زي ما هو', ''], bad: ['مش هيتضاف', 'red'] };
    return head + `<div style="margin-top:10px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <span class="nk-tag">${esc(I.name)}</span>${I.skipped ? `<span class="nk-tag">من غير محطات (اتخطّى) ${I.skipped}</span>` : ''}<span class="nk-tag">جديد ${c('new')}</span><span class="nk-tag">تعديل ${c('upd')}</span><span class="nk-tag">زي ما هو ${c('same')}</span><span class="nk-tag ${c('bad') ? 'red' : ''}">مشاكل ${c('bad')}</span>
        <span style="flex:1"></span>
        <button class="nk-btn sm" data-a="imp-apply" ${c('new') + c('upd') ? '' : 'disabled'}>ضيف للقائمة (${c('new') + c('upd')})</button>
        <button class="nk-btn ghost sm" data-a="imp-cancel">إلغاء</button>
      </div>
      ${!I.rows.length ? `<div class="nk-empty" style="padding:18px">مفيش ولا صف فيه محطات. اكتب اسم المحطة في عمود «المحطات» قدام الأصناف أو المجموعات اللي عاوز تعملها استثناء، وارفع الملف تاني.</div>` : `<div class="nk-list" style="margin-top:8px;max-height:240px"><table class="nk-grid" style="border:0"><thead><tr><th>سطر</th><th>الاسم</th><th>النوع</th><th>المحطات</th><th>الطريقة</th><th>النتيجة</th></tr></thead><tbody>${I.rows.map((r) => `<tr><td>${r.line}</td><td style="text-align:right">${esc(r.raw.name)}</td><td>${r.kind === 'group' ? 'مجموعة' : 'منتج'}</td><td>${esc(r.station_ids.map(stName).join('، ') || r.raw.stations || '')}</td><td>${r.mode === 'add' ? 'أيضًا' : 'فقط'}</td><td><span class="nk-tag ${lbl[r.st][1]}">${lbl[r.st][0]}</span> <span class="nk-muted">${esc(r.why)}</span></td></tr>`).join('')}</tbody></table></div>`}
    </div>`;
  }

  /* ───────────── Body builders (match the console's own payloads) ───────────── */
  const stationBody = (s) => ({
    branch_id: S.branchId,
    name: { en: s.name.en || '', ar: s.name.ar || '' },
    slug: s.slug || slugify(s.name.en),
    sort: Number(s.sort) || 0,
    completion_mode: s.completion_mode || 'item',
    auto_confirm_section: !!s.auto_confirm_section,
    catch_all: !!s.catch_all,
    load_threshold_orders: Number(s.load_threshold_orders) || 8,
    load_threshold_minutes: Number(s.load_threshold_minutes) || 20,
    is_active: s.is_active !== false,
    uses_screen: !!s.uses_screen,
    menu_group_ids: [...(s.menu_group_ids || [])],
  });
  const printerBody = (p, idMap) => {
    const stations = (p.stations || []).map((x) => ({ station_id: idMap[x.station_id] || x.station_id, order_types: x.order_types && x.order_types.length ? x.order_types : ALL_OT.slice() }));
    let roles = (p.roles || []).filter((r) => r !== 'section');
    if (stations.length) roles = ['section', ...roles];
    return {
      branch_id: S.branchId,
      name: { en: p.name.en || p.name.ar || '', ar: p.name.ar || p.name.en || '' },
      paper_mm: p.paper_mm || 80,
      is_active: p.is_active !== false,
      roles,
      order_types: p.order_types == null ? null : p.order_types,
      is_default_whole_order: !!p.is_default_whole_order,
      whole_order_section_ids: p.whole_order_section_ids == null ? null : p.whole_order_section_ids,
      whole_order_title: p.whole_order_title == null ? null : p.whole_order_title,
      is_default_cashier: !!p.is_default_cashier,
      stations,
      device_ids: p.device_ids || [],
      drawer: !!p.drawer,
      whole_order_own_orders: !!p.whole_order_own_orders,
      discovered_printer_id: p.discovered_printer_id || null,
    };
  };
  const routeBody = (r, idMap) => {
    const b = { branch_id: S.branchId, mode: r.mode, station_ids: r.station_ids.map((i) => idMap[i] || i) };
    if (r.kind === 'group') b.kind = 'group';
    return b;
  };

  /* ───────────── Load ───────────── */
  async function loadBranches() {
    const r = dataOf(await API.branches());
    S.branches = (Array.isArray(r) ? r : []).map((b) => ({ id: b.id, name: nm(b.names) || b.name, menu_id: b.menu_id }));
    const m = location.pathname.match(/\/branches\/([0-9a-f-]{36})/);
    const fromUrl = m && S.branches.find((b) => b.id === m[1]);
    if (!S.branchId) S.branchId = fromUrl ? fromUrl.id : S.branches[0] && S.branches[0].id;
  }
  async function loadBranch() {
    S.loading = true; S.log = []; render();
    try {
      const b = S.branches.find((x) => x.id === S.branchId);
      S.menuId = b && b.menu_id;
      if (!S.menuId) S.menuId = dataOf(await API.branch(S.branchId)).menu_id;
      const [g, it, st, pr, rt] = await Promise.all([API.groups(S.menuId), API.items(S.menuId), API.stations(S.branchId), API.printers(S.branchId), API.routes(S.branchId)]);
      S.groups = dataOf(g) || [];
      S.items = dataOf(it) || {};
      S.stations = (dataOf(st) || []).sort((a, b) => (a.sort || 0) - (b.sort || 0)).map((s) => ({ ...clone(s), _orig: JSON.stringify(stationBodyRaw(s)) }));
      S.printers = (dataOf(pr) || []).map((p) => ({ ...clone(p), _orig: JSON.stringify(printerCmp(p)) }));
      S.discovered = ((pr.meta && pr.meta.discovered) || []).filter((d) => !d.printer_id && !d.not_printer);
      const routes = [];
      (rt.data || []).forEach((r) => routes.push({ kind: 'item', id: r.menu_item_id, mode: r.mode, station_ids: r.station_ids.slice() }));
      (rt.groups || []).forEach((r) => routes.push({ kind: 'group', id: r.menu_group_id || r.id, mode: r.mode, station_ids: (r.station_ids || []).slice() }));
      S.routes = routes.map((r) => ({ ...r, _orig: JSON.stringify([r.mode, r.station_ids]) }));
      S.groupSel = new Set(); S.rsel = new Set(); S.imp = null;
    } catch (e) {
      toast('خطأ في التحميل: ' + errMsg(e), true);
    }
    S.loading = false; render();
  }
  const stationBodyRaw = (s) => { const b = stationBody(s); return b; };
  const printerCmp = (p) => ({ roles: (p.roles || []).slice().sort(), stations: (p.stations || []).map((x) => [x.station_id, (x.order_types || ALL_OT).slice().sort()]).sort() });
  const errMsg = (e) => (e && e.response && e.response.data && (e.response.data.message || JSON.stringify(e.response.data.errors || ''))) || (e && e.message) || String(e);

  /* ───────────── Derived ───────────── */
  const stName = (id) => { const s = S.stations.find((x) => x.id === id); return s ? nm(s.name) || s.slug : '؟'; };
  const groupStation = (gid) => S.stations.find((s) => (s.menu_group_ids || []).includes(gid));
  const printersOf = (sid) => S.printers.filter((p) => (p.stations || []).some((x) => x.station_id === sid));
  const groupLabel = (g) => { const parent = g.parent_id && S.groups.find((x) => x.id === g.parent_id); return (parent ? nm(parent.names) || parent.name + ' › ' : '') + (nm(g.names) || g.name); };
  const isStationDirty = (s) => s._new || JSON.stringify(stationBodyRaw(s)) !== s._orig;
  const isPrinterDirty = (p) => p._new || JSON.stringify(printerCmp(p)) !== p._orig;
  const isRouteDirty = (r) => r._new || JSON.stringify([r.mode, r.station_ids]) !== r._orig;

  function warnings() {
    const w = [];
    const active = S.stations.filter((s) => s.is_active !== false);
    const catchAll = active.filter((s) => s.catch_all);
    if (!active.length) w.push('مافيش ولا محطة في الفرع ده.');
    if (catchAll.length === 0 && active.length) w.push('مافيش محطة شاملة: أي مجموعة مش متوجّهة مش هتظهر في أي مطبخ.');
    if (catchAll.length > 1) w.push('في أكتر من محطة شاملة (' + catchAll.map((s) => nm(s.name)).join('، ') + '). خلّيها واحدة بس.');
    active.forEach((s) => { if (!s.uses_screen && !printersOf(s.id).length) w.push('محطة «' + nm(s.name) + '» مالهاش شاشة ولا طابعة: محدش هيشوف أصنافها.'); });
    if (!catchAll.length) { const un = S.groups.filter((g) => !groupStation(g.id)); if (un.length) w.push(un.length + ' مجموعة مش متوجّهة لأي محطة.'); }
    const seen = {};
    S.printers.forEach((p) => { const k = p.live_address || p.address; if (k && p.connection !== 'usb') { if (seen[k]) w.push('طابعتين على نفس العنوان ' + k + ': «' + nm(p.name) + '» و«' + seen[k] + '».'); else seen[k] = nm(p.name); } });
    return w;
  }

  /* ───────────── UI shell ───────────── */
  const CSS = `
  @import url('https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&display=swap');
  .nk-fab{position:fixed;left:16px;bottom:304px;z-index:99998;width:46px;height:46px;border-radius:50%;background:#b42025;color:#fff;border:0;display:flex;align-items:center;justify-content:center;cursor:pointer;box-shadow:0 4px 14px rgba(180,32,37,.35)}
  .nk-fab:hover{background:#8f181c}
  .nk-back{position:fixed;inset:0;background:rgba(20,20,30,.55);z-index:99999;display:flex;align-items:center;justify-content:center}
  .nk{font-family:'IBM Plex Sans Arabic',sans-serif;direction:rtl;color:#2f3349;background:#fff;width:min(1180px,96vw);height:min(860px,92vh);border-radius:12px;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,.25)}
  .nk *{box-sizing:border-box;font-family:inherit}
  .nk-hd{display:flex;align-items:center;gap:12px;padding:16px 20px;border-bottom:1px solid #eae8ed}
  .nk-hd h2{margin:0;font-size:18px;font-weight:700;flex:1}
  .nk-x{border:0;background:#f4f3f6;width:34px;height:34px;border-radius:8px;cursor:pointer;font-size:18px;color:#2f3349}
  .nk select,.nk input[type=text],.nk input[type=number]{border:1px solid #eae8ed;border-radius:8px;padding:8px 10px;font-size:14px;color:#2f3349;background:#fff;min-width:0}
  .nk select:focus,.nk input:focus{outline:2px solid rgba(180,32,37,.25);border-color:#b42025}
  .nk-tabs{display:flex;gap:6px;padding:10px 20px;border-bottom:1px solid #eae8ed;flex-wrap:wrap}
  .nk-tab{border:1px solid #eae8ed;background:#fff;border-radius:999px;padding:7px 14px;font-size:14px;cursor:pointer;color:#2f3349;display:flex;gap:6px;align-items:center}
  .nk-tab.on{background:#b42025;color:#fff;border-color:#b42025}
  .nk-tab .n{background:rgba(0,0,0,.08);border-radius:999px;padding:0 7px;font-size:12px}
  .nk-tab.on .n{background:rgba(255,255,255,.25)}
  .nk-body{flex:1;overflow:auto;padding:18px 20px;background:#fafafb}
  .nk-ft{display:flex;gap:10px;align-items:center;padding:12px 20px;border-top:1px solid #eae8ed;background:#fff}
  .nk-ft .sp{flex:1;font-size:13px;color:#6d6b77}
  .nk-btn{border:0;border-radius:8px;padding:9px 16px;font-size:14px;font-weight:600;cursor:pointer;background:#b42025;color:#fff}
  .nk-btn:hover{background:#8f181c}.nk-btn:disabled{opacity:.5;cursor:default}
  .nk-btn.ghost{background:#fff;color:#2f3349;border:1px solid #eae8ed}.nk-btn.ghost:hover{background:#f4f3f6}
  .nk-btn.sm{padding:5px 10px;font-size:13px;font-weight:500}
  .nk-card{background:#fff;border:1px solid #eae8ed;border-radius:12px;padding:14px;margin-bottom:12px}
  .nk-card.dirty{border-color:#b42025;box-shadow:0 0 0 1px #b42025 inset}
  .nk-row{display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end}
  .nk-f{display:flex;flex-direction:column;gap:4px;font-size:12px;color:#6d6b77;flex:1;min-width:140px}
  .nk-f.s{flex:0 0 120px;min-width:100px}
  .nk-chk{display:flex;gap:6px;align-items:center;font-size:13px;cursor:pointer;color:#2f3349}
  .nk-chip{display:inline-flex;align-items:center;gap:6px;border:1px solid #eae8ed;border-radius:999px;padding:5px 12px;font-size:13px;cursor:pointer;background:#fff;color:#2f3349;user-select:none;margin:3px}
  .nk-chip.on{background:#b42025;border-color:#b42025;color:#fff}
  .nk-chip.mut{background:#f4f3f6;cursor:default}
  .nk-guide{background:#fff6f6;border:1px solid #f2d3d4;border-radius:12px;padding:12px 14px;margin-bottom:14px;font-size:13px;line-height:1.8}
  .nk-guide b{color:#b42025}
  .nk-guide summary{cursor:pointer;font-weight:700;color:#b42025;font-size:14px}
  .nk-guide table{border-collapse:collapse;width:100%;margin-top:8px}
  .nk-guide td{border-top:1px solid #f2d3d4;padding:6px 8px;vertical-align:top}
  .nk-guide td:first-child{font-weight:600;white-space:nowrap;width:190px}
  .nk-warn{background:#fff8e6;border:1px solid #f5dfa3;border-radius:12px;padding:10px 14px;margin-bottom:12px;font-size:13px;line-height:1.9}
  .nk-grid{width:100%;border-collapse:separate;border-spacing:0;background:#fff;border:1px solid #eae8ed;border-radius:12px;overflow:hidden;font-size:13px}
  .nk-grid th{position:sticky;top:-18px;background:#f4f3f6;padding:8px;font-weight:600;z-index:1}
  .nk-grid td{border-top:1px solid #eae8ed;padding:6px 8px;text-align:center}
  .nk-grid td:first-child,.nk-grid th:first-child{text-align:right}
  .nk-grid tr.sel td{background:#fff6f6}
  .nk-dot{width:18px;height:18px;border-radius:50%;border:2px solid #d6d4db;display:inline-block;cursor:pointer;vertical-align:middle}
  .nk-dot.on{border-color:#b42025;background:radial-gradient(#b42025 45%,#fff 50%)}
  .nk-muted{color:#6d6b77;font-size:12px}
  .nk-tag{display:inline-block;background:#f4f3f6;border-radius:6px;padding:1px 8px;font-size:12px;margin-inline-start:6px}
  .nk-tag.red{background:#fde8e8;color:#b42025}
  .nk-list{max-height:260px;overflow:auto;border:1px solid #eae8ed;border-radius:8px;background:#fff;padding:6px}
  .nk-log div{font-size:13px;padding:3px 0}
  .nk-ok{color:#1f8a4c}.nk-bad{color:#b42025}
  .nk-toast{position:fixed;bottom:24px;left:50%;transform:translateX(-50%);background:#2f3349;color:#fff;padding:10px 18px;border-radius:8px;z-index:100000;font-family:'IBM Plex Sans Arabic',sans-serif;font-size:14px;direction:rtl}
  .nk-toast.bad{background:#b42025}
  .nk-empty{text-align:center;color:#6d6b77;padding:40px}
  `;
  const ICON = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 17v4h10v-4"/><path d="M7 13h.01"/></svg>';

  let root = null;
  function toast(msg, bad) {
    const t = document.createElement('div'); t.className = 'nk-toast' + (bad ? ' bad' : ''); t.textContent = msg;
    document.body.appendChild(t); setTimeout(() => t.remove(), 3500);
  }
  function mount() {
    if (document.getElementById('nk-style')) return;
    const st = document.createElement('style'); st.id = 'nk-style'; st.textContent = CSS; document.head.appendChild(st);
    const fab = document.createElement('button'); fab.className = 'nk-fab'; fab.title = 'إعداد المطبخ والطباعة'; fab.innerHTML = ICON;
    fab.onclick = open; document.body.appendChild(fab);
  }
  async function open() {
    if (root) return;
    root = document.createElement('div'); root.className = 'nk-back';
    root.addEventListener('mousedown', (e) => { if (e.target === root) close(); });
    document.body.appendChild(root);
    render();
    try { if (!S.branches.length) await loadBranches(); await loadBranch(); } catch (e) { toast(errMsg(e), true); }
  }
  function close() {
    if (S.saving) return;
    const dirty = S.stations.some(isStationDirty) || S.printers.some(isPrinterDirty) || S.routes.some(isRouteDirty);
    if (dirty && !W.confirm('في تعديلات ما اتحفظتش. تقفل برضه؟')) return;
    root.remove(); root = null;
  }

  /* ───────────── Render ───────────── */
  function counts() {
    return {
      stations: S.stations.filter(isStationDirty).length,
      printers: S.printers.filter(isPrinterDirty).length,
      routes: S.routes.filter(isRouteDirty).length,
    };
  }
  function render() {
    if (!root) return;
    const c = counts(); const total = c.stations + c.printers + c.routes;
    const tabs = [
      ['stations', '١. المحطات', S.stations.length],
      ['routing', '٢. توجيه المجموعات', S.groups.length],
      ['printers', '٣. الطابعات', S.printers.length],
      ['exceptions', '٤. الاستثناءات', S.routes.length],
      ['review', '٥. مراجعة وحفظ', total],
    ];
    root.innerHTML = `
    <div class="nk">
      <div class="nk-hd">
        <h2>إعداد المطبخ والطباعة</h2>
        <label class="nk-muted">الفرع</label>
        <select data-a="branch">${S.branches.map((b) => `<option value="${b.id}" ${b.id === S.branchId ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select>
        <button class="nk-btn ghost sm" data-a="reload">تحديث</button>
        <button class="nk-x" data-a="close">×</button>
      </div>
      <div class="nk-tabs">${tabs.map(([k, l, n]) => `<button class="nk-tab ${S.tab === k ? 'on' : ''}" data-a="tab" data-v="${k}">${l}<span class="n">${n}</span></button>`).join('')}</div>
      <div class="nk-body">${S.loading ? '<div class="nk-empty">جاري التحميل…</div>' : body()}</div>
      <div class="nk-ft">
        <span class="sp">${total ? `تعديلات لسه ما اتحفظتش: ${c.stations} محطة · ${c.routes} استثناء · ${c.printers} طابعة` : 'مافيش تعديلات'}</span>
        <button class="nk-btn ghost" data-a="tab" data-v="review">مراجعة</button>
        <button class="nk-btn" data-a="save" ${!total || S.saving ? 'disabled' : ''}>${S.saving ? 'جاري الحفظ…' : 'حفظ الكل'}</button>
      </div>
    </div>`;
  }
  function updateFooter() {
    if (!root) return;
    const c = counts(); const total = c.stations + c.printers + c.routes;
    const sp = root.querySelector('.nk-ft .sp'); if (sp) sp.textContent = total ? `تعديلات لسه ما اتحفظتش: ${c.stations} محطة · ${c.routes} استثناء · ${c.printers} طابعة` : 'مافيش تعديلات';
    const b = root.querySelector('[data-a=save]'); if (b) b.disabled = !total || S.saving;
  }
  function body() {
    if (S.tab === 'stations') return tabStations();
    if (S.tab === 'routing') return tabRouting();
    if (S.tab === 'printers') return tabPrinters();
    if (S.tab === 'exceptions') return tabExceptions();
    return tabReview();
  }
  const guide = (title, rows, extra) => `<details class="nk-guide" ${S.guideOpen ? 'open' : ''} data-a="guide"><summary>${title}</summary><table>${rows.map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join('')}</table>${extra || ''}</details>`;

  /* Tab 1: Stations */
  function tabStations() {
    const g = guide('إزاي تتعبى المحطة', [
      ['الاسم (عربي / إنجليزي)', 'اسم المكان اللي بيجهّز في المطبخ. مثال: <b>مشويات / Grill</b>. ده اللي بيظهر على التذكرة وعلى شاشة المطبخ.'],
      ['Slug', 'كود إنجليزي من غير مسافات. بيتعبى لوحده من الاسم الإنجليزي. مثال: <b>Grill</b>.'],
      ['ترتيب العرض', 'رقم ترتيب المحطة في القوايم (0 الأول).'],
      ['وضع الإنجاز', '<b>صنف</b>: كل صنف يتبدأ ويخلص لوحده (الأشهر). <b>قسم</b>: المحطة كلها تخلص الطلب مرة واحدة.'],
      ['شاملة', 'بتستقبل أي مجموعة مش متوجّهة لمحطة. <b>لازم محطة واحدة بس</b> تبقى شاملة، وماينفعش تسيبها من غير طابعة أو شاشة.'],
      ['لها شاشة مطبخ', 'شغّلها لو المحطة دي عليها شاشة KDS. لو مقفولة، أصنافها بتروح للطابعة بس.'],
      ['اعتبر الطلب جاهز من غير تأكيد الكاشير', 'لما المحطة تخلص، الطلب يبقى «جاهز» على طول من غير ما الكاشير يأكد.'],
      ['الضغط: أصفر فوق / أحمر فوق', 'عدد الطلبات المفتوحة اللي بعده المحطة تتلوّن أصفر (افتراضي 8)، وعدد الدقايق اللي بعده تتلوّن أحمر (افتراضي 20).'],
      ['نشط', 'لو اتقفلت، المحطة مش بتستقبل أصناف.'],
    ], '<div class="nk-muted" style="margin-top:6px">ابدأ بالقوالب الجاهزة تحت، وبعدها روح لـ«توجيه المجموعات» تحدد كل مجموعة تروح فين.</div>');
    const presets = `<div class="nk-card"><div style="font-weight:600;margin-bottom:6px">قوالب جاهزة: اضغط على محطة عشان تضيفها</div>${PRESETS.map((p, i) => `<span class="nk-chip" data-a="preset" data-v="${i}">+ ${p.ar} / ${p.en}${p.catch_all ? ' (شاملة)' : ''}</span>`).join('')}<span class="nk-chip" data-a="preset" data-v="-1">+ محطة فاضية</span></div>`;
    const cards = S.stations.map((s, i) => {
      const prs = printersOf(s.id);
      return `<div class="nk-card ${isStationDirty(s) ? 'dirty' : ''}">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px">
          <b style="font-size:15px">${esc(nm(s.name) || 'محطة جديدة')}</b>
          ${s._new ? '<span class="nk-tag red">جديدة</span>' : ''}${s.catch_all ? '<span class="nk-tag red">شاملة</span>' : ''}
          <span class="nk-tag">${(s.menu_group_ids || []).length} مجموعة</span>
          <span class="nk-tag ${!prs.length && !s.uses_screen ? 'red' : ''}">${prs.length ? 'الطابعات: ' + esc(prs.map((p) => nm(p.name)).join('، ')) : s.uses_screen ? 'شاشة بس' : 'بدون طابعة ولا شاشة'}</span>
          <span style="flex:1"></span>
          ${s._new ? `<button class="nk-btn ghost sm" data-a="st-del" data-i="${i}">شيل</button>` : ''}
        </div>
        <div class="nk-row">
          <label class="nk-f">الاسم (عربي)<input type="text" data-a="st" data-i="${i}" data-k="name.ar" value="${esc(s.name.ar)}" placeholder="مثال: مشويات"></label>
          <label class="nk-f">الاسم (إنجليزي)<input type="text" data-a="st" data-i="${i}" data-k="name.en" value="${esc(s.name.en)}" placeholder="Grill"></label>
          <label class="nk-f">Slug<input type="text" data-a="st" data-i="${i}" data-k="slug" value="${esc(s.slug)}" placeholder="من الاسم"></label>
          <label class="nk-f s">ترتيب العرض<input type="number" data-a="st" data-i="${i}" data-k="sort" value="${esc(s.sort)}"></label>
          <label class="nk-f s">وضع الإنجاز<select data-a="st" data-i="${i}" data-k="completion_mode"><option value="item" ${s.completion_mode !== 'section' ? 'selected' : ''}>صنف</option><option value="section" ${s.completion_mode === 'section' ? 'selected' : ''}>قسم</option></select></label>
          <label class="nk-f s">أصفر فوق (طلبات)<input type="number" data-a="st" data-i="${i}" data-k="load_threshold_orders" value="${esc(s.load_threshold_orders)}"></label>
          <label class="nk-f s">أحمر فوق (دقايق)<input type="number" data-a="st" data-i="${i}" data-k="load_threshold_minutes" value="${esc(s.load_threshold_minutes)}"></label>
        </div>
        <div class="nk-row" style="margin-top:10px;gap:18px">
          <label class="nk-chk"><input type="checkbox" data-a="st" data-i="${i}" data-k="catch_all" ${s.catch_all ? 'checked' : ''}>شاملة</label>
          <label class="nk-chk"><input type="checkbox" data-a="st" data-i="${i}" data-k="uses_screen" ${s.uses_screen ? 'checked' : ''}>لها شاشة مطبخ</label>
          <label class="nk-chk"><input type="checkbox" data-a="st" data-i="${i}" data-k="auto_confirm_section" ${s.auto_confirm_section ? 'checked' : ''}>جاهز من غير تأكيد الكاشير</label>
          <label class="nk-chk"><input type="checkbox" data-a="st" data-i="${i}" data-k="is_active" ${s.is_active !== false ? 'checked' : ''}>نشط</label>
        </div>
      </div>`;
    }).join('');
    const w = warnings();
    return g + (w.length ? `<div class="nk-warn">${w.map((x) => '• ' + esc(x)).join('<br>')}</div>` : '') + presets + (cards || '<div class="nk-empty">مافيش محطات. ابدأ من القوالب اللي فوق.</div>') +
      '<div class="nk-muted">حذف محطة موجودة بيتعمل من صفحة «محطات المطبخ» في لوحة التحكم.</div>';
  }

  /* Tab 2: Routing */
  function tabRouting() {
    const g = guide('إزاي يتعبى التوجيه', [
      ['الفكرة', 'كل مجموعة في القائمة بتروح لمحطة <b>واحدة</b>. كل أصناف المجموعة بتطلع على طابعة/شاشة المحطة دي.'],
      ['النقطة الحمرا', 'اضغط على الدايرة تحت اسم المحطة عشان توجّه المجموعة ليها. لو اخترت محطة تانية، المجموعة بتتنقل لها تلقائي.'],
      ['«الشاملة»', 'لو سبت المجموعة من غير محطة، بتروح للمحطة الشاملة (لو فيه واحدة).'],
      ['تحديد جماعي', 'علّم أكتر من مجموعة من المربع اللي على اليمين، واختار المحطة من فوق وانقلهم مرة واحدة.'],
      ['صنف واحد مختلف عن مجموعته؟', 'ده بيتعمل من تبويب «الاستثناءات».'],
    ]);
    if (!S.stations.length) return g + '<div class="nk-empty">ضيف محطات الأول من تبويب «المحطات».</div>';
    const sorted = S.groups.slice().sort((a, b) => groupLabel(a).localeCompare(groupLabel(b), 'ar'));
    const catchAll = S.stations.find((s) => s.catch_all);
    const bulk = `<div class="nk-card nk-row" style="align-items:center">
      <b>${S.groupSel.size} مجموعة متعلّمة</b>
      <select data-a="bulk-st"><option value="">— اختار محطة —</option>${S.stations.map((s) => `<option value="${s.id}">${esc(nm(s.name))}</option>`).join('')}<option value="__none">بدون (تروح للشاملة)</option></select>
      <button class="nk-btn sm" data-a="bulk-go" ${S.groupSel.size ? '' : 'disabled'}>انقل المتعلّم</button>
      <button class="nk-btn ghost sm" data-a="sel-unrouted">علّم اللي مش متوجّه</button>
      <button class="nk-btn ghost sm" data-a="sel-none">شيل التعليم</button>
    </div>`;
    const rows = sorted.map((gr) => {
      const cur = groupStation(gr.id);
      return `<tr class="${S.groupSel.has(gr.id) ? 'sel' : ''}">
        <td><label class="nk-chk"><input type="checkbox" data-a="gsel" data-g="${gr.id}" ${S.groupSel.has(gr.id) ? 'checked' : ''}>${esc(groupLabel(gr))}</label>${gr.count_items != null ? `<span class="nk-muted"> (${gr.count_items} صنف)</span>` : ''}</td>
        ${S.stations.map((s) => `<td><span class="nk-dot ${cur && cur.id === s.id ? 'on' : ''}" data-a="route" data-g="${gr.id}" data-s="${s.id}"></span></td>`).join('')}
        <td><span class="nk-dot ${!cur ? 'on' : ''}" data-a="route" data-g="${gr.id}" data-s=""></span></td>
      </tr>`;
    }).join('');
    return g + bulk + `<table class="nk-grid"><thead><tr><th>المجموعة</th>${S.stations.map((s) => `<th>${esc(nm(s.name))}${s.catch_all ? '<br><span class="nk-muted">شاملة</span>' : ''}</th>`).join('')}<th>بدون<br><span class="nk-muted">${catchAll ? '→ ' + esc(nm(catchAll.name)) : 'مش هتظهر'}</span></th></tr></thead><tbody>${rows}</tbody></table>`;
  }

  /* Tab 3: Printers */
  function tabPrinters() {
    const g = guide('إزاي تتربط الطابعة', [
      ['المحطات', 'علّم المحطات اللي الطابعة دي تطبع تذاكرها. الطابعة الواحدة ممكن تطبع لأكتر من محطة، والمحطة ممكن يبقى عليها أكتر من طابعة.'],
      ['أنواع الطلب', 'تحت كل محطة متعلّمة، اختار الأنواع اللي تتطبع: محلي، توصيل، استلام، ع الطاير. لو ماختارتش حاجة، بتطبع كل الأنواع.'],
      ['المهام التانية', '«الطلب كاملًا» و«كاشير» و«ورقة السائق» بتفضل زي ما هي. تعديلها من صفحة الطابعات في لوحة التحكم.'],
      ['طابعة جديدة', 'لازم برنامج الطباعة (nawrt-print.exe) يكون لقاها الأول. هتلاقي الطابعات اللي اتلقت ومش متضافة تحت، اضغط «ضيفها».'],
    ]);
    const discovered = S.discovered.length ? `<div class="nk-card"><div style="font-weight:600;margin-bottom:6px">طابعات لقاها البرنامج ومش متضافة</div>${S.discovered.map((d, i) => `<span class="nk-chip" data-a="pr-add" data-i="${i}">+ ${esc(d.name || d.ip || d.port_name)} <span class="nk-muted">${esc([d.kind, d.ip || d.port_name, d.computer_name].filter(Boolean).join(' · '))}</span></span>`).join('')}</div>` : '';
    const cards = S.printers.map((p, i) => {
      const other = (p.roles || []).filter((r) => r !== 'section');
      return `<div class="nk-card ${isPrinterDirty(p) ? 'dirty' : ''}">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;flex-wrap:wrap">
          <b style="font-size:15px">${esc(nm(p.name))}</b>${p._new ? '<span class="nk-tag red">جديدة</span>' : ''}
          <span class="nk-tag">${esc([p.connection, p.address, (p.paper_mm || 80) + ' مم'].filter(Boolean).join(' · '))}</span>
          ${other.map((r) => `<span class="nk-tag">${ROLE_LABEL[r] || r}</span>`).join('')}
          ${p.is_active === false ? '<span class="nk-tag red">موقوفة</span>' : ''}
        </div>
        ${p._new ? `<div class="nk-row" style="margin-bottom:8px"><label class="nk-f">الاسم (عربي)<input type="text" data-a="pr-name" data-i="${i}" data-k="ar" value="${esc(p.name.ar)}"></label><label class="nk-f">الاسم (إنجليزي)<input type="text" data-a="pr-name" data-i="${i}" data-k="en" value="${esc(p.name.en)}"></label><label class="nk-f s">عرض الورق<select data-a="pr-paper" data-i="${i}"><option ${p.paper_mm === 80 ? 'selected' : ''}>80</option><option ${p.paper_mm === 58 ? 'selected' : ''}>58</option></select></label></div>` : ''}
        <div class="nk-muted" style="margin-bottom:4px">المحطات اللي بتطبعها:</div>
        ${S.stations.length ? S.stations.map((s) => {
          const link = (p.stations || []).find((x) => x.station_id === s.id);
          const ots = link ? (link.order_types && link.order_types.length ? link.order_types : ALL_OT) : [];
          return `<div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;padding:3px 0">
            <span class="nk-chip ${link ? 'on' : ''}" data-a="pr-st" data-i="${i}" data-s="${s.id}">${esc(nm(s.name))}</span>
            ${link ? OT.map(([k, l]) => `<span class="nk-chip ${ots.includes(k) ? 'on' : ''}" style="font-size:12px;padding:3px 10px" data-a="pr-ot" data-i="${i}" data-s="${s.id}" data-o="${k}">${l}</span>`).join('') : ''}
          </div>`;
        }).join('') : '<div class="nk-muted">ضيف محطات الأول.</div>'}
      </div>`;
    }).join('');
    return g + discovered + (cards || '<div class="nk-empty">مافيش طابعات متضافة في الفرع ده.</div>');
  }

  /* Tab 4: Exceptions */
  function tabExceptions() {
    const g = guide('إزاي يتعبى الاستثناء', [
      ['إمتى أستخدمه', 'لما صنف (أو مجموعة فرعية) لازم يروح لمحطة غير محطة مجموعته. مثال: «صينية الحوت» تروح للشاورما والبار مع بعض.'],
      ['النوع', '<b>منتجات</b>: أصناف بعينها. <b>مجموعة</b>: كل منتجات المجموعة واللي تحتها. استثناء المنتج بيغلب استثناء المجموعة.'],
      ['هذه الأقسام فقط', 'الصنف يروح للمحطات اللي اخترتها بس، ومايروحش لمحطة مجموعته.'],
      ['هذه الأقسام أيضًا', 'الصنف يروح لمحطة مجموعته <b>وكمان</b> للمحطات اللي اخترتها.'],
      ['من Excel', 'نزّل التمبلت (فيه الاستثناءات الحالية + أسماء المحطات والمنتجات)، عدّل أو ضيف صفوف، وارفعه. هتشوف معاينة قبل ما يتضاف.'],
      ['الحذف', 'علّم على الاستثناءات (أو «تحديد الكل») ودوس «احذف المحدد». الحذف بيتنفذ على طول ومش مستني «حفظ الكل»، والأصناف بترجع تروح لمحطة مجموعتها.'],
    ]);
    const E = S.exc;
    const pool = E.kind === 'item'
      ? Object.entries(S.items).map(([id, n]) => ({ id, n }))
      : S.groups.map((gr) => ({ id: gr.id, n: groupLabel(gr) }));
    const q = E.q.trim();
    const shown = pool.filter((x) => !q || x.n.includes(q)).sort((a, b) => a.n.localeCompare(b.n, 'ar')).slice(0, 300);
    const form = `<div class="nk-card">
      <div style="font-weight:600;margin-bottom:8px">استثناء جديد</div>
      <div class="nk-row" style="align-items:center;margin-bottom:8px">
        <span class="nk-chip ${E.kind === 'item' ? 'on' : ''}" data-a="exc-kind" data-v="item">منتجات</span>
        <span class="nk-chip ${E.kind === 'group' ? 'on' : ''}" data-a="exc-kind" data-v="group">مجموعة</span>
        <input type="text" data-a="exc-q" placeholder="دوّر بالاسم" value="${esc(E.q)}" style="flex:1">
        <span class="nk-muted">متعلّم ${E.ids.size}</span>
      </div>
      <div class="nk-list">${shown.map((x) => `<label class="nk-chk" style="padding:3px 4px"><input type="checkbox" data-a="exc-id" data-v="${x.id}" ${E.ids.has(x.id) ? 'checked' : ''}>${esc(x.n)}</label>`).join('') || '<div class="nk-muted">مافيش نتايج</div>'}</div>
      <div class="nk-row" style="align-items:center;margin-top:10px">
        <span class="nk-chip ${E.mode === 'replace' ? 'on' : ''}" data-a="exc-mode" data-v="replace">هذه الأقسام فقط</span>
        <span class="nk-chip ${E.mode === 'add' ? 'on' : ''}" data-a="exc-mode" data-v="add">هذه الأقسام أيضًا</span>
      </div>
      <div style="margin-top:6px">${S.stations.map((s) => `<span class="nk-chip ${E.stations.has(s.id) ? 'on' : ''}" data-a="exc-st" data-v="${s.id}">${esc(nm(s.name))}</span>`).join('')}</div>
      <div style="margin-top:10px"><button class="nk-btn sm" data-a="exc-add" ${E.ids.size && E.stations.size ? '' : 'disabled'}>ضيف للقائمة</button></div>
    </div>`;
    const rq = S.rq.trim();
    const shownR = S.routes.map((r, i) => ({ r, i, name: routeName(r) })).filter((x) => !rq || x.name.includes(rq) || x.r.station_ids.some((sid) => stName(sid).includes(rq)));
    const selN = S.routes.filter((r) => S.rsel.has(rkey(r))).length;
    const allOn = shownR.length && shownR.every((x) => S.rsel.has(rkey(x.r)));
    const bar = S.routes.length ? `<div class="nk-card nk-row" style="align-items:center;padding:10px 14px">
        <label class="nk-chk"><input type="checkbox" data-a="r-selall" ${allOn ? 'checked' : ''}>تحديد الكل${rq ? ' (المعروض)' : ''}</label>
        <input type="text" data-a="r-q" placeholder="دوّر باسم الصنف أو المحطة" value="${esc(S.rq)}" style="flex:1;min-width:160px">
        <span class="nk-muted">${S.routes.length} استثناء · محدد ${selN}</span>
        <button class="nk-btn sm" data-a="r-delsel" ${selN && !S.saving ? '' : 'disabled'}>احذف المحدد (${selN})</button>
      </div>` : '';
    const list = shownR.map(({ r, i, name }) => {
      return `<div class="nk-card ${isRouteDirty(r) ? 'dirty' : ''}" style="padding:10px 14px">
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <input type="checkbox" data-a="r-sel" data-k="${esc(rkey(r))}" ${S.rsel.has(rkey(r)) ? 'checked' : ''}>
          <b>${esc(name)}</b><span class="nk-tag">${r.kind === 'item' ? 'منتج' : 'مجموعة'}</span>${r._new ? '<span class="nk-tag red">جديد</span>' : ''}
          <span style="flex:1"></span>
          <span class="nk-chip ${r.mode === 'replace' ? 'on' : ''}" data-a="r-mode" data-i="${i}" data-v="replace">فقط</span>
          <span class="nk-chip ${r.mode === 'add' ? 'on' : ''}" data-a="r-mode" data-i="${i}" data-v="add">أيضًا</span>
          ${r._new ? `<button class="nk-btn ghost sm" data-a="r-del" data-i="${i}">شيل</button>` : ''}
        </div>
        <div>${S.stations.map((s) => `<span class="nk-chip ${r.station_ids.includes(s.id) ? 'on' : ''}" data-a="r-st" data-i="${i}" data-v="${s.id}">${esc(nm(s.name))}</span>`).join('')}</div>
      </div>`;
    }).join('');
    return g + impCard() + form + (S.routes.length ? '<div style="font-weight:600;margin:6px 0">الاستثناءات</div>' + bar + (list || '<div class="nk-empty">مافيش نتايج</div>') : '');
  }

  /* Tab 5: Review */
  function tabReview() {
    const w = warnings();
    const st = S.stations.filter(isStationDirty), rt = S.routes.filter(isRouteDirty), pr = S.printers.filter(isPrinterDirty);
    const line = (t, n) => `<div>• ${t}: <b>${esc(n)}</b></div>`;
    const ops = [
      ...st.map((s) => line(s._new ? 'محطة جديدة' : 'تعديل محطة', nm(s.name))),
      ...rt.map((r) => line(r._new ? 'استثناء جديد' : 'تعديل استثناء', (r.kind === 'item' ? S.items[r.id] : groupLabel(S.groups.find((x) => x.id === r.id) || { name: r.id })) + ' → ' + r.station_ids.map(stName).join('، '))),
      ...pr.map((p) => line(p._new ? 'طابعة جديدة' : 'ربط طابعة', nm(p.name) + ' → ' + ((p.stations || []).map((x) => stName(x.station_id)).join('، ') || 'من غير محطات'))),
    ];
    // Summary map: station → groups / printers
    const map = S.stations.map((s) => `<tr><td><b>${esc(nm(s.name))}</b>${s.catch_all ? ' <span class="nk-tag red">شاملة</span>' : ''}</td><td style="text-align:right">${esc((s.menu_group_ids || []).map((id) => { const gr = S.groups.find((x) => x.id === id); return gr ? groupLabel(gr) : '—'; }).join('، ')) || '<span class="nk-muted">—</span>'}</td><td>${esc(printersOf(s.id).map((p) => nm(p.name)).join('، ')) || (s.uses_screen ? 'شاشة' : '<span class="nk-bad">لا شيء</span>')}</td></tr>`).join('');
    return (w.length ? `<div class="nk-warn"><b>تنبيهات</b><br>${w.map((x) => '• ' + esc(x)).join('<br>')}</div>` : '<div class="nk-card nk-ok">الإعداد سليم: مافيش تنبيهات.</div>') +
      `<div class="nk-card"><div style="font-weight:600;margin-bottom:6px">اللي هيتحفظ (${ops.length})</div>${ops.join('') || '<div class="nk-muted">مافيش تعديلات</div>'}</div>` +
      (S.log.length ? `<div class="nk-card nk-log"><div style="font-weight:600;margin-bottom:6px">نتيجة الحفظ</div>${S.log.map((l) => `<div class="${l.ok ? 'nk-ok' : 'nk-bad'}">${l.ok ? '✓' : '✗'} ${esc(l.t)}</div>`).join('')}</div>` : '') +
      `<div style="font-weight:600;margin:8px 0">خريطة الفرع: المحطة ← المجموعات ← الطابعات</div><table class="nk-grid"><thead><tr><th>المحطة</th><th>المجموعات</th><th>الطابعات</th></tr></thead><tbody>${map}</tbody></table>`;
  }

  /* ───────────── Mutations ───────────── */
  function setByPath(o, path, v) { const k = path.split('.'); let x = o; while (k.length > 1) x = x[k.shift()]; x[k[0]] = v; }
  function addStation(p) {
    const en = p ? p.en : '';
    S.stations.push({ id: 'new-' + tmpSeq++, _new: true, name: { ar: p ? p.ar : '', en }, slug: slugify(en), sort: S.stations.length, completion_mode: 'item', auto_confirm_section: false, catch_all: !!(p && p.catch_all), load_threshold_orders: 8, load_threshold_minutes: 20, is_active: true, uses_screen: false, menu_group_ids: [] });
    if (p && p.catch_all) S.stations.forEach((s, i) => { if (i !== S.stations.length - 1) s.catch_all = false; });
  }
  function routeGroup(gid, sid) {
    S.stations.forEach((s) => { s.menu_group_ids = (s.menu_group_ids || []).filter((x) => x !== gid); });
    if (sid) { const s = S.stations.find((x) => x.id === sid); s.menu_group_ids.push(gid); }
  }

  /* ───────────── Save ───────────── */
  async function saveAll() {
    if (S.saving) return;
    const w = warnings();
    if (w.length && !W.confirm('فيه ' + w.length + ' تنبيه:\n\n' + w.join('\n') + '\n\nتحفظ برضه؟')) return;
    S.saving = true; S.log = []; S.tab = 'review'; render();
    const idMap = {};
    const log = (ok, t) => { S.log.push({ ok, t }); render(); };
    let failed = 0;
    // 1) stations (new first, so new ids exist for routes/printers)
    for (const s of S.stations.filter(isStationDirty)) {
      try {
        if (s._new) {
          const r = await API.post('/api/v1/order/kitchen/stations', stationBody(s));
          const d = dataOf(r) || {};
          if (!d.id) throw new Error('الرد ما رجّعش رقم المحطة');
          idMap[s.id] = d.id;
          log(true, 'اتعملت محطة «' + nm(s.name) + '»');
        } else {
          await API.put('/api/v1/order/kitchen/stations/' + s.id, stationBody(s));
          log(true, 'اتعدلت محطة «' + nm(s.name) + '»');
        }
      } catch (e) { failed++; log(false, 'محطة «' + nm(s.name) + '»: ' + errMsg(e)); }
    }
    // 2) exceptions
    for (const r of S.routes.filter(isRouteDirty)) {
      const label = r.kind === 'item' ? S.items[r.id] || r.id : groupLabel(S.groups.find((x) => x.id === r.id) || { name: r.id });
      if (r.station_ids.some((i) => String(i).startsWith('new-') && !idMap[i])) { failed++; log(false, 'استثناء «' + label + '»: المحطة الجديدة ما اتعملتش'); continue; }
      try { await API.put('/api/v1/order/kitchen/item-routes/' + r.id, routeBody(r, idMap)); log(true, 'استثناء «' + label + '»'); }
      catch (e) { failed++; log(false, 'استثناء «' + label + '»: ' + errMsg(e)); }
    }
    // 3) printers
    for (const p of S.printers.filter(isPrinterDirty)) {
      if ((p.stations || []).some((x) => String(x.station_id).startsWith('new-') && !idMap[x.station_id])) { failed++; log(false, 'طابعة «' + nm(p.name) + '»: المحطة الجديدة ما اتعملتش'); continue; }
      try {
        if (p._new) await API.post('/api/v1/order/printers', printerBody(p, idMap));
        else await API.put('/api/v1/order/printers/' + p.id, printerBody(p, idMap));
        log(true, (p._new ? 'اتضافت' : 'اتربطت') + ' طابعة «' + nm(p.name) + '»');
      } catch (e) { failed++; log(false, 'طابعة «' + nm(p.name) + '»: ' + errMsg(e)); }
    }
    S.saving = false;
    const keepLog = S.log.slice();
    toast(failed ? 'اتحفظ مع ' + failed + ' خطأ' : 'اتحفظ كله', !!failed);
    await loadBranch();
    S.log = keepLog; S.tab = 'review'; render();
  }

  /* ───────────── حذف الاستثناءات (جماعي) ───────────── */
  const rkey = (r) => r.kind + ':' + r.id;
  const routeName = (r) => r.kind === 'item' ? S.items[r.id] || r.id : groupLabel(S.groups.find((x) => x.id === r.id) || { name: r.id });
  async function deleteRoutes(list) {
    if (!list.length || S.saving) return;
    const saved = list.filter((r) => !r._new), local = list.filter((r) => r._new);
    const br = (S.branches.find((b) => b.id === S.branchId) || {}).name || '';
    if (!W.confirm(`هتحذف ${list.length} استثناء من فرع «${br}»${saved.length ? `\n(${saved.length} محفوظ هيتمسح من السيستم على طول)` : ''}:\n\n${list.slice(0, 12).map((r) => '• ' + routeName(r)).join('\n')}${list.length > 12 ? `\n… و${list.length - 12} كمان` : ''}\n\nالأصناف هترجع تروح لمحطة مجموعتها. تكمل؟`)) return;
    S.saving = true; S.log = []; render();
    let ok = local.length, failed = 0;
    const gone = new Set(local.map(rkey));
    // الكونسول بيمسح الاستثناء بإنه يحفظه من غير محطات، وبيقبل كذا صنف في طلب واحد
    for (const kind of ['item', 'group']) {
      const grp = saved.filter((r) => r.kind === kind);
      for (let k = 0; k < grp.length; k += 50) {
        const chunk = grp.slice(k, k + 50), ids = chunk.map((r) => r.id);
        const body = { branch_id: S.branchId, mode: chunk[0].mode || 'replace', station_ids: [] };
        if (kind === 'group') body.kind = 'group';
        if (ids.length > 1) body[kind === 'group' ? 'menu_group_ids' : 'menu_item_ids'] = ids;
        try { await API.put('/api/v1/order/kitchen/item-routes/' + ids[0], body); chunk.forEach((r) => gone.add(rkey(r))); ok += chunk.length; }
        catch (e) {
          // لو الطلب الجماعي اترفض: واحد واحد
          for (const r of chunk) {
            const b1 = { branch_id: S.branchId, mode: r.mode || 'replace', station_ids: [] }; if (kind === 'group') b1.kind = 'group';
            try { await API.put('/api/v1/order/kitchen/item-routes/' + r.id, b1); gone.add(rkey(r)); ok++; }
            catch (e2) { failed++; S.log.push({ ok: false, t: 'حذف «' + routeName(r) + '»: ' + errMsg(e2) }); }
          }
        }
      }
    }
    S.routes = S.routes.filter((r) => !gone.has(rkey(r)));
    gone.forEach((k) => S.rsel.delete(k));
    S.log.unshift({ ok: !failed, t: `اتحذف ${ok} استثناء${failed ? ` · فشل ${failed}` : ''}` });
    S.saving = false;
    toast(failed ? `اتحذف ${ok} · فشل ${failed}` : `اتحذف ${ok} استثناء`, !!failed);
    // نتأكد من السيستم (من غير ما نلمس باقي التعديلات اللي لسه ما اتحفظتش)
    try {
      const rt = await API.routes(S.branchId);
      const left = new Set([...(rt.data || []).map((r) => 'item:' + r.menu_item_id), ...(rt.groups || []).map((r) => 'group:' + (r.menu_group_id || r.id))]);
      const still = [...gone].filter((k) => left.has(k) && !local.some((r) => rkey(r) === k));
      if (still.length) { S.log.push({ ok: false, t: `${still.length} استثناء لسه موجود في السيستم — اعمل «تحديث»` }); toast(`${still.length} استثناء لسه موجود في السيستم — اعمل «تحديث»`, true); }
    } catch (e) { /* التحقق اختياري */ }
    render();
  }

  /* ───────────── Events ───────────── */
  document.addEventListener('click', (e) => {
    if (!root || !root.contains(e.target)) return;
    const el = e.target.closest('[data-a]'); if (!el) return;
    const a = el.dataset.a, i = +el.dataset.i;
    if (a === 'close') return close();
    if (a === 'reload') return loadBranch();
    if (a === 'save') return saveAll();
    if (a === 'tab') { S.tab = el.dataset.v; return render(); }
    if (a === 'guide') { setTimeout(() => { S.guideOpen = el.open; }, 0); return; }
    if (a === 'preset') { addStation(+el.dataset.v >= 0 ? PRESETS[+el.dataset.v] : null); return render(); }
    if (a === 'st-del') { const id = S.stations[i].id; S.stations.splice(i, 1); S.printers.forEach((p) => { p.stations = (p.stations || []).filter((x) => x.station_id !== id); }); S.routes.forEach((r) => { r.station_ids = r.station_ids.filter((x) => x !== id); }); return render(); }
    if (a === 'route') { routeGroup(el.dataset.g, el.dataset.s); return render(); }
    if (a === 'bulk-go') { const v = root.querySelector('[data-a=bulk-st]').value; if (!v) return toast('اختار محطة الأول', true); S.groupSel.forEach((g) => routeGroup(g, v === '__none' ? '' : v)); S.groupSel = new Set(); return render(); }
    if (a === 'sel-unrouted') { S.groupSel = new Set(S.groups.filter((g) => !groupStation(g.id)).map((g) => g.id)); return render(); }
    if (a === 'sel-none') { S.groupSel = new Set(); return render(); }
    if (a === 'pr-st') {
      const p = S.printers[i], sid = el.dataset.s; p.stations = p.stations || [];
      const k = p.stations.findIndex((x) => x.station_id === sid);
      if (k >= 0) p.stations.splice(k, 1); else p.stations.push({ station_id: sid, order_types: ALL_OT.slice() });
      return render();
    }
    if (a === 'pr-ot') {
      const link = S.printers[i].stations.find((x) => x.station_id === el.dataset.s);
      let ots = link.order_types && link.order_types.length ? link.order_types.slice() : ALL_OT.slice();
      const o = el.dataset.o; ots = ots.includes(o) ? ots.filter((x) => x !== o) : [...ots, o];
      link.order_types = ots.length ? ots : ALL_OT.slice();
      return render();
    }
    if (a === 'pr-add') {
      const d = S.discovered[i]; S.discovered.splice(i, 1);
      const n = d.name || d.ip || d.port_name || 'طابعة';
      S.printers.push({ id: 'newp-' + tmpSeq++, _new: true, name: { ar: n, en: n }, connection: d.kind, address: d.ip || d.port_name, paper_mm: 80, is_active: true, roles: [], order_types: null, stations: [], device_ids: [], discovered_printer_id: d.id });
      return render();
    }
    if (a === 'exc-kind') { S.exc.kind = el.dataset.v; S.exc.ids = new Set(); return render(); }
    if (a === 'exc-mode') { S.exc.mode = el.dataset.v; return render(); }
    if (a === 'exc-st') { const s = S.exc.stations; s.has(el.dataset.v) ? s.delete(el.dataset.v) : s.add(el.dataset.v); return render(); }
    if (a === 'exc-add') {
      const E = S.exc;
      E.ids.forEach((id) => {
        const ex = S.routes.find((r) => r.id === id && r.kind === E.kind);
        if (ex) { ex.mode = E.mode; ex.station_ids = [...E.stations]; }
        else S.routes.push({ kind: E.kind, id, mode: E.mode, station_ids: [...E.stations], _new: true });
      });
      E.ids = new Set(); E.stations = new Set(); E.q = '';
      return render();
    }
    if (a === 'r-mode') { S.routes[i].mode = el.dataset.v; return render(); }
    if (a === 'r-st') { const r = S.routes[i], v = el.dataset.v; r.station_ids = r.station_ids.includes(v) ? r.station_ids.filter((x) => x !== v) : [...r.station_ids, v]; if (!r.station_ids.length) { r.station_ids = [v]; toast('الاستثناء لازم يبقى فيه محطة واحدة على الأقل', true); } return render(); }
    if (a === 'r-del') { const r = S.routes[i]; if (r) S.rsel.delete(rkey(r)); S.routes.splice(i, 1); return render(); }
    if (a === 'imp-tpl') { downloadTemplate().catch((err) => toast(errMsg(err), true)); return; }
    if (a === 'imp-pick') { const f = document.createElement('input'); f.type = 'file'; f.accept = '.xlsx,.csv,.tsv,.txt'; f.onchange = () => readImportFile(f.files[0]); f.click(); return; }
    if (a === 'imp-apply') return applyImport();
    if (a === 'imp-cancel') { S.imp = null; return render(); }
    if (a === 'r-delsel') return deleteRoutes(S.routes.filter((r) => S.rsel.has(rkey(r))));
  });
  document.addEventListener('change', (e) => {
    if (!root || !root.contains(e.target)) return;
    const el = e.target, a = el.dataset.a, i = +el.dataset.i;
    if (a === 'branch') {
      const dirty = S.stations.some(isStationDirty) || S.printers.some(isPrinterDirty) || S.routes.some(isRouteDirty);
      if (dirty && !W.confirm('تعديلات الفرع الحالي مش هتتحفظ. تكمل؟')) { el.value = S.branchId; return; }
      S.branchId = el.value; return loadBranch();
    }
    if (a === 'st') {
      const s = S.stations[i], k = el.dataset.k;
      let v = el.type === 'checkbox' ? el.checked : el.value;
      if (el.type === 'number') v = Number(v);
      setByPath(s, k, v);
      if (k === 'name.en' && (s._new || !s.slug)) s.slug = slugify(v);
      if (k === 'catch_all' && v) S.stations.forEach((x, j) => { if (j !== i) x.catch_all = false; });
      if (el.type === 'checkbox' || el.tagName === 'SELECT') return render();
      // text/number: keep focus, update only the visible bits
      if (k === 'name.en') { const sl = root.querySelector(`[data-a=st][data-i="${i}"][data-k=slug]`); if (sl) sl.value = s.slug; }
      const card = el.closest('.nk-card'); if (card) card.classList.toggle('dirty', isStationDirty(s));
      updateFooter();
      return;
    }
    if (a === 'gsel') { el.checked ? S.groupSel.add(el.dataset.g) : S.groupSel.delete(el.dataset.g); return render(); }
    if (a === 'pr-name') { S.printers[i].name[el.dataset.k] = el.value; return; }
    if (a === 'pr-paper') { S.printers[i].paper_mm = Number(el.value); return; }
    if (a === 'r-sel') { el.checked ? S.rsel.add(el.dataset.k) : S.rsel.delete(el.dataset.k); return render(); }
    if (a === 'r-selall') {
      const q = S.rq.trim();
      const shown = S.routes.filter((r) => !q || routeName(r).includes(q) || r.station_ids.some((sid) => stName(sid).includes(q)));
      shown.forEach((r) => (el.checked ? S.rsel.add(rkey(r)) : S.rsel.delete(rkey(r))));
      return render();
    }
    if (a === 'exc-id') { el.checked ? S.exc.ids.add(el.dataset.v) : S.exc.ids.delete(el.dataset.v); return render(); }
  });
  let qTimer;
  document.addEventListener('input', (e) => {
    const k = e.target.dataset && e.target.dataset.a;
    if (!root || !root.contains(e.target) || (k !== 'exc-q' && k !== 'r-q')) return;
    if (k === 'exc-q') S.exc.q = e.target.value; else S.rq = e.target.value;
    clearTimeout(qTimer);
    qTimer = setTimeout(() => { render(); const inp = root.querySelector(`[data-a=${k}]`); if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); } }, 250);
  });
  document.addEventListener('keydown', (e) => { if (root && e.key === 'Escape') close(); });
  // سحب ملف على كارت الاستيراد
  const isFiles = (e) => e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
  document.addEventListener('dragover', (e) => { if (root && root.contains(e.target) && isFiles(e)) { e.preventDefault(); const z = e.target.closest('[data-a=imp-drop]'); root.querySelectorAll('[data-a=imp-drop]').forEach((x) => (x.style.outline = x === z ? '2px dashed #b42025' : '')); } });
  document.addEventListener('drop', (e) => { if (!root || !root.contains(e.target) || !isFiles(e)) return; e.preventDefault(); root.querySelectorAll('[data-a=imp-drop]').forEach((x) => (x.style.outline = '')); if (e.target.closest('[data-a=imp-drop]') || S.tab === 'exceptions') readImportFile(e.dataTransfer.files[0]); });

  /* ───────────── Boot ───────────── */
  const boot = setInterval(() => { if (document.body && W.document.querySelector('#__nuxt')) { clearInterval(boot); mount(); } }, 500);
})();
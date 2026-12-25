// ==UserScript==
// @name         Nawrt – إدارة الأجهزة
// @namespace    nawrt-devices
// @version      2.1
// @updateURL    https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-devices.user.js
// @downloadURL  https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-devices.user.js
// @description  تعديل كل جهاز من مكانه (الاسم، الملاحظة، المجموعة، الفروع، استلام المدفوعات، إلغاء/قبول/رفض الوصول) + نفس التعديلات بالجملة للأجهزة المحددة، مع تقرير Excel
// @match        https://console.kattoya.com/*
// @match        https://console.nawrt.com/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';
  if (window.__nawrtDevices) return;
  window.__nawrtDevices = true;

  const FAB_ID = 'nawrt-dev-fab', PANEL_ID = 'nawrt-dev-panel', STYLE_ID = 'ndv-style', POS_KEY = 'ndv-fab-pos';
  const TYPE_AR = { cashier: 'كاشير', kitchen: 'مطبخ', printer_agent: 'برنامج الطباعة' };
  const STATUS_AR = { approved: 'مقبول', revoked: 'ملغي وصوله', rejected: 'مرفوض', requested: 'مستني موافقة', pending: 'مستني موافقة' };

  const ax = () => {
    const el = document.querySelector('#__nuxt');
    const a = el && el.__vue_app__ && el.__vue_app__.config.globalProperties.$axios;
    if (!a) throw new Error('لوحة التحكم لسه ما حمّلتش، استنى ثانية وجرّب تاني');
    return a;
  };
  const errMsg = (e) => { const d = (e && (e.data || (e.response && (e.response._data || e.response.data)))) || {}; return d.message || (d.errors && JSON.stringify(d.errors)) || (e && e.message) || String(e); };
  const nm = (o) => (o && typeof o === 'object' ? o.ar || o.en || '' : o == null ? '' : String(o));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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


  /* ---------- state ---------- */
  const S = { open: null, devices: [], branches: [], sel: new Set(), q: '', type: '', group: '__all', status: 'approved', branch: '', busy: false, stop: false, report: [], failed: [] };
  const groupOf = (d) => String(d.group_name || '').trim();
  const branchIdsOf = (d) => (Array.isArray(d.branch_ids) && d.branch_ids.length ? d.branch_ids.slice() : d.branch_id ? [d.branch_id] : []);
  const brName = (id) => { const b = S.branches.find((x) => x.id === id); return b ? b.name : '؟'; };
  const groups = () => [...new Set(S.devices.map(groupOf).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ar'));
  const visible = () => {
    const q = S.q.trim().toLowerCase();
    return S.devices.filter((d) =>
      (!S.status || (d.access_status || 'approved') === S.status) &&
      (!S.type || d.type === S.type) &&
      (S.group === '__all' || (S.group === '__none' ? !groupOf(d) : groupOf(d) === S.group)) &&
      (!S.branch || branchIdsOf(d).includes(S.branch)) &&
      (!q || [d.name, d.admin_note, groupOf(d), ...branchIdsOf(d).map(brName)].join(' ').toLowerCase().includes(q)));
  };
  const chosen = () => S.devices.filter((d) => S.sel.has(d.id));

  /* ---------- styles (هوية نورت) ---------- */
  const CSS = `
  @import url('https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&display=swap');
  #${FAB_ID}{position:fixed;left:16px;bottom:476px;z-index:99998;width:48px;height:48px;border-radius:50%;background:#b42025;color:#fff;border:0;display:flex;align-items:center;justify-content:center;cursor:grab;box-shadow:0 4px 14px rgba(180,32,37,.35);touch-action:none}
  #${FAB_ID}:hover{background:#8f181c}
  #${PANEL_ID}{position:fixed;inset:0;background:rgba(20,20,30,.55);z-index:99999;display:flex;align-items:center;justify-content:center}
  #${PANEL_ID} .ndv{font-family:'IBM Plex Sans Arabic',sans-serif;direction:rtl;color:#2f3349;background:#fff;width:min(1200px,96vw);height:min(860px,92vh);border-radius:14px;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,.25)}
  #${PANEL_ID} *{box-sizing:border-box;font-family:inherit}
  .ndv-hd{display:flex;align-items:center;gap:12px;padding:14px 20px;border-bottom:1px solid #eae8ed}
  .ndv-ic{width:40px;height:40px;border-radius:12px;display:flex;align-items:center;justify-content:center;background:rgba(180,32,37,.1);color:#b42025}
  .ndv-hd h2{margin:0;font-size:17px;font-weight:700;flex:1}
  .ndv-x{border:0;background:#f4f3f6;width:34px;height:34px;border-radius:8px;cursor:pointer;font-size:18px;color:#2f3349}
  .ndv-main{flex:1;display:flex;min-height:0}
  .ndv-side{width:340px;border-left:1px solid #eae8ed;padding:16px;overflow:auto;background:#fafafb;display:flex;flex-direction:column;gap:12px}
  .ndv-body{flex:1;display:flex;flex-direction:column;min-width:0}
  .ndv-card{background:#fff;border:1px solid #eae8ed;border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:8px}
  .ndv-card h4{margin:0;font-size:14px}
  .ndv-f{display:flex;flex-direction:column;gap:4px;font-size:12px;color:#6d6b77}
  #${PANEL_ID} select,#${PANEL_ID} input[type=text]{border:1px solid #eae8ed;border-radius:8px;padding:8px 10px;font-size:14px;color:#2f3349;background:#fff;width:100%}
  #${PANEL_ID} select:focus,#${PANEL_ID} input:focus{outline:2px solid rgba(180,32,37,.25);border-color:#b42025}
  .ndv-chips{display:flex;flex-wrap:wrap;gap:6px}
  .ndv-chip{position:relative;display:inline-flex;align-items:center;padding:5px 12px;border-radius:999px;cursor:pointer;background:#fff;border:1px solid #e0dfe2;color:#475569;font-size:13px;font-weight:500;user-select:none}
  .ndv-chip input{position:absolute;opacity:0;pointer-events:none}
  .ndv-chip:has(input:checked){background:#b42025;border-color:#b42025;color:#fff}
  .ndv-btn{border:0;border-radius:8px;padding:9px 16px;font-size:14px;font-weight:600;cursor:pointer;background:#b42025;color:#fff}
  .ndv-btn:hover{background:#8f181c}.ndv-btn:disabled{opacity:.5;cursor:default}
  .ndv-btn.ghost{background:#fff;color:#2f3349;border:1px solid #eae8ed}.ndv-btn.ghost:hover{background:#f4f3f6}
  .ndv-btn.sm{padding:5px 10px;font-size:13px;font-weight:500}
  .ndv-bar{display:flex;gap:8px;align-items:center;padding:10px 16px;border-bottom:1px solid #eae8ed;flex-wrap:wrap}
  #${PANEL_ID} .ndv-bar select{width:auto;flex:none;max-width:170px}
  #${PANEL_ID} .ndv-bar input[type=text]{width:auto}
  .ndv-list{flex:1;overflow:auto;padding:10px 16px;display:flex;flex-direction:column;gap:6px}
  .ndv-row{display:flex;gap:10px;align-items:center;padding:10px 12px;border:1px solid #eae8ed;border-radius:10px;background:#fff;cursor:pointer}
  .ndv-row:has(input:checked){border-color:#b42025;background:#fff6f6}
  .ndv-row input{accent-color:#b42025;width:16px;height:16px;flex:none}
  .ndv-name{font-weight:700;min-width:150px}
  .ndv-tag{display:inline-block;background:#f4f3f6;border-radius:999px;padding:1px 9px;font-size:12px;margin:1px}
  .ndv-tag.red{background:#fde8e8;color:#b42025}.ndv-tag.green{background:#e3f5ea;color:#1f8a4c}.ndv-tag.blue{background:#e8eefc;color:#3554b4}
  .ndv-muted{font-size:12px;color:#6d6b77}
  .ndv-log{font-size:12px;max-height:160px;overflow:auto;background:#fff;border:1px solid #eae8ed;border-radius:8px;padding:6px 8px;line-height:1.8;display:none;white-space:pre-wrap}
  .ndv-ft{display:flex;gap:10px;align-items:center;padding:10px 20px;border-top:1px solid #eae8ed;background:#fff}
  .ndv-ft .sp{flex:1;font-size:13px;color:#6d6b77}
  .ndv-empty{text-align:center;color:#6d6b77;padding:50px 20px}
  .ndv-item{border:1px solid #eae8ed;border-radius:10px;background:#fff}
  .ndv-item.on{border-color:#b42025}
  .ndv-item .ndv-row{border:0;border-radius:10px}
  .ndv-ed{border-top:1px dashed #eae8ed;padding:12px;display:grid;grid-template-columns:1fr 1fr;gap:10px;background:#fcfcfd;border-radius:0 0 10px 10px}
  .ndv-ed .full{grid-column:1/-1}
  .ndv-ed .ln{display:flex;gap:6px;align-items:center}
  .ndv-ed .ln input,.ndv-ed .ln select{flex:1}
  .ndv-btn.danger{background:#fff;color:#b42025;border:1px solid #f2c9ca}.ndv-btn.danger:hover{background:#fde8e8}
  .ndv-btn.ok{background:#1f8a4c}.ndv-btn.ok:hover{background:#17703d}
  .ndv-sw{display:flex;gap:8px;align-items:center;font-size:13px;cursor:pointer}
  .ndv-sw input{accent-color:#b42025;width:16px;height:16px}
  .ndv-edit-btn{flex:none}
  `;
  const ICON = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="13" height="10" rx="2"/><path d="M7 18h5"/><rect x="17" y="8" width="4" height="12" rx="1"/><path d="M9.5 14v4"/></svg>';

  /* ---------- FAB ---------- */
  function mountFab() {
    if (document.getElementById(FAB_ID) || !document.body) return;
    if (!document.getElementById(STYLE_ID)) { const st = document.createElement('style'); st.id = STYLE_ID; st.textContent = CSS; document.head.appendChild(st); }
    const b = document.createElement('button'); b.id = FAB_ID; b.title = 'الأجهزة: مجموعات وفروع بالجملة (اسحبه لأي مكان، كليك يمين يرجّعه)'; b.innerHTML = ICON;
    try { const p = JSON.parse(localStorage.getItem(POS_KEY) || 'null'); if (p) { b.style.left = p.x + 'px'; b.style.top = p.y + 'px'; b.style.bottom = 'auto'; } } catch (e) {}
    let drag = null, moved = false;
    b.addEventListener('pointerdown', (e) => { drag = { dx: e.clientX - b.getBoundingClientRect().left, dy: e.clientY - b.getBoundingClientRect().top }; moved = false; b.setPointerCapture(e.pointerId); });
    b.addEventListener('pointermove', (e) => { if (!drag) return; const x = Math.min(innerWidth - 50, Math.max(2, e.clientX - drag.dx)), y = Math.min(innerHeight - 50, Math.max(2, e.clientY - drag.dy)); if (Math.abs(x - b.offsetLeft) + Math.abs(y - b.offsetTop) > 3) moved = true; b.style.left = x + 'px'; b.style.top = y + 'px'; b.style.bottom = 'auto'; });
    b.addEventListener('pointerup', () => { if (drag && moved) { try { localStorage.setItem(POS_KEY, JSON.stringify({ x: b.offsetLeft, y: b.offsetTop })); } catch (e) {} } drag = null; });
    b.addEventListener('click', () => { if (!moved) openPanel(); });
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); localStorage.removeItem(POS_KEY); b.style.left = '16px'; b.style.top = ''; b.style.bottom = '476px'; });
    document.body.appendChild(b);
  }

  /* ---------- Panel ---------- */
  let P = null;
  const $ = (s) => P.querySelector(s);
  function openPanel() {
    if (P) return;
    P = document.createElement('div'); P.id = PANEL_ID;
    P.innerHTML = `
    <div class="ndv">
      <div class="ndv-hd"><span class="ndv-ic">${ICON}</span><h2>إدارة الأجهزة</h2><button class="ndv-btn ghost sm" id="ndv-reload">تحديث</button><button class="ndv-x" id="ndv-close">×</button></div>
      <div class="ndv-main">
        <div class="ndv-side">
          <div class="ndv-muted" style="line-height:1.7">اضغط <b>«تعديل»</b> جنب أي جهاز تعدّل اسمه أو ملاحظته أو مجموعته أو فروعه أو تلغي وصوله. أو حدد أجهزة كتير وطبّق عليهم من هنا.</div>
          <div class="ndv-card">
            <h4>١) المجموعة</h4>
            <label class="ndv-f">حط الأجهزة المحددة في<select id="ndv-gsel"></select></label>
            <input type="text" id="ndv-gnew" placeholder="اسم المجموعة الجديدة" style="display:none">
            <button class="ndv-btn" id="ndv-gapply" disabled>طبّق المجموعة (0)</button>
          </div>
          <div class="ndv-card">
            <h4>٢) الفروع</h4>
            <div class="ndv-chips">
              <label class="ndv-chip"><input type="radio" name="ndv-bmode" value="all" checked>كل الفروع</label>
              <label class="ndv-chip"><input type="radio" name="ndv-bmode" value="pick">فروع محددة</label>
            </div>
            <div id="ndv-bpick" style="display:none;flex-direction:column;gap:8px">
              <div class="ndv-chips" id="ndv-blist"></div>
              <div class="ndv-chips">
                <label class="ndv-chip"><input type="radio" name="ndv-bop" value="set" checked>بالظبط دول</label>
                <label class="ndv-chip"><input type="radio" name="ndv-bop" value="add">ضيفهم</label>
                <label class="ndv-chip"><input type="radio" name="ndv-bop" value="remove">شيلهم</label>
              </div>
              <div class="ndv-muted" id="ndv-bophint"></div>
            </div>
            <button class="ndv-btn" id="ndv-bapply" disabled>طبّق الفروع (0)</button>
            <div class="ndv-muted">«كل الفروع» = الفروع الموجودة دلوقتي. لو اتعمل فرع جديد بعدين، لازم يتضاف للأجهزة.</div>
          </div>
          <div class="ndv-card">
            <h4>٣) حاجات تانية للمحدد</h4>
            <div class="ln" style="display:flex;gap:6px"><input type="text" id="ndv-bnote" placeholder="ملاحظة (فاضي = امسح الملاحظة)" style="flex:1"><button class="ndv-btn ghost sm" id="ndv-bnote-go">حط الملاحظة</button></div>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              <button class="ndv-btn ghost sm" id="ndv-pay-on">يستلم مدفوعات</button>
              <button class="ndv-btn ghost sm" id="ndv-pay-off">مايستلمش مدفوعات</button>
              <button class="ndv-btn danger sm" id="ndv-brevoke">إلغاء الوصول للمحدد</button>
            </div>
            <div class="ndv-muted">استلام المدفوعات للكاشير بس. إلغاء الوصول بيطلّع الجهاز ولازم يطلب دخول تاني.</div>
          </div>
          <div class="ndv-log" id="ndv-log"></div>
          <div id="ndv-after" style="display:none;gap:6px;flex-wrap:wrap">
            <button class="ndv-btn sm" id="ndv-xlsx">نزّل التقرير (Excel)</button>
            <button class="ndv-btn ghost sm" id="ndv-retry">أعد محاولة الفاشل</button>
          </div>
        </div>
        <div class="ndv-body">
          <div class="ndv-bar">
            <label class="ndv-chip" style="cursor:pointer"><input type="checkbox" id="ndv-all">تحديد الكل</label>
            <input type="text" id="ndv-q" placeholder="دوّر باسم الجهاز أو الملاحظة أو الفرع" style="flex:1;min-width:180px">
            <select id="ndv-type"><option value="">كل الأنواع</option>${Object.entries(TYPE_AR).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
            <select id="ndv-group"></select>
            <select id="ndv-branch"></select>
            <select id="ndv-status"><option value="approved">المقبولة</option><option value="">كل الحالات</option><option value="revoked">الملغي وصولها</option><option value="rejected">المرفوضة</option><option value="requested">مستنية موافقة</option></select>
          </div>
          <div class="ndv-list" id="ndv-list"><div class="ndv-empty">جاري التحميل…</div></div>
        </div>
      </div>
      <div class="ndv-ft"><span class="sp" id="ndv-sum"></span><button class="ndv-btn ghost" id="ndv-stop" style="display:none">وقّف</button></div>
    </div>`;
    document.body.appendChild(P);
    P.addEventListener('mousedown', (e) => { if (e.target === P && !S.busy) closePanel(); });
    $('#ndv-close').onclick = () => { if (!S.busy) closePanel(); };
    $('#ndv-reload').onclick = () => { if (!S.busy) load(); };
    $('#ndv-q').oninput = (e) => { S.q = e.target.value; renderList(); };
    $('#ndv-type').onchange = (e) => { S.type = e.target.value; renderList(); };
    $('#ndv-group').onchange = (e) => { S.group = e.target.value; renderList(); };
    $('#ndv-branch').onchange = (e) => { S.branch = e.target.value; renderList(); };
    $('#ndv-status').onchange = (e) => { S.status = e.target.value; renderList(); };
    $('#ndv-all').onchange = (e) => { visible().forEach((d) => (e.target.checked ? S.sel.add(d.id) : S.sel.delete(d.id))); renderList(); };
    $('#ndv-gsel').onchange = () => { $('#ndv-gnew').style.display = $('#ndv-gsel').value === '__new' ? '' : 'none'; updateCounts(); };
    $('#ndv-gnew').oninput = updateCounts;
    P.querySelectorAll('input[name=ndv-bmode],input[name=ndv-bop]').forEach((i) => (i.onchange = () => { $('#ndv-bpick').style.display = mode() === 'pick' ? 'flex' : 'none'; updateCounts(); }));
    $('#ndv-gapply').onclick = () => run('group');
    $('#ndv-bnote-go').onclick = () => run('note');
    $('#ndv-pay-on').onclick = () => run('pay', false, true);
    $('#ndv-pay-off').onclick = () => run('pay', false, false);
    $('#ndv-brevoke').onclick = () => run('revoke');
    $('#ndv-bapply').onclick = () => run('branches');
    $('#ndv-stop').onclick = () => { S.stop = true; log('⏹ هيقف بعد الجهاز الحالي…'); };
    $('#ndv-xlsx').onclick = () => saveBook([{ name: 'التقرير', rows: [['#', 'الجهاز', 'النوع', 'العملية', 'قبل', 'بعد', 'النتيجة', 'السبب']].concat(S.report.map((r, i) => [i + 1, r.name, TYPE_AR[r.type] || r.type, r.op, r.before, r.after, r.ok ? 'تم' : 'فشل', r.why || ''])) }], 'nawrt-devices-report');
    $('#ndv-retry').onclick = () => { if (!S.failed.length || !S.lastOp) return; S.sel = new Set(S.failed); renderList(); run(S.lastOp, true, S.lastArg); };
    load();
  }
  function closePanel() { if (P) P.remove(); P = null; }
  const log = (t) => { if (!P) return; const L = $('#ndv-log'); L.style.display = 'block'; L.textContent += t + '\n'; L.scrollTop = L.scrollHeight; };
  const mode = () => (P.querySelector('input[name=ndv-bmode]:checked') || {}).value;
  const bop = () => (P.querySelector('input[name=ndv-bop]:checked') || {}).value;
  const pickedBranches = () => [...P.querySelectorAll('#ndv-blist input:checked')].map((i) => i.value);

  async function load() {
    $('#ndv-list').innerHTML = '<div class="ndv-empty">جاري التحميل…</div>';
    try {
      const [dv, br] = await Promise.all([ax().$get('/api/v1/branch/devices/index'), ax().$get('/api/v1/branch/branches/index')]);
      S.devices = (dv && dv.data) || [];
      // الرد ممكن يبقى {data:{branches:[…]}} أو {branches:[…]} أو {data:[…]}
      const pickArr = (x) => (Array.isArray(x) ? x : x && Array.isArray(x.data) ? x.data : null);
      let bl = pickArr(br && br.data && br.data.branches) || pickArr(br && br.branches) || pickArr(br && br.data) || [];
      if (!bl.length) { try { const b2 = await ax().$get('/api/v1/branch/branches'); bl = pickArr(b2 && b2.data) || pickArr(b2) || []; } catch (e) { /* نكمّل من الأجهزة */ } }
      S.branches = bl.map((b) => ({ id: b.id, name: nm(b.label) || nm(b.names) || nm(b.name) || b.id }));
      // أي فرع ظاهر على جهاز ومش في القايمة: ناخد اسمه من الجهاز نفسه
      S.devices.forEach((d) => (d.branches || []).forEach((b) => { if (b && b.id && !S.branches.some((x) => x.id === b.id)) S.branches.push({ id: b.id, name: nm(b.name) || b.id }); }));
      [...S.sel].forEach((id) => { if (!S.devices.some((d) => d.id === id)) S.sel.delete(id); });
      fillSelects(); renderList();
    } catch (e) { $('#ndv-list').innerHTML = `<div class="ndv-empty">مقدرتش أجيب الأجهزة: ${esc(errMsg(e))}</div>`; }
  }
  function fillSelects() {
    const gs = groups();
    $('#ndv-group').innerHTML = `<option value="__all">كل المجموعات</option><option value="__none">بدون مجموعة</option>` + gs.map((g) => `<option value="${esc(g)}">${esc(g)}</option>`).join('');
    $('#ndv-group').value = S.group === '__all' || S.group === '__none' || gs.includes(S.group) ? S.group : '__all';
    $('#ndv-branch').innerHTML = `<option value="">كل الفروع</option>` + S.branches.map((b) => `<option value="${b.id}">${esc(b.name)}</option>`).join('');
    $('#ndv-branch').value = S.branch;
    const cur = $('#ndv-gsel').value;
    $('#ndv-gsel').innerHTML = gs.map((g) => `<option value="${esc(g)}">${esc(g)}</option>`).join('') + `<option value="__new">+ مجموعة جديدة…</option><option value="__none">بدون مجموعة (شيلها من المجموعة)</option>`;
    if (cur && [...$('#ndv-gsel').options].some((o) => o.value === cur)) $('#ndv-gsel').value = cur;
    $('#ndv-gnew').style.display = $('#ndv-gsel').value === '__new' ? '' : 'none';
    const keep = new Set(pickedBranches());
    $('#ndv-blist').innerHTML = S.branches.map((b) => `<label class="ndv-chip"><input type="checkbox" value="${b.id}" ${keep.has(b.id) ? 'checked' : ''}>${esc(b.name)}</label>`).join('');
    $('#ndv-blist').querySelectorAll('input').forEach((i) => (i.onchange = updateCounts));
  }
  function renderList() {
    if (!P) return;
    const vs = visible();
    $('#ndv-list').innerHTML = vs.length ? vs.map((d) => {
      const g = groupOf(d), bids = branchIdsOf(d), all = S.branches.length && S.branches.every((b) => bids.includes(b.id));
      return `<div class="ndv-item ${S.open === d.id ? 'on' : ''}"><label class="ndv-row"><input type="checkbox" data-id="${d.id}" ${S.sel.has(d.id) ? 'checked' : ''} ${S.busy ? 'disabled' : ''}>
        <span class="ndv-name">${esc(d.name || '—')}<div class="ndv-muted">${esc(TYPE_AR[d.type] || d.type || '')}${d.platform ? ' · ' + esc(d.platform) : ''}${d.presence === 'online' ? ' · <span style="color:#1f8a4c">أونلاين</span>' : ''}</div></span>
        <span style="flex:1">${g ? `<span class="ndv-tag blue">${esc(g)}</span>` : '<span class="ndv-tag">بدون مجموعة</span>'} ${all ? '<span class="ndv-tag green">كل الفروع</span>' : bids.length ? bids.map((id) => `<span class="ndv-tag">${esc(brName(id))}</span>`).join('') : '<span class="ndv-tag red">من غير فروع</span>'}</span>
        ${d.access_status && d.access_status !== 'approved' ? `<span class="ndv-tag red">${esc(STATUS_AR[d.access_status] || d.access_status)}</span>` : ''}
        ${d.admin_note ? `<span class="ndv-muted" title="${esc(d.admin_note)}">📝 ${esc(String(d.admin_note).slice(0, 24))}</span>` : ''}
        ${d.type === 'cashier' && d.payments_disabled ? '<span class="ndv-tag red">مش بيستلم مدفوعات</span>' : ''}
        <button class="ndv-btn ${S.open === d.id ? '' : 'ghost'} sm ndv-edit-btn" data-edit="${d.id}" type="button">${S.open === d.id ? 'قفل' : 'تعديل'}</button>
      </label>${S.open === d.id ? editor(d) : ''}</div>`;
    }).join('') : '<div class="ndv-empty">مفيش أجهزة بالفلاتر دي</div>';
    $('#ndv-list').querySelectorAll('[data-edit]').forEach((b) => (b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); S.open = S.open === b.dataset.edit ? null : b.dataset.edit; renderList(); }));
    if (S.open) wireEditor(S.devices.find((d) => d.id === S.open));
    $('#ndv-list').querySelectorAll('input[data-id]').forEach((c) => (c.onchange = () => { c.checked ? S.sel.add(c.dataset.id) : S.sel.delete(c.dataset.id); updateCounts(); }));
    $('#ndv-all').checked = vs.length > 0 && vs.every((d) => S.sel.has(d.id));
    updateCounts();
  }
  function updateCounts() {
    if (!P) return;
    const n = chosen().length, vs = visible().length;
    $('#ndv-sum').textContent = `${S.devices.length} جهاز · المعروض ${vs} · محدد ${n}`;
    const gv = $('#ndv-gsel').value, gOk = gv && (gv !== '__new' || $('#ndv-gnew').value.trim());
    $('#ndv-gapply').disabled = S.busy || !n || !gOk;
    $('#ndv-gapply').textContent = `طبّق المجموعة (${n})`;
    const bOk = mode() === 'all' ? S.branches.length > 0 : pickedBranches().length > 0;
    $('#ndv-bapply').disabled = S.busy || !n || !bOk;
    $('#ndv-bapply').textContent = `طبّق الفروع (${n})`;
    ['#ndv-bnote-go', '#ndv-pay-on', '#ndv-pay-off', '#ndv-brevoke'].forEach((s) => ($(s).disabled = S.busy || !n));
    if (mode() === 'pick') $('#ndv-bophint').textContent = { set: 'كل جهاز محدد هيبقى عليه الفروع دي بس.', add: 'الفروع دي هتتضاف على فروع كل جهاز.', remove: 'الفروع دي هتتشال من كل جهاز (الجهاز لازم يفضل عليه فرع واحد على الأقل).' }[bop()];
  }

  /* ---------- تعديل جهاز واحد ---------- */
  function editor(d) {
    const g = groupOf(d), bids = branchIdsOf(d), st = d.access_status || 'approved';
    const gs = groups();
    return `<div class="ndv-ed" id="ndv-ed">
      <label class="ndv-f">الاسم<div class="ln"><input type="text" id="ed-name" maxlength="64" value="${esc(d.name || '')}"><button class="ndv-btn sm" data-act="name" type="button">حفظ</button></div></label>
      <label class="ndv-f">ملاحظة<div class="ln"><input type="text" id="ed-note" value="${esc(d.admin_note || '')}" placeholder="فاضي = مفيش"><button class="ndv-btn sm" data-act="note" type="button">حفظ</button></div></label>
      <label class="ndv-f">المجموعة<div class="ln"><select id="ed-group"><option value="__none" ${!g ? 'selected' : ''}>بدون مجموعة</option>${gs.map((x) => `<option value="${esc(x)}" ${x === g ? 'selected' : ''}>${esc(x)}</option>`).join('')}<option value="__new">+ مجموعة جديدة…</option></select><input type="text" id="ed-gnew" placeholder="اسم المجموعة" style="display:none"><button class="ndv-btn sm" data-act="group" type="button">نقل</button></div></label>
      ${d.type === 'cashier' ? `<label class="ndv-f">المدفوعات<div class="ln" style="min-height:38px"><label class="ndv-sw"><input type="checkbox" id="ed-pay" ${d.payments_disabled ? '' : 'checked'}>استلام المدفوعات على الكاشير ده</label></div></label>` : '<div></div>'}
      <div class="ndv-f full">الفروع
        <div class="ndv-chips" id="ed-br"><label class="ndv-chip"><input type="checkbox" id="ed-ball" ${S.branches.length && S.branches.every((b) => bids.includes(b.id)) ? 'checked' : ''}>كل الفروع</label>${S.branches.map((b) => `<label class="ndv-chip"><input type="checkbox" value="${b.id}" ${bids.includes(b.id) ? 'checked' : ''}>${esc(b.name)}</label>`).join('')}</div>
        <div><button class="ndv-btn sm" data-act="branches" type="button">حفظ الفروع</button></div>
      </div>
      <div class="full" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;border-top:1px solid #eae8ed;padding-top:10px">
        <span class="ndv-muted" style="flex:1">الحالة: <b>${esc(STATUS_AR[st] || st)}</b>${d.approved_by_name ? ' · وافق عليه ' + esc(d.approved_by_name) : ''}${d.last_seen_at ? ' · آخر ظهور ' + esc(new Date(d.last_seen_at).toLocaleString('ar-EG')) : ''}</span>
        ${st === 'approved' ? '<button class="ndv-btn danger sm" data-act="revoke" type="button">إلغاء الوصول</button>' : ''}
        ${st !== 'approved' ? '<button class="ndv-btn ok sm" data-act="approve" type="button">قبول بالفروع المختارة</button>' : ''}
        ${st === 'requested' || st === 'pending' ? '<button class="ndv-btn danger sm" data-act="reject" type="button">رفض</button>' : ''}
      </div>
    </div>`;
  }
  function wireEditor(d) {
    const ed = P && P.querySelector('#ndv-ed'); if (!ed || !d) return;
    const all = ed.querySelector('#ed-ball'), boxes = [...ed.querySelectorAll('#ed-br input[value]')];
    all.onchange = () => boxes.forEach((b) => (b.checked = all.checked));
    boxes.forEach((b) => (b.onchange = () => (all.checked = boxes.every((x) => x.checked))));
    ed.querySelector('#ed-group').onchange = (e) => (ed.querySelector('#ed-gnew').style.display = e.target.value === '__new' ? '' : 'none');
    const pay = ed.querySelector('#ed-pay');
    if (pay) pay.onchange = () => one(d, 'payments', { payments_disabled: !pay.checked }, pay.checked ? 'بقى يستلم مدفوعات' : 'مابقاش يستلم مدفوعات');
    ed.querySelectorAll('input[type=text]').forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); const b = i.parentElement.querySelector('[data-act]'); if (b) b.click(); } }));
    ed.querySelectorAll('[data-act]').forEach((b) => (b.onclick = (e) => {
      e.preventDefault(); e.stopPropagation();
      const a = b.dataset.act;
      if (a === 'name') { const v = ed.querySelector('#ed-name').value.trim().slice(0, 64); if (!v) return toast('الاسم مايبقاش فاضي', true); if (v === d.name) return; return one(d, 'الاسم', { name: v }, `«${d.name}» ← «${v}»`); }
      if (a === 'note') { const v = ed.querySelector('#ed-note').value.trim().slice(0, 500); if (v === (d.admin_note || '')) return; return one(d, 'ملاحظة', { admin_note: v || null }, v ? 'اتحفظت الملاحظة' : 'اتمسحت الملاحظة'); }
      if (a === 'group') {
        const gv = ed.querySelector('#ed-group').value, v = gv === '__none' ? null : gv === '__new' ? ed.querySelector('#ed-gnew').value.trim().slice(0, 60) : gv;
        if (gv === '__new' && !v) return toast('اكتب اسم المجموعة', true);
        if ((groupOf(d) || null) === (v || null)) return;
        return one(d, 'المجموعة', { group_name: v }, v ? `اتنقل لـ «${v}»` : 'اتشال من المجموعة');
      }
      if (a === 'branches' || a === 'approve') {
        const ids = boxes.filter((x) => x.checked).map((x) => x.value);
        if (!ids.length) return toast('اختار فرع واحد على الأقل', true);
        if (a === 'branches') { if (branchIdsOf(d).slice().sort().join() === ids.slice().sort().join()) return; return one(d, 'الفروع', { branch_ids: ids }, ids.map(brName).join('، ')); }
        if (!confirm(`قبول «${d.name}» على: ${ids.map(brName).join('، ')}؟`)) return;
        return one(d, 'قبول', null, 'اتقبل', () => ax().$post(`/api/v1/branch/devices/${d.id}/approve`, { branch_ids: ids }));
      }
      if (a === 'revoke') { if (!confirm(`إلغاء وصول «${d.name}»؟\nالجهاز هيخرج ومش هيشتغل لحد ما يطلب دخول تاني وتوافق عليه.`)) return; return one(d, 'إلغاء الوصول', null, 'اتلغى وصوله', () => ax().$post(`/api/v1/branch/devices/${d.id}/revoke`, {})); }
      if (a === 'reject') { const why = prompt(`سبب رفض «${d.name}» (اختياري):`, ''); if (why === null) return; return one(d, 'رفض', null, 'اترفض', () => ax().$post(`/api/v1/branch/devices/${d.id}/reject`, { reason: why.trim() || null })); }
    }));
  }
  async function one(d, what, body, okText, call) {
    if (S.busy) return;
    S.busy = true;
    try {
      if (call) await call(); else await ax().$put(`/api/v1/branch/devices/update/${d.id}`, body);
      log(`✓ ${d.name}: ${what} — ${okText}`); toast(`${d.name}: ${okText}`);
    } catch (e) { log(`✖ ${d.name}: ${what} — ${errMsg(e)}`); toast(errMsg(e), true); }
    S.busy = false;
    await load();
  }
  function toast(msg, bad) {
    const t = document.createElement('div');
    t.style.cssText = `position:fixed;bottom:24px;left:50%;transform:translateX(-50%);background:${bad ? '#b42025' : '#2f3349'};color:#fff;padding:10px 18px;border-radius:8px;z-index:100000;font-family:'IBM Plex Sans Arabic',sans-serif;font-size:14px;direction:rtl`;
    t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), 3000);
  }

  /* ---------- تنفيذ ---------- */
  async function run(op, retry, arg) {
    let list = chosen();
    if (!list.length || S.busy) return;
    let target, label;
    if (op === 'pay') { list = list.filter((d) => d.type === 'cashier'); if (!list.length) return toast('مفيش كاشير في المحدد', true); target = arg; label = arg ? 'يستلم مدفوعات' : 'مايستلمش مدفوعات'; }
    else if (op === 'note') { target = $('#ndv-bnote').value.trim().slice(0, 500) || null; label = target ? `الملاحظة: «${target}»` : 'مسح الملاحظة'; }
    else if (op === 'revoke') {
      list = list.filter((d) => (d.access_status || 'approved') === 'approved'); if (!list.length) return toast('مفيش أجهزة مقبولة في المحدد', true);
      label = 'إلغاء الوصول';
      if (!retry) {
        if (!confirm(`هتلغي وصول ${list.length} جهاز:\n${list.slice(0, 12).map((d) => '• ' + d.name).join('\n')}${list.length > 12 ? `\n… و${list.length - 12} كمان` : ''}\n\nالأجهزة دي هتخرج ومش هتشتغل لحد ما تطلب دخول تاني وتوافق عليها. تكمل؟`)) return;
        if (list.length > 2) { const t = prompt(`للتأكيد اكتب عدد الأجهزة (${list.length}):`); if (t === null || String(t).trim() !== String(list.length)) return toast('اتلغى — الرقم مش مطابق', true); }
      }
    }
    else if (op === 'group') {
      const gv = $('#ndv-gsel').value;
      target = gv === '__none' ? null : gv === '__new' ? $('#ndv-gnew').value.trim().slice(0, 60) : gv;
      label = target ? `المجموعة «${target}»` : 'بدون مجموعة';
    } else {
      const all = S.branches.map((b) => b.id), picked = pickedBranches();
      target = mode() === 'all' ? { op: 'set', ids: all } : { op: bop(), ids: picked };
      label = mode() === 'all' ? `كل الفروع (${all.length})` : `${{ set: 'بالظبط', add: 'ضيف', remove: 'شيل' }[bop()]}: ${picked.map(brName).join('، ')}`;
    }
    if (!retry && op !== 'revoke' && !confirm(`هتطبّق على ${list.length} جهاز:\n${{ group: 'المجموعة ← ', branches: 'الفروع ← ', note: '', pay: '' }[op]}${label}\n\n${list.slice(0, 10).map((d) => '• ' + d.name).join('\n')}${list.length > 10 ? `\n… و${list.length - 10} كمان` : ''}\n\nتكمل؟`)) return;
    S.busy = true; S.stop = false; S.report = []; S.failed = []; S.lastOp = op; S.lastArg = arg;
    $('#ndv-log').textContent = ''; $('#ndv-stop').style.display = ''; renderList();
    let ok = 0, fail = 0, skip = 0;
    for (const d of list) {
      if (S.stop) { log('⏹ اتوقف.'); break; }
      try {
        if (op === 'pay') {
          const before = d.payments_disabled ? 'مايستلمش' : 'يستلم', after = target ? 'يستلم' : 'مايستلمش';
          if (!d.payments_disabled === target) { skip++; S.report.push({ name: d.name, type: d.type, op: 'مدفوعات', before, after, ok: true, why: 'هو كده بالفعل' }); continue; }
          await ax().$put(`/api/v1/branch/devices/update/${d.id}`, { payments_disabled: !target }); ok++;
          S.report.push({ name: d.name, type: d.type, op: 'مدفوعات', before, after, ok: true });
        } else if (op === 'note') {
          const before = d.admin_note || '—', after = target || '—';
          if ((d.admin_note || null) === target) { skip++; S.report.push({ name: d.name, type: d.type, op: 'ملاحظة', before, after, ok: true, why: 'هو كده بالفعل' }); continue; }
          await ax().$put(`/api/v1/branch/devices/update/${d.id}`, { admin_note: target }); ok++;
          S.report.push({ name: d.name, type: d.type, op: 'ملاحظة', before, after, ok: true });
        } else if (op === 'revoke') {
          await ax().$post(`/api/v1/branch/devices/${d.id}/revoke`, {}); ok++;
          S.report.push({ name: d.name, type: d.type, op: 'إلغاء الوصول', before: 'مقبول', after: 'ملغي وصوله', ok: true });
        } else if (op === 'group') {
          const before = groupOf(d) || 'بدون مجموعة', after = target || 'بدون مجموعة';
          if ((groupOf(d) || null) === (target || null)) { skip++; S.report.push({ name: d.name, type: d.type, op: 'مجموعة', before, after, ok: true, why: 'هو كده بالفعل' }); continue; }
          await ax().$put(`/api/v1/branch/devices/update/${d.id}`, { group_name: target });
          d.group_name = target; ok++;
          S.report.push({ name: d.name, type: d.type, op: 'مجموعة', before, after, ok: true });
        } else {
          const cur = branchIdsOf(d);
          let next = target.op === 'set' ? target.ids.slice() : target.op === 'add' ? [...new Set(cur.concat(target.ids))] : cur.filter((id) => !target.ids.includes(id));
          // نحافظ على ترتيب فروع الكونسول
          next = S.branches.map((b) => b.id).filter((id) => next.includes(id)).concat(next.filter((id) => !S.branches.some((b) => b.id === id)));
          const before = cur.map(brName).join('، ') || '—', after = next.map(brName).join('، ') || '—';
          if (!next.length) { fail++; S.failed.push(d.id); S.report.push({ name: d.name, type: d.type, op: 'فروع', before, after, ok: false, why: 'الجهاز لازم يفضل عليه فرع واحد على الأقل' }); log(`✖ ${d.name}: مش هيفضل عليه ولا فرع — اتخطّى`); continue; }
          if (cur.slice().sort().join() === next.slice().sort().join()) { skip++; S.report.push({ name: d.name, type: d.type, op: 'فروع', before, after, ok: true, why: 'هو كده بالفعل' }); continue; }
          await ax().$put(`/api/v1/branch/devices/update/${d.id}`, { branch_ids: next });
          d.branch_ids = next; ok++;
          S.report.push({ name: d.name, type: d.type, op: 'فروع', before, after, ok: true });
        }
        log(`✓ ${d.name}`);
      } catch (e) {
        fail++; S.failed.push(d.id);
        S.report.push({ name: d.name, type: d.type, op: { group: 'مجموعة', branches: 'فروع', note: 'ملاحظة', pay: 'مدفوعات', revoke: 'إلغاء الوصول' }[op], before: '', after: '', ok: false, why: errMsg(e) });
        log(`✖ ${d.name}: ${errMsg(e)}`);
      }
      $('#ndv-sum').textContent = `بطبّق… ${ok + fail + skip} من ${list.length}`;
      await sleep(80);
    }
    S.busy = false; $('#ndv-stop').style.display = 'none';
    log(`خلص. اتغيّر: ${ok}${skip ? ` | كان كده بالفعل: ${skip}` : ''} | فشل: ${fail}`);
    $('#ndv-after').style.display = 'flex'; $('#ndv-retry').style.display = S.failed.length ? '' : 'none';
    await load(); // نتأكد من السيستم
  }

  setInterval(() => { if (document.body && document.querySelector('#__nuxt')) mountFab(); }, 800);
})();

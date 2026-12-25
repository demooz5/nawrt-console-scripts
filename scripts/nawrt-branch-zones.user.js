// ==UserScript==
// @name         Nawrt – زونات التوصيل في الفرع (مشغول / الرسوم / وقت التوصيل)
// @namespace    mahmoud.nawrt.tools
// @version      2.0
// @updateURL    https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-branch-zones.user.js
// @downloadURL  https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-branch-zones.user.js
// @description  اختار فرع وزونات، واعمل الزونات مشغولة أو عدّل الرسوم والمدة والحد الأدنى أو فعّل/عطّل، أو انقل/انسخ زونات بكل بياناتها لفرع تاني — من أي صفحة
// @match        https://console.kattoya.com/*
// @match        https://console.nawrt.com/*
// @match        https://admin-area.kattoya.com/*
// @match        https://admin-area.nawrt.com/*
// @run-at       document-start
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      api.kattoya.com
// @connect      api.nawrt.com
// ==/UserScript==

(function () {
  'use strict';

  const API_HOST = /(^|\.)nawrt\.com$/.test(location.host) ? 'api.nawrt.com' : 'api.kattoya.com'; // برودكشن أو ستيج
  const ENV = API_HOST === 'api.nawrt.com' ? 'prod' : 'stage';
  const IS_ADMIN = /^admin-area\./.test(location.host);
  const W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window; // الصفحة نفسها (عشان نلقط طلباتها)
  const ADM_KEY = 'admin_hdrs_' + ENV;
  const API = 'https://' + API_HOST;
  const PANEL_ID = 'nawrt-zones-panel';
  const FAB_ID = 'nawrt-zones-fab';
  const STYLE_ID = 'nzz-style';

  // ---------- التقاط هيدرز التطبيق ----------
  let HDRS = null;
  const origFetch = W.fetch.bind(W);
  W.fetch = function (input, init) {
    try {
      const url = typeof input === 'string' ? input : input && input.url;
      if (url && url.indexOf(API_HOST) !== -1) {
        const h = {};
        const src = (init && init.headers) || (input && typeof input === 'object' && input.headers) || null;
        if (src && typeof src.forEach === 'function' && typeof src.get === 'function') src.forEach((v, k) => (h[k.toLowerCase()] = v));
        else if (src) Object.keys(src).forEach((k) => (h[k.toLowerCase()] = src[k]));
        if (h['x-authorization-employee-token'] && (IS_ADMIN || !HDRS || !HDRS['x-tenant'] || h['x-tenant'])) {
          HDRS = h;
          // في الأدمن: بنحفظ صلاحية الأدمن عشان الكونسول يقدر يضيف الزونات للزونات المسموحة للتاجر
          if (IS_ADMIN) { try { GM_setValue(ADM_KEY, { h, t: Date.now() }); } catch (e) { /* ignore */ } }
        }
      }
    } catch (e) { /* ignore */ }
    return origFetch.apply(W, arguments);
  };
  if (IS_ADMIN) return; // في الأدمن السكريبت ده بيلقط الصلاحية بس، من غير أي واجهة

  // ---------- ربط الأدمن: الزونات المسموحة للتاجر (Allowed zones) ----------
  const admRec = () => { try { return GM_getValue(ADM_KEY, null); } catch (e) { return null; } };
  function adminApi(path, method, body) {
    const rec = admRec();
    if (!rec || !rec.h) return Promise.reject(new Error('مش متوصل بالأدمن — افتح ' + (ENV === 'prod' ? 'admin-area.nawrt.com' : 'admin-area.kattoya.com') + ' مرة في نفس المتصفح'));
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: method || 'GET', url: API + path,
        headers: Object.assign({}, rec.h, { 'content-type': 'application/json', accept: 'application/json' }),
        data: body ? JSON.stringify(body) : undefined,
        onload: (r) => {
          let j = null; try { j = JSON.parse(r.responseText); } catch (e) { /* ignore */ }
          if (r.status >= 200 && r.status < 300) resolve(j);
          else reject(new Error((r.status === 401 || r.status === 403 ? 'صلاحية الأدمن انتهت — افتح الأدمن تاني' : 'HTTP ' + r.status) + (j && j.message ? ' – ' + j.message : '')));
        },
        onerror: () => reject(new Error('تعذّر الاتصال بالأدمن')),
      });
    });
  }
  let SLUG = null;
  function tenantSlug() {
    if (SLUG) return SLUG;
    try { const st = W.document.querySelector('#__nuxt').__vue_app__.config.globalProperties.$store.state; const s = (st.merchantProfile && st.merchantProfile.tenant && st.merchantProfile.tenant.slug) || (st.tenant && st.tenant.name); if (s) return (SLUG = s); } catch (e) { /* ignore */ }
    if (HDRS && HDRS['x-tenant']) SLUG = HDRS['x-tenant'];
    return SLUG;
  }
  // بيتأكد إن الزونات دي من ضمن الزونات المسموحة للتاجر في الأدمن، ويضيف الناقص (من غير ما يشيل أي حاجة)
  async function syncAllowed(ids, log) {
    ids = [...new Set(ids.filter(Boolean))];
    if (!ids.length) return;
    const slug = tenantSlug();
    if (!slug) return log('⚠ ربط الأدمن: ما عرفتش slug التاجر.');
    try {
      const cur = new Set(((await adminApi('/api/v1/branch/op/tenant-areas/' + encodeURIComponent(slug))) || {}).data || []);
      const miss = ids.filter((x) => !cur.has(x));
      if (!miss.length) { log(`✔ الأدمن: الزونات دي مسموحة لـ «${slug}» بالفعل.`); return true; }
      await adminApi('/api/v1/branch/op/tenant-areas/' + encodeURIComponent(slug), 'PUT', { area_ids: [...cur, ...miss] });
      const after = new Set(((await adminApi('/api/v1/branch/op/tenant-areas/' + encodeURIComponent(slug))) || {}).data || []);
      const added = miss.filter((x) => after.has(x)).length, lost = [...cur].filter((x) => !after.has(x)).length;
      log(`✔ الأدمن: اتضاف ${added} زون للزونات المسموحة لـ «${slug}» (بقى عنده ${after.size}).` + (added < miss.length ? ` ⚠ ${miss.length - added} ما اتضافتش.` : '') + (lost ? ` ⚠ ${lost} زون قديمة مش ظاهرة بعد الحفظ!` : ''));
      return added > 0;
    } catch (e) { log('⚠ ربط الأدمن: ' + e.message); return false; }
  }
  // بيدوّر على الزون في الأدمن بمدينتها واسمها (للشيت اللي مفيهوش area_id)
  let ADM_CITIES = null; const ADM_AREAS = new Map();
  async function adminFindZone(name, cityName) {
    if (!ADM_CITIES) {
      ADM_CITIES = [];
      for (let pg = 1; pg <= 10; pg++) {
        const j = await adminApi(`/api/v1/branch/op/cities?page=${pg}&per_page=100`);
        ((j && j.data) || []).forEach((c) => ADM_CITIES.push({ id: c.id, ar: (c.names && c.names.ar) || c.name || '', en: (c.names && c.names.en) || c.name || '' }));
        if (!j || !j.meta || pg >= (j.meta.last_page || 1)) break;
      }
    }
    const cn = norm(cityName);
    const city = ADM_CITIES.find((c) => norm(c.ar) === cn || norm(c.en) === cn) || (ADM_CITIES.filter((c) => norm(c.ar).includes(cn) || norm(c.en).includes(cn)).length === 1 ? ADM_CITIES.find((c) => norm(c.ar).includes(cn) || norm(c.en).includes(cn)) : null);
    if (!city) return { err: 'المدينة مش موجودة في الأدمن: ' + (cityName || 'فاضية') };
    if (!ADM_AREAS.has(city.id)) { const j = await adminApi(`/api/v1/branch/op/cities/${city.id}?areas=1`); ADM_AREAS.set(city.id, (((j && j.data) || {}).areas || []).map((a) => ({ id: a.id, ar: (a.names && a.names.ar) || a.name || '', en: (a.names && a.names.en) || '' }))); }
    const n = norm(name), m = ADM_AREAS.get(city.id).filter((a) => norm(a.ar) === n || norm(a.en) === n);
    if (m.length === 1) return { id: m[0].id, city: city.ar || city.en };
    return { err: m.length ? `فيه ${m.length} زون بنفس الاسم في «${city.ar || city.en}»` : `مش موجودة في مدينة «${city.ar || city.en}» في الأدمن` };
  }

  async function api(path, opts) {
    if (!HDRS) throw new Error('لسه ما التقطتش بيانات الدخول — اعمل Refresh للصفحة وجرّب تاني');
    const headers = Object.assign({ 'content-type': 'application/json' }, HDRS);
    const r = await origFetch(API + path, Object.assign({ headers }, opts || {}));
    let j = null;
    try { j = await r.json(); } catch (e) { /* no body */ }
    if (!r.ok) throw new Error(`HTTP ${r.status}` + (j && j.message ? ` – ${j.message}` : ''));
    return j;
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

  // ---------- البيانات ----------
  async function loadBranches() {
    const j = await api('/api/v1/branch/branches');
    return (j.data || []).map((b) => ({ id: b.id, name: lname(b.name) }));
  }

  // زي ما الموقع بيعمل: قائمة الزونات المتاحة + إعدادات الفرع (branch_areas)
  async function loadZones(branchId) {
    const [info, avail] = await Promise.all([
      api(`/api/v1/branch/branches/${branchId}?new=1`),
      api(`/api/v1/branch/branch-areas/available/${branchId}`),
    ]);
    const list = (avail && avail.data) || [];
    if (!list.length) throw new Error('مفيش زونات متاحة للفرع ده');
    const ba = new Map();
    ((info && info.branch_areas) || []).filter((x) => !x.deleted_at).forEach((x) => ba.set(x.area_id, x));
    return list.map((a) => {
      const r = ba.get(a.id) || {};
      return {
        id: a.id,
        name: a.name,
        ar: (a.names && a.names.ar) || '',
        en: (a.names && a.names.en) || '',
        city: a.city_name || '',
        cityId: a.city_id || '',
        status: r.status ? 1 : 0,
        time: Number(r.delivery_time) || 0,
        fee: Number(r.delivery_fee) || 0,
        min: Number(r.delivery_minimum) || 0,
        minFee: Number(r.delivery_fee_under_minimum) || 0,
        busy_to: r.busy_to || null,
        locked: !!a.enabled_on_sibling && !r.status, // مفعّلة في فرع تاني
      };
    });
  }

  // نفس صيغة الموقع: UTC بصيغة "YYYY-MM-DD HH:mm:ss"
  const fmtUtc = (d) => d.toISOString().slice(0, 19).replace('T', ' ');
  function busyUntil(code) {
    const now = Date.now();
    if (code === 'forever') return fmtUtc(new Date(now + 730 * 86400000));
    return fmtUtc(new Date(now + parseInt(code, 10) * 60000));
  }
  const isBusy = (z) => !!z.busy_to && new Date(z.busy_to.replace(' ', 'T') + 'Z').getTime() > Date.now();
  const round2 = (n) => Math.max(0, Math.round(n * 100) / 100);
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

  // ---------- قراءة ملف Excel (.xlsx) من غير مكتبات ----------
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

  const toArea = (z) => ({ area_id: z.id, delivery_time: z.time, delivery_fee: z.fee, delivery_minimum: z.min, delivery_fee_under_minimum: z.minFee, status: z.status, busy_to: z.busy_to });

  // ---------- الواجهة (هوية نورت) ----------
  const ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="{S}" height="{S}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>';
  const icon = (n) => ICON.replace(/\{S\}/g, n);

  function injectStyle() {
    if (document.getElementById(STYLE_ID) || !document.head) return;
    const st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = `
#${FAB_ID}{position:fixed;left:16px;bottom:128px;z-index:99998;width:46px;height:46px;border-radius:50%;border:0;padding:0;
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

#${PANEL_ID} .nhp-badge--on{background:rgba(22,163,74,.12);color:#15803d}
#${PANEL_ID} .nhp-badge--off{background:#f1f5f9;color:#64748b}
#${PANEL_ID} .nhp-card-main{flex:1;min-width:0}
#${PANEL_ID} .nhp-meta{font-size:11px;color:#64748b;margin-top:2px}
#${PANEL_ID} .nhp-card--off .nhp-card-name{color:#94a3b8}
#${PANEL_ID} .nhp-bd{display:none;margin-top:6px}
#${PANEL_ID}:has(input[name=nhp-busy][value=busy]:checked) .nhp-bd{display:block}
#${PANEL_ID}:has(input[name=nhp-fee][value=none]:checked) .nhp-feeval{display:none}
#${PANEL_ID} .nhp-two{display:grid;grid-template-columns:1fr 1fr;gap:8px}
#${PANEL_ID} .nhp-lbl{font-size:12px;font-weight:600;color:#475569;margin-bottom:3px}
#${PANEL_ID} .nhp-box{position:relative}
#${PANEL_ID} .nsh-dlg{position:absolute;inset:0;z-index:5;display:none;background:#fff;border-radius:16px;flex-direction:column}
#${PANEL_ID} .nsh-dlg.is-open{display:flex}
#${PANEL_ID} .nsh-box{display:flex;flex-direction:column;height:100%}
#${PANEL_ID} .nsh-body{flex:1;min-height:0;display:flex}
#${PANEL_ID} .nsh-side{width:330px;flex:none;display:flex;flex-direction:column;gap:8px;padding:16px 20px;background:var(--subtle_bg,#f5f5f9);border-inline-end:1px solid #eef0f4;overflow:auto}
#${PANEL_ID} .nsh-side textarea{height:220px;resize:vertical;direction:ltr;text-align:left;font-family:ui-monospace,Consolas,monospace;font-size:12px;font-weight:500;line-height:1.6}
#${PANEL_ID} .nsh-drop.is-over textarea{border:2px dashed var(--primary_color,#b42025)}
#${PANEL_ID} .nsh-main{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;gap:10px;padding:16px 20px}
#${PANEL_ID} .nsh-list{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:6px}
#${PANEL_ID} .nsh-row{display:grid;grid-template-columns:28px minmax(0,1fr) minmax(0,1.4fr) minmax(0,.9fr) 64px 210px;gap:8px;align-items:center;padding:8px 10px;border:1px solid var(--border_color,#eae8ed);border-radius:12px;background:#fff;font-size:13px}
#${PANEL_ID} .nsh-row > *{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#${PANEL_ID} .nsh-head{border-color:transparent;font-size:11px;font-weight:700;color:#64748b;padding-top:0;padding-bottom:0;position:sticky;top:0;z-index:1}
#${PANEL_ID} .nsh-row .nhp-badge{justify-self:stretch;text-align:center}
#${PANEL_ID} .nhp-badge--ok{background:rgba(22,163,74,.12);color:#15803d}
#${PANEL_ID} .nhp-badge--bad{background:rgba(220,38,38,.12);color:#b91c1c}
#${PANEL_ID} .nhp-badge--mid{background:rgba(245,158,11,.14);color:#b45309}
#${PANEL_ID} .nhp-badge--wait{background:#f1f5f9;color:#64748b}
`;
    document.head.appendChild(st);
  }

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
            <div class="nhp-eyebrow">الفرع · مناطق التوصيل</div>
            <div class="nhp-title">زونات التوصيل في الفرع</div>
          </div>
          <div class="nhp-x">
            <button class="nhp-btn nhp-btn--ghost" id="nhp-sheet-open" type="button" style="padding:7px 14px;font-size:13px">تسعير من شيت (كل الفروع)</button>
            <button class="nhp-icon-btn" id="nhp-refresh" title="تحديث">⟳</button>
            <button class="nhp-icon-btn" id="nhp-close" title="إغلاق (Esc)">✕</button>
          </div>
        </div>
        <div class="nhp-body">
          <aside class="nhp-side">
            <label class="nhp-chip" style="align-self:flex-start"><input type="checkbox" id="nhp-adm" checked> ضيف الزونات المفعّلة للزونات المسموحة للتاجر في الأدمن</label>
            <div class="nhp-hint" id="nhp-adm-st"></div>
            <div class="nhp-sec">١) الفرع</div>
            <div class="nhp-chips" id="nhp-branches"><span class="nhp-hint">جاري التحميل...</span></div>
            <button class="nhp-btn nhp-btn--ghost" id="nhp-sheet-branch" type="button" style="flex:none;padding:8px 14px;font-size:13px" disabled>تسعير الفرع ده من شيت (اسم الزون + السعر)</button>
            <button class="nhp-btn nhp-btn--ghost" id="nhp-exp-all" type="button" style="flex:none;padding:8px 14px;font-size:13px">⬇ نزّل زونات كل الفروع بأسعارها (Excel)</button>
            <label class="nhp-chip" style="align-self:flex-start;font-size:12px"><input type="checkbox" id="nhp-exp-off"> ومعاها الزونات المقفولة</label>

            <div class="nhp-sec">٢) مشغول</div>
            <div class="nhp-chips">
              <label class="nhp-chip"><input type="radio" name="nhp-busy" value="none" checked>بدون تغيير</label>
              <label class="nhp-chip"><input type="radio" name="nhp-busy" value="busy">مشغول</label>
              <label class="nhp-chip"><input type="radio" name="nhp-busy" value="clear">إلغاء مشغول</label>
            </div>
            <div class="nhp-bd nhp-chips">
              <label class="nhp-chip"><input type="radio" name="nhp-bd" value="60" checked>ساعة</label>
              <label class="nhp-chip"><input type="radio" name="nhp-bd" value="180">3 ساعات</label>
              <label class="nhp-chip"><input type="radio" name="nhp-bd" value="1440">يوم</label>
              <label class="nhp-chip"><input type="radio" name="nhp-bd" value="forever">لحد ما أرجّعها</label>
            </div>

            <div class="nhp-sec">٣) تفعيل الزون</div>
            <div class="nhp-chips">
              <label class="nhp-chip"><input type="radio" name="nhp-en" value="none" checked>بدون تغيير</label>
              <label class="nhp-chip"><input type="radio" name="nhp-en" value="on">تفعيل</label>
              <label class="nhp-chip"><input type="radio" name="nhp-en" value="off">تعطيل</label>
            </div>

            <div class="nhp-sec">٤) رسوم التوصيل</div>
            <div class="nhp-chips">
              <label class="nhp-chip"><input type="radio" name="nhp-fee" value="none" checked>بدون تغيير</label>
              <label class="nhp-chip"><input type="radio" name="nhp-fee" value="fixed">سعر ثابت</label>
              <label class="nhp-chip"><input type="radio" name="nhp-fee" value="pct">± %</label>
              <label class="nhp-chip"><input type="radio" name="nhp-fee" value="add">± مبلغ</label>
            </div>
            <div class="nhp-feeval"><input class="nhp-val" id="nhp-feeval" type="number" step="any" placeholder="القيمة (سالب للخصم)"></div>

            <div class="nhp-sec">٥) مدة التوصيل (دقيقة)</div>
            <input class="nhp-val" id="nhp-time" type="number" min="0" step="1" placeholder="سيبها فاضية = بدون تغيير">

            <div class="nhp-sec">٦) الحد الأدنى للطلب (ج)</div>
            <input class="nhp-val" id="nhp-min" type="number" min="0" step="any" placeholder="سيبها فاضية = بدون تغيير">

            <div class="nhp-sec">٧) رسوم الطلب الأقل من الحد الأدنى (ج)</div>
            <input class="nhp-val" id="nhp-minfee" type="number" min="0" step="any" placeholder="سيبها فاضية = بدون تغيير">

            <div class="nhp-log" id="nhp-log"></div>
            <button class="nhp-btn nhp-btn--ghost" id="nhp-xlsx" type="button" style="display:none;flex:none">نزّل تقرير آخر عملية (Excel)</button>
            <div class="nhp-actions">
              <button class="nhp-btn nhp-btn--primary" id="nhp-run">تنفيذ (0)</button>
            </div>
            <div class="nhp-hint">التغيير بيتحفظ في طلب واحد لكل الزونات المحددة. ممكن يحتاج موافقة إدارة نورت.</div>

            <div class="nhp-sec" style="margin-top:14px;padding-top:12px;border-top:1px solid #e2e8f0">٨) نقل / نسخ الزونات المحددة لفرع تاني</div>
            <select class="nhp-val" id="nhp-to" style="font-size:14px"><option value="">— الفرع اللي هتروح له —</option></select>
            <div class="nhp-chips">
              <label class="nhp-chip"><input type="radio" name="nhp-mv" value="copy" checked>نسخ (تفضل في الفرع ده)</label>
              <label class="nhp-chip"><input type="radio" name="nhp-mv" value="move">نقل (تتقفل في الفرع ده)</label>
            </div>
            <label class="nhp-chip" style="align-self:flex-start"><input type="checkbox" id="nhp-mv-busy"> انقل حالة «مشغول» كمان</label>
            <button class="nhp-btn nhp-btn--ghost" id="nhp-mv-run" type="button">نقل / نسخ (0)</button>
            <div class="nhp-hint">بينقل لكل زون: التفعيل، الرسوم، مدة التوصيل، الحد الأدنى ورسومه. الزون لازم تكون متاحة في الفرع التاني (من نفس مدينته). والزون المفعّلة في فرع تالت مش هتتفعّل لحد ما تتقفل هناك.</div>
          </aside>
          <main class="nhp-main">
            <div class="nhp-bar">
              <input class="nhp-search" id="nhp-search" placeholder="ابحث في الزونات...">
              <label class="nhp-all"><input type="checkbox" id="nhp-all"> تحديد كل المعروض</label>
            </div>
            <div class="nhp-chips" id="nhp-filter">
              <label class="nhp-chip"><input type="radio" name="nhp-flt" value="all" checked>الكل</label>
              <label class="nhp-chip"><input type="radio" name="nhp-flt" value="on">مفعّل</label>
              <label class="nhp-chip"><input type="radio" name="nhp-flt" value="off">معطّل</label>
              <label class="nhp-chip"><input type="radio" name="nhp-flt" value="busy">مشغول</label>
            </div>
            <div class="nhp-list" id="nhp-list"><span class="nhp-msg">اختار فرع الأول</span></div>
          </main>
        </div>
        <div class="nsh-dlg" id="nsh-dlg">
          <div class="nsh-box">
            <div class="nhp-top">
              <div><div class="nhp-eyebrow" id="nsh-eyebrow">تفعيل وتسعير زونات في فروع التاجر من شيت</div><div class="nhp-title" id="nsh-title">تسعير من شيت</div></div>
              <div class="nhp-x"><button class="nhp-icon-btn" id="nsh-x" type="button">✕</button></div>
            </div>
            <div class="nsh-body">
              <div class="nsh-side">
                <input type="file" id="nsh-file" accept=".xlsx,.csv,.tsv,.txt,text/csv" style="display:none">
                <div style="display:flex;gap:6px"><button class="nhp-btn nhp-btn--ghost" id="nsh-pick" type="button" style="flex:1;padding:7px 14px;font-size:13px">اختار ملف Excel أو CSV…</button>
                <button class="nhp-btn nhp-btn--ghost" id="nsh-tpl" type="button" style="flex:none;padding:7px 14px;font-size:13px" title="ملف Excel فيه أعمدة الشيت">⬇ نزّل تمبلت</button></div>
                <div class="nsh-drop" id="nsh-drop"><textarea class="nhp-val" id="nsh-in" placeholder="اسحب Excel أو CSV هنا أو الصق من الشيت&#10;&#10;الفرع	اسم الزون	السعر	المدينة"></textarea></div>
                <div class="nhp-hint" id="nsh-help">أعمدة: <b>الفرع · اسم الزون · السعر · المدينة</b> (+ <b>area_id</b> اختياري — بيتحط لوحده في «شيت الكونسول» اللي بينزل من سكريبت الأدمن). الزون بتتفعّل ويتحط سعرها، والوقت والحد الأدنى بيفضلوا زي ما هما.</div>
                <div class="nhp-log" id="nsh-log"></div>
                <div class="nhp-actions" style="position:static;background:none">
                  <button class="nhp-btn nhp-btn--primary" id="nsh-run" type="button">تفعيل وتسعير</button>
                  <button class="nhp-btn nhp-btn--ghost" id="nsh-plan" type="button" style="flex:none;display:none" title="تقرير Excel باللي هيتعمل قبل التنفيذ">تقرير باللي هيتم</button>
                  <button class="nhp-btn nhp-btn--ghost" id="nsh-xlsx" type="button" style="flex:none;display:none">نزّل Excel</button>
                  <button class="nhp-btn nhp-btn--ghost" id="nsh-csv" type="button" style="flex:none;display:none">CSV</button>
                </div>
              </div>
              <div class="nsh-main">
                <div class="nhp-bar"><span class="nhp-count" id="nsh-count">0</span><span class="nhp-hint" id="nsh-sum"></span></div>
                <div class="nsh-list" id="nsh-list"><div class="nhp-hint">الصق الشيت على اليمين.</div></div>
              </div>
            </div>
          </div>
        </div>
      </div>`;
    let running = false;
    p.addEventListener('mousedown', (e) => { if (e.target === p && !running) p.style.display = 'none'; });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && p.style.display === 'flex' && !running) p.style.display = 'none'; });
    document.body.appendChild(p);

    const $ = (s) => p.querySelector(s);
    const logBox = $('#nhp-log');
    const log = (m) => { logBox.style.display = 'block'; logBox.textContent += m + '\n'; logBox.scrollTop = logBox.scrollHeight; };
    const list = $('#nhp-list');
    const rows = () => [...list.querySelectorAll('.nhp-row')];
    const checkedRows = () => rows().filter((r) => r.querySelector('input').checked);
    const radio = (name) => (p.querySelector(`input[name="${name}"]:checked`) || {}).value;
    let LAST = null; // تقرير آخر عملية: {file, sheet, rows}
    const setReport = (file, sheet, rows) => { LAST = { file, sheet, rows }; $('#nhp-xlsx').style.display = ''; };
    const updateCount = () => { const n = checkedRows().length; $('#nhp-run').textContent = `تنفيذ (${n})`; $('#nhp-mv-run').textContent = `${radio('nhp-mv') === 'move' ? 'نقل' : 'نسخ'} (${n})`; };

    let branches = [], zones = [], branchId = '';

    const meta = (z) => `${z.time ? z.time + ' د' : 'بدون مدة'} · ${z.fee} ج` + (z.min ? ` · حد أدنى ${z.min} (رسوم ${z.minFee})` : '');

    function renderZones() {
      list.textContent = '';
      if (!zones.length) { list.innerHTML = '<span class="nhp-msg">اختار فرع الأول</span>'; updateCount(); return; }
      const groups = new Map();
      zones.forEach((z) => {
        const k = z.city || '—';
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(z);
      });
      for (const [city, items] of groups) {
        const head = document.createElement('div');
        head.className = 'nhp-head';
        const gl = document.createElement('label');
        const gc = document.createElement('input');
        gc.type = 'checkbox';
        const cnt = document.createElement('span');
        cnt.className = 'nhp-count'; cnt.textContent = items.length;
        gl.append(gc, city);
        head.append(gl, cnt);
        list.appendChild(head);
        const groupRows = [];
        for (const z of items) {
          const row = document.createElement('label');
          row.className = 'nhp-row nhp-card' + (z.status ? '' : ' nhp-card--off');
          row._zone = z;
          row._key = norm(z.name + ' ' + city);
          const cb = document.createElement('input');
          cb.type = 'checkbox'; cb.onchange = updateCount;
          const main = document.createElement('span');
          main.className = 'nhp-card-main';
          const nm = document.createElement('div');
          nm.className = 'nhp-card-name'; nm.textContent = z.name;
          const mt = document.createElement('div');
          mt.className = 'nhp-meta'; mt.textContent = meta(z);
          main.append(nm, mt);
          row.append(cb, main);
          const b1 = document.createElement('span');
          b1.className = 'nhp-badge ' + (z.status ? 'nhp-badge--on' : 'nhp-badge--off');
          b1.textContent = z.status ? 'مفعّل' : 'معطّل';
          row.appendChild(b1);
          if (isBusy(z)) {
            const b2 = document.createElement('span');
            b2.className = 'nhp-badge nhp-badge--sold';
            b2.textContent = 'مشغول';
            row.appendChild(b2);
          }
          list.appendChild(row);
          groupRows.push(row);
        }
        gc.onchange = () => {
          groupRows.forEach((r) => { if (r.style.display !== 'none') r.querySelector('input').checked = gc.checked; });
          updateCount();
        };
        head._rows = groupRows;
      }
      $('#nhp-all').checked = false;
      applyFilter();
      updateCount();
    }

    function applyFilter() {
      const q = norm($('#nhp-search').value);
      const f = radio('nhp-flt');
      rows().forEach((r) => {
        const z = r._zone;
        const okF = f === 'all' || (f === 'on' && z.status) || (f === 'off' && !z.status) || (f === 'busy' && isBusy(z));
        r.style.display = okF && (!q || r._key.includes(q)) ? 'flex' : 'none';
      });
      list.querySelectorAll('.nhp-head').forEach((h) => {
        h.style.display = h._rows.some((r) => r.style.display !== 'none') ? '' : 'none';
      });
    }

    function fillTargets() {
      const sel = $('#nhp-to'), cur = sel.value;
      sel.innerHTML = '<option value="">— الفرع اللي هتروح له —</option>' + branches.filter((b) => b.id !== branchId).map((b) => `<option value="${b.id}">${String(b.name).replace(/[&<>"]/g, '')}</option>`).join('');
      if (cur && cur !== branchId) sel.value = cur;
    }
    async function loadSelectedBranch() {
      branchId = (p.querySelector('#nhp-branches input:checked') || {}).value || '';
      fillTargets();
      $('#nhp-sheet-branch').disabled = !branchId;
      if (!branchId) { zones = []; return renderZones(); }
      list.innerHTML = '<span class="nhp-msg">جاري تحميل الزونات...</span>';
      try {
        zones = await loadZones(branchId);
        renderZones();
      } catch (e) {
        zones = [];
        list.innerHTML = '';
        const er = document.createElement('span');
        er.className = 'nhp-msg'; er.textContent = 'تعذّر التحميل: ' + e.message;
        list.appendChild(er);
      }
    }

    async function init() {
      try {
        branches = await loadBranches();
        const box = $('#nhp-branches');
        box.textContent = '';
        branches.forEach((b) => {
          const l = document.createElement('label');
          l.className = 'nhp-chip';
          const c = document.createElement('input');
          c.type = 'radio'; c.name = 'nhp-br'; c.value = b.id;
          c.onchange = loadSelectedBranch;
          l.append(c, b.name);
          box.appendChild(l);
        });
        fillTargets();
      } catch (e) {
        $('#nhp-branches').textContent = 'تعذّر تحميل الفروع: ' + e.message;
      }
    }

    $('#nhp-search').oninput = applyFilter;
    p.querySelectorAll('input[name="nhp-flt"]').forEach((i) => (i.onchange = applyFilter));
    $('#nhp-all').onchange = (e) => {
      rows().filter((r) => r.style.display !== 'none').forEach((r) => (r.querySelector('input').checked = e.target.checked));
      updateCount();
    };
    $('#nhp-close').onclick = () => { if (!running) p.style.display = 'none'; };
    p.querySelectorAll('input[name="nhp-mv"]').forEach((i) => (i.onchange = updateCount));
    $('#nhp-xlsx').onclick = () => { if (LAST) saveXlsx(LAST.rows, LAST.file, LAST.sheet); };

    // ---------- تحميل زونات كل الفروع: شيت مجمّع + شيت لكل فرع (اسم الزون + السعر) ----------
    $('#nhp-exp-all').onclick = async () => {
      if (running) return;
      if (!branches.length) return log('مفيش فروع متحمّلة لسه.');
      const btn = $('#nhp-exp-all'), old = btn.textContent, withOff = $('#nhp-exp-off').checked;
      running = true; btn.disabled = true;
      const all = [['الفرع', 'اسم الزون', 'السعر', 'المدينة', 'الحالة', 'وقت التوصيل (د)', 'الحد الأدنى', 'رسوم تحت الحد الأدنى', 'مشغولة']];
      const per = [], sum = [['الفرع', 'زونات مفعّلة', 'زونات مقفولة', 'أقل سعر', 'أعلى سعر', 'متوسط السعر', 'ملاحظة']];
      const sortZ = (a, b) => (b.status - a.status) || String(a.city).localeCompare(String(b.city), 'ar') || String(a.name).localeCompare(String(b.name), 'ar');
      try {
        for (let i = 0; i < branches.length; i++) {
          const b = branches[i];
          btn.textContent = `جاري التحميل ${i + 1}/${branches.length} — ${b.name}`;
          let zs = [];
          try { zs = await loadZones(b.id); } catch (e) { sum.push([b.name, 0, 0, '', '', '', e.message]); per.push({ name: b.name, rows: [['اسم الزون', 'السعر']] }); continue; }
          const on = zs.filter((z) => z.status), list = (withOff ? zs : on).slice().sort(sortZ);
          list.forEach((z) => all.push([b.name, z.name, z.status ? z.fee : '', z.city, z.status ? 'مفعّلة' : 'مقفولة', z.status ? z.time : '', z.status ? z.min : '', z.status ? z.minFee : '', z.status && isBusy(z) ? 'أيوه' : '']));
          per.push({ name: b.name, rows: [['اسم الزون', 'السعر'].concat(withOff ? ['الحالة'] : [])].concat(list.map((z) => [z.name, z.status ? z.fee : ''].concat(withOff ? [z.status ? 'مفعّلة' : 'مقفولة'] : []))) });
          const fees = on.map((z) => z.fee);
          sum.push([b.name, on.length, zs.length - on.length, fees.length ? Math.min(...fees) : '', fees.length ? Math.max(...fees) : '', fees.length ? Math.round(fees.reduce((a, c) => a + c, 0) / fees.length * 100) / 100 : '', on.length ? '' : 'مفيش زونات مفعّلة']);
        }
        saveBook([{ name: 'كل الفروع', rows: all }, { name: 'ملخص', rows: sum }].concat(per), 'zones-all-branches');
        log(`⬇ نزل ملف زونات ${branches.length} فرع — ${all.length - 1} صف. فيه شيت «كل الفروع» + «ملخص» + شيت لكل فرع (اسم الزون + السعر) تقدر ترفعه تاني في «تسعير الفرع ده من شيت».`);
      } catch (e) { log('✖ ' + e.message); }
      finally { running = false; btn.disabled = false; btn.textContent = old; }
    };

    // ---------- نقل / نسخ لفرع تاني ----------
    $('#nhp-mv-run').onclick = async () => {
      if (running) return;
      logBox.textContent = '';
      if (!branchId) return log('اختار الفرع الأول.');
      const toId = $('#nhp-to').value;
      if (!toId) return log('اختار الفرع اللي هتنقل له.');
      const chosen = checkedRows().map((r) => r._zone.id);
      if (!chosen.length) return log('حدد الزونات اللي عاوز تنقلها الأول.');
      const move = radio('nhp-mv') === 'move', withBusy = $('#nhp-mv-busy').checked;
      const fromName = (branches.find((b) => b.id === branchId) || {}).name, toName = (branches.find((b) => b.id === toId) || {}).name;
      if (!confirm(`${move ? 'نقل' : 'نسخ'} ${chosen.length} زون بكل بياناتها\nمن: ${fromName}\nإلى: ${toName}${move ? '\n(هتتقفل في ' + fromName + ')' : ''}\n\nتكمل؟`)) return;
      running = true; $('#nhp-mv-run').disabled = true; $('#nhp-run').disabled = true;
      try {
        log('بحمّل أحدث بيانات الفرعين...');
        const src = await loadZones(branchId);
        let dst = await loadZones(toId).catch((e) => { throw new Error(`${toName}: ${e.message}`); });
        const sel = new Set(chosen);
        const srcMap = new Map(src.filter((z) => sel.has(z.id)).map((z) => [z.id, z]));
        let dstIds = new Set(dst.map((z) => z.id));
        let missing = [...srcMap.values()].filter((z) => !dstIds.has(z.id));
        // الزون اللي مش ظاهرة في الفرع التاني: بنعرف مدينتها، ونضيفها للزونات المسموحة للتاجر في الأدمن، ونحمّل الفرع تاني
        if (missing.length) {
          missing.forEach((z) => log(`• ${z.name} — من مدينة «${z.city || '؟'}» — مش ظاهرة في «${toName}»`));
          if ($('#nhp-adm').checked) {
            log(`بضيف ${missing.length} زون للزونات المسموحة للتاجر في الأدمن...`);
            if (await syncAllowed(missing.map((z) => z.id), log)) {
              dst = await loadZones(toId);
              dstIds = new Set(dst.map((z) => z.id));
              const nowOk = missing.filter((z) => dstIds.has(z.id));
              if (nowOk.length) log(`✔ ظهرت ${nowOk.length} زون في «${toName}» بعد الإضافة.`);
              missing = missing.filter((z) => !dstIds.has(z.id));
            }
          }
          missing.forEach((z) => log(`– ${z.name} («${z.city || '؟'}»): لسه مش متاحة في «${toName}» — اتخطّت` + ($('#nhp-adm').checked ? '' : ' (فعّل «ضيف الزونات... في الأدمن» فوق عشان تتضاف)')));
        }
        const ok = [...srcMap.values()].filter((z) => dstIds.has(z.id));
        if (!ok.length) throw new Error('ولا زون من المحددين متاحة في الفرع التاني.');
        const lockedThere = ok.filter((z) => z.status && dst.find((d) => d.id === z.id).locked);
        // 1) في النقل: نقفلها في الفرع الأصلي الأول (عشان لو الفرعين مرتبطين ما تتمنعش تتفعّل في التاني)
        if (move) {
          const okIds = new Set(ok.map((z) => z.id));
          const areas = src.map((z) => { const o = toArea(z); if (okIds.has(z.id)) { o.status = 0; o.busy_to = null; } return o; });
          await api('/api/v1/branch/branches/update', { method: 'PUT', body: JSON.stringify({ id: branchId, areas }) });
          log(`✔ اتقفلت ${ok.length} زون في «${fromName}».`);
        }
        // 2) نكتب بيانات الزونات في الفرع التاني، والباقي زي ما هو
        const areas = dst.map((d) => {
          const z = srcMap.get(d.id);
          if (!z) return toArea(d);
          return { area_id: d.id, delivery_time: z.time, delivery_fee: z.fee, delivery_minimum: z.min, delivery_fee_under_minimum: z.minFee, status: z.status, busy_to: withBusy ? z.busy_to : d.busy_to };
        });
        try {
          await api('/api/v1/branch/branches/update', { method: 'PUT', body: JSON.stringify({ id: toId, areas }) });
        } catch (e) {
          if (move) log(`⚠ الزونات اتقفلت في «${fromName}» بس الحفظ في «${toName}» فشل — رجّعها من «تفعيل» لو محتاج.`);
          throw e;
        }
        log(`✔ ${move ? 'اتنقلت' : 'اتنسخت'} ${ok.length} زون لـ«${toName}» بكل بياناتها.` + (missing.length ? ` (${missing.length} اتخطّت)` : ''));
        if ($('#nhp-adm').checked) await syncAllowed(ok.filter((z) => z.status).map((z) => z.id), log);
        try {
          const after = await loadZones(toId), am = new Map(after.map((z) => [z.id, z])), yn = (v) => (v ? 'مفعّلة' : 'مقفولة');
          setReport(`zones-${move ? 'move' : 'copy'}-${fromName}-to-${toName}`, (move ? 'نقل' : 'نسخ'),
            [['الزون', 'المدينة', `في «${fromName}»: الحالة`, 'السعر', 'الوقت', 'الحد الأدنى', `في «${toName}» بعد ${move ? 'النقل' : 'النسخ'}: الحالة`, 'السعر', 'الوقت', 'الحد الأدنى', 'النتيجة']]
              .concat([...srcMap.values()].map((z) => { const a = am.get(z.id); const done = a && a.status === z.status && a.fee === z.fee && a.time === z.time && a.min === z.min; return [z.name, z.city, yn(z.status), z.fee, z.time, z.min, a ? yn(a.status) : '—', a ? a.fee : '', a ? a.time : '', a ? a.min : '', !a ? 'مش متاحة في الفرع' : done ? (move ? 'اتنقلت' : 'اتنسخت') : 'مختلفة — راجع']; })));
        } catch (e) { /* التقرير اختياري */ }
        if (lockedThere.length) {
          const after = await loadZones(toId);
          const notOn = lockedThere.filter((z) => !(after.find((a) => a.id === z.id) || {}).status);
          if (notOn.length) log(`⚠ ${notOn.length} زون ما اتفعّلتش في «${toName}» لأنها مفعّلة في فرع تالت: ${notOn.map((z) => z.name).join('، ')}`);
        }
        await loadSelectedBranch();
      } catch (e) {
        log('✖ ' + e.message);
      }
      running = false; $('#nhp-mv-run').disabled = false; $('#nhp-run').disabled = false;
    };
    $('#nhp-refresh').onclick = () => { if (!running) loadSelectedBranch(); };

    $('#nhp-run').onclick = async () => {
      logBox.textContent = '';
      if (!branchId) return log('اختار الفرع الأول.');
      const chosen = checkedRows().map((r) => r._zone.id);
      if (!chosen.length) return log('اختار زون واحد على الأقل.');

      const busy = radio('nhp-busy'), bd = radio('nhp-bd'), en = radio('nhp-en'), feeMode = radio('nhp-fee');
      const feeVal = parseFloat($('#nhp-feeval').value);
      const timeRaw = $('#nhp-time').value.trim();
      const time = timeRaw === '' ? null : Math.round(parseFloat(timeRaw));
      const minRaw = $('#nhp-min').value.trim(), minFeeRaw = $('#nhp-minfee').value.trim();
      const minV = minRaw === '' ? null : parseFloat(minRaw);
      const minFeeV = minFeeRaw === '' ? null : parseFloat(minFeeRaw);
      if (minV !== null && !(minV >= 0)) return log('الحد الأدنى لازم يكون رقم صفر أو أكتر.');
      if (minFeeV !== null && !(minFeeV >= 0)) return log('رسوم الطلب الأقل من الحد الأدنى لازم تكون رقم صفر أو أكتر.');
      if (feeMode !== 'none' && !isFinite(feeVal)) return log('اكتب قيمة الرسوم.');
      if (feeMode === 'fixed' && feeVal < 0) return log('السعر الثابت لازم يكون صفر أو أكتر.');
      if (time !== null && !(time >= 0)) return log('مدة التوصيل لازم تكون رقم صفر أو أكتر.');
      if (busy === 'none' && en === 'none' && feeMode === 'none' && time === null && minV === null && minFeeV === null) return log('اختار تعديل واحد على الأقل.');

      const branchName = (branches.find((b) => b.id === branchId) || {}).name;
      const parts = [];
      if (busy === 'busy') parts.push('مشغول: ' + { 60: 'ساعة', 180: '3 ساعات', 1440: 'يوم', forever: 'لحد ما يتلغي' }[bd]);
      if (busy === 'clear') parts.push('إلغاء مشغول');
      if (en !== 'none') parts.push(en === 'on' ? 'تفعيل' : 'تعطيل');
      if (feeMode === 'fixed') parts.push(`رسوم ثابتة ${feeVal}`);
      if (feeMode === 'pct') parts.push(`رسوم ${feeVal > 0 ? '+' : ''}${feeVal}%`);
      if (feeMode === 'add') parts.push(`رسوم ${feeVal > 0 ? '+' : ''}${feeVal} ج`);
      if (time !== null) parts.push(`مدة التوصيل ${time} دقيقة`);
      if (minV !== null) parts.push(`حد أدنى للطلب ${minV}`);
      if (minFeeV !== null) parts.push(`رسوم أقل من الحد الأدنى ${minFeeV}`);
      if (!confirm(`الفرع: ${branchName}\n${parts.join(' | ')}\nعلى ${chosen.length} زون؟`)) return;

      running = true;
      $('#nhp-run').disabled = true;
      try {
        log('بحمّل أحدث بيانات الفرع...');
        const fresh = await loadZones(branchId); // بيانات طازة قبل الحفظ عشان ما نكتبش فوق تعديل حد تاني
        const sel = new Set(chosen);
        let changed = 0;
        const areas = fresh.map((z) => {
          const o = { area_id: z.id, delivery_time: z.time, delivery_fee: z.fee, delivery_minimum: z.min, delivery_fee_under_minimum: z.minFee, status: z.status, busy_to: z.busy_to };
          if (!sel.has(z.id)) return o;
          const before = JSON.stringify(o);
          if (busy === 'busy') o.busy_to = busyUntil(bd);
          if (busy === 'clear') o.busy_to = null;
          if (en === 'on') o.status = 1;
          if (en === 'off') o.status = 0;
          if (feeMode === 'fixed') o.delivery_fee = round2(feeVal);
          if (feeMode === 'pct') o.delivery_fee = round2(z.fee * (1 + feeVal / 100));
          if (feeMode === 'add') o.delivery_fee = round2(z.fee + feeVal);
          if (time !== null) o.delivery_time = time;
          if (minV !== null) o.delivery_minimum = round2(minV);
          if (minFeeV !== null) o.delivery_fee_under_minimum = round2(minFeeV);
          if (JSON.stringify(o) !== before) changed++;
          return o;
        });
        if (!changed) { log('مفيش تغيير مطلوب — الزونات دي بالفعل على القيم دي.'); }
        else {
          const res = await api('/api/v1/branch/branches/update', { method: 'PUT', body: JSON.stringify({ id: branchId, areas }) });
          log(`✔ اتحفظ التعديل على ${changed} زون` + (res && res.message ? ` (${res.message})` : ''));
          if (en === 'on' && $('#nhp-adm').checked) await syncAllowed(chosen, log);
          try {
            const after = await loadZones(branchId), bmap = new Map(fresh.map((z) => [z.id, z])), yn = (v) => (v ? 'مفعّلة' : 'مقفولة');
            setReport('branch-zones-' + (branchName || 'branch'), branchName, [['الزون', 'المدينة', 'قبل: الحالة', 'قبل: السعر', 'قبل: الوقت', 'قبل: الحد الأدنى', 'بعد: الحالة', 'بعد: السعر', 'بعد: الوقت', 'بعد: الحد الأدنى', 'رسوم أقل من الحد', 'مشغول لحد', 'اتغيرت؟']]
              .concat(after.filter((z) => sel.has(z.id)).map((z) => { const b = bmap.get(z.id) || {}; const ch = b.status !== z.status || b.fee !== z.fee || b.time !== z.time || b.min !== z.min || b.minFee !== z.minFee || b.busy_to !== z.busy_to; return [z.name, z.city, yn(b.status), b.fee, b.time, b.min, yn(z.status), z.fee, z.time, z.min, z.minFee, z.busy_to || '', ch ? 'أيوه' : 'لأ']; })));
          } catch (e) { /* التقرير اختياري */ }
          log('لو صفحة الفرع مفتوحة، اعمل Refresh عشان تشوف التغيير.');
        }
        await loadSelectedBranch();
      } catch (e) {
        log('✖ ' + e.message);
      }
      running = false;
      $('#nhp-run').disabled = false;
    };

    // ---------- تسعير من شيت لكل الفروع ----------
    const sh = { rows: [], zc: new Map(), report: [], fixed: null }; // fixed = فرع واحد (شيت الفرع)
    const $s = (q) => p.querySelector(q);
    const shLog = (m) => { const b = $s('#nsh-log'); b.style.display = 'block'; b.textContent += m + '\n'; b.scrollTop = b.scrollHeight; };
    const shBadge = (el, c, t) => { el.className = 'nhp-badge nhp-badge--' + c; el.textContent = t; el.title = t; };
    const SH_COLS = { branch: ['الفرع', 'branch'], zone: ['اسم الزون', 'الزون', 'زون', 'المنطقة', 'منطقة', 'اسم المنطقة', 'الشارع', 'شارع', 'اسم الشارع', 'الاسم', 'اسم', 'zone', 'area', 'street', 'name'], price: ['السعر', 'سعر', 'السعر الجديد', 'الرسوم', 'رسوم التوصيل', 'سعر التوصيل', 'price', 'fee', 'new price'], city: ['المدينة', 'مدينة', 'المدينة (اختياري)', 'city'], area_id: ['area_id', 'id'] };
    function shParse(text) {
      text = String(text || '').replace(/^﻿/, '');
      const first = (text.split(/\r?\n/).find((l) => l.trim()) || '');
      if (!first) return [];
      const sep = first.includes('\t') ? '\t' : first.includes(',') ? ',' : first.includes(';') ? ';' : '\t';
      // CSV بخانات فيها سطر جديد جوه علامات تنصيص
      const rows = []; let row = [], c = '', q = false;
      const endCell = () => { row.push(c.replace(/\s+/g, ' ').trim()); c = ''; };
      const endRow = () => { endCell(); if (row.some((x) => x)) rows.push(row); row = []; };
      for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (q) { if (ch === '"' && text[i + 1] === '"') { c += '"'; i++; } else if (ch === '"') q = false; else c += ch; }
        else if (ch === '"' && !c.trim()) q = true;
        else if (ch === sep) endCell();
        else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; endRow(); }
        else c += ch;
      }
      endRow();
      if (!rows.length) return [];
      const keyOf = (h) => Object.keys(SH_COLS).find((k) => SH_COLS[k].some((a) => norm(a) === norm(h)));
      let order = sh.fixed ? ['zone', 'price', 'city', 'area_id'] : ['branch', 'zone', 'price', 'city', 'area_id'];
      if (rows[0].some((h) => keyOf(h))) {
        order = rows.shift().map(keyOf);
        // عنوان عمود الزون مش معروف: أول عمود نصي مش متعرّف يبقى هو الزون
        if (!order.includes('zone') && !order.includes('area_id')) { const i = order.findIndex((k) => !k); if (i >= 0) order[i] = 'zone'; }
      }
      // شيت فرع واحد بعمودين من غير عناوين: لو العمود الأول رقم والتاني نص يبقى معكوسين
      else if (sh.fixed && rows.length && /^[\d.,٠-٩\s]+$/.test(rows[0][0] || '') && !/^[\d.,٠-٩\s]+$/.test(rows[0][1] || '')) order = ['price', 'zone', 'city', 'area_id'];
      return rows.map((r) => { const o = {}; order.forEach((k, i) => { if (k) o[k] = r[i] || ''; }); if (sh.fixed) o.branch = sh.fixed.name; return o; }).filter((o) => (o.zone || o.area_id) && String(o.price || '').trim() !== '');
    }
    const zkey = (v) => norm(v).replace(/[#*()\[\]{}._\-–—"'«»]/g, ' ').replace(/^(شارع|منطقه)\s+/, '').replace(/\s+/g, ' ').trim();
    function shBranch(v) {
      const n = norm(v); if (!n) return null;
      return branches.find((b) => norm(b.name) === n) || (branches.filter((b) => norm(b.name).includes(n) || n.includes(norm(b.name))).length === 1 ? branches.find((b) => norm(b.name).includes(n) || n.includes(norm(b.name))) : null);
    }
    async function shZones(bid, fresh) { if (fresh || !sh.zc.has(bid)) sh.zc.set(bid, await loadZones(bid)); return sh.zc.get(bid); }
    async function shPreview() {
      const box = $s('#nsh-list');
      if (!branches.length) await init();
      const rows = shParse($s('#nsh-in').value);
      sh.rows = [];
      if (!rows.length) { box.innerHTML = '<div class="nhp-hint">الصق الشيت على اليمين.</div>'; $s('#nsh-count').textContent = '0'; $s('#nsh-sum').textContent = ''; return; }
      box.innerHTML = '<div class="nhp-hint">جاري المطابقة...</div>';
      for (const o of rows) {
        const r = { o, b: null, z: null, st: '', why: '' };
        const price = parseFloat(String(o.price).replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/٫/g, '.').replace(/[^\d.]/g, ''));
        r.price = isFinite(price) ? round2(price) : null;
        r.b = sh.fixed || shBranch(o.branch);
        if (!r.b) { r.st = 'bad'; r.why = 'الفرع مش موجود: ' + (o.branch || 'فاضي'); }
        else if (r.price === null) { r.st = 'bad'; r.why = 'السعر غلط'; }
        else {
          let zs = [];
          try { zs = await shZones(r.b.id); } catch (e) { r.st = 'bad'; r.why = 'تعذّر تحميل زونات الفرع: ' + e.message; }
          if (!r.st) {
            let m = o.area_id ? zs.filter((z) => z.id === o.area_id.trim()) : [];
            if (!m.length) { const n = norm(o.zone); m = zs.filter((z) => norm(z.name) === n || norm(z.ar) === n || norm(z.en) === n); }
            if (!m.length) { const k = zkey(o.zone); if (k) m = zs.filter((z) => zkey(z.name) === k || zkey(z.ar) === k || zkey(z.en) === k); }
            if (m.length > 1 && o.city) { const c = norm(o.city); const mc = m.filter((z) => norm(z.city) === c || norm(z.city).includes(c) || c.includes(norm(z.city))); if (mc.length) m = mc; }
            if (!m.length) { r.st = 'bad'; r.na = true; r.why = 'مش ظاهرة في الفرع — هتتضاف للزونات المسموحة للتاجر وقت التنفيذ (لو ربط الأدمن شغال)'; }
            else if (m.length > 1) { r.st = 'mid'; r.why = `فيه ${m.length} زون بنفس الاسم — حط المدينة أو area_id`; }
            else if (m[0].locked) { r.z = m[0]; r.st = 'mid'; r.why = 'مفعّلة في فرع تاني — مش هتتفعّل هنا'; }
            else { r.z = m[0]; r.st = 'ok'; r.why = (m[0].status && m[0].fee === r.price) ? 'مفعّلة بنفس السعر' : (m[0].status ? `هتتغير من ${m[0].fee}` : 'هتتفعّل'); }
          }
        }
        sh.rows.push(r);
      }
      shRender();
    }
    function shRender() {
      const box = $s('#nsh-list');
      box.textContent = '';
      const head = document.createElement('div'); head.className = 'nsh-row nsh-head';
      ['#', 'الفرع', 'الزون', 'المدينة', 'السعر', 'الحالة'].forEach((h) => { const x = document.createElement('span'); x.textContent = h; head.appendChild(x); });
      box.appendChild(head);
      sh.rows.forEach((r, i) => {
        const el = document.createElement('div'); el.className = 'nsh-row';
        [i + 1, r.b ? r.b.name : r.o.branch, r.z ? r.z.name : r.o.zone, r.z ? r.z.city : r.o.city, r.price === null ? r.o.price : r.price].forEach((v) => { const x = document.createElement('span'); x.textContent = v == null ? '' : v; x.title = x.textContent; el.appendChild(x); });
        const b = document.createElement('span'); el.appendChild(b); r.el = b;
        shBadge(b, { ok: 'ok', bad: 'bad', mid: 'mid', done: 'ok', fail: 'bad' }[r.st] || 'wait', r.why);
        box.appendChild(el);
      });
      const c = (st) => sh.rows.filter((r) => r.st === st).length;
      $s('#nsh-count').textContent = sh.rows.length;
      $s('#nsh-plan').style.display = sh.rows.length ? '' : 'none';
      $s('#nsh-sum').textContent = `جاهز ${c('ok')} · مش متأكد ${c('mid')} · مش لاقيها ${c('bad')}` + (c('done') ? ` · اتعمل ${c('done')}` : '') + (c('fail') ? ` · فشل ${c('fail')}` : '');
    }
    async function shRun() {
      $s('#nsh-log').textContent = '';
      await shPreview();
      // الزونات اللي مش ظاهرة في فرعها: نعرف هي من أنهي مدينة في الأدمن، نضيفها للمسموحة، ونطابق تاني
      const na = sh.rows.filter((r) => r.na);
      if (na.length && $s('#nhp-adm').checked) {
        shLog(`فيه ${na.length} زون مش ظاهرة في فروعها — بدوّر عليها في الأدمن...`);
        const ids = [];
        for (const r of na) {
          try {
            const f = r.o.area_id ? { id: r.o.area_id.trim(), city: r.o.city } : await adminFindZone(r.o.zone, r.o.city);
            if (f.err) { r.na = false; r.why = f.err; shLog(`– ${r.o.zone}: ${f.err}`); }
            else { ids.push(f.id); shLog(`• ${r.o.zone} — مدينة «${f.city}» — هتتضاف للمسموحة`); }
          } catch (e) { shLog(`– ${r.o.zone}: ${e.message}`); }
        }
        if (ids.length && await syncAllowed(ids, shLog)) {
          [...new Set(na.map((r) => r.b.id))].forEach((id) => sh.zc.delete(id));
          await shPreview();
          const still = sh.rows.filter((r) => r.na).length;
          shLog(`✔ بعد الإضافة: ${na.length - still} زون ظهرت في فروعها` + (still ? ` · ${still} لسه مش ظاهرة` : ''));
        } else shRender();
      }
      const todo = sh.rows.filter((r) => r.st === 'ok');
      if (!todo.length) return shLog('مفيش صفوف جاهزة.');
      const byB = new Map(); todo.forEach((r) => { if (!byB.has(r.b.id)) byB.set(r.b.id, []); byB.get(r.b.id).push(r); });
      const skip = sh.rows.length - todo.length;
      if (!confirm(`${/nawrt\.com$/.test(location.host) ? '⚠ أنت على البرودكشن.\n' : ''}هفعّل وأسعّر ${todo.length} زون في ${byB.size} فرع.${skip ? `\n(${skip} صف هيتخطّى)` : ''}\n\nتكمل؟`)) return;
      running = true; $s('#nsh-run').disabled = true;
      try {
        for (const [bid, rs] of byB) {
          const bn = rs[0].b.name;
          try {
            const fresh = await shZones(bid, true);
            const want = new Map(rs.map((r) => [r.z.id, r.price]));
            const areas = fresh.map((z) => { const o = toArea(z); if (want.has(z.id)) { o.status = 1; o.delivery_fee = want.get(z.id); } return o; });
            await api('/api/v1/branch/branches/update', { method: 'PUT', body: JSON.stringify({ id: bid, areas }) });
            // مراجعة: نقرا الفرع تاني ونتأكد إن كل زون مفعّلة وسعرها مظبوط
            const after = await shZones(bid, true);
            rs.forEach((r) => { const z = after.find((x) => x.id === r.z.id); if (z && z.status && z.fee === r.price) { r.st = 'done'; r.why = 'اتفعّلت ✔ ' + r.price; } else { r.st = 'fail'; r.why = z ? `بعد الحفظ: ${z.status ? 'مفعّلة' : 'مش مفعّلة'} بسعر ${z.fee}` : 'مش لاقيها بعد الحفظ'; } });
            shLog(`✔ ${bn}: ${rs.filter((r) => r.st === 'done').length}/${rs.length}`);
          } catch (e) { rs.forEach((r) => { r.st = 'fail'; r.why = e.message; }); shLog(`✖ ${bn}: ${e.message}`); }
          shRender();
        }
        // مفيش زون من الشيت مفعّلة في فرع مش مكتوب لها
        const sheetPairs = new Set(sh.rows.filter((r) => r.z && r.b).map((r) => r.b.id + '|' + r.z.id));
        const ids = new Set(sh.rows.filter((r) => r.z).map((r) => r.z.id));
        const wrong = [];
        for (const b of branches) {
          let zs = []; try { zs = await shZones(b.id, !sh.fixed || b.id === sh.fixed.id); } catch (e) { continue; }
          zs.filter((z) => ids.has(z.id) && z.status && !sheetPairs.has(b.id + '|' + z.id)).forEach((z) => wrong.push(`${z.name} مفعّلة في «${b.name}» ومش مكتوبة له في الشيت`));
        }
        if (wrong.length) shLog('⚠ راجع:\n  ' + wrong.join('\n  ')); else shLog('✔ مراجعة: مفيش زون من الشيت مفعّلة في فرع غلط.');
        if ($s('#nhp-adm').checked) await syncAllowed(sh.rows.filter((r) => r.st === 'done').map((r) => r.z.id), shLog);
        const st = { done: 'اتفعّلت', fail: 'فشل', bad: 'مش لاقيها', mid: 'مش متأكد', ok: 'ما اتنفذتش' };
        sh.report = sh.rows.map((r) => [r.o.branch, r.o.zone, r.o.city, r.o.price, st[r.st] || r.st, r.why]).concat(wrong.map((w) => ['', '', '', '', 'تنبيه', w]));
        $s('#nsh-csv').style.display = ''; $s('#nsh-xlsx').style.display = '';
      } finally { running = false; $s('#nsh-run').disabled = false; }
      if (branchId) loadSelectedBranch();
    }
    const HELP_ALL = $s('#nsh-help').innerHTML;
    function openSheet(fixed) {
      if (running) return;
      const changed = (sh.fixed && sh.fixed.id) !== (fixed && fixed.id);
      sh.fixed = fixed;
      $s('#nsh-eyebrow').textContent = fixed ? 'تفعيل وتسعير زونات الفرع من شيت' : 'تفعيل وتسعير زونات في فروع التاجر من شيت';
      $s('#nsh-title').textContent = fixed ? `تسعير «${fixed.name}» من شيت` : 'تسعير من شيت';
      $s('#nsh-in').placeholder = fixed ? 'اسحب Excel أو CSV هنا أو الصق من الشيت\n\nاسم الزون\tالسعر' : 'اسحب Excel أو CSV هنا أو الصق من الشيت\n\nالفرع\tاسم الزون\tالسعر\tالمدينة';
      $s('#nsh-help').innerHTML = fixed ? 'عمودين: <b>اسم الزون (أو الشارع) · السعر</b>. ممكن تزوّد <b>المدينة</b> لو فيه زونين بنفس الاسم. الزون بتتفعّل في الفرع ده بس ويتحط سعرها، والوقت والحد الأدنى بيفضلوا زي ما هما.' : HELP_ALL;
      if (changed) { $s('#nsh-in').value = ''; $s('#nsh-log').textContent = ''; $s('#nsh-log').style.display = 'none'; sh.rows = []; $s('#nsh-csv').style.display = 'none'; $s('#nsh-xlsx').style.display = 'none'; shPreview(); }
      $s('#nsh-dlg').classList.add('is-open'); if (!branches.length) init();
    }
    $s('#nhp-sheet-open').onclick = () => openSheet(null);
    $s('#nhp-sheet-branch').onclick = () => { const b = branches.find((x) => x.id === branchId); if (b) openSheet(b); };
    $s('#nsh-x').onclick = () => { if (!running) $s('#nsh-dlg').classList.remove('is-open'); };
    let shT = null;
    $s('#nsh-in').addEventListener('input', () => { clearTimeout(shT); shT = setTimeout(shPreview, 500); });
    $s('#nsh-pick').onclick = () => $s('#nsh-file').click();
    // التمبلت: لفرع واحد بيتملى بزونات الفرع (السعر الجديد فاضي — اللي تسيبه فاضي مش بيتغيّر)
    $s('#nsh-tpl').onclick = async () => {
      if (sh.fixed) {
        try {
          const zs = await shZones(sh.fixed.id, true);
          const rows = [['اسم الزون', 'المدينة', 'الحالة', 'السعر الحالي', 'السعر الجديد']].concat(
            zs.slice().sort((a, b) => (b.status - a.status) || String(a.city).localeCompare(String(b.city), 'ar') || String(a.name).localeCompare(String(b.name), 'ar'))
              .map((z) => [z.name, z.city, z.status ? 'مفعّلة' : 'مقفولة', z.status ? z.fee : '', '']));
          saveXlsx(rows, 'zones-template-' + sh.fixed.name, sh.fixed.name);
          shLog(`⬇ نزل تمبلت فيه ${zs.length} زون. اكتب «السعر الجديد» للزونات اللي عاوزها بس — اللي تسيبه فاضي مش بيتغيّر.`);
        } catch (e) { shLog('✖ ' + e.message); }
      } else saveXlsx([['الفرع', 'اسم الزون', 'السعر', 'المدينة'], ['اسم الفرع زي ما هو في الكونسول', 'اسم الزون', 50, 'اختياري']], 'zones-template-all-branches', 'تسعير');
    };
    $s('#nsh-file').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; e.target.value = ''; try { $s('#nsh-in').value = await readSheetFile(f); shPreview(); } catch (err) { shLog('✖ ' + err.message); } };
    const dz = $s('#nsh-drop');
    ['dragenter', 'dragover'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('is-over'); }));
    ['dragleave', 'dragend'].forEach((ev) => dz.addEventListener(ev, () => dz.classList.remove('is-over')));
    dz.addEventListener('drop', async (e) => { e.preventDefault(); dz.classList.remove('is-over'); const f = e.dataTransfer.files && e.dataTransfer.files[0]; if (!f) return; if (/\.xls$/i.test(f.name)) return shLog('صيغة .xls القديمة مش مدعومة — احفظه .xlsx أو CSV.'); try { $s('#nsh-in').value = await readSheetFile(f); shPreview(); } catch (err) { shLog('✖ ' + err.message); } });
    $s('#nsh-run').onclick = () => { if (!running) shRun(); };
    // تقرير باللي هيتم (قبل التنفيذ): كل صف في الشيت والزون اللي اتطابقت وحالتها دلوقتي واللي هيحصل لها
    $s('#nsh-plan').onclick = () => {
      if (!sh.rows.length) return;
      const act = (r) => {
        if (r.st === 'done') return 'اتعمل';
        if (r.st === 'fail') return 'فشل';
        if (r.st === 'ok') return !r.z.status ? 'هتتفعّل بالسعر الجديد' : r.z.fee === r.price ? 'مفيش تغيير (مفعّلة بنفس السعر)' : 'السعر هيتغير';
        if (r.na) return 'مش ظاهرة في الفرع — هتتضاف للمسموحة لو لقيتها في الأدمن';
        return r.st === 'mid' ? 'هتتخطّى — راجعها' : 'هتتخطّى';
      };
      const rows = [['#', 'الفرع', 'الزون في الشيت', 'الزون في النظام', 'المدينة', 'الحالة دلوقتي', 'السعر الحالي', 'السعر الجديد', 'الفرق', 'اللي هيحصل', 'ملاحظة']].concat(sh.rows.map((r, i) => {
        const z = r.z, cur = z && z.status ? z.fee : '';
        return [i + 1, r.b ? r.b.name : r.o.branch, r.o.zone, z ? z.name : '', z ? z.city : (r.o.city || ''), z ? (z.status ? 'مفعّلة' : 'مقفولة') : '', cur, r.price === null ? r.o.price : r.price, cur !== '' && r.price !== null ? Math.round((r.price - cur) * 100) / 100 : '', act(r), r.why || ''];
      }));
      const c = (f) => sh.rows.filter(f).length;
      rows.push([], ['', 'الملخص'], ['', 'هتتفعّل', c((r) => r.st === 'ok' && !r.z.status)], ['', 'السعر هيتغير', c((r) => r.st === 'ok' && r.z.status && r.z.fee !== r.price)], ['', 'مفيش تغيير', c((r) => r.st === 'ok' && r.z.status && r.z.fee === r.price)], ['', 'هتتخطّى', c((r) => r.st !== 'ok' && r.st !== 'done')]);
      saveXlsx(rows, sh.fixed ? 'zones-plan-' + sh.fixed.name : 'zones-plan', 'اللي هيتم');
    };
    $s('#nsh-xlsx').onclick = () => saveXlsx([['الفرع', 'الزون', 'المدينة', 'السعر', 'الحالة', 'السبب']].concat(sh.report.map((r) => r.map((v, i) => (i === 3 && v !== '' && isFinite(+v) ? +v : v)))), sh.fixed ? 'zones-sheet-' + sh.fixed.name : 'branch-zones-sheet-report', 'تسعير من شيت');
    $s('#nsh-csv').onclick = () => {
      const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
      const lines = [['الفرع', 'الزون', 'المدينة', 'السعر', 'الحالة', 'السبب'].map(q).join(',')].concat(sh.report.map((r) => r.map(q).join(',')));
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
      a.download = 'branch-zones-report.csv'; document.body.appendChild(a); a.click(); a.remove();
    };

    function admStatus() {
      const rec = admRec(), el = $s('#nhp-adm-st');
      if (!rec) { el.textContent = '⚠ مش متوصل بالأدمن — افتح ' + (ENV === 'prod' ? 'admin-area.nawrt.com' : 'admin-area.kattoya.com') + ' مرة في نفس المتصفح.'; return; }
      const m = Math.round((Date.now() - rec.t) / 60000);
      el.textContent = `متوصل بالأدمن (آخر تحديث من ${m < 60 ? m + ' دقيقة' : Math.round(m / 60) + ' ساعة'})` + (tenantSlug() ? ` — التاجر: ${tenantSlug()}` : '');
    }
    p._open = () => { p.style.display = 'flex'; admStatus(); if (!branches.length) init(); };
    return p;
  }

  function buildFab() {
    if (!document.body || document.getElementById(FAB_ID)) return;
    const f = document.createElement('button');
    f.id = FAB_ID; f.type = 'button';
    f.title = 'زونات التوصيل في الفرع';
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

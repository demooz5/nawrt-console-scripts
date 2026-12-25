// ==UserScript==
// @name         Nawrt – ضغط صور المنتجات
// @namespace    mahmoud.nawrt.tools
// @version      1.4
// @updateURL    https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-image-compress.user.js
// @downloadURL  https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-image-compress.user.js
// @description  ينزّل صور المنتجات، يصغّرها ويضغطها، ويرفعها تاني على المنتج من تاب "الوسائط" — مع معاينة التوفير قبل التنفيذ
// @match        https://console.kattoya.com/*
// @match        https://console.nawrt.com/*
// @run-at       document-start
// @grant        GM_xmlhttpRequest
// @connect      fsn1.your-objectstorage.com
// @connect      your-objectstorage.com
// @connect      api.kattoya.com
// @connect      api.nawrt.com
// ==/UserScript==

(function () {
  'use strict';

  const API_HOST = /(^|\.)nawrt\.com$/.test(location.host) ? 'api.nawrt.com' : 'api.kattoya.com'; // برودكشن أو ستيج
  const API = 'https://' + API_HOST;
  const PANEL_ID = 'nawrt-imgs-panel';
  const FAB_ID = 'nawrt-imgs-fab';
  const STYLE_ID = 'nim-style';

  // ---------- جسر لصفحة الموقع (fetch + الراوتر) ----------
  // بيتحقن جوه الصفحة نفسها عشان يلتقط هيدرز الدخول ويراقب الرفع والحفظ ويفتح صفحات المنتجات
  function pageBridge() {
    if (window.__nimBridge) return;
    window.__nimBridge = true;
    const post = (type, data) => window.postMessage({ __nim: true, type, data }, '*');
    const of = window.fetch;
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
          if (h['x-authorization-employee-token']) post('hdrs', h);
        }
      } catch (e) { /* ignore */ }
      const p = of.apply(this, arguments);
      try {
        if (method === 'PUT' && /\/menu\/menu-items\/update(\?|$)/.test(url)) {
          let images = null;
          try { images = JSON.parse(init.body).images; } catch (e) { /* ignore */ }
          p.then(async (r) => {
            let msg = '';
            try { msg = ((await r.clone().json()) || {}).message || ''; } catch (e) { /* no body */ }
            post('saved', { ok: r.ok, status: r.status, msg, images });
          }).catch((e) => post('saved', { ok: false, status: 0, msg: String(e) }));
        }
        if (method === 'POST' && /\/media\/media\/upload/.test(url)) {
          p.then((r) => post('uploaded', { ok: r.ok, status: r.status })).catch((e) => post('uploaded', { ok: false, status: 0, msg: String(e) }));
        }
      } catch (e) { /* ignore */ }
      return p;
    };
    window.addEventListener('message', async (e) => {
      const m = e.data;
      if (e.source !== window || !m || !m.__nimCmd) return;
      if (m.__nimCmd === 'push') {
        try {
          const app = document.querySelector('#__nuxt').__vue_app__;
          await app.config.globalProperties.$router.push(m.url);
          post('pushed', { ok: true });
        } catch (err) { post('pushed', { ok: false, msg: String(err) }); }
      }
    });
  }
  (function inject() {
    const root = document.documentElement || document.head;
    if (!root) return void document.addEventListener('DOMContentLoaded', inject, { once: true });
    const s = document.createElement('script');
    s.textContent = '(function(){var API_HOST=' + JSON.stringify(API_HOST) + ';(' + pageBridge.toString() + ')();})();';
    root.appendChild(s);
    s.remove();
  })();

  let HDRS = null;
  const waiters = { saved: [], uploaded: [], pushed: [] };
  window.addEventListener('message', (e) => {
    const m = e.data;
    if (!m || !m.__nim) return;
    if (m.type === 'hdrs') HDRS = m.data;
    else (waiters[m.type] || []).splice(0).forEach((f) => f(m.data));
  });
  const waitMsg = (type, ms) =>
    new Promise((res) => {
      const t = setTimeout(() => res(null), ms);
      waiters[type].push((d) => { clearTimeout(t); res(d); });
    });

  async function api(path) {
    if (!HDRS) await waitFor(() => HDRS, 4000);
    if (!HDRS) throw new Error('لسه ما التقطتش بيانات الدخول — اعمل Refresh للصفحة وجرّب تاني');
    const r = await fetch(API + path, { headers: HDRS });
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
  const kb = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.round(b / 1024) + ' KB');
  const imgUrl = (x) => (typeof x === 'string' ? x : (x && (x.url || x.path)) || '');

  // ---------- تنزيل (بيتخطى CORS عن طريق Tampermonkey) ----------
  function gmReq(opts) {
    if (typeof GM_xmlhttpRequest !== 'function') throw new Error('محتاج Tampermonkey (GM_xmlhttpRequest)');
    return new Promise((res, rej) =>
      GM_xmlhttpRequest(Object.assign({
        timeout: 60000,
        onload: (r) => (r.status >= 200 && r.status < 300 ? res(r) : rej(new Error('HTTP ' + r.status))),
        onerror: () => rej(new Error('فشل التنزيل (اسمح للسكريبت بالاتصال بالـ storage)')),
        ontimeout: () => rej(new Error('انتهت مهلة التنزيل')),
      }, opts))
    );
  }
  const download = async (url) => (await gmReq({ method: 'GET', url, responseType: 'blob' })).response;
  async function headSize(url) {
    const r = await gmReq({ method: 'HEAD', url });
    const m = /content-length:\s*(\d+)/i.exec(r.responseHeaders || '');
    return m ? parseInt(m[1], 10) : 0;
  }

  // ---------- الضغط ----------
  async function compress(blob, { maxSide, quality }) {
    const bmp = await createImageBitmap(blob);
    const s = maxSide ? Math.min(1, maxSide / Math.max(bmp.width, bmp.height)) : 1;
    const w = Math.max(1, Math.round(bmp.width * s)), h = Math.max(1, Math.round(bmp.height * s));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); // الشفافية تبقى أبيض (JPEG)
    g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, 0, 0, w, h);
    const out = await new Promise((r) => c.toBlob(r, 'image/jpeg', quality));
    if (!out) throw new Error('الضغط فشل');
    return { blob: out, w, h, ow: bmp.width, oh: bmp.height };
  }

  // قرار الصورة: نستبدلها بس لو فعلاً اتوفّر حجم (أقل من 90% من الأصل) وهي أكبر من الحد الأدنى
  async function planImage(url, cfg) {
    const orig = await download(url);
    if (orig.size < cfg.minBytes) return { url, orig, use: orig, improved: false, before: orig.size, after: orig.size, why: 'أصغر من الحد' };
    const c = await compress(orig, cfg);
    if (c.blob.size >= orig.size * 0.9) return { url, orig, use: orig, improved: false, before: orig.size, after: orig.size, why: 'مفيش توفير يُذكر' };
    return { url, orig, use: c.blob, improved: true, before: orig.size, after: c.blob.size, dim: `${c.ow}×${c.oh} → ${c.w}×${c.h}` };
  }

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
  const safeName = (s) => (s || 'x').replace(/[\\/:*?"<>|]+/g, '-').trim().slice(0, 60) || 'x';
  const extOf = (b) => ((b.type || '').split('/')[1] || 'jpg').replace('jpeg', 'jpg').replace(/[^a-z0-9]/g, '') || 'jpg';

  // ---------- قراءة المنتجات ----------
  async function loadBranches() {
    const j = await api('/api/v1/branch/branches');
    return (j.data || []).map((b) => ({ id: b.id, menu_id: b.menu_id, branch: b.id }));
  }
  async function loadProducts() {
    // المنيوهات من قايمة المنيوهات نفسها (حتى لو التاجر مالوش فروع) + أي منيو مربوط بفرع
    const byMenu = new Map();
    try {
      const ms = await api('/api/v1/menu/menus');
      ((ms && ms.data) || ms || []).forEach((m) => { if (m && m.id && !byMenu.has(m.id)) byMenu.set(m.id, null); });
    } catch (e) { /* نكمّل بالفروع */ }
    try {
      (await loadBranches()).forEach((b) => { if (b.menu_id && !byMenu.get(b.menu_id)) byMenu.set(b.menu_id, b); });
    } catch (e) { /* نكمّل بالمنيوهات */ }
    if (!byMenu.size) throw new Error('مالقيتش أي منيو للتاجر ده');
    const out = [], seen = new Set();
    for (const [menuId, b] of byMenu) {
      const j = await api(`/api/v1/menu/frontend/branch-menu?viewHidden=1&menu_id=${menuId}` + (b ? `&branch_id=${b.id}` : ''));
      for (const g of (j.data && j.data.groups) || []) {
        const gt = lname(g.name);
        for (const it of g.items || []) {
          const imgs = (Array.isArray(it.images) ? it.images : []).map(imgUrl).filter(Boolean);
          if (seen.has(it.id)) continue; seen.add(it.id);
          out.push({ id: it.id, name: lname(it.name), group: gt, groupId: it.group_id || g.id, menuId, imgs, size: null });
        }
      }
    }
    return out;
  }

  // ---------- فتح المنتج ورفع الصور من تاب "الوسائط" ----------
  async function openMedia(prod, accept) {
    const url = `/menus/${prod.menuId}/groups/${prod.groupId}/products/${prod.id}/edit`;
    if (location.pathname !== url) {
      const pushed = waitMsg('pushed', 15000);
      window.postMessage({ __nimCmd: 'push', url }, '*');
      const r = await pushed;
      if (!r || !r.ok) throw new Error('مقدرتش أفتح صفحة المنتج');
    }
    // أمان: ما نحفظش غير لو اسم المنتج المفتوح يتطابق
    const ok = await waitFor(
      () =>
        location.pathname === url &&
        document.querySelector('button.pf-tab') &&
        [...document.querySelectorAll('input,textarea')].some((i) => accept.includes(norm(i.value))),
      15000
    );
    if (!ok) throw new Error('صفحة المنتج ما حمّلتش أو الاسم ما اتطابقش');
    await sleep(400);
    const tab = [...document.querySelectorAll('button.pf-tab')].find((b) => b.textContent.trim() === 'الوسائط');
    if (!tab) throw new Error('تاب الوسائط مش موجود');
    tab.click();
    const roots = await waitFor(() => {
      const r = document.querySelectorAll('.filepond--root');
      return r.length >= 1 ? [...r] : null;
    }, 8000);
    if (!roots) throw new Error('خانة رفع الصور ما ظهرتش');
    await sleep(500);
    return roots;
  }

  async function clearPond(root) {
    for (let i = 0; i < 8; i++) {
      const btn = root.querySelector('.filepond--item button.filepond--action-remove-item');
      if (!btn) break;
      btn.click();
      await sleep(500);
    }
  }
  async function addFile(root, blob, name) {
    const inp = root.querySelector('input.filepond--browser');
    if (!inp) throw new Error('حقل رفع الملفات مش موجود');
    const waiter = waitMsg('uploaded', 45000);
    const dt = new DataTransfer();
    dt.items.add(new File([blob], name, { type: blob.type || 'image/jpeg' }));
    inp.files = dt.files;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    const r = await waiter;
    if (!r || !r.ok) throw new Error('رفع الصورة فشل' + (r ? ` (${r.status})` : ' (مفيش رد)'));
    await sleep(500);
  }

  async function processProduct(prod, cfg, apply, bag) {
    const d = ((await api('/api/v1/menu/menu-items/' + prod.id)).data) || {};
    const urls = (Array.isArray(d.images) ? d.images : []).map(imgUrl).filter(Boolean);
    if (!urls.length) return { status: 'none' };
    const plans = [];
    for (const u of urls) plans.push(await planImage(u, cfg));
    const before = plans.reduce((a, p) => a + p.before, 0);
    const after = plans.reduce((a, p) => a + p.after, 0);
    if (!plans.some((p) => p.improved)) return { status: 'nogain', before, after };
    if (!apply) return { status: 'preview', before, after, dim: (plans[0] && plans[0].dim) || '' };

    if (bag) plans.forEach((p, i) => bag.push({ name: `${safeName(prod.group)}/${safeName(prod.name)}-${prod.id.slice(0, 6)}/${i + 1}.${extOf(p.orig)}`, blob: p.orig }));
    const names = new Set([norm(prod.name)]);
    if (d.names && typeof d.names === 'object') Object.values(d.names).forEach((n) => n && names.add(norm(String(n))));
    if (typeof d.name === 'string') names.add(norm(d.name));
    const roots = await openMedia(prod, [...names]);

    const base = (i) => `${prod.id.slice(0, 8)}-${i + 1}.jpg`;
    // الصورة الرئيسية
    if (plans[0].improved) {
      await clearPond(roots[0]);
      await addFile(roots[0], plans[0].use, base(0));
    }
    // الصور الإضافية: بنرجّعها كلها بنفس الترتيب (الأصل لو ما اتضغطتش)
    if (plans.length > 1 && plans.slice(1).some((p) => p.improved)) {
      if (!roots[1]) throw new Error('خانة الصور الإضافية مش موجودة');
      await clearPond(roots[1]);
      for (let i = 1; i < plans.length; i++) await addFile(roots[1], plans[i].use, base(i));
    }

    const saved = waitMsg('saved', 40000);
    const save = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'حفظ' && !b.disabled);
    if (!save) throw new Error('زر الحفظ مش متاح');
    save.click();
    const res = await saved;
    if (!res || !res.ok) throw new Error(`الحفظ فشل${res ? ` (${res.status}) ${res.msg || ''}` : ' (مفيش رد)'}`);
    await sleep(700);
    return { status: 'done', before, after };
  }

  // ---------- الواجهة (هوية نورت) ----------
  const ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="{S}" height="{S}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>';
  const icon = (n) => ICON.replace(/\{S\}/g, n);

  function injectStyle() {
    if (document.getElementById(STYLE_ID) || !document.head) return;
    const st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = `
#${FAB_ID}{position:fixed;left:16px;bottom:184px;z-index:99998;width:46px;height:46px;border-radius:50%;border:0;padding:0;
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

#${PANEL_ID} .nhp-thumb{width:46px;height:46px;border-radius:8px;object-fit:cover;background:#f1f5f9;flex:none;border:1px solid #eef0f4}
#${PANEL_ID} .nhp-thumb--none{display:flex;align-items:center;justify-content:center;color:#cbd5e1;font-size:18px}
#${PANEL_ID} .nhp-badge--mid{background:rgba(245,158,11,.14);color:#b45309}
#${PANEL_ID} .nhp-badge--big{background:rgba(220,38,38,.12);color:#b91c1c}
#${PANEL_ID} .nhp-badge--ok{background:rgba(22,163,74,.12);color:#15803d}
#${PANEL_ID} .nhp-card.nhp-over{outline:2px dashed var(--primary_color,#b42025);outline-offset:-2px;background:rgba(var(--primary_color_rgb,180,32,37),.06)}
#${PANEL_ID} .nhp-card.nhp-has-new{border-color:#16a34a;background:rgba(22,163,74,.05)}
#${PANEL_ID} .nhp-thumb{cursor:copy}
#${PANEL_ID} .nhp-new{flex:none;display:inline-flex;align-items:center;gap:4px;font-size:11px;font-weight:600;padding:2px 4px 2px 8px;border-radius:999px;background:rgba(22,163,74,.12);color:#15803d}
#${PANEL_ID} .nhp-new button{border:0;background:transparent;color:#15803d;cursor:pointer;font-size:12px;padding:0 4px;line-height:1}
#${PANEL_ID} .nhp-dz{border:2px dashed rgba(var(--primary_color_rgb,180,32,37),.35);border-radius:12px;padding:12px;text-align:center;font-size:12px;color:#64748b;cursor:pointer;line-height:1.6;background:#fff}
#${PANEL_ID} .nhp-dz.nhp-over{border-color:var(--primary_color,#b42025);color:var(--primary_color,#b42025);background:rgba(var(--primary_color_rgb,180,32,37),.05)}
#${PANEL_ID} .nhp-btn--wide{flex:none}
#${PANEL_ID} .nhp-btn{white-space:nowrap}
#${PANEL_ID} .nhp-actions{flex-wrap:wrap}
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
            <div class="nhp-eyebrow">إعدادات المنتج · الوسائط</div>
            <div class="nhp-title">ضغط صور المنتجات</div>
          </div>
          <div class="nhp-x">
            <button class="nhp-icon-btn" id="nhp-refresh" title="تحديث">⟳</button>
            <button class="nhp-icon-btn" id="nhp-close" title="إغلاق (Esc)">✕</button>
          </div>
        </div>
        <div class="nhp-body">
          <aside class="nhp-side">
            <div class="nhp-sec">١) جودة الضغط</div>
            <div class="nhp-chips">
              <label class="nhp-chip"><input type="radio" name="nhp-q" value="0.6">60%</label>
              <label class="nhp-chip"><input type="radio" name="nhp-q" value="0.7">70%</label>
              <label class="nhp-chip"><input type="radio" name="nhp-q" value="0.8" checked>80%</label>
              <label class="nhp-chip"><input type="radio" name="nhp-q" value="0.9">90%</label>
            </div>

            <div class="nhp-sec">٢) أقصى مقاس (بكسل)</div>
            <div class="nhp-chips">
              <label class="nhp-chip"><input type="radio" name="nhp-s" value="600">600</label>
              <label class="nhp-chip"><input type="radio" name="nhp-s" value="800" checked>800</label>
              <label class="nhp-chip"><input type="radio" name="nhp-s" value="1000">1000</label>
              <label class="nhp-chip"><input type="radio" name="nhp-s" value="1200">1200</label>
              <label class="nhp-chip"><input type="radio" name="nhp-s" value="0">من غير تصغير</label>
            </div>

            <div class="nhp-sec">٣) تجاهل الصور الأصغر من</div>
            <div class="nhp-chips">
              <label class="nhp-chip"><input type="radio" name="nhp-m" value="0">بدون</label>
              <label class="nhp-chip"><input type="radio" name="nhp-m" value="51200">50 KB</label>
              <label class="nhp-chip"><input type="radio" name="nhp-m" value="102400" checked>100 KB</label>
              <label class="nhp-chip"><input type="radio" name="nhp-m" value="204800">200 KB</label>
            </div>
            <div class="nhp-hint">الصورة بتتغيّر بس لو الضغط وفّر أكتر من 10% من حجمها، وإلا بتفضل زي ما هي. التصغير بيحافظ على النسبة ومبيكبّرش أي صورة.</div>

            <div class="nhp-sec">٤) تغيير صورة المنتج</div>
            <div class="nhp-dz" id="nhp-dz">اسحب صورة هنا تتحط للمنتجات اللي معلّم عليها<br><span style="font-size:11px">أو اسحبها على المنتج نفسه في القايمة، أو اضغط على صورته المصغّرة. صور كتير مرة واحدة؟ سمّي كل ملف باسم المنتج.</span></div>
            <input type="file" id="nhp-dz-file" accept="image/*" multiple style="display:none">
            <button class="nhp-btn nhp-btn--primary nhp-btn--wide" id="nhp-upnew" disabled>ارفع الصور الجديدة (0)</button>
            <div class="nhp-hint">الصورة الجديدة بتتضغط بنفس الجودة والمقاس اللي فوق، وبتبقى الصورة الرئيسية للمنتج. الصور الإضافية بتفضل زي ما هي.</div>

            <label class="nhp-chip" style="margin-top:12px"><input type="checkbox" id="nhp-zip" checked>احفظ نسخة من الصور الأصلية (ZIP) قبل الرفع</label>
            <div class="nhp-log" id="nhp-log"></div>
            <div class="nhp-actions">
              <button class="nhp-btn nhp-btn--ghost nhp-btn--wide" id="nhp-prev">احسب التوفير</button>
              <button class="nhp-btn nhp-btn--primary" id="nhp-run">ضغط ورفع (0)</button>
              <button class="nhp-btn nhp-btn--ghost" id="nhp-stop" disabled>إيقاف</button>
            </div>
            <div class="nhp-hint">"احسب التوفير" بينزّل ويضغط من غير ما يرفع حاجة. الرفع بيمر على موافقة إدارة نورت.</div>
          </aside>
          <main class="nhp-main">
            <div class="nhp-bar">
              <input class="nhp-search" id="nhp-search" placeholder="ابحث في المنتجات...">
              <label class="nhp-all"><input type="checkbox" id="nhp-all"> تحديد كل المعروض</label>
            </div>
            <div class="nhp-chips">
              <label class="nhp-chip"><input type="radio" name="nhp-f" value="all" checked>الكل</label>
              <label class="nhp-chip"><input type="radio" name="nhp-f" value="100">فوق 100 KB</label>
              <label class="nhp-chip"><input type="radio" name="nhp-f" value="300">فوق 300 KB</label>
              <label class="nhp-chip"><input type="radio" name="nhp-f" value="1024">فوق 1 MB</label>
              <label class="nhp-chip"><input type="radio" name="nhp-f" value="noimg">بدون صورة</label>
              <span style="flex:1"></span>
              <label class="nhp-chip"><input type="checkbox" id="nhp-bysize">ترتيب بالحجم</label>
            </div>
            <div class="nhp-hint" id="nhp-scan"></div>
            <div class="nhp-list" id="nhp-list"><span class="nhp-msg">جاري تحميل المنتجات...</span></div>
          </main>
        </div>
      </div>`;
    let running = false, stop = false, scanToken = 0;
    p.addEventListener('mousedown', (e) => { if (e.target === p && !running) p.style.display = 'none'; });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && p.style.display === 'flex' && !running) p.style.display = 'none'; });
    document.body.appendChild(p);

    const $ = (s) => p.querySelector(s);
    const logBox = $('#nhp-log');
    const log = (m) => { logBox.style.display = 'block'; logBox.textContent += m + '\n'; logBox.scrollTop = logBox.scrollHeight; };
    const list = $('#nhp-list');
    const rows = () => [...list.querySelectorAll('.nhp-row')];
    const checkedRows = () => rows().filter((r) => r.querySelector('input').checked);
    const radio = (n) => (p.querySelector(`input[name="${n}"]:checked`) || {}).value;
    const updateCount = () => { $('#nhp-run').textContent = `ضغط ورفع (${checkedRows().length})`; };
    const cfgNow = () => ({ quality: parseFloat(radio('nhp-q')), maxSide: parseInt(radio('nhp-s'), 10) || 0, minBytes: parseInt(radio('nhp-m'), 10) || 0 });

    let products = [];
    let pickFor = null;
    const hasFiles = (e) => e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
    const imgFiles = (fl) => [...(fl || [])].filter((f) => /^image\//.test(f.type) || /\.(jpe?g|png|webp|gif|bmp|heic)$/i.test(f.name));
    const rowOf = (pr) => rows().find((r) => r._prod === pr);
    const pending = () => products.filter((pr) => pr._new);
    const updateNewCount = () => { const n = pending().length; const b = $('#nhp-upnew'); b.textContent = `ارفع الصور الجديدة (${n})`; b.disabled = running || !n; };
    function paintNew(row) {
      const pr = row._prod;
      if (row._newTag) { row._newTag.remove(); row._newTag = null; }
      const th = row.querySelector('.nhp-thumb');
      row.classList.toggle('nhp-has-new', !!pr._new);
      if (row._badge) row._badge.style.visibility = pr._new ? 'hidden' : '';
      if (row._badge && pr._new) row._badge.style.position = 'absolute'; else if (row._badge) row._badge.style.position = '';
      if (pr._new) {
        if (th.tagName === 'IMG') th.src = pr._new.url;
        else { const im = document.createElement('img'); im.className = 'nhp-thumb'; im.src = pr._new.url; im.title = th.title; im.onclick = th.onclick; im.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); pickFor = [pr]; $('#nhp-dz-file').click(); }); th.replaceWith(im); }
        const tag = document.createElement('span'); tag.className = 'nhp-new'; tag.textContent = 'جديدة'; tag.title = 'صورة جديدة ' + kb(pr._new.file.size) + ' — لسه ما اترفعتش';
        const x = document.createElement('button'); x.type = 'button'; x.textContent = '✕'; x.title = 'شيل الصورة الجديدة';
        x.onclick = (e) => { e.preventDefault(); e.stopPropagation(); clearNew(pr); };
        tag.appendChild(x); row.insertBefore(tag, row._badge); row._newTag = tag;
      } else if (th.tagName === 'IMG') {
        if (pr.imgs[0]) th.src = pr.imgs[0];
        else { const sp = document.createElement('span'); sp.className = 'nhp-thumb nhp-thumb--none'; sp.textContent = '—'; sp.title = th.title; sp.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); pickFor = [pr]; $('#nhp-dz-file').click(); }); th.replaceWith(sp); }
      }
    }
    function setNew(pr, file) {
      if (pr._new && pr._new.url) { try { URL.revokeObjectURL(pr._new.url); } catch (e) {} }
      pr._new = { file, url: URL.createObjectURL(file) };
      const r = rowOf(pr); if (r) paintNew(r);
      updateNewCount();
    }
    function clearNew(pr) {
      if (pr._new && pr._new.url) { try { URL.revokeObjectURL(pr._new.url); } catch (e) {} }
      pr._new = null; const r = rowOf(pr); if (r) paintNew(r);
      updateNewCount();
    }
    // ملفات كتير: كل ملف يروح للمنتج اللي اسمه زي اسم الملف
    function assignFiles(files, targets) {
      files = imgFiles(files);
      if (!files.length) return log('مفيش صور في اللي اتسحب.');
      if (targets && targets.length) {
        if (files.length === 1) { targets.forEach((t) => setNew(t, files[0])); return log(`🖼 اتحطت صورة جديدة لـ ${targets.length} منتج. دوس "ارفع الصور الجديدة".`); }
      }
      const byName = new Map(products.map((pr) => [norm(pr.name), pr]));
      let hit = 0; const miss = [];
      files.forEach((f) => {
        const base = norm(f.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').replace(/\s*\(\d+\)$/, ''));
        let pr = byName.get(base);
        if (!pr) { const c = products.filter((x) => norm(x.name).includes(base) || base.includes(norm(x.name))); if (c.length === 1) pr = c[0]; }
        if (pr) { setNew(pr, f); hit++; } else miss.push(f.name);
      });
      if (files.length === 1 && !hit) return log('علّم على المنتج الأول، أو اسحب الصورة على المنتج نفسه في القايمة.');
      log(`🖼 اتربطت ${hit} صورة بالأسماء${miss.length ? ` | مالقيتش منتج لـ: ${miss.join('، ')}` : ''}`);
    }

    const sizeBadge = (b) => {
      const sp = document.createElement('span');
      if (!b) { sp.style.display = 'none'; return sp; }
      sp.className = 'nhp-badge ' + (b >= 1048576 ? 'nhp-badge--big' : b >= 307200 ? 'nhp-badge--mid' : 'nhp-badge--ok');
      sp.textContent = kb(b);
      return sp;
    };

    function makeRow(pr) {
      const row = document.createElement('label');
      row.className = 'nhp-row nhp-card';
      row._prod = pr;
      row._key = norm(pr.name + ' ' + pr.group);
      const cb = document.createElement('input');
      cb.type = 'checkbox'; cb.onchange = updateCount;
      let th;
      if (pr.imgs[0]) { th = document.createElement('img'); th.className = 'nhp-thumb'; th.loading = 'lazy'; th.src = pr.imgs[0]; }
      else { th = document.createElement('span'); th.className = 'nhp-thumb nhp-thumb--none'; th.textContent = '—'; }
      const nm = document.createElement('span');
      nm.className = 'nhp-card-name'; nm.textContent = pr.name;
      row.append(cb, th, nm);
      row._badge = sizeBadge(pr.size);
      row.appendChild(row._badge);
      // صورة جديدة: سحب على الكارت أو كليك على الصورة المصغّرة
      th.title = 'اسحب صورة هنا أو اضغط تختار صورة جديدة';
      th.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); pickFor = [pr]; $('#nhp-dz-file').click(); });
      row.addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); e.stopPropagation(); row.classList.add('nhp-over'); } });
      row.addEventListener('dragleave', () => row.classList.remove('nhp-over'));
      row.addEventListener('drop', (e) => {
        if (!hasFiles(e)) return;
        e.preventDefault(); e.stopPropagation(); row.classList.remove('nhp-over');
        const f = imgFiles(e.dataTransfer.files)[0];
        if (!f) return log('الملف ده مش صورة.');
        // لو الكارت معلّم عليه ومعاه منتجات تانية معلّمة: الصورة تتحط لكلهم
        const targets = cb.checked && checkedRows().length > 1 ? checkedRows().map((r) => r._prod) : [pr];
        if (targets.length > 1 && !confirm(`تحط الصورة دي لـ ${targets.length} منتج معلّم عليهم؟\n(إلغاء = للمنتج ده بس)`)) targets.splice(0, targets.length, pr);
        targets.forEach((t) => setNew(t, f));
      });
      paintNew(row);
      return row;
    }

    function render() {
      list.textContent = '';
      if (!products.length) { list.innerHTML = '<span class="nhp-msg">مفيش منتجات</span>'; updateCount(); return; }
      if ($('#nhp-bysize').checked) {
        const sorted = [...products].sort((a, b) => (b.size || 0) - (a.size || 0));
        sorted.forEach((pr) => list.appendChild(makeRow(pr)));
      } else {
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
          const groupRows = g.items.map((pr) => { const r = makeRow(pr); list.appendChild(r); return r; });
          gc.onchange = () => {
            groupRows.forEach((r) => { if (r.style.display !== 'none') r.querySelector('input').checked = gc.checked; });
            updateCount();
          };
          head._rows = groupRows;
        }
      }
      $('#nhp-all').checked = false;
      applyFilter();
      updateCount();
    }

    function applyFilter() {
      const q = norm($('#nhp-search').value);
      const f = radio('nhp-f');
      rows().forEach((r) => {
        const pr = r._prod;
        let ok = true;
        if (f === 'noimg') ok = !pr.imgs.length;
        else if (f !== 'all') ok = (pr.size || 0) >= parseInt(f, 10) * 1024;
        r.style.display = ok && (!q || r._key.includes(q)) ? 'flex' : 'none';
      });
      list.querySelectorAll('.nhp-head').forEach((h) => {
        h.style.display = h._rows.some((r) => r.style.display !== 'none') ? '' : 'none';
      });
    }

    // فحص أحجام الصور (HEAD فقط، من غير تنزيل)
    async function scanSizes() {
      const token = ++scanToken;
      const todo = products.filter((pr) => pr.imgs[0] && pr.size === null);
      const info = $('#nhp-scan');
      if (!todo.length) { info.textContent = ''; return; }
      let done = 0, idx = 0;
      info.textContent = `بفحص أحجام الصور... 0/${todo.length}`;
      const worker = async () => {
        while (idx < todo.length && token === scanToken) {
          const pr = todo[idx++];
          try { pr.size = await headSize(pr.imgs[0]); } catch (e) { pr.size = 0; }
          done++;
          const row = rows().find((r) => r._prod === pr);
          if (row) { const nb = sizeBadge(pr.size); row.replaceChild(nb, row._badge); row._badge = nb; }
          info.textContent = `بفحص أحجام الصور... ${done}/${todo.length}`;
        }
      };
      try {
        await Promise.all([worker(), worker(), worker(), worker()]);
        if (token === scanToken) { info.textContent = 'تم فحص الأحجام (الصورة الرئيسية لكل منتج).'; applyFilter(); }
      } catch (e) { info.textContent = 'تعذّر فحص الأحجام: ' + e.message; }
    }

    async function init() {
      list.innerHTML = '<span class="nhp-msg">جاري تحميل المنتجات...</span>';
      try {
        products = await loadProducts();
        render();
        scanSizes();
      } catch (e) {
        list.innerHTML = '';
        const er = document.createElement('span');
        er.className = 'nhp-msg'; er.textContent = 'تعذّر التحميل: ' + e.message;
        list.appendChild(er);
      }
    }

    $('#nhp-search').oninput = applyFilter;
    p.querySelectorAll('input[name="nhp-f"]').forEach((i) => (i.onchange = applyFilter));
    $('#nhp-bysize').onchange = render;
    $('#nhp-all').onchange = (e) => {
      rows().filter((r) => r.style.display !== 'none').forEach((r) => (r.querySelector('input').checked = e.target.checked));
      updateCount();
    };
    $('#nhp-close').onclick = () => { if (!running) p.style.display = 'none'; };
    $('#nhp-refresh').onclick = () => { if (!running) { products = []; init(); } };
    $('#nhp-stop').onclick = () => (stop = true);
    const dz = $('#nhp-dz'), dzf = $('#nhp-dz-file');
    dz.onclick = () => { pickFor = null; dzf.click(); };
    dzf.onchange = () => { const fl = [...dzf.files]; dzf.value = ''; if (pickFor) { const f = imgFiles(fl)[0]; if (f) pickFor.forEach((t) => setNew(t, f)); else log('الملف ده مش صورة.'); pickFor = null; } else assignFiles(fl, checkedRows().map((r) => r._prod)); };
    dz.addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); dz.classList.add('nhp-over'); } });
    dz.addEventListener('dragleave', () => dz.classList.remove('nhp-over'));
    dz.addEventListener('drop', (e) => { if (!hasFiles(e)) return; e.preventDefault(); dz.classList.remove('nhp-over'); assignFiles(e.dataTransfer.files, checkedRows().map((r) => r._prod)); });
    // عشان الصورة ما تتفتحش في التاب لو اتسابت برّه الخانات
    p.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
    p.addEventListener('drop', (e) => { if (hasFiles(e)) e.preventDefault(); });

    async function uploadNew() {
      const list = pending();
      logBox.textContent = '';
      if (!list.length) return;
      const cfg = cfgNow();
      if (!confirm(`هغيّر الصورة الرئيسية لـ ${list.length} منتج\nبضغط ${Math.round(cfg.quality * 100)}% | أقصى مقاس ${cfg.maxSide || 'كما هو'}\n\n(هيفتح صفحة كل منتج ويحفظه — متقفلش الصفحة لحد ما يخلص)`)) return;
      running = true; stop = false;
      ['#nhp-run', '#nhp-prev', '#nhp-upnew'].forEach((s) => ($(s).disabled = true)); $('#nhp-stop').disabled = false;
      const bag = $('#nhp-zip').checked ? [] : null;
      let ok = 0, fail = 0, i = 0;
      for (const pr of list) {
        if (stop) { log('⏹ اتوقف.'); break; }
        i++;
        try {
          const f = pr._new.file;
          let use = f, note = 'من غير ضغط';
          try { const c = await compress(f, cfg); if (c.blob.size < f.size || !/jpe?g|png|webp/i.test(f.type)) { use = c.blob; note = `${c.ow}×${c.oh} → ${c.w}×${c.h}`; } } catch (e) { if (!/jpe?g|png|webp/i.test(f.type)) throw new Error('صيغة الصورة مش مدعومة: ' + (f.type || f.name)); }
          const d = ((await api('/api/v1/menu/menu-items/' + pr.id)).data) || {};
          const oldUrl = (Array.isArray(d.images) ? d.images : []).map(imgUrl).filter(Boolean)[0];
          if (bag && oldUrl) { try { const o = await download(oldUrl); bag.push({ name: `${safeName(pr.group)}/${safeName(pr.name)}-${pr.id.slice(0, 6)}/old-1.${extOf(o)}`, blob: o }); } catch (e) { log(`⚠ ${pr.name}: مقدرتش أحفظ نسخة من الصورة القديمة`); } }
          const names = new Set([norm(pr.name)]);
          if (d.names && typeof d.names === 'object') Object.values(d.names).forEach((n) => n && names.add(norm(String(n))));
          if (typeof d.name === 'string') names.add(norm(d.name));
          const roots = await openMedia(pr, [...names]);
          await clearPond(roots[0]);
          await addFile(roots[0], use, `${pr.id.slice(0, 8)}-new.jpg`);
          const saved = waitMsg('saved', 40000);
          const save = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'حفظ' && !b.disabled);
          if (!save) throw new Error('زر الحفظ مش متاح');
          save.click();
          const res = await saved;
          if (!res || !res.ok) throw new Error(`الحفظ فشل${res ? ` (${res.status}) ${res.msg || ''}` : ' (مفيش رد)'}`);
          await sleep(700);
          ok++;
          log(`✔ ${pr.name}: صورة جديدة ${kb(use.size)} (${note})  (${i}/${list.length})`);
          const keep = pr._new.url; pr._new = null; pr.imgs = [keep, ...pr.imgs.slice(1)]; pr.size = use.size;
          const r = rowOf(pr); if (r) { paintNew(r); const nb = sizeBadge(pr.size); r.replaceChild(nb, r._badge); r._badge = nb; }
        } catch (e) { fail++; log(`✖ ${pr.name}: ${e.message}`); }
      }
      log(`خلص. اتغيّرت: ${ok} | فشل: ${fail}${fail ? ' (الصور اللي فشلت لسه مستنية — دوس الزرار تاني)' : ''}`);
      if (bag && bag.length) {
        try { saveBlob(await makeZip(bag), `nawrt-old-images-${new Date().toISOString().slice(0, 10)}.zip`); log(`💾 اتحفظ ZIP فيه ${bag.length} صورة قديمة (في التنزيلات).`); } catch (e) { log('تعذّر عمل ZIP: ' + e.message); }
      }
      running = false;
      $('#nhp-run').disabled = false; $('#nhp-prev').disabled = false; $('#nhp-stop').disabled = true; updateNewCount();
    }
    $('#nhp-upnew').onclick = uploadNew;

    async function run(apply) {
      const chosen = checkedRows().map((r) => r._prod).filter((pr) => pr.imgs.length);
      logBox.textContent = '';
      if (!chosen.length) return log('اختار منتج واحد (عليه صورة) على الأقل.');
      const cfg = cfgNow();
      if (apply) {
        const msg = `هضغط وأرفع صور ${chosen.length} منتج\nجودة ${Math.round(cfg.quality * 100)}% | أقصى مقاس ${cfg.maxSide || 'كما هو'} | تجاهل الأصغر من ${kb(cfg.minBytes)}\n\n(هيفتح صفحة كل منتج ويحفظه — متقفلش الصفحة لحد ما يخلص)`;
        if (!confirm(msg)) return;
      }
      running = true; stop = false;
      $('#nhp-run').disabled = true; $('#nhp-prev').disabled = true; $('#nhp-stop').disabled = false; $('#nhp-upnew').disabled = true;
      let ok = 0, same = 0, fail = 0, i = 0, saved = 0;
      const bag = apply && $('#nhp-zip').checked ? [] : null;
      for (const pr of chosen) {
        if (stop) { log('⏹ اتوقف.'); break; }
        i++;
        try {
          const r = await processProduct(pr, cfg, apply, bag);
          if (r.status === 'done' || r.status === 'preview') {
            ok++; saved += r.before - r.after;
            log(`${apply ? '✔' : '≈'} ${pr.name}: ${kb(r.before)} ← ${kb(r.after)} (-${Math.round((1 - r.after / r.before) * 100)}%)  (${i}/${chosen.length})`);
          } else { same++; log(`– ${pr.name}: ${r.status === 'none' ? 'مفيش صورة' : 'مفيش توفير يُذكر'}`); }
        } catch (e) {
          fail++; log(`✖ ${pr.name}: ${e.message}`);
        }
      }
      log(`${apply ? 'خلص' : 'المعاينة خلصت'}. ${apply ? 'اتحفظ' : 'هيتوفّر'}: ${ok} منتج (${kb(Math.max(0, saved))}) | من غير تغيير: ${same} | فشل: ${fail}`);
      if (bag && bag.length) {
        try {
          saveBlob(await makeZip(bag), `nawrt-original-images-${new Date().toISOString().slice(0, 10)}.zip`);
          log(`💾 اتحفظ ZIP فيه ${bag.length} صورة أصلية (في التنزيلات).`);
        } catch (e) { log('تعذّر عمل ZIP: ' + e.message); }
      }
      running = false;
      $('#nhp-run').disabled = false; $('#nhp-prev').disabled = false; $('#nhp-stop').disabled = true; updateNewCount();
    }
    $('#nhp-run').onclick = () => run(true);
    $('#nhp-prev').onclick = () => run(false);

    p._open = () => { p.style.display = 'flex'; if (!products.length) init(); };
    return p;
  }

  function buildFab() {
    if (!document.body || document.getElementById(FAB_ID)) return;
    const f = document.createElement('button');
    f.id = FAB_ID; f.type = 'button';
    f.title = 'ضغط صور المنتجات';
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

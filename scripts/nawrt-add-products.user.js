// ==UserScript==
// @name         Nawrt – إضافة منتجات من أي موقع
// @namespace    nawrt-add-products
// @version      1.0
// @updateURL    https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-add-products.user.js
// @downloadURL  https://raw.githubusercontent.com/demooz5/nawrt-console-scripts/main/scripts/nawrt-add-products.user.js
// @description  حط لينك أي موقع/منيو: بيسحب الأقسام والمنتجات (الاسم، الصورة، السعر، الوصف، السعرات، وقت التحضير) ويعمل لكل قسم مجموعة في المنيو ويضيف المنتجات جواها — مع مراجعة قبل الإضافة وتقرير Excel
// @match        *://*/*
// @run-at       document-start
// @grant        GM_xmlhttpRequest
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_addValueChangeListener
// @grant        GM_openInTab
// @grant        unsafeWindow
// @connect      *
// ==/UserScript==

(function () {
  'use strict';
  const W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  const IS_CONSOLE = /^console\.(kattoya|nawrt)\.com$/.test(location.hostname);
  const GRAB_FLAG = 'nawrt-grab';
  let grabMode = false;
  try { grabMode = location.hash.includes(GRAB_FLAG) || sessionStorage.getItem(GRAB_FLAG) === '1'; } catch (e) {}
  if (!IS_CONSOLE && !grabMode) return;
  if (W.__nawrtAddProducts) return;
  W.__nawrtAddProducts = true;

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const norm = (s) => String(s || '').toLowerCase().replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const clean = (s) => String(s == null ? '' : s).replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
  const AR_DIG = { '٠': 0, '١': 1, '٢': 2, '٣': 3, '٤': 4, '٥': 5, '٦': 6, '٧': 7, '٨': 8, '٩': 9 };
  const toNum = (v) => {
    if (v == null || v === '' || typeof v === 'boolean') return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    if (typeof v === 'object') return null;
    const s = String(v).replace(/[٠-٩]/g, (d) => AR_DIG[d]).replace(/٫/g, '.').replace(/,(?=\d{3}\b)/g, '').replace(',', '.');
    const m = s.match(/-?\d+(?:\.\d+)?/);
    return m ? parseFloat(m[0]) : null;
  };

  /* ================= الاستخراج (مشترك بين الكونسول وتاب الموقع) ================= */
  const CUR = '(?:ج\\.?\\s?م|جنيه|جنية|EGP|E£|LE|L\\.E|SAR|SR|ر\\.?\\s?س|ريال|AED|د\\.?\\s?إ|درهم|KWD|د\\.?\\s?ك|دينار|QAR|ر\\.?\\s?ق|BHD|OMR|JOD|\\$|USD|€|EUR|£)';
  const PRICE_RE = new RegExp(`(?:${CUR}\\s*[\\d٠-٩][\\d٠-٩.,٫]*|[\\d٠-٩][\\d٠-٩.,٫]*\\s*${CUR})`, 'i');
  const CAL_RE = /([\d٠-٩]+(?:[.,][\d٠-٩]+)?)\s*(?:k?cal|kcal|calories|كالوري|سعر(?:ة)?\s*حراري|سعرات|كيلو\s*كالوري)/i;
  const PREP_RE = /([\d٠-٩]+)\s*(?:-\s*[\d٠-٩]+\s*)?(?:min|mins|minutes|دقيقة|دقائق|دقيقه|د\b)/i;

  const absUrl = (u, base) => {
    if (!u || typeof u !== 'string') return '';
    u = u.trim();
    if (/^data:/i.test(u)) return '';
    try { const x = new URL(u, base); return /^https?:$/.test(x.protocol) ? x.href : ''; } catch (e) { return ''; }
  };
  const pickStr = (v) => {
    if (v == null) return '';
    if (typeof v === 'string' || typeof v === 'number') return clean(v);
    if (Array.isArray(v)) return pickStr(v[0]);
    if (typeof v === 'object') return clean(v.ar || v.ar_SA || v.ar_EG || v.arabic || v.en || v.en_US || v.english || v.value || v.text || v.name || v.title || Object.values(v).find((x) => typeof x === 'string') || '');
    return '';
  };
  const NAME_K = ['name', 'title', 'item_name', 'itemName', 'product_name', 'productName', 'dish_name', 'names', 'label', 'display_name', 'displayName', 'name_ar', 'nameAr', 'name_en', 'nameEn', 'arabic_name', 'english_name'];
  const PRICE_K = ['price', 'final_price', 'finalPrice', 'sale_price', 'salePrice', 'current_price', 'currentPrice', 'base_price', 'basePrice', 'unit_price', 'unitPrice', 'price_value', 'priceValue', 'amount', 'cost', 'selling_price', 'regular_price', 'original_price', 'min_price', 'minPrice', 'starting_price', 'display_price', 'displayPrice', 'formatted_price', 'formattedPrice', 'prices', 'offers', 'variants', 'price_range', 'priceRange'];
  const IMG_K = ['image', 'image_url', 'imageUrl', 'imageURL', 'img', 'img_url', 'photo', 'photo_url', 'photoUrl', 'picture', 'thumbnail', 'thumb', 'thumbnail_url', 'cover', 'cover_image', 'featured_image', 'featuredImage', 'images', 'media', 'photos', 'image_path', 'imagePath', 'original_image', 'large_image', 'logo', 'src'];
  const DESC_K = ['description', 'desc', 'descriptions', 'body_html', 'short_description', 'shortDescription', 'details', 'summary', 'about', 'ingredients', 'description_ar', 'descriptionAr', 'description_en', 'subtitle', 'content'];
  const CAL_K = ['calories', 'calorie', 'kcal', 'cal', 'energy', 'calories_count', 'caloriesCount', 'nutrition'];
  const PREP_K = ['preparation_time', 'preparationTime', 'prep_time', 'prepTime', 'cook_time', 'cookTime', 'cooking_time', 'ready_in', 'totalTime', 'total_time', 'prepare_time', 'preparing_time'];
  const CAT_K = ['category', 'category_name', 'categoryName', 'section', 'section_name', 'product_type', 'menu_category', 'group', 'group_name', 'categories', 'collection'];
  const first = (o, keys) => { for (const k of keys) if (o[k] != null && o[k] !== '') return o[k]; return null; };

  function priceOf(o) {
    for (const k of PRICE_K) {
      const v = o[k];
      if (v == null || v === '') continue;
      if (typeof v === 'number' || typeof v === 'string') { const n = toNum(v); if (n != null && n >= 0 && n < 1e6) return n; continue; }
      if (Array.isArray(v)) { for (const x of v) { const n = typeof x === 'object' && x ? priceOf(x) ?? toNum(x.value ?? x.amount) : toNum(x); if (n != null) return n; } continue; }
      if (typeof v === 'object') { const n = toNum(v.price ?? v.amount ?? v.value ?? v.min ?? v.lowPrice ?? v.minVariantPrice?.amount ?? v.final ?? v.current ?? v.sale ?? v.regular); if (n != null) return n; const m = priceOf(v); if (m != null) return m; }
    }
    return null;
  }
  function imgOf(o, base, depth = 0) {
    if (depth > 3) return '';
    for (const k of IMG_K) {
      const v = o[k];
      if (!v) continue;
      if (typeof v === 'string') { const u = absUrl(v.split(/\s+/)[0], base); if (u && !/\.svg(\?|$)/i.test(u)) return u; continue; }
      if (Array.isArray(v)) { for (const x of v) { const u = typeof x === 'string' ? absUrl(x, base) : x && typeof x === 'object' ? imgOf(x, base, depth + 1) || absUrl(x.url || x.src || x.original || x.large || x.medium || x.path || '', base) : ''; if (u) return u; } continue; }
      if (typeof v === 'object') { const u = absUrl(v.url || v.src || v.original || v.large || v.medium || v.full || v.path || v.contentUrl || '', base) || imgOf(v, base, depth + 1); if (u) return u; }
    }
    return '';
  }
  function minutesOf(v) {
    if (v == null) return null;
    if (typeof v === 'number') return v > 0 && v < 1000 ? Math.round(v) : null;
    const s = String(v);
    const iso = s.match(/^P(?:T)?(?:(\d+)H)?(?:(\d+)M)?/i);
    if (iso && (iso[1] || iso[2])) return (+iso[1] || 0) * 60 + (+iso[2] || 0);
    const n = toNum(s); return n != null && n > 0 && n < 1000 ? Math.round(n) : null;
  }
  function catOf(o) {
    const v = first(o, CAT_K);
    if (!v) return '';
    if (Array.isArray(v)) return pickStr(v[0] && typeof v[0] === 'object' ? (v[0].name || v[0].title) : v[0]);
    return typeof v === 'object' ? pickStr(v.name || v.title || v.names || v) : pickStr(v);
  }
  // يحوّل أي object شكله منتج لمنتج موحّد
  function toProduct(o, base, cat) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
    let nameV = first(o, NAME_K);
    const names = {};
    const nv = o.names || o.name || o.title || o.translations;
    if (nv && typeof nv === 'object' && !Array.isArray(nv)) { names.ar = clean(nv.ar || nv.ar_SA || nv.arabic || ''); names.en = clean(nv.en || nv.en_US || nv.english || ''); }
    if (o.name_ar || o.nameAr || o.arabic_name) names.ar = clean(o.name_ar || o.nameAr || o.arabic_name);
    if (o.name_en || o.nameEn || o.english_name) names.en = clean(o.name_en || o.nameEn || o.english_name);
    const name = names.ar || names.en || pickStr(nameV);
    if (!name || name.length > 120 || /^https?:/i.test(name)) return null;
    const price = priceOf(o);
    let desc = pickStr(first(o, DESC_K));
    if (desc.length > 1000) desc = desc.slice(0, 1000);
    const nut = o.nutrition || o.nutritionInfo || o.nutrition_facts;
    let cal = toNum(nut && typeof nut === 'object' ? nut.calories ?? nut.kcal ?? nut.energy : null);
    if (cal == null) for (const k of CAL_K) { if (k === 'nutrition') continue; const n = toNum(o[k]); if (n != null) { cal = n; break; } }
    if (cal == null) { const m = desc.match(CAL_RE); if (m) cal = toNum(m[1]); }
    let prep = null;
    for (const k of PREP_K) { const n = minutesOf(o[k]); if (n != null) { prep = n; break; } }
    return { name, nameAr: names.ar || '', nameEn: names.en || '', price, img: imgOf(o, base), desc: desc === name ? '' : desc, cal: cal != null && cal > 0 && cal < 10000 ? Math.round(cal) : null, prep, cat: cat || catOf(o) || '' };
  }
  const looksProduct = (o) => o && typeof o === 'object' && !Array.isArray(o) && first(o, NAME_K) != null && (priceOf(o) != null || (imgOf(o, 'http://x/') && first(o, DESC_K) != null));
  const catName = (o) => { if (!o || typeof o !== 'object' || Array.isArray(o)) return ''; const n = pickStr(o.names || o.name || o.title || o.category_name || o.categoryName || o.section_name || o.label || o.display_name); return n && n.length < 80 ? n : ''; };

  // يمشي في أي JSON ويلاقي مصفوفات المنتجات، واسم القسم من الـ object الأب
  function walkJson(root, base) {
    const out = [];
    const seen = new WeakSet();
    let budget = 300000;
    const visit = (node, parent, depth) => {
      if (!node || typeof node !== 'object' || depth > 14 || --budget < 0) return;
      if (seen.has(node)) return; seen.add(node);
      if (Array.isArray(node)) {
        const objs = node.filter((x) => x && typeof x === 'object' && !Array.isArray(x));
        const hits = objs.filter(looksProduct);
        if (hits.length && hits.length >= Math.max(1, objs.length * 0.6) && hits.some((h) => priceOf(h) != null)) {
          const cat = parent && !looksProduct(parent) ? catName(parent) : '';
          hits.forEach((h) => { const p = toProduct(h, base, cat); if (p) out.push(p); });
          hits.forEach((h) => Object.values(h).forEach((v) => { if (v && typeof v === 'object' && Array.isArray(v) && v.some(looksProduct) && v !== h.variants) visit(v, h, depth + 1); }));
          return;
        }
        node.forEach((x) => visit(x, parent, depth + 1));
        return;
      }
      for (const k of Object.keys(node)) {
        const v = node[k];
        if (v && typeof v === 'object') visit(v, node, depth + 1);
      }
    };
    visit(root, null, 0);
    return out;
  }

  // schema.org (JSON-LD): Menu / MenuSection / MenuItem / Product / ItemList
  function fromJsonLd(blocks, base) {
    const out = [];
    const types = (o) => [].concat(o && o['@type'] || []).map(String);
    const item = (o, cat) => {
      const p = toProduct(o, base, cat);
      if (!p) return;
      if (p.price == null && o.offers) p.price = priceOf({ offers: o.offers });
      out.push(p);
    };
    const section = (s, parentCat) => {
      const cat = pickStr(s.name) || parentCat;
      [].concat(s.hasMenuItem || []).forEach((m) => item(m, cat));
      [].concat(s.hasMenuSection || []).forEach((x) => section(x, cat));
    };
    const visit = (o) => {
      if (!o || typeof o !== 'object') return;
      if (Array.isArray(o)) return o.forEach(visit);
      const t = types(o);
      if (o['@graph']) visit(o['@graph']);
      if (t.includes('Menu') || t.includes('MenuSection')) section(o, '');
      else if (o.hasMenu) visit(o.hasMenu);
      else if (t.includes('MenuItem') || t.includes('Product')) item(o, '');
      else if (t.includes('ItemList')) [].concat(o.itemListElement || []).forEach((e) => visit(e.item || e));
    };
    blocks.forEach(visit);
    return out;
  }

  // من الـ DOM: كارت فيه سعر + صورة/عنوان، والقسم = أقرب عنوان قبله
  function fromDom(doc, base) {
    const body = doc.body; if (!body) return [];
    const priceEls = [];
    const tw = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = tw.nextNode())) {
      const t = n.nodeValue; if (!t || t.length > 60 || !PRICE_RE.test(t)) continue;
      const el = n.parentElement; if (!el || /^(SCRIPT|STYLE|NOSCRIPT|OPTION)$/.test(el.tagName)) continue;
      priceEls.push(el);
    }
    const cards = new Map();
    const badImg = (u) => !u || /\.svg(\?|$)|icon|logo|placeholder|sprite|loading|blank|spacer|crosshair|pixel/i.test(u);
    const imgCands = (im) => { const ss = im.getAttribute('srcset') || im.getAttribute('data-srcset') || ''; const best = ss ? ss.split(',').map((x) => x.trim().split(/\s+/)).sort((a, b) => (parseInt(b[1]) || 0) - (parseInt(a[1]) || 0))[0] : null; return [best && best[0], im.getAttribute('data-src'), im.getAttribute('data-lazy-src'), im.getAttribute('data-original'), im.currentSrc, im.getAttribute('src')].map((x) => absUrl(x || '', base)).filter((x) => !badImg(x)); };
    const hasImg = (el) => [...el.querySelectorAll('img')].some((im) => imgCands(im).length) || /background-image/.test(el.getAttribute('style') || '') || !!el.querySelector('[style*="background-image"]');
    for (const pe of priceEls) {
      let c = pe, card = null;
      for (let i = 0; i < 7 && c && c !== body; i++, c = c.parentElement) {
        const prices = (c.textContent.match(new RegExp(PRICE_RE.source, 'gi')) || []).length;
        if (prices > 3) break;
        if (c.textContent.trim().length > 900) break;
        card = c;
        if (hasImg(c) && c.textContent.trim().length > (pe.textContent.trim().length + 2)) break;
      }
      if (card && !cards.has(card)) cards.set(card, pe);
    }
    // شيل الكروت اللي جوه كروت تانية
    const list = [...cards.keys()].filter((c) => ![...cards.keys()].some((o) => o !== c && o.contains(c)));
    const heads = [...body.querySelectorAll('h1,h2,h3,h4,[class*="category" i] > :first-child,[class*="section-title" i],[class*="category-title" i],[class*="categoryName" i]')].filter((h) => !list.some((c) => c.contains(h)) && h.textContent.trim().length > 1 && h.textContent.trim().length < 60 && !PRICE_RE.test(h.textContent));
    // قسم من التابات: الكارت جوه tab-pane والزرار بتاعه شايل اسم القسم
    const tabCache = new Map();
    const tabCat = (card) => {
      for (let a = card.parentElement; a && a !== body; a = a.parentElement) {
        if (tabCache.has(a)) { const v = tabCache.get(a); if (v) return v; continue; }
        let name = '';
        if (a.id) {
          const id = a.id.replace(/["\\]/g, '');
          const ctl = doc.querySelector(`[data-target="#${id}"],[data-bs-target="#${id}"],[href="#${id}"],[aria-controls="${id}"]`);
          if (ctl && !a.contains(ctl)) name = clean(ctl.textContent);
        }
        if (!name && a.getAttribute('aria-labelledby')) { const l = doc.getElementById(a.getAttribute('aria-labelledby')); if (l && !a.contains(l)) name = clean(l.textContent); }
        if (name.length > 60) name = '';
        tabCache.set(a, name);
        if (name) return name;
      }
      return '';
    };
    const out = [];
    const priceOnly = (t) => { const m = t.match(PRICE_RE); return m && t.replace(m[0], '').replace(/[\s:：\-–|/]/g, '').replace(/^(السعر|سعر|price|من|from)$/i, '').length <= 2; };
    for (const card of list) {
      if (/cart|basket|checkout|السلة/i.test([card, ...(function* () { for (let a = card.parentElement; a && a !== body; a = a.parentElement) yield a; })()].map((a) => (a.id || '') + ' ' + (typeof a.className === 'string' ? a.className : '')).join(' '))) continue;
      const texts = [];
      const tw2 = doc.createTreeWalker(card, NodeFilter.SHOW_TEXT);
      let t2;
      while ((t2 = tw2.nextNode())) { const s = clean(t2.nodeValue); if (s) texts.push({ s, el: t2.parentElement }); }
      const pt = texts.find((x) => priceOnly(x.s)) || texts.find((x) => PRICE_RE.test(x.s));
      if (!pt) continue;
      const price = toNum(pt.s.match(PRICE_RE)[0]);
      const lines = texts.filter((x) => !priceOnly(x.s) && !/^[\d٠-٩.,\s]+$/.test(x.s) && !/^(أضف|اضف|add|\+|−|-|إضافة|اطلب|order|cart|السلة|السعر|price)(?=\s|$|:)/i.test(x.s));
      if (!lines.length) continue;
      const titleEl = card.querySelector('h1,h2,h3,h4,h5,h6,strong,b,[class*="title" i],[class*="name" i]');
      let name = titleEl && clean(titleEl.textContent);
      if (!name || priceOnly(name) || name.length > 100) name = lines[0].s;
      const desc = lines.filter((l) => l.s !== name && !name.includes(l.s) && l.s.length > 8).map((l) => l.s).sort((a, b) => b.length - a.length)[0] || '';
      let img = '';
      for (const im of card.querySelectorAll('img')) { const u = imgCands(im)[0]; if (u) { img = u; break; } }
      if (!img) { const bg = [card, ...card.querySelectorAll('[style*="background-image"]')].map((e) => (e.getAttribute('style') || '').match(/url\(["']?([^"')]+)/)).find(Boolean); if (bg && !badImg(bg[1])) img = absUrl(bg[1], base); }
      let cat = tabCat(card);
      if (!cat) for (let i = heads.length - 1; i >= 0; i--) if (heads[i].compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING) { cat = clean(heads[i].textContent); break; }
      const all = clean(card.textContent);
      const cm = all.match(CAL_RE), pm = all.match(PREP_RE);
      out.push({ name, nameAr: '', nameEn: '', price, img, desc: desc.slice(0, 1000), cal: cm ? Math.round(toNum(cm[1])) : null, prep: pm ? toNum(pm[1]) : null, cat });
    }
    return out;
  }

  function jsonBlocksFromDoc(doc) {
    const ld = [], data = [];
    doc.querySelectorAll('script').forEach((s) => {
      const type = (s.getAttribute('type') || '').toLowerCase(), txt = s.textContent || '';
      if (!txt.trim()) return;
      if (type === 'application/ld+json') { try { ld.push(JSON.parse(txt)); } catch (e) {} return; }
      if (type.includes('json') || s.id === '__NEXT_DATA__') { try { data.push(JSON.parse(txt)); } catch (e) {} return; }
      if (txt.length > 2000 && /price/i.test(txt)) {
        // window.__INITIAL_STATE__ = {...}  /  self.__next_f.push(...)
        const m = txt.match(/=\s*(\{[\s\S]*\})\s*;?\s*$/);
        if (m) { try { data.push(JSON.parse(m[1])); } catch (e) {} }
        if (txt.includes('__next_f')) {
          const parts = [...txt.matchAll(/__next_f\.push\(\[\d+,\s*"((?:\\.|[^"\\])*)"\]\)/g)].map((x) => { try { return JSON.parse('"' + x[1] + '"'); } catch (e) { return ''; } }).join('');
          parts.split('\n').forEach((line) => { const i = line.indexOf(':'); const j = line.slice(i + 1); if (/^[\[{]/.test(j)) { try { data.push(JSON.parse(j)); } catch (e) {} } });
        }
      }
    });
    return { ld, data };
  }

  // يجمع ويختار أحسن مصدر، ويكمّل الصور/الأقسام الناقصة من المصادر التانية
  function finalize(sources) {
    const score = (arr) => arr.filter((p) => p.price != null).length * 3 + arr.filter((p) => p.img).length + new Set(arr.map((p) => p.cat).filter(Boolean)).size * 2;
    const ranked = sources.filter((s) => s.items.length).sort((a, b) => score(b.items) - score(a.items));
    if (!ranked.length) return { products: [], source: '' };
    const best = ranked[0];
    const byName = new Map();
    ranked.slice(1).forEach((s) => s.items.forEach((p) => { const k = norm(p.name); if (!byName.has(k)) byName.set(k, p); }));
    const seen = new Set(), products = [];
    for (const p of best.items) {
      const k = norm(p.name) + '|' + (p.price ?? '') + '|' + norm(p.cat);
      if (!p.name || seen.has(k)) continue; seen.add(k);
      const o = byName.get(norm(p.name));
      if (o) { p.img = p.img || o.img; p.desc = p.desc || o.desc; p.cal = p.cal ?? o.cal; p.prep = p.prep ?? o.prep; p.cat = p.cat || o.cat; if (p.price == null) p.price = o.price; }
      products.push(p);
    }
    return { products, source: best.name };
  }

  function extractFromDoc(doc, base, extraJson) {
    const { ld, data } = jsonBlocksFromDoc(doc);
    const json = [];
    data.concat(extraJson || []).forEach((d) => json.push(...walkJson(d, base)));
    return finalize([
      { name: 'JSON-LD', items: fromJsonLd(ld, base) },
      { name: 'بيانات الموقع (JSON)', items: json },
      { name: 'صفحة الموقع (HTML)', items: fromDom(doc, base) },
    ]);
  }

  /* ================= وضع السحب داخل الموقع نفسه (للمواقع اللي بتحمّل بجافاسكريبت) ================= */
  if (!IS_CONSOLE) {
    try { sessionStorage.setItem(GRAB_FLAG, '1'); } catch (e) {}
    const captured = [];
    // نلقط ردود الـ API اللي الموقع بيجيبها وهو بيحمّل
    const hook = function () {
      const post = (txt) => { try { if (txt && txt.length > 50 && txt.length < 2e7 && /price/i.test(txt)) window.postMessage({ __ngrab: 1, txt }, '*'); } catch (e) {} };
      const of = window.fetch;
      window.fetch = function () { const p = of.apply(this, arguments); p.then((r) => { const ct = (r.headers.get('content-type') || ''); if (ct.includes('json')) r.clone().text().then(post).catch(() => {}); }).catch(() => {}); return p; };
      const oo = XMLHttpRequest.prototype.open, os = XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.send = function () { this.addEventListener('load', function () { try { if (/json/.test(this.getResponseHeader('content-type') || '') && (this.responseType === '' || this.responseType === 'text')) post(this.responseText); } catch (e) {} }); return os.apply(this, arguments); };
      XMLHttpRequest.prototype.open = oo;
    };
    window.addEventListener('message', (e) => { if (e.source === window && e.data && e.data.__ngrab) { try { captured.push(JSON.parse(e.data.txt)); } catch (er) {} } });
    (function inject() {
      const root = document.documentElement; if (!root) return void setTimeout(inject, 5);
      const s = document.createElement('script'); s.textContent = '(' + hook + ')();'; root.appendChild(s); s.remove();
    })();

    const run = async () => {
      const box = document.createElement('div');
      box.style.cssText = 'position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#fff;border:2px solid #b42025;border-radius:14px;padding:12px 16px;font:500 14px/1.7 "IBM Plex Sans Arabic",Tahoma,sans-serif;direction:rtl;color:#2f3349;box-shadow:0 10px 30px rgba(0,0,0,.2);display:flex;gap:10px;align-items:center;max-width:92vw';
      box.innerHTML = '<b style="color:#b42025">نورت</b><span id="ngb-st">بنحمّل المنيو ونعمل اسكرول عشان كل المنتجات تظهر...</span><button id="ngb-again" style="border:1px solid #ddd;background:#fff;border-radius:8px;padding:5px 10px;cursor:pointer;font:inherit">اسحب تاني</button><button id="ngb-send" style="border:0;background:#b42025;color:#fff;border-radius:8px;padding:6px 12px;cursor:pointer;font:inherit" disabled>ابعت للكونسول</button><button id="ngb-x" style="border:0;background:#f4f3f6;border-radius:8px;width:28px;height:28px;cursor:pointer">×</button>';
      document.body.appendChild(box);
      const st = box.querySelector('#ngb-st');
      let res = null;
      const grab = () => {
        const state = [];
        ['__NEXT_DATA__', '__NUXT__', '__INITIAL_STATE__', '__APOLLO_STATE__', '__PRELOADED_STATE__', '__REDUX_STATE__', '__STATE__', '__DATA__', 'initialState'].forEach((k) => { try { if (W[k] && typeof W[k] === 'object') state.push(JSON.parse(JSON.stringify(W[k]))); } catch (e) {} });
        res = extractFromDoc(document, location.href, captured.concat(state));
        const cats = new Set(res.products.map((p) => p.cat).filter(Boolean)).size;
        st.textContent = res.products.length ? `لقيت ${res.products.length} منتج في ${cats || 'بدون'} قسم (من ${res.source}). لو فيه ناقص اسكرول أو افتح الأقسام ودوس «اسحب تاني».` : 'لسه مالقيتش منتجات — اسكرول للمنيو أو افتح قسم ودوس «اسحب تاني».';
        box.querySelector('#ngb-send').disabled = !res.products.length;
      };
      box.querySelector('#ngb-again').onclick = grab;
      box.querySelector('#ngb-x').onclick = () => { box.remove(); try { sessionStorage.removeItem(GRAB_FLAG); } catch (e) {} };
      box.querySelector('#ngb-send').onclick = () => {
        GM_setValue('ngrab_result', { at: Date.now(), url: location.href, title: document.title, source: res.source, products: res.products });
        st.textContent = '✔ اتبعتوا — ارجع لتاب الكونسول. ممكن تقفل التاب ده.';
        try { sessionStorage.removeItem(GRAB_FLAG); } catch (e) {}
      };
      await sleep(2500);
      let lastH = 0, same = 0;
      for (let i = 0; i < 80 && same < 3; i++) {
        window.scrollBy(0, Math.max(500, innerHeight * 0.9));
        await sleep(700);
        const h = document.documentElement.scrollHeight;
        if (innerHeight + scrollY >= h - 5) { same = h === lastH ? same + 1 : 0; lastH = h; }
      }
      window.scrollTo(0, 0);
      await sleep(500);
      grab();
    };
    if (document.readyState === 'complete') run(); else window.addEventListener('load', run, { once: true });
    return;
  }

  /* ================= الكونسول ================= */
  const ax = () => {
    const el = W.document.querySelector('#__nuxt');
    const a = el && el.__vue_app__ && el.__vue_app__.config.globalProperties.$axios;
    if (!a) throw new Error('لوحة التحكم لسه ما حمّلتش، استنى ثانية وجرّب تاني');
    return a;
  };
  const errMsg = (e) => { const d = (e && (e.data || (e.response && (e.response._data || e.response.data)))) || {}; return d.message || (d.errors && JSON.stringify(d.errors)) || (e && e.message) || String(e); };
  const nm = (o) => (o && typeof o === 'object' ? o.ar || o.en || '' : o == null ? '' : String(o));
  const gmGet = (url, type) => new Promise((res, rej) => GM_xmlhttpRequest({ method: 'GET', url, responseType: type || 'text', timeout: 30000, headers: type === 'blob' ? {} : { Accept: 'text/html,application/json;q=0.9,*/*;q=0.8' }, onload: (r) => (r.status >= 200 && r.status < 400 ? res(r) : rej(new Error('HTTP ' + r.status))), onerror: () => rej(new Error('الموقع ما ردّش')), ontimeout: () => rej(new Error('الموقع اتأخر')) }));
  const gmJson = async (url) => { const r = await gmGet(url); return JSON.parse(r.responseText); };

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


  /* ---------- مصادر جاهزة: Shopify / WooCommerce ---------- */
  async function tryShopify(origin) {
    let cols = [];
    try { cols = ((await gmJson(origin + '/collections.json?limit=250')).collections || []).filter((c) => c.products_count !== 0).slice(0, 60); } catch (e) { cols = []; }
    const map = (p, cat) => ({ name: clean(p.title), nameAr: '', nameEn: '', price: toNum((p.variants || [])[0] && p.variants[0].price), img: absUrl(((p.images || [])[0] || {}).src || '', origin), desc: clean(p.body_html).slice(0, 1000), cal: (() => { const m = clean(p.body_html).match(CAL_RE); return m ? Math.round(toNum(m[1])) : null; })(), prep: null, cat: cat || clean(p.product_type) });
    const out = [];
    if (cols.length) {
      for (const c of cols) {
        try { ((await gmJson(`${origin}/collections/${c.handle}/products.json?limit=250`)).products || []).forEach((p) => out.push(map(p, clean(c.title)))); } catch (e) {}
      }
      if (out.length) return out;
    }
    for (let page = 1; page <= 10; page++) {
      const ps = (await gmJson(`${origin}/products.json?limit=250&page=${page}`)).products || [];
      ps.forEach((p) => out.push(map(p, '')));
      if (ps.length < 250) break;
    }
    return out;
  }
  async function tryWoo(origin) {
    const out = [];
    for (let page = 1; page <= 20; page++) {
      const ps = await gmJson(`${origin}/wp-json/wc/store/v1/products?per_page=100&page=${page}`);
      if (!Array.isArray(ps)) break;
      ps.forEach((p) => {
        const minor = p.prices && p.prices.currency_minor_unit != null ? Math.pow(10, p.prices.currency_minor_unit) : 1;
        const d = clean(p.description || p.short_description);
        const cm = d.match(CAL_RE);
        out.push({ name: clean(p.name), nameAr: '', nameEn: '', price: p.prices ? toNum(p.prices.price) / minor : null, img: absUrl(((p.images || [])[0] || {}).src || '', origin), desc: d.slice(0, 1000), cal: cm ? Math.round(toNum(cm[1])) : null, prep: null, cat: clean(((p.categories || [])[0] || {}).name || '') });
      });
      if (ps.length < 100) break;
    }
    return out;
  }

  async function scrapeUrl(url, log) {
    const u = new URL(url), origin = u.origin;
    log('بفتح الصفحة...');
    const r = await gmGet(url);
    const base = r.finalUrl || url;
    const txt = r.responseText || '';
    const sources = [];
    if (/^\s*[\[{]/.test(txt)) { try { sources.push({ name: 'JSON', items: walkJson(JSON.parse(txt), base) }); } catch (e) {} }
    const doc = new DOMParser().parseFromString(txt, 'text/html');
    if (/cdn\.shopify|Shopify\.shop|shopify-section/i.test(txt)) { log('الموقع Shopify — بسحب من الـ API بتاعه...'); try { sources.push({ name: 'Shopify', items: await tryShopify(origin) }); } catch (e) { log('Shopify: ' + e.message); } }
    if (/wp-content|woocommerce/i.test(txt)) { log('الموقع WooCommerce — بسحب من الـ API بتاعه...'); try { sources.push({ name: 'WooCommerce', items: await tryWoo(origin) }); } catch (e) { log('WooCommerce: ' + e.message); } }
    log('بقرأ بيانات الصفحة...');
    const ex = extractFromDoc(doc, base, []);
    if (ex.products.length) sources.push({ name: ex.source, items: ex.products });
    const fin = finalize(sources);
    return fin;
  }

  /* ---------- Nawrt API ---------- */
  async function loadMenus() { const j = await ax().$get('/api/v1/menu/menus'); return (j.data || j || []).map((m) => ({ id: m.id, name: nm(m.names) || nm(m.name) })); }
  async function loadGroups(menuId) {
    const j = await ax().$get('/api/v1/menu/menu-groups', { params: { 'filter[menu_id]': menuId, include: 'menuItems' } });
    return (j.data || j || []).map((g) => ({ id: g.id, name: nm(g.names) || nm(g.name), items: (g.menuItems || g.menu_items || []).map((i) => norm(nm(i.names) || nm(i.name))) }));
  }
  async function createGroup(menuId, name, sort) {
    const r = await ax().$post('/api/v1/menu/menu-groups/create', { name: { ar: name, en: name }, notice: { ar: '', en: '' }, status: true, is_online: true, images: [], enable_working_time: false, working_time_id: null, sort: sort || 0, menu_id: menuId, parent_id: null });
    const d = (r && (r.data || r)) || {};
    if (d.id) return d.id;
    const gs = await loadGroups(menuId);
    const g = gs.find((x) => norm(x.name) === norm(name));
    if (!g) throw new Error('المجموعة اتعملت بس مش لاقي الـ id بتاعها');
    return g.id;
  }
  const firstUrl = (o, d = 0) => { if (d > 4 || o == null) return ''; if (typeof o === 'string') return /^https?:\/\//.test(o) ? o : ''; if (typeof o === 'object') for (const v of Object.values(o)) { const u = firstUrl(v, d + 1); if (u) return u; } return ''; };
  async function imageDataUrl(url, maxPx) {
    const r = await gmGet(url, 'blob');
    const blob = r.response;
    if (!blob || !blob.size) throw new Error('الصورة فاضية');
    const bmp = await createImageBitmap(blob).catch(() => null);
    if (!bmp) throw new Error('الصورة مش مقروءة');
    const k = Math.min(1, maxPx / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  }
  async function uploadImage(dataUrl) {
    const r = await ax().$post('/api/v1/media/media/upload', { service: 'menu', model: 'MenuItem', model_id: 'creating', attachments: [dataUrl] });
    const u = firstUrl(r);
    if (!u) throw new Error('الرفع ما رجّعش لينك');
    return u;
  }
  async function createItem(groupId, p, imgUrl) {
    const nameAr = p.nameAr || p.name, nameEn = p.nameEn || p.name;
    const body = {
      id: null, name: { ar: nameAr, en: nameEn }, images: { image: imgUrl || undefined, additional_images: [] }, description: { ar: p.desc || '', en: p.desc || '' },
      menu_group_id: groupId, status: true, is_online: true, can_add_to_cart: true, calories: p.cal || 0, preparation_time: p.prep || 0,
      activate_delivery: true, activate_pickup: true, activate_dine_in: true, activate_drive_thru: true, tax_category_id: null, type: 'product', price: Number(p.price) || 0,
      provider: null, sort: 0, products: [], comboSlots: [], combo_priced_by_parts: false, cross_products: [], upsell_item_ids: [], insurances: [], channelPrices: [], channels: [],
      item_code: null, barcode: null, scale_code: null, menuItemInsurance: [], menuItemAllergens: [], menuItemOptionGroups: [], enable_working_time: 0, working_time_id: null, scheduled_only: 0,
      sold_by_weight: false, dispatch_priority: false, price_include_options: 0, maximum_selection: null, minimum_selection: null, default_quantity: null, max_per_day: null,
    };
    if (!imgUrl) body.images = { additional_images: [] };
    return ax().$post('/api/v1/menu/menu-items/create', body);
  }

  /* ---------- state ---------- */
  const S = { url: '', products: [], source: '', menus: [], menuId: '', groups: [], catMap: {}, busy: false, stop: false, report: [], q: '', mult: 1, round: 'none', withImg: true, skipDup: true, oneGroup: '', useOne: false };
  const cats = () => { const m = new Map(); S.products.forEach((p) => { const c = p.cat || 'بدون قسم'; m.set(c, (m.get(c) || 0) + 1); }); return [...m.entries()]; };
  const finalPrice = (p) => { if (p.price == null) return null; let v = p.price * (Number(S.mult) || 1); if (S.round === 'int') v = Math.round(v); else if (S.round === '5') v = Math.ceil(v / 5) * 5; else v = Math.round(v * 100) / 100; return v; };
  const targetOf = (p) => { const c = p.cat || 'بدون قسم'; return S.useOne ? S.oneGroup : S.catMap[c] || ''; };
  const isDup = (p) => { const t = targetOf(p); if (!t || t.startsWith('new:') || t === 'skip') return false; const g = S.groups.find((x) => x.id === t); return !!g && g.items.includes(norm(p.nameAr || p.name)); };

  /* ---------- styles ---------- */
  const FAB_ID = 'nawrt-ap-fab', PANEL_ID = 'nawrt-ap-panel', POS_KEY = 'nap-fab-pos';
  const CSS = `
  @import url('https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&display=swap');
  #${FAB_ID}{position:fixed;left:16px;bottom:536px;z-index:99998;width:48px;height:48px;border-radius:50%;background:#b42025;color:#fff;border:0;display:flex;align-items:center;justify-content:center;cursor:grab;box-shadow:0 4px 14px rgba(180,32,37,.35);touch-action:none}
  #${FAB_ID}:hover{background:#8f181c}
  #${PANEL_ID}{position:fixed;inset:0;background:rgba(20,20,30,.55);z-index:99999;display:flex;align-items:center;justify-content:center}
  #${PANEL_ID} .nap{font-family:'IBM Plex Sans Arabic',sans-serif;direction:rtl;color:#2f3349;background:#fff;width:min(1280px,97vw);height:min(880px,93vh);border-radius:14px;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,.25)}
  #${PANEL_ID} *{box-sizing:border-box;font-family:inherit}
  .nap-hd{display:flex;align-items:center;gap:12px;padding:14px 20px;border-bottom:1px solid #eae8ed}
  .nap-ic{width:40px;height:40px;border-radius:12px;display:flex;align-items:center;justify-content:center;background:rgba(180,32,37,.1);color:#b42025}
  .nap-hd h2{margin:0;font-size:17px;font-weight:700;flex:1}
  .nap-x{border:0;background:#f4f3f6;width:34px;height:34px;border-radius:8px;cursor:pointer;font-size:18px;color:#2f3349}
  .nap-main{flex:1;display:flex;min-height:0}
  .nap-side{width:360px;border-left:1px solid #eae8ed;padding:14px;overflow:auto;background:#fafafb;display:flex;flex-direction:column;gap:12px}
  .nap-body{flex:1;display:flex;flex-direction:column;min-width:0}
  .nap-card{background:#fff;border:1px solid #eae8ed;border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:8px}
  .nap-card h4{margin:0;font-size:14px}
  .nap-f{display:flex;flex-direction:column;gap:4px;font-size:12px;color:#6d6b77}
  #${PANEL_ID} select,#${PANEL_ID} input[type=text],#${PANEL_ID} input[type=number]{border:1px solid #eae8ed;border-radius:8px;padding:7px 10px;font-size:14px;color:#2f3349;background:#fff;width:100%}
  #${PANEL_ID} select:focus,#${PANEL_ID} input:focus{outline:2px solid rgba(180,32,37,.25);border-color:#b42025}
  .nap-btn{border:0;border-radius:8px;padding:9px 16px;font-size:14px;font-weight:600;cursor:pointer;background:#b42025;color:#fff}
  .nap-btn:hover{background:#8f181c}.nap-btn:disabled{opacity:.5;cursor:default}
  .nap-btn.ghost{background:#fff;color:#2f3349;border:1px solid #eae8ed}.nap-btn.ghost:hover{background:#f4f3f6}
  .nap-btn.sm{padding:5px 10px;font-size:13px;font-weight:500}
  .nap-row2{display:flex;gap:6px}.nap-row2>*{flex:1}
  .nap-chips{display:flex;flex-wrap:wrap;gap:6px}
  .nap-chip{position:relative;display:inline-flex;align-items:center;padding:5px 12px;border-radius:999px;cursor:pointer;background:#fff;border:1px solid #e0dfe2;color:#475569;font-size:13px;font-weight:500;user-select:none}
  .nap-chip input{position:absolute;opacity:0;pointer-events:none}
  .nap-chip:has(input:checked){background:#b42025;border-color:#b42025;color:#fff}
  .nap-sw{display:flex;gap:8px;align-items:center;font-size:13px;cursor:pointer}.nap-sw input{accent-color:#b42025;width:16px;height:16px}
  .nap-muted{font-size:12px;color:#6d6b77;line-height:1.7}
  .nap-log{font-size:12px;max-height:150px;overflow:auto;background:#fff;border:1px solid #eae8ed;border-radius:8px;padding:6px 8px;line-height:1.8;white-space:pre-wrap;display:none}
  .nap-cat{display:grid;grid-template-columns:1fr 1.2fr;gap:6px;align-items:center;font-size:13px;padding:4px 0;border-bottom:1px dashed #eee}
  .nap-cat b{font-weight:600}.nap-cat small{color:#6d6b77}
  .nap-bar{display:flex;gap:8px;align-items:center;padding:10px 16px;border-bottom:1px solid #eae8ed;flex-wrap:wrap}
  #${PANEL_ID} .nap-bar input[type=text]{width:220px}
  .nap-tbl{flex:1;overflow:auto}
  .nap-tbl table{width:100%;border-collapse:collapse;font-size:13px}
  .nap-tbl th{position:sticky;top:0;background:#f8f7fa;text-align:right;padding:8px;font-weight:600;border-bottom:1px solid #eae8ed;z-index:1}
  .nap-tbl td{padding:6px 8px;border-bottom:1px solid #f0eff2;vertical-align:middle}
  .nap-tbl tr.dup td{background:#fffaf0}.nap-tbl tr.off td{opacity:.5}
  .nap-tbl img{width:46px;height:46px;object-fit:cover;border-radius:8px;background:#f4f3f6;display:block}
  .nap-tbl .noimg{width:46px;height:46px;border-radius:8px;background:#f4f3f6;display:flex;align-items:center;justify-content:center;color:#aaa;font-size:11px}
  .nap-tbl input[type=text].ed{border:1px solid transparent;background:transparent;padding:4px 6px;width:100%;min-width:120px}
  .nap-tbl input[type=text].ed:hover{border-color:#eae8ed}.nap-tbl input.pr{width:80px;min-width:0}
  .nap-tbl input[type=checkbox]{accent-color:#b42025;width:16px;height:16px}
  .nap-desc{max-width:260px;color:#6d6b77;font-size:12px;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
  .nap-tag{display:inline-block;background:#f4f3f6;border-radius:999px;padding:1px 9px;font-size:12px;white-space:nowrap}
  .nap-tag.red{background:#fde8e8;color:#b42025}.nap-tag.green{background:#e3f5ea;color:#1f8a4c}.nap-tag.amber{background:#fff1d6;color:#9a6200}
  .nap-ft{display:flex;gap:10px;align-items:center;padding:10px 20px;border-top:1px solid #eae8ed;background:#fff}
  .nap-ft .sp{flex:1;font-size:13px;color:#6d6b77}
  .nap-prog{height:6px;background:#f0eff2;border-radius:99px;overflow:hidden;flex:1;max-width:260px;display:none}.nap-prog i{display:block;height:100%;width:0;background:#b42025;transition:width .2s}
  .nap-empty{text-align:center;color:#6d6b77;padding:60px 20px;line-height:2}
  `;
  const ICON = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/><circle cx="18" cy="5" r="2.5"/></svg>';

  function mountFab() {
    if (document.getElementById(FAB_ID) || !document.body) return;
    if (!document.getElementById('nap-style')) { const st = document.createElement('style'); st.id = 'nap-style'; st.textContent = CSS; document.head.appendChild(st); }
    const b = document.createElement('button'); b.id = FAB_ID; b.title = 'إضافة منتجات من أي موقع (اسحبه لأي مكان، كليك يمين يرجّعه)'; b.innerHTML = ICON;
    try { const p = JSON.parse(localStorage.getItem(POS_KEY) || 'null'); if (p) { b.style.left = p.x + 'px'; b.style.top = p.y + 'px'; b.style.bottom = 'auto'; } } catch (e) {}
    let drag = null, moved = false;
    b.addEventListener('pointerdown', (e) => { drag = { dx: e.clientX - b.getBoundingClientRect().left, dy: e.clientY - b.getBoundingClientRect().top }; moved = false; b.setPointerCapture(e.pointerId); });
    b.addEventListener('pointermove', (e) => { if (!drag) return; const x = Math.min(innerWidth - 50, Math.max(2, e.clientX - drag.dx)), y = Math.min(innerHeight - 50, Math.max(2, e.clientY - drag.dy)); if (Math.abs(x - b.offsetLeft) + Math.abs(y - b.offsetTop) > 3) moved = true; b.style.left = x + 'px'; b.style.top = y + 'px'; b.style.bottom = 'auto'; });
    b.addEventListener('pointerup', () => { if (drag && moved) { try { localStorage.setItem(POS_KEY, JSON.stringify({ x: b.offsetLeft, y: b.offsetTop })); } catch (e) {} } drag = null; });
    b.addEventListener('click', () => { if (!moved) openPanel(); });
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); localStorage.removeItem(POS_KEY); b.style.left = '16px'; b.style.top = ''; b.style.bottom = '536px'; });
    document.body.appendChild(b);
  }

  let P = null;
  const $ = (s) => P.querySelector(s);
  const log = (m) => { const l = $('#nap-log'); l.style.display = 'block'; l.textContent += m + '\n'; l.scrollTop = l.scrollHeight; };

  function openPanel() {
    if (P) { P.style.display = 'flex'; return; }
    P = document.createElement('div'); P.id = PANEL_ID;
    P.innerHTML = `
    <div class="nap">
      <div class="nap-hd"><span class="nap-ic">${ICON}</span><h2>إضافة منتجات من أي موقع</h2><button class="nap-x" id="nap-close">×</button></div>
      <div class="nap-main">
        <div class="nap-side">
          <div class="nap-card">
            <h4>١) لينك الموقع</h4>
            <input type="text" id="nap-url" placeholder="https://..." dir="ltr">
            <div class="nap-row2"><button class="nap-btn" id="nap-fetch">اسحب المنتجات</button><button class="nap-btn ghost" id="nap-tab" title="بيفتح الموقع في تاب ويسحب بعد ما يحمّل — للمواقع اللي المنيو بتاعها بيظهر بجافاسكريبت">افتح الموقع واسحب منه</button></div>
            <div class="nap-muted">لو «اسحب المنتجات» مالقاش حاجة أو جاب ناقص، دوس <b>«افتح الموقع واسحب منه»</b>: بيفتح الموقع في تاب، يعمل اسكرول لوحده، وبعدين دوس «ابعت للكونسول» في الشريط الأحمر اللي فوق.</div>
            <div class="nap-log" id="nap-log"></div>
          </div>
          <div class="nap-card">
            <h4>٢) المنيو والأقسام</h4>
            <label class="nap-f">المنيو<select id="nap-menu"><option value="">جاري التحميل...</option></select></label>
            <label class="nap-sw"><input type="checkbox" id="nap-one"> حط كل المنتجات في مجموعة واحدة</label>
            <select id="nap-onegroup" style="display:none"></select>
            <div id="nap-cats" class="nap-muted">اسحب المنتجات الأول عشان تظهر الأقسام.</div>
          </div>
          <div class="nap-card">
            <h4>٣) السعر والصور</h4>
            <div class="nap-row2"><label class="nap-f">اضرب السعر في<input type="number" id="nap-mult" value="1" step="0.01" min="0"></label>
            <label class="nap-f">التقريب<select id="nap-round"><option value="none">زي ما هو</option><option value="int">لأقرب جنيه</option><option value="5">لأعلى ٥</option></select></label></div>
            <label class="nap-sw"><input type="checkbox" id="nap-img" checked> ارفع الصور (بتتصغّر لـ 1200px)</label>
            <label class="nap-sw"><input type="checkbox" id="nap-dup" checked> ماتضيفش المنتج لو موجود بنفس الاسم في المجموعة</label>
          </div>
        </div>
        <div class="nap-body">
          <div class="nap-bar">
            <input type="text" id="nap-q" placeholder="دوّر في المنتجات...">
            <select id="nap-fcat" style="width:auto"><option value="">كل الأقسام</option></select>
            <button class="nap-btn ghost sm" id="nap-all">حدد الكل</button>
            <button class="nap-btn ghost sm" id="nap-none">شيل التحديد</button>
            <span class="nap-muted" id="nap-src"></span>
          </div>
          <div class="nap-tbl" id="nap-tbl"><div class="nap-empty">حط لينك الموقع ودوس «اسحب المنتجات».<br>هيطلع هنا كل منتج بصورته وسعره ووصفه وسعراته ووقت تحضيره، وتقدر تعدّل الاسم والسعر قبل الإضافة.</div></div>
        </div>
      </div>
      <div class="nap-ft">
        <span class="sp" id="nap-sum">—</span>
        <div class="nap-prog" id="nap-prog"><i></i></div>
        <button class="nap-btn ghost" id="nap-xlsx" style="display:none">تقرير Excel</button>
        <button class="nap-btn ghost" id="nap-csv" style="display:none">CSV</button>
        <button class="nap-btn ghost" id="nap-stop" style="display:none">وقّف</button>
        <button class="nap-btn" id="nap-run" disabled>أضف (0)</button>
      </div>
    </div>`;
    document.body.appendChild(P);
    $('#nap-close').onclick = () => { if (!S.busy) P.style.display = 'none'; };
    $('#nap-fetch').onclick = doFetch;
    $('#nap-url').addEventListener('keydown', (e) => { if (e.key === 'Enter') doFetch(); });
    $('#nap-tab').onclick = () => {
      const url = $('#nap-url').value.trim();
      if (!/^https?:\/\//i.test(url)) return log('✖ اكتب لينك صحيح يبدأ بـ http');
      S.url = url;
      GM_openInTab(url.replace(/#.*$/, '') + '#' + GRAB_FLAG, { active: true, insert: true });
      log('فتحت الموقع في تاب جديد. استنى لحد ما يخلّص اسكرول، وبعدين دوس «ابعت للكونسول» في الشريط اللي فوق.');
    };
    $('#nap-menu').onchange = async (e) => { S.menuId = e.target.value; await refreshGroups(); };
    $('#nap-one').onchange = (e) => { S.useOne = e.target.checked; $('#nap-onegroup').style.display = S.useOne ? '' : 'none'; S.oneGroup = $('#nap-onegroup').value; renderCats(); applyDup(); renderTable(); };
    $('#nap-onegroup').onchange = (e) => { S.oneGroup = e.target.value; applyDup(); renderTable(); };
    $('#nap-mult').oninput = (e) => { S.mult = e.target.value; renderTable(); };
    $('#nap-round').onchange = (e) => { S.round = e.target.value; renderTable(); };
    $('#nap-img').onchange = (e) => { S.withImg = e.target.checked; };
    $('#nap-dup').onchange = (e) => { S.skipDup = e.target.checked; S.products.forEach((p) => { if (isDup(p)) p.on = !S.skipDup; }); renderTable(); };
    $('#nap-q').oninput = (e) => { S.q = e.target.value; renderTable(); };
    $('#nap-fcat').onchange = renderTable;
    $('#nap-all').onclick = () => { visibleRows().forEach((p) => (p.on = true)); renderTable(); };
    $('#nap-none').onclick = () => { visibleRows().forEach((p) => (p.on = false)); renderTable(); };
    $('#nap-run').onclick = runImport;
    $('#nap-stop').onclick = () => { S.stop = true; $('#nap-stop').textContent = 'بيوقف...'; };
    $('#nap-xlsx').onclick = () => saveXlsx(reportRows(), 'nawrt-products-import', 'الإضافة');
    $('#nap-csv').onclick = () => { const rows = reportRows(); const csv = '\uFEFF' + rows.map((r) => r.map((v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"').join(',')).join('\r\n'); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); a.download = 'nawrt-products-import.csv'; a.click(); };
    initMenus();
  }

  async function initMenus() {
    try {
      S.menus = await loadMenus();
      $('#nap-menu').innerHTML = S.menus.map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('') || '<option value="">مفيش منيو</option>';
      S.menuId = S.menus[0] ? S.menus[0].id : '';
      await refreshGroups();
    } catch (e) { $('#nap-menu').innerHTML = '<option value="">تعذّر التحميل</option>'; log('✖ ' + errMsg(e)); }
  }
  async function refreshGroups() {
    if (!S.menuId) return;
    try { S.groups = await loadGroups(S.menuId); } catch (e) { S.groups = []; log('✖ المجموعات: ' + errMsg(e)); }
    $('#nap-onegroup').innerHTML = '<option value="">— اختار مجموعة —</option>' + S.groups.map((g) => `<option value="${esc(g.id)}">${esc(g.name)}</option>`).join('');
    if (S.oneGroup && !S.groups.some((g) => g.id === S.oneGroup)) S.oneGroup = '';
    autoMap(); renderCats(); applyDup(); renderTable();
  }
  function autoMap() {
    const next = {};
    cats().forEach(([c]) => {
      const prev = S.catMap[c];
      if (prev && (prev === 'skip' || prev.startsWith('new:') || S.groups.some((g) => g.id === prev))) { next[c] = prev; return; }
      const g = S.groups.find((x) => norm(x.name) === norm(c));
      next[c] = g ? g.id : 'new:' + c;
    });
    S.catMap = next;
  }
  function applyDup() { S.products.forEach((p) => { p.dup = isDup(p); if (p.dup && S.skipDup && !p.touched) p.on = false; }); }

  function renderCats() {
    const box = $('#nap-cats');
    const cs = cats();
    $('#nap-fcat').innerHTML = '<option value="">كل الأقسام</option>' + cs.map(([c, n]) => `<option value="${esc(c)}">${esc(c)} (${n})</option>`).join('');
    if (!cs.length) { box.innerHTML = 'اسحب المنتجات الأول عشان تظهر الأقسام.'; return; }
    if (S.useOne) { box.innerHTML = `<div class="nap-muted">كل المنتجات (${S.products.length}) هتروح للمجموعة اللي فوق.</div>`; return; }
    const opts = (c) => `<option value="new:${esc(c)}">＋ مجموعة جديدة «${esc(c)}»</option>` + S.groups.map((g) => `<option value="${esc(g.id)}">${esc(g.name)}</option>`).join('') + '<option value="skip">✕ تجاهل القسم ده</option>';
    box.innerHTML = `<div class="nap-muted">كل قسم من الموقع هيروح فين في المنيو:</div>` + cs.map(([c, n], i) => `<div class="nap-cat"><span><b>${esc(c)}</b> <small>(${n})</small></span><select data-ci="${i}">${opts(c)}</select></div>`).join('');
    box.querySelectorAll('select').forEach((s) => {
      const c = cs[+s.dataset.ci][0];
      s.value = S.catMap[c] || 'new:' + c;
      s.onchange = () => { S.catMap[c] = s.value; applyDup(); renderTable(); };
    });
  }

  const visibleRows = () => {
    const q = norm(S.q), fc = P ? $('#nap-fcat').value : '';
    return S.products.filter((p) => (!fc || (p.cat || 'بدون قسم') === fc) && (!q || norm(p.name + ' ' + p.desc + ' ' + p.cat).includes(q)));
  };
  function chosen() { return S.products.filter((p) => p.on && targetOf(p) && targetOf(p) !== 'skip' && !(S.skipDup && p.dup)); }
  function renderTable() {
    if (!P) return;
    const rows = visibleRows();
    const box = $('#nap-tbl');
    if (!S.products.length) return;
    const st = (p) => p.res ? (p.res.ok ? '<span class="nap-tag green">اتضاف</span>' : `<span class="nap-tag red" title="${esc(p.res.msg)}">فشل</span>`) : p.dup ? '<span class="nap-tag amber">موجود</span>' : targetOf(p) === 'skip' ? '<span class="nap-tag">متجاهل</span>' : '';
    box.innerHTML = `<table><thead><tr><th style="width:34px"></th><th>الصورة</th><th>الاسم</th><th>السعر</th><th>الوصف</th><th>سعرات</th><th>تحضير</th><th>القسم</th><th></th></tr></thead><tbody>${rows.map((p) => {
      const i = S.products.indexOf(p), fp = finalPrice(p);
      return `<tr class="${p.dup ? 'dup' : ''} ${p.on ? '' : 'off'}" data-i="${i}"><td><input type="checkbox" ${p.on ? 'checked' : ''} data-k="on"></td>
      <td>${p.img ? `<img src="${esc(p.img)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.outerHTML='<div class=noimg>صورة</div>'">` : '<div class="noimg">—</div>'}</td>
      <td><input type="text" class="ed" value="${esc(p.name)}" data-k="name"></td>
      <td><input type="text" class="ed pr" value="${p.price == null ? '' : esc(p.price)}" data-k="price" placeholder="؟">${fp != null && fp !== p.price ? `<div class="nap-muted">← ${fp}</div>` : ''}</td>
      <td><div class="nap-desc" title="${esc(p.desc)}">${esc(p.desc) || '<span style="color:#bbb">—</span>'}</div></td>
      <td>${p.cal != null ? p.cal : ''}</td><td>${p.prep != null ? p.prep + ' د' : ''}</td>
      <td><span class="nap-tag">${esc(p.cat || 'بدون قسم')}</span></td><td>${st(p)}</td></tr>`;
    }).join('')}</tbody></table>`;
    box.querySelectorAll('input[data-k]').forEach((inp) => {
      const p = S.products[+inp.closest('tr').dataset.i];
      if (inp.dataset.k === 'on') inp.onchange = () => { p.on = inp.checked; p.touched = true; inp.closest('tr').classList.toggle('off', !p.on); updateSum(); };
      else inp.onchange = () => { if (inp.dataset.k === 'price') p.price = toNum(inp.value); else p.name = inp.value.trim(); p.nameAr = ''; renderTable(); };
    });
    updateSum();
  }
  function updateSum() {
    const ch = chosen();
    const newG = new Set(ch.map(targetOf).filter((t) => t.startsWith('new:'))).size;
    const noPrice = ch.filter((p) => finalPrice(p) == null).length;
    $('#nap-sum').textContent = `${S.products.length} منتج من الموقع · محدد ${ch.length}` + (newG ? ` · ${newG} مجموعة جديدة` : '') + (noPrice ? ` · ${noPrice} من غير سعر (هيتضافوا بـ 0)` : '') + (S.products.filter((p) => p.dup).length ? ` · ${S.products.filter((p) => p.dup).length} موجودين قبل كده` : '');
    $('#nap-run').textContent = `أضف (${ch.length})`;
    $('#nap-run').disabled = S.busy || !ch.length || !S.menuId;
  }

  function setProducts(res, url) {
    S.products = res.products.map((p) => Object.assign({ on: true }, p));
    S.source = res.source;
    S.url = url || S.url;
    S.report = [];
    $('#nap-src').textContent = S.products.length ? `المصدر: ${res.source}` : '';
    autoMap(); renderCats(); applyDup(); renderTable();
    const nc = new Set(S.products.map((p) => p.cat).filter(Boolean)).size;
    log(S.products.length ? `✔ لقيت ${S.products.length} منتج في ${nc} قسم — ${S.products.filter((p) => p.img).length} بصورة، ${S.products.filter((p) => p.price != null).length} بسعر، ${S.products.filter((p) => p.desc).length} بوصف، ${S.products.filter((p) => p.cal != null).length} بسعرات، ${S.products.filter((p) => p.prep != null).length} بوقت تحضير.` : '✖ مالقيتش منتجات في الصفحة دي. جرّب «افتح الموقع واسحب منه»، أو حط لينك صفحة المنيو نفسها.');
  }

  async function doFetch() {
    const url = $('#nap-url').value.trim();
    if (!/^https?:\/\//i.test(url)) return log('✖ اكتب لينك صحيح يبدأ بـ http');
    if (S.busy) return;
    S.busy = true; $('#nap-fetch').disabled = true;
    $('#nap-log').textContent = '';
    try { setProducts(await scrapeUrl(url, log), url); } catch (e) { log('✖ ' + (e.message || e)); log('جرّب «افتح الموقع واسحب منه».'); }
    finally { S.busy = false; $('#nap-fetch').disabled = false; updateSum(); }
  }

  // نتيجة السحب من تاب الموقع
  GM_addValueChangeListener('ngrab_result', (k, o, v, remote) => {
    if (!v || !v.products) return;
    openPanel();
    $('#nap-url').value = v.url.replace(/#.*$/, '');
    $('#nap-log').textContent = '';
    log(`وصل من تاب الموقع: ${v.title || v.url}`);
    setProducts({ products: v.products, source: v.source }, v.url);
  });

  function reportRows() {
    return [['#', 'المنتج', 'السعر في الموقع', 'السعر المضاف', 'القسم في الموقع', 'المجموعة', 'صورة', 'سعرات', 'وقت التحضير', 'الوصف', 'النتيجة', 'السبب']].concat(S.report);
  }

  async function runImport() {
    if (S.busy) return;
    const list = chosen();
    if (!list.length) return;
    const newGroups = [...new Set(list.map(targetOf).filter((t) => t.startsWith('new:')))].map((t) => t.slice(4));
    const menuName = (S.menus.find((m) => m.id === S.menuId) || {}).name || '';
    const msg = `هيتضاف ${list.length} منتج في منيو «${menuName}»` + (newGroups.length ? `\nوهيتعمل ${newGroups.length} مجموعة جديدة: ${newGroups.slice(0, 8).join('، ')}${newGroups.length > 8 ? '...' : ''}` : '') + (S.withImg ? `\nمع رفع ${list.filter((p) => p.img).length} صورة` : '\nمن غير صور') + '\n\nكمّل؟';
    if (!confirm(msg)) return;
    if (list.length > 20) { const t = prompt(`للتأكيد اكتب عدد المنتجات (${list.length}):`); if (String(t).trim() !== String(list.length)) return log('اتلغت — الرقم مش مطابق.'); }
    S.busy = true; S.stop = false; S.report = [];
    $('#nap-run').disabled = true; $('#nap-stop').style.display = ''; $('#nap-stop').textContent = 'وقّف';
    const prog = $('#nap-prog'); prog.style.display = 'block';
    const setProg = (d) => (prog.firstElementChild.style.width = Math.round((d / list.length) * 100) + '%');
    const gid = {};
    try {
      // ١) المجموعات الجديدة بنفس ترتيب الموقع
      for (let i = 0; i < newGroups.length && !S.stop; i++) {
        const name = newGroups[i];
        try { gid['new:' + name] = await createGroup(S.menuId, name, S.groups.length + i + 1); log(`＋ مجموعة «${name}»`); }
        catch (e) { log(`✖ مجموعة «${name}»: ${errMsg(e)}`); }
      }
      // ٢) المنتجات
      let done = 0, ok = 0, fail = 0, idx = 0;
      const worker = async () => {
        while (idx < list.length && !S.stop) {
          const p = list[idx++];
          const t = targetOf(p), groupId = t.startsWith('new:') ? gid[t] : t;
          const gName = t.startsWith('new:') ? t.slice(4) : (S.groups.find((g) => g.id === t) || {}).name || '';
          const price = finalPrice(p);
          let imgUrl = '', imgNote = '';
          try {
            if (!groupId) throw new Error('المجموعة ما اتعملتش');
            if (S.withImg && p.img) { try { imgUrl = await uploadImage(await imageDataUrl(p.img, 1200)); } catch (e) { imgNote = 'الصورة: ' + (e.message || errMsg(e)); } }
            await createItem(groupId, Object.assign({}, p, { price }), imgUrl);
            p.res = { ok: true }; ok++;
            S.report.push([S.report.length + 1, p.name, p.price ?? '', price ?? 0, p.cat, gName, imgUrl ? 'اترفعت' : p.img ? 'لأ' : '—', p.cal ?? '', p.prep ?? '', p.desc, 'اتضاف', imgNote]);
          } catch (e) {
            p.res = { ok: false, msg: errMsg(e) }; fail++;
            S.report.push([S.report.length + 1, p.name, p.price ?? '', price ?? 0, p.cat, gName, '', p.cal ?? '', p.prep ?? '', p.desc, 'فشل', errMsg(e)]);
            log(`✖ ${p.name}: ${errMsg(e)}`);
          }
          done++; setProg(done);
          $('#nap-sum').textContent = `بيضيف... ${done}/${list.length} — اتضاف ${ok}${fail ? ' · فشل ' + fail : ''}`;
        }
      };
      await Promise.all([worker(), worker(), worker()]);
      log(`${S.stop ? '⏹ اتوقف' : '✔ خلص'}: اتضاف ${ok}${fail ? ` · فشل ${fail}` : ''}${S.stop ? ` · اتبقى ${list.length - done}` : ''}`);
      list.forEach((p) => { if (p.res && p.res.ok) p.on = false; });
      await refreshGroups();
    } finally {
      S.busy = false; $('#nap-stop').style.display = 'none';
      $('#nap-xlsx').style.display = ''; $('#nap-csv').style.display = '';
      updateSum();
    }
  }

  const boot = () => { mountFab(); setInterval(mountFab, 2000); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true }); else boot();
})();

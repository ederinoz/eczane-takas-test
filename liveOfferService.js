let chromium = null;
try {
  chromium = require('playwright-core').chromium;
} catch (e) {}
const fs = require('fs');
const path = require('path');
const config = require('./config');
const { getExternalCredentials } = require('./authService');

let cachedCookies = null;
let cookieExpiresAt = 0;
let lastFetchTime = 0;
let cachedOffers = [];
let cachedProductNames = null;

// Kullanıcı bazlı canlı oturum & senkronizasyon önbelleği
const userCookieCache = new Map(); // userId -> { cookie, expiresAt, credsSig }
const userSyncLastAt = new Map();  // userId -> timestamp
let lastGlobalLogSyncAt = 0;

function parseTrPriceLive(valStr) {
  if (!valStr) return 0;
  let clean = String(valStr).replace(/[₺\s]/g, '').trim();
  const m = clean.match(/([0-9]+[0-9.,]*)/);
  if (!m) return 0;
  clean = m[1];
  if (clean.includes('.') && clean.includes(',')) {
    if (clean.lastIndexOf(',') > clean.lastIndexOf('.')) {
      clean = clean.replace(/\./g, '').replace(',', '.');
    } else {
      clean = clean.replace(/,/g, '');
    }
  } else if (clean.includes(',')) {
    clean = clean.replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(clean)) {
    clean = clean.replace(/\./g, '');
  }
  return parseFloat(clean) || 0;
}

function normPhLive(str) {
  return String(str || '').replace(/\s*\(Admin\)\s*/gi, '').trim().toLocaleLowerCase('tr-TR');
}

function stripTagsLive(html) {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&#039;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

function expandTruncatedProductLive(name) {
  const str = String(name || '').replace(/\s*\.\.\.\s*$/, '...').trim();
  if (!str.endsWith('...')) return str;
  if (!cachedProductNames) {
    cachedProductNames = [];
    const seen = new Set();
    for (const fn of ['eczanetakas_products.json', 'products_catalog.json']) {
      const fp = path.join(config.dataDir, fn);
      if (!fs.existsSync(fp)) continue;
      try {
        const arr = JSON.parse(fs.readFileSync(fp, 'utf8'));
        for (const it of arr) {
          const nm = String(it.name || '').trim();
          const up = nm.toLocaleUpperCase('tr-TR');
          if (nm && !seen.has(up)) {
            seen.add(up);
            cachedProductNames.push({ raw: nm, upper: up });
          }
        }
      } catch (e) {}
    }
  }
  const prefix = str.slice(0, -3).trim().toLocaleUpperCase('tr-TR');
  if (prefix.length < 5) return str;
  const matches = cachedProductNames.filter(p => p.upper.startsWith(prefix));
  if (matches.length > 0) {
    matches.sort((a, b) => a.raw.length - b.raw.length);
    return matches[0].raw;
  }
  return str;
}

/**
 * Saf HTTP ile eczanetakas.com oturumu açar (Chromium gerektirmez, Render bulutta ~250ms'de çalışır!)
 */
async function loginToEczaneTakasHttp(email, password) {
  if (!email || !password) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const getRes = await fetch('https://eczanetakas.com/giris.php', {
      redirect: 'manual',
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124.0.0.0 Safari/537.36' },
      signal: controller.signal
    });
    const getCookies = typeof getRes.headers.getSetCookie === 'function'
      ? getRes.headers.getSetCookie()
      : (getRes.headers.get('set-cookie') ? [getRes.headers.get('set-cookie')] : []);
    const initCookie = getCookies.map(c => c.split(';')[0]).filter(Boolean);

    const postRes = await fetch('https://eczanetakas.com/giris.php', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Cookie': initCookie.join('; '),
        'Referer': 'https://eczanetakas.com/giris.php',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124.0.0.0 Safari/537.36'
      },
      body: new URLSearchParams({ eposta: email.trim(), sifre: password }).toString(),
      redirect: 'manual',
      signal: controller.signal
    });
    clearTimeout(timer);

    const postCookies = typeof postRes.headers.getSetCookie === 'function'
      ? postRes.headers.getSetCookie()
      : (postRes.headers.get('set-cookie') ? [postRes.headers.get('set-cookie')] : []);
    const mergedCookies = Array.from(new Set([...initCookie, ...postCookies.map(c => c.split(';')[0]).filter(Boolean)])).join('; ');
    const loc = postRes.headers.get('location') || '';
    const bodyHtml = await postRes.text();

    if ((loc && !loc.includes('giris.php')) || (!bodyHtml.includes('name="sifre"') && bodyHtml.includes('http-equiv="refresh"'))) {
      return mergedCookies;
    }
  } catch (e) {}
  return null;
}

/**
 * Ana Oturum çerezini alır veya yeniler (Önce saf HTTP, gerekirse Chromium yedeği)
 */
async function getSessionCookie() {
  if (cachedCookies && Date.now() < cookieExpiresAt) {
    return cachedCookies;
  }

  // 1. Önce config veya Admin'in kasasındaki (admin-1) şifreyle saf HTTP giriş dene (Render bulutta da çalışır)
  const candidates = [];
  if (config.userEmail && config.userPassword && config.userPassword !== '55100') {
    candidates.push({ email: config.userEmail, password: config.userPassword });
  }
  try {
    const adminVault = getExternalCredentials('admin-1');
    if (adminVault && adminVault.externalEmail && adminVault.password && adminVault.password !== '55100') {
      candidates.push({ email: adminVault.externalEmail, password: adminVault.password });
    }
  } catch (e) {}

  for (const cand of candidates) {
    const httpCookie = await loginToEczaneTakasHttp(cand.email, cand.password);
    if (httpCookie) {
      cachedCookies = httpCookie;
      cookieExpiresAt = Date.now() + 1000 * 60 * 60;
      return cachedCookies;
    }
  }

  // 2. Chromium yedeği (yalnızca lokalde mevcutsa)
  if (!chromium || !config.chromePath || !fs.existsSync(config.chromePath)) return null;
  let browser;
  try {
    browser = await chromium.launch({
      executablePath: config.chromePath,
      headless: true,
      args: ['--start-maximized', '--no-sandbox', '--disable-setuid-sandbox']
    });
    const page = await browser.newPage();
    await page.goto('https://eczanetakas.com/giris.php', { waitUntil: 'domcontentloaded', timeout: 35000 });
    await page.fill('input[name="eposta"]', config.userEmail);
    await page.fill('input[name="sifre"]', config.userPassword);
    await Promise.all([
      page.waitForNavigation({ timeout: 20000 }).catch(() => {}),
      page.click('button[type="submit"]')
    ]);

    const cookies = await page.context().cookies();
    cachedCookies = cookies.map(c => `${c.name}=${c.value}`).join('; ');
    cookieExpiresAt = Date.now() + 1000 * 60 * 90;
    return cachedCookies;
  } catch (err) {
    console.error('eczanetakas.com giriş hatası:', err.message);
    return null;
  } finally {
    if (browser) await browser.close();
  }
}

function normalizeLiveDurum(rawStr) {
  const s = String(rawStr || '').toLocaleLowerCase('tr-TR').trim();
  if (s.includes('iptal')) return 'İptal Edildi';
  if (s.includes('tamam') || s.includes('onaylandı')) return 'Tamamlandı';
  if (s.includes('gönder')) return 'Gönderildi';
  return 'Rezerve';
}

function parseAlimlarimHtml(html, buyerPharmacy) {
  const results = [];
  const trRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let m;
  while ((m = trRegex.exec(html)) !== null) {
    const rowHtml = m[1];
    const tdList = Array.from(rowHtml.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)).map(tm => tm[1]);
    if (tdList.length < 9) continue;

    const idMatch = rowHtml.match(/(?:gelensonuc|teslimat|burayaekle)(\d+)/i);
    const hareketId = idMatch ? idMatch[1] : '';

    const titleAttr = tdList[1].match(/title=['"]([^'"]+)['"]/i);
    const rawProd = titleAttr ? titleAttr[1].trim() : stripTagsLive(tdList[1]).replace(/\s*\.\.\.\s*$/, '...');
    const productName = expandTruncatedProductLive(rawProd);

    const quantity = Math.max(1, parseInt(stripTagsLive(tdList[2]), 10) || 1);
    const durum = normalizeLiveDurum(stripTagsLive(tdList[3]));
    const seller = stripTagsLive(tdList[4]) || 'Grup Eczanesi';
    const expiry = stripTagsLive(tdList[5]).split('\n')[0].trim() || '2028-12-31';
    const depoPrice = parseTrPriceLive(stripTagsLive(tdList[6]));
    const saleCellText = stripTagsLive(tdList[7]);
    const salePrice = parseTrPriceLive(saleCellText);
    const baremMatch = saleCellText.match(/\([^)]+\)/);
    const barem = baremMatch ? baremMatch[0] : '';
    const dateStr = stripTagsLive(tdList[8]).split('\n')[0].trim() || new Date().toISOString().split('T')[0];
    const baseMs = Date.parse(dateStr.includes(' ') ? dateStr.replace(' ', 'T') : `${dateStr}T12:00:00`) || Date.now();
    const sortTs = baseMs + (parseInt(hareketId, 10) || 0);

    const key = hareketId ? `v1tx_${hareketId}` : `v1pur_${normPhLive(buyerPharmacy)}_${normPhLive(seller)}_${productName}_${dateStr}`;
    results.push({
      key,
      id: key,
      hareketId,
      teklifId: hareketId || '',
      buyer: buyerPharmacy,
      seller,
      productName,
      product: productName,
      quantity,
      durum,
      status: durum,
      expiry,
      depoPrice,
      salePrice,
      unitPrice: salePrice,
      amount: Math.round(quantity * salePrice * 100) / 100,
      discountRule: barem,
      barem,
      date: dateStr,
      timestamp: sortTs,
      createdAt: sortTs,
      syncedFromLiveSite: true
    });
  }
  return results;
}

function parseGonderimlerHtml(html, sellerPharmacy) {
  const results = [];
  const trRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let m;
  while ((m = trRegex.exec(html)) !== null) {
    const rowHtml = m[1];
    const tdList = Array.from(rowHtml.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)).map(tm => tm[1]);
    if (tdList.length < 10) continue;

    const teklifId = stripTagsLive(tdList[0]).replace('#', '').trim();
    const idMatch = rowHtml.match(/(?:gelensonuc|gonderim|burayaekle)(\d+)/i);
    const hareketId = idMatch ? idMatch[1] : '';

    const titleAttr = tdList[2].match(/title=['"]([^'"]+)['"]/i);
    const rawProd = titleAttr ? titleAttr[1].trim() : stripTagsLive(tdList[2]).replace(/\s*\.\.\.\s*$/, '...');
    const productName = expandTruncatedProductLive(rawProd);

    const quantity = Math.max(1, parseInt(stripTagsLive(tdList[3]), 10) || 1);
    const durum = normalizeLiveDurum(stripTagsLive(tdList[4]) || stripTagsLive(tdList[1]));
    const buyer = stripTagsLive(tdList[5]) || 'Grup Eczanesi';
    const expiry = stripTagsLive(tdList[6]).split('\n')[0].trim() || '2028-12-31';
    const depoPrice = parseTrPriceLive(stripTagsLive(tdList[7]));
    const saleCellText = stripTagsLive(tdList[8]);
    const salePrice = parseTrPriceLive(saleCellText);
    const baremMatch = saleCellText.match(/\([^)]+\)/);
    const barem = baremMatch ? baremMatch[0] : '';
    const dateStr = stripTagsLive(tdList[9]).split('\n')[0].trim() || new Date().toISOString().split('T')[0];
    const baseMs = Date.parse(dateStr.includes(' ') ? dateStr.replace(' ', 'T') : `${dateStr}T12:00:00`) || Date.now();
    const sortTs = baseMs + (parseInt(hareketId, 10) || 0);

    const key = hareketId ? `v1tx_${hareketId}` : `${teklifId}_${buyer}`;
    results.push({
      key,
      id: key,
      hareketId,
      teklifId,
      buyer,
      katilan: buyer,
      seller: sellerPharmacy,
      productName,
      product: productName,
      quantity,
      durum,
      status: durum,
      expiry,
      depoPrice,
      salePrice,
      unitPrice: salePrice,
      amount: Math.round(quantity * salePrice * 100) / 100,
      discountRule: barem,
      barem,
      date: dateStr,
      timestamp: sortTs,
      createdAt: sortTs,
      syncedFromLiveSite: true
    });
  }
  return results;
}

/**
 * Giriş yapan eczacının kasadaki eczanetakas.com şifresiyle kendi canlı Alımlarım & Gönderimlerim kayıtlarını çeker
 * (Özel Teklifler ve Yönlendirilen Teklifler dahil %100 eksiksiz getirir!)
 */
async function syncLiveUserPersonalTransactions(session, force = false) {
  if (!session || !session.userId || !session.pharmacyName) return { synced: false };
  const uid = session.userId;
  const cleanPharmacy = String(session.pharmacyName).replace(/\s*\(Admin\)\s*/gi, '').trim();

  if (!force) {
    const lastAt = userSyncLastAt.get(uid) || 0;
    if (Date.now() - lastAt < 25000) return { synced: false, cached: true };
  }

  let email = '';
  let password = '';
  try {
    const ext = getExternalCredentials(uid);
    if (ext && ext.externalEmail && ext.password && ext.password !== '55100') {
      email = ext.externalEmail;
      password = ext.password;
    }
  } catch (e) {}

  if ((!email || !password) && uid === 'admin-1' && config.userEmail && config.userPassword && config.userPassword !== '55100') {
    email = config.userEmail;
    password = config.userPassword;
  }

  // Kullanıcının kişisel şifresi yoksa genel log senkronizasyonunu yine de çalıştır
  if (!email || !password) {
    await syncRecentGlobalLogsHttp(4, false).catch(() => {});
    return { synced: false, reason: 'no_personal_creds' };
  }

  const credsSig = `${email}:${password.length}`;
  let cookieEntry = userCookieCache.get(uid);
  if (!cookieEntry || Date.now() >= cookieEntry.expiresAt || cookieEntry.credsSig !== credsSig) {
    const freshCookie = await loginToEczaneTakasHttp(email, password);
    if (!freshCookie) {
      userSyncLastAt.set(uid, Date.now());
      await syncRecentGlobalLogsHttp(4, false).catch(() => {});
      return { synced: false, reason: 'login_failed' };
    }
    cookieEntry = { cookie: freshCookie, expiresAt: Date.now() + 1000 * 60 * 30, credsSig };
    userCookieCache.set(uid, cookieEntry);
  }

  userSyncLastAt.set(uid, Date.now());

  try {
    const fetchPage = async (u) => {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 6000);
      try {
        const r = await fetch(u, {
          headers: { 'Cookie': cookieEntry.cookie, 'User-Agent': 'Mozilla/5.0' },
          signal: controller.signal
        });
        if (!r.ok) return '';
        return await r.text();
      } finally {
        clearTimeout(t);
      }
    };

    const [alimP1, alimP2, gondP1, gondP2] = await Promise.all([
      fetchPage('https://eczanetakas.com/alimlarim/'),
      fetchPage('https://eczanetakas.com/alimlarim/2'),
      fetchPage('https://eczanetakas.com/gonderimler/'),
      fetchPage('https://eczanetakas.com/gonderimler/2')
    ]);

    const livePurchases = [
      ...parseAlimlarimHtml(alimP1, cleanPharmacy),
      ...parseAlimlarimHtml(alimP2, cleanPharmacy)
    ];
    const liveShipments = [
      ...parseGonderimlerHtml(gondP1, cleanPharmacy),
      ...parseGonderimlerHtml(gondP2, cleanPharmacy)
    ];

    if (livePurchases.length === 0 && liveShipments.length === 0) {
      return { synced: true, count: 0 };
    }

    const pqPath = path.join(config.dataDir, 'pending_queue.json');
    let queue = [];
    if (fs.existsSync(pqPath)) {
      try { queue = JSON.parse(fs.readFileSync(pqPath, 'utf8')); } catch (e) { queue = []; }
    }

    const byKey = new Map();
    for (const item of queue) {
      if (item && item.key) byKey.set(item.key, item);
    }

    const mergeLiveItem = (liveItem) => {
      // Aynı işlemin eski log tabanlı (örn: "3941_Duruşehir Eczanesi") kaydı varsa çiftlenmeyi önle
      const liveDateShort = String(liveItem.date || '').slice(0, 10);
      for (const [k, ex] of byKey.entries()) {
        if (k === liveItem.key) continue;
        if (ex.createdInNewPortal) continue;
        const sameParties = normPhLive(ex.buyer) === normPhLive(liveItem.buyer) && normPhLive(ex.seller) === normPhLive(liveItem.seller);
        if (!sameParties) continue;
        const sameOffer = liveItem.teklifId && ex.teklifId && String(ex.teklifId) === String(liveItem.teklifId);
        const exProdPrefix = String(ex.productName || ex.product || '').slice(0, 10).toLocaleUpperCase('tr-TR');
        const liveProdPrefix = String(liveItem.productName || '').slice(0, 10).toLocaleUpperCase('tr-TR');
        const sameProdAndQty = exProdPrefix && exProdPrefix === liveProdPrefix && Number(ex.quantity) === Number(liveItem.quantity) &&
          Math.abs((Date.parse(String(ex.date || '').slice(0, 10)) || 0) - (Date.parse(liveDateShort) || 0)) <= 4 * 86400000;
        if (sameOffer || sameProdAndQty) {
          byKey.delete(k);
        }
      }

      const prev = byKey.get(liveItem.key);
      if (prev) {
        byKey.set(liveItem.key, {
          ...prev,
          ...liveItem,
          teklifId: liveItem.teklifId || prev.teklifId || liveItem.hareketId,
          itsBarcodes: prev.itsBarcodes || liveItem.itsBarcodes,
          itsBarcodesText: prev.itsBarcodesText || liveItem.itsBarcodesText,
          deliveryMethod: prev.deliveryMethod || liveItem.deliveryMethod,
          deliveryDetail: prev.deliveryDetail || liveItem.deliveryDetail,
          pendingBaremChange: prev.pendingBaremChange
        });
      } else {
        byKey.set(liveItem.key, liveItem);
      }
    };

    for (const p of livePurchases) mergeLiveItem(p);
    for (const s of liveShipments) mergeLiveItem(s);

    const mergedList = Array.from(byKey.values()).sort((a, b) => (b.timestamp || b.createdAt || 0) - (a.timestamp || a.createdAt || 0));
    fs.writeFileSync(pqPath, JSON.stringify(mergedList, null, 2), 'utf8');
    return { synced: true, purchases: livePurchases.length, shipments: liveShipments.length };
  } catch (err) {
    return { synced: false, error: err.message };
  }
}

/**
 * Genel log-kayitlari üzerinden son işlemleri tüm grup için saf HTTP ile senkronize eder
 */
async function syncRecentGlobalLogsHttp(maxPages = 5, force = false) {
  if (!force && Date.now() - lastGlobalLogSyncAt < 45000) return { synced: false, cached: true };
  const cookie = await getSessionCookie();
  if (!cookie) return { synced: false };
  lastGlobalLogSyncAt = Date.now();

  const logRows = [];
  for (let p = 1; p <= maxPages; p++) {
    try {
      const url = p === 1 ? 'https://eczanetakas.com/log-kayitlari/' : `https://eczanetakas.com/log-kayitlari/${p}`;
      const res = await fetch(url, { headers: { 'Cookie': cookie, 'User-Agent': 'Mozilla/5.0' } });
      if (!res.ok) break;
      const html = await res.text();
      const trRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
      let m;
      let count = 0;
      while ((m = trRegex.exec(html)) !== null) {
        const tds = Array.from(m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)).map(tm => stripTagsLive(tm[1]));
        if (tds.length >= 7) {
          count++;
          logRows.push({
            islemYapan: tds[0],
            yapilanIslem: tds[1],
            teklifNo: tds[2].replace('#', '').trim(),
            urunAdi: expandTruncatedProductLive(tds[3]),
            adet: parseInt(tds[4] || '0', 10) || 0,
            muhatap: tds[5],
            islemTarihi: tds[6]
          });
        }
      }
      if (count === 0) break;
    } catch (e) {
      break;
    }
  }

  if (logRows.length === 0) return { synced: false };

  // 1. official_admin_logs.json güncelle
  try {
    const logsOut = logRows.map((r, idx) => ({
      id: idx + 1,
      islemYapan: r.islemYapan,
      yapilanIslem: r.yapilanIslem,
      teklifNo: r.teklifNo,
      urunAdi: r.urunAdi,
      adet: String(r.adet || ''),
      muhatap: r.muhatap,
      islemTarihi: r.islemTarihi
    }));
    fs.writeFileSync(path.join(config.dataDir, 'official_admin_logs.json'), JSON.stringify(logsOut, null, 2), 'utf8');
  } catch (e) {}

  // 2. pending_queue.json içine son genel işlemleri (kronolojik sırayla eskiden yeniye) işle
  const offersMap = new Map();
  const activeOffersPath = path.join(config.dataDir, 'active_offers.json');
  if (fs.existsSync(activeOffersPath)) {
    try {
      const ao = JSON.parse(fs.readFileSync(activeOffersPath, 'utf8'));
      ao.forEach(o => offersMap.set(String(o.id), o));
    } catch (e) {}
  }

  const pqPath = path.join(config.dataDir, 'pending_queue.json');
  let queue = [];
  if (fs.existsSync(pqPath)) {
    try { queue = JSON.parse(fs.readFileSync(pqPath, 'utf8')); } catch (e) { queue = []; }
  }
  const byKey = new Map();
  queue.forEach(it => { if (it && it.key) byKey.set(it.key, it); });

  const hasPersonalV1Match = (teklifId, buyer, seller) => {
    for (const v of byKey.values()) {
      if (String(v.key || '').startsWith('v1tx_') &&
          normPhLive(v.buyer) === normPhLive(buyer) &&
          normPhLive(v.seller) === normPhLive(seller) &&
          (!teklifId || !v.teklifId || String(v.teklifId) === String(teklifId))) {
        return v;
      }
    }
    return null;
  };

  const chronological = [...logRows].reverse();
  for (const r of chronological) {
    const act = r.yapilanIslem.toLocaleLowerCase('tr-TR');
    const tid = r.teklifNo;
    if (!tid) continue;
    const ts = Date.parse(r.islemTarihi.replace(' ', 'T')) || Date.now();

    if (act.includes('katıldı')) {
      const buyer = r.islemYapan;
      const seller = r.muhatap;
      if (hasPersonalV1Match(tid, buyer, seller)) continue;
      const key = `${tid}_${buyer}`;
      const off = offersMap.get(tid);
      const uPrice = off ? (Number(off.salePrice) || 0) : 0;
      const dPrice = off ? (Number(off.depoPrice) || 0) : 0;
      const prev = byKey.get(key);
      if (!prev) {
        byKey.set(key, {
          key,
          id: key,
          teklifId: tid,
          buyer,
          katilan: buyer,
          seller,
          productName: r.urunAdi || (off ? off.product : `Teklif #${tid}`),
          product: r.urunAdi || (off ? off.product : `Teklif #${tid}`),
          quantity: r.adet || 1,
          unitPrice: uPrice,
          salePrice: uPrice,
          depoPrice: dPrice,
          amount: Math.round((r.adet || 1) * uPrice * 100) / 100,
          expiry: off ? (off.expiry || '2028-12-31') : '2028-12-31',
          discountRule: off ? (off.discountRule || '') : '',
          barem: off ? (off.discountRule || '') : '',
          date: r.islemTarihi,
          timestamp: ts,
          createdAt: ts,
          status: 'Rezerve',
          durum: 'Rezerve',
          syncedFromLiveSite: true
        });
      }
    } else if (act.includes('gönderildi')) {
      const seller = r.islemYapan;
      const buyer = r.muhatap;
      const v1 = hasPersonalV1Match(tid, buyer, seller);
      if (v1) { v1.status = 'Gönderildi'; v1.durum = 'Gönderildi'; continue; }
      const key = `${tid}_${buyer}`;
      const off = offersMap.get(tid);
      const uPrice = off ? (Number(off.salePrice) || 0) : 0;
      const dPrice = off ? (Number(off.depoPrice) || 0) : 0;
      const prev = byKey.get(key);
      if (prev) {
        prev.status = 'Gönderildi';
        prev.durum = 'Gönderildi';
        prev.timestamp = Math.max(prev.timestamp || 0, ts);
      } else {
        byKey.set(key, {
          key,
          id: key,
          teklifId: tid,
          buyer,
          katilan: buyer,
          seller,
          productName: r.urunAdi || (off ? off.product : `Teklif #${tid}`),
          product: r.urunAdi || (off ? off.product : `Teklif #${tid}`),
          quantity: r.adet || 1,
          unitPrice: uPrice,
          salePrice: uPrice,
          depoPrice: dPrice,
          amount: Math.round((r.adet || 1) * uPrice * 100) / 100,
          expiry: off ? (off.expiry || '2028-12-31') : '2028-12-31',
          discountRule: off ? (off.discountRule || '') : '',
          barem: off ? (off.discountRule || '') : '',
          date: r.islemTarihi,
          timestamp: ts,
          createdAt: ts,
          status: 'Gönderildi',
          durum: 'Gönderildi',
          syncedFromLiveSite: true
        });
      }
    } else if (act.includes('onaylandı')) {
      const buyer = r.islemYapan;
      const seller = r.muhatap;
      const v1 = hasPersonalV1Match(tid, buyer, seller);
      if (v1) { v1.status = 'Tamamlandı'; v1.durum = 'Tamamlandı'; continue; }
      const key = `${tid}_${buyer}`;
      const off = offersMap.get(tid);
      const uPrice = off ? (Number(off.salePrice) || 0) : 0;
      const dPrice = off ? (Number(off.depoPrice) || 0) : 0;
      const prev = byKey.get(key);
      if (prev) {
        prev.status = 'Tamamlandı';
        prev.durum = 'Tamamlandı';
        prev.timestamp = Math.max(prev.timestamp || 0, ts);
      } else {
        byKey.set(key, {
          key,
          id: key,
          teklifId: tid,
          buyer,
          katilan: buyer,
          seller,
          productName: r.urunAdi || (off ? off.product : `Teklif #${tid}`),
          product: r.urunAdi || (off ? off.product : `Teklif #${tid}`),
          quantity: r.adet || 1,
          unitPrice: uPrice,
          salePrice: uPrice,
          depoPrice: dPrice,
          amount: Math.round((r.adet || 1) * uPrice * 100) / 100,
          expiry: off ? (off.expiry || '2028-12-31') : '2028-12-31',
          discountRule: off ? (off.discountRule || '') : '',
          barem: off ? (off.discountRule || '') : '',
          date: r.islemTarihi,
          timestamp: ts,
          createdAt: ts,
          status: 'Tamamlandı',
          durum: 'Tamamlandı',
          syncedFromLiveSite: true
        });
      }
    } else if (act.includes('iptal')) {
      const k1 = `${tid}_${r.islemYapan}`;
      const k2 = `${tid}_${r.muhatap}`;
      for (const k of [k1, k2]) {
        const prev = byKey.get(k);
        if (prev) {
          prev.status = 'İptal Edildi';
          prev.durum = 'İptal Edildi';
        }
      }
    }
  }

  const mergedList = Array.from(byKey.values()).sort((a, b) => (b.timestamp || b.createdAt || 0) - (a.timestamp || a.createdAt || 0));
  fs.writeFileSync(pqPath, JSON.stringify(mergedList, null, 2), 'utf8');
  return { synced: true, logCount: logRows.length, queueCount: mergedList.length };
}

/**
 * eczanetakas.com sitesinden canlı teklifleri HTTP ile saniyeler içinde çeker
 */
async function fetchLiveOffersFromSite(maxPages = 3, force = false) {
  if (!force && cachedOffers.length > 0 && (Date.now() - lastFetchTime < 30000)) {
    return cachedOffers;
  }

  const cookie = await getSessionCookie();
  if (!cookie) {
    const fallbackPath = path.join(config.dataDir, 'active_offers.json');
    if (fs.existsSync(fallbackPath)) {
      return JSON.parse(fs.readFileSync(fallbackPath, 'utf8'));
    }
    return [];
  }

  const allOffers = [];

  for (let page = 1; page <= maxPages; page++) {
    try {
      const url = page === 1 ? 'https://eczanetakas.com/acilan-teklifler/' : `https://eczanetakas.com/acilan-teklifler/${page}`;
      const res = await fetch(url, {
        headers: {
          'Cookie': cookie,
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'
        }
      });
      if (!res.ok) break;
      const html = await res.text();

      const rowRegex = /<tr[^>]*id=["']teklif(\d+)["'][^>]*>([\s\S]*?)<\/tr>/gi;
      let match;
      let countOnPage = 0;

      while ((match = rowRegex.exec(html)) !== null) {
        countOnPage++;
        const id = match[1];
        const rowContent = match[2];

        const cells = Array.from(rowContent.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)).map(m => m[1].replace(/<[^>]+>/g, '').trim());

        const titleMatch = rowContent.match(/<(?:span|div|a)[^>]*\b(?:data-bs-original-title|data-original-title|title)=["']([^"']+)["']/i);
        const rawProd = titleMatch ? titleMatch[1].trim() : (cells[1] || `Teklif #${id}`);
        const product = expandTruncatedProductLive(rawProd);
        const kalan = parseInt(cells[2] || '1', 10);
        const creatorPharmacy = cells[3] || 'Grup Eczanesi';

        let rawExpiry = cells[4] || '2027-12-31';
        let expiry = rawExpiry.split('\n')[0].replace(/\r/g, '').trim();

        const depoPrice = parseTrPriceLive(cells[5]);
        const salePrice = parseTrPriceLive(cells[6]);
        const date = cells[7] || new Date().toISOString().split('T')[0];

        const baremMatch = rowContent.match(/<span[^>]*class="[^"]*badge[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
        let discountRule = baremMatch ? baremMatch[1].replace(/<[^>]+>/g, '').trim() : '';
        if (!discountRule) {
          const ruleMatch = (cells[6] || '').match(/\(\d+\s*\+\s*\d+\)/);
          if (ruleMatch) discountRule = ruleMatch[0];
        }
        let note = (cells[8] || '').trim();
        if (/^(?:Düzenle|Sil|\s|\r|\n)+$/i.test(note)) {
          note = '';
        }

        allOffers.push({
          id,
          product,
          kalan,
          creatorPharmacy,
          expiry,
          depoPrice,
          salePrice,
          discountRule,
          note,
          date
        });
      }

      if (countOnPage === 0) break;
    } catch (e) {
      console.error(`Canlı teklif sayfa ${page} okuma hatası:`, e.message);
      break;
    }
  }

  if (allOffers.length > 0) {
    const localOffersPath = path.join(config.dataDir, 'active_offers.json');
    let localCustomOffers = [];
    if (fs.existsSync(localOffersPath)) {
      try {
        const localList = JSON.parse(fs.readFileSync(localOffersPath, 'utf8'));
        localCustomOffers = localList.filter(o => o && o.createdInNewPortal === true);
      } catch (err) {}
    }

    const seenIds = new Set();
    const merged = [];
    for (const item of [...localCustomOffers, ...allOffers]) {
      if (!item || !item.id) continue;
      const key = String(item.id);
      if (seenIds.has(key)) continue;
      seenIds.add(key);
      merged.push(item);
    }
    merged.sort((a, b) => {
      const aPortal = a.createdInNewPortal ? 1 : 0;
      const bPortal = b.createdInNewPortal ? 1 : 0;
      if (aPortal !== bPortal) return bPortal - aPortal;
      return (parseInt(b.id, 10) || 0) - (parseInt(a.id, 10) || 0);
    });
    cachedOffers = merged;
    lastFetchTime = Date.now();

    try {
      fs.writeFileSync(localOffersPath, JSON.stringify(merged, null, 2), 'utf8');
    } catch (e) {}

    return merged;
  }

  return cachedOffers;
}

module.exports = {
  fetchLiveOffersFromSite,
  getSessionCookie,
  loginToEczaneTakasHttp,
  syncLiveUserPersonalTransactions,
  syncRecentGlobalLogsHttp
};

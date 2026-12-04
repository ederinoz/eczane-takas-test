let chromium = null;
try {
  chromium = require('playwright-core').chromium;
} catch (e) {}
const fs = require('fs');
const path = require('path');
const config = require('./config');

let cachedCookies = null;
let cookieExpiresAt = 0;
let lastFetchTime = 0;
let cachedOffers = [];
let cachedProductNames = null;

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

function expandTruncatedProductLive(name) {
  const str = String(name || '').trim();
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
 * Oturum çerezini alır veya yeniler
 */
async function getSessionCookie() {
  if (!chromium) return null;
  if (cachedCookies && Date.now() < cookieExpiresAt) {
    return cachedCookies;
  }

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
    cookieExpiresAt = Date.now() + 1000 * 60 * 90; // 90 dakika geçerli
    return cachedCookies;
  } catch (err) {
    console.error('eczanetakas.com giriş hatası:', err.message);
    return null;
  } finally {
    if (browser) await browser.close();
  }
}

/**
 * eczanetakas.com sitesinden canlı teklifleri HTTP ile saniyeler içinde çeker
 */
async function fetchLiveOffersFromSite(maxPages = 3, force = false) {
  // 30 saniye içinde tekrar çağrılırsa önbellekten hızlıca dön
  if (!force && cachedOffers.length > 0 && (Date.now() - lastFetchTime < 30000)) {
    return cachedOffers;
  }

  const cookie = await getSessionCookie();
  if (!cookie) {
    // Çerez alınamazsa yerel active_offers.json'u dön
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

        // [0: No, 1: Ürün Adı, 2: Kalan, 3: Veren Eczane, 4: Miad, 5: Depo Fiyatı, 6: Satış Fiyatı, 7: Tarih, 8: İşlem/Not]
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

        // Barem notu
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
    // Yalnızca yeni portalda yerel olarak açılmış (createdInNewPortal === true) teklifleri en başa koru ve ID mükerrerliğini önle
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

    // active_offers.json'u güncelle
    try {
      fs.writeFileSync(localOffersPath, JSON.stringify(merged, null, 2), 'utf8');
    } catch (e) {}

    return merged;
  }

  return cachedOffers;
}

module.exports = {
  fetchLiveOffersFromSite,
  getSessionCookie
};

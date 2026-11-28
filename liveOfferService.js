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

        // [0: No, 1: Ürün Adı, 2: Kalan, 3: Veren Eczane, 4: Miad, 5: Depo Fiyatı, 6: Satış Fiyatı, 7: Tarih, 8: İşlem]
        const titleMatch = rowContent.match(/<span\s+title="([^"]+)"/i);
        const product = titleMatch ? titleMatch[1].trim() : (cells[1] || `Teklif #${id}`);
        const kalan = parseInt(cells[2] || '1', 10);
        const creatorPharmacy = cells[3] || 'Grup Eczanesi';
        
        let rawExpiry = cells[4] || '2027-12-31';
        let expiry = rawExpiry.split('\n')[0].replace(/\r/g, '').trim();

        const depoPrice = parseFloat((cells[5] || '').replace(/[₺\s]/g, '').replace(',', '.')) || 0;
        const salePrice = parseFloat((cells[6] || '').replace(/[₺\s]/g, '').replace(',', '.')) || 0;
        const date = cells[7] || new Date().toISOString().split('T')[0];

        // Barem notu
        const baremMatch = rowContent.match(/<span[^>]*class="[^"]*badge[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
        let discountRule = baremMatch ? baremMatch[1].replace(/<[^>]+>/g, '').trim() : '';
        if (!discountRule) {
          const ruleMatch = (cells[6] || '').match(/\(\d+\s*\+\s*\d+\)/);
          if (ruleMatch) discountRule = ruleMatch[0];
        }
        const note = (cells[8] || '').trim();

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
    // Yerel olarak açılan teklifler varsa (ID >= 4000) onları da en başa koru
    const localOffersPath = path.join(config.dataDir, 'active_offers.json');
    let localCustomOffers = [];
    if (fs.existsSync(localOffersPath)) {
      try {
        const localList = JSON.parse(fs.readFileSync(localOffersPath, 'utf8'));
        localCustomOffers = localList.filter(o => parseInt(o.id, 10) >= 4000);
      } catch (err) {}
    }

    const merged = [...localCustomOffers, ...allOffers];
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

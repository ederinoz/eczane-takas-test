const fs = require('fs');
const path = require('path');
const config = require('./config');

const catalogPath = path.join(config.dataDir, 'products_catalog.json');

let productsList = [];
const barcodeMap = new Map();

function initCatalog() {
  if (fs.existsSync(catalogPath)) {
    try {
      const data = JSON.parse(fs.readFileSync(catalogPath, 'utf-8'));
      if (Array.isArray(data)) {
        productsList = data;
        barcodeMap.clear();
        for (const item of productsList) {
          if (item.barcode) {
            barcodeMap.set(String(item.barcode).trim(), item);
          }
        }
        console.log(`📦 İlaç & Barkod Kataloğu Yüklendi: ${productsList.length} ilaç hazır.`);
      }
    } catch (e) {
      console.error('Katalog yükleme hatası:', e);
    }
  }
}

function normalizeStr(str) {
  if (!str) return '';
  return String(str)
    .replace(/İ/g, 'i')
    .replace(/I/g, 'i')
    .replace(/ı/g, 'i')
    .replace(/Ğ/g, 'g')
    .replace(/ğ/g, 'g')
    .replace(/Ü/g, 'u')
    .replace(/ü/g, 'u')
    .replace(/Ş/g, 's')
    .replace(/ş/g, 's')
    .replace(/Ö/g, 'o')
    .replace(/ö/g, 'o')
    .replace(/Ç/g, 'c')
    .replace(/ç/g, 'c')
    .toLowerCase()
    .trim();
}

/**
 * Barkod veya İsim ile Hızlı İlaç Arama
 * @param {string} query - Arama kelimesi veya barkod
 * @param {number} limit - Maksimum sonuç
 */
function searchProducts(query = '', limit = 25) {
  const q = String(query).trim();
  if (!q) return [];

  const cleanDigits = q.replace(/[^0-9]/g, '');

  // 1. Barkod tam veya önek araması
  if (cleanDigits.length >= 6) {
    if (barcodeMap.has(cleanDigits)) {
      return [barcodeMap.get(cleanDigits)];
    }
    const barcodeMatches = [];
    for (const [code, item] of barcodeMap.entries()) {
      if (code.startsWith(cleanDigits) || code.includes(cleanDigits)) {
        barcodeMatches.push(item);
        if (barcodeMatches.length >= limit) break;
      }
    }
    if (barcodeMatches.length > 0) return barcodeMatches;
  }

  // 2. İsim araması (Türkçe karakter duyarlı)
  const normQ = normalizeStr(q);
  const qWords = normQ.split(/\s+/).filter(Boolean);
  const matches = [];

  for (const item of productsList) {
    const normName = normalizeStr(item.name);
    // Tüm kelimelerin eşleşmesi kuralı (ör. "beloc 50")
    const allMatch = qWords.every(word => normName.includes(word));
    if (allMatch) {
      matches.push(item);
      if (matches.length >= limit) break;
    }
  }

  return matches;
}

/**
 * Barkod ile Tekil İlaç Getir
 */
function getProductByBarcode(barcode) {
  const clean = String(barcode || '').trim().replace(/[^0-9]/g, '');
  return barcodeMap.get(clean) || null;
}

function getTotalCount() {
  return productsList.length;
}

initCatalog();

module.exports = {
  initCatalog,
  searchProducts,
  getProductByBarcode,
  getTotalCount
};

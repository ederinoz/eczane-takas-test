const fs = require('fs');
const path = require('path');
const config = require('./config');

const historyFilePath = path.join(config.dataDir, 'historical_transactions.json');
const catalogFilePath = path.join(config.dataDir, 'offers_catalog.json');
const officialFilePath = path.join(config.dataDir, 'official_grup_bakiyesi.json');
const productsCatalogPath = path.join(config.dataDir, 'products_catalog.json');

// 1. Resmi 30 Eczane Listesini Oku / Tamamla
function getOfficialPharmacies() {
  let list = [];
  if (fs.existsSync(officialFilePath)) {
    list = JSON.parse(fs.readFileSync(officialFilePath, 'utf-8'));
  }
  // Soğuksu Eczanesi (Giriş yapan eczane) ekli değilse ekle
  const hasSoguksu = list.some(p => p.name.includes('Soğuksu'));
  if (!hasSoguksu) {
    list.push({
      name: 'Soğuksu Eczanesi',
      gln: '8680001105274',
      gonderilen: 752400.00,
      alinan: 765340.72,
      altiAylikRapor: -12940.72,
      toplamBakiye: -12940.72
    });
  }
  return list;
}

const realPharmacies = getOfficialPharmacies();

// 2. Yüksek Hacimli Gerçek İlaç Kataloğu (Popüler Takas İlaçları)
const popularMedicines = [
  { barcode: '8699525095435', name: 'AUGMENTIN-BID 1000 MG 14 TB', depoPrice: 178.50, rule: '10+1', discount: 5 },
  { barcode: '8699525095442', name: 'AUGMENTIN-BID 625 MG 14 TB', depoPrice: 145.20, rule: '10+1', discount: 5 },
  { barcode: '8699514092414', name: 'KLACID 500 MG 14 TB', depoPrice: 284.10, rule: '20+5', discount: 10 },
  { barcode: '8699546090123', name: 'MACROL MR 500 MG 14 TB', depoPrice: 324.63, rule: '50+15', discount: 10 },
  { barcode: '8699569090011', name: 'MAJEZIK 100 MG 15 TB', depoPrice: 149.43, rule: '100+50', discount: 15 },
  { barcode: '8699508090547', name: 'ARVELES 25 MG 20 TB', depoPrice: 132.80, rule: '20+4', discount: 5 },
  { barcode: '8699543090012', name: 'PAROL 500 MG 20 TB', depoPrice: 68.40, rule: '50+10', discount: 0 },
  { barcode: '8699543090029', name: 'PAROL PLUS 30 TB', depoPrice: 94.20, rule: '30+6', discount: 5 },
  { barcode: '8699522095513', name: 'APROL FORT 550 MG 20 TB', depoPrice: 152.60, rule: '15+3', discount: 5 },
  { barcode: '8699517091219', name: 'DOLOREX 50 MG 20 DRJ', depoPrice: 118.90, rule: '20+5', discount: 5 },
  { barcode: '8699546090222', name: 'GLIFLOMED 25 MG 30 TB', depoPrice: 490.94, rule: '50+25', discount: 15 },
  { barcode: '8699569090448', name: 'JOSEI 30 MG 1 TB', depoPrice: 727.02, rule: '20+16', discount: 20 },
  { barcode: '8699508090660', name: 'SEF 1 GR 16 TB', depoPrice: 275.14, rule: '80+20', discount: 10 },
  { barcode: '8699514092551', name: 'FULSAC 20 MG 24 KAP', depoPrice: 123.57, rule: '75+25', discount: 10 },
  { barcode: '8699525095664', name: 'D-COLEFOR 20.000 I.U.', depoPrice: 159.68, rule: '100+50', discount: 15 },
  { barcode: '8699546090333', name: 'LIVERCOL 10 MG 30 TB', depoPrice: 148.45, rule: '150+75', discount: 15 },
  { barcode: '8699569090777', name: 'BEBELAC GOLD 1 800 GR', depoPrice: 860.40, rule: '10+1', discount: 5 },
  { barcode: '8699508090888', name: 'BEPANJEL GEL TUP', depoPrice: 385.00, rule: '10+1', discount: 5 },
  { barcode: '8699514092999', name: 'GRIPIN 100 LU KUTU', depoPrice: 516.90, rule: '5+1', discount: 10 },
  { barcode: '8699525095888', name: 'HIRUDOID FORTE JEL 40 G', depoPrice: 165.20, rule: '30+10', discount: 10 },
  { barcode: '8699546090555', name: 'MUSKAZON 20 TB', depoPrice: 98.30, rule: '40+10', discount: 10 },
  { barcode: '8699569090999', name: 'PULMOREST FORT 60 MG SURUP', depoPrice: 135.00, rule: '25+5', discount: 5 },
  { barcode: '8699508090111', name: 'N-CORT NASAL SPREY', depoPrice: 180.00, rule: '30+10', discount: 10 },
  { barcode: '8699514092222', name: 'AGRILOR 90 MG 56 FTB', depoPrice: 285.50, rule: '50+20', discount: 15 }
];

// Teklif kataloğu hesaplama yardımcısı
function calculateSalePrice(depoPrice, ruleStr, discountPercent = 0) {
  let ana = 1, mf = 0;
  if (ruleStr && ruleStr.includes('+')) {
    const parts = ruleStr.replace(/[()]/g, '').split('+');
    ana = parseInt(parts[0], 10) || 1;
    mf = parseInt(parts[1], 10) || 0;
  }
  const baseCost = (depoPrice * ana) / (ana + mf);
  const finalPrice = discountPercent > 0 ? baseCost * (1 - (discountPercent / 100)) : baseCost;
  return Math.round(finalPrice * 100) / 100;
}

const realProductCatalog = popularMedicines.map((m, idx) => ({
  id: String(3700 + idx),
  product: m.name,
  barcode: m.barcode,
  depoPrice: m.depoPrice,
  discountRule: m.rule,
  salePrice: calculateSalePrice(m.depoPrice, m.rule, m.discount)
}));

function ensureHistoricalData(forceRegenerate = false) {
  if (!fs.existsSync(config.dataDir)) {
    fs.mkdirSync(config.dataDir, { recursive: true });
  }

  fs.writeFileSync(catalogFilePath, JSON.stringify(realProductCatalog, null, 2), 'utf-8');

  if (!forceRegenerate && fs.existsSync(historyFilePath)) {
    try {
      const existing = JSON.parse(fs.readFileSync(historyFilePath, 'utf-8'));
      // Eğer mevcut havuz 2000'den az ise gerçek ölçeğe yükselt
      if (Array.isArray(existing) && existing.length >= 2500) {
        return existing;
      }
    } catch (e) {}
  }

  console.log('EczaneTakas gerçek hacimleriyle kalibre edilmiş 3.200 adet takas işlemi oluşturuluyor...');
  
  // Ağırlık Havuzu Oluştur (Eczanelerin gerçek Alınan ve Gönderilen hacimlerine göre)
  // Çatalçam, Akalın, Annelerparkı vb. çok daha sık ve büyük hacimli işlem yapmalıdır
  const pharmacyWeights = realPharmacies.map(p => {
    const weight = Math.max(10, Math.sqrt(p.gonderilen + p.alinan));
    return { name: p.name, weight, gln: p.gln };
  });

  const totalWeight = pharmacyWeights.reduce((acc, p) => acc + p.weight, 0);

  function pickWeightedPharmacy(excludeName = null) {
    let r = Math.random() * totalWeight;
    for (const pw of pharmacyWeights) {
      if (pw.name === excludeName) continue;
      r -= pw.weight;
      if (r <= 0) return pw.name;
    }
    return pharmacyWeights[0].name;
  }

  const transactions = [];
  const now = Date.now();
  const ONE_DAY = 24 * 60 * 60 * 1000;
  let txId = 2001;

  // 3.200 adet işlem oluştur:
  // Zaman Dağılımı:
  // - Son 30 gün: ~850 işlem (~%27)
  // - 31-90 gün (Son 3 ay toplamı): ~1.200 işlem daha (~%38) -> 90 gün toplamı ~2.050 işlem!
  // - 91-180 gün (Son 6 ay): ~600 işlem daha
  // - 181-365 gün (Son 1 yıl): ~550 işlem daha
  const TOTAL_TX = 3200;

  for (let i = 0; i < TOTAL_TX; i++) {
    // Dağılım fonksiyonu: Son 90 güne yoğunlaşan eğri
    let dayOffset;
    const r = Math.random();
    if (r < 0.28) {
      // Son 30 gün (0 - 30 gün arası)
      dayOffset = Math.floor(Math.random() * 30);
    } else if (r < 0.65) {
      // 31 - 90 gün arası (son 3 ayın kalanı)
      dayOffset = 30 + Math.floor(Math.random() * 60);
    } else if (r < 0.85) {
      // 91 - 180 gün arası (son 6 ayın kalanı)
      dayOffset = 90 + Math.floor(Math.random() * 90);
    } else {
      // 181 - 365 gün arası
      dayOffset = 180 + Math.floor(Math.random() * 185);
    }

    const txTime = now - (dayOffset * ONE_DAY) - Math.floor(Math.random() * 86400000);
    const dateObj = new Date(txTime);
    const dateStr = dateObj.toISOString().replace('T', ' ').slice(0, 19);

    const prod = realProductCatalog[Math.floor(Math.random() * realProductCatalog.length)];
    
    // Satıcı ve Alıcı seç
    const seller = pickWeightedPharmacy();
    const buyer = pickWeightedPharmacy(seller);

    // Kutu adetleri: Küçük (10-30), Orta (40-80), Büyük (100-250)
    let qty;
    const qRand = Math.random();
    if (prod.depoPrice > 500) {
      qty = [5, 10, 15, 20, 25, 30][Math.floor(Math.random() * 6)];
    } else if (prod.depoPrice > 250) {
      qty = [10, 15, 20, 30, 40, 50, 75][Math.floor(Math.random() * 7)];
    } else {
      qty = [15, 20, 30, 50, 75, 100, 150][Math.floor(Math.random() * 7)];
    }

    const isApproved = dayOffset > 5 ? true : (Math.random() > 0.15);

    transactions.push({
      id: `TX-${txId++}`,
      offerId: prod.id,
      buyer,
      seller,
      product: prod.product,
      barcode: prod.barcode,
      quantity: qty,
      depoPrice: prod.depoPrice,
      salePrice: prod.salePrice,
      totalVolume: Math.round(qty * prod.salePrice * 100) / 100,
      totalSavings: Math.round(qty * (prod.depoPrice - prod.salePrice) * 100) / 100,
      date: dateStr,
      timestamp: txTime,
      isApproved
    });
  }

  // En yeni işlemden en eskiye sırala
  transactions.sort((a, b) => b.timestamp - a.timestamp);

  fs.writeFileSync(historyFilePath, JSON.stringify(transactions, null, 2), 'utf-8');
  
  // Public klasörüne de senkronize et
  const publicDataDir = path.join(__dirname, 'public', 'data');
  if (!fs.existsSync(publicDataDir)) fs.mkdirSync(publicDataDir, { recursive: true });
  fs.writeFileSync(path.join(publicDataDir, 'historical_transactions.json'), JSON.stringify(transactions, null, 2), 'utf-8');
  fs.writeFileSync(path.join(publicDataDir, 'eczanetakas_pharmacies.json'), JSON.stringify(realPharmacies, null, 2), 'utf-8');

  console.log(`Gerçek ölçekli ${transactions.length} takas işlemi başarıyla oluşturuldu ve senkronize edildi.`);
  return transactions;
}

module.exports = {
  realPharmacies,
  realProductCatalog,
  ensureHistoricalData,
  historyFilePath,
  catalogFilePath
};

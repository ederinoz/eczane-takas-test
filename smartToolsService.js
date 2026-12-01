const fs = require('fs');
const path = require('path');
const config = require('./config');
const { getUsers } = require('./authService');

const activeOffersPath = path.join(config.dataDir, 'active_offers.json');
const pendingQueuePath = path.join(config.dataDir, 'pending_queue.json');
const historyPath = path.join(config.dataDir, 'historical_transactions.json');
const balancesPath = config.balancesJsonPath;
const demandsPath = path.join(config.dataDir, 'demands_pool.json');
const watchlistsPath = path.join(config.dataDir, 'user_watchlists.json');

function norm(str) {
  return String(str || '')
    .replace(/\s*\(Admin\)\s*/gi, '')
    .trim()
    .toLocaleLowerCase('tr-TR');
}

function readJsonSafe(filePath, fallback = []) {
  if (!fs.existsSync(filePath)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  } catch (e) {
    return fallback;
  }
}

function writeJsonSafe(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
}

/**
 * Eczane Adı -> GLN Haritası (Karekod & Takas .TXT aktarımı için)
 */
function getPharmacyGlnMap() {
  const map = {};
  const users = getUsers();
  users.forEach(u => {
    if (u.pharmacyName && u.gln) {
      const clean = u.pharmacyName.replace(/\s*\(Admin\)\s*/i, '').trim();
      map[clean] = u.gln;
      map[norm(clean)] = u.gln;
    }
  });
  const members = readJsonSafe(path.join(config.dataDir, 'official_members.json'), []);
  members.forEach(m => {
    const pName = m.pharmacyName || m.name;
    if (pName && m.gln) {
      map[pName.trim()] = m.gln;
      map[norm(pName)] = m.gln;
    }
  });
  return map;
}

/**
 * Madde 7, 8 ve 9: Teklif Oluştururken Açık Teklif Çakışma Uyarısı + Geçmiş Barem Hafızası
 * Gizlilik Kuralı: Hangi alıcı eczanenin kaç kutu aldığı ASLA döndürülmez; yalnızca teklifi açan eczane, barem, % avantaj ve toplam doluluk gösterilir.
 */
function getProductOfferIntelligence(productQuery) {
  const q = norm(productQuery);
  if (!q || q.length < 3) {
    return { activeConflicts: [], history: [] };
  }

  // İlaç adının ana kök kelimesini yakala (örn: "AUGMENTIN BID 1000" -> ilk anlamlı 2 kelime veya tam eşleşme)
  const tokens = q.split(/\s+/).filter(t => t.length >= 2);
  const matchProduct = (prodName) => {
    const p = norm(prodName);
    if (!p) return false;
    if (p === q || p.includes(q) || q.includes(p)) return true;
    if (tokens.length >= 2) {
      return p.includes(tokens[0]) && p.includes(tokens[1]);
    }
    return false;
  };

  const offers = readJsonSafe(activeOffersPath, []);
  const activeConflicts = offers
    .filter(o => {
      const isOpen = (o.kalan || 0) > 0 && o.durum !== 'PASİF';
      return isOpen && matchProduct(o.product);
    })
    .slice(0, 5)
    .map(o => {
      const depo = Number(o.depoPrice || 0);
      const sale = Number(o.salePrice || 0);
      const advPct = depo > sale && depo > 0 ? Math.round(((depo - sale) / depo) * 1000) / 10 : 0;
      return {
        id: o.id,
        product: o.product,
        creatorPharmacy: o.creatorPharmacy || 'Grup Eczanesi',
        kalan: o.kalan,
        salePrice: sale,
        depoPrice: depo,
        advantagePercent: advPct,
        discountRule: o.discountRule || o.alimSarti || 'Net Fiyat',
        sourceType: o.sourceType || (o.expiry === 'DEPODAN_YENI' ? 'depo' : 'stok'),
        expiry: o.expiry || ''
      };
    });

  // Geçmiş Teklif & Barem Hafızası (Ticari Sır Korumalı - Alıcı kırılımı YOK)
  const historyRecords = [];
  const seenBatchKeys = new Set();

  // 1) Kapanmış / Tamamlanmış veya kısmen satılmış mevcut teklifler
  offers.forEach(o => {
    if (!matchProduct(o.product)) return;
    const totalOpened = Number(o.acilan || ((o.kalan || 0) + (o.rez || 0) + (o.gond || 0) + (o.tam || 0)));
    const soldQty = Math.max(0, totalOpened - Number(o.kalan || 0));
    if (soldQty <= 0 && o.durum !== 'PASİF') return;

    const depo = Number(o.depoPrice || 0);
    const sale = Number(o.salePrice || 0);
    const advPct = depo > sale && depo > 0 ? Math.round(((depo - sale) / depo) * 1000) / 10 : 0;
    const key = `off_${o.id}`;
    if (seenBatchKeys.has(key)) return;
    seenBatchKeys.add(key);

    historyRecords.push({
      date: o.date || '',
      creatorPharmacy: o.creatorPharmacy || 'Grup Eczanesi',
      product: o.product,
      discountRule: o.discountRule || o.alimSarti || 'Standart',
      depoPrice: depo,
      salePrice: sale,
      advantagePercent: advPct,
      openedQty: totalOpened || soldQty,
      soldQty,
      fillStatus: (o.kalan === 0 && soldQty > 0) ? 'Tamamı Doldu' : (soldQty > 0 ? `${totalOpened || soldQty} kutudan ${soldQty} satıldı` : 'Satış Olmadı')
    });
  });

  // 2) Tarihsel İşlemlerden Satıcı + Tarih bazlı toplu dağıtım özetleri (Alıcı isimleri ve bireysel adetleri gizli!)
  const histTxs = readJsonSafe(historyPath, []);
  const batchGroups = {};
  for (let i = 0; i < histTxs.length; i++) {
    const t = histTxs[i];
    const pName = t.productName || t.product || '';
    if (!matchProduct(pName)) continue;
    const seller = t.seller || t.fromPharmacy || 'Grup Eczanesi';
    const dt = (t.date || '').slice(0, 10);
    const bKey = `${norm(seller)}_${dt}_${Number(t.unitPrice || t.salePrice || 0).toFixed(2)}`;
    if (!batchGroups[bKey]) {
      batchGroups[bKey] = {
        date: dt,
        creatorPharmacy: seller,
        product: pName,
        discountRule: t.barem || t.discountRule || '',
        depoPrice: Number(t.depoPrice || 0),
        salePrice: Number(t.unitPrice || t.salePrice || 0),
        soldQty: 0
      };
    }
    batchGroups[bKey].soldQty += (parseInt(t.quantity, 10) || 1);
  }

  Object.values(batchGroups)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    .slice(0, 6)
    .forEach(bg => {
      const depo = bg.depoPrice > bg.salePrice ? bg.depoPrice : Math.round(bg.salePrice * 1.22 * 100) / 100;
      const advPct = depo > bg.salePrice && depo > 0 ? Math.round(((depo - bg.salePrice) / depo) * 1000) / 10 : 18.0;
      historyRecords.push({
        date: bg.date,
        creatorPharmacy: bg.creatorPharmacy,
        product: bg.product,
        discountRule: bg.discountRule || `Depo Altı %${advPct}`,
        depoPrice: depo,
        salePrice: bg.salePrice,
        advantagePercent: advPct,
        openedQty: bg.soldQty,
        soldQty: bg.soldQty,
        fillStatus: `${bg.soldQty} Kutu Dağıtıldı`
      });
    });

  return {
    activeConflicts,
    history: historyRecords.slice(0, 6)
  };
}

// =========================================================
// ORTAK ALIM & ACİL İLAÇ TALEP HAVUZU (TERSİNE TEKLİF)
// =========================================================
function ensureDemandsSeed() {
  if (fs.existsSync(demandsPath)) {
    return readJsonSafe(demandsPath, []);
  }
  const today = new Date().toISOString().split('T')[0];
  const initial = [
    {
      id: 'dem-101',
      type: 'pool', // 'pool' (Ortak Barem Toplama) | 'urgent' (Acil / Yok İlaç)
      product: 'ARVELES 25 MG 20 FILM TABLET',
      creatorPharmacy: 'Kavak Eczanesi',
      targetQuantity: 50,
      suggestedBarem: '50+15 Ortak Kampanya',
      note: 'Depoda 50+15 barem var, 50 kutu tamamlanınca bakiyesi ekside olan arkadaşımız çekip dağıtabilir.',
      status: 'OPEN',
      createdAt: today,
      participants: [
        { pharmacy: 'Kavak Eczanesi', quantity: 15, date: today },
        { pharmacy: 'Sahil Eczanesi', quantity: 20, date: today }
      ]
    },
    {
      id: 'dem-102',
      type: 'urgent',
      product: 'CONCERTA 36 MG 30 KONTROLLÜ SALIM TABLET',
      creatorPharmacy: 'Simge Eczanesi',
      targetQuantity: 2,
      suggestedBarem: 'Acil Hasta Reçetesi',
      note: 'Hastamız bekliyor, elinde fazla 1-2 kutu olan varsa hemen alabiliriz.',
      status: 'OPEN',
      createdAt: today,
      participants: [
        { pharmacy: 'Simge Eczanesi', quantity: 2, date: today }
      ]
    }
  ];
  writeJsonSafe(demandsPath, initial);
  return initial;
}

function getDemandsPool(sessionUser) {
  const list = ensureDemandsSeed();
  const myNorm = norm(sessionUser?.pharmacyName || '');
  const isAdmin = sessionUser?.role === 'admin';

  return list.map(d => {
    const parts = Array.isArray(d.participants) ? d.participants : [];
    const collectedQuantity = parts.reduce((s, p) => s + (parseInt(p.quantity, 10) || 0), 0);
    const myEntry = parts.find(p => norm(p.pharmacy) === myNorm);
    const isCreator = norm(d.creatorPharmacy) === myNorm;

    return {
      id: d.id,
      type: d.type || 'pool',
      product: d.product,
      creatorPharmacy: d.creatorPharmacy,
      targetQuantity: d.targetQuantity || collectedQuantity,
      collectedQuantity,
      participantCount: parts.length,
      suggestedBarem: d.suggestedBarem || '',
      note: d.note || '',
      status: d.status || 'OPEN',
      fulfilledBy: d.fulfilledBy || null,
      createdAt: d.createdAt,
      myRequestedQuantity: myEntry ? myEntry.quantity : 0,
      // Ticari Sır Koruması: Kimin kaç kutu istediği yalnızca Admin, Talebi üstlenen dağıtıcı veya kişinin kendisi için görünür
      participantsDetail: isAdmin ? parts : (myEntry ? [myEntry] : []),
      isCreator
    };
  });
}

function createDemand({ pharmacyName, type, product, myQuantity, targetQuantity, suggestedBarem, note }) {
  if (!pharmacyName || !product || !myQuantity) {
    throw new Error('Ürün adı ve talep adediniz zorunludur.');
  }
  const list = ensureDemandsSeed();
  const qty = Math.max(1, parseInt(myQuantity, 10) || 1);
  const target = type === 'urgent'
    ? qty
    : Math.max(qty, parseInt(targetQuantity, 10) || qty);

  const newDemand = {
    id: `dem-${Date.now().toString().slice(-5)}`,
    type: type === 'urgent' ? 'urgent' : 'pool',
    product: String(product).toUpperCase().trim(),
    creatorPharmacy: pharmacyName.trim(),
    targetQuantity: target,
    suggestedBarem: (suggestedBarem || (type === 'urgent' ? 'Acil Hasta Talebi' : 'Ortak MF Havuzu')).trim(),
    note: (note || '').trim(),
    status: 'OPEN',
    createdAt: new Date().toISOString().split('T')[0],
    participants: [
      { pharmacy: pharmacyName.trim(), quantity: qty, date: new Date().toISOString().split('T')[0] }
    ]
  };

  list.unshift(newDemand);
  writeJsonSafe(demandsPath, list);
  return newDemand;
}

function joinDemandPool({ demandId, pharmacyName, quantity }) {
  const list = ensureDemandsSeed();
  const item = list.find(d => d.id === demandId);
  if (!item) throw new Error('Talep kaydı bulunamadı.');
  if (item.status !== 'OPEN') throw new Error('Bu talep havuzu kapanmış.');

  const qty = parseInt(quantity, 10);
  if (!qty || qty <= 0) throw new Error('Geçerli bir kutu adedi giriniz.');

  const existing = item.participants.find(p => norm(p.pharmacy) === norm(pharmacyName));
  if (existing) {
    existing.quantity = qty;
    existing.date = new Date().toISOString().split('T')[0];
  } else {
    item.participants.push({
      pharmacy: pharmacyName.trim(),
      quantity: qty,
      date: new Date().toISOString().split('T')[0]
    });
  }

  writeJsonSafe(demandsPath, list);
  return { success: true, message: `${item.product} ortak talep havuzuna ${qty} kutu talebiniz eklendi.` };
}

function closeOrFulfillDemand({ demandId, pharmacyName }) {
  const list = ensureDemandsSeed();
  const item = list.find(d => d.id === demandId);
  if (!item) throw new Error('Talep kaydı bulunamadı.');
  item.status = 'FULFILLED';
  item.fulfilledBy = pharmacyName.trim();
  item.fulfilledAt = new Date().toISOString();
  writeJsonSafe(demandsPath, list);
  return {
    success: true,
    demand: item,
    participants: item.participants // Üstlenen dağıtıcı eczacı kargolamak için alıcı listesini alır
  };
}

// =========================================================
// İLAÇ TAKİP ALARM LİSTESİ (WATCHLIST)
// =========================================================
function getUserWatchlist(userId) {
  const all = readJsonSafe(watchlistsPath, {});
  const items = Array.isArray(all[userId]) ? all[userId] : [];
  const offers = readJsonSafe(activeOffersPath, []);

  const matches = [];
  items.forEach(watchProd => {
    const wNorm = norm(watchProd);
    offers.forEach(o => {
      if ((o.kalan || 0) > 0 && o.durum !== 'PASİF' && norm(o.product).includes(wNorm)) {
        matches.push({
          watchTerm: watchProd,
          offerId: o.id,
          product: o.product,
          creatorPharmacy: o.creatorPharmacy,
          salePrice: o.salePrice,
          depoPrice: o.depoPrice,
          kalan: o.kalan,
          discountRule: o.discountRule || ''
        });
      }
    });
  });

  return { items, matches };
}

function addWatchlistItem(userId, productTerm) {
  const clean = String(productTerm || '').toUpperCase().trim();
  if (!clean || clean.length < 2) throw new Error('En az 2 harfli bir ilaç adı giriniz.');
  const all = readJsonSafe(watchlistsPath, {});
  const list = Array.isArray(all[userId]) ? all[userId] : [];
  if (!list.some(x => norm(x) === norm(clean))) {
    list.unshift(clean);
  }
  all[userId] = list.slice(0, 30);
  writeJsonSafe(watchlistsPath, all);
  return getUserWatchlist(userId);
}

function removeWatchlistItem(userId, productTerm) {
  const all = readJsonSafe(watchlistsPath, {});
  const list = Array.isArray(all[userId]) ? all[userId] : [];
  all[userId] = list.filter(x => norm(x) !== norm(productTerm));
  writeJsonSafe(watchlistsPath, all);
  return getUserWatchlist(userId);
}

// =========================================================
// BORÇ ERİTME REHBERİ + YAKIN MİAD KURTARMA + AYLIK KATKI ÖZETİ
// =========================================================
function getSmartAdvisorSummary(pharmacyName) {
  const myNorm = norm(pharmacyName);
  const offers = readJsonSafe(activeOffersPath, []);
  const pending = readJsonSafe(pendingQueuePath, []);
  const hist = readJsonSafe(historyPath, []);
  const balancesObj = readJsonSafe(balancesPath, { pharmacies: [] });
  const phList = Array.isArray(balancesObj.pharmacies) ? balancesObj.pharmacies : [];

  const myBalEntry = phList.find(p => norm(p.name || p.pharmacyName) === myNorm);
  const myLiveBalance = myBalEntry ? Number(myBalEntry.liveBalance ?? myBalEntry.officialBalance ?? 0) : 0;

  // 1. "Ne Açsam Hemen Gider?" (Grupta en çok dönen ama şu an açık teklifi OLMAYAN 6 popüler ilaç)
  const openProductSet = new Set(
    offers.filter(o => (o.kalan || 0) > 0 && o.durum !== 'PASİF').map(o => norm(o.product))
  );

  const productTurnover = {};
  hist.forEach(t => {
    const p = (t.productName || t.product || '').trim();
    if (!p) return;
    const key = norm(p);
    if (!productTurnover[key]) {
      productTurnover[key] = { product: p, totalBoxes: 0, txCount: 0, avgPrice: Number(t.unitPrice || t.salePrice || 100) };
    }
    productTurnover[key].totalBoxes += (parseInt(t.quantity, 10) || 1);
    productTurnover[key].txCount += 1;
  });

  const fastMovingSuggestions = Object.values(productTurnover)
    .filter(item => !openProductSet.has(norm(item.product)))
    .sort((a, b) => b.totalBoxes - a.totalBoxes)
    .slice(0, 6);

  // 2. Yakın Miad Erime Alarmı & Akıllı Eşleştirme (Miadı <= 180 gün kalan açık teklifler)
  // Bu eczanenin geçmişte aldığı ilaçları arka planda sessizce eşleştirir (kimseye adet sızdırmadan!)
  const myConsumedProducts = new Set();
  hist.forEach(t => {
    if (norm(t.buyer || t.toPharmacy) === myNorm) {
      myConsumedProducts.add(norm(t.productName || t.product));
    }
  });

  const now = new Date();
  const nearExpiryOffers = [];
  offers.forEach(o => {
    if ((o.kalan || 0) <= 0 || o.durum === 'PASİF') return;
    if (!o.expiry || o.expiry === 'DEPODAN_YENI' || o.sourceType === 'depo') return;
    const exp = new Date(o.expiry);
    if (isNaN(exp.getTime())) return;
    const daysLeft = Math.ceil((exp - now) / (1000 * 60 * 60 * 24));
    if (daysLeft > 0 && daysLeft <= 180) {
      const isHighMatchForMe = myConsumedProducts.has(norm(o.product));
      nearExpiryOffers.push({
        id: o.id,
        product: o.product,
        creatorPharmacy: o.creatorPharmacy,
        kalan: o.kalan,
        salePrice: o.salePrice,
        depoPrice: o.depoPrice,
        expiry: o.expiry,
        daysLeft,
        recommendedForYou: isHighMatchForMe
      });
    }
  });
  nearExpiryOffers.sort((a, b) => (b.recommendedForYou - a.recommendedForYou) || (a.daysLeft - b.daysLeft));

  // 3. Bu Ayki (Son 30 Gün) Grup Katkım & Kişisel Kazancım Özeti
  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - 30);
  const cutoffIso = cutoffDate.toISOString().split('T')[0];

  let monthlyOffersOpened = 0;
  let monthlyBoxesDistributed = 0;
  let communitySavingsGenerated = 0;
  let monthlyBoxesPurchased = 0;
  let personalSavingsEarned = 0;

  offers.forEach(o => {
    if (norm(o.creatorPharmacy) === myNorm && (o.date || '') >= cutoffIso) {
      monthlyOffersOpened++;
    }
  });

  const allRecentTxs = [...pending, ...hist.slice(0, 600)];
  const countedTxKeys = new Set();

  allRecentTxs.forEach(t => {
    if (t.status === 'İptal Edildi' || t.durum === 'İptal Edildi') return;
    const dt = (t.date || '').slice(0, 10);
    if (dt && dt < cutoffIso) return;
    const uKey = t.key || `${t.seller}_${t.buyer}_${t.productName}_${dt}_${t.quantity}`;
    if (countedTxKeys.has(uKey)) return;
    countedTxKeys.add(uKey);

    const qty = parseInt(t.quantity, 10) || 1;
    const sale = Number(t.salePrice || t.unitPrice || 0);
    const depo = Number(t.depoPrice || (sale * 1.22));
    const savingPerBox = Math.max(0, depo - sale);

    if (norm(t.seller || t.fromPharmacy) === myNorm) {
      monthlyBoxesDistributed += qty;
      communitySavingsGenerated += Math.round(qty * savingPerBox * 100) / 100;
    }
    if (norm(t.buyer || t.toPharmacy) === myNorm) {
      monthlyBoxesPurchased += qty;
      personalSavingsEarned += Math.round(qty * savingPerBox * 100) / 100;
    }
  });

  return {
    pharmacyName,
    liveBalance: myLiveBalance,
    isDebtor: myLiveBalance < -1000,
    fastMovingSuggestions,
    nearExpiryOffers: nearExpiryOffers.slice(0, 8),
    monthlyContribution: {
      offersOpened: monthlyOffersOpened,
      boxesDistributed: monthlyBoxesDistributed,
      communitySavingsGenerated: Math.round(communitySavingsGenerated),
      boxesPurchased: monthlyBoxesPurchased,
      personalSavingsEarned: Math.round(personalSavingsEarned)
    }
  };
}

module.exports = {
  getPharmacyGlnMap,
  getProductOfferIntelligence,
  getDemandsPool,
  createDemand,
  joinDemandPool,
  closeOrFulfillDemand,
  getUserWatchlist,
  addWatchlistItem,
  removeWatchlistItem,
  getSmartAdvisorSummary
};

const fs = require('fs');
const path = require('path');
const config = require('./config');
const { recordSyncAudit, syncFinalizedTransactionToMainSite, extractExpiryFromItsBarcodes } = require('./syncService');

const activeOffersPath = path.join(config.dataDir, 'active_offers.json');
const pendingQueuePath = path.join(config.dataDir, 'pending_queue.json');
const historyPath = path.join(config.dataDir, 'historical_transactions.json');
const balancesPath = config.balancesJsonPath;

function getActiveOffersMap() {
  const map = {};
  if (fs.existsSync(activeOffersPath)) {
    try {
      const list = JSON.parse(fs.readFileSync(activeOffersPath, 'utf-8'));
      list.forEach(o => { if (o && o.id) map[String(o.id)] = o; });
    } catch (e) {}
  }
  return map;
}

function parsePriceString(valStr) {
  if (!valStr) return 0;
  let clean = String(valStr).replace(/[₺\s]/g, '').trim();
  if (clean.includes('.') && clean.includes(',')) {
    clean = clean.replace(/\./g, '').replace(',', '.');
  } else if (clean.includes(',')) {
    clean = clean.replace(',', '.');
  }
  return parseFloat(clean) || 0;
}

/**
 * 04_acilan_teklifler.html'den mevcut teklifleri parse eder
 */
function parseOffersFromHtml() {
  const htmlPath = path.join(__dirname, 'debug', '04_acilan_teklifler.html');
  if (!fs.existsSync(htmlPath)) return [];

  const html = fs.readFileSync(htmlPath, 'utf-8');
  const offers = [];

  // tr regex
  const rowRegex = /<tr\s+id="teklif(\d+)">([\s\S]*?)<\/tr>/gi;
  let match;

  while ((match = rowRegex.exec(html)) !== null) {
    const id = match[1];
    const rowContent = match[2];

    // Ürün adı
    let product = '';
    const titleMatch = rowContent.match(/<span\s+title="([^"]+)"/i);
    if (titleMatch) {
      product = titleMatch[1].trim();
    } else {
      const urunMatch = rowContent.match(/<div class="urun">[\s\S]*?<span[^>]*>([\s\S]*?)<\/span>/i);
      product = urunMatch ? urunMatch[1].replace(/<[^>]+>/g, '').trim() : `Teklif #${id}`;
    }

    // Kalan adet
    let kalan = 0;
    const kalanMatch = rowContent.match(/<\/td>\s*<td>\s*(\d+)\s*<\/td>/i);
    if (kalanMatch) {
      kalan = parseInt(kalanMatch[1], 10);
    }

    // Veren Eczane
    let creatorPharmacy = '';
    const eczaneMatch = rowContent.match(/<div class="eczane">[\s\S]*?<span[^>]*>([\s\S]*?)<\/span>/i);
    if (eczaneMatch) {
      creatorPharmacy = eczaneMatch[1].replace(/<[^>]+>/g, '').trim();
    }

    // Miad
    let expiry = '';
    const miadMatch = rowContent.match(/<div class="tarih">[\s\S]*?<span>\s*([0-9-]+)\s*<\/span>/i);
    if (miadMatch) {
      expiry = miadMatch[1].trim();
    }

    // Depo Fiyatı
    let depoPrice = 0;
    const depoMatch = rowContent.match(/<div class="fiyat">₺\s*([0-9.,]+)<\/div>/i);
    if (depoMatch) {
      depoPrice = parsePriceString(depoMatch[1]);
    }

    // Satış Fiyatı ve Barem Notu
    let salePrice = 0;
    let discountRule = '';
    const saleMatch = rowContent.match(/<span class="product-title">₺\s*([0-9.,]+)<\/span>[\s\S]*?<small>([^<]*)<\/small>/i);
    if (saleMatch) {
      salePrice = parsePriceString(saleMatch[1]);
      discountRule = saleMatch[2].trim();
    } else {
      const altFiyatMatch = rowContent.match(/<span class="product-title">₺\s*([0-9.,]+)<\/span>/i);
      if (altFiyatMatch) {
        salePrice = parsePriceString(altFiyatMatch[1]);
      }
    }

    // Eklenme Tarihi
    let date = '';
    const dateMatch = rowContent.match(/<small>([0-9]{4}-[0-9]{2}-[0-9]{2})<\/small>/i);
    if (dateMatch) {
      date = dateMatch[1];
    }

    if (id && product) {
      offers.push({
        id,
        product,
        kalan: kalan || 1,
        creatorPharmacy: creatorPharmacy || 'Grup Eczanesi',
        expiry: expiry || '2026-12-31',
        depoPrice: depoPrice || (salePrice * 1.25),
        salePrice: salePrice || 100,
        discountRule: discountRule || '',
        date: date || new Date().toISOString().split('T')[0]
      });
    }
  }

  return offers;
}

/**
 * Aktif teklifleri getirir (Dosyada yoksa HTML'den yükler)
 * Hedef: Özel teklifleri sadece ilgili eczanelere gösterir
 */
function getActiveOffers(user = null) {
  let list = [];
  if (fs.existsSync(activeOffersPath)) {
    try {
      const data = JSON.parse(fs.readFileSync(activeOffersPath, 'utf-8'));
      if (Array.isArray(data) && data.length > 0) list = data;
    } catch (e) {
      console.error('active_offers.json okuma hatası:', e);
    }
  }

  if (list.length === 0) {
    const parsed = parseOffersFromHtml();
    if (parsed.length > 0) {
      fs.writeFileSync(activeOffersPath, JSON.stringify(parsed, null, 2), 'utf-8');
      list = parsed;
    }
  }

  // Kullanıcı filtresi (Hedef: Özel Teklifler)
  if (user && user.role !== 'admin') {
    const myNorm = normName(user.pharmacyName || '');
    return list.filter(o => {
      // Genel teklif ise herkes görür
      if (!o.hedef || o.hedef === 0 || !o.hedefEczaneler || o.hedefEczaneler.length === 0) {
        return true;
      }
      // Teklifi açan eczane kendi özel teklifini her zaman görür
      if (o.creatorPharmacy && normName(o.creatorPharmacy) === myNorm) {
        return true;
      }
      // Hedef eczaneler arasında kullanıcının eczanesi var mı?
      return o.hedefEczaneler.some(h => {
        const hName = typeof h === 'object' && h ? h.name : String(h);
        return normName(hName) === myNorm;
      });
    });
  }

  return list;
}

/**
 * Yeni Teklif Oluştur (Eczanenin Pazar Yerine Teklif Açması)
 */
function formatSupportTlNode(val) {
  const num = Number(val) || 0;
  const isWhole = Math.abs(num - Math.round(num)) < 0.001;
  return num.toLocaleString('tr-TR', {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: 2
  });
}

function createOffer({ pharmacyName, createdByAdmin, createdByAdminPharmacy, product, quantity, minAlim, expiry, depoPrice, salePrice, discountRule, alimSarti, komisyonOrani, ekDestekTl, ekDestekAdet, hedef, hedefEczaneler, hedefKotalar, note, targetQuantity, baremler, sourceType }) {
  if (!pharmacyName || !product || !quantity || !salePrice) {
    throw new Error('Eczane adı, ürün, adet ve satış fiyatı zorunludur');
  }

  const offers = getActiveOffers();
  
  // En yüksek ID'yi bulup +1 ver
  let maxId = 4000;
  for (const o of offers) {
    const num = parseInt(o.id, 10);
    if (!isNaN(num) && num > maxId) maxId = num;
  }
  const newId = String(maxId + 1);

  const parsedKom = parseFloat(komisyonOrani) || 0;
  const parsedSupportTl = Math.max(0, parseFloat(ekDestekTl) || 0);
  const ruleParts = [];
  if (alimSarti) {
    ruleParts.push(`(${String(alimSarti).replace(/[()]/g, '')})`);
  }
  if (parsedKom > 0) {
    ruleParts.push(alimSarti ? `%${parsedKom} İsk.` : `%${parsedKom} İskonto`);
  }
  if (parsedSupportTl > 0) {
    ruleParts.push(`₺${formatSupportTlNode(parsedSupportTl)} Firma Desteği`);
  }
  const ruleText = ruleParts.length > 0 ? ruleParts.join(' - ') : (discountRule || '');

  const isOzel = parseInt(hedef, 10) === 1;
  const cleanCreator = String(pharmacyName).replace(/\s*\(Admin\)\s*/i, '').trim();
  const creatorNorm = normName(cleanCreator);

  const rawTargets = Array.isArray(hedefEczaneler) ? hedefEczaneler : [];
  const eczanelerList = [];
  const seenTargets = new Set();
  for (const item of rawTargets) {
    const nm = String(typeof item === 'object' && item ? item.name : item).trim();
    const nNorm = normName(nm);
    if (nm && nNorm !== creatorNorm && !seenTargets.has(nNorm)) {
      seenTargets.add(nNorm);
      eczanelerList.push(nm);
    }
  }

  const cleanKotalar = {};
  let quotaSum = 0;
  if (isOzel && hedefKotalar && typeof hedefKotalar === 'object') {
    for (const [k, v] of Object.entries(hedefKotalar)) {
      const kTrim = String(k || '').trim();
      const kNorm = normName(kTrim);
      const qInt = parseInt(v, 10) || 0;
      if (kTrim && kNorm !== creatorNorm && qInt > 0) {
        cleanKotalar[kTrim] = qInt;
        quotaSum += qInt;
        if (!seenTargets.has(kNorm)) {
          seenTargets.add(kNorm);
          eczanelerList.push(kTrim);
        }
      }
    }
  }

  if (isOzel && eczanelerList.length === 0) {
    throw new Error('Özel teklif için en az bir hedef eczane seçilmelidir.');
  }

  const finalQty = (isOzel && quotaSum > 0) ? quotaSum : parseInt(quantity, 10);
  const parsedTargetQty = (isOzel && quotaSum > 0) ? quotaSum : (parseInt(targetQuantity, 10) || finalQty);
  const effectiveSource = sourceType === 'stok' ? 'stok' : (expiry && expiry !== 'DEPODAN_YENI' && !sourceType ? 'stok' : 'depo');
  const effectiveExpiry = effectiveSource === 'depo' ? (expiry || 'DEPODAN_YENI') : (expiry || '2027-12-31');

  const newOffer = {
    id: newId,
    product: String(product).toUpperCase().trim(),
    kalan: finalQty,
    targetQuantity: parsedTargetQty,
    acilan: finalQty,
    rez: 0,
    gond: 0,
    tam: 0,
    durum: 'AKTİF',
    minAlim: parseInt(minAlim, 10) || 1,
    creatorPharmacy: cleanCreator,
    ...(createdByAdmin ? { createdByAdmin: true, createdByAdminPharmacy: String(createdByAdminPharmacy || '').trim() } : {}),
    sourceType: effectiveSource,
    expiry: effectiveExpiry,
    depoPrice: parseFloat(depoPrice) || (parseFloat(salePrice) * 1.2),
    salePrice: parseFloat(salePrice),
    alimSarti: alimSarti || '',
    komisyonOrani: parsedKom,
    ekDestekTl: parsedSupportTl,
    ekDestekAdet: parsedSupportTl > 0 ? (parseInt(ekDestekAdet, 10) || finalQty) : 0,
    baremler: Array.isArray(baremler) ? baremler : [],
    hedef: isOzel ? 1 : 0,
    hedefEczaneler: isOzel ? eczanelerList : [],
    hedefKotalar: (isOzel && quotaSum > 0) ? cleanKotalar : {},
    kullanilanKotalar: {},
    note: (note || '').trim(),
    discountRule: ruleText
      ? ((ruleText.startsWith('(') || ruleText.includes('Firma Desteği')) ? ruleText : `(${ruleText})`)
      : '',
    createdInNewPortal: true,
    date: new Date().toISOString().split('T')[0],
    createdAt: Date.now()
  };

  offers.unshift(newOffer);
  fs.writeFileSync(activeOffersPath, JSON.stringify(offers, null, 2), 'utf-8');

  // my_offers.json varsa oraya da ekle
  const myOffersPath = path.join(config.dataDir, 'my_offers.json');
  if (fs.existsSync(myOffersPath)) {
    try {
      const myOffers = JSON.parse(fs.readFileSync(myOffersPath, 'utf-8'));
      myOffers.unshift(newOffer);
      fs.writeFileSync(myOffersPath, JSON.stringify(myOffers, null, 2), 'utf-8');
    } catch (e) {}
  }

  return newOffer;
}

/**
 * Teklife Katıl / Alım Yap (Eczane Pazar Yerinden İlaç Alır)
 */
function joinOffer({ offerId, buyerPharmacy, quantity }) {
  if (!offerId || !buyerPharmacy || !quantity) {
    throw new Error('Teklif No, alıcı eczane ve adet zorunludur');
  }

  const offers = getActiveOffers();
  const offerIndex = offers.findIndex(o => String(o.id) === String(offerId));
  if (offerIndex === -1) {
    throw new Error('Teklif bulunamadı veya süresi dolmuş');
  }

  const offer = offers[offerIndex];
  const qty = parseInt(quantity, 10);
  const buyerNorm = normName(buyerPharmacy);

  if (qty <= 0) throw new Error('Geçersiz alım adedi');
  if (normName(offer.creatorPharmacy) === buyerNorm) {
    throw new Error('Kendi açtığınız tekliften alım yapamazsınız.');
  }

  let pendingQueue = [];
  if (fs.existsSync(pendingQueuePath)) {
    try {
      pendingQueue = JSON.parse(fs.readFileSync(pendingQueuePath, 'utf-8'));
    } catch (e) {
      pendingQueue = [];
    }
  }

  let isCommittedQuotaForBuyer = false;

  // Özel Teklif ve Eczane Bazlı Sabit Taahhüt Kota Kontrolü
  if (Number(offer.hedef) === 1 && Array.isArray(offer.hedefEczaneler) && offer.hedefEczaneler.length > 0) {
    const isAllowedBuyer = offer.hedefEczaneler.some(h => {
      const hName = typeof h === 'object' && h ? h.name : String(h);
      return normName(hName) === buyerNorm;
    });
    if (!isAllowedBuyer) {
      throw new Error('Bu teklif yalnızca belirlenen özel eczanelere açıktır.');
    }

    if (offer.hedefKotalar && typeof offer.hedefKotalar === 'object') {
      let allocatedQuota = 0;
      for (const [phKey, qVal] of Object.entries(offer.hedefKotalar)) {
        if (normName(phKey) === buyerNorm) {
          allocatedQuota = Math.max(0, parseInt(qVal, 10) || 0);
          break;
        }
      }
      if (allocatedQuota > 0) {
        isCommittedQuotaForBuyer = true;
        const activeTakenInQueue = pendingQueue.reduce((sum, tx) => {
          if (String(tx.teklifId) !== String(offer.id)) return sum;
          if (tx.durum === 'İptal Edildi' || tx.status === 'İptal Edildi') return sum;
          return normName(tx.buyer) === buyerNorm ? sum + (parseInt(tx.quantity, 10) || 0) : sum;
        }, 0);
        const remForBuyer = Math.max(0, allocatedQuota - activeTakenInQueue);
        if (remForBuyer <= 0) {
          throw new Error(`Bu özel teklifte eczaneniz için ayrılan kota (${allocatedQuota} kutu) tamamlanmıştır.`);
        }
        if (qty !== remForBuyer) {
          throw new Error(`Bu özel teklifte eczaneniz için taahhüt edilen sabit miktar ${remForBuyer} kutudur. Eksik veya fazla (${qty} kutu) alım yapılamaz.`);
        }
        if (!offer.kullanilanKotalar || typeof offer.kullanilanKotalar !== 'object') {
          offer.kullanilanKotalar = {};
        }
        offer.kullanilanKotalar[buyerNorm] = activeTakenInQueue + qty;
      }
    }
  }

  if (qty > offer.kalan) throw new Error(`Yetersiz stok! Bu teklifte en fazla ${offer.kalan} kutu alabilirsiniz.`);

  // 1. Teklifteki kalanı düşür, rez'i artır
  offer.kalan = Math.max(0, (offer.kalan || 0) - qty);
  offer.rez = (offer.rez || 0) + qty;
  offers[offerIndex] = offer;
  fs.writeFileSync(activeOffersPath, JSON.stringify(offers, null, 2), 'utf-8');

  // my_offers.json senkronizasyonu
  const myOffersPath = path.join(config.dataDir, 'my_offers.json');
  if (fs.existsSync(myOffersPath)) {
    try {
      const myOffers = JSON.parse(fs.readFileSync(myOffersPath, 'utf-8'));
      const mIdx = myOffers.findIndex(m => String(m.id) === String(offer.id));
      if (mIdx !== -1) {
        myOffers[mIdx] = { ...myOffers[mIdx], ...offer };
        fs.writeFileSync(myOffersPath, JSON.stringify(myOffers, null, 2), 'utf-8');
      }
    } catch (e) {}
  }

  // 2. Bekleyen Kuyruğa (pending_queue.json) Kargo Teslimat Kaydı Ekle
  const totalAmount = Math.round(qty * offer.salePrice * 100) / 100;

  const txKey = `${offer.id}_${buyerPharmacy}_${Date.now()}`;
  const nowStr = new Date().toISOString().split('T')[0];

  let daysLeft = '';
  if (offer.expiry && offer.expiry !== 'DEPODAN_YENI') {
    const expDate = new Date(offer.expiry);
    const diffTime = expDate - new Date();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
    if (diffDays > 0) daysLeft = `${diffDays} Gün`;
  } else if (offer.sourceType === 'depo' || offer.expiry === 'DEPODAN_YENI') {
    daysLeft = 'Depo Yeni Sevk';
  }

  const newTx = {
    id: String(Date.now()).slice(-6),
    key: txKey,
    teklifId: String(offer.id),
    buyer: buyerPharmacy.trim(),
    seller: offer.creatorPharmacy.trim(),
    productName: offer.product,
    quantity: qty,
    durum: 'Rezerve',
    status: 'Rezerve',
    unitPrice: offer.salePrice,
    salePrice: offer.salePrice,
    depoPrice: offer.depoPrice || (offer.salePrice * 1.25),
    barem: offer.discountRule || '',
    discountRule: offer.discountRule || '',
    sourceType: offer.sourceType || (offer.expiry === 'DEPODAN_YENI' ? 'depo' : 'stok'),
    expiry: offer.expiry || '',
    daysLeft: daysLeft || '400 Gün',
    amount: totalAmount,
    ...(isCommittedQuotaForBuyer ? { isCommittedQuota: true } : {}),
    date: nowStr,
    createdAt: Date.now()
  };

  pendingQueue.unshift(newTx);
  fs.writeFileSync(pendingQueuePath, JSON.stringify(pendingQueue, null, 2), 'utf-8');

  // 3. Canlı Bakiyeleri Anında Güncelle
  updateLiveBalancesForTransaction(buyerPharmacy, offer.creatorPharmacy, totalAmount, newTx);

  return {
    success: true,
    message: `${offer.product} ürününden ${qty} adet başarıyla alındı. Satıcı eczaneye iletildi.`,
    transaction: newTx,
    remainingKalan: offer.kalan
  };
}

function normName(name) {
  return String(name || '').replace(/\s*\(Admin\)\s*/i, '').trim().toLocaleLowerCase('tr-TR');
}

/**
 * Gönderim İşlemi: Kargo Gönder (Satıcı Tarafı - Tekli veya Toplu Gönderim Destekli)
 * Rezerve durumundan -> Gönderildi durumuna geçer
 */
function sendShipment({ transactionKey, transactionKeys, requestingPharmacy, isAdmin, itsBarcodes, itsBarcodesText, deliveryMethod, deliveryDetail, deliveryNote }) {
  const keysList = Array.isArray(transactionKeys) && transactionKeys.length > 0
    ? transactionKeys.map(k => String(k || '').trim()).filter(Boolean)
    : (transactionKey ? [String(transactionKey).trim()] : []);

  if (keysList.length === 0) {
    throw new Error('Gönderilecek işlem seçilmedi');
  }

  let pendingQueue = [];
  if (fs.existsSync(pendingQueuePath)) {
    try {
      pendingQueue = JSON.parse(fs.readFileSync(pendingQueuePath, 'utf-8'));
    } catch (e) {
      pendingQueue = [];
    }
  }

  const isSingle = keysList.length === 1 && !Array.isArray(transactionKeys);
  const nowIso = new Date().toISOString();
  const autoApproveTs = Date.now() + (3 * 24 * 60 * 60 * 1000);
  const shippedItems = [];

  for (const targetKey of keysList) {
    const tx = pendingQueue.find(t => t.key === targetKey || String(t.id) === String(targetKey));
    if (!tx) {
      if (isSingle) throw new Error('Gönderim kaydı bulunamadı');
      continue;
    }

    if (!isAdmin && normName(tx.seller) !== normName(requestingPharmacy)) {
      if (isSingle) throw new Error('Sadece gönderici eczane bu işlemi yapabilir');
      continue;
    }

    if (tx.durum !== 'Rezerve' && tx.status !== 'Rezerve') {
      if (isSingle) throw new Error('Sadece "Rezerve" durumundaki gönderimler kargolanabilir');
      continue;
    }

    tx.durum = 'Gönderildi';
    tx.status = 'Gönderildi';
    tx.shippedAt = nowIso;
    tx.autoApproveAt = autoApproveTs;

    if (deliveryMethod) tx.deliveryMethod = deliveryMethod;
    if (deliveryDetail !== undefined) tx.deliveryDetail = deliveryDetail;
    if (deliveryNote !== undefined) tx.deliveryNote = deliveryNote;

    // ITS karekodları yalnızca tekli gönderimde doğrudan gönderildiyse işle (toplu gönderimde her satırın mevcut ITS kaydı korunur)
    if (keysList.length === 1) {
      if (itsBarcodes !== undefined) {
        const rawArr = Array.isArray(itsBarcodes) ? itsBarcodes : [];
        const uniqueArr = Array.from(new Set(rawArr.map(s => String(s || '').trim()).filter(Boolean)));
        tx.itsBarcodes = uniqueArr;
        const detectedExpiry = extractExpiryFromItsBarcodes(uniqueArr);
        if (detectedExpiry) {
          tx.expiry = detectedExpiry;
          tx.expiryExtractedFromIts = true;
        }
      }
      if (itsBarcodesText !== undefined) {
        tx.itsBarcodesText = String(itsBarcodesText || '');
        tx.itsUpdatedAt = nowIso;
      }
    }

    shippedItems.push(tx);
  }

  if (shippedItems.length === 0) {
    throw new Error('Seçilen kayıtlar arasında gönderilebilecek "Rezerve" durumunda işlem bulunamadı');
  }

  fs.writeFileSync(pendingQueuePath, JSON.stringify(pendingQueue, null, 2), 'utf-8');

  if (fs.existsSync(activeOffersPath)) {
    try {
      const offers = JSON.parse(fs.readFileSync(activeOffersPath, 'utf-8'));
      let offersUpdated = false;
      for (const tx of shippedItems) {
        if (!tx.teklifId) continue;
        const offer = offers.find(o => String(o.id) === String(tx.teklifId));
        if (offer) {
          offer.rez = Math.max(0, (offer.rez || 0) - (tx.quantity || 0));
          offer.gond = (offer.gond || 0) + (tx.quantity || 0);
          offersUpdated = true;
        }
      }
      if (offersUpdated) {
        fs.writeFileSync(activeOffersPath, JSON.stringify(offers, null, 2), 'utf-8');
      }
    } catch (e) {}
  }

  const totalBoxes = shippedItems.reduce((sum, t) => sum + (Number(t.quantity) || 0), 0);
  return {
    success: true,
    count: shippedItems.length,
    totalBoxes,
    message: shippedItems.length > 1
      ? `${shippedItems.length} adet gönderim (toplam ${totalBoxes} kutu) başarıyla gönderildi olarak işaretlendi.`
      : 'Ürün başarıyla gönderildi olarak işaretlendi.'
  };
}

/**
 * Gönderim ITS Karekodlarını Kaydet (Notepad + Akıllı Sayaç + Mükerrer Kontrol + GS1 Miad Okuma)
 */
function saveShipmentItsBarcodes({ transactionKey, requestingPharmacy, isAdmin, itsBarcodes, itsBarcodesText }) {
  let pendingQueue = [];
  if (fs.existsSync(pendingQueuePath)) {
    try {
      pendingQueue = JSON.parse(fs.readFileSync(pendingQueuePath, 'utf-8'));
    } catch (e) {
      pendingQueue = [];
    }
  }

  const tx = pendingQueue.find(t => t.key === transactionKey || String(t.id) === String(transactionKey));
  if (!tx) throw new Error('Gönderim kaydı bulunamadı');

  if (!isAdmin && normName(tx.seller) !== normName(requestingPharmacy)) {
    throw new Error('Sadece gönderici eczane karekod kaydedebilir');
  }

  const rawLines = Array.isArray(itsBarcodes)
    ? itsBarcodes.map(s => String(s || '').trim()).filter(Boolean)
    : String(itsBarcodesText || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);

  const uniqueLines = [];
  const seenCodes = new Set();
  let duplicateCount = 0;
  for (const line of rawLines) {
    if (seenCodes.has(line)) {
      duplicateCount++;
    } else {
      seenCodes.add(line);
      uniqueLines.push(line);
    }
  }

  tx.itsBarcodes = uniqueLines;
  tx.itsBarcodesText = uniqueLines.join('\n');
  tx.itsUpdatedAt = new Date().toISOString();

  const detectedExpiry = extractExpiryFromItsBarcodes(uniqueLines);
  if (detectedExpiry) {
    tx.expiry = detectedExpiry;
    tx.expiryExtractedFromIts = true;
  }

  fs.writeFileSync(pendingQueuePath, JSON.stringify(pendingQueue, null, 2), 'utf-8');
  return { 
    success: true, 
    message: duplicateCount > 0
      ? `${uniqueLines.length} benzersiz ITS karekodu kaydedildi (${duplicateCount} mükerrer okuma otomatik temizlendi).`
      : 'ITS karekodları başarıyla kaydedildi.', 
    count: uniqueLines.length,
    expectedQuantity: tx.quantity || 0,
    duplicateCount,
    detectedExpiry: detectedExpiry || null,
    itsBarcodes: tx.itsBarcodes,
    itsBarcodesText: tx.itsBarcodesText
  };
}

/**
 * Alım İptal Et (Alıcı Tarafı)
 * Kural: Sadece henüz kargoya verilmemişse (Rezerve iken) iptal edebilir!
 */
function cancelPurchase({ transactionKey, requestingPharmacy, isAdmin }) {
  let pendingQueue = [];
  if (fs.existsSync(pendingQueuePath)) {
    try {
      pendingQueue = JSON.parse(fs.readFileSync(pendingQueuePath, 'utf-8'));
    } catch (e) {
      pendingQueue = [];
    }
  }

  const tx = pendingQueue.find(t => t.key === transactionKey || String(t.id) === String(transactionKey));
  if (!tx) throw new Error('Alım kaydı bulunamadı');

  if (!isAdmin && normName(tx.buyer) !== normName(requestingPharmacy)) {
    throw new Error('Sadece alıcı eczane bu alımı iptal edebilir');
  }

  if (tx.durum !== 'Rezerve' && tx.status !== 'Rezerve') {
    throw new Error('Bu alım kargoya verildiği veya tamamlandığı için iptal edilemez.');
  }

  // Taahhütlü özel kota alımları alıcı tarafından tek taraflı iptal edilemez (sadece satıcı veya admin iptal edebilir)
  if (!isAdmin) {
    let lockedByQuota = Boolean(tx.isCommittedQuota);
    if (!lockedByQuota && tx.teklifId && fs.existsSync(activeOffersPath)) {
      try {
        const offersCheck = JSON.parse(fs.readFileSync(activeOffersPath, 'utf-8'));
        const linkedOffer = offersCheck.find(o => String(o.id) === String(tx.teklifId));
        if (linkedOffer && Number(linkedOffer.hedef) === 1 && linkedOffer.hedefKotalar && typeof linkedOffer.hedefKotalar === 'object') {
          const bNorm = normName(tx.buyer);
          for (const [k, v] of Object.entries(linkedOffer.hedefKotalar)) {
            if (normName(k) === bNorm && (parseInt(v, 10) || 0) > 0) {
              lockedByQuota = true;
              break;
            }
          }
        }
      } catch (e) {}
    }
    if (lockedByQuota) {
      throw new Error('Bu alım taahhütlü özel teklif kapsamında yapıldığı için alıcı tarafından iptal edilemez. Zorunlu durumlarda yalnızca teklifi açan eczane veya yönetici iptal edebilir.');
    }
  }

  tx.durum = 'İptal Edildi';
  tx.status = 'İptal Edildi';
  fs.writeFileSync(pendingQueuePath, JSON.stringify(pendingQueue, null, 2), 'utf-8');

  if (tx.teklifId && fs.existsSync(activeOffersPath)) {
    try {
      const offers = JSON.parse(fs.readFileSync(activeOffersPath, 'utf-8'));
      const offer = offers.find(o => String(o.id) === String(tx.teklifId));
      if (offer) {
        offer.kalan = (offer.kalan || 0) + tx.quantity;
        offer.rez = Math.max(0, (offer.rez || 0) - tx.quantity);
        offer.iptal = (offer.iptal || 0) + tx.quantity;
        if (offer.kullanilanKotalar && typeof offer.kullanilanKotalar === 'object') {
          const bNorm = normName(tx.buyer);
          if (offer.kullanilanKotalar[bNorm] !== undefined) {
            offer.kullanilanKotalar[bNorm] = Math.max(0, (parseInt(offer.kullanilanKotalar[bNorm], 10) || 0) - tx.quantity);
          }
        }
        fs.writeFileSync(activeOffersPath, JSON.stringify(offers, null, 2), 'utf-8');
      }
    } catch (e) {}
  }

  return { success: true, message: 'Alım işlemi başarıyla iptal edildi ve ürün teklif stoğuna iade edildi.' };
}

/**
 * Gönderim İptal Et (Satıcı Tarafı)
 * Sadece Rezerve durumundayken iptal edebilir.
 */
function cancelShipment({ transactionKey, requestingPharmacy, isAdmin }) {
  let pendingQueue = [];
  if (fs.existsSync(pendingQueuePath)) {
    try {
      pendingQueue = JSON.parse(fs.readFileSync(pendingQueuePath, 'utf-8'));
    } catch (e) {
      pendingQueue = [];
    }
  }

  const tx = pendingQueue.find(t => t.key === transactionKey || String(t.id) === String(transactionKey));
  if (!tx) throw new Error('Gönderim kaydı bulunamadı');

  if (!isAdmin && normName(tx.seller) !== normName(requestingPharmacy)) {
    throw new Error('Sadece gönderici eczane bu işlemi yapabilir');
  }

  if (tx.durum !== 'Rezerve' && tx.status !== 'Rezerve') {
    throw new Error('Sadece henüz gönderilmemiş (Rezerve) kayıtlar iptal edilebilir');
  }

  tx.durum = 'İptal Edildi';
  tx.status = 'İptal Edildi';
  fs.writeFileSync(pendingQueuePath, JSON.stringify(pendingQueue, null, 2), 'utf-8');

  if (tx.teklifId && fs.existsSync(activeOffersPath)) {
    try {
      const offers = JSON.parse(fs.readFileSync(activeOffersPath, 'utf-8'));
      const offer = offers.find(o => String(o.id) === String(tx.teklifId));
      if (offer) {
        offer.kalan = (offer.kalan || 0) + tx.quantity;
        offer.rez = Math.max(0, (offer.rez || 0) - tx.quantity);
        offer.iptal = (offer.iptal || 0) + tx.quantity;
        if (offer.kullanilanKotalar && typeof offer.kullanilanKotalar === 'object') {
          const bNorm = normName(tx.buyer);
          if (offer.kullanilanKotalar[bNorm] !== undefined) {
            offer.kullanilanKotalar[bNorm] = Math.max(0, (parseInt(offer.kullanilanKotalar[bNorm], 10) || 0) - tx.quantity);
          }
        }
        fs.writeFileSync(activeOffersPath, JSON.stringify(offers, null, 2), 'utf-8');
      }
    } catch (e) {}
  }

  return { success: true, message: 'Gönderim iptal edildi ve ürün teklif stoğuna iade edildi.' };
}

/**
 * Teslimat Onaylama (Alıcı Tarafı -> Onaylandı/Tamamlandı)
 */
function confirmDelivery({ transactionKey, buyerPharmacy, isAdmin }) {
  let pendingQueue = [];
  if (fs.existsSync(pendingQueuePath)) {
    try {
      pendingQueue = JSON.parse(fs.readFileSync(pendingQueuePath, 'utf-8'));
    } catch (e) {
      pendingQueue = [];
    }
  }

  const tx = pendingQueue.find(t => t.key === transactionKey || String(t.id) === String(transactionKey));
  if (!tx) {
    throw new Error('Bekleyen teslimat kaydı bulunamadı');
  }

  if (!isAdmin && normName(tx.buyer) !== normName(buyerPharmacy)) {
    throw new Error('Sadece alıcı eczane teslimatı onaylayabilir');
  }

  // Durumu Tamamlandı yap (Kayıt tablodan silinmez, yeşil 'Tamamlandı' rozetiyle kalır)
  tx.durum = 'Tamamlandı';
  tx.status = 'Tamamlandı';
  tx.autoApproved = false;
  tx.approvalType = 'Alıcı Onayladı';
  tx.approvedAt = new Date().toISOString();

  // SADECE İŞLEM KESİNLEŞİNCE (Gönderildi + Alıcı Teslim Aldım Deyince) Ana Siteye Aktarım Tetiklenir
  syncFinalizedTransactionToMainSite(tx).then(syncInfo => {
    if (syncInfo && syncInfo.refCode) {
      tx.mainSiteSynced = Boolean(syncInfo.synced || syncInfo.demoPrepared);
      tx.mainSiteRefCode = syncInfo.refCode;
      if (syncInfo.effectiveExpiry && (!tx.expiry || tx.expiry === 'DEPODAN_YENI')) {
        tx.expiry = syncInfo.effectiveExpiry;
      }
      try {
        fs.writeFileSync(pendingQueuePath, JSON.stringify(pendingQueue, null, 2), 'utf-8');
      } catch (e) {}
    }
  }).catch(() => {});

  fs.writeFileSync(pendingQueuePath, JSON.stringify(pendingQueue, null, 2), 'utf-8');

  // Teklif varsa gond -> tam aktar
  if (tx.teklifId && fs.existsSync(activeOffersPath)) {
    try {
      const offers = JSON.parse(fs.readFileSync(activeOffersPath, 'utf-8'));
      const offer = offers.find(o => String(o.id) === String(tx.teklifId));
      if (offer) {
        offer.gond = Math.max(0, (offer.gond || 0) - tx.quantity);
        offer.tam = (offer.tam || 0) + tx.quantity;
        fs.writeFileSync(activeOffersPath, JSON.stringify(offers, null, 2), 'utf-8');
      }
    } catch (e) {}
  }

  return {
    success: true,
    message: `${tx.productName || 'Ürün'} teslimatı başarıyla onaylandı ve işlem tamamlandı.`,
    settledTransaction: tx
  };
}

/**
 * 3 Gün İçinde Alıcı Tarafından Onaylanmayan Gönderimleri Otomatik Olarak Onayla
 */
function checkAutoApprovePendingShipments() {
  if (!fs.existsSync(pendingQueuePath)) return;
  let changed = false;
  try {
    const queue = JSON.parse(fs.readFileSync(pendingQueuePath, 'utf-8'));
    const now = Date.now();
    const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;

    let offers = null;
    let offersChanged = false;

    queue.forEach(tx => {
      const isShipped = tx.durum === 'Gönderildi' || tx.status === 'Gönderildi';
      if (!isShipped) return;

      const shippedTime = tx.shippedAt ? new Date(tx.shippedAt).getTime() : (tx.createdAt || (tx.date ? new Date(tx.date).getTime() : 0));
      if (!shippedTime) return;

      if ((now - shippedTime) >= THREE_DAYS_MS) {
        tx.durum = 'Tamamlandı';
        tx.status = 'Tamamlandı';
        tx.autoApproved = true;
        tx.approvalType = 'Sistem Tarafından Onaylandı';
        tx.approvedAt = new Date().toISOString();
        changed = true;

        syncFinalizedTransactionToMainSite(tx).then(syncInfo => {
          if (syncInfo && syncInfo.refCode) {
            tx.mainSiteSynced = Boolean(syncInfo.synced || syncInfo.demoPrepared);
            tx.mainSiteRefCode = syncInfo.refCode;
          }
        }).catch(() => {});

        if (tx.teklifId) {
          if (!offers && fs.existsSync(activeOffersPath)) {
            try { offers = JSON.parse(fs.readFileSync(activeOffersPath, 'utf-8')); } catch (e) { offers = []; }
          }
          if (offers) {
            const offer = offers.find(o => String(o.id) === String(tx.teklifId));
            if (offer) {
              offer.gond = Math.max(0, (offer.gond || 0) - tx.quantity);
              offer.tam = (offer.tam || 0) + tx.quantity;
              offersChanged = true;
            }
          }
        }
      }
    });

    if (changed) {
      fs.writeFileSync(pendingQueuePath, JSON.stringify(queue, null, 2), 'utf-8');
      if (offersChanged && offers && offers.length > 0) {
        fs.writeFileSync(activeOffersPath, JSON.stringify(offers, null, 2), 'utf-8');
      }
    }
  } catch (err) {
    console.error('checkAutoApprovePendingShipments error:', err);
  }
}

// Periyodik kontrol başlat
setInterval(checkAutoApprovePendingShipments, 60000).unref();

/**
 * Eczanenin Alımlarını Getir (Aktif + Tüm Geçmiş Tarihsel Alımlar)
 */
function getPharmacyPurchases(pharmacyName) {
  checkAutoApprovePendingShipments();
  const pNorm = normName(pharmacyName);
  const isAll = pNorm === 'all' || pNorm === '';

  // 1. Pending Queue (Aktif / Bekleyen Alımlar: Rezerve, Gönderildi, Son Tamamlananlar)
  let pendingQueue = [];
  if (fs.existsSync(pendingQueuePath)) {
    try {
      pendingQueue = JSON.parse(fs.readFileSync(pendingQueuePath, 'utf-8'));
    } catch (e) {
      pendingQueue = [];
    }
  }

  const seenKeys = new Set();
  const purchases = [];

  pendingQueue.forEach(t => {
    if (!isAll && normName(t.buyer) !== pNorm) return;
    const key = t.key || t.id || `${t.teklifId}_${t.buyer}`;
    seenKeys.add(key);
    if (t.id) seenKeys.add(String(t.id));
    if (t.teklifId && t.buyer) seenKeys.add(`${t.teklifId}_${normName(t.buyer)}`);
    purchases.push(t);
  });

  // 2. Geçmiş Tamamlanmış Alımlar (Tarihsel Veri - 9.000+ işlem)
  if (fs.existsSync(historyPath)) {
    try {
      const ht = JSON.parse(fs.readFileSync(historyPath, 'utf-8'));
      const offersMap = getActiveOffersMap();

      ht.forEach(t => {
        if (!isAll && normName(t.buyer) !== pNorm) return;
        const tKey = t.id || `TX-${t.offerId}-${t.timestamp}`;
        if (seenKeys.has(tKey) || seenKeys.has(String(t.id)) || seenKeys.has(`${t.offerId}_${normName(t.buyer)}`)) return;

        const offer = offersMap[String(t.offerId)];
        const expiry = (offer && offer.expiry) ? offer.expiry : (t.expiry || '2028-12-31');
        const discountRule = (offer && offer.discountRule) ? offer.discountRule : (t.discountRule || '');

        purchases.push({
          key: t.id,
          id: t.id,
          teklifId: t.offerId || t.id,
          productName: t.product,
          product: t.product,
          barcode: t.barcode,
          quantity: t.quantity,
          durum: 'Tamamlandı',
          status: 'Tamamlandı',
          seller: t.seller,
          buyer: t.buyer,
          expiry: expiry,
          depoPrice: t.depoPrice || (offer && offer.depoPrice) || 0,
          salePrice: t.salePrice || (offer && offer.salePrice) || 0,
          unitPrice: t.salePrice || (offer && offer.salePrice) || 0,
          discountRule: discountRule,
          barem: discountRule,
          date: t.date,
          timestamp: t.timestamp || (t.date ? new Date(t.date).getTime() : 0),
          isApproved: true
        });
      });
    } catch (e) {
      console.error('Tarihsel alım verileri yüklenirken hata:', e);
    }
  }

  // 3. Sıralama: Rezerve -> Gönderildi -> Tamamlandı -> İptal Edildi, kendi içinde tarihe göre en yeniden eskiye
  const statusPriority = {
    'Rezerve': 1,
    'Gönderildi': 2,
    'Tamamlandı': 3,
    'İptal Edildi': 4
  };

  purchases.sort((a, b) => {
    const pA = statusPriority[a.durum || a.status] || 5;
    const pB = statusPriority[b.durum || b.status] || 5;
    if (pA !== pB) return pA - pB;
    const timeA = a.timestamp || (a.date ? new Date(a.date).getTime() : 0);
    const timeB = b.timestamp || (b.date ? new Date(b.date).getTime() : 0);
    return timeB - timeA;
  });

  return { purchases };
}

/**
 * Eczanenin Gönderimlerini Getir (Aktif + Tüm Geçmiş Tarihsel Gönderimler)
 */
function getPharmacyShipments(pharmacyName) {
  checkAutoApprovePendingShipments();
  const pNorm = normName(pharmacyName);
  const isAll = pNorm === 'all' || pNorm === '';

  // 1. Pending Queue (Aktif / Bekleyen Gönderimler: Rezerve, Gönderildi, Son Tamamlananlar)
  let pendingQueue = [];
  if (fs.existsSync(pendingQueuePath)) {
    try {
      pendingQueue = JSON.parse(fs.readFileSync(pendingQueuePath, 'utf-8'));
    } catch (e) {
      pendingQueue = [];
    }
  }

  const seenKeys = new Set();
  const shipments = [];

  pendingQueue.forEach(t => {
    if (!isAll && normName(t.seller) !== pNorm) return;
    const key = t.key || t.id || `${t.teklifId}_${t.buyer}`;
    seenKeys.add(key);
    if (t.id) seenKeys.add(String(t.id));
    if (t.teklifId && t.buyer) seenKeys.add(`${t.teklifId}_${normName(t.buyer)}`);
    shipments.push(t);
  });

  // 2. Geçmiş Tamamlanmış Gönderimler (Tarihsel Veri - 9.000+ işlem)
  if (fs.existsSync(historyPath)) {
    try {
      const ht = JSON.parse(fs.readFileSync(historyPath, 'utf-8'));
      const offersMap = getActiveOffersMap();

      ht.forEach(t => {
        if (!isAll && normName(t.seller) !== pNorm) return;
        const tKey = t.id || `TX-${t.offerId}-${t.timestamp}`;
        if (seenKeys.has(tKey) || seenKeys.has(String(t.id)) || seenKeys.has(`${t.offerId}_${normName(t.buyer)}`)) return;

        const offer = offersMap[String(t.offerId)];
        const expiry = (offer && offer.expiry) ? offer.expiry : (t.expiry || '2028-12-31');
        const discountRule = (offer && offer.discountRule) ? offer.discountRule : (t.discountRule || '');

        shipments.push({
          key: t.id,
          id: t.id,
          teklifId: t.offerId || t.id,
          productName: t.product,
          product: t.product,
          barcode: t.barcode,
          quantity: t.quantity,
          durum: 'Tamamlandı',
          status: 'Tamamlandı',
          katilan: t.buyer,
          buyer: t.buyer,
          seller: t.seller,
          expiry: expiry,
          depoPrice: t.depoPrice || (offer && offer.depoPrice) || 0,
          salePrice: t.salePrice || (offer && offer.salePrice) || 0,
          unitPrice: t.salePrice || (offer && offer.salePrice) || 0,
          discountRule: discountRule,
          barem: discountRule,
          date: t.date,
          timestamp: t.timestamp || (t.date ? new Date(t.date).getTime() : 0),
          isApproved: true
        });
      });
    } catch (e) {
      console.error('Tarihsel gönderim verileri yüklenirken hata:', e);
    }
  }

  // 3. Sıralama: Rezerve -> Gönderildi -> Tamamlandı -> İptal Edildi, kendi içinde tarihe göre en yeniden eskiye
  const statusPriority = {
    'Rezerve': 1,
    'Gönderildi': 2,
    'Tamamlandı': 3,
    'İptal Edildi': 4
  };

  shipments.sort((a, b) => {
    const pA = statusPriority[a.durum || a.status] || 5;
    const pB = statusPriority[b.durum || b.status] || 5;
    if (pA !== pB) return pA - pB;
    const timeA = a.timestamp || (a.date ? new Date(a.date).getTime() : 0);
    const timeB = b.timestamp || (b.date ? new Date(b.date).getTime() : 0);
    return timeB - timeA;
  });

  return { shipments };
}

/**
 * Eczanenin Gelen & Giden Paketlerini Getir
 */
function getPharmacyDeliveries(pharmacyName) {
  checkAutoApprovePendingShipments();
  let pendingQueue = [];
  if (fs.existsSync(pendingQueuePath)) {
    try {
      pendingQueue = JSON.parse(fs.readFileSync(pendingQueuePath, 'utf-8'));
    } catch (e) {
      pendingQueue = [];
    }
  }

  const pNorm = normName(pharmacyName);

  const incoming = pendingQueue.filter(t => normName(t.buyer) === pNorm);
  const outgoing = pendingQueue.filter(t => normName(t.seller) === pNorm);

  return {
    incoming,
    outgoing
  };
}

/**
 * Canlı bakiyeleri anlık olarak günceller
 */
function updateLiveBalancesForTransaction(buyer, seller, amount, tx) {
  if (!fs.existsSync(balancesPath)) return;
  try {
    const data = JSON.parse(fs.readFileSync(balancesPath, 'utf-8'));
    if (!data.pharmacies) return;

    let buyerP = data.pharmacies.find(p => p.name.toLowerCase() === buyer.toLowerCase());
    let sellerP = data.pharmacies.find(p => p.name.toLowerCase() === seller.toLowerCase());

    if (buyerP) {
      buyerP.pendingPayable = Math.round(((buyerP.pendingPayable || 0) + amount) * 100) / 100;
      buyerP.liveBalance = Math.round((buyerP.officialBalance + buyerP.pendingReceivable - buyerP.pendingPayable) * 100) / 100;
      buyerP.payableDetails = buyerP.payableDetails || [];
      buyerP.payableDetails.unshift({
        teklifId: tx.teklifId,
        seller: tx.seller,
        productName: tx.productName,
        quantity: tx.quantity,
        amount: tx.amount,
        date: tx.date
      });
    }

    if (sellerP) {
      sellerP.pendingReceivable = Math.round(((sellerP.pendingReceivable || 0) + amount) * 100) / 100;
      sellerP.liveBalance = Math.round((sellerP.officialBalance + sellerP.pendingReceivable - sellerP.pendingPayable) * 100) / 100;
      sellerP.receivableDetails = sellerP.receivableDetails || [];
      sellerP.receivableDetails.unshift({
        teklifId: tx.teklifId,
        buyer: tx.buyer,
        productName: tx.productName,
        quantity: tx.quantity,
        amount: tx.amount,
        date: tx.date
      });
    }

    // Genel toplamları güncelle
    data.totalVolumeInFlight = Math.round(((data.totalVolumeInFlight || 0) + amount) * 100) / 100;
    data.lastCalculated = new Date().toISOString();

    fs.writeFileSync(balancesPath, JSON.stringify(data, null, 2), 'utf-8');
  } catch (e) {
    console.error('Bakiye güncelleme hatası:', e);
  }
}

/**
 * Teslimat onaylandığında resmi bakiyeyi kalıcı aktarır
 */
function settleOfficialBalances(buyer, seller, amount) {
  if (!fs.existsSync(balancesPath)) return;
  try {
    const data = JSON.parse(fs.readFileSync(balancesPath, 'utf-8'));
    if (!data.pharmacies) return;

    let buyerP = data.pharmacies.find(p => p.name.toLowerCase() === buyer.toLowerCase());
    let sellerP = data.pharmacies.find(p => p.name.toLowerCase() === seller.toLowerCase());

    if (buyerP) {
      buyerP.officialBalance = Math.round(((buyerP.officialBalance || 0) - amount) * 100) / 100;
      buyerP.pendingPayable = Math.max(0, Math.round(((buyerP.pendingPayable || 0) - amount) * 100) / 100);
      buyerP.liveBalance = Math.round((buyerP.officialBalance + buyerP.pendingReceivable - buyerP.pendingPayable) * 100) / 100;
    }

    if (sellerP) {
      sellerP.officialBalance = Math.round(((sellerP.officialBalance || 0) + amount) * 100) / 100;
      sellerP.pendingReceivable = Math.max(0, Math.round(((sellerP.pendingReceivable || 0) - amount) * 100) / 100);
      sellerP.liveBalance = Math.round((sellerP.officialBalance + sellerP.pendingReceivable - sellerP.pendingPayable) * 100) / 100;
    }

    data.totalVolumeInFlight = Math.max(0, Math.round(((data.totalVolumeInFlight || 0) - amount) * 100) / 100);
    data.lastCalculated = new Date().toISOString();

    fs.writeFileSync(balancesPath, JSON.stringify(data, null, 2), 'utf-8');
  } catch (e) {
    console.error('Resmi bakiye mahsuplaşma hatası:', e);
  }
}

/**
 * Teklifi Başka Bir Eczaneye Yönlendir
 * Kural: Teklife henüz hiçbir eczane katılmamış olmalıdır (rez === 0, tam === 0, queue'da katılım yok)!
 */
function redirectOffer({ offerId, requestingPharmacy, isAdmin, targetPharmacy }) {
  if (!offerId || !targetPharmacy) {
    throw new Error('Teklif No ve Yönlendirilecek Eczane zorunludur.');
  }

  const offers = getActiveOffers();
  const offerIndex = offers.findIndex(o => String(o.id) === String(offerId));
  if (offerIndex === -1) {
    throw new Error('Teklif bulunamadı.');
  }

  const offer = offers[offerIndex];

  // Yetki kontrolü (kendi teklifi mi veya admin mi?)
  const isOwner = (offer.creatorPharmacy || '').toLowerCase() === (requestingPharmacy || '').toLowerCase();
  if (!isOwner && !isAdmin) {
    throw new Error('Yalnızca kendi açtığınız teklifi yönlendirebilirsiniz.');
  }

  // Kural kontrolü: Henüz teklife katılım yapılmamış olmalı!
  if ((offer.rez && offer.rez > 0) || (offer.tam && offer.tam > 0) || (offer.gond && offer.gond > 0)) {
    throw new Error('Bu teklife başka bir eczane katılım yaptığı için yönlendirilemez.');
  }

  if (offer.acilan && offer.kalan < offer.acilan) {
    throw new Error('Bu teklife başka bir eczane katılım yaptığı için yönlendirilemez.');
  }

  const pendingQueuePath = path.join(config.dataDir, 'pending_queue.json');
  if (fs.existsSync(pendingQueuePath)) {
    try {
      const queue = JSON.parse(fs.readFileSync(pendingQueuePath, 'utf8'));
      const hasJoined = queue.some(q => String(q.teklifId) === String(offerId));
      if (hasJoined) {
        throw new Error('Bu teklife başka bir eczane katılım yaptığı için yönlendirilemez.');
      }
    } catch (e) {
      if (e.message.includes('katılım')) throw e;
    }
  }

  const oldCreator = offer.creatorPharmacy;
  offer.creatorPharmacy = targetPharmacy.trim();
  offers[offerIndex] = offer;

  fs.writeFileSync(activeOffersPath, JSON.stringify(offers, null, 2), 'utf-8');

  return {
    success: true,
    message: `Teklif #${offerId} başarıyla ${targetPharmacy} eczanesine yönlendirildi.`,
    offer
  };
}

/**
 * Teklifi Sonlandır (Pasif yap, kalanı 0 yap)
 */
function terminateOffer({ offerId, requestingPharmacy, isAdmin }) {
  if (!offerId) throw new Error('Teklif No zorunludur.');

  const offers = getActiveOffers();
  const offerIndex = offers.findIndex(o => String(o.id) === String(offerId));
  if (offerIndex === -1) {
    throw new Error('Teklif bulunamadı.');
  }

  const offer = offers[offerIndex];
  const isOwner = (offer.creatorPharmacy || '').toLowerCase() === (requestingPharmacy || '').toLowerCase();
  if (!isOwner && !isAdmin) {
    throw new Error('Yalnızca kendi açtığınız teklifi sonlandırabilirsiniz.');
  }

  offer.durum = 'PASİF';
  offer.kalan = 0;
  offers[offerIndex] = offer;

  fs.writeFileSync(activeOffersPath, JSON.stringify(offers, null, 2), 'utf-8');

  return {
    success: true,
    message: `Teklif #${offerId} başarıyla sonlandırıldı.`
  };
}

/**
 * Orantısal Tamamlama (Proportional Scaling)
 * 100 kutu hedeflendi, 80 kutu talep geldiyse alanların taleplerini hedefe göre orantısal yükseltir.
 */
function scaleOfferProportionally({ offerId, targetQuantity, requestingPharmacy, isAdmin }) {
  const offers = getActiveOffers();
  const offerIndex = offers.findIndex(o => String(o.id) === String(offerId));
  if (offerIndex === -1) throw new Error('Teklif bulunamadı.');

  const offer = offers[offerIndex];
  const isOwner = normName(offer.creatorPharmacy) === normName(requestingPharmacy);
  if (!isOwner && !isAdmin) {
    throw new Error('Yalnızca teklif sahibi bu teklifi orantısal tamamlayabilir.');
  }

  let pendingQueue = [];
  if (fs.existsSync(pendingQueuePath)) {
    try {
      pendingQueue = JSON.parse(fs.readFileSync(pendingQueuePath, 'utf-8'));
    } catch (e) {
      pendingQueue = [];
    }
  }

  const activeTxs = pendingQueue.filter(t => 
    String(t.teklifId) === String(offerId) && 
    t.status !== 'İptal Edildi' && 
    t.durum !== 'İptal Edildi'
  );

  const totalReserved = activeTxs.reduce((sum, t) => sum + (parseInt(t.quantity, 10) || 0), 0);
  if (totalReserved <= 0) {
    throw new Error('Henüz bu teklife katılan eczane bulunmuyor. Orantısal tamamlama yapılamaz.');
  }

  const target = parseInt(targetQuantity, 10) || parseInt(offer.targetQuantity, 10) || (totalReserved + (parseInt(offer.kalan, 10) || 0));
  if (totalReserved >= target) {
    throw new Error(`Teklif zaten hedeflenen ${target} kutu seviyesine ulaşmış.`);
  }

  const scalingRatio = target / totalReserved;
  let allocatedSum = 0;
  const scaledBreakdown = [];

  activeTxs.forEach((tx, idx) => {
    let newQty;
    if (idx === activeTxs.length - 1) {
      // Son eczanede küsurat farkını tam eşitle
      newQty = target - allocatedSum;
    } else {
      newQty = Math.round(tx.quantity * scalingRatio);
      allocatedSum += newQty;
    }
    const diffQty = newQty - tx.quantity;
    const oldQty = tx.quantity;
    const oldAmount = tx.amount;
    const newAmount = Math.round(newQty * tx.salePrice * 100) / 100;
    const diffAmount = newAmount - oldAmount;

    tx.quantity = newQty;
    tx.amount = newAmount;
    tx.isProportionallyScaled = true;
    tx.proportionalNote = `Orantısal tamamlama: ${oldQty} kutudan ${newQty} kutuya yükseltildi.`;

    // Canlı bakiye farkını yansıt
    updateLiveBalancesForTransaction(tx.buyer, offer.creatorPharmacy, diffAmount, tx);

    scaledBreakdown.push({
      pharmacy: tx.buyer,
      oldQuantity: oldQty,
      newQuantity: newQty,
      diffQuantity: diffQty,
      newAmount: newAmount
    });
  });

  offer.kalan = 0;
  offer.rez = target;
  offer.isProportionallyScaled = true;
  offer.scaledAt = new Date().toISOString();
  offers[offerIndex] = offer;

  fs.writeFileSync(activeOffersPath, JSON.stringify(offers, null, 2), 'utf-8');
  fs.writeFileSync(pendingQueuePath, JSON.stringify(pendingQueue, null, 2), 'utf-8');

  recordSyncAudit({
    action: 'PROPORTIONAL_SCALE',
    offerId: offer.id,
    pharmacyName: offer.creatorPharmacy,
    details: `${offer.product} için ${totalReserved} kutuluk talep orantısal olarak ${target} kutuya tamamlandı. Katılımcılara paylaştırıldı.`,
    status: 'SUCCESS'
  });

  return {
    success: true,
    message: `${offer.product} teklifi ${totalReserved} kutudan hedeflenen ${target} kutuya orantısal olarak başarıyla yükseltildi.`,
    target,
    totalReserved,
    scaledBreakdown
  };
}

/**
 * Barem Fark Fişi Oluştur (MF Difference Settlement)
 * Hedeflenen barem (ör. 1000 kutu 10+2) dolmayıp alt baremde (ör. 300 kutu 10+1) kaldıysa aradaki birim maliyet farkını yansıtır.
 */
function settleOfferBaremDifference({ offerId, unitDifference, actualBarem, requestingPharmacy, isAdmin }) {
  const offers = getActiveOffers();
  const offerIndex = offers.findIndex(o => String(o.id) === String(offerId));
  if (offerIndex === -1) throw new Error('Teklif bulunamadı.');

  const offer = offers[offerIndex];
  const isOwner = normName(offer.creatorPharmacy) === normName(requestingPharmacy);
  if (!isOwner && !isAdmin) {
    throw new Error('Yalnızca teklif sahibi bu teklif için barem farkı fişi oluşturabilir.');
  }

  const unitDiff = parseFloat(unitDifference);
  if (!unitDiff || unitDiff <= 0) {
    throw new Error('Geçerli bir kutu başı barem fark tutarı belirtilmelidir (örn: 9.00 TL).');
  }

  let pendingQueue = [];
  if (fs.existsSync(pendingQueuePath)) {
    try {
      pendingQueue = JSON.parse(fs.readFileSync(pendingQueuePath, 'utf-8'));
    } catch (e) {
      pendingQueue = [];
    }
  }

  // Bu teklife ait iptal edilmemiş katılımlar
  const activeTxs = pendingQueue.filter(t => 
    String(t.teklifId) === String(offerId) && 
    t.status !== 'İptal Edildi' && 
    t.durum !== 'İptal Edildi'
  );

  if (activeTxs.length === 0) {
    throw new Error('Bu teklif için henüz sevk edilen veya rezerve edilen katılım bulunmamaktadır.');
  }

  // Eczane bazında toplam adetleri topla
  const buyerTotals = {};
  activeTxs.forEach(t => {
    const b = t.buyer;
    buyerTotals[b] = (buyerTotals[b] || 0) + (parseInt(t.quantity, 10) || 0);
  });

  const adjustments = [];
  const nowStr = new Date().toISOString().split('T')[0];

  for (const [buyerPharmacy, totalQty] of Object.entries(buyerTotals)) {
    const diffTotalAmount = Math.round(totalQty * unitDiff * 100) / 100;
    const diffKey = `diff_${offer.id}_${buyerPharmacy.replace(/[^a-zA-Z0-9]/g, '')}_${Date.now()}`;

    const diffTx = {
      id: String(Date.now()).slice(-6) + Math.floor(Math.random() * 10),
      key: diffKey,
      teklifId: `diff_${offer.id}`,
      refOfferId: String(offer.id),
      buyer: buyerPharmacy.trim(),
      seller: offer.creatorPharmacy.trim(),
      productName: `${offer.product} - MF Barem Düzeltme Farkı (Ref Teklif: #${offer.id})`,
      quantity: totalQty,
      unitPrice: unitDiff,
      salePrice: unitDiff,
      depoPrice: unitDiff,
      amount: diffTotalAmount,
      durum: 'Tamamlandı',
      status: 'Tamamlandı',
      isBaremAdjustment: true,
      actualBarem: actualBarem || '10+1 Barem Düzeltmesi',
      deliveryMethod: 'Cari Mahsuplaşma',
      deliveryNote: `Hedeflenen barem dolmadığı için kutu başı ${unitDiff.toFixed(2)} TL barem farkı resmi olarak yansıtıldı.`,
      date: nowStr,
      createdAt: Date.now()
    };

    pendingQueue.unshift(diffTx);
    // Canlı bakiye farkını yansıt (Alıcı borçlanır, Teklif sahibi alacaklanır)
    updateLiveBalancesForTransaction(buyerPharmacy, offer.creatorPharmacy, diffTotalAmount, diffTx);

    adjustments.push({
      buyer: buyerPharmacy,
      totalQuantity: totalQty,
      unitDifference: unitDiff,
      diffAmount: diffTotalAmount,
      productName: diffTx.productName
    });

    recordSyncAudit({
      action: 'BAREM_DIFF_SETTLEMENT',
      offerId: offer.id,
      pharmacyName: offer.creatorPharmacy,
      targetPharmacy: buyerPharmacy,
      details: `${buyerPharmacy} için ${totalQty} kutu x ${unitDiff.toFixed(2)} TL = ${diffTotalAmount.toFixed(2)} TL MF Barem Farkı ana siteye ve cariye yansıtıldı.`,
      status: 'SUCCESS',
      refCode: `DIFF-${offer.id}-${diffTx.id}`
    });
  }

  offer.baremDiffSettled = true;
  offer.baremDiffAmount = unitDiff;
  offer.baremDiffAt = new Date().toISOString();
  offers[offerIndex] = offer;

  fs.writeFileSync(activeOffersPath, JSON.stringify(offers, null, 2), 'utf-8');
  fs.writeFileSync(pendingQueuePath, JSON.stringify(pendingQueue, null, 2), 'utf-8');

  return {
    success: true,
    message: `${offer.product} için toplam ${adjustments.length} eczaneye kutu başı ${unitDiff.toFixed(2)} TL barem fark fişi başarıyla işlendi ve ana site senkronizasyonuna eklendi.`,
    adjustments
  };
}

const DEFAULT_SAMSUN_DISTRICTS = {
  'soğuksu eczanesi': 'Canik',
  'yörükler eczanesi': '19 Mayıs',
  'turgut eczanesi': 'Canik',
  'gökdelen kule eczanesi': 'Atakum',
  'cankor eczanesi': 'Atakum',
  'hülya eczanesi': 'Terme',
  'terme gümüş eczanesi': 'Terme',
  'akalın eczanesi': 'Terme',
  'dereköy muşta': 'İlkadım',
  'annelerparkı eczanesi': 'İlkadım',
  'ağabali eczanesi': 'İlkadım',
  'simge eczanesi': 'Atakum',
  'duruşehir eczanesi': 'İlkadım',
  'uysal eczanesi': 'İlkadım',
  'duygu eczanesi': 'İlkadım',
  'sahil eczanesi': 'Atakum',
  'hasköy malkoç eczanesi': 'Canik',
  'erturan eczanesi': 'İlkadım',
  'çatalçam eczanesi': 'Atakum',
  'malkoçoğlu eczanesi': 'Canik',
  'terme eczanesi': 'Terme',
  'araştırma eczanesi': 'İlkadım',
  'güney eczanesi': 'Canik',
  'yeni yaşam eczanesi': 'İlkadım',
  'benek eczanesi': 'İlkadım',
  'dokuz eylül eczanesi': 'İlkadım',
  'sevgi eczanesi': 'İlkadım',
  'yeni ayvacık eczanesi': 'Ayvacık',
  'vural eczanesi/tekkeköy': 'Tekkeköy',
  'kavak eczanesi': 'Kavak'
};

function buildPharmacyDistrictMap() {
  const map = { ...DEFAULT_SAMSUN_DISTRICTS };
  for (const fname of ['official_members.json', 'eczanetakas_pharmacies.json', 'users.json']) {
    const fpath = path.join(config.dataDir, fname);
    if (!fs.existsSync(fpath)) continue;
    try {
      const raw = JSON.parse(fs.readFileSync(fpath, 'utf-8'));
      const arr = Array.isArray(raw) ? raw : (raw.members || raw.pharmacies || []);
      arr.forEach(item => {
        if (!item) return;
        const nm = normName(item.name || item.pharmacyName || '');
        const dist = String(item.district || item.ilce || item.bolge || '').trim();
        if (nm && dist) map[nm] = dist;
      });
    } catch (e) {}
  }
  return map;
}

/**
 * 🚚 Ticari Sır Korumalı Depo Sevk / Taşıma Listesi
 * Yalnızca Eczane Adı, Bölgesi (İlçesi) ve Sevk Edilecek Kutu Adedini döner.
 * Fiyat, MF (barem), iskonto ve TL tutarları KESİNLİKLE yer almaz.
 */
function getOfferDepotDispatchList({ offerId, requestingPharmacy, isAdmin }) {
  if (!offerId) throw new Error('Teklif No (offerId) zorunludur.');

  const allOffers = getActiveOffers();
  let offer = allOffers.find(o => String(o.id) === String(offerId));

  if (!offer) {
    const myOffersFile = path.join(config.dataDir, 'my_offers.json');
    if (fs.existsSync(myOffersFile)) {
      try {
        const legacy = JSON.parse(fs.readFileSync(myOffersFile, 'utf-8'));
        offer = legacy.find(o => String(o.id) === String(offerId));
      } catch (e) {}
    }
  }

  if (!offer) throw new Error('Teklif bulunamadı.');

  const sellerClean = String(offer.creatorPharmacy || '').replace(/\s*\(Admin\)\s*/i, '').trim();
  if (!isAdmin && normName(sellerClean) !== normName(requestingPharmacy)) {
    throw new Error('Yalnızca teklifi açan eczane veya yönetici depo sevk listesini görüntüleyebilir.');
  }

  const districtMap = buildPharmacyDistrictMap();
  const groupedByBuyer = new Map();

  const addRecipientQty = (buyerRaw, qtyRaw) => {
    const cleanBuyer = String(buyerRaw || '').replace(/\s*\(Admin\)\s*/i, '').trim();
    const q = parseInt(qtyRaw, 10) || 0;
    if (!cleanBuyer || q <= 0) return;
    const bNorm = normName(cleanBuyer);
    const existing = groupedByBuyer.get(bNorm);
    if (existing) {
      existing.quantity += q;
    } else {
      groupedByBuyer.set(bNorm, {
        pharmacyName: cleanBuyer,
        district: districtMap[bNorm] || 'Merkez',
        quantity: q
      });
    }
  };

  let foundInPending = false;
  if (fs.existsSync(pendingQueuePath)) {
    try {
      const pq = JSON.parse(fs.readFileSync(pendingQueuePath, 'utf-8'));
      pq.forEach(tx => {
        if (String(tx.teklifId) !== String(offerId)) return;
        if (tx.isBaremAdjustment) return;
        const st = tx.durum || tx.status || '';
        if (st === 'İptal Edildi') return;
        foundInPending = true;
        addRecipientQty(tx.buyer, tx.quantity);
      });
    } catch (e) {}
  }

  if (!foundInPending) {
    const liveShipPath = path.join(config.dataDir, 'live_true_shipments.json');
    if (fs.existsSync(liveShipPath)) {
      try {
        const ls = JSON.parse(fs.readFileSync(liveShipPath, 'utf-8'));
        ls.forEach(s => {
          if (String(s.teklifId) !== String(offerId)) return;
          if (String(s.durum || '').includes('İptal')) return;
          addRecipientQty(s.katilan || s.buyer, s.adet || s.quantity);
        });
      } catch (e) {}
    }
    if (groupedByBuyer.size === 0 && fs.existsSync(historyPath)) {
      try {
        const ht = JSON.parse(fs.readFileSync(historyPath, 'utf-8'));
        ht.forEach(t => {
          if (String(t.offerId || t.teklifId) !== String(offerId)) return;
          addRecipientQty(t.buyer, t.quantity);
        });
      } catch (e) {}
    }
  }

  const items = Array.from(groupedByBuyer.values()).sort((a, b) => {
    const dCmp = String(a.district).localeCompare(String(b.district), 'tr-TR');
    if (dCmp !== 0) return dCmp;
    return String(a.pharmacyName).localeCompare(String(b.pharmacyName), 'tr-TR');
  });

  const totalBoxes = items.reduce((sum, it) => sum + it.quantity, 0);

  return {
    success: true,
    offerId: String(offer.id),
    product: String(offer.product || '').trim(),
    sellerPharmacy: sellerClean,
    sellerDistrict: districtMap[normName(sellerClean)] || '',
    date: offer.date || new Date().toISOString().split('T')[0],
    pharmacyCount: items.length,
    totalBoxes,
    items
  };
}

module.exports = {
  getActiveOffers,
  createOffer,
  joinOffer,
  confirmDelivery,
  getPharmacyDeliveries,
  getPharmacyPurchases,
  getPharmacyShipments,
  sendShipment,
  cancelPurchase,
  cancelShipment,
  redirectOffer,
  terminateOffer,
  saveShipmentItsBarcodes,
  scaleOfferProportionally,
  settleOfferBaremDifference,
  getOfferDepotDispatchList
};

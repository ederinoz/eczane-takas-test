const fs = require('fs');
const path = require('path');
const config = require('./config');

const pendingQueuePath = path.join(config.dataDir, 'pending_queue.json');

/**
 * Eczane Takas Gerçek / Canlı Bakiye Hesaplama Motoru
 * - Hafızalı / Durum Takipli (State-managed)
 * - Çift Taraflı İşlem Yakalama: 'Teklife Katıldı' (Rezerve) & 'Alım Gönderildi' (Gönderildi)
 * - Doğrudan /gonderimler/ ve /alimlarim/ Entegrasyonu
 * - Sıfır Toplamlı Takas Havuzu (Zero-Sum Clearinghouse)
 */

function calculateBalances(
  officialBalances = [],
  offers = [],
  logRecords = [],
  daysLimit = 30,
  directShipments = [],
  directPurchases = []
) {
  const pharmacyMap = new Map();

  // 1. Resmi Grup Bakiyesi (SADECE TOPLAM BAKİYE SÜTUNU BAZ ALINIR)
  for (const item of officialBalances) {
    const name = (item.pharmacyName || item.name || '').trim();
    if (!name) continue;

    pharmacyMap.set(name, {
      name,
      gln: item.gln || '',
      officialBalance: parseFloat(item.toplamBakiye !== undefined ? item.toplamBakiye : item.balance) || 0,
      pendingReceivable: 0, // Bekleyen Alacak (+)
      pendingPayable: 0,    // Bekleyen Borç (-)
      receivableDetails: [],
      payableDetails: []
    });
  }

  // 2. Teklif Haritası Oluştur (Teklif ID -> Satış Fiyatı, Ürün, Açan)
  const offersMap = new Map();

  // Disk üzerindeki active_offers.json dosyasını da yükle (tüm teklif kataloğu ve fiyatları)
  const activeOffersPath = path.join(config.dataDir, 'active_offers.json');
  if (fs.existsSync(activeOffersPath)) {
    try {
      const diskOffers = JSON.parse(fs.readFileSync(activeOffersPath, 'utf-8'));
      for (const o of diskOffers) {
        const id = String(o.id || '').trim();
        if (id) {
          offersMap.set(id, {
            id,
            creator: (o.creatorPharmacy || o.creator || '').trim(),
            productName: o.product || o.title || o.productName || `Teklif #${id}`,
            unitPrice: parseFloat(o.salePrice !== undefined ? o.salePrice : o.unitPrice) || 0,
            kalan: parseInt(o.kalan || '0', 10),
            date: o.date || ''
          });
        }
      }
    } catch (e) {}
  }

  // Fonksiyona parametre gelen teklifleri de üzerine ekle
  for (const o of offers) {
    const id = String(o.id || '').trim();
    if (id) {
      const price = parseFloat(o.unitPrice !== undefined ? o.unitPrice : o.salePrice) || 0;
      const prev = offersMap.get(id);
      offersMap.set(id, {
        id,
        creator: (o.creatorPharmacy || o.creator || prev?.creator || '').trim(),
        productName: o.product || o.title || o.productName || prev?.productName || `Teklif #${id}`,
        unitPrice: price > 0 ? price : (prev?.unitPrice || 0),
        kalan: parseInt(o.kalan || '0', 10),
        date: o.date || prev?.date || ''
      });
    }
  }

  // 3. Hafızadaki Askıdaki İşlemleri Yükle
  let pendingQueue = new Map();
  if (fs.existsSync(pendingQueuePath)) {
    try {
      const rawQueue = JSON.parse(fs.readFileSync(pendingQueuePath, 'utf-8'));
      for (const item of rawQueue) {
        pendingQueue.set(item.key, item);
      }
    } catch (e) {
      pendingQueue = new Map();
    }
  }

  // 4. Log Kayıtlarını İşle
  const approvedKeys = new Set();

  for (const log of logRecords) {
    const islem = (log.yapilanIslem || '').toLowerCase();
    const teklifId = String(log.teklifId || '').trim();
    const islemYapan = (log.islemYapan || log.pharmacyName || '').trim();
    const muhatap = (log.muhatap || log.seller || '').trim();
    const dateStr = log.tarih || '';

    let logTime = 0;
    if (dateStr) {
      const parsed = Date.parse(dateStr.replace(' ', 'T'));
      if (!isNaN(parsed)) logTime = parsed;
    }

    if (islem.includes('onaylandı')) {
      // Teslimat onaylandı -> Alıcı onayladı, satıcı teslim etti
      // İki yönlü anahtar silinir
      const keyBuyer = `${teklifId}_${islemYapan}`;
      const keySeller = `${teklifId}_${muhatap}`;
      approvedKeys.add(keyBuyer);
      approvedKeys.add(keySeller);
      pendingQueue.delete(keyBuyer);
      pendingQueue.delete(keySeller);

    } else if (islem.includes('iptal')) {
      // İptal edilen işlem
      const key1 = `${teklifId}_${islemYapan}`;
      const key2 = `${teklifId}_${muhatap}`;
      approvedKeys.add(key1);
      approvedKeys.add(key2);
      pendingQueue.delete(key1);
      pendingQueue.delete(key2);

    } else if (islem.includes('gönderildi')) {
      // Satıcı gönderimi yaptı ("Alım Gönderildi")
      // islemYapan: Satıcı (Soğuksu vb.)
      // muhatap: Alıcı (Kavak, Erturan vb.)
      const buyer = muhatap;
      const seller = islemYapan;
      const key = `${teklifId}_${buyer}`;

      if (!approvedKeys.has(key)) {
        const offer = offersMap.get(teklifId);
        let unitPrice = offer ? offer.unitPrice : 0;
        let quantity = parseInt(log.adet || '1', 10);
        let amount = unitPrice > 0 ? (quantity * unitPrice) : (parseFloat(log.amount) || 0);

        if (!pendingQueue.has(key)) {
          pendingQueue.set(key, {
            key,
            teklifId,
            buyer,
            seller,
            productName: log.urunAdi || (offer ? offer.productName : `Teklif #${teklifId}`),
            quantity,
            unitPrice: roundToTwo(unitPrice),
            amount: roundToTwo(amount),
            date: dateStr,
            status: 'Gönderildi',
            createdAt: logTime || Date.now()
          });
        } else {
          const existing = pendingQueue.get(key);
          existing.status = 'Gönderildi';
          if (quantity > 0) existing.quantity = quantity;
          if (unitPrice > 0 && (existing.unitPrice === 0 || !existing.amount)) {
            existing.unitPrice = roundToTwo(unitPrice);
            existing.amount = roundToTwo(existing.quantity * unitPrice);
          }
        }
      }

    } else if (islem.includes('katıldı')) {
      // Alıcı teklife katıldı ("Teklife Katıldı")
      // islemYapan: Alıcı (Kavak vb.)
      // muhatap: Satıcı (Soğuksu vb.)
      const buyer = islemYapan;
      const seller = muhatap;
      const key = `${teklifId}_${buyer}`;

      if (!approvedKeys.has(key)) {
        const offer = offersMap.get(teklifId);
        let unitPrice = offer ? offer.unitPrice : 0;
        let quantity = parseInt(log.adet || '1', 10);
        let amount = unitPrice > 0 ? (quantity * unitPrice) : (parseFloat(log.amount) || 0);

        if (!pendingQueue.has(key)) {
          pendingQueue.set(key, {
            key,
            teklifId,
            buyer,
            seller,
            productName: log.urunAdi || (offer ? offer.productName : `Teklif #${teklifId}`),
            quantity,
            unitPrice: roundToTwo(unitPrice),
            amount: roundToTwo(amount),
            date: dateStr,
            status: 'Rezerve',
            createdAt: logTime || Date.now()
          });
        } else {
          const existing = pendingQueue.get(key);
          if (unitPrice > 0 && existing.unitPrice === 0) {
            existing.unitPrice = roundToTwo(unitPrice);
            existing.amount = roundToTwo(existing.quantity * unitPrice);
          }
        }
      }
    }
  }

  // 4.5. Doğrudan Gönderimler Entegrasyonu (eczanetakas.com/gonderimler/)
  if (Array.isArray(directShipments) && directShipments.length > 0) {
    // Soğuksu için eski/tahmini log kayıtlarını temizle, doğrudan canlı verileri kullan
    for (const [k, v] of pendingQueue.entries()) {
      if ((v.seller || '').includes('Soğuksu') || (v.seller || '').includes('Soguksu')) {
        pendingQueue.delete(k);
      }
    }

    for (const ship of directShipments) {
      const teklifId = String(ship.teklifId || '').trim();
      const buyer = (ship.katilan || ship.buyer || '').trim();
      const seller = (ship.seller || 'Soğuksu Eczanesi').trim();
      const key = `ship_${teklifId}_${buyer}`;
      const status = (ship.durum || '').toLowerCase();

      if (status.includes('tamamlandı') || status.includes('onaylandı') || status.includes('iptal')) {
        approvedKeys.add(key);
        pendingQueue.delete(key);
      } else if (status.includes('gönderildi') || status.includes('rezerve')) {
        const quantity = parseInt(ship.adet || ship.quantity || '1', 10);
        const unitPrice = parseFloat(ship.satisFiyat !== undefined ? ship.satisFiyat : ship.unitPrice) || 0;
        const amount = roundToTwo(ship.totalAmount || (quantity * unitPrice));

        pendingQueue.set(key, {
          key,
          teklifId,
          buyer,
          seller,
          productName: ship.urunAdi || ship.productName || `Teklif #${teklifId}`,
          quantity,
          unitPrice: roundToTwo(unitPrice),
          amount,
          date: ship.islemTarih || ship.date || '',
          status: status.includes('gönderildi') ? 'Gönderildi' : 'Rezerve',
          durum: status.includes('gönderildi') ? 'Gönderildi' : 'Rezerve',
          createdAt: Date.now()
        });
      }
    }
  }

  // 4.6. Doğrudan Alımlar Entegrasyonu (eczanetakas.com/alimlarim/)
  if (Array.isArray(directPurchases) && directPurchases.length > 0) {
    // Soğuksu için eski/tahmini alımları temizle, doğrudan canlı alımları kullan
    for (const [k, v] of pendingQueue.entries()) {
      if ((v.buyer || '').includes('Soğuksu') || (v.buyer || '').includes('Soguksu')) {
        pendingQueue.delete(k);
      }
    }

    for (let pIdx = 0; pIdx < directPurchases.length; pIdx++) {
      const pur = directPurchases[pIdx];
      const teklifId = String(pur.teklifId || `alim_${pIdx + 1}`).trim();
      const buyer = (pur.buyer || 'Soğuksu Eczanesi').trim();
      const seller = (pur.seller || pur.verenEczane || pur.ekleyen || '').trim();
      const key = `pur_${teklifId}_${buyer}`;
      const status = (pur.durum || '').toLowerCase();

      if (status.includes('tamamlandı') || status.includes('onaylandı') || status.includes('iptal')) {
        approvedKeys.add(key);
        pendingQueue.delete(key);
      } else if (status.includes('gönderildi') || status.includes('rezerve')) {
        const quantity = parseInt(pur.adet || pur.quantity || '1', 10);
        const unitPrice = parseFloat(pur.satisFiyat !== undefined ? pur.satisFiyat : pur.unitPrice) || 0;
        const amount = roundToTwo(pur.totalAmount || (quantity * unitPrice));

        pendingQueue.set(key, {
          key,
          teklifId,
          buyer,
          seller,
          productName: pur.urunAdi || pur.productName || `Teklif #${teklifId}`,
          quantity,
          unitPrice: roundToTwo(unitPrice),
          amount,
          date: pur.islemTarih || pur.date || '',
          status: status.includes('gönderildi') ? 'Gönderildi' : 'Rezerve',
          durum: status.includes('gönderildi') ? 'Gönderildi' : 'Rezerve',
          createdAt: Date.now()
        });
      }
    }
  }

  // Onaylananları kesin temizle
  for (const approvedKey of approvedKeys) {
    pendingQueue.delete(approvedKey);
  }

  // Eksik birim fiyatları tamamlama
  for (const item of pendingQueue.values()) {
    if (item.unitPrice === 0 || !item.amount) {
      const offer = offersMap.get(item.teklifId);
      if (offer && offer.unitPrice > 0) {
        item.unitPrice = roundToTwo(offer.unitPrice);
        item.amount = roundToTwo(item.quantity * offer.unitPrice);
      }
    }
  }

  // 5. Güncel Kuyruğu Diske Kaydet
  const activePendingList = Array.from(pendingQueue.values());
  try {
    fs.writeFileSync(pendingQueuePath, JSON.stringify(activePendingList, null, 2), 'utf-8');
  } catch (e) {}

  // 6. Askıdaki İşlemleri Eczanelerin Canlı Bakiyesine Dağıt
  for (const item of activePendingList) {
    const buyerName = item.buyer;
    const sellerName = item.seller;
    const amount = item.amount || 0;

    if (!pharmacyMap.has(buyerName)) {
      pharmacyMap.set(buyerName, {
        name: buyerName,
        officialBalance: 0,
        pendingReceivable: 0,
        pendingPayable: 0,
        receivableDetails: [],
        payableDetails: []
      });
    }

    if (!pharmacyMap.has(sellerName)) {
      pharmacyMap.set(sellerName, {
        name: sellerName,
        officialBalance: 0,
        pendingReceivable: 0,
        pendingPayable: 0,
        receivableDetails: [],
        payableDetails: []
      });
    }

    // Alıcıya Bekleyen Borç (-)
    const bObj = pharmacyMap.get(buyerName);
    bObj.pendingPayable += amount;
    bObj.payableDetails.push({
      offerId: item.teklifId,
      offerTitle: item.productName,
      seller: sellerName,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      amount: item.amount,
      status: item.status || 'Bekliyor',
      date: item.date
    });

    // Satıcıya Bekleyen Alacak (+)
    if (sellerName !== buyerName) {
      const sObj = pharmacyMap.get(sellerName);
      sObj.pendingReceivable += amount;
      sObj.receivableDetails.push({
        offerId: item.teklifId,
        offerTitle: item.productName,
        buyer: buyerName,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        amount: item.amount,
        status: item.status || 'Bekliyor',
        date: item.date
      });
    }
  }

  // 7. Canlı Net Bakiye ve Durumları Çıkar
  const results = [];
  for (const [name, data] of pharmacyMap.entries()) {
    const liveBalance = data.officialBalance + data.pendingReceivable - data.pendingPayable;

    results.push({
      name,
      gln: data.gln || '',
      officialBalance: roundToTwo(data.officialBalance),
      pendingReceivable: roundToTwo(data.pendingReceivable),
      pendingPayable: roundToTwo(data.pendingPayable),
      liveBalance: roundToTwo(liveBalance),
      receivableDetails: data.receivableDetails,
      payableDetails: data.payableDetails
    });
  }

  // 8. En borçludan en alacaklıya sırala
  results.sort((a, b) => a.liveBalance - b.liveBalance);

  // Sıra ve Rozet Atamaları
  results.forEach((item, index) => {
    item.rank = index + 1;

    if (index === 0 && item.liveBalance < 0) {
      item.status = 'KAMPANYA_AC';
      item.statusLabel = '🚨 Kampanya Açmalı (En Borçlu)';
      item.statusBadge = 'danger';
    } else if (item.liveBalance < -20000) {
      item.status = 'YUKSEK_BORCLU';
      item.statusLabel = '⚠️ Yüksek Borçlu';
      item.statusBadge = 'warning';
    } else if (item.liveBalance < 0) {
      item.status = 'BORCLU';
      item.statusLabel = '📉 Borçlu';
      item.statusBadge = 'secondary';
    } else if (Math.abs(item.liveBalance) <= 2000) {
      item.status = 'DENGEDE';
      item.statusLabel = '⚖️ Dengede';
      item.statusBadge = 'info';
    } else {
      item.status = 'ALACAKLI';
      item.statusLabel = '✅ Alacaklı';
      item.statusBadge = 'success';
    }
  });

  const totalVolumeInFlight = results.reduce((acc, curr) => acc + curr.pendingPayable, 0);

  return {
    updatedAt: new Date().toISOString(),
    totalPharmacies: results.length,
    totalVolumeInFlight: roundToTwo(totalVolumeInFlight),
    openOffersCount: activePendingList.length,
    topDebtor: results.length > 0 ? results[0] : null,
    topCreditor: results.length > 0 ? results[results.length - 1] : null,
    pharmacies: results
  };
}

function roundToTwo(num) {
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

module.exports = {
  calculateBalances,
  roundToTwo
};

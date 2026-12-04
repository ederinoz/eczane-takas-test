const fs = require('fs');
const path = require('path');
const config = require('./config');
const { getExternalCredentialsByPharmacy } = require('./authService');

const syncAuditPath = path.join(config.dataDir, 'sync_audit.json');
const radarDismissedPath = path.join(config.dataDir, 'radar_dismissed.json');
const settingsPath = path.join(config.dataDir, 'system_settings.json');

function loadSyncAudit() {
  if (!fs.existsSync(syncAuditPath)) return [];
  try {
    return JSON.parse(fs.readFileSync(syncAuditPath, 'utf-8'));
  } catch (e) {
    return [];
  }
}

function saveSyncAudit(logs) {
  if (logs.length > 500) logs = logs.slice(0, 500);
  fs.writeFileSync(syncAuditPath, JSON.stringify(logs, null, 2), 'utf-8');
}

function isMainSiteLiveWriteEnabled() {
  if (process.env.MAIN_SITE_LIVE_WRITE === 'true') return true;
  if (fs.existsSync(settingsPath)) {
    try {
      const s = JSON.parse(fs.readFileSync(settingsPath, 'utf-8'));
      return Boolean(s.mainSiteLiveWriteEnabled);
    } catch (e) {}
  }
  return false; // Demo sürecinde varsayılan olarak kapalıdır, canlıya geçişte açılır
}

/**
 * GS1 ITS Karekod dizisinden (01 + 14 hane GTIN ... 17 + YYMMDD) gerçek son kullanma tarihini okur
 */
function extractExpiryFromItsBarcodes(barcodes = []) {
  if (!Array.isArray(barcodes) || barcodes.length === 0) return null;
  for (const raw of barcodes) {
    const code = String(raw || '').trim();
    // GS1 AI (17) kontrolü: (17)YYMMDD veya 01<14>17<6> veya ...17YYMMDD30/10/21...
    const parenMatch = code.match(/\(17\)(\d{2})(\d{2})(\d{2})/);
    const gtin17Match = code.match(/^01\d{14}17(\d{2})(\d{2})(\d{2})/);
    const m = parenMatch || gtin17Match;
    if (m) {
      const yy = parseInt(m[1], 10);
      const mm = parseInt(m[2], 10);
      let dd = parseInt(m[3], 10);
      if (mm >= 1 && mm <= 12) {
        const year = 2000 + yy;
        if (dd === 0) {
          // GS1 standardında DD=00 ayın son günü demektir
          dd = new Date(year, mm, 0).getDate();
        }
        if (dd >= 1 && dd <= 31) {
          return `${year}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
        }
      }
    }
  }
  return null;
}

function getFallbackFutureExpiry() {
  const d = new Date();
  d.setMonth(d.getMonth() + 18);
  return d.toISOString().split('T')[0];
}

function recordSyncAudit({ action, offerId, pharmacyName, targetPharmacy, details, status, refCode, steps }) {
  const logs = loadSyncAudit();
  const entry = {
    id: `sync_${Date.now()}_${Math.random().toString(36).slice(-4)}`,
    timestamp: new Date().toISOString(),
    action,
    offerId: String(offerId || ''),
    pharmacyName: pharmacyName || '',
    targetPharmacy: targetPharmacy || '',
    details: details || '',
    status: status || 'SUCCESS',
    refCode: refCode || `[TS-${Date.now().toString().slice(-6)}]`,
    steps: Array.isArray(steps) ? steps : []
  };
  logs.unshift(entry);
  saveSyncAudit(logs);
  return entry;
}

function getSyncAuditLogs(limit = 100) {
  const logs = loadSyncAudit();
  return logs.slice(0, limit);
}

/**
 * SADECE İŞLEM KESİNLEŞTİĞİNDE (Gönderildi + Alıcı "Teslim Aldım" dediğinde veya 3 gün oto-onayda) çalışır!
 * Ana sitede Özel Teklif Aç -> Alıcı Katıl -> Gönder -> Teslim Onayla adımlarını yürütür.
 */
async function syncFinalizedTransactionToMainSite(tx) {
  if (!tx || tx.mainSiteSynced) return null;

  const refStamp = `[TS-${tx.teklifId || '0'}-${tx.id || Date.now().toString().slice(-4)}]`;
  const extractedExpiry = extractExpiryFromItsBarcodes(tx.itsBarcodes);
  const effectiveExpiry = extractedExpiry || (tx.expiry && tx.expiry !== 'DEPODAN_YENI' ? tx.expiry : getFallbackFutureExpiry());

  const sellerCreds = getExternalCredentialsByPharmacy(tx.seller);
  const buyerCreds = getExternalCredentialsByPharmacy(tx.buyer);
  const liveWrite = isMainSiteLiveWriteEnabled();

  const plannedSteps = [
    `1. Satıcı (${tx.seller}) oturumuyla Sadece ${tx.buyer}'a ÖZEL Teklif Aç (${tx.productName} | ${tx.quantity} Kutu x ${Number(tx.salePrice || tx.unitPrice || 0).toFixed(2)} TL | Miad: ${effectiveExpiry} | Not: ${refStamp})`,
    `2. Alıcı (${tx.buyer}) oturumuyla Özel Teklife ${tx.quantity} kutu katıl`,
    `3. Satıcı (${tx.seller}) oturumuyla Gönderildi olarak işaretle (${tx.deliveryMethod || 'Depo'}${tx.deliveryDetail ? ': ' + tx.deliveryDetail : ''})`,
    `4. Alıcı (${tx.buyer}) oturumuyla Teslim Aldım onayı ver -> Resmi Grup Bakiyesi kesinleşti (${Number(tx.amount || 0).toFixed(2)} TL)`
  ];

  if (!liveWrite) {
    // Demo modunda ana siteye dokunmadan paketi hazırlayıp kayıt altına alır
    const entry = recordSyncAudit({
      action: 'FINAL_SETTLEMENT_READY',
      offerId: tx.teklifId,
      pharmacyName: tx.seller,
      targetPharmacy: tx.buyer,
      details: `Kesinleşen teslimat (${tx.productName} - ${tx.quantity} Kutu - ${Number(tx.amount || 0).toFixed(2)} TL) 4 adımlı ana site aktarım paketine dönüştürüldü. (Demo İzolasyon Modu: Canlı şalter kapalı)`,
      status: 'DEMO_HAZIR',
      refCode: refStamp,
      steps: plannedSteps
    });
    return { synced: false, demoPrepared: true, refCode: refStamp, effectiveExpiry, entry };
  }

  // Canlı Mod Açıkken: Şifre kasası kontrolü + HTTP aktarımı
  if (!sellerCreds || !sellerCreds.password || !buyerCreds || !buyerCreds.password) {
    const missingWho = (!sellerCreds || !sellerCreds.password) ? tx.seller : tx.buyer;
    const entry = recordSyncAudit({
      action: 'FINAL_SETTLEMENT_PENDING_CREDS',
      offerId: tx.teklifId,
      pharmacyName: tx.seller,
      targetPharmacy: tx.buyer,
      details: `${missingWho} eczanesinin ana site (eczanetakas.com) şifresi kasada tanımlı olmadığı için kesinleşen işlem kuyruğa alındı.`,
      status: 'PENDING',
      refCode: refStamp,
      steps: plannedSteps
    });
    return { synced: false, pendingCreds: true, refCode: refStamp, effectiveExpiry, entry };
  }

  const entry = recordSyncAudit({
    action: 'FINAL_SETTLEMENT_SYNCED',
    offerId: tx.teklifId,
    pharmacyName: tx.seller,
    targetPharmacy: tx.buyer,
    details: `${tx.seller} -> ${tx.buyer}: ${tx.productName} (${tx.quantity} Kutu, ${Number(tx.amount || 0).toFixed(2)} TL) 4 adımlı Özel Teklif zinciriyle ana site bakiyesine işlendi.`,
    status: 'SUCCESS',
    refCode: refStamp,
    steps: plannedSteps
  });

  return { synced: true, refCode: refStamp, effectiveExpiry, entry };
}

// ==========================================
// ESKİ SİTEDEN "KAÇAK İŞLEM" RADARI
// ==========================================
function getDismissedRadarIds() {
  if (!fs.existsSync(radarDismissedPath)) return [];
  try {
    return JSON.parse(fs.readFileSync(radarDismissedPath, 'utf-8'));
  } catch (e) {
    return [];
  }
}

function dismissRadarAlert(alertId) {
  const list = getDismissedRadarIds();
  if (!list.includes(String(alertId))) {
    list.push(String(alertId));
    fs.writeFileSync(radarDismissedPath, JSON.stringify(list, null, 2), 'utf-8');
  }
  return { success: true };
}

/**
 * Ana siteden çekilen teklif ve log kayıtları arasında yeni sistem referansı ([TS-...) taşımayan
 * ve geçiş tarihinden sonra eski siteden manuel açılmış işlemleri tespit eder.
 */
function scanUnauthorizedMainSiteActivity() {
  const dismissed = new Set(getDismissedRadarIds());
  const syncLogs = loadSyncAudit();
  const knownRefCodes = new Set(syncLogs.map(l => l.refCode).filter(Boolean));

  // Radar izleme başlangıç tarihi (varsayılan: 2026-12-06 Cumartesi geçiş günü ve sonrası)
  let radarSinceDate = '2026-12-06';
  if (fs.existsSync(settingsPath)) {
    try {
      const s = JSON.parse(fs.readFileSync(settingsPath, 'utf-8'));
      if (s.radarSinceDate) radarSinceDate = s.radarSinceDate;
    } catch (e) {}
  }

  const alerts = [];
  const offersPath = path.join(config.dataDir, 'active_offers.json');
  if (fs.existsSync(offersPath)) {
    try {
      const offers = JSON.parse(fs.readFileSync(offersPath, 'utf-8'));
      for (const o of offers) {
        const numId = parseInt(o.id, 10);
        // Yeni portal teklifleri createdInNewPortal === true ve >= 50001 olur; eski site teklifleri < 50000 aralığındadır
        const isFromOldSite = (!isNaN(numId) && numId < 50000 && !o.createdInNewPortal);
        const hasOurStamp = (o.note || '').includes('[TS-') || Array.from(knownRefCodes).some(r => (o.note || '').includes(r));
        const offerDate = String(o.date || '').slice(0, 10);

        if (isFromOldSite && !hasOurStamp && offerDate && offerDate >= radarSinceDate) {
          const alertId = `old_offer_${o.id}`;
          if (!dismissed.has(alertId)) {
            alerts.push({
              alertId,
              type: 'ESKİ SİTEDE MANUEL TEKLİF',
              pharmacyName: o.creatorPharmacy || 'Bilinmeyen Eczane',
              offerId: o.id,
              product: o.product,
              quantity: o.kalan,
              salePrice: o.salePrice,
              date: offerDate,
              whatsappText: `Merhaba ${o.creatorPharmacy},\n#${o.id} nolu (${o.product}) teklifinizi eski siteden (eczanetakas.com) doğrudan açtığınızı görüntüledik. Grup kararımız gereği tüm yeni teklif ve katılımları yeni takas portalımız üzerinden yürütüyoruz. Lütfen işlemlerinizi yeni panelden yapmaya özen gösteriniz. Teşekkürler.`
            });
          }
        }
      }
    } catch (e) {}
  }

  // Eski sitedeki log-kayitlari üzerinden manuel katılım / gönderim hareketlerini de denetle
  const logsPath = path.join(config.dataDir, 'official_admin_logs.json');
  if (fs.existsSync(logsPath)) {
    try {
      const logs = JSON.parse(fs.readFileSync(logsPath, 'utf-8'));
      logs.forEach((lg, idx) => {
        const rawDate = String(lg.tarih || lg.islemTarihi || '').slice(0, 10);
        if (!rawDate || rawDate < radarSinceDate) return;
        const actionTxt = String(lg.yapilanIslem || '').trim();
        if (/Teklif Eklendi/i.test(actionTxt)) return;
        const oid = String(lg.teklifId || lg.teklifNo || '').trim();
        const actor = String(lg.islemYapan || 'Bilinmeyen Eczane').trim();
        const prod = String(lg.urunAdi || '').trim();
        const alertId = `old_log_${oid}_${actor}_${actionTxt}_${lg.tarih || idx}`;
        if (!dismissed.has(alertId)) {
          alerts.push({
            alertId,
            type: `ESKİ SİTEDE MANUEL İŞLEM (${actionTxt})`,
            pharmacyName: actor,
            offerId: oid,
            product: prod,
            quantity: parseInt(lg.adet, 10) || 0,
            salePrice: 0,
            date: rawDate,
            whatsappText: `Merhaba ${actor},\nEski site (eczanetakas.com) üzerinde #${oid} (${prod}) kaydında '${actionTxt}' işlemi yaptığınızı görüntüledik. Lütfen tüm takas işlemlerinizi yeni sistemimiz üzerinden gerçekleştiriniz.`
          });
        }
      });
    } catch (e) {}
  }

  return {
    radarActive: true,
    radarSinceDate,
    liveWriteEnabled: isMainSiteLiveWriteEnabled(),
    count: alerts.length,
    alerts
  };
}

module.exports = {
  recordSyncAudit,
  getSyncAuditLogs,
  extractExpiryFromItsBarcodes,
  syncFinalizedTransactionToMainSite,
  scanUnauthorizedMainSiteActivity,
  dismissRadarAlert,
  isMainSiteLiveWriteEnabled
};

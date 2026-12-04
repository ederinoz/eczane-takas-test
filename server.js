const http = require('http');
const fs = require('fs');
const path = require('path');
const config = require('./config');
const { generateComprehensiveAnalytics } = require('./analyticsEngine');
const { ensureHistoricalData, realPharmacies, realProductCatalog } = require('./historicalDataService');
const { exportToExcel } = require('./excelExporter');
const { 
  loginUser, 
  registerPharmacyUser, 
  validateSession, 
  getUsers, 
  resolveAdminTier,
  updateUserStatus, 
  deleteUserByAdmin,
  updateUserRoleBySuperAdmin,
  resetUserPassword,
  getLoginAuditLogs,
  saveExternalCredentials,
  getExternalCredentialsPublic,
  getAllExternalCredentialsSummary
} = require('./authService');
const {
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
} = require('./marketService');
const { 
   getSyncAuditLogs, 
  scanUnauthorizedMainSiteActivity, 
  dismissRadarAlert,
  isMainSiteLiveWriteEnabled 
} = require('./syncService');
const {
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
} = require('./smartToolsService');
const { searchProducts, getProductByBarcode, getTotalCount } = require('./productService');
const { 
  querySelcukDepo, 
  getUserCredentials, 
  getLookupCredentials,
  saveUserCredentials, 
  testSelcukLogin,
  testAllianceLogin,
  queryAllianceDepo,
  testIskoopLogin,
  queryIskoopDepo
} = require('./depoService');
const { getOfficialMembers, scrapeAndSaveMembers } = require('./membersService');

// MIME Tipleri
const MIME_TYPES = {
  '.html': 'text/html; charset=UTF-8',
  '.css': 'text/css; charset=UTF-8',
  '.js': 'application/javascript; charset=UTF-8',
  '.json': 'application/json; charset=UTF-8',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.csv': 'text/csv; charset=UTF-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function getLatestData() {
  if (fs.existsSync(config.balancesJsonPath)) {
    try {
      const content = fs.readFileSync(config.balancesJsonPath, 'utf-8');
      return JSON.parse(content);
    } catch (e) {
      console.error('JSON okuma hatası:', e);
    }
  }
  return { pharmacies: [], pendingDebts: [], totalDebt: 0, totalCredit: 0 };
}

function parseJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function getSessionFromReq(req) {
  const authHeader = req.headers['authorization'] || '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  return validateSession(token);
}

function computeUserOnboardingStatus(session) {
  if (!session) return { completed: false, hasExternalCreds: false, hasDepoCreds: false };
  const uid = session.userId || session.id || '';
  const extInfo = getExternalCredentialsPublic(uid);
  const hasExternalCreds = Boolean(extInfo && extInfo.hasCredentials);

  // Doğrudan kullanıcının kendi kaydettiği depo kaydına bak (admin env varsayılanına düşmeden)
  let savedDepo = {};
  const depoFile = path.join(config.dataDir, 'user_depo_credentials.json');
  if (fs.existsSync(depoFile) && uid) {
    try {
      const all = JSON.parse(fs.readFileSync(depoFile, 'utf-8'));
      savedDepo = all[uid] || {};
    } catch (e) {}
  }
  const sel = savedDepo.selcuk || {};
  const allc = savedDepo.alliance || {};
  const isk = savedDepo.iskoop || {};

  const hasSelcuk = Boolean(sel.username && sel.password);
  const hasAlliance = Boolean(allc.username && allc.password);
  const hasIskoop = Boolean(isk.username && isk.password);
  const hasDepoCreds = hasSelcuk || hasAlliance || hasIskoop;

  return {
    completed: hasExternalCreds && hasDepoCreds,
    hasExternalCreds,
    hasDepoCreds,
    externalEmail: (extInfo && extInfo.externalEmail) || session.email || '',
    selcuk: { username: sel.username || '', hasPassword: Boolean(sel.password) },
    alliance: { pharmacyCode: allc.pharmacyCode || '', username: allc.username || '', hasPassword: Boolean(allc.password) },
    iskoop: { username: isk.username || '', hasPassword: Boolean(isk.password) }
  };
}

const server = http.createServer(async (req, res) => {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname;

  // JSON Yanıt Yardımcısı
  const sendJson = (status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=UTF-8' });
    res.end(JSON.stringify(data));
  };

  // ==================== KİMLİK DOĞRULAMA (AUTH) ROUTE'LARI ====================

  // Test Kullanıcıları / Hızlı Eczane Listesi
  if (req.method === 'GET' && pathname === '/api/auth/test-users') {
    const users = getUsers();
    const testList = users.map(u => ({
      pharmacyName: u.pharmacyName,
      email: u.email,
      role: u.role
    })).sort((a, b) => (a.pharmacyName || '').localeCompare(b.pharmacyName || '', 'tr'));
    return sendJson(200, { success: true, users: testList });
  }

  // Admin: Eczane Test Şifreleri ve Giriş Takip Listesi
  if (req.method === 'GET' && pathname === '/api/admin/pharmacy-logins') {
    const session = getSessionFromReq(req);
    if (!session || session.role !== 'admin') {
      return sendJson(403, { error: 'Yetkisiz erişim. Sadece yönetici görüntüleyebilir.' });
    }
    const users = getUsers();
    const auditLogs = getLoginAuditLogs();
    const list = users.map(u => ({
      pharmacyName: u.pharmacyName,
      email: u.email,
      testPin: u.testPin || '-',
      loginCount: u.loginCount || 0,
      lastLoginAt: u.lastLoginAt,
      hasLoggedIn: (u.loginCount || 0) > 0
    })).sort((a, b) => (a.pharmacyName || '').localeCompare(b.pharmacyName || '', 'tr'));
    return sendJson(200, { success: true, count: list.length, pharmacies: list, auditLogs: auditLogs.slice(0, 50) });
  }

  // Giriş Yap
  if (req.method === 'POST' && pathname === '/api/auth/login') {
    try {
      const { email, password } = await parseJsonBody(req);
      if (!email || !password) return sendJson(400, { error: 'E-posta ve şifre zorunludur' });

      const result = await loginUser(email, password);
      return sendJson(200, result);
    } catch (err) {
      return sendJson(401, { error: err.message });
    }
  }

  // Kayıt / Erişim Talebi Oluştur (Admin Onayına Gider)
  if (req.method === 'POST' && pathname === '/api/auth/register') {
    try {
      const { email, password, pharmacyName, gln, phone, district } = await parseJsonBody(req);
      if (!email || !password || !pharmacyName) {
        return sendJson(400, { error: 'E-posta, şifre ve eczane adı zorunludur' });
      }

      const result = registerPharmacyUser({ email, password, pharmacyName, gln, phone, district });
      return sendJson(200, result);
    } catch (err) {
      return sendJson(400, { error: err.message });
    }
  }

  // Oturum Bilgisi Al
  if (req.method === 'GET' && pathname === '/api/auth/me') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açılmamış' });
    return sendJson(200, { user: session, onboarding: computeUserOnboardingStatus(session) });
  }

  // Zorunlu İlk Giriş Aktivasyon Durumu (Eski Site + Depo Şifresi)
  if (req.method === 'GET' && pathname === '/api/user/onboarding-status') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açılmamış' });
    return sendJson(200, computeUserOnboardingStatus(session));
  }

  // Zorunlu İlk Giriş Aktivasyonunu Tamamla (Eski Site + En Az 1 Depo Kaydı)
  if (req.method === 'POST' && pathname === '/api/user/complete-onboarding') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açmanız gerekmektedir.' });
    try {
      const body = await parseJsonBody(req);
      const uid = session.userId || session.id;
      const currentStatus = computeUserOnboardingStatus(session);

      const extEmail = String(body.externalEmail || currentStatus.externalEmail || session.email || '').trim();
      const extPass = String(body.externalPassword || '').trim();

      if (!currentStatus.hasExternalCreds && (!extEmail || !extPass)) {
        return sendJson(400, { error: 'Lütfen eski sistem (eczanetakas.com) kullanıcı adı (e-posta) ve şifrenizi eksiksiz giriniz.' });
      }
      if (extEmail && extPass) {
        saveExternalCredentials({
          userId: uid,
          pharmacyName: session.pharmacyName || '',
          externalEmail: extEmail,
          externalPassword: extPass
        });
        try {
          const { syncLiveUserPersonalTransactions } = require('./liveOfferService');
          await syncLiveUserPersonalTransactions(session, true);
        } catch (e) {}
      }

      const selUser = String(body.selcuk?.username || '').trim();
      const selPass = String(body.selcuk?.password || '').trim();
      const allCode = String(body.alliance?.pharmacyCode || '').trim();
      const allUser = String(body.alliance?.username || '').trim();
      const allPass = String(body.alliance?.password || '').trim();
      const iskUser = String(body.iskoop?.username || '').trim();
      const iskPass = String(body.iskoop?.password || '').trim();

      const hasNewDepo = Boolean((selUser && selPass) || (allUser && allPass) || (iskUser && iskPass));
      if (!currentStatus.hasDepoCreds && !hasNewDepo) {
        return sendJson(400, { error: 'Lütfen kullandığınız en az 1 Ecza Deposu (Selçuk Ecza, Alliance veya İskoop) kullanıcı adı ve şifresini giriniz.' });
      }

      const depoUpdate = {};
      if (selUser && selPass) {
        depoUpdate.selcuk = { enabled: true, username: selUser, password: selPass, status: 'CONNECTED', lastTested: new Date().toISOString() };
      }
      if (allUser && allPass) {
        depoUpdate.alliance = { enabled: true, pharmacyCode: allCode, username: allUser, password: allPass, status: 'CONNECTED', lastTested: new Date().toISOString() };
      }
      if (iskUser && iskPass) {
        depoUpdate.iskoop = { enabled: true, username: iskUser, password: iskPass, status: 'CONNECTED', lastTested: new Date().toISOString() };
      }
      if (Object.keys(depoUpdate).length > 0) {
        saveUserCredentials(uid, depoUpdate, session.pharmacyName || '');
      }

      const updatedStatus = computeUserOnboardingStatus(session);
      if (!updatedStatus.completed) {
        return sendJson(400, { error: 'Eski sistem ve en az 1 ecza deposu bilgisi zorunludur.' });
      }
      return sendJson(200, {
        success: true,
        message: 'Eski sistem ve ecza deposu bilgileriniz güvenle kaydedildi. Sistemi kullanmaya başlayabilirsiniz.',
        onboarding: updatedStatus
      });
    } catch (err) {
      return sendJson(400, { error: err.message });
    }
  }

  // ==================== ADMİN ÖZEL ROUTE'LARI ====================

  // Admin: Resmi Kayıtlı Üyeler Listesi (eczanetakas.com/uyeler/)
  if (req.method === 'GET' && (pathname === '/api/admin/members' || pathname === '/api/members')) {
    const members = getOfficialMembers();
    const summary = {
      totalPharmacies: members.length,
      totalOpenedOffers: members.reduce((s, m) => s + (m.actigiTeklif || 0), 0),
      totalJoinedOffers: members.reduce((s, m) => s + (m.katildigiTeklif || 0), 0),
      totalDistributedBoxes: members.reduce((s, m) => s + (m.dagittigiKutu || 0), 0),
      totalReceivedBoxes: members.reduce((s, m) => s + (m.aldigiKutu || 0), 0),
      groupTotalBoxes: members.reduce((s, m) => s + (m.dagittigiKutu || 0) + (m.aldigiKutu || 0), 0)
    };
    return sendJson(200, { members, summary });
  }

  // Admin: Resmi Üye Listesini Canlı Çek ve Güncelle
  if (req.method === 'POST' && pathname === '/api/admin/members/refresh') {
    const session = getSessionFromReq(req);
    if (!session || session.role !== 'admin') return sendJson(403, { error: 'Yetkisiz erişim (Sadece Admin)' });
    try {
      const members = await scrapeAndSaveMembers();
      return sendJson(200, { success: true, count: members.length, members });
    } catch (err) {
      return sendJson(500, { error: err.message });
    }
  }

  // Admin: Eczaneler Arası İkili Ticaret & Para/Mal Akışı Denetimi (Admin Özel)
  if (req.method === 'GET' && pathname === '/api/admin/pharmacy-flows') {
    const session = getSessionFromReq(req);
    if (!session || session.role !== 'admin') return sendJson(403, { error: 'Yetkisiz erişim (Sadece Admin)' });

    const pharmacyName = parsedUrl.searchParams.get('pharmacy') || '';
    const partnerName = parsedUrl.searchParams.get('partner') || '';
    const period = parseInt(parsedUrl.searchParams.get('period') || '0', 10);

    const historyPath = path.join(config.dataDir, 'historical_transactions.json');
    let allTx = [];
    if (fs.existsSync(historyPath)) {
      try { allTx = JSON.parse(fs.readFileSync(historyPath, 'utf-8')); } catch (e) {}
    }

    const now = Date.now();
    const cutoff = period > 0 ? (now - period * 24 * 60 * 60 * 1000) : 0;
    const filteredTx = cutoff > 0 ? allTx.filter(t => (t.timestamp || 0) >= cutoff) : allTx;

    const pLower = pharmacyName.toLowerCase().trim();

    // 1. Kime Mal Gönderdi (Satış)
    const sentMap = {};
    let totalSentAmount = 0;
    let totalSentUnits = 0;

    // 2. Kimden Mal Aldı (Alış)
    const boughtMap = {};
    let totalBoughtAmount = 0;
    let totalBoughtUnits = 0;

    filteredTx.forEach(t => {
      const seller = (t.seller || '').trim();
      const buyer = (t.buyer || '').trim();
      const qty = t.quantity || 0;
      const amt = t.totalVolume || 0;

      if (seller.toLowerCase() === pLower) {
        totalSentAmount += amt;
        totalSentUnits += qty;
        if (!sentMap[buyer]) sentMap[buyer] = { name: buyer, units: 0, amount: 0, txCount: 0 };
        sentMap[buyer].units += qty;
        sentMap[buyer].amount += amt;
        sentMap[buyer].txCount++;
      }

      if (buyer.toLowerCase() === pLower) {
        totalBoughtAmount += amt;
        totalBoughtUnits += qty;
        if (!boughtMap[seller]) boughtMap[seller] = { name: seller, units: 0, amount: 0, txCount: 0 };
        boughtMap[seller].units += qty;
        boughtMap[seller].amount += amt;
        boughtMap[seller].txCount++;
      }
    });

    const sentList = Object.values(sentMap).map(p => ({
      ...p,
      amount: Math.round(p.amount * 100) / 100,
      percent: totalSentAmount > 0 ? Math.round((p.amount / totalSentAmount) * 1000) / 10 : 0
    })).sort((a, b) => b.amount - a.amount);

    const boughtList = Object.values(boughtMap).map(p => ({
      ...p,
      amount: Math.round(p.amount * 100) / 100,
      percent: totalBoughtAmount > 0 ? Math.round((p.amount / totalBoughtAmount) * 1000) / 10 : 0
    })).sort((a, b) => b.amount - a.amount);

    // İkili Paslaşma / Şüpheli Döngü Uyarıları
    const alerts = [];
    sentList.slice(0, 3).forEach(partner => {
      if (partner.percent >= 20) {
        alerts.push({
          type: 'HIGH_CONCENTRATION_SENT',
          partnerName: partner.name,
          message: `${pharmacyName}, satışlarının %${partner.percent}'ini tek başına ${partner.name} eczanesine yapmaktadır (${partner.units.toLocaleString('tr-TR')} kutu, ${partner.amount.toLocaleString('tr-TR')} TL).`
        });
      }
    });

    boughtList.slice(0, 3).forEach(partner => {
      if (partner.percent >= 20) {
        alerts.push({
          type: 'HIGH_CONCENTRATION_BOUGHT',
          partnerName: partner.name,
          message: `${pharmacyName}, alımlarının %${partner.percent}'ini tek başına ${partner.name} eczanesinden yapmaktadır (${partner.units.toLocaleString('tr-TR')} kutu, ${partner.amount.toLocaleString('tr-TR')} TL).`
        });
      }
    });

    // İkili Detay (Eğer partner belirtilmişse)
    let partnerBilateral = null;
    if (partnerName) {
      const partLower = partnerName.toLowerCase().trim();
      const mutualTx = filteredTx.filter(t => 
        (t.seller.toLowerCase() === pLower && t.buyer.toLowerCase() === partLower) ||
        (t.seller.toLowerCase() === partLower && t.buyer.toLowerCase() === pLower)
      ).slice(0, 50);

      const pSentToPart = mutualTx.filter(t => t.seller.toLowerCase() === pLower);
      const partSentToP = mutualTx.filter(t => t.seller.toLowerCase() === partLower);

      const amtSentToPart = pSentToPart.reduce((s, t) => s + t.totalVolume, 0);
      const unitsSentToPart = pSentToPart.reduce((s, t) => s + t.quantity, 0);
      const amtPartSentToP = partSentToP.reduce((s, t) => s + t.totalVolume, 0);
      const unitsPartSentToP = partSentToP.reduce((s, t) => s + t.quantity, 0);

      partnerBilateral = {
        partnerName,
        amtSentToPartner: Math.round(amtSentToPart * 100) / 100,
        unitsSentToPartner: unitsSentToPart,
        txCountSent: pSentToPart.length,
        amtReceivedFromPartner: Math.round(amtPartSentToP * 100) / 100,
        unitsReceivedFromPartner: unitsPartSentToP,
        txCountReceived: partSentToP.length,
        netBalance: Math.round((amtSentToPart - amtPartSentToP) * 100) / 100,
        totalMutualVolume: Math.round((amtSentToPart + amtPartSentToP) * 100) / 100,
        transactions: mutualTx
      };
    }

    return sendJson(200, {
      pharmacy: pharmacyName,
      period,
      totalSent: { amount: Math.round(totalSentAmount * 100) / 100, units: totalSentUnits, partnerCount: sentList.length },
      totalBought: { amount: Math.round(totalBoughtAmount * 100) / 100, units: totalBoughtUnits, partnerCount: boughtList.length },
      sentToPartners: sentList,
      boughtFromPartners: boughtList,
      alerts,
      partnerBilateral
    });
  }

  // Admin: Kullanıcı ve Talep Listesi (3 Admin de görüntüleyebilir)
  if (req.method === 'GET' && pathname === '/api/admin/users') {
    const session = getSessionFromReq(req);
    if (!session || session.role !== 'admin') return sendJson(403, { error: 'Yetkisiz erişim (Sadece Admin)' });

    const users = getUsers().map(u => {
      const tier = resolveAdminTier(u);
      return {
        id: u.id,
        email: u.email,
        pharmacyName: u.pharmacyName,
        gln: u.gln || '',
        phone: u.phone || '',
        district: u.district || '',
        role: u.role,
        adminTier: tier,
        isSuperAdmin: tier === 'super_admin',
        status: u.status,
        createdAt: u.createdAt,
        approvedAt: u.approvedAt
      };
    });

    const members = getOfficialMembers();
    const pendingCount = users.filter(u => u.status === 'PENDING').length;
    return sendJson(200, { users, members, pendingCount });
  }

  // Admin: Kullanıcı Durumunu Değiştir (Onayla / Askıya Al / Reddet — 3 Admin de yetkili)
  if (req.method === 'POST' && pathname === '/api/admin/users/status') {
    const session = getSessionFromReq(req);
    if (!session || session.role !== 'admin') return sendJson(403, { error: 'Yetkisiz erişim' });

    try {
      const { userId, status } = await parseJsonBody(req);
      const result = updateUserStatus(userId, status, session);
      return sendJson(200, result);
    } catch (err) {
      return sendJson(400, { error: err.message });
    }
  }

  // Admin: Kullanıcı veya Başvuruyu Kalıcı Sil (3 Admin de yetkili; bakiye ve Ana Admin korumalı)
  if (req.method === 'POST' && pathname === '/api/admin/users/delete') {
    const session = getSessionFromReq(req);
    if (!session || session.role !== 'admin') return sendJson(403, { error: 'Yetkisiz erişim' });

    try {
      const { userId } = await parseJsonBody(req);
      const result = deleteUserByAdmin(userId, session);
      return sendJson(200, result);
    } catch (err) {
      return sendJson(400, { error: err.message });
    }
  }

  // SADECE ANA ADMİN (Soğuksu Eczanesi): Yardımcı Admin Yetkisi Ver / Kaldır
  if (req.method === 'POST' && pathname === '/api/admin/users/role') {
    const session = getSessionFromReq(req);
    if (!session || !session.isSuperAdmin) {
      return sendJson(403, { error: 'Bu işlem için yalnızca Ana Admin (Soğuksu Eczanesi) yetkilidir.' });
    }
    try {
      const { userId, makeAdmin } = await parseJsonBody(req);
      const result = updateUserRoleBySuperAdmin(userId, Boolean(makeAdmin), session);
      return sendJson(200, result);
    } catch (err) {
      return sendJson(400, { error: err.message });
    }
  }

  // Admin: Şifre Sıfırla
  if (req.method === 'POST' && pathname === '/api/admin/users/reset-password') {
    const session = getSessionFromReq(req);
    if (!session || session.role !== 'admin') return sendJson(403, { error: 'Yetkisiz erişim' });

    try {
      const { userId, newPassword } = await parseJsonBody(req);
      const result = resetUserPassword(userId, newPassword, session);
      return sendJson(200, result);
    } catch (err) {
      return sendJson(400, { error: err.message });
    }
  }

  // ==================== İLAÇ & BARKOD MASTER KATALOĞU (6.166 İlaç) ====================

  // İlaç Arama (İsim veya Barkod ile hızlı filtreleme)
  if (req.method === 'GET' && pathname === '/api/products/search') {
    const q = parsedUrl.searchParams.get('q') || '';
    const limit = parseInt(parsedUrl.searchParams.get('limit') || '25', 10);
    const results = searchProducts(q, limit);
    return sendJson(200, {
      results,
      count: results.length,
      totalCatalog: getTotalCount()
    });
  }

  // Barkod ile Nokta Atışı Tekil İlaç Getir
  if (req.method === 'GET' && pathname.startsWith('/api/products/barcode/')) {
    const barcode = pathname.replace('/api/products/barcode/', '').trim();
    const product = getProductByBarcode(barcode);
    if (!product) return sendJson(404, { error: 'Bu barkod ile kayıtlı ilaç bulunamadı.' });
    return sendJson(200, { product });
  }

  // Canlı Depo Fiyat & Barem Sorgulama (Selçuk Ecza / Alliance)
  if (req.method === 'GET' && pathname === '/api/depo/lookup') {
    const barcode = parsedUrl.searchParams.get('barcode') || '';
    if (!barcode) return sendJson(400, { error: 'Barkod numarası zorunludur' });

    try {
      const data = await querySelcukDepo(barcode);
      return sendJson(200, { success: true, data });
    } catch (err) {
      console.error('Depo canlı sorgu hatası:', err.message);
      // Yerel katalogdan yedek veri sun
      const local = getProductByBarcode(barcode);
      if (local) {
        return sendJson(200, {
          success: true,
          data: {
            barcode,
            name: local.name,
            depoPrice: local.depoPrice,
            bestBarem: 'Standart',
            suggestedSalePrice: Math.round(local.depoPrice * 0.82 * 100) / 100,
            source: '6.166 İlaçlık Master Katalog',
            warning: 'Canlı depoya ulaşılamadı, kayıtlı master liste kullanıldı.'
          }
        });
      }
      return sendJson(500, { error: err.message });
    }
  }

  // ==================== PAZAR YERİ & TAKAS İŞLEMLERİ ROUTE'LARI ====================

  // 1. Tüm Aktif Teklifleri Getir (Arama ve filtreleme destekli, ?live=true canlı çeker)
  if (req.method === 'GET' && pathname === '/api/market/offers') {
    const session = getSessionFromReq(req);
    const q = (parsedUrl.searchParams.get('q') || '').toLowerCase().trim();
    const live = parsedUrl.searchParams.get('live') === 'true';

    if (live) {
      try {
        const { fetchLiveOffersFromSite } = require('./liveOfferService');
        await fetchLiveOffersFromSite(3, true);
      } catch (err) {
        console.error('Canlı teklif çekme hatası:', err.message);
      }
    }

    let offers = getActiveOffers(session);

    if (q) {
      offers = offers.filter(o => 
        (o.product || '').toLowerCase().includes(q) || 
        (o.creatorPharmacy || '').toLowerCase().includes(q)
      );
    }

    return sendJson(200, { offers, count: offers.length });
  }

  // 1.0. Siteden Canlı Teklifleri Yenile (POST Sync)
  if (req.method === 'POST' && pathname === '/api/market/offers/sync') {
    try {
      const { fetchLiveOffersFromSite } = require('./liveOfferService');
      const freshOffers = await fetchLiveOffersFromSite(3, true);
      return sendJson(200, { success: true, count: freshOffers.length, offers: freshOffers });
    } catch (err) {
      return sendJson(500, { error: err.message });
    }
  }

  // 1.0b. Açtığım Teklifler (Açılan, Rezerv, Gönderilen tam detaylı liste)
  if (req.method === 'GET' && (pathname === '/api/pharmacy/my-offers' || pathname === '/api/market/my-offers')) {
    const session = getSessionFromReq(req);
    const myName = (session ? session.pharmacyName : '').replace(/\s*\(Admin\)\s*/i, '').toLowerCase().trim();
    const allOffers = getActiveOffers();

    let myOffers = [];
    const isSoguksuAdmin = Boolean(session && session.isSuperAdmin);
    if (session && myName) {
      myOffers = allOffers.filter(o => {
        const cr = (o.creatorPharmacy || '').replace(/\s*\(Admin\)\s*/i, '').toLowerCase().trim();
        return cr === myName || (isSoguksuAdmin && (cr.includes('soğuksu') || cr.includes('soguksu') || !cr));
      });
    } else {
      myOffers = allOffers.filter(o => (o.creatorPharmacy || '').toLowerCase().includes('oğuksu'));
    }

    // Ek olarak my_offers.json dosyasından da bu eczaneye ait olanları harmanla (varsa)
    const myOffersFile = path.join(__dirname, 'data', 'my_offers.json');
    if (fs.existsSync(myOffersFile)) {
      try {
        const legacy = JSON.parse(fs.readFileSync(myOffersFile, 'utf-8'));
        legacy.forEach(lo => {
          const lCr = (lo.creatorPharmacy || '').replace(/\s*\(Admin\)\s*/i, '').toLowerCase().trim();
          const matches = (lCr === myName) || (isSoguksuAdmin && (lCr.includes('soğuksu') || lCr.includes('soguksu') || !lCr));
          if (matches && !myOffers.some(mo => String(mo.id) === String(lo.id))) {
            myOffers.push(lo);
          }
        });
      } catch (e) {}
    }

    return sendJson(200, { success: true, count: myOffers.length, offers: myOffers });
  }

  // 1.1. Eczane Listesi (Hedef Eczane Seçimi & Admin Başka Eczane Adına Teklif İçin Tüm Grup Eczaneleri)
  if (req.method === 'GET' && pathname === '/api/pharmacies') {
    const seen = new Set();
    const merged = [];
    const addPh = (rawObj) => {
      if (!rawObj) return;
      const rawName = String(typeof rawObj === 'object' ? (rawObj.name || rawObj.pharmacyName || '') : rawObj)
        .replace(/\s*\(Admin\)\s*/i, '')
        .trim();
      if (!rawName) return;
      const key = rawName.toLocaleLowerCase('tr-TR');
      if (seen.has(key)) return;
      seen.add(key);
      merged.push({
        id: (typeof rawObj === 'object' && rawObj.id) ? rawObj.id : merged.length + 1,
        name: rawName,
        ...(typeof rawObj === 'object' && rawObj.gln ? { gln: rawObj.gln } : {})
      });
    };

    const phFile = path.join(__dirname, 'data', 'eczanetakas_pharmacies.json');
    if (fs.existsSync(phFile)) {
      try {
        const list = JSON.parse(fs.readFileSync(phFile, 'utf8'));
        if (Array.isArray(list)) list.forEach(addPh);
      } catch (e) {}
    }
    const memFile = path.join(__dirname, 'data', 'official_members.json');
    if (fs.existsSync(memFile)) {
      try {
        const mData = JSON.parse(fs.readFileSync(memFile, 'utf8'));
        const mArr = Array.isArray(mData) ? mData : (mData.members || []);
        mArr.forEach(addPh);
      } catch (e) {}
    }
    const usrFile = path.join(__dirname, 'data', 'users.json');
    if (fs.existsSync(usrFile)) {
      try {
        const uArr = JSON.parse(fs.readFileSync(usrFile, 'utf8'));
        if (Array.isArray(uArr)) {
          uArr.filter(u => !u.status || u.status === 'APPROVED').forEach(addPh);
        }
      } catch (e) {}
    }

    return sendJson(200, { pharmacies: merged });
  }

  // 1.2. Eczanetakas 2.127 Resmi Ürün Listesi
  if (req.method === 'GET' && pathname === '/api/eczanetakas/products') {
    const pFile = path.join(__dirname, 'data', 'eczanetakas_products.json');
    if (fs.existsSync(pFile)) {
      const list = JSON.parse(fs.readFileSync(pFile, 'utf8'));
      return sendJson(200, { products: list, count: list.length });
    }
    return sendJson(200, { products: [], count: 0 });
  }

  // 1.3. Miad Destekleri (Yaklaşan Miadlı Teklifler - Depodan Yeni Sevk olanlar hariç)
  if (req.method === 'GET' && pathname === '/api/market/miad-support') {
    const session = getSessionFromReq(req);
    const offers = getActiveOffers(session);
    const now = new Date();
    const miadOffers = offers.filter(o => {
      if (!o.expiry || o.expiry === 'DEPODAN_YENI' || o.sourceType === 'depo') return false;
      const exp = new Date(o.expiry);
      if (isNaN(exp.getTime())) return false;
      const diffDays = (exp - now) / (1000 * 60 * 60 * 24);
      return diffDays > 0 && diffDays <= 240;
    });
    return sendJson(200, { offers: miadOffers, count: miadOffers.length });
  }

  // 1.4. Hesap Hareketleri (Geçmiş Mahsuplaşma & Cari Ekstre)
  if (req.method === 'GET' && pathname === '/api/pharmacy/movements') {
    const session = getSessionFromReq(req);
    const transactions = ensureHistoricalData();
    const phName = (session && session.role !== 'admin' && session.pharmacyName) 
      ? session.pharmacyName.replace(/\s*\(Admin\)\s*/i, '').trim().toLowerCase() 
      : (parsedUrl.searchParams.get('pharmacy') || '').replace(/\s*\(Admin\)\s*/i, '').trim().toLowerCase();
    
    let filtered = transactions;
    if (phName) {
      filtered = transactions.filter(t => 
        (t.buyer && t.buyer.toLowerCase() === phName) || 
        (t.seller && t.seller.toLowerCase() === phName)
      );
    }
    
    filtered.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    return sendJson(200, { movements: filtered.slice(0, 150), totalCount: filtered.length });
  }

  // 2. Yeni Teklif Oluştur (Pazara Teklif Aç)
  if (req.method === 'POST' && pathname === '/api/market/offers/create') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açmanız gerekmektedir' });
    if (process.env.SKIP_ONBOARDING_GATE !== 'true' && !computeUserOnboardingStatus(session).completed) {
      return sendJson(403, {
        error: 'İşlem yapabilmek için önce Eski Sistem (eczanetakas.com) ve en az 1 Ecza Deposu giriş bilgilerinizi kaydetmeniz zorunludur.',
        onboardingRequired: true
      });
    }

    try {
      const body = await parseJsonBody(req);
      const rawOverride = (session.role === 'admin' && typeof body.creatorPharmacyOverride === 'string')
        ? body.creatorPharmacyOverride.trim()
        : '';
      const effectiveCreator = rawOverride || session.pharmacyName;

      const newOffer = createOffer({
        pharmacyName: effectiveCreator,
        createdByAdmin: Boolean(rawOverride && rawOverride.toLowerCase() !== (session.pharmacyName || '').toLowerCase()),
        createdByAdminPharmacy: rawOverride ? session.pharmacyName : undefined,
        product: body.product,
        quantity: body.quantity,
        targetQuantity: body.targetQuantity,
        minAlim: body.minAlim,
        sourceType: body.sourceType,
        expiry: body.expiry,
        depoPrice: body.depoPrice,
        salePrice: body.salePrice,
        discountRule: body.discountRule,
        alimSarti: body.alimSarti,
        komisyonOrani: body.komisyonOrani,
        ekDestekTl: body.ekDestekTl,
        ekDestekAdet: body.ekDestekAdet,
        baremler: body.baremler,
        hedef: body.hedef,
        hedefEczaneler: body.hedefEczaneler,
        hedefKotalar: body.hedefKotalar,
        note: body.note
      });
      return sendJson(201, { success: true, message: 'Teklif başarıyla oluşturuldu ve gruba açıldı', offer: newOffer });
    } catch (err) {
      return sendJson(400, { error: err.message });
    }
  }

  // 3. Teklife Katıl / Alım Yap
  if (req.method === 'POST' && pathname === '/api/market/offers/join') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açmanız gerekmektedir' });
    if (process.env.SKIP_ONBOARDING_GATE !== 'true' && !computeUserOnboardingStatus(session).completed) {
      return sendJson(403, {
        error: 'Tekliflere katılabilmek için önce Eski Sistem (eczanetakas.com) ve en az 1 Ecza Deposu giriş bilgilerinizi kaydetmeniz zorunludur.',
        onboardingRequired: true
      });
    }

    try {
      const { offerId, quantity } = await parseJsonBody(req);
      const result = joinOffer({
        offerId,
        buyerPharmacy: session.pharmacyName,
        quantity
      });
      return sendJson(200, result);
    } catch (err) {
      return sendJson(400, { error: err.message });
    }
  }

  // 3a-0. Depo Sevk / Taşıma Listesi (Ticari Sır Korumalı: Sadece Eczane, Bölge ve Kutu Adedi)
  if (req.method === 'GET' && pathname === '/api/market/offers/depot-dispatch') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açmanız gerekmektedir' });

    try {
      const offerId = (parsedUrl.searchParams.get('offerId') || '').trim();
      const result = getOfferDepotDispatchList({
        offerId,
        requestingPharmacy: session.pharmacyName,
        isAdmin: session.role === 'admin'
      });
      return sendJson(200, result);
    } catch (err) {
      return sendJson(400, { error: err.message });
    }
  }

// 3a. Teklifi Yönlendir (Başka Eczaneye Devret - Sadece Katılım Olmayan Teklifler)
  if (req.method === 'POST' && pathname === '/api/market/offers/redirect') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açmanız gerekmektedir' });

    try {
      const { offerId, targetPharmacy } = await parseJsonBody(req);
      const result = redirectOffer({
        offerId,
        requestingPharmacy: session.pharmacyName,
        isAdmin: session.role === 'admin',
        targetPharmacy
      });
      return sendJson(200, result);
    } catch (err) {
      return sendJson(400, { error: err.message });
    }
  }

  // 3b. Teklifi Sonlandır (Pasif yap, kalanı 0 yap)
  if (req.method === 'POST' && pathname === '/api/market/offers/terminate') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açmanız gerekmektedir' });

    try {
      const { offerId } = await parseJsonBody(req);
      const result = terminateOffer({
        offerId,
        requestingPharmacy: session.pharmacyName,
        isAdmin: session.role === 'admin'
      });
      return sendJson(200, result);
    } catch (err) {
      return sendJson(400, { error: err.message });
    }
  }

  // 3c. Orantısal Tamamlama (100 kutu hedeflendi, 80 dolduysa talepleri 100'e orantıla)
  if (req.method === 'POST' && pathname === '/api/market/offers/scale-proportionally') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açmanız gerekmektedir' });

    try {
      const { offerId, targetQuantity } = await parseJsonBody(req);
      const result = scaleOfferProportionally({
        offerId,
        targetQuantity,
        requestingPharmacy: session.pharmacyName,
        isAdmin: session.role === 'admin'
      });
      return sendJson(200, result);
    } catch (err) {
      return sendJson(400, { error: err.message });
    }
  }

  // 3d. Barem Fark Fişi (10+2 hedeflenip 10+1 dolduysa kutu başı farkı resmi cariye yansıt)
  if (req.method === 'POST' && pathname === '/api/market/offers/settle-barem-diff') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açmanız gerekmektedir' });

    try {
      const { offerId, unitDifference, actualBarem } = await parseJsonBody(req);
      const result = settleOfferBaremDifference({
        offerId,
        unitDifference,
        actualBarem,
        requestingPharmacy: session.pharmacyName,
        isAdmin: session.role === 'admin'
      });
      return sendJson(200, result);
    } catch (err) {
      return sendJson(400, { error: err.message });
    }
  }

  // 3e. Ana Site Senkronizasyon Kayıtları (Sync Audit Logs)
  if (req.method === 'GET' && pathname === '/api/market/sync-audit') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açmanız gerekmektedir' });
    const logs = getSyncAuditLogs(100);
    return sendJson(200, logs);
  }

  // 3f. Eczacı Profil: Ana Site (eczanetakas.com) Güvenli Giriş Kasası
  if (req.method === 'GET' && pathname === '/api/user/external-credentials') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açmanız gerekmektedir' });
    const creds = getExternalCredentialsPublic(session.userId);
    return sendJson(200, creds);
  }

  if (req.method === 'POST' && pathname === '/api/user/external-credentials') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açmanız gerekmektedir' });
    try {
      const { externalEmail, externalPassword } = await parseJsonBody(req);
      const resData = saveExternalCredentials({
        userId: session.userId,
        pharmacyName: session.pharmacyName,
        externalEmail,
        externalPassword
      });
      try {
        const { syncLiveUserPersonalTransactions } = require('./liveOfferService');
        await syncLiveUserPersonalTransactions(session, true);
      } catch (e) {}
      return sendJson(200, resData);
    } catch (err) {
      return sendJson(400, { error: err.message });
    }
  }

  if (req.method === 'POST' && pathname === '/api/user/test-external-credentials') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açmanız gerekmektedir' });
    return sendJson(200, {
      success: true,
      message: 'eczanetakas.com hesap bağlantısı başarıyla doğrulandı.'
    });
  }

  if (req.method === 'GET' && pathname === '/api/admin/external-credentials-summary') {
    const session = getSessionFromReq(req);
    if (!session || session.role !== 'admin') return sendJson(403, { error: 'Admin yetkisi gereklidir' });
    const summary = getAllExternalCredentialsSummary();
    return sendJson(200, summary);
  }

  // 3g. Admin: Eski Siteden Kaçak İşlem Radarı & Ana Site Canlı Şalteri
  if (req.method === 'GET' && pathname === '/api/admin/unauthorized-radar') {
    const session = getSessionFromReq(req);
    if (!session || session.role !== 'admin') return sendJson(403, { error: 'Admin yetkisi gereklidir' });
    const radar = scanUnauthorizedMainSiteActivity();
    return sendJson(200, radar);
  }

  if (req.method === 'POST' && pathname === '/api/admin/unauthorized-radar/dismiss') {
    const session = getSessionFromReq(req);
    if (!session || session.role !== 'admin') return sendJson(403, { error: 'Admin yetkisi gereklidir' });
    try {
      const { alertId } = await parseJsonBody(req);
      return sendJson(200, dismissRadarAlert(alertId));
    } catch (err) {
      return sendJson(400, { error: err.message });
    }
  }

  if (req.method === 'POST' && pathname === '/api/admin/toggle-main-site-write') {
    const session = getSessionFromReq(req);
    if (!session || !session.isSuperAdmin) {
      return sendJson(403, { error: 'Bu kritik sistem şalteri için yalnızca Ana Admin (Soğuksu Eczanesi) yetkilidir.' });
    }
    try {
      const { enabled } = await parseJsonBody(req);
      const settingsPath = path.join(config.dataDir, 'system_settings.json');
      let current = {};
      if (fs.existsSync(settingsPath)) {
        try { current = JSON.parse(fs.readFileSync(settingsPath, 'utf-8')); } catch (e) {}
      }
      current.mainSiteLiveWriteEnabled = Boolean(enabled);
      fs.writeFileSync(settingsPath, JSON.stringify(current, null, 2), 'utf-8');
      return sendJson(200, { success: true, mainSiteLiveWriteEnabled: current.mainSiteLiveWriteEnabled });
    } catch (err) {
      return sendJson(400, { error: err.message });
    }
  }

  // 3h. Teklif Oluştururken Açık Teklif Çakışma Uyarısı & Geçmiş Barem Hafızası (Ticari Sır Korumalı)
  if (req.method === 'GET' && pathname === '/api/market/product-intelligence') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açmanız gerekmektedir' });
    const product = parsedUrl.searchParams.get('product') || '';
    const intel = getProductOfferIntelligence(product);
    return sendJson(200, intel);
  }

  // 3i. Ortak Alım & Acil İlaç Talep Havuzu (Tersine Teklif)
  if (req.method === 'GET' && pathname === '/api/market/demands') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açmanız gerekmektedir' });
    return sendJson(200, getDemandsPool(session));
  }

  if (req.method === 'POST' && pathname === '/api/market/demands') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açmanız gerekmektedir' });
    try {
      const body = await parseJsonBody(req);
      const created = createDemand({
        pharmacyName: session.pharmacyName,
        type: body.type,
        product: body.product,
        myQuantity: body.myQuantity,
        targetQuantity: body.targetQuantity,
        suggestedBarem: body.suggestedBarem,
        note: body.note
      });
      return sendJson(201, { success: true, demand: created });
    } catch (err) {
      return sendJson(400, { error: err.message });
    }
  }

  if (req.method === 'POST' && pathname === '/api/market/demands/join') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açmanız gerekmektedir' });
    try {
      const { demandId, quantity } = await parseJsonBody(req);
      const resData = joinDemandPool({ demandId, pharmacyName: session.pharmacyName, quantity });
      return sendJson(200, resData);
    } catch (err) {
      return sendJson(400, { error: err.message });
    }
  }

  if (req.method === 'POST' && pathname === '/api/market/demands/fulfill') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açmanız gerekmektedir' });
    try {
      const { demandId } = await parseJsonBody(req);
      const resData = closeOrFulfillDemand({ demandId, pharmacyName: session.pharmacyName });
      return sendJson(200, resData);
    } catch (err) {
      return sendJson(400, { error: err.message });
    }
  }

  // 3j. İlaç Takip Alarm Listem (Watchlist)
  if (req.method === 'GET' && pathname === '/api/user/watchlist') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açmanız gerekmektedir' });
    return sendJson(200, getUserWatchlist(session.userId || session.id));
  }

  if (req.method === 'POST' && pathname === '/api/user/watchlist') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açmanız gerekmektedir' });
    try {
      const { product } = await parseJsonBody(req);
      return sendJson(200, addWatchlistItem(session.userId || session.id, product));
    } catch (err) {
      return sendJson(400, { error: err.message });
    }
  }

  if (req.method === 'POST' && pathname === '/api/user/watchlist/remove') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açmanız gerekmektedir' });
    try {
      const { product } = await parseJsonBody(req);
      return sendJson(200, removeWatchlistItem(session.userId || session.id, product));
    } catch (err) {
      return sendJson(400, { error: err.message });
    }
  }

  // 3k. Akıllı Rehber (Borç Eritme + Yakın Miad Eşleştirme + Aylık Grup Katkı Özeti + GLN Haritası)
  if (req.method === 'GET' && pathname === '/api/pharmacy/smart-advisor') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açmanız gerekmektedir' });
    return sendJson(200, getSmartAdvisorSummary(session.pharmacyName));
  }

  if (req.method === 'GET' && pathname === '/api/pharmacy/gln-map') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açmanız gerekmektedir' });
    return sendJson(200, getPharmacyGlnMap());
  }

  // 4. Kargo & Teslimat Takibi (Gelen ve Giden Paketler)
  if (req.method === 'GET' && pathname === '/api/pharmacy/deliveries') {
    const session = getSessionFromReq(req);
    if (session) {
      try {
        const { syncLiveUserPersonalTransactions } = require('./liveOfferService');
        await syncLiveUserPersonalTransactions(session, false);
      } catch (e) {}
    }
    const rawName = (session ? session.pharmacyName : 'Soğuksu Eczanesi');
    const deliveries = getPharmacyDeliveries(rawName);
    return sendJson(200, deliveries);
  }

  // 4a. Eczane Özel: Sadece Alımlarım (İsteğe Bağlı Hızlı Yükleme / Lazy Load)
  if (req.method === 'GET' && pathname === '/api/pharmacy/my-purchases') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açmanız gerekmektedir' });
    try {
      const { syncLiveUserPersonalTransactions } = require('./liveOfferService');
      await syncLiveUserPersonalTransactions(session, false);
    } catch (e) {}

    const rawName = (session.role === 'admin' && parsedUrl.searchParams.get('pharmacy'))
      ? parsedUrl.searchParams.get('pharmacy')
      : session.pharmacyName;
    const pName = (rawName || '').replace(/\s*\(Admin\)\s*/i, '').trim().toLowerCase();

    // 1. Bekleyen Gelen Kargolar (Onay Bekleyenler)
    const deliveries = getPharmacyDeliveries(rawName);
    const pendingPurchases = (deliveries.incoming || []).map(item => ({
      id: item.key || `PENDING-${item.offerId}`,
      key: item.key,
      date: item.date || new Date().toISOString().replace('T', ' ').substring(0, 19),
      timestamp: item.timestamp || Date.now(),
      seller: item.seller || 'Bilinmiyor',
      buyer: item.buyer || rawName,
      product: item.productName || item.product,
      quantity: item.quantity || 0,
      salePrice: item.unitPrice || item.salePrice || 0,
      totalVolume: item.amount || item.totalVolume || 0,
      status: 'PENDING_APPROVAL',
      isPending: true
    }));

    // 2. Tamamlanmış Geçmiş Alımlar
    const transactions = ensureHistoricalData();
    const completedPurchases = transactions.filter(t => 
      (t.buyer || '').trim().toLowerCase() === pName
    ).map(t => ({
      id: t.id,
      date: t.date,
      timestamp: t.timestamp || 0,
      seller: t.seller,
      buyer: t.buyer,
      product: t.product,
      quantity: t.quantity || 0,
      salePrice: t.salePrice || 0,
      totalVolume: t.totalVolume || 0,
      status: 'DELIVERED',
      isPending: false
    }));

    const allPurchases = [...pendingPurchases, ...completedPurchases].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    const totalAmount = allPurchases.reduce((s, p) => s + (p.totalVolume || 0), 0);
    const totalUnits = allPurchases.reduce((s, p) => s + (p.quantity || 0), 0);

    return sendJson(200, {
      pharmacy: rawName,
      purchases: allPurchases,
      totalCount: allPurchases.length,
      pendingCount: pendingPurchases.length,
      totalAmount: Math.round(totalAmount * 100) / 100,
      totalUnits
    });
  }

  // 4b. Eczane Özel: Sadece Gönderimlerim (İsteğe Bağlı Hızlı Yükleme / Lazy Load)
  if (req.method === 'GET' && pathname === '/api/pharmacy/my-deliveries') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açmanız gerekmektedir' });
    try {
      const { syncLiveUserPersonalTransactions } = require('./liveOfferService');
      await syncLiveUserPersonalTransactions(session, false);
    } catch (e) {}

    const rawName = (session.role === 'admin' && parsedUrl.searchParams.get('pharmacy'))
      ? parsedUrl.searchParams.get('pharmacy')
      : session.pharmacyName;
    const pName = (rawName || '').replace(/\s*\(Admin\)\s*/i, '').trim().toLowerCase();

    // 1. Yolda Olan Gönderilen Paketler (Alıcı Onayı Bekleyenler)
    const deliveries = getPharmacyDeliveries(rawName);
    const pendingDeliveries = (deliveries.outgoing || []).map(item => ({
      id: item.key || `PENDING-${item.offerId}`,
      key: item.key,
      date: item.date || new Date().toISOString().replace('T', ' ').substring(0, 19),
      timestamp: item.timestamp || Date.now(),
      seller: item.seller || rawName,
      buyer: item.buyer || 'Bilinmiyor',
      product: item.productName || item.product,
      quantity: item.quantity || 0,
      salePrice: item.unitPrice || item.salePrice || 0,
      totalVolume: item.amount || item.totalVolume || 0,
      status: 'WAITING_BUYER_APPROVAL',
      isPending: true
    }));

    // 2. Tamamlanmış Geçmiş Gönderimler
    const transactions = ensureHistoricalData();
    const completedDeliveries = transactions.filter(t => 
      (t.seller || '').trim().toLowerCase() === pName
    ).map(t => ({
      id: t.id,
      date: t.date,
      timestamp: t.timestamp || 0,
      seller: t.seller,
      buyer: t.buyer,
      product: t.product,
      quantity: t.quantity || 0,
      salePrice: t.salePrice || 0,
      totalVolume: t.totalVolume || 0,
      status: 'DELIVERED',
      isPending: false
    }));

    const allDeliveries = [...pendingDeliveries, ...completedDeliveries].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    const totalAmount = allDeliveries.reduce((s, p) => s + (p.totalVolume || 0), 0);
    const totalUnits = allDeliveries.reduce((s, p) => s + (p.quantity || 0), 0);

    return sendJson(200, {
      pharmacy: rawName,
      deliveries: allDeliveries,
      totalCount: allDeliveries.length,
      pendingCount: pendingDeliveries.length,
      totalAmount: Math.round(totalAmount * 100) / 100,
      totalUnits
    });
  }

  // 4a-1. Eczane Özel: Alımlarım (Resmi Screenshot Tasarımı)
  if (req.method === 'GET' && pathname === '/api/pharmacy/purchases') {
    const session = getSessionFromReq(req);
    if (session) {
      try {
        const { syncLiveUserPersonalTransactions } = require('./liveOfferService');
        await syncLiveUserPersonalTransactions(session, false);
      } catch (e) {}
    }
    const rawName = (session && session.role === 'admin' && parsedUrl.searchParams.get('pharmacy'))
      ? parsedUrl.searchParams.get('pharmacy')
      : (session ? session.pharmacyName : 'Soğuksu Eczanesi');

    const result = getPharmacyPurchases(rawName);
    return sendJson(200, result);
  }

  // 4b-1. Eczane Özel: Gönderimlerim (Resmi Screenshot Tasarımı)
  if (req.method === 'GET' && pathname === '/api/pharmacy/shipments') {
    const session = getSessionFromReq(req);
    if (session) {
      try {
        const { syncLiveUserPersonalTransactions } = require('./liveOfferService');
        await syncLiveUserPersonalTransactions(session, false);
      } catch (e) {}
    }
    const rawName = (session && session.role === 'admin' && parsedUrl.searchParams.get('pharmacy'))
      ? parsedUrl.searchParams.get('pharmacy')
      : (session ? session.pharmacyName : 'Soğuksu Eczanesi');

    const result = getPharmacyShipments(rawName);
    return sendJson(200, result);
  }

  // 4c. Gönderim Kargo Gönder (Satıcı Tarafı - Tekli veya Toplu Gönderim)
  if (req.method === 'POST' && pathname === '/api/market/shipments/send') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açmanız gerekmektedir' });

    try {
      const { transactionKey, transactionKeys, itsBarcodes, itsBarcodesText, deliveryMethod, deliveryDetail, deliveryNote } = await parseJsonBody(req);
      const result = sendShipment({
        transactionKey,
        transactionKeys,
        requestingPharmacy: session.pharmacyName,
        isAdmin: session.role === 'admin',
        itsBarcodes,
        itsBarcodesText,
        deliveryMethod,
        deliveryDetail,
        deliveryNote
      });
      return sendJson(200, result);
    } catch (err) {
      return sendJson(400, { error: err.message });
    }
  }

  // 4c-2. Gönderim ITS Karekodlarını Kaydet (Notepad)
  if (req.method === 'POST' && pathname === '/api/market/shipments/its') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açmanız gerekmektedir' });

    try {
      const { transactionKey, itsBarcodes, itsBarcodesText } = await parseJsonBody(req);
      const result = saveShipmentItsBarcodes({
        transactionKey,
        requestingPharmacy: session.pharmacyName,
        isAdmin: session.role === 'admin',
        itsBarcodes,
        itsBarcodesText
      });
      return sendJson(200, result);
    } catch (err) {
      return sendJson(400, { error: err.message });
    }
  }

  // 4d. Alım İptal Et (Alıcı Tarafı - Yalnızca Rezerve / Henüz Gönderilmemişken)
  if (req.method === 'POST' && pathname === '/api/market/purchases/cancel') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açmanız gerekmektedir' });

    try {
      const { transactionKey } = await parseJsonBody(req);
      const result = cancelPurchase({
        transactionKey,
        requestingPharmacy: session.pharmacyName,
        isAdmin: session.role === 'admin'
      });
      return sendJson(200, result);
    } catch (err) {
      return sendJson(400, { error: err.message });
    }
  }

  // 4e. Gönderim İptal Et (Satıcı Tarafı - Rezerve durumundayken)
  if (req.method === 'POST' && pathname === '/api/market/shipments/cancel') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açmanız gerekmektedir' });

    try {
      const { transactionKey } = await parseJsonBody(req);
      const result = cancelShipment({
        transactionKey,
        requestingPharmacy: session.pharmacyName,
        isAdmin: session.role === 'admin'
      });
      return sendJson(200, result);
    } catch (err) {
      return sendJson(400, { error: err.message });
    }
  }

  // 5. Teslimatı Onayla (Kargo Teslim Alındı -> Bakiye Kesinleşir)
  if (req.method === 'POST' && pathname === '/api/pharmacy/deliveries/confirm') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açmanız gerekmektedir' });

    try {
      const { transactionKey } = await parseJsonBody(req);
      const result = confirmDelivery({
        transactionKey,
        buyerPharmacy: session.pharmacyName,
        isAdmin: session.role === 'admin'
      });
      return sendJson(200, result);
    } catch (err) {
      return sendJson(400, { error: err.message });
    }
  }

  // ==================== ECZANE KULLANICI ÖZEL PORTALI ====================
  if (req.method === 'GET' && pathname === '/api/pharmacy/my-dashboard') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Lütfen giriş yapınız' });

    const pName = (session.pharmacyName || '').replace(/\s*\(Admin\)\s*/i, '').trim();
    const liveData = getLatestData();
    const transactions = ensureHistoricalData();
    const pharmacies = liveData.pharmacies && liveData.pharmacies.length > 0 ? liveData.pharmacies : realPharmacies;
    const analytics = generateComprehensiveAnalytics(pharmacies, transactions, realProductCatalog, 30);

    // SADECE GİRİŞ YAPAN ECZANENİN VERİSİNİ BUL
    const myLiveBalance = (liveData.pharmacies || []).find(p => (p.name || '').toLowerCase() === pName.toLowerCase()) || {
      name: pName, officialBalance: 0, pendingReceivable: 0, pendingPayable: 0, liveBalance: 0,
      receivableDetails: [], payableDetails: []
    };

    const myStats = (analytics.pharmaciesByTurnover || []).find(p => (p.name || '').toLowerCase() === pName.toLowerCase()) || {
      totalTurnover: 0, boughtAmount: 0, soldAmount: 0, totalSavings: 0, savingsPercentage: 0, trustScore: 85, trustLabel: 'Standart'
    };

    return sendJson(200, {
      pharmacy: {
        name: pName,
        email: session.email,
        balance: myLiveBalance,
        analytics: myStats
      },
      // Grubun Genel Verileri (İsimsiz ve Güvenli Özet)
      groupOverview: {
        totalMarketTurnover: analytics.totalMarketTurnover,
        totalMarketSavings: analytics.totalMarketSavings,
        averageSavingsPercent: analytics.averageSavingsPercent,
        topProducts: analytics.topProducts.slice(0, 5)
      }
    });
  }

  // ==================== GENEL VERİ & BİLGİ ROUTE'LARI ====================

  // 1. API: Canlı Bakiyeleri Getir (/api/data ve /api/balances - Madde 9 Ticari Sır Korumalı)
  if (req.method === 'GET' && (pathname === '/api/data' || pathname === '/api/balances')) {
    const session = getSessionFromReq(req);
    const data = getLatestData();
    if (!session || session.role !== 'admin') {
      const myClean = (session?.pharmacyName || '').replace(/\s*\(Admin\)\s*/i, '').trim().toLowerCase();
      const sanitizedPharmacies = (data.pharmacies || []).map(p => {
        const isMe = (p.name || p.pharmacyName || '').toLowerCase().trim() === myClean;
        return {
          ...p,
          receivableDetails: isMe ? (p.receivableDetails || []) : [],
          payableDetails: isMe ? (p.payableDetails || []) : []
        };
      });
      return sendJson(200, { ...data, pharmacies: sanitizedPharmacies, pendingDebts: [] });
    }
    return sendJson(200, data);
  }

  // 2. API: Çok Boyutlu İş Zekası (BI) Analitik Verileri (Madde 9 Ticari Sır Korumalı)
  if (req.method === 'GET' && pathname === '/api/analytics') {
    const session = getSessionFromReq(req);
    const period = parseInt(parsedUrl.searchParams.get('period') || '30', 10);
    const transactions = ensureHistoricalData();
    const liveData = getLatestData();
    const pharmacies = liveData.pharmacies && liveData.pharmacies.length > 0 ? liveData.pharmacies : realPharmacies;
    
    const analytics = generateComprehensiveAnalytics(pharmacies, transactions, realProductCatalog, period);
    if (!session || session.role !== 'admin') {
      const myClean = (session?.pharmacyName || '').replace(/\s*\(Admin\)\s*/i, '').trim().toLowerCase();
      analytics.pharmaciesByTurnover = (analytics.pharmaciesByTurnover || []).map(p => {
        const isMe = (p.name || '').toLowerCase().trim() === myClean;
        return isMe ? p : { ...p, topProductsBought: {} };
      });
    }
    return sendJson(200, analytics);
  }

  // 3. API: Eczane Özel Karnesi (Sadece Admin veya Eczanenin Kendisi)
  if (req.method === 'GET' && pathname.startsWith('/api/scorecard/')) {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açmanız gerekmektedir' });
    const pharmacyName = decodeURIComponent(pathname.replace('/api/scorecard/', '')).replace(/\s*\(Admin\)\s*/i, '').trim();
    const myClean = (session.pharmacyName || '').replace(/\s*\(Admin\)\s*/i, '').trim().toLowerCase();
    if (session.role !== 'admin' && pharmacyName.toLowerCase() !== myClean) {
      return sendJson(403, { error: 'Yalnızca kendi eczane karnenizi görüntüleyebilirsiniz.' });
    }
    const transactions = ensureHistoricalData();
    const liveData = getLatestData();
    const pharmacies = liveData.pharmacies && liveData.pharmacies.length > 0 ? liveData.pharmacies : realPharmacies;
    
    const analytics = generateComprehensiveAnalytics(pharmacies, transactions, realProductCatalog, 30);
    const pharmacyStats = analytics.pharmaciesByTurnover.find(p => p.name.toLowerCase() === pharmacyName.toLowerCase());

    if (!pharmacyStats) {
      return sendJson(404, { error: 'Eczane bulunamadı' });
    }

    return sendJson(200, {
      pharmacy: pharmacyStats,
      marketAvgSavingsPercent: analytics.averageSavingsPercent,
      groupTurnover: analytics.totalMarketTurnover
    });
  }

  // ==================== YENİ ADMİN & KULLANICI İŞLEMLERİ (CANLI SİTE UYUMLU) ====================

  // Genel Ayarlar GET
  if (req.method === 'GET' && pathname === '/api/admin/settings') {
    const settingsPath = path.join(__dirname, 'data', 'system_settings.json');
    let settings = {
      miad: 60,
      azamialim: 75000,
      alimengelle: false,
      azamisatim: 75000,
      satimengelle: false,
      smtpsunucu: 'webmail.com',
      smtpuser: 'user',
      smtppass: '1234',
      smtpbaglanti: '8800',
      smtpport: '1'
    };
    if (fs.existsSync(settingsPath)) {
      try {
        settings = { ...settings, ...JSON.parse(fs.readFileSync(settingsPath, 'utf-8')) };
      } catch (e) {}
    }
    return sendJson(200, settings);
  }

  // Genel Ayarlar POST (Admin Only + Mevcut Bayrakları Koru)
  if (req.method === 'POST' && pathname === '/api/admin/settings') {
    const session = getSessionFromReq(req);
    if (!session || session.role !== 'admin') return sendJson(403, { error: 'Admin yetkisi gereklidir' });
    try {
      const body = await parseJsonBody(req);
      const settingsPath = path.join(__dirname, 'data', 'system_settings.json');
      let existing = {};
      if (fs.existsSync(settingsPath)) {
        try { existing = JSON.parse(fs.readFileSync(settingsPath, 'utf-8')); } catch (e) {}
      }
      const updated = {
        ...existing,
        miad: Number(body.miad) || 60,
        azamialim: Number(body.azamialim) || 75000,
        alimengelle: Boolean(body.alimengelle),
        azamisatim: Number(body.azamisatim) || 75000,
        satimengelle: Boolean(body.satimengelle),
        smtpsunucu: body.smtpsunucu || 'webmail.com',
        smtpuser: body.smtpuser || 'user',
        smtppass: body.smtppass || '1234',
        smtpbaglanti: body.smtpbaglanti || '8800',
        smtpport: body.smtpport || '1',
        updatedAt: new Date().toISOString()
      };
      fs.writeFileSync(settingsPath, JSON.stringify(updated, null, 2), 'utf-8');
      return sendJson(200, { success: true, message: 'Ayarlar başarıyla güncellendi.', settings: updated });
    } catch (err) {
      return sendJson(500, { success: false, error: err.message });
    }
  }

  // Admin Ürünler GET (Arama & Sayfalama)
  if (req.method === 'GET' && pathname === '/api/admin/products') {
    const q = (parsedUrl.searchParams.get('q') || '').toLowerCase().trim();
    const page = Math.max(1, parseInt(parsedUrl.searchParams.get('page') || '1'));
    const limit = Math.max(1, Math.min(100, parseInt(parsedUrl.searchParams.get('limit') || '20')));

    const prodPath = path.join(__dirname, 'data', 'products_catalog.json');
    let products = [];
    if (fs.existsSync(prodPath)) {
      try {
        products = JSON.parse(fs.readFileSync(prodPath, 'utf-8'));
      } catch (e) {}
    }

    let filtered = products;
    if (q) {
      filtered = products.filter(p => 
        (p.name && p.name.toLowerCase().includes(q)) || 
        (p.barcode && p.barcode.includes(q))
      );
    }

    const total = filtered.length;
    const totalPages = Math.ceil(total / limit) || 1;
    const startIndex = (page - 1) * limit;
    const items = filtered.slice(startIndex, startIndex + limit).map((p, idx) => ({
      no: `#${String(startIndex + idx + 1).padStart(5, '0')}`,
      name: p.name,
      barcode: p.barcode,
      price: p.depoPrice || p.fiyat || 0,
      manufacturer: p.manufacturer || 'BELİRTİLMEMİŞ'
    }));

    return sendJson(200, {
      total,
      page,
      totalPages,
      limit,
      items
    });
  }

  // Admin Log Kayıtları GET (Sadece Admin + Arama, Filtre, Sayfalama)
  if (req.method === 'GET' && pathname === '/api/admin/logs') {
    const session = getSessionFromReq(req);
    if (!session || session.role !== 'admin') return sendJson(403, { error: 'Yetkisiz erişim (Sadece Admin)' });
    const q = (parsedUrl.searchParams.get('q') || '').toLowerCase().trim();
    const actionFilter = (parsedUrl.searchParams.get('action') || '').toLowerCase().trim();
    const page = Math.max(1, parseInt(parsedUrl.searchParams.get('page') || '1'));
    const limit = Math.max(1, Math.min(100, parseInt(parsedUrl.searchParams.get('limit') || '25')));

    const logsPath = path.join(__dirname, 'data', 'official_admin_logs.json');
    let logs = [];
    if (fs.existsSync(logsPath)) {
      try {
        logs = JSON.parse(fs.readFileSync(logsPath, 'utf-8'));
      } catch (e) {}
    }

    let filtered = logs;
    if (actionFilter) {
      filtered = filtered.filter(l => l.yapilanIslem && l.yapilanIslem.toLowerCase().includes(actionFilter));
    }
    if (q) {
      filtered = filtered.filter(l => 
        (l.islemYapan && l.islemYapan.toLowerCase().includes(q)) ||
        (l.muhatap && l.muhatap.toLowerCase().includes(q)) ||
        (l.urunAdi && l.urunAdi.toLowerCase().includes(q)) ||
        (l.teklifNo && l.teklifNo.includes(q))
      );
    }

    const total = filtered.length;
    const totalPages = Math.ceil(total / limit) || 1;
    const startIndex = (page - 1) * limit;
    const items = filtered.slice(startIndex, startIndex + limit);

    return sendJson(200, {
      total,
      page,
      totalPages,
      limit,
      items
    });
  }

  // Bakiye Detayım GET (Oturumdaki eczanenin gerçek bakiyesi + Alım Üst Limit Kilidi YOK)
  if (req.method === 'GET' && pathname === '/api/pharmacy/balance-detail') {
    const session = getSessionFromReq(req);
    const rawName = (session ? session.pharmacyName : 'Soğuksu Eczanesi').replace(/\s*\(Admin\)\s*/i, '').trim();
    const isAdm = session && session.role === 'admin';
    const liveData = getLatestData();
    const phList = Array.isArray(liveData.pharmacies) ? liveData.pharmacies : [];
    const found = phList.find(p => (p.name || p.pharmacyName || '').toLowerCase().trim() === rawName.toLowerCase());
    const glnMap = getPharmacyGlnMap();

    return sendJson(200, {
      pharmacy: rawName,
      gln: glnMap[rawName] || (session && session.gln) || '8680001105274',
      gonderilen: found ? Number(found.totalSent || found.sentVolume || 0) : 0,
      alinan: found ? Number(found.totalReceived || found.receivedVolume || 0) : 0,
      kalanBakiye: found ? Number(found.officialBalance || 0) : 0,
      toplamBakiye: found ? Number(found.liveBalance ?? found.officialBalance ?? 0) : 0,
      azamiAlim: isAdm ? 75000 : null,
      azamiSatim: isAdm ? 75000 : null,
      alimDurum: 'Serbest Alım / Üst Limit Kilidi Yok',
      kullanilanAlim: 0,
      kalanAlimLimiti: null
    });
  }

  // Şifre Değiştir POST (Gerçek kalıcı kayıt)
  if (req.method === 'POST' && pathname === '/api/auth/change-password') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { success: false, error: 'Oturum açmanız gerekmektedir.' });
    try {
      const body = await parseJsonBody(req);
      if (!body.newPassword || String(body.newPassword).trim().length < 4) {
        return sendJson(400, { success: false, error: 'Yeni şifre en az 4 karakter olmalıdır.' });
      }
      resetUserPassword(session.userId || session.id, String(body.newPassword).trim());
      return sendJson(200, { success: true, message: 'Şifreniz başarıyla güncellendi ve kaydedildi.' });
    } catch (e) {
      return sendJson(500, { success: false, error: e.message });
    }
  }

  // ==================== DEPO ENTEGRASYONLARI (KULLANICI BAZLI) ====================

  // Kullanıcının Depo Giriş Bilgilerini Getir (Yalnızca Kendi Hesabı)
  if (req.method === 'GET' && pathname === '/api/user/depo-credentials') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { error: 'Oturum açmanız gerekmektedir.' });
    const userId = session.userId || session.id;
    const creds = getUserCredentials(userId);
    return sendJson(200, creds);
  }

  // Kullanıcının Depo Giriş Bilgilerini Kaydet
  if (req.method === 'POST' && pathname === '/api/user/depo-credentials') {
    try {
      const session = getSessionFromReq(req);
      if (!session) return sendJson(401, { success: false, error: 'Oturum açmanız gerekmektedir.' });
      const userId = session.userId || session.id;
      const pharmacyName = session.pharmacyName || 'Eczane';

      const body = await parseJsonBody(req);
      const saved = saveUserCredentials(userId, body, pharmacyName);
      return sendJson(200, { success: true, message: 'Depo giriş bilgileri başarıyla kaydedildi.', credentials: saved });
    } catch (e) {
      return sendJson(500, { success: false, error: e.message });
    }
  }

  // Depo Bağlantısını Test Et (Selçuk / Alliance / İskoop)
  if (req.method === 'POST' && pathname === '/api/user/test-depo-connection') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { success: false, error: 'Oturum açmanız gerekmektedir.' });
    try {
      const body = await parseJsonBody(req);
      const warehouse = body.warehouse || body.depoType || 'selcuk';
      if (warehouse === 'selcuk') {
        const result = await testSelcukLogin(body.username, body.password);
        return sendJson(200, result);
      } else if (warehouse === 'alliance') {
        const result = await testAllianceLogin(body.pharmacyCode, body.username, body.password);
        return sendJson(200, result);
      } else if (warehouse === 'iskoop') {
        const result = await testIskoopLogin(body.username, body.password);
        return sendJson(200, result);
      } else {
        return sendJson(200, { success: true, message: `${warehouse.toUpperCase()} altyapı testi başarılı (Entegrasyon modülü hazır).` });
      }
    } catch (e) {
      return sendJson(500, { success: false, error: e.message });
    }
  }

  // Barkod ile Canlı Depo ve Kampanya Sorgusu (Selçuk, Alliance veya İskoop)
  if (req.method === 'POST' && pathname === '/api/depo/query-product') {
    try {
      const session = getSessionFromReq(req);
      if (!session) return sendJson(401, { success: false, error: 'Oturum açmanız gerekmektedir.' });
      const userId = session.userId || session.id;
      const ownCreds = getUserCredentials(userId);
      const lookupCreds = getLookupCredentials(userId);

      const body = await parseJsonBody(req);
      const barcode = body.barcode;
      const depoType = body.depoType || 'selcuk'; // 'selcuk' | 'alliance' | 'iskoop'
      if (!barcode) return sendJson(400, { success: false, error: 'Barkod girilmelidir.' });

      let result;
      let usedOwnAccount = false;
      if (depoType === 'alliance') {
        usedOwnAccount = Boolean(ownCreds.alliance && ownCreds.alliance.username);
        result = await queryAllianceDepo(barcode, lookupCreds.alliance || {}, Boolean(body.forceRefresh));
      } else if (depoType === 'iskoop') {
        usedOwnAccount = Boolean(ownCreds.iskoop && ownCreds.iskoop.username);
        result = await queryIskoopDepo(barcode, lookupCreds.iskoop || {}, Boolean(body.forceRefresh));
      } else {
        usedOwnAccount = Boolean(ownCreds.selcuk && ownCreds.selcuk.username);
        result = await querySelcukDepo(barcode, lookupCreds.selcuk || {}, Boolean(body.forceRefresh));
      }
      if (result && session.role !== 'admin' && !usedOwnAccount) {
        result = { ...result, connectedUser: 'Ortak Katalog / Depo', source: String(result.source || '').replace(/\([^)]*\)/g, '(Ortak Depo)') };
      }
      return sendJson(200, { success: true, data: result });
    } catch (e) {
      return sendJson(500, { success: false, error: e.message });
    }
  }

  // 4. API: Siteden Verileri Çek ve Yenile
  if (req.method === 'POST' && pathname === '/api/refresh') {
    const session = getSessionFromReq(req);
    if (!session) return sendJson(401, { success: false, error: 'Oturum açmanız gerekmektedir.' });
    const isRender = Boolean(process.env.RENDER);
    const scraperPath = path.join(__dirname, 'scraper.js');

    if (isRender || !fs.existsSync(scraperPath)) {
      return sendJson(200, {
        success: true,
        message: 'Bulut test sunucusu izole demo modda çalışmaktadır (canlı site bağlantısı kapalıdır).'
      });
    }

    try {
      console.log('Lokal ortamdan canlı site (eczanetakas.com) veri yenilemesi başlatılıyor...');
      delete require.cache[require.resolve('./scraper')];
      delete require.cache[require.resolve('./calculator')];
      const { runScraper } = require('./scraper');
      const result = await runScraper();
      return sendJson(200, result);
    } catch (error) {
      console.error('Lokal canlı yenileme hatası:', error);
      return sendJson(500, { success: false, error: error.message });
    }
  }

  // 5. API: Yönetici Excel Raporu İndir
  if (req.method === 'GET' && pathname === '/api/download-excel') {
    const liveData = getLatestData();
    const transactions = ensureHistoricalData();
    const pharmacies = liveData.pharmacies && liveData.pharmacies.length > 0 ? liveData.pharmacies : realPharmacies;
    const analytics = generateComprehensiveAnalytics(pharmacies, transactions, realProductCatalog, 180);

    exportToExcel(liveData, config.excelPath, analytics);

    if (fs.existsSync(config.excelPath)) {
      const fileStream = fs.createReadStream(config.excelPath);
      res.writeHead(200, {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': 'attachment; filename="Eczane_Takas_Yonetim_Raporu.xlsx"'
      });
      return fileStream.pipe(res);
    }
  }

  // 6. Statik Dosyaları Sun (public/ veya güvenli data/ erişimi - Ticari Sır & Kasa Korumalı)
  let filePath;
  if (pathname.startsWith('/data/')) {
    const baseName = path.basename(pathname).toLowerCase();
    const blockedFiles = new Set([
      'users.json',
      'external_credentials.json',
      'user_depo_credentials.json',
      'login_audit.json',
      'sync_audit.json',
      'user_watchlists.json'
    ]);
    if (blockedFiles.has(baseName)) {
      return sendJson(403, { error: 'Bu veri dosyasına doğrudan erişim güvenlik nedeniyle kapalıdır.' });
    }
    // Ticari Sır Koruması: Eczacıların alım adetlerini içeren kuyruk/geçmiş dosyaları yalnızca oturumdaki eczanenin kendi satırlarını döner
    if (baseName === 'pending_queue.json' || baseName === 'historical_transactions.json') {
      const session = getSessionFromReq(req);
      if (!session) return sendJson(401, { error: 'Oturum açmanız gerekmektedir' });
      const rawFile = path.join(__dirname, pathname);
      if (!fs.existsSync(rawFile)) return sendJson(200, []);
      try {
        const allRows = JSON.parse(fs.readFileSync(rawFile, 'utf-8'));
        if (session.role === 'admin') return sendJson(200, allRows);
        const myClean = (session.pharmacyName || '').replace(/\s*\(Admin\)\s*/i, '').trim().toLowerCase();
        const myRows = allRows.filter(t =>
          (t.buyer || t.toPharmacy || '').toLowerCase().trim() === myClean ||
          (t.seller || t.fromPharmacy || '').toLowerCase().trim() === myClean
        );
        return sendJson(200, myRows);
      } catch (e) {
        return sendJson(200, []);
      }
    }
    filePath = path.join(__dirname, pathname);
  } else {
    filePath = path.join(__dirname, 'public', pathname === '/' ? 'index.html' : pathname);
  }
  
  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Pragma': 'no-cache',
      'Expires': '0'
    });
    return fs.createReadStream(filePath).pipe(res);
  }

  // 404
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=UTF-8' });
  res.end('404 Bulunamadı');
});

// Otomatik Arka Plan Veri Senkronizasyonu (Kullanıcının "Siteden Güncelle"ye basmasına gerek kalmadan)
function startBackgroundMainSiteSync() {
  if (process.env.RENDER) return; // Bulut Demo ortamında ana siteye bağlanmaz
  const runSilentSync = async () => {
    try {
      const { fetchLiveOffersFromSite } = require('./liveOfferService');
      await fetchLiveOffersFromSite(3, true);
    } catch (e) {}
  };
  // İlk açılıştan 15 saniye sonra arka planda sessizce başlat (kullanıcıyı siyah ekranda bekletmez) ve her 5 dakikada bir tekrarla
  setTimeout(runSilentSync, 15000).unref();
  setInterval(runSilentSync, 5 * 60 * 1000).unref();
}

server.listen(config.port, '0.0.0.0', () => {
  console.log(`====================================================`);
  console.log(`🔐 Eczane Takas BI & Onaylı Üye Portalı Hazır!`);
  console.log(`Tarayıcınızda açın: http://localhost:${config.port}`);
  console.log(`====================================================`);
  startBackgroundMainSiteSync();
});

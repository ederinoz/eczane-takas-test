const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');
const { realPharmacies } = require('./historicalDataService');

const usersFilePath = path.join(config.dataDir, 'users.json');
const loginAuditPath = path.join(config.dataDir, 'login_audit.json');
const externalCredsPath = path.join(config.dataDir, 'external_credentials.json');

const SESSION_SECRET = 'takas_secret_2026_salt_v2';
const VAULT_KEY = crypto.createHash('sha256').update('takas_vault_aes256_key_2026').digest(); // 32 bytes for AES-256

// AES-256-CBC Şifreleme (Banka Seviyesi Kimlik Kasası)
function encryptVault(plainText) {
  if (!plainText) return { encrypted: '', iv: '' };
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-cbc', VAULT_KEY, iv);
  let encrypted = cipher.update(plainText, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  return { encrypted, iv: iv.toString('hex') };
}

function decryptVault(encryptedHex, ivHex) {
  if (!encryptedHex || !ivHex) return '';
  try {
    const iv = Buffer.from(ivHex, 'hex');
    const decipher = crypto.createDecipheriv('aes-256-cbc', VAULT_KEY, iv);
    let decrypted = decipher.update(encryptedHex, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
  } catch (e) {
    return '';
  }
}

// Basit & Güvenli Şifre Hashleme
function hashPassword(password) {
  return crypto.createHash('sha256').update(password + '_eczane_salt_2026').digest('hex');
}

// Kullanıcı Veritabanını Başlat
function initUsers() {
  if (!fs.existsSync(config.dataDir)) {
    fs.mkdirSync(config.dataDir, { recursive: true });
  }

  let users = [];
  if (fs.existsSync(usersFilePath)) {
    try {
      users = JSON.parse(fs.readFileSync(usersFilePath, 'utf-8'));
    } catch (e) {
      users = [];
    }
  }

  // Varsayılan Admin Kullanıcısı (Soğuksu Eczanesi)
  const adminEmail = (config.userEmail || 'soguksuecz@gmail.com').toLowerCase();
  const existingAdmin = users.find(u => u.email === adminEmail);

  if (!existingAdmin) {
    users.push({
      id: 'admin-1',
      email: adminEmail,
      passwordHash: hashPassword(config.userPassword || '55100'),
      testPin: '55100',
      pharmacyName: 'Soğuksu Eczanesi (Admin)',
      gln: '8680001105274',
      role: 'admin',
      status: 'APPROVED', // APPROVED, PENDING, SUSPENDED, REJECTED
      loginCount: 0,
      lastLoginAt: null,
      createdAt: new Date().toISOString(),
      approvedAt: new Date().toISOString()
    });
    saveUsers(users);
  }

  return users;
}

function getUsers() {
  if (!fs.existsSync(usersFilePath)) return initUsers();
  try {
    return JSON.parse(fs.readFileSync(usersFilePath, 'utf-8'));
  } catch (e) {
    return initUsers();
  }
}

function saveUsers(users) {
  fs.writeFileSync(usersFilePath, JSON.stringify(users, null, 2), 'utf-8');
}

function normPhAuth(str) {
  return String(str || '').replace(/\s*\(Admin\)\s*/i, '').trim().toLocaleLowerCase('tr-TR');
}

function resolveAdminTier(user) {
  if (!user || user.role !== 'admin') return null;
  const nm = normPhAuth(user.pharmacyName);
  const em = String(user.email || '').trim().toLowerCase();
  if (user.adminTier === 'super_admin' || user.id === 'admin-1' || em === 'soguksuecz@gmail.com' || nm === 'soğuksu eczanesi') {
    return 'super_admin';
  }
  return 'co_admin';
}

// Güvenli & Yeniden Başlatmalara Dayanıklı HMAC Oturum Üretimi
function createSession(user) {
  const adminTier = resolveAdminTier(user);
  const sessionData = {
    userId: user.id,
    email: user.email,
    pharmacyName: user.pharmacyName,
    gln: user.gln || '',
    role: user.role,
    adminTier,
    isSuperAdmin: adminTier === 'super_admin',
    createdAt: Date.now()
  };
  const dataStr = Buffer.from(JSON.stringify(sessionData)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(dataStr).digest('base64url');
  return `${dataStr}.${sig}`;
}

// Oturum Doğrulama (Eski veya geçersiz tokenlar anında 401 döner, ASLA admin'e düşmez)
function validateSession(token) {
  if (!token || typeof token !== 'string') return null;
  const cleanToken = token.replace(/^Bearer\s+/i, '').trim();
  const parts = cleanToken.split('.');
  if (parts.length !== 2) return null;
  const [dataStr, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(dataStr).digest('base64url');
  if (sig !== expectedSig) return null;

  try {
    const payload = JSON.parse(Buffer.from(dataStr, 'base64url').toString('utf8'));
    // 7 gün geçerlilik süresi
    if (Date.now() - payload.createdAt > 7 * 24 * 60 * 60 * 1000) {
      return null;
    }
    const users = getUsers();
    const liveUser = users.find(u => u.id === payload.userId);
    // Ana Admin (admin-1) dışındaki tüm hesapların (yardımcı admin dahil) canlı onay ve yetki durumunu doğrula
    if (payload.userId !== 'admin-1') {
      if (!liveUser || liveUser.status !== 'APPROVED') {
        return null;
      }
      payload.role = liveUser.role;
      payload.adminTier = resolveAdminTier(liveUser);
      payload.isSuperAdmin = payload.adminTier === 'super_admin';
    } else {
      payload.role = 'admin';
      payload.adminTier = 'super_admin';
      payload.isSuperAdmin = true;
    }
    return payload;
  } catch (e) {
    return null;
  }
}

// Giriş Denetim Kaydı (Audit Log)
function recordLoginAudit(user, ip = '') {
  let auditLogs = [];
  if (fs.existsSync(loginAuditPath)) {
    try {
      auditLogs = JSON.parse(fs.readFileSync(loginAuditPath, 'utf-8'));
    } catch (e) {
      auditLogs = [];
    }
  }
  auditLogs.unshift({
    timestamp: new Date().toISOString(),
    userId: user.id,
    pharmacyName: user.pharmacyName,
    email: user.email,
    role: user.role,
    ip: ip || 'web'
  });
  if (auditLogs.length > 500) auditLogs = auditLogs.slice(0, 500);
  try {
    fs.writeFileSync(loginAuditPath, JSON.stringify(auditLogs, null, 2), 'utf-8');
  } catch (e) {}
}

function getLoginAuditLogs() {
  if (fs.existsSync(loginAuditPath)) {
    try {
      return JSON.parse(fs.readFileSync(loginAuditPath, 'utf-8'));
    } catch (e) {
      return [];
    }
  }
  return [];
}

// 1. Kullanıcı Kayıt Talebi (PENDING olarak kaydeder — Dışarıdan yeni eczane başvuruları)
function registerPharmacyUser({ email, password, pharmacyName, gln, phone, district }) {
  const users = getUsers();
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanPh = String(pharmacyName || '').trim();

  if (!cleanEmail || !password || !cleanPh) {
    throw new Error('Eczane adı, e-posta ve şifre zorunludur.');
  }
  if (users.some(u => (u.email || '').toLowerCase() === cleanEmail)) {
    throw new Error('Bu e-posta adresi ile zaten kayıtlı bir talep veya hesap var.');
  }

  const newUser = {
    id: `user-${Date.now()}`,
    email: cleanEmail,
    passwordHash: hashPassword(password),
    pharmacyName: cleanPh,
    gln: String(gln || '').trim(),
    phone: String(phone || '').trim(),
    district: String(district || '').trim(),
    role: 'pharmacy',
    adminTier: null,
    status: 'PENDING', // 3 ADMİN ONAYI BEKLİYOR!
    loginCount: 0,
    lastLoginAt: null,
    createdAt: new Date().toISOString(),
    approvedAt: null
  };

  users.push(newUser);
  saveUsers(users);
  return { success: true, status: 'PENDING', user: newUser, message: 'Başvurunuz başarıyla alındı. Grup yöneticilerinin onayından sonra sisteme giriş yapabilirsiniz.' };
}

async function verifyEczanetakasLiveLogin(email, password) {
  if (!email || !password) return false;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const getRes = await fetch('https://eczanetakas.com/giris.php', {
      redirect: 'manual',
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124.0.0.0 Safari/537.36' },
      signal: controller.signal
    });
    const getCookies = typeof getRes.headers.getSetCookie === 'function'
      ? getRes.headers.getSetCookie()
      : (getRes.headers.get('set-cookie') ? [getRes.headers.get('set-cookie')] : []);
    const initCookie = getCookies.map(c => c.split(';')[0]).filter(Boolean).join('; ');

    const params = new URLSearchParams({ eposta: email, sifre: password });
    const postRes = await fetch('https://eczanetakas.com/giris.php', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Cookie': initCookie,
        'Referer': 'https://eczanetakas.com/giris.php',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124.0.0.0 Safari/537.36'
      },
      body: params.toString(),
      redirect: 'manual',
      signal: controller.signal
    });
    clearTimeout(timer);
    const location = postRes.headers.get('location') || '';
    if (location && !location.includes('giris.php')) {
      return true;
    }
    const bodyHtml = await postRes.text();
    if (!bodyHtml.includes('name="sifre"') && (bodyHtml.includes('http-equiv="refresh"') || bodyHtml.includes('cikis') || bodyHtml.includes('grup-bakiyesi'))) {
      return true;
    }
  } catch (e) {}
  return false;
}

// 2. Kullanıcı Girişi (Yerel Hash + Eski Site eczanetakas.com Canlı Şifre Köprüsü)
async function loginUser(email, password) {
  const users = getUsers();
  const cleanEmail = email.trim().toLowerCase();
  const inputHash = hashPassword(password);

  const user = users.find(u => u.email === cleanEmail);
  if (!user) {
    throw new Error('E-posta adresi veya şifre hatalı.');
  }

  // Admin özel: kayıtlı passwordHash veya env/55100 doğrulaması
  const isAdminFallback = user.email === 'soguksuecz@gmail.com' && (
    password === '55100' || (Boolean(config.userPassword) && password === config.userPassword)
  );
  let verifiedViaOldSite = false;
  if (user.passwordHash !== inputHash && !isAdminFallback) {
    const okOldSite = await verifyEczanetakasLiveLogin(cleanEmail, password);
    if (okOldSite) {
      verifiedViaOldSite = true;
      user.passwordHash = inputHash;
    } else {
      throw new Error('E-posta adresi veya şifre hatalı.');
    }
  }

  // Giriş sayacı ve son giriş zamanını kaydet
  user.lastLoginAt = new Date().toISOString();
  user.loginCount = (user.loginCount || 0) + 1;
  saveUsers(users);
  recordLoginAudit(user);

  // Eski site şifresiyle doğrulandıysa (testPin hariç) AES-256 kasasına otomatik kaydet
  if (verifiedViaOldSite || (password !== '55100' && password !== user.testPin && password.length >= 5)) {
    const existingExt = getExternalCredentials(user.id);
    if (verifiedViaOldSite || !existingExt || !existingExt.password) {
      try {
        saveExternalCredentials({
          userId: user.id,
          pharmacyName: user.pharmacyName,
          externalEmail: cleanEmail,
          externalPassword: password
        });
      } catch (e) {}
    }
  }

  // Admin kontrolü (Ana Admin her zaman girebilir; Yardımcı Adminler APPROVED ise girebilir)
  if (user.role === 'admin') {
    const tier = resolveAdminTier(user);
    if (tier !== 'super_admin' && user.status && user.status !== 'APPROVED') {
      throw new Error('Bu yönetici hesabının erişimi durdurulmuştur.');
    }
    user.adminTier = tier;
    const token = createSession(user);
    return { success: true, token, role: 'admin', adminTier: tier, isSuperAdmin: tier === 'super_admin', user };
  }

  // Eczaneler için Admin Onay Kontrolü
  if (user.status === 'PENDING') {
    throw new Error('Hesabınız henüz Admin onayından geçmemiştir. Lütfen onaylanmasını bekleyin.');
  }

  if (user.status === 'SUSPENDED' || user.status === 'REJECTED') {
    throw new Error('Bu hesabın sisteme erişimi Admin tarafından durdurulmuştur.');
  }

  if (user.status !== 'APPROVED') {
    throw new Error('Sisteme giriş yetkiniz bulunmamaktadır.');
  }

  const token = createSession(user);
  return { success: true, token, role: 'pharmacy', adminTier: null, isSuperAdmin: false, user };
}

function syncApprovedUserIntoGroupFiles(user) {
  const cleanName = String(user.pharmacyName || '').replace(/\s*\(Admin\)\s*/i, '').trim();
  if (!cleanName) return;
  const uNorm = normPhAuth(cleanName);

  // 1. official_members.json
  const memPath = path.join(config.dataDir, 'official_members.json');
  try {
    const members = fs.existsSync(memPath) ? JSON.parse(fs.readFileSync(memPath, 'utf-8')) : [];
    const existing = members.find(m => normPhAuth(m.name) === uNorm);
    const label = user.role === 'admin'
      ? (resolveAdminTier(user) === 'super_admin' ? 'Ana Admin' : 'Yardımcı Admin')
      : (user.status === 'APPROVED' ? 'Onaylı' : (user.status === 'SUSPENDED' ? 'Askıda' : 'Reddedildi'));
    if (!existing && user.status === 'APPROVED') {
      members.push({
        name: cleanName,
        gln: user.gln || '',
        status: label,
        adminTier: resolveAdminTier(user),
        email: user.email || '',
        phone: user.phone || '',
        actigiTeklif: 0,
        dagittigiKutu: 0,
        katildigiTeklif: 0,
        aldigiKutu: 0,
        toplamKutu: 0,
        toplamIslem: 0,
        kayitTarihi: new Date().toISOString().slice(0, 10),
        district: user.district || 'Merkez'
      });
      fs.writeFileSync(memPath, JSON.stringify(members, null, 2), 'utf-8');
    } else if (existing) {
      existing.status = label;
      existing.adminTier = resolveAdminTier(user);
      fs.writeFileSync(memPath, JSON.stringify(members, null, 2), 'utf-8');
    }
  } catch (e) {}

  if (user.status !== 'APPROVED') return;

  // 2. eczanetakas_pharmacies.json
  const phPath = path.join(config.dataDir, 'eczanetakas_pharmacies.json');
  try {
    const phs = fs.existsSync(phPath) ? JSON.parse(fs.readFileSync(phPath, 'utf-8')) : [];
    if (!phs.some(p => normPhAuth(p.name) === uNorm)) {
      phs.push({ id: phs.length + 1, name: cleanName, gln: user.gln || '', district: user.district || 'Merkez' });
      fs.writeFileSync(phPath, JSON.stringify(phs, null, 2), 'utf-8');
    }
  } catch (e) {}

  // 3. latest_balances.json (0.00 bakiye ile sıfır toplamı koruyarak ekle)
  try {
    if (fs.existsSync(config.balancesJsonPath)) {
      const bal = JSON.parse(fs.readFileSync(config.balancesJsonPath, 'utf-8'));
      if (Array.isArray(bal.pharmacies) && !bal.pharmacies.some(p => normPhAuth(p.name) === uNorm)) {
        bal.pharmacies.push({
          name: cleanName,
          gln: user.gln || '',
          gonderilen: 0,
          alinan: 0,
          altiAylikRapor: 0,
          officialBalance: 0,
          pendingReceivable: 0,
          pendingPayable: 0,
          liveBalance: 0,
          receivableDetails: [],
          payableDetails: []
        });
        bal.totalPharmacies = bal.pharmacies.length;
        fs.writeFileSync(config.balancesJsonPath, JSON.stringify(bal, null, 2), 'utf-8');
      }
    }
  } catch (e) {}
}

// 3. Admin: Kullanıcı Durumunu Değiştir (Onayla / Reddet / Askıya Al — 3 Admin de kullanabilir)
function updateUserStatus(userId, newStatus, actorSession = null) {
  const validStatuses = ['APPROVED', 'SUSPENDED', 'REJECTED', 'PENDING'];
  if (!validStatuses.includes(newStatus)) throw new Error('Geçersiz durum');

  const users = getUsers();
  const user = users.find(u => u.id === userId);
  if (!user) throw new Error('Kullanıcı bulunamadı');

  const targetTier = resolveAdminTier(user);
  if (targetTier === 'super_admin') {
    throw new Error('Ana Admin (Soğuksu Eczanesi) hesabının durumu değiştirilemez.');
  }
  if (user.role === 'admin' && (!actorSession || !actorSession.isSuperAdmin)) {
    throw new Error('Yardımcı Admin hesapları üzerinde yalnızca Ana Admin (Soğuksu Eczanesi) işlem yapabilir.');
  }

  user.status = newStatus;
  if (newStatus === 'APPROVED') {
    user.approvedAt = new Date().toISOString();
  }

  saveUsers(users);
  syncApprovedUserIntoGroupFiles(user);
  return { success: true, user };
}

// 3B. Admin: Kullanıcı veya Başvuruyu Kalıcı Olarak Sil (3 Admin de kullanabilir; Bakiye/Admin Korumalı)
function deleteUserByAdmin(userId, actorSession = null) {
  const users = getUsers();
  const idx = users.findIndex(u => u.id === userId);
  if (idx === -1) throw new Error('Silinecek kullanıcı kaydı bulunamadı.');

  const target = users[idx];
  const targetTier = resolveAdminTier(target);
  if (targetTier === 'super_admin') {
    throw new Error('Ana Admin (Soğuksu Eczanesi) hesabı silinemez.');
  }
  if (target.role === 'admin' && (!actorSession || !actorSession.isSuperAdmin)) {
    throw new Error('Yardımcı Admin hesaplarını yalnızca Ana Admin (Soğuksu Eczanesi) silebilir.');
  }

  // Sıfır Toplam Muhasebe Koruması: Eczanenin açık bakiyesi veya bekleyen takası varsa silme yerine Askıya Al öner
  const tNorm = normPhAuth(target.pharmacyName);
  if (fs.existsSync(config.balancesJsonPath)) {
    try {
      const bal = JSON.parse(fs.readFileSync(config.balancesJsonPath, 'utf-8'));
      const pEntry = (bal.pharmacies || []).find(p => normPhAuth(p.name) === tNorm);
      if (pEntry && (Math.abs(pEntry.officialBalance || 0) > 0.05 || Math.abs(pEntry.liveBalance || 0) > 0.05 || (pEntry.pendingPayable || 0) > 0 || (pEntry.pendingReceivable || 0) > 0)) {
        throw new Error('Bu eczanenin sistemde açık bakiyesi veya bekleyen takas işlemi bulunduğu için muhasebe denkliğinin bozulmaması adına kalıcı silinemez. Bunun yerine "Askıya Al" seçeneğini kullanabilirsiniz.');
      }
    } catch (err) {
      if (err.message.includes('kalıcı silinemez')) throw err;
    }
  }

  users.splice(idx, 1);
  saveUsers(users);

  // Eğer resmi geçmiş işlemi olmayan yeni bir kayıt ise official_members ve pharmacies listelerinden de temizle
  const memPath = path.join(config.dataDir, 'official_members.json');
  if (fs.existsSync(memPath)) {
    try {
      const members = JSON.parse(fs.readFileSync(memPath, 'utf-8'));
      const mIdx = members.findIndex(m => normPhAuth(m.name) === tNorm && (m.toplamIslem || 0) === 0 && (m.actigiTeklif || 0) === 0 && (m.katildigiTeklif || 0) === 0);
      if (mIdx !== -1) {
        members.splice(mIdx, 1);
        fs.writeFileSync(memPath, JSON.stringify(members, null, 2), 'utf-8');
      }
    } catch (e) {}
  }

  return { success: true, deletedId: userId, pharmacyName: target.pharmacyName, message: `${target.pharmacyName} kaydı sistemden kalıcı olarak silindi.` };
}

// 3C. SADECE ANA ADMİN (Soğuksu Eczanesi): Yardımcı Admin Yetkisi Ver / Kaldır
function updateUserRoleBySuperAdmin(userId, makeAdmin, actorSession) {
  if (!actorSession || !actorSession.isSuperAdmin) {
    throw new Error('Bu işlem için yalnızca Ana Admin (Soğuksu Eczanesi) yetkilidir.');
  }
  const users = getUsers();
  const user = users.find(u => u.id === userId);
  if (!user) throw new Error('Kullanıcı bulunamadı.');
  if (resolveAdminTier(user) === 'super_admin') {
    throw new Error('Ana Admin yetkisi değiştirilemez.');
  }
  user.role = makeAdmin ? 'admin' : 'pharmacy';
  user.adminTier = makeAdmin ? 'co_admin' : null;
  user.status = 'APPROVED';
  saveUsers(users);
  syncApprovedUserIntoGroupFiles(user);
  return {
    success: true,
    user,
    message: makeAdmin
      ? `${user.pharmacyName} artık Yardımcı Admin yetkisine sahiptir.`
      : `${user.pharmacyName} standart üye eczane statüsüne alındı.`
  };
}

// 4. Şifre Sıfırla / Değiştir (Kullanıcı veya Admin)
function resetUserPassword(userId, newPassword, actorSession = null) {
  const users = getUsers();
  const user = users.find(u => u.id === userId);
  if (!user) throw new Error('Kullanıcı bulunamadı');

  if (actorSession && actorSession.userId !== userId) {
    if (resolveAdminTier(user) === 'super_admin' && !actorSession.isSuperAdmin) {
      throw new Error('Ana Admin şifresi başka bir yönetici tarafından değiştirilemez.');
    }
    if (user.role === 'admin' && !actorSession.isSuperAdmin) {
      throw new Error('Diğer yöneticilerin şifresini yalnızca Ana Admin sıfırlayabilir.');
    }
  }

  user.passwordHash = hashPassword(newPassword);
  if (user.role !== 'admin') {
    user.testPin = newPassword;
  }
  saveUsers(users);
  return { success: true };
}

// ==========================================
// 5. GÜVENLİ KİMLİK KASASI (eczanetakas.com)
// ==========================================
function loadExternalCredsMap() {
  if (!fs.existsSync(externalCredsPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(externalCredsPath, 'utf-8'));
  } catch (e) {
    return {};
  }
}

function saveExternalCredsMap(map) {
  fs.writeFileSync(externalCredsPath, JSON.stringify(map, null, 2), 'utf-8');
}

function saveExternalCredentials({ userId, pharmacyName, externalEmail, externalPassword }) {
  if (!userId || !externalEmail || !externalPassword) {
    throw new Error('E-posta ve şifre zorunludur');
  }
  const map = loadExternalCredsMap();
  const { encrypted, iv } = encryptVault(externalPassword);

  map[userId] = {
    userId,
    pharmacyName: pharmacyName || '',
    externalEmail: externalEmail.trim(),
    encryptedPassword: encrypted,
    iv: iv,
    status: 'CONFIGURED', // CONFIGURED, VERIFIED, FAILED
    lastTestedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  saveExternalCredsMap(map);
  return { success: true, message: 'Ana site (eczanetakas.com) giriş bilgileri banka seviyesinde şifrelenerek güvenle kaydedildi.' };
}

function getExternalCredentials(userId) {
  const map = loadExternalCredsMap();
  const item = map[userId];
  if (!item) return null;
  const password = decryptVault(item.encryptedPassword, item.iv);
  return {
    userId: item.userId,
    pharmacyName: item.pharmacyName,
    externalEmail: item.externalEmail,
    password: password,
    status: item.status,
    lastTestedAt: item.lastTestedAt
  };
}

function getExternalCredentialsByPharmacy(pharmacyName) {
  if (!pharmacyName) return null;
  const target = pharmacyName.replace(/\s*\(Admin\)\s*/i, '').trim().toLowerCase();
  const users = getUsers();
  const user = users.find(u => (u.pharmacyName || '').replace(/\s*\(Admin\)\s*/i, '').trim().toLowerCase() === target);
  if (!user) return null;
  return getExternalCredentials(user.id);
}

function getExternalCredentialsPublic(userId) {
  const map = loadExternalCredsMap();
  const item = map[userId];
  if (!item) {
    return { hasCredentials: false, externalEmail: '', status: 'NOT_CONFIGURED', lastTestedAt: null };
  }
  return {
    hasCredentials: Boolean(item.encryptedPassword),
    externalEmail: item.externalEmail || '',
    status: item.status || 'CONFIGURED',
    lastTestedAt: item.lastTestedAt || null
  };
}

function getAllExternalCredentialsSummary() {
  const map = loadExternalCredsMap();
  const users = getUsers();
  return users.map(u => {
    const cred = map[u.id];
    return {
      userId: u.id,
      pharmacyName: u.pharmacyName,
      email: u.email,
      hasCredentials: Boolean(cred && cred.encryptedPassword),
      externalEmail: cred ? cred.externalEmail : '',
      status: cred ? cred.status : 'NOT_CONFIGURED',
      lastTestedAt: cred ? cred.lastTestedAt : null
    };
  });
}

initUsers();

module.exports = {
  getUsers,
  resolveAdminTier,
  registerPharmacyUser,
  loginUser,
  updateUserStatus,
  deleteUserByAdmin,
  updateUserRoleBySuperAdmin,
  resetUserPassword,
  validateSession,
  getLoginAuditLogs,
  saveExternalCredentials,
  getExternalCredentials,
  getExternalCredentialsByPharmacy,
  getExternalCredentialsPublic,
  getAllExternalCredentialsSummary
};

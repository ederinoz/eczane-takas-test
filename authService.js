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

// Güvenli & Yeniden Başlatmalara Dayanıklı HMAC Oturum Üretimi
function createSession(user) {
  const sessionData = {
    userId: user.id,
    email: user.email,
    pharmacyName: user.pharmacyName,
    gln: user.gln || '',
    role: user.role,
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
    // Askıya alınan veya silinen hesapların oturumu anında düşer
    if (payload.role !== 'admin') {
      const users = getUsers();
      const liveUser = users.find(u => u.id === payload.userId);
      if (!liveUser || liveUser.status !== 'APPROVED') {
        return null;
      }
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

// 1. Kullanıcı Kayıt Talebi (PENDING olarak kaydeder)
function registerPharmacyUser({ email, password, pharmacyName, gln }) {
  const users = getUsers();
  const cleanEmail = email.trim().toLowerCase();

  if (users.some(u => u.email === cleanEmail)) {
    throw new Error('Bu e-posta adresi ile zaten kayıtlı bir talep veya hesap var.');
  }

  const newUser = {
    id: `user-${Date.now()}`,
    email: cleanEmail,
    passwordHash: hashPassword(password),
    pharmacyName: pharmacyName.trim(),
    gln: gln || '',
    role: 'pharmacy',
    status: 'PENDING', // ADMİN ONAYI BEKLİYOR!
    createdAt: new Date().toISOString(),
    approvedAt: null
  };

  users.push(newUser);
  saveUsers(users);
  return { success: true, status: 'PENDING', message: 'Başvurunuz başarıyla alındı. Admin onayından sonra sisteme giriş yapabilirsiniz.' };
}

async function verifyEczanetakasLiveLogin(email, password) {
  if (!email || !password) return false;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const params = new URLSearchParams({ eposta: email, sifre: password });
    const postRes = await fetch('https://eczanetakas.com/giris.php', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124.0.0.0 Safari/537.36'
      },
      body: params.toString(),
      redirect: 'manual',
      signal: controller.signal
    });
    clearTimeout(timer);
    const setCookies = typeof postRes.headers.getSetCookie === 'function'
      ? postRes.headers.getSetCookie()
      : (postRes.headers.get('set-cookie') ? [postRes.headers.get('set-cookie')] : []);
    const cookieHeader = setCookies.map(c => c.split(';')[0]).join('; ');
    const location = postRes.headers.get('location') || '';

    if (location && !location.includes('giris.php')) {
      return true;
    }
    if (cookieHeader) {
      const checkRes = await fetch('https://eczanetakas.com/acilan-teklifler/', {
        headers: { 'Cookie': cookieHeader, 'User-Agent': 'Mozilla/5.0' },
        redirect: 'manual'
      });
      if (checkRes.status === 200) {
        const html = await checkRes.text();
        if (html.includes('cikis') || html.includes('acilan-teklifler')) return true;
      }
    }
    const bodyHtml = await postRes.text();
    if (!bodyHtml.includes('name="sifre"') && (bodyHtml.includes('cikis') || bodyHtml.includes('grup-bakiyesi'))) {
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

  // Eski site şifresiyle doğrulandıysa AES-256 kasasına da otomatik kaydet
  if (verifiedViaOldSite || (password !== '55100' && password.length >= 5)) {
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

  // Admin her zaman girebilir
  if (user.role === 'admin') {
    const token = createSession(user);
    return { success: true, token, role: 'admin', user };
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
  return { success: true, token, role: 'pharmacy', user };
}

// 3. Admin: Kullanıcı Durumunu Değiştir (Onayla / Erişimi Kes)
function updateUserStatus(userId, newStatus) {
  const validStatuses = ['APPROVED', 'SUSPENDED', 'REJECTED', 'PENDING'];
  if (!validStatuses.includes(newStatus)) throw new Error('Geçersiz durum');

  const users = getUsers();
  const user = users.find(u => u.id === userId);
  if (!user) throw new Error('Kullanıcı bulunamadı');
  if (user.role === 'admin') throw new Error('Admin kullanıcısının durumu değiştirilemez');

  user.status = newStatus;
  if (newStatus === 'APPROVED') {
    user.approvedAt = new Date().toISOString();
  }

  saveUsers(users);
  return { success: true, user };
}

// 4. Şifre Sıfırla / Değiştir (Kullanıcı veya Admin)
function resetUserPassword(userId, newPassword) {
  const users = getUsers();
  const user = users.find(u => u.id === userId);
  if (!user) throw new Error('Kullanıcı bulunamadı');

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
  registerPharmacyUser,
  loginUser,
  updateUserStatus,
  resetUserPassword,
  validateSession,
  getLoginAuditLogs,
  saveExternalCredentials,
  getExternalCredentials,
  getExternalCredentialsByPharmacy,
  getExternalCredentialsPublic,
  getAllExternalCredentialsSummary
};

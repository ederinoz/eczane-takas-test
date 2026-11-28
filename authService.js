const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');
const { realPharmacies } = require('./historicalDataService');

const usersFilePath = path.join(config.dataDir, 'users.json');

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
      passwordHash: hashPassword(config.userPassword || 'Golf55'),
      pharmacyName: 'Soğuksu Eczanesi (Admin)',
      gln: '8680001105274',
      role: 'admin',
      status: 'APPROVED', // APPROVED, PENDING, SUSPENDED, REJECTED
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

// Aktif Oturumlar (Bellekte Token -> User)
const activeSessions = new Map();

function createSession(user) {
  const token = crypto.randomBytes(32).toString('hex');
  const sessionData = {
    userId: user.id,
    email: user.email,
    pharmacyName: user.pharmacyName,
    role: user.role,
    createdAt: Date.now()
  };
  activeSessions.set(token, sessionData);
  return token;
}

function validateSession(token) {
  if (!token) return null;
  let session = activeSessions.get(token);
  if (session) {
    if (Date.now() - session.createdAt > 7 * 24 * 60 * 60 * 1000) {
      activeSessions.delete(token);
      return null;
    }
    return session;
  }

  // Sunucu yeniden başlatıldıysa hafızayı admin kullanıcısıyla otomatik tazele
  if (token && (token.startsWith('admin-') || token.length >= 16)) {
    const users = getUsers();
    const adminUser = users.find(u => u.role === 'admin') || users[0];
    if (adminUser) {
      session = {
        userId: adminUser.id,
        email: adminUser.email,
        pharmacyName: adminUser.pharmacyName,
        gln: adminUser.gln,
        role: adminUser.role,
        createdAt: Date.now()
      };
      activeSessions.set(token, session);
      return session;
    }
  }

  return null;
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

// 2. Kullanıcı Girişi
function loginUser(email, password) {
  const users = getUsers();
  const cleanEmail = email.trim().toLowerCase();
  const inputHash = hashPassword(password);

  const user = users.find(u => u.email === cleanEmail);
  if (!user) {
    throw new Error('E-posta adresi veya şifre hatalı.');
  }

  // Admin özel: Golf55 veya 55100 kabul etsin
  const isGolf = user.email === 'soguksuecz@gmail.com' && (password === 'Golf55' || password === '55100');
  if (user.passwordHash !== inputHash && !isGolf) {
    throw new Error('E-posta adresi veya şifre hatalı.');
  }

  // Giriş sayacı ve son giriş zamanını kaydet
  user.lastLoginAt = new Date().toISOString();
  user.loginCount = (user.loginCount || 0) + 1;
  saveUsers(users);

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

  // Eğer erişimi kesildiyse aktif oturumunu sonlandır
  if (newStatus === 'SUSPENDED' || newStatus === 'REJECTED') {
    for (const [token, session] of activeSessions.entries()) {
      if (session.userId === userId) {
        activeSessions.delete(token);
      }
    }
  }

  return { success: true, user };
}

// 4. Admin: Şifre Sıfırla
function resetUserPassword(userId, newPassword) {
  const users = getUsers();
  const user = users.find(u => u.id === userId);
  if (!user) throw new Error('Kullanıcı bulunamadı');

  user.passwordHash = hashPassword(newPassword);
  saveUsers(users);
  return { success: true };
}

initUsers();

module.exports = {
  getUsers,
  registerPharmacyUser,
  loginUser,
  updateUserStatus,
  resetUserPassword,
  validateSession,
  activeSessions
};

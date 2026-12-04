let currentUser = null;
let liveBalancesData = null;
let currentAnalyticsData = null;
let currentPeriod = 30;

function formatCurrency(amount) {
  const num = parseFloat(amount) || 0;
  return new Intl.NumberFormat('tr-TR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(num) + ' TL';
}

function formatDate(isoString) {
  if (!isoString) return 'Bilinmiyor';
  const d = new Date(isoString);
  return d.toLocaleDateString('tr-TR', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'
  });
}

function escapeHtml(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function authHeaders() {
  const token = localStorage.getItem('eczane_token');
  return token ? { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json' };
}

// ==================== 1. OTURUM & GİRİŞ YÖNETİMİ ====================

async function checkSession() {
  const token = localStorage.getItem('eczane_token');
  if (!token) {
    showAuthOverlay();
    return;
  }

  try {
    const res = await fetch('/api/auth/me', { headers: authHeaders() });
    if (!res.ok) throw new Error('Oturum süresi doldu');
    const data = await res.json();
    currentUser = data.user;
    setupAuthenticatedView(currentUser);
  } catch (e) {
    localStorage.removeItem('eczane_token');
    showAuthOverlay();
  }
}

function showAuthOverlay() {
  document.getElementById('authOverlay').style.display = 'flex';
  document.getElementById('adminView').style.display = 'none';
  document.getElementById('pharmacyPortalView').style.display = 'none';
  document.getElementById('userProfilePill').style.display = 'none';
  const bottomNav = document.getElementById('mobileBottomAppNav');
  if (bottomNav) bottomNav.classList.remove('is-auth-ready');
  const pwaBan = document.getElementById('mobilePwaInstallBanner');
  if (pwaBan) pwaBan.style.display = 'none';
  const cargoSeg = document.getElementById('mobileCargoQuickSwitch');
  if (cargoSeg) cargoSeg.classList.remove('is-visible');
  const staffBtn = document.getElementById('btnStaffModeToggle');
  if (staffBtn) staffBtn.style.display = 'none';
  const bellBtn = document.getElementById('btnWatchlistBell');
  if (bellBtn) bellBtn.style.display = 'none';
  loadPharmacyOptionsForRegister();
  loadTestUsersQuickSelect();
}

function setupAuthenticatedView(user) {
  const authOverlay = document.getElementById('authOverlay');
  if (authOverlay) authOverlay.style.display = 'none';

  const userProfilePill = document.getElementById('userProfilePill');
  if (userProfilePill) userProfilePill.style.display = 'flex';

  const staffBtn = document.getElementById('btnStaffModeToggle');
  if (staffBtn) staffBtn.style.display = 'inline-flex';

  const userRoleBadge = document.getElementById('userRoleBadge');
  if (userRoleBadge) {
    const isSuper = Boolean(user.isSuperAdmin || user.adminTier === 'super_admin');
    userRoleBadge.innerText = user.role === 'admin'
      ? (isSuper ? '👑 Ana Admin' : '🛡️ Yardımcı Admin')
      : 'Eczane';
    userRoleBadge.style.background = user.role === 'admin'
      ? (isSuper ? '#7c3aed' : '#0284c7')
      : '#10b981';
  }

  const userDisplayName = document.getElementById('userDisplayName');
  if (userDisplayName) userDisplayName.innerText = user.pharmacyName;

  // Dashboard başlıkları
  const adminDashName = document.getElementById('adminDashPharmacyName');
  const phDashName = document.getElementById('phDashPharmacyName');
  if (adminDashName) adminDashName.innerText = user.pharmacyName || 'Soğuksu Eczanesi';
  if (phDashName) phDashName.innerText = user.pharmacyName || 'Eczanem';

  const adminView = document.getElementById('adminView');
  const phView = document.getElementById('pharmacyPortalView');
  const adminActionGroup = document.getElementById('adminActionGroup');
  const adminSidebarNav = document.getElementById('adminSidebarNav');
  const phSidebarNav = document.getElementById('phSidebarNav');
  const sideBadge = document.getElementById('sidebarRoleBadge');
  const headerMainTitle = document.getElementById('headerMainTitle');
  const headerSubtitle = document.getElementById('headerSubtitle');

  if (user.role === 'admin') {
    // Admin Paneli
    if (adminView) adminView.style.display = 'block';
    if (phView) phView.style.display = 'none';
    if (adminActionGroup) adminActionGroup.style.display = 'flex';
    if (adminSidebarNav) adminSidebarNav.style.display = 'block';
    if (phSidebarNav) phSidebarNav.style.display = 'none';
    if (sideBadge) sideBadge.innerText = 'Admin BI';
    if (headerMainTitle) headerMainTitle.innerText = 'Eczane Takas BI & Yönetim Platformu';
    if (headerSubtitle) headerSubtitle.innerText = '30 Eczane Mahsuplaşma, Ciro, Kârlılık ve İş Zekası Merkezi';

    const initialHash = window.location.hash.replace('#', '');
    if (initialHash) {
      navigateToTab(initialHash);
    } else {
      navigateToTab('dashboard');
    }
    fetchLiveBalances();
    fetchAnalytics(currentPeriod);
    fetchMarketOffers('', false);
    fetchMyOffers();
    fetchPharmacyDeliveries();
  } else {
    // Eczane Özel Portalı (Sadece kendi verileri)
    if (adminView) adminView.style.display = 'none';
    if (phView) phView.style.display = 'block';
    if (adminActionGroup) adminActionGroup.style.display = 'none';
    if (adminSidebarNav) adminSidebarNav.style.display = 'none';
    if (phSidebarNav) phSidebarNav.style.display = 'block';
    if (sideBadge) sideBadge.innerText = 'Eczane Portalı';
    if (headerMainTitle) headerMainTitle.innerText = `${user.pharmacyName} Özel Portalı`;
    if (headerSubtitle) headerSubtitle.innerText = 'Şahsi Takas, Bakiye ve Kârlılık Karneniz';

    navigateToTab('dashboard');
    fetchPharmacyDashboard();
    fetchMarketOffers('', false);
    fetchMyOffers();
    fetchPharmacyDeliveries();
  }

  loadPharmaciesForOffers();
  setupHedefToggle();
  populateProfileTab();
  initMobileAppExperience();
  checkAndEnforceMandatoryOnboarding();
  if (user.role === 'admin') {
    fetchAdminUsers();
  }
}

window.logoutFromOnboarding = function() {
  localStorage.removeItem('eczane_token');
  location.reload();
};

async function checkAndEnforceMandatoryOnboarding() {
  const modal = document.getElementById('mandatoryOnboardingModal');
  if (!modal || !currentUser) return;
  try {
    const res = await fetch('/api/user/onboarding-status', { headers: authHeaders() });
    if (!res.ok) return;
    const st = await res.json();
    if (st && st.completed) {
      modal.style.display = 'none';
      return;
    }

    const titleEl = document.getElementById('onboardPharmacyTitle');
    if (titleEl) titleEl.innerText = (currentUser.pharmacyName || 'Eczaneniz').replace(/\s*\(Admin\)\s*/i, '');

    const extEmailEl = document.getElementById('onboardExternalEmail');
    const extPassEl = document.getElementById('onboardExternalPass');
    const extBadge = document.getElementById('onboardExtStatusBadge');

    if (extEmailEl) extEmailEl.value = st.externalEmail || currentUser.email || '';
    if (st.hasExternalCreds) {
      if (extBadge) {
        extBadge.innerText = '✅ Şifreli Kasada Kayıtlı';
        extBadge.style.background = '#dcfce7';
        extBadge.style.color = '#15803d';
      }
      if (extPassEl) {
        extPassEl.value = '';
        extPassEl.placeholder = 'Kayıtlı (Değiştirmek istemiyorsanız boş bırakabilirsiniz)';
      }
    } else {
      if (extBadge) {
        extBadge.innerText = 'Zorunlu';
        extBadge.style.background = '#fee2e2';
        extBadge.style.color = '#b91c1c';
      }
      if (extPassEl) {
        extPassEl.value = '';
        extPassEl.placeholder = 'Eski sitedeki giriş şifreniz...';
      }
    }

    const selUserEl = document.getElementById('onboardSelcukUser');
    const allCodeEl = document.getElementById('onboardAllianceCode');
    const allUserEl = document.getElementById('onboardAllianceUser');
    const iskUserEl = document.getElementById('onboardIskoopUser');
    if (selUserEl && st.selcuk?.username) selUserEl.value = st.selcuk.username;
    if (allCodeEl && st.alliance?.pharmacyCode) allCodeEl.value = st.alliance.pharmacyCode;
    if (allUserEl && st.alliance?.username) allUserEl.value = st.alliance.username;
    if (iskUserEl && st.iskoop?.username) iskUserEl.value = st.iskoop.username;

    modal.dataset.hasExt = st.hasExternalCreds ? '1' : '0';
    modal.style.display = 'flex';
  } catch (e) {
    console.error('Onboarding kontrol hatası:', e);
  }
}

const formMandatoryOnboarding = document.getElementById('formMandatoryOnboarding');
if (formMandatoryOnboarding) {
  formMandatoryOnboarding.addEventListener('submit', async (e) => {
    e.preventDefault();
    const modal = document.getElementById('mandatoryOnboardingModal');
    const errBox = document.getElementById('onboardErrorBox');
    const btn = document.getElementById('btnSubmitOnboarding');
    if (errBox) errBox.style.display = 'none';

    const hasExtAlready = modal && modal.dataset.hasExt === '1';
    const externalEmail = (document.getElementById('onboardExternalEmail')?.value || '').trim();
    const externalPassword = document.getElementById('onboardExternalPass')?.value || '';

    const selcukUser = (document.getElementById('onboardSelcukUser')?.value || '').trim();
    const selcukPass = document.getElementById('onboardSelcukPass')?.value || '';
    const allianceCode = (document.getElementById('onboardAllianceCode')?.value || '').trim();
    const allianceUser = (document.getElementById('onboardAllianceUser')?.value || '').trim();
    const alliancePass = document.getElementById('onboardAlliancePass')?.value || '';
    const iskoopUser = (document.getElementById('onboardIskoopUser')?.value || '').trim();
    const iskoopPass = document.getElementById('onboardIskoopPass')?.value || '';

    if (!hasExtAlready && (!externalEmail || !externalPassword)) {
      if (errBox) {
        errBox.innerText = '⚠️ Lütfen 1. adımdaki Eski Sistem (eczanetakas.com) e-posta ve şifrenizi giriniz.';
        errBox.style.display = 'block';
      }
      return;
    }

    const hasAnyDepo = Boolean((selcukUser && selcukPass) || (allianceUser && alliancePass) || (iskoopUser && iskoopPass));
    if (!hasAnyDepo) {
      if (errBox) {
        errBox.innerText = '⚠️ Lütfen 2. adımda çalıştığınız en az 1 Ecza Deposunun (Selçuk Ecza, Alliance veya İskoop) kullanıcı adı ve şifresini eksiksiz giriniz.';
        errBox.style.display = 'block';
      }
      return;
    }

    if (btn) btn.disabled = true;
    try {
      const res = await fetch('/api/user/complete-onboarding', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          externalEmail,
          externalPassword,
          selcuk: { username: selcukUser, password: selcukPass },
          alliance: { pharmacyCode: allianceCode, username: allianceUser, password: alliancePass },
          iskoop: { username: iskoopUser, password: iskoopPass }
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Bilgiler kaydedilemedi');

      if (modal) modal.style.display = 'none';
      if (typeof showToast === 'function') {
        showToast('✅ Eski sistem ve ecza deposu şifreleriniz güvenle kaydedildi! Canlı verileriniz aktarıldı.', 'success');
      }
      fetchUserDepoCredentials(currentUser?.role === 'admin' ? 'admin' : 'ph');
      fetchPharmacyDeliveries();
      if (currentUser?.role !== 'admin') fetchPharmacyDashboard();
      if (typeof fetchMyPurchases === 'function') fetchMyPurchases();
    } catch (err) {
      if (errBox) {
        errBox.innerText = '⚠️ ' + err.message;
        errBox.style.display = 'block';
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  });
}

window.addEventListener('hashchange', () => {
  const h = window.location.hash.replace('#', '');
  if (h && typeof navigateToTab === 'function') navigateToTab(h);
});

// Çıkış Yap
document.getElementById('btnLogout').addEventListener('click', () => {
  localStorage.removeItem('eczane_token');
  location.reload();
});

// Giriş / Kayıt Sekmeleri
document.getElementById('authTabLogin').addEventListener('click', () => {
  document.getElementById('authTabLogin').classList.add('active');
  document.getElementById('authTabRegister').classList.remove('active');
  document.getElementById('formLogin').classList.add('active');
  document.getElementById('formRegister').classList.remove('active');
});

document.getElementById('authTabRegister').addEventListener('click', () => {
  document.getElementById('authTabRegister').classList.add('active');
  document.getElementById('authTabLogin').classList.remove('active');
  document.getElementById('formRegister').classList.add('active');
  document.getElementById('formLogin').classList.remove('active');
});

// Giriş Formu Submit
document.getElementById('formLogin').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = document.getElementById('loginEmail').value.trim();
  const password = document.getElementById('loginPassword').value;
  const errBox = document.getElementById('loginError');
  errBox.style.display = 'none';

  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || 'Giriş başarısız');

    localStorage.setItem('eczane_token', result.token);
    currentUser = result.user;
    setupAuthenticatedView(currentUser);
  } catch (err) {
    errBox.innerText = err.message;
    errBox.style.display = 'block';
  }
});

// Kayıt Formu Submit (Dışarıdan Yeni Üyelik Başvurusu -> 3 Admin Onayına Düşer)
document.getElementById('formRegister').addEventListener('submit', async (e) => {
  e.preventDefault();
  const pharmacyName = (document.getElementById('regPharmacyName')?.value || '').trim();
  const gln = (document.getElementById('regGln')?.value || '').trim();
  const district = (document.getElementById('regDistrict')?.value || '').trim();
  const phone = (document.getElementById('regPhone')?.value || '').trim();
  const email = document.getElementById('regEmail').value.trim();
  const password = document.getElementById('regPassword').value;
  const passwordConfirm = document.getElementById('regPasswordConfirm').value;
  const errBox = document.getElementById('regError');
  const succBox = document.getElementById('regSuccess');

  errBox.style.display = 'none';
  succBox.style.display = 'none';

  if (password.length < 4) {
    errBox.innerText = 'Şifre en az 4 karakter olmalıdır!';
    errBox.style.display = 'block';
    return;
  }

  if (password !== passwordConfirm) {
    errBox.innerText = 'Şifreler birbiriyle uyuşmuyor!';
    errBox.style.display = 'block';
    return;
  }

  try {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pharmacyName, gln, district, phone, email, password })
    });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || 'Kayıt başarısız');

    succBox.innerText = result.message;
    succBox.style.display = 'block';
    document.getElementById('formRegister').reset();
  } catch (err) {
    errBox.innerText = err.message;
    errBox.style.display = 'block';
  }
});

// Kayıt Formu Yardımcı Yükleyici (Eski select kalktığı için güvenli no-op)
async function loadPharmacyOptionsForRegister() {
  return;
}

// Test Kullanıcıları Hızlı Seçim Listesini Doldur
async function loadTestUsersQuickSelect() {
  const select = document.getElementById('quickPharmacySelect');
  if (!select) return;
  try {
    const res = await fetch('/api/auth/test-users');
    if (!res.ok) return;
    const data = await res.json();
    if (data.users && data.users.length > 0) {
      select.innerHTML = '<option value="">-- Eczanenizi listeden seçin --</option>';
      data.users.forEach(u => {
        const opt = document.createElement('option');
        opt.value = u.email;
        opt.innerText = u.pharmacyName;
        select.appendChild(opt);
      });
      select.onchange = () => {
        if (select.value) {
          const emailInput = document.getElementById('loginEmail');
          const passInput = document.getElementById('loginPassword');
          if (emailInput) emailInput.value = select.value;
          if (passInput) {
            passInput.value = '';
            passInput.focus();
          }
        }
      };
    }
  } catch (e) {}
}

// ==================== 2. ECZANE ÖZEL PORTALI (PHARMACY DASHBOARD) ====================

let currentMarketOffers = [];
let currentDeliveries = { incoming: [], outgoing: [] };
let selectedOfferForJoin = null;

async function fetchPharmacyDashboard() {
  try {
    const res = await fetch('/api/pharmacy/my-dashboard', { headers: authHeaders() });
    if (!res.ok) throw new Error('Veriler çekilemedi');
    const data = await res.json();
    renderPharmacyDashboard(data);

    // Yan modülleri de yükle
    fetchMarketOffers();
    fetchPharmacyDeliveries();
  } catch (err) {
    console.error('Portal hatası:', err);
  }
}

function renderPharmacyDashboard(data) {
  const p = data.pharmacy;
  document.getElementById('phPortalName').innerText = p.name;

  // Canlı Bakiye
  const liveBal = p.balance.liveBalance;
  const balEl = document.getElementById('phLiveBalance');
  balEl.innerText = formatCurrency(liveBal);
  balEl.className = 'stat-value ' + (liveBal < 0 ? 'text-danger' : (liveBal > 0 ? 'text-success' : ''));

  // Sıradaki Teklif Uyarısı
  const offerCallout = document.getElementById('phOfferCallout');
  if (offerCallout) {
    if (liveBal < -10000) {
      offerCallout.style.display = 'block';
    } else {
      offerCallout.style.display = 'none';
    }
  }

  // Tasarruf & Ciro & Güven
  document.getElementById('phSavings').innerText = formatCurrency(p.analytics.totalSavings);
  document.getElementById('phTurnover').innerText = formatCurrency(p.analytics.totalTurnover);
  document.getElementById('phTrustScore').innerText = `${p.analytics.trustScore} / 100`;
  document.getElementById('phTrustLabel').innerText = p.analytics.trustLabel;

  // Bekleyen Teslimatlar
  const container = document.getElementById('phPendingDetailsContainer');
  let html = '';

  const recList = p.balance.receivableDetails || [];
  const payList = p.balance.payableDetails || [];

  if (recList.length === 0 && payList.length === 0) {
    html = '<p class="text-muted" style="font-size: 13px;">Şu an askıda bekleyen teslimatınız veya siparişiniz bulunmamaktadır.</p>';
  } else {
    if (recList.length > 0) {
      html += '<h4 style="font-size: 13px; color: var(--success); margin: 8px 0;">Teslimatı Süren Açık Teklifleriniz (Alacaklarınız):</h4><ul style="font-size: 13px; margin-left: 20px;">';
      recList.forEach(r => {
        html += `<li><strong>${r.productName || r.offerTitle}</strong> - Alıcı: ${r.buyer} - ${r.quantity} Adet - <span class="text-success">+${formatCurrency(r.amount)}</span></li>`;
      });
      html += '</ul>';
    }
    if (payList.length > 0) {
      html += '<h4 style="font-size: 13px; color: var(--danger); margin: 16px 0 8px;">Onay Bekleyen Siparişleriniz (Borçlarınız):</h4><ul style="font-size: 13px; margin-left: 20px;">';
      payList.forEach(d => {
        html += `<li><strong>${d.productName || d.offerTitle}</strong> - Satıcı: ${d.seller} - ${d.quantity} Adet - <span class="text-danger">-${formatCurrency(d.amount)}</span></li>`;
      });
      html += '</ul>';
    }
  }
  container.innerHTML = html;

  // Grup Özeti
  document.getElementById('phGroupTurnover').innerText = formatCurrency(data.groupOverview.totalMarketTurnover);
  document.getElementById('phGroupSavings').innerText = formatCurrency(data.groupOverview.totalMarketSavings);
}

// ==================== ECZANE SOL MENÜ SEKMELERİ ====================
document.querySelectorAll('.ph-nav-link').forEach(btn => {
  btn.addEventListener('click', () => {
    const tabId = btn.getAttribute('data-phtab');
    if (tabId) {
      const cleanKey = tabId.replace(/^ph-tab-/, '');
      navigateToTab(cleanKey);
    }
  });
});

// ==================== PAZAR YERİ (TEKLİF LİSTESİ) ====================
let allMarketOffersMaster = [];
let currentMarketSearchQuery = '';
let marketVisibleLimit = 0;
let lastMarketFingerprint = '';
let lastLiveOfferSyncAt = 0;
let marketSearchDebounceTimer = null;

function getDefaultMarketBatchSize() {
  return (typeof window !== 'undefined' && window.innerWidth <= 768) ? 30 : 80;
}

function filterOffersByQueryClient(list, rawQuery) {
  if (!Array.isArray(list)) return [];
  const q = String(rawQuery || '').toLocaleLowerCase('tr-TR').trim();
  if (!q) return list;
  return list.filter(o =>
    String(o.product || '').toLocaleLowerCase('tr-TR').includes(q) ||
    String(o.creatorPharmacy || '').toLocaleLowerCase('tr-TR').includes(q) ||
    String(o.id || '').includes(q) ||
    String(o.barcode || '').includes(q)
  );
}

window.loadMoreMarketOffers = function() {
  const step = getDefaultMarketBatchSize();
  marketVisibleLimit = (marketVisibleLimit || step) + step;
  renderMarketTables(currentMarketOffers, true);
};

window.handleMarketSearchInput = function(rawVal) {
  const cleanQuery = String(rawVal || '').trim();
  currentMarketSearchQuery = cleanQuery;
  marketVisibleLimit = getDefaultMarketBatchSize();
  if (allMarketOffersMaster.length > 0) {
    currentMarketOffers = filterOffersByQueryClient(allMarketOffersMaster, currentMarketSearchQuery);
    renderMarketTables(currentMarketOffers);
  } else {
    fetchMarketOffers(cleanQuery, false);
  }
};

async function fetchMarketOffers(query = '', live = false) {
  const cleanQuery = String(query || '').trim();
  if (cleanQuery !== currentMarketSearchQuery) {
    currentMarketSearchQuery = cleanQuery;
    marketVisibleLimit = getDefaultMarketBatchSize();
  }

  // Sekmeye tıklandığında elde hazır veri varsa ekranı 0ms'de anında çiz; arka planda gereksiz çift çizimi önle
  const isAdmin = currentUser && currentUser.role === 'admin';
  const activeTbody = document.getElementById(isAdmin ? 'adminMarketTableBody' : 'phMarketTableBody');
  const needsInitialPaint = !activeTbody || !activeTbody.querySelector('.m-card-row, .m-empty-row');
  if (allMarketOffersMaster.length > 0 && needsInitialPaint) {
    currentMarketOffers = filterOffersByQueryClient(allMarketOffersMaster, currentMarketSearchQuery);
    renderMarketTables(currentMarketOffers);
  }

  // Çok sık canlı dış-site tarama isteklerini dizginle (20 sn kalkanı — yerel sunucu yenilemesini engellemez)
  const effectiveLive = Boolean(live && (allMarketOffersMaster.length === 0 || (Date.now() - lastLiveOfferSyncAt >= 20000)));

  try {
    const adminLoader = document.getElementById('adminLiveLoader');
    const phLoader = document.getElementById('phLiveLoader');

    if (effectiveLive) {
      if (isAdmin && adminLoader) adminLoader.style.display = 'block';
      if (!isAdmin && phLoader) phLoader.style.display = 'block';
    }

    const url = effectiveLive ? '/api/market/offers?live=true' : '/api/market/offers';
    const res = await fetch(url, { headers: authHeaders() });
    if (!res.ok) return;
    const data = await res.json();
    if (effectiveLive) lastLiveOfferSyncAt = Date.now();

    allMarketOffersMaster = Array.isArray(data.offers) ? data.offers : [];
    currentMarketOffers = filterOffersByQueryClient(allMarketOffersMaster, currentMarketSearchQuery);

    const fp = `${isAdmin ? 'A' : 'P'}:${currentUser ? currentUser.id : ''}:${currentMarketSearchQuery}:${allMarketOffersMaster.length}:` +
      allMarketOffersMaster.slice(0, 80).map(o => `${o.id}_${o.kalan}_${o.salePrice}_${o.hedef || 0}_${JSON.stringify(o.kullanilanKotalar || {})}`).join('|');

    if (fp !== lastMarketFingerprint || needsInitialPaint) {
      lastMarketFingerprint = fp;
      renderMarketTables(currentMarketOffers);
      renderMyOffers();
    }
    updateDashboardStats();

    const timeStr = new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const infoText = `Son Canlı Güncelleme: ${timeStr} (${allMarketOffersMaster.length} Aktif Teklif)`;
    const adminSyncInfo = document.getElementById('adminMarketSyncInfo');
    const phSyncInfo = document.getElementById('phMarketSyncInfo');
    if (adminSyncInfo) adminSyncInfo.innerText = infoText;
    if (phSyncInfo) phSyncInfo.innerText = infoText;
  } catch (err) {
    console.error('Pazar yeri yükleme hatası:', err);
  } finally {
    const adminLoader = document.getElementById('adminLiveLoader');
    const phLoader = document.getElementById('phLiveLoader');
    if (adminLoader) adminLoader.style.display = 'none';
    if (phLoader) phLoader.style.display = 'none';
  }
}

function normPhNameClient(name) {
  return String(name || '')
    .replace(/\s*\(Admin\)\s*/gi, '')
    .trim()
    .toLocaleLowerCase('tr-TR');
}

function getOfferQuotaInfoForUser(offer, userObj) {
  const myNorm = normPhNameClient(userObj && userObj.pharmacyName ? userObj.pharmacyName : '');
  const creatorNorm = normPhNameClient(offer && offer.creatorPharmacy ? offer.creatorPharmacy : '');
  const isMine = Boolean(myNorm && creatorNorm === myNorm);
  const isOzel = Boolean(offer && Number(offer.hedef) === 1);
  const rawTargets = (offer && Array.isArray(offer.hedefEczaneler)) ? offer.hedefEczaneler : [];
  const isTargetedToMe = Boolean(
    !isMine &&
    myNorm &&
    isOzel &&
    rawTargets.some(h => normPhNameClient(typeof h === 'object' && h ? h.name : h) === myNorm)
  );

  let allocatedQuota = 0;
  if (isOzel && offer && offer.hedefKotalar && typeof offer.hedefKotalar === 'object' && myNorm) {
    for (const [phKey, qVal] of Object.entries(offer.hedefKotalar)) {
      if (normPhNameClient(phKey) === myNorm) {
        allocatedQuota = Math.max(0, parseInt(qVal, 10) || 0);
        break;
      }
    }
  }

  let usedQuota = 0;
  if (allocatedQuota > 0 && offer && offer.kullanilanKotalar && typeof offer.kullanilanKotalar === 'object' && myNorm) {
    for (const [phKey, uVal] of Object.entries(offer.kullanilanKotalar)) {
      if (normPhNameClient(phKey) === myNorm) {
        usedQuota = Math.max(0, parseInt(uVal, 10) || 0);
        break;
      }
    }
  }

  const rawRemainingQuota = allocatedQuota > 0 ? Math.max(0, allocatedQuota - usedQuota) : (Number(offer?.kalan) || 0);
  const myRemainingQuota = allocatedQuota > 0
    ? Math.min(Number(offer?.kalan) || 0, rawRemainingQuota)
    : (Number(offer?.kalan) || 0);
  const quotaExhausted = allocatedQuota > 0 && rawRemainingQuota <= 0;

  return {
    isMine,
    isOzel,
    isTargetedToMe,
    allocatedQuota,
    usedQuota,
    myRemainingQuota,
    quotaExhausted
  };
}

function renderMarketTables(offers) {
  const isAdmin = currentUser && currentUser.role === 'admin';

  // Alınan teklifleri kontrol et (Katıldınız ibaresi için)
  const myPurchasedMap = {};
  if (myPurchasesCache && myPurchasesCache.purchases) {
    myPurchasesCache.purchases.forEach(p => {
      if (p.offerId) {
        myPurchasedMap[p.offerId] = (myPurchasedMap[p.offerId] || 0) + (p.quantity || 0);
      }
    });
  }

  // Giriş yapan eczaneye özel açılmış aktif teklifleri listenin en üstüne sabitle
  const sortedOffers = Array.isArray(offers) ? [...offers].sort((a, b) => {
    const qa = getOfferQuotaInfoForUser(a, currentUser);
    const qb = getOfferQuotaInfoForUser(b, currentUser);
    const prioA = (qa.isTargetedToMe && !qa.quotaExhausted && (Number(a.kalan) || 0) > 0) ? 1 : 0;
    const prioB = (qb.isTargetedToMe && !qb.quotaExhausted && (Number(b.kalan) || 0) > 0) ? 1 : 0;
    return prioB - prioA;
  }) : [];

  const generateRowHtml = (o) => {
    const qInfo = getOfferQuotaInfoForUser(o, currentUser);
    const isMine = qInfo.isMine;
    const joinedQty = myPurchasedMap[o.id] || qInfo.usedQuota || 0;
    const joinedHtml = joinedQty > 0 ? `<div style="font-size: 11px; color: #7e8299; font-weight: 500; margin-top: 2px;">Katıldınız (${joinedQty})</div>` : '';

    let ozelBadge = '';
    if (qInfo.isTargetedToMe) {
      if (qInfo.allocatedQuota > 0 && !qInfo.quotaExhausted) {
        ozelBadge = `<div style="margin-top: 4px;"><span style="background: #fef3c7; color: #92400e; border: 1px solid #f59e0b; font-size: 11px; font-weight: 800; padding: 3px 8px; border-radius: 6px; display: inline-flex; align-items: center; gap: 4px;">👋 Size Özel • Ayrılan: ${qInfo.myRemainingQuota} Kutu</span></div>`;
      } else if (qInfo.allocatedQuota > 0 && qInfo.quotaExhausted) {
        ozelBadge = `<div style="margin-top: 4px;"><span style="background: #dcfce7; color: #166534; border: 1px solid #86efac; font-size: 11px; font-weight: 700; padding: 3px 8px; border-radius: 6px; display: inline-flex; align-items: center; gap: 4px;">✅ Size Ayrılan Kota Alındı (${qInfo.allocatedQuota} Kutu)</span></div>`;
      } else {
        ozelBadge = `<div style="margin-top: 4px;"><span style="background: #fef3c7; color: #92400e; border: 1px solid #f59e0b; font-size: 11px; font-weight: 800; padding: 3px 8px; border-radius: 6px; display: inline-flex; align-items: center; gap: 4px;">👋 Size Özel Teklif</span></div>`;
      }
    } else if (o.hedef === 1 && o.hedefEczaneler && o.hedefEczaneler.length > 0) {
      const hasQuotas = o.hedefKotalar && Object.keys(o.hedefKotalar).length > 0;
      const quotaTooltip = hasQuotas
        ? Object.entries(o.hedefKotalar).map(([k, v]) => `${k}: ${v} Kutu`).join(', ')
        : o.hedefEczaneler.join(', ');
      const badgeLabel = hasQuotas
        ? `🎯 Özel Kota (${Object.keys(o.hedefKotalar).length} Eczane)`
        : '🎯 Özel';
      ozelBadge = `<span style="background: #fef3c7; color: #b45309; font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 4px; display: inline-block; margin-top: 3px;" title="Özel: ${escapeHtml(quotaTooltip)}">${badgeLabel}</span>`;
    }

    // Miad gün hesabı & Depo Yeni Sevk / Yakın Miad rozeti
    let expiryCellHtml = '';
    if (o.sourceType === 'depo' || o.expiry === 'DEPODAN_YENI' || !o.expiry) {
      expiryCellHtml = `
        <span style="background: #e0f2fe; color: #0369a1; font-size: 11px; font-weight: 700; padding: 4px 8px; border-radius: 6px; display: inline-block;">🏢 Depo Yeni Sevk</span>
        <div style="font-size: 10px; color: #64748b; margin-top: 2px;">Siparişle çekilecek</div>
      `;
    } else {
      let daysHtml = '';
      const exp = new Date(o.expiry);
      const now = new Date();
      if (!isNaN(exp.getTime())) {
        const days = Math.ceil((exp - now) / (1000 * 60 * 60 * 24));
        if (days > 0 && days <= 180) {
          daysHtml = `<div style="font-size: 10px; background: #fff1f2; color: #e11d48; font-weight: 700; margin-top: 3px; padding: 2px 6px; border-radius: 4px; display: inline-block;">🔥 Yakın Miad (${days} Gün)</div>`;
        } else if (days > 180) {
          daysHtml = `<div style="font-size: 11px; color: #009ef7; font-weight: 600; margin-top: 2px;">${days} Gün</div>`;
        }
      }
      expiryCellHtml = `<div style="font-size: 12px; color: #3f4254; font-weight: 500;">${escapeHtml(o.expiry)}</div>${daysHtml}`;
    }

    // Katıl butonu veya Kendi Teklifiniz + WhatsApp Duyuru
    let actionBtn = '';
    if (isMine) {
      actionBtn = `
        <div style="display: inline-flex; align-items: center; gap: 4px;">
          <span class="badge" style="background: #f4f6fa; color: #a1a5b7; font-size: 11px; font-weight: 600; padding: 4px 8px; border-radius: 4px;">Sizin Teklifiniz</span>
          <button type="button" onclick="shareOfferOnWhatsApp('${o.id}')" title="WhatsApp Grubunda Duyur" style="background: #dcfce7; color: #15803d; border: 1px solid #86efac; font-size: 11px; font-weight: 700; padding: 3px 7px; border-radius: 5px; cursor: pointer;">🟢 Paylaş</button>
        </div>
      `;
    } else if (qInfo.isTargetedToMe && qInfo.quotaExhausted) {
      actionBtn = `<span class="badge" style="background: #dcfce7; color: #15803d; font-size: 11px; font-weight: 700; padding: 4px 8px; border-radius: 5px;">✅ Kotanız Alındı</span>`;
    } else if (qInfo.isTargetedToMe) {
      const btnQtyTxt = qInfo.allocatedQuota > 0 ? ` (${qInfo.myRemainingQuota})` : '';
      actionBtn = `<button type="button" class="btn btn-sm btn-teklif-katil" onclick="openJoinOfferScreen('${o.id}')" style="background: #d97706; color: #ffffff; font-weight: 800; font-size: 12px; padding: 5px 12px; border-radius: 6px; border: none; cursor: pointer; transition: all 0.2s; box-shadow: 0 2px 6px rgba(217,119,6,0.3);">👋 Katıl${btnQtyTxt}</button>`;
    } else {
      actionBtn = `<button type="button" class="btn btn-sm btn-teklif-katil" onclick="openJoinOfferScreen('${o.id}')" style="background: #009ef7; color: #ffffff; font-weight: 700; font-size: 12px; padding: 5px 14px; border-radius: 6px; border: none; cursor: pointer; transition: all 0.2s; box-shadow: 0 2px 4px rgba(0,158,247,0.2);">Katıl</button>`;
    }

    // Fiyat, barem ve Cebimde Kalan Net Nakit rozeti
    const depoNum = Number(o.depoPrice || 0);
    const saleNum = Number(o.salePrice || 0);
    const depoStr = depoNum.toFixed(2);
    const saleStr = saleNum.toFixed(2);
    const boxSaving = depoNum > saleNum ? (depoNum - saleNum) : 0;
    const hasSupportBadge = (Number(o.ekDestekTl) > 0) || String(o.discountRule || '').includes('Firma Desteği');
    const baremRuleStr = o.discountRule
      ? `<div style="font-size: 11px; color: ${hasSupportBadge ? '#0369a1' : '#7e8299'}; font-weight: ${hasSupportBadge ? '700' : '400'}; margin-top: 2px;">${escapeHtml(o.discountRule)}</div>`
      : '';
    const netCashBadge = boxSaving >= 0.5
      ? `<div style="font-size: 10px; background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; padding: 2px 6px; border-radius: 4px; font-weight: 700; display: inline-block; margin-top: 3px;">💰 +₺${boxSaving.toFixed(2)}/kutu kâr</div>`
      : '';

    // Teklif notu
    let noteHtml = '<span style="color: #d1d5db;">-</span>';
    if (o.note && o.note.trim()) {
      const fullNote = o.note.trim();
      const safeProd = (o.product || '').replace(/'/g, "\\'").replace(/"/g, '&quot;');
      const safeNote = fullNote.replace(/'/g, "\\'").replace(/"/g, '&quot;');
      if (fullNote.length > 28) {
        noteHtml = `<div style="font-size: 12px; color: #3f4254; display: flex; align-items: center; gap: 4px;">
          <span>${escapeHtml(fullNote.slice(0, 25))}...</span>
          <button type="button" class="btn btn-sm" onclick="showNoteModal('${safeProd}', '${safeNote}')" style="background: #009ef7; color: white; border: none; border-radius: 4px; padding: 2px 7px; font-size: 11px; font-weight: 600; cursor: pointer;">Devamı</button>
        </div>`;
      } else {
        noteHtml = `<div style="font-size: 12px; color: #3f4254;">${escapeHtml(fullNote)}</div>`;
      }
    }

    const rowClasses = ['m-card-row'];
    if (qInfo.isTargetedToMe && !qInfo.quotaExhausted) rowClasses.push('special-offer-row-me');
    const rowSpecialClass = ` class="${rowClasses.join(' ')}"`;
    const kalanCellHtml = (qInfo.isTargetedToMe && qInfo.allocatedQuota > 0)
      ? `<div style="font-weight: 800; color: #b45309; font-size: 14px;">${qInfo.myRemainingQuota}</div><div style="font-size: 10px; color: #64748b; font-weight: 500;">Size ayrılan</div>`
      : `${o.kalan}`;

    return `
      <tr${rowSpecialClass} style="border-bottom: 1px solid #eff2f5;">
        <td class="m-col-action" data-label="Teklif No" style="white-space: nowrap; vertical-align: middle; padding: 12px 14px;">
          <div class="m-action-flex" style="display: flex; align-items: center; gap: 8px;">
            <span class="m-offer-id-tag" style="color: #009ef7; font-weight: 700; font-size: 13px; min-width: 44px;">#${o.id}</span>
            ${actionBtn}
          </div>
        </td>
        <td class="m-col-title" data-label="Ürün" style="vertical-align: middle; padding: 12px 14px;">
          <div class="m-prod-name" style="font-weight: 600; color: #181c32; font-size: 13px;">${escapeHtml(o.product)}</div>
          ${joinedHtml}
          ${ozelBadge}
        </td>
        <td class="m-col-kalan" data-label="Kalan Kutu" style="text-align: center; font-weight: 600; color: #3f4254; font-size: 13px; vertical-align: middle; padding: 12px 14px;">
          ${kalanCellHtml}
        </td>
        <td class="m-col-ph" data-label="Veren Eczane" style="color: #5e6278; font-size: 13px; vertical-align: middle; padding: 12px 14px;">
          ${escapeHtml(o.creatorPharmacy)}
        </td>
        <td class="m-col-expiry" data-label="Kaynak / Miad" style="text-align: center; vertical-align: middle; padding: 12px 14px;">
          ${expiryCellHtml}
        </td>
        <td class="m-col-depo" data-label="Depo Fiyatı" style="text-align: right; color: #7e8299; font-size: 13px; vertical-align: middle; padding: 12px 14px;">
          ₺ ${depoStr}
        </td>
        <td class="m-col-sale" data-label="Net Birim Fiyat" style="text-align: right; vertical-align: middle; padding: 12px 14px;">
          <div class="m-sale-price-val" style="color: #181c32; font-weight: 600; font-size: 13px;">₺ ${saleStr}</div>
          ${baremRuleStr}
          ${netCashBadge}
        </td>
        <td class="m-col-date" data-label="Tarih" style="text-align: center; color: #7e8299; font-size: 12px; vertical-align: middle; padding: 12px 14px;">
          ${escapeHtml(o.date || '-')}
        </td>
        <td class="m-col-note" data-label="Not" style="vertical-align: middle; padding: 12px 14px;">
          ${noteHtml}
        </td>
      </tr>
    `;
  };

  const batchSize = getDefaultMarketBatchSize();
  if (!marketVisibleLimit || marketVisibleLimit < batchSize) {
    marketVisibleLimit = batchSize;
  }
  const visibleOffers = sortedOffers.slice(0, marketVisibleLimit);
  const remainingCount = Math.max(0, sortedOffers.length - visibleOffers.length);
  const loadMoreHtml = remainingCount > 0 ? `
    <tr class="m-load-more-row">
      <td colspan="9" style="padding: 16px 12px; text-align: center;">
        <button type="button" onclick="loadMoreMarketOffers()" style="background: linear-gradient(135deg, #0284c7, #0369a1); color: #ffffff; border: none; border-radius: 10px; padding: 11px 22px; font-size: 13px; font-weight: 800; cursor: pointer; box-shadow: 0 2px 8px rgba(2,132,199,0.25);">
          👇 Daha Fazla Teklif Göster (+${Math.min(batchSize, remainingCount)} • Kalan: ${remainingCount})
        </button>
        <div style="font-size: 11.5px; color: #64748b; margin-top: 6px;">
          Toplam <strong>${sortedOffers.length}</strong> aktif teklifin ilk <strong>${visibleOffers.length}</strong> tanesi listeleniyor. Arama kutusundan tüm teklifler içinde anında filtreleme yapabilirsiniz.
        </div>
      </td>
    </tr>
  ` : '';

  const phTbody = document.getElementById('phMarketTableBody');
  const adminTbody = document.getElementById('adminMarketTableBody');

  if (!isAdmin) {
    if (adminTbody) adminTbody.innerHTML = '';
    if (phTbody) {
      if (phTbody.closest('table')) phTbody.closest('table').classList.add('m-card-table', 'm-offers-table');
      if (!sortedOffers || sortedOffers.length === 0) {
        phTbody.innerHTML = '<tr class="m-empty-row"><td colspan="9" class="text-center py-4" style="color: #7e8299;">Aranan kriterde açık teklif bulunamadı.</td></tr>';
      } else {
        phTbody.innerHTML = visibleOffers.map(generateRowHtml).join('') + loadMoreHtml;
      }
    }
  } else {
    if (phTbody) phTbody.innerHTML = '';
    if (adminTbody) {
      if (adminTbody.closest('table')) adminTbody.closest('table').classList.add('m-card-table', 'm-offers-table');
      if (!sortedOffers || sortedOffers.length === 0) {
        adminTbody.innerHTML = '<tr class="m-empty-row"><td colspan="9" class="text-center py-4" style="color: #7e8299;">Açık teklif bulunamadı.</td></tr>';
      } else {
        adminTbody.innerHTML = visibleOffers.map(generateRowHtml).join('') + loadMoreHtml;
      }
    }
  }
}

// Arama Filtreleri (Anlık Yerel + Debounce Korumalı)
const phMarketSearch = document.getElementById('phMarketSearch');
if (phMarketSearch) {
  phMarketSearch.addEventListener('input', (e) => {
    const val = e.target.value;
    clearTimeout(marketSearchDebounceTimer);
    marketSearchDebounceTimer = setTimeout(() => window.handleMarketSearchInput(val), 60);
  });
}
const adminMarketSearch = document.getElementById('adminMarketSearch');
if (adminMarketSearch) {
  adminMarketSearch.addEventListener('input', (e) => {
    const val = e.target.value;
    clearTimeout(marketSearchDebounceTimer);
    marketSearchDebounceTimer = setTimeout(() => window.handleMarketSearchInput(val), 60);
  });
}

// ==================== TEKLİFE KATIL EKRANI (2. EKRAN) ====================
window.openJoinOfferScreen = function(offerId) {
  const offer = currentMarketOffers.find(o => String(o.id) === String(offerId));
  if (!offer) {
    alert('Teklif bulunamadı.');
    return;
  }

  const qInfo = getOfferQuotaInfoForUser(offer, currentUser);
  if (qInfo.isTargetedToMe && qInfo.quotaExhausted) {
    alert(`Bu özel teklifte eczaneniz için ayrılan kota (${qInfo.allocatedQuota} kutu) tamamlanmıştır.`);
    return;
  }

  const isAdmin = currentUser && currentUser.role === 'admin';
  const prefix = isAdmin ? 'admin' : 'ph';

  const offerIdEl = document.getElementById(`${prefix}JoinOfferId`);
  const noteEl = document.getElementById(`${prefix}JoinScreenNote`);
  const prodEl = document.getElementById(`${prefix}JoinScreenProduct`);
  const sellerEl = document.getElementById(`${prefix}JoinScreenSeller`);
  const priceEl = document.getElementById(`${prefix}JoinScreenPrice`);
  const minQtyEl = document.getElementById(`${prefix}JoinScreenMinQty`);
  const maxQtyEl = document.getElementById(`${prefix}JoinScreenMaxQty`);
  const qtyInputEl = document.getElementById(`${prefix}JoinScreenQtyInput`);

  const hasMyQuota = qInfo.isTargetedToMe && qInfo.allocatedQuota > 0;
  const effectiveMax = hasMyQuota ? qInfo.myRemainingQuota : (Number(offer.kalan) || 0);
  const effectiveMin = hasMyQuota
    ? effectiveMax
    : Math.min(offer.minAlim || 1, Math.max(1, effectiveMax));
  const defaultQty = hasMyQuota ? effectiveMax : effectiveMin;
  const lockNoticeEl = document.getElementById(`${prefix}JoinQuotaLockNotice`);

  if (offerIdEl) offerIdEl.value = offer.id;
  if (noteEl) noteEl.value = offer.note || '';
  if (prodEl) prodEl.value = offer.product || '';
  if (sellerEl) sellerEl.value = offer.creatorPharmacy || '';
  if (priceEl) priceEl.value = `${Number(offer.salePrice || 0).toFixed(2)} TL`;
  if (minQtyEl) {
    minQtyEl.value = hasMyQuota
      ? `${effectiveMin} Adet (🔒 Sabit Taahhüt)`
      : `${effectiveMin} Adet`;
  }
  if (maxQtyEl) {
    maxQtyEl.value = hasMyQuota
      ? `${effectiveMax} Adet (🔒 Sabit Taahhüt)`
      : `${effectiveMax}`;
  }

  if (qtyInputEl) {
    qtyInputEl.value = defaultQty;
    qtyInputEl.min = effectiveMin;
    qtyInputEl.max = effectiveMax;
    qtyInputEl.readOnly = hasMyQuota;
    qtyInputEl.classList.toggle('qty-input-locked', hasMyQuota);
  }

  if (lockNoticeEl) {
    if (hasMyQuota) {
      lockNoticeEl.innerHTML = `🔒 <strong>Taahhütlü Özel Sipariş:</strong> Bu teklifte adınıza ayrılan sabit miktar <strong>${effectiveMax} kutudur</strong>. Adet düşürülemez ve onay sonrası tek taraflı iptal yapılamaz.`;
      lockNoticeEl.style.display = 'block';
    } else {
      lockNoticeEl.innerHTML = '';
      lockNoticeEl.style.display = 'none';
    }
  }

  updateJoinScreenTotalCalc(prefix, offer);

  navigateToTab('join-offer');
};

window.updateJoinScreenTotalCalc = function(prefix, optOffer) {
  const offerId = document.getElementById(`${prefix}JoinOfferId`)?.value;
  const offer = optOffer || currentMarketOffers.find(o => String(o.id) === String(offerId));
  if (!offer) return;

  const qtyInput = document.getElementById(`${prefix}JoinScreenQtyInput`);
  const qty = parseInt(qtyInput?.value, 10) || 0;
  const total = qty * (offer.salePrice || 0);
  const depoTotal = qty * (offer.depoPrice || offer.salePrice || 0);
  const netCashSaved = Math.max(0, depoTotal - total);
  const pctSaved = depoTotal > 0 ? Math.round((netCashSaved / depoTotal) * 100) : 0;

  const calcEl = document.getElementById(`${prefix}JoinScreenTotalCalc`);
  if (calcEl) {
    if (netCashSaved > 1) {
      calcEl.innerHTML = `
        <div>Toplam Tutar: <strong>₺ ${total.toFixed(2)}</strong></div>
        <div style="margin-top: 6px; padding: 6px 10px; background: #dcfce7; color: #166534; border: 1px solid #86efac; border-radius: 6px; font-size: 12px; font-weight: 800;">
          🎯 Depo yerine buradan alarak net ₺ ${netCashSaved.toFixed(2)} cebinizde kalıyor (%${pctSaved} ekstra kâr)
        </div>
      `;
    } else {
      calcEl.innerText = `Toplam Tutar: ₺ ${total.toFixed(2)}`;
    }
  }
};

window.handleJoinOfferSubmit = async function(event, prefix) {
  event.preventDefault();
  const offerId = document.getElementById(`${prefix}JoinOfferId`)?.value;
  const qtyInput = document.getElementById(`${prefix}JoinScreenQtyInput`);
  const quantity = parseInt(qtyInput?.value, 10);

  if (!offerId || !quantity || quantity <= 0) {
    alert('Lütfen geçerli bir alım miktarı giriniz.');
    return;
  }

  const offer = currentMarketOffers.find(o => String(o.id) === String(offerId));
  if (offer) {
    const qInfo = getOfferQuotaInfoForUser(offer, currentUser);
    const hasMyQuota = qInfo.isTargetedToMe && qInfo.allocatedQuota > 0;
    const effectiveMax = hasMyQuota ? qInfo.myRemainingQuota : (Number(offer.kalan) || 0);
    const effectiveMin = Math.min(offer.minAlim || 1, Math.max(1, effectiveMax));

    if (hasMyQuota && quantity !== effectiveMax) {
      alert(`Bu özel teklifte eczaneniz için taahhüt edilen sabit miktar ${effectiveMax} kutudur. Eksik veya fazla alım yapılamaz.`);
      return;
    }
    if (quantity < effectiveMin) {
      alert(`En az ${effectiveMin} adet alım yapabilirsiniz.`);
      return;
    }
    if (quantity > offer.kalan) {
      alert(`Bu teklifte en fazla ${offer.kalan} adet mevcuttur.`);
      return;
    }
  }

  const submitBtn = document.getElementById(prefix === 'admin' ? 'btnAdminSubmitJoinScreen' : 'btnPhSubmitJoinScreen');
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.innerText = 'İşlem Yapılıyor...';
  }

  try {
    const res = await fetch('/api/market/offers/join', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ offerId, quantity })
    });
    const result = await res.json();
    if (!res.ok) {
      throw new Error(result.error || 'Teklife katılma işlemi başarısız');
    }

    alert(`Tebrikler! ${quantity} adet "${offer ? offer.product : 'ürün'}" başarıyla alındı.\nAlım ve teslimat kayıtlarınız oluşturuldu.`);

    myPurchasesCache = null;
    myDeliveriesCache = null;
    await fetchMarketOffers('', false);
    navigateToTab('market');
  } catch (err) {
    alert('Hata: ' + err.message);
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.innerText = 'Teklife Katıl';
    }
  }
};

window.toggleMarketFilter = function(prefix) {
  const row = document.getElementById(`${prefix}MarketFilterRow`);
  if (!row) return;
  row.style.display = (row.style.display === 'none') ? 'flex' : 'none';
};

window.showNoteModal = function(prodName, noteContent) {
  const modal = document.getElementById('noteDetailModal');
  if (!modal) return;
  document.getElementById('noteModalProdName').innerText = prodName || '-';
  document.getElementById('noteModalContent').innerText = noteContent || '-';
  modal.classList.add('active');
};

window.closeNoteModal = function() {
  const modal = document.getElementById('noteDetailModal');
  if (modal) modal.classList.remove('active');
};

// ==================== YENİ TEKLİF FORMU (ECZANE & ADMİN SOL MENÜ) ====================

function collectSpecialOfferTargets(prefix) {
  const checklistSel = prefix === 'admin' ? '.admin-pharmacy-checklist' : '.ph-pharmacy-checklist';
  const rows = Array.from(document.querySelectorAll(`${checklistSel} .ph-quota-row`));
  const hedefEczaneler = [];
  const hedefKotalar = {};
  const missingQuotaPharmacies = [];
  let quotaSum = 0;

  rows.forEach(row => {
    const cb = row.querySelector('input[type="checkbox"]');
    const qInp = row.querySelector('.ph-quota-input');
    if (!cb || !cb.checked) return;
    const phName = cb.value.trim();
    if (!phName) return;
    hedefEczaneler.push(phName);
    const qVal = parseInt(qInp?.value, 10) || 0;
    if (qVal > 0) {
      hedefKotalar[phName] = qVal;
      quotaSum += qVal;
    } else {
      missingQuotaPharmacies.push(phName);
    }
  });

  return {
    hedefEczaneler,
    hedefKotalar,
    hasAnyQuota: Object.keys(hedefKotalar).length > 0,
    missingQuotaPharmacies,
    quotaSum
  };
}

function formatOfferSupportTl(val) {
  const num = Number(val) || 0;
  const isWhole = Math.abs(num - Math.round(num)) < 0.001;
  return num.toLocaleString('tr-TR', {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: 2
  });
}

function buildOfferDiscountRuleText({ alimSarti, komisyonOrani, ekDestekTl }) {
  const parts = [];
  if (alimSarti) {
    parts.push(`(${String(alimSarti).replace(/[()]/g, '')})`);
  }
  if (komisyonOrani > 0) {
    parts.push(alimSarti ? `%${komisyonOrani} İsk.` : `%${komisyonOrani} İskonto`);
  }
  if (ekDestekTl > 0) {
    parts.push(`₺${formatOfferSupportTl(ekDestekTl)} Firma Desteği`);
  }
  return parts.join(' - ');
}

// 1. Admin Sekmesindeki Form Submit
const formAdminNewOffer = document.getElementById('formAdminNewOffer');
if (formAdminNewOffer) {
  formAdminNewOffer.addEventListener('submit', async (e) => {
    e.preventDefault();
    const product = document.getElementById('adminOfferProduct').value.trim();
    let quantity = parseInt(document.getElementById('adminOfferQuantity').value, 10);
    const minAlim = parseInt(document.getElementById('adminOfferMinAlim')?.value, 10) || 1;
    const sourceType = document.querySelector('input[name="adminOfferSourceType"]:checked')?.value || 'depo';
    const rawExpiry = document.getElementById('adminOfferExpiry').value;
    if (sourceType === 'stok' && !rawExpiry) {
      alert('Elimdeki stoktan dağıtım seçtiğinizde lütfen ürünün Miad tarihini giriniz.');
      return;
    }
    const expiry = sourceType === 'depo' ? 'DEPODAN_YENI' : rawExpiry;
    const depoPrice = parseFloat(document.getElementById('adminOfferDepoPrice').value);
    const salePrice = parseFloat(document.getElementById('adminOfferSalePrice').value);
    const adminAna = parseInt(document.getElementById('adminOfferAlimSartiAna')?.value, 10) || 1;
    const adminMf = parseInt(document.getElementById('adminOfferAlimSartiMf')?.value, 10) || 0;
    const alimSarti = adminMf > 0 ? `${adminAna}+${adminMf}` : (adminAna > 1 ? `${adminAna}+0` : '');
    const komisyonOrani = parseFloat(document.getElementById('adminOfferKomisyonOrani')?.value) || 0;
    const ekDestekTl = parseFloat(document.getElementById('adminOfferEkDestekTl')?.value) || 0;
    const hedef = parseInt(document.getElementById('adminOfferHedef')?.value, 10) || 0;
    const creatorPharmacyOverride = (document.getElementById('adminOfferCreatorSelect')?.value || '').trim();
    const specialData = collectSpecialOfferTargets('admin');
    const hedefEczaneler = hedef === 1 ? specialData.hedefEczaneler : [];
    const hedefKotalar = hedef === 1 ? specialData.hedefKotalar : {};

    if (hedef === 1) {
      if (hedefEczaneler.length === 0) {
        alert('Özel teklif seçtiğinizde lütfen listeden en az bir eczane seçin veya alacağı adedi girin.');
        return;
      }
      if (specialData.hasAnyQuota) {
        if (specialData.missingQuotaPharmacies.length > 0) {
          alert(`Kota dağılımı yaptığınızda seçili tüm eczanelerin alacağı adedi yazmalısınız.\nAdet girilmeyen: ${specialData.missingQuotaPharmacies.join(', ')}`);
          return;
        }
        if (!quantity || quantity !== specialData.quotaSum) {
          quantity = specialData.quotaSum;
          document.getElementById('adminOfferQuantity').value = String(quantity);
          document.getElementById('adminOfferQuantity').dispatchEvent(new Event('input', { bubbles: true }));
        }
      }
    }

    const ekDestekAdet = ekDestekTl > 0
      ? (parseInt(document.getElementById('adminOfferEkDestekAdet')?.value, 10) || quantity || 0)
      : 0;
    if (ekDestekTl > 0 && ekDestekAdet <= 0) {
      alert('Ek Firma Desteği (TL) girdiğinizde lütfen destek alınan kutu adedini giriniz.');
      return;
    }

    // Son satış fiyatını güncel oku (kota veya destek kutusu az önce değiştiyse)
    const finalSalePrice = parseFloat(document.getElementById('adminOfferSalePrice').value) || salePrice;
    if (!finalSalePrice || finalSalePrice <= 0) {
      alert('Geçerli bir teklif satış fiyatı hesaplanamadı. Lütfen ürün fiyatını ve firma desteği tutarını kontrol ediniz.');
      return;
    }

    const note = (document.getElementById('adminOfferNote')?.value || '').trim();
    const discountRule = buildOfferDiscountRuleText({ alimSarti, komisyonOrani, ekDestekTl });
    const msgEl = document.getElementById('adminNewOfferMsg');

    try {
      const res = await fetch('/api/market/offers/create', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          product,
          quantity,
          minAlim,
          sourceType,
          expiry,
          depoPrice,
          salePrice: finalSalePrice,
          discountRule,
          alimSarti,
          komisyonOrani,
          ekDestekTl,
          ekDestekAdet,
          hedef,
          hedefEczaneler,
          hedefKotalar,
          creatorPharmacyOverride,
          note
        })
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || 'Teklif açılamadı');

      const openedForLabel = creatorPharmacyOverride
        ? `✅ Teklif doğrudan <strong>${escapeHtml(creatorPharmacyOverride)}</strong> adına başarıyla açıldı!`
        : `✅ Teklifiniz başarıyla gruba açıldı!`;
      const savedHtml = `${openedForLabel} <button type="button" onclick="shareOfferOnWhatsApp('${result.offer?.id}')" style="margin-left:10px;background:#16a34a;color:#fff;border:none;border-radius:6px;padding:5px 12px;font-weight:700;cursor:pointer;">🟢 WhatsApp Grubunda Duyur</button>`;

      window.resetNewOfferForm('admin', false);
      if (msgEl) {
        msgEl.style.background = '#d1fae5';
        msgEl.style.color = '#065f46';
        msgEl.innerHTML = savedHtml;
        msgEl.style.display = 'block';
      }

      myOffersCache = null;
      fetchMyOffers(true);
      fetchMarketOffers();
      fetchPharmacyDashboard();
    } catch (err) {
      msgEl.style.background = '#fee2e2';
      msgEl.style.color = '#991b1b';
      msgEl.innerText = 'Hata: ' + err.message;
      msgEl.style.display = 'block';
    }
  });
}

// 4. Eczane Portalındaki Form Submit
const formNewOffer = document.getElementById('formNewOffer');
if (formNewOffer) {
  formNewOffer.addEventListener('submit', async (e) => {
    e.preventDefault();
    const product = document.getElementById('offerProduct').value.trim();
    let quantity = parseInt(document.getElementById('offerQuantity').value, 10);
    const minAlim = parseInt(document.getElementById('offerMinAlim')?.value, 10) || 1;
    const sourceType = document.querySelector('input[name="phOfferSourceType"]:checked')?.value || 'depo';
    const rawExpiry = document.getElementById('offerExpiry').value;
    if (sourceType === 'stok' && !rawExpiry) {
      alert('Elimdeki stoktan dağıtım seçtiğinizde lütfen ürünün Miad tarihini giriniz.');
      return;
    }
    const expiry = sourceType === 'depo' ? 'DEPODAN_YENI' : rawExpiry;
    const depoPrice = parseFloat(document.getElementById('offerDepoPrice').value);
    const salePrice = parseFloat(document.getElementById('offerSalePrice').value);
    const phAna = parseInt(document.getElementById('offerAlimSartiAna')?.value, 10) || 1;
    const phMf = parseInt(document.getElementById('offerAlimSartiMf')?.value, 10) || 0;
    const alimSarti = phMf > 0 ? `${phAna}+${phMf}` : (phAna > 1 ? `${phAna}+0` : '');
    const komisyonOrani = parseFloat(document.getElementById('offerKomisyonOrani')?.value) || 0;
    const ekDestekTl = parseFloat(document.getElementById('offerEkDestekTl')?.value) || 0;
    const hedef = parseInt(document.getElementById('offerHedef')?.value, 10) || 0;
    const specialData = collectSpecialOfferTargets('ph');
    const hedefEczaneler = hedef === 1 ? specialData.hedefEczaneler : [];
    const hedefKotalar = hedef === 1 ? specialData.hedefKotalar : {};

    if (hedef === 1) {
      if (hedefEczaneler.length === 0) {
        alert('Özel teklif seçtiğinizde lütfen listeden en az bir eczane seçin veya alacağı adedi girin.');
        return;
      }
      if (specialData.hasAnyQuota) {
        if (specialData.missingQuotaPharmacies.length > 0) {
          alert(`Kota dağılımı yaptığınızda seçili tüm eczanelerin alacağı adedi yazmalısınız.\nAdet girilmeyen: ${specialData.missingQuotaPharmacies.join(', ')}`);
          return;
        }
        if (!quantity || quantity !== specialData.quotaSum) {
          quantity = specialData.quotaSum;
          document.getElementById('offerQuantity').value = String(quantity);
          document.getElementById('offerQuantity').dispatchEvent(new Event('input', { bubbles: true }));
        }
      }
    }

    const ekDestekAdet = ekDestekTl > 0
      ? (parseInt(document.getElementById('offerEkDestekAdet')?.value, 10) || quantity || 0)
      : 0;
    if (ekDestekTl > 0 && ekDestekAdet <= 0) {
      alert('Ek Firma Desteği (TL) girdiğinizde lütfen destek alınan kutu adedini giriniz.');
      return;
    }

    const finalSalePrice = parseFloat(document.getElementById('offerSalePrice').value) || salePrice;
    if (!finalSalePrice || finalSalePrice <= 0) {
      alert('Geçerli bir teklif satış fiyatı hesaplanamadı. Lütfen ürün fiyatını ve firma desteği tutarını kontrol ediniz.');
      return;
    }

    const note = (document.getElementById('offerNote')?.value || '').trim();
    const discountRule = buildOfferDiscountRuleText({ alimSarti, komisyonOrani, ekDestekTl });
    const msgEl = document.getElementById('newOfferMsg');

    try {
      const res = await fetch('/api/market/offers/create', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          product,
          quantity,
          minAlim,
          sourceType,
          expiry,
          depoPrice,
          salePrice: finalSalePrice,
          discountRule,
          alimSarti,
          komisyonOrani,
          ekDestekTl,
          ekDestekAdet,
          hedef,
          hedefEczaneler,
          hedefKotalar,
          note
        })
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || 'Teklif açılamadı');

      const savedHtml = `✅ Teklifiniz başarıyla gruba açıldı! <button type="button" onclick="shareOfferOnWhatsApp('${result.offer?.id}')" style="margin-left:10px;background:#16a34a;color:#fff;border:none;border-radius:6px;padding:5px 12px;font-weight:700;cursor:pointer;">🟢 WhatsApp Grubunda Duyur</button>`;

      window.resetNewOfferForm('ph', false);
      if (msgEl) {
        msgEl.style.background = '#d1fae5';
        msgEl.style.color = '#065f46';
        msgEl.innerHTML = savedHtml;
        msgEl.style.display = 'block';
      }

      myOffersCache = null;
      fetchMyOffers(true);
      fetchMarketOffers();
      fetchPharmacyDashboard();
    } catch (err) {
      msgEl.style.background = '#fee2e2';
      msgEl.style.color = '#991b1b';
      msgEl.innerText = 'Hata: ' + err.message;
      msgEl.style.display = 'block';
    }
  });
}

// ==================== KARGO & TESLİMAT TAKİBİ ====================
// ==================== KARGO & TESLİMAT TAKİBİ & LAZY LOAD ====================
let myPurchasesCache = null;
let myDeliveriesCache = null;

async function fetchPharmacyDeliveries() {
  try {
    const [resP, resS] = await Promise.all([
      fetch('/api/pharmacy/purchases', { headers: authHeaders() }).catch(() => null),
      fetch('/api/pharmacy/shipments', { headers: authHeaders() }).catch(() => null)
    ]);

    let incoming = [];
    let outgoing = [];

    if (resP && resP.ok) {
      const dataP = await resP.json();
      myPurchasesCache = dataP.purchases || [];
      incoming = (dataP.purchases || []).filter(p => p.durum !== 'Tamamlandı' && !String(p.durum).includes('İptal'));
    }

    if (resS && resS.ok) {
      const dataS = await resS.json();
      myDeliveriesCache = dataS.shipments || [];
      outgoing = (dataS.shipments || []).filter(s => s.durum !== 'Tamamlandı' && !String(s.durum).includes('İptal'));
    }

    // İkincil Güvence: Eğer API boş dönerse pending_queue.json üzerinden oku
    if ((!myPurchasesCache || myPurchasesCache.length === 0) && (!myDeliveriesCache || myDeliveriesCache.length === 0)) {
      const fRes = await fetch('/data/pending_queue.json').catch(() => null);
      if (fRes && fRes.ok) {
        const queue = await fRes.json();
        const pName = currentUser && currentUser.pharmacyName ? currentUser.pharmacyName : 'Soğuksu Eczanesi';
        const myNorm = pName.replace(/\s*\(Admin\)\s*/i, '').trim().toLowerCase();
        
        myPurchasesCache = queue.filter(t => (t.buyer || '').replace(/\s*\(Admin\)\s*/i, '').trim().toLowerCase() === myNorm);
        myDeliveriesCache = queue.filter(t => (t.seller || '').replace(/\s*\(Admin\)\s*/i, '').trim().toLowerCase() === myNorm);
        
        incoming = myPurchasesCache.filter(p => p.durum !== 'Tamamlandı' && !String(p.durum).includes('İptal'));
        outgoing = myDeliveriesCache.filter(s => s.durum !== 'Tamamlandı' && !String(s.durum).includes('İptal'));
      }
    }

    currentDeliveries = { incoming, outgoing };
    updateDeliveryBadges(currentDeliveries);
    updateDashboardStats();
  } catch (err) {
    console.error('Kargo yükleme hatası:', err);
  }
}

function updateDeliveryBadges(deliveries) {
  const incList = (deliveries && deliveries.incoming) || [];
  const outList = (deliveries && deliveries.outgoing) || [];

  const sideAlimPh = document.getElementById('sidebarPhAlimBadge');
  const sideAlimAdmin = document.getElementById('sidebarAdminAlimBadge');
  const sideGondPh = document.getElementById('sidebarPhGonderimBadge');
  const sideGondAdmin = document.getElementById('sidebarAdminGonderimBadge');

  const dashAlimAdmin = document.getElementById('adminDashAlimCount');
  const dashAlimPh = document.getElementById('phDashAlimCount');
  const dashGondAdmin = document.getElementById('adminDashGonderimCount');
  const dashGondPh = document.getElementById('phDashGonderimCount');

  if (dashAlimAdmin) dashAlimAdmin.innerText = incList.length;
  if (dashAlimPh) dashAlimPh.innerText = incList.length;
  if (dashGondAdmin) dashGondAdmin.innerText = outList.length;
  if (dashGondPh) dashGondPh.innerText = outList.length;

  if (sideAlimPh) {
    sideAlimPh.innerText = incList.length;
    sideAlimPh.style.display = incList.length > 0 ? 'inline-block' : 'none';
  }
  if (sideAlimAdmin) {
    sideAlimAdmin.innerText = incList.length;
    sideAlimAdmin.style.display = incList.length > 0 ? 'inline-block' : 'none';
  }
  if (sideGondPh) {
    sideGondPh.innerText = outList.length;
    sideGondPh.style.display = outList.length > 0 ? 'inline-block' : 'none';
  }
  if (sideGondAdmin) {
    sideGondAdmin.innerText = outList.length;
    sideGondAdmin.style.display = outList.length > 0 ? 'inline-block' : 'none';
  }
}

// -------------------- 1. SADECE ALIMLARIM (SCREENSHOT 1 BİREBİR TASARIM) --------------------
async function fetchMyPurchases(forceRefresh = false) {
  if (!currentUser) return;
  const pName = (currentUser.pharmacyName || '').trim();

  const phTbody = document.getElementById('phPurchasesTableBody');
  const adminTbody = document.getElementById('adminPurchasesTableBody');

  if (myPurchasesCache && !forceRefresh) {
    renderPurchases(myPurchasesCache);
    return;
  }

  const loadingRow = '<tr><td colspan="9" class="text-center py-4" style="color: #0284c7; font-weight: 600;"><span class="spin-animation" style="display:inline-block; margin-right:8px;">⏳</span>Alımlarınız taranıyor ve çekiliyor...</td></tr>';
  if (phTbody) phTbody.innerHTML = loadingRow;
  if (adminTbody) adminTbody.innerHTML = loadingRow;

  let list = [];
  try {
    const res = await fetch('/api/pharmacy/purchases', { headers: authHeaders() });
    if (res.ok) {
      const data = await res.json();
      list = data.purchases || [];
    }
  } catch (err) {
    console.error('Alımlar çekilemedi:', err);
  }

  myPurchasesCache = list;
  renderPurchases(list);
}

let purchasesVisibleLimit = 40;
let lastPurchasesFilterQuery = '';
window.loadMorePurchasesRows = function() {
  purchasesVisibleLimit += 40;
  if (myPurchasesCache) renderPurchases(myPurchasesCache, lastPurchasesFilterQuery);
};

function renderPurchases(list, filterQuery = '') {
  if (!Array.isArray(list)) list = [];
  if (filterQuery !== lastPurchasesFilterQuery) {
    lastPurchasesFilterQuery = filterQuery;
    purchasesVisibleLimit = 40;
  }
  let filtered = list;
  if (filterQuery) {
    const q = filterQuery.toLowerCase().trim();
    filtered = list.filter(p =>
      (p.productName || p.product || '').toLowerCase().includes(q) ||
      (p.seller || '').toLowerCase().includes(q) ||
      (p.durum || p.status || '').toLowerCase().includes(q) ||
      (p.date || '').toLowerCase().includes(q) ||
      (p.teklifId || p.offerId || p.id || '').toLowerCase().includes(q) ||
      (p.barcode || '').toLowerCase().includes(q)
    );
  }

  const visiblePurchases = filtered.slice(0, purchasesVisibleLimit);
  const remPurchases = Math.max(0, filtered.length - visiblePurchases.length);
  const loadMorePurHtml = remPurchases > 0
    ? `<tr class="m-load-more-row"><td colspan="9" style="padding: 14px; text-align: center;"><button type="button" onclick="loadMorePurchasesRows()" style="background: #0284c7; color: #fff; border: none; border-radius: 10px; padding: 10px 20px; font-size: 12.5px; font-weight: 800; cursor: pointer;">👇 Daha Fazla Alım Göster (+${Math.min(40, remPurchases)} • Kalan: ${remPurchases})</button></td></tr>`
    : '';

  const rowsHtml = filtered.length === 0
    ? '<tr><td colspan="9" class="text-center py-4" style="color: var(--text-muted);">Kayıtlı alım bulunamadı.</td></tr>'
    : (visiblePurchases.map(item => {
        const key = item.key || item.id;
        const durum = item.durum || item.status || 'Rezerve';
        const itsCount = Array.isArray(item.itsBarcodes) ? item.itsBarcodes.length : (item.itsBarcodesText ? item.itsBarcodesText.trim().split('\n').filter(Boolean).length : 0);
        const buyerItsBtn = itsCount > 0 
          ? `<button type="button" onclick="copyBuyerItsBarcodes('${key}')" class="btn btn-sm" style="background: #f0fdf4; color: #15803d; border: 1px solid #86efac; font-weight: 600; font-size: 11px; padding: 4px 7px; border-radius: 5px; cursor: pointer; display: inline-flex; align-items: center; gap: 3px;" title="Satıcının girdiği ITS karekodlarını kopyala"><span>📋 ITS</span><span style="background: #22c55e; color: #ffffff; font-size: 10px; padding: 0 4px; border-radius: 4px; font-weight: 700;">${itsCount}</span></button>`
          : '';

        const shippedTime = item.shippedAt ? new Date(item.shippedAt).getTime() : (item.createdAt || (item.date ? new Date(item.date).getTime() : Date.now()));
        const remainingMs = Math.max(0, (shippedTime + (3 * 24 * 60 * 60 * 1000)) - Date.now());
        const remHours = Math.floor(remainingMs / (1000 * 60 * 60));
        const remDays = Math.floor(remHours / 24);
        const remHoursOnly = remHours % 24;
        const countdownText = remainingMs > 0 
          ? (remDays > 0 ? `${remDays}g ${remHoursOnly}s` : `${remHours} saat`)
          : 'Süre doldu';
        const isAutoApproved = item.approvalType === 'Sistem Tarafından Onaylandı' || item.autoApproved;
        
        const isCommittedQuotaTx = Boolean(
          item.isCommittedQuota ||
          (() => {
            const refId = String(item.teklifId || item.offerId || '');
            if (!refId || !Array.isArray(currentMarketOffers)) return false;
            const linkedOffer = currentMarketOffers.find(o => String(o.id) === refId);
            return Boolean(linkedOffer && Number(linkedOffer.hedef) === 1 && linkedOffer.hedefKotalar && Object.keys(linkedOffer.hedefKotalar).length > 0);
          })()
        );
        const isAdminViewer = Boolean(currentUser && currentUser.role === 'admin');

        // İşlem butonu mantığı:
        let islemBtn = '';
        if (durum === 'Rezerve') {
          if (isCommittedQuotaTx && !isAdminViewer) {
            islemBtn = `<span style="background: #fef3c7; color: #92400e; border: 1px solid #f59e0b; font-weight: 700; font-size: 11px; padding: 4px 8px; border-radius: 5px; display: inline-block;" title="Taahhütlü özel sipariş alımları alıcı tarafından iptal edilemez">🔒 Taahhütlü</span>`;
          } else {
            islemBtn = `<button type="button" onclick="handleCancelPurchase('${key}')" class="btn btn-sm" style="background: #1e1e2d; color: #ffffff; font-weight: 600; font-size: 11px; padding: 4px 10px; border-radius: 5px; border: none; cursor: pointer; transition: all 0.2s;">İptal Et</button>`;
          }
        } else if (durum === 'Gönderildi') {
          islemBtn = `
            <div style="display: inline-flex; align-items: center; gap: 4px; white-space: nowrap;">
              <button type="button" onclick="handleConfirmPurchase('${key}')" class="btn btn-sm" style="background: #009ef7; color: #ffffff; font-weight: 600; font-size: 11px; padding: 4px 10px; border-radius: 5px; border: none; cursor: pointer; transition: all 0.2s;">Onayla</button>
              <span style="background: #fffbeb; color: #b45309; border: 1px solid #fde68a; font-size: 10px; font-weight: 700; padding: 3px 6px; border-radius: 4px;" title="3 gün içinde onaylanmazsa sistem otomatik onaylayacaktır">⏳ ${countdownText}</span>
              ${buyerItsBtn}
            </div>
          `;
        } else if (durum === 'Tamamlandı') {
          const compBadge = isAutoApproved
            ? `<span style="background: #f1f5f9; color: #475569; border: 1px solid #cbd5e1; font-weight: 600; font-size: 11px; padding: 4px 7px; border-radius: 5px; display: inline-block;" title="3 gün içinde onay verilmediği için sistem tarafından onaylandı">🤖 Sistem Onaylı</span>`
            : `<span style="background: #dcfce7; color: #15803d; border: 1px solid #bbf7d0; font-weight: 600; font-size: 11px; padding: 4px 7px; border-radius: 5px; display: inline-block;">Tamamlandı</span>`;
          islemBtn = `
            <div style="display: inline-flex; align-items: center; gap: 4px; white-space: nowrap;">
              ${compBadge}
              ${buyerItsBtn}
            </div>
          `;
        } else {
          islemBtn = `<span style="background: #f1f5f9; color: #64748b; font-weight: 600; font-size: 11px; padding: 4px 8px; border-radius: 5px; display: inline-block;">İptal</span>`;
        }

        // Durum rozeti:
        let durumBadge = '';
        if (durum === 'Rezerve') {
          durumBadge = `<span style="color: #7239ea; font-weight: 600; font-size: 13px;">Rezerve</span>`;
        } else if (durum === 'Gönderildi') {
          durumBadge = `<span style="color: #009ef7; font-weight: 600; font-size: 13px;">Gönderildi</span>`;
        } else if (durum === 'Tamamlandı') {
          durumBadge = isAutoApproved
            ? `<span style="color: #475569; font-weight: 600; font-size: 12px;" title="3 gün içinde onaylanmadığı için sistem tarafından onaylandı">Sistem Tarafından Onaylandı</span>`
            : `<span style="color: #50cd89; font-weight: 600; font-size: 13px;">Tamamlandı</span>`;
        } else {
          durumBadge = `<span style="color: #f1416c; font-weight: 600; font-size: 13px;">İptal Edildi</span>`;
        }

        let shipMethodBadge = '';
        if (item.deliveryMethod) {
          const icon = item.deliveryMethod === 'Plasiyer' ? '🛵' : (item.deliveryMethod === 'Kargo' ? '📦' : (item.deliveryMethod === 'Elden' ? '🤝' : '🏢'));
          shipMethodBadge = `<div style="font-size: 11px; color: #0284c7; font-weight: 700; margin-top: 3px;">${icon} ${escapeHtml(item.deliveryMethod)}${item.deliveryDetail ? ': ' + escapeHtml(item.deliveryDetail) : ''}${item.deliveryNote ? ' (' + escapeHtml(item.deliveryNote) + ')' : ''}</div>`;
        }

        const daysHtml = item.daysLeft
          ? `<div><span style="color: #31b0d5; font-size: 11px; font-weight: 600;">${escapeHtml(item.daysLeft)}</span></div>`
          : '';

        const baremHtml = item.barem || item.discountRule
          ? `<br><small style="color: #7e8299; font-size: 11px;">${escapeHtml(item.barem || item.discountRule)}</small>`
          : '';

        return `
          <tr class="m-card-row">
            <td class="m-col-action" data-label="İşlem">${islemBtn}</td>
            <td class="m-col-title" data-label="Ürün" style="font-weight: 600; color: #181c32;">
              <span title="${escapeHtml(item.productName || item.product || '')}">${escapeHtml(item.productName || item.product || '')}</span>
            </td>
            <td class="m-col-kalan text-center font-bold" data-label="Adet" style="color: #3f4254;">${(item.quantity || 0).toLocaleString('tr-TR')} Kutu</td>
            <td class="m-col-status" data-label="Durum">${durumBadge}${shipMethodBadge}</td>
            <td class="m-col-ph" data-label="Gönderen Eczane" style="font-weight: 500; color: #3f4254;">${escapeHtml(item.seller || '-')}</td>
            <td class="m-col-expiry text-center" data-label="Miad">
              <span style="font-size: 13px; font-weight: 500; color: #3f4254;">${escapeHtml(item.expiry || '-')}</span>
              ${daysHtml}
            </td>
            <td class="m-col-depo text-right" data-label="Depo Fiyatı" style="font-weight: 500; color: #3f4254;">${formatCurrency(item.depoPrice)}</td>
            <td class="m-col-sale text-right" data-label="Birim Fiyat">
              <span style="font-weight: 700; color: #181c32;">${formatCurrency(item.salePrice || item.unitPrice)}</span>
              ${baremHtml}
            </td>
            <td class="m-col-date text-center" data-label="Tarih" style="font-size: 12px; color: #7e8299;">${escapeHtml(item.date || '-')}</td>
          </tr>
        `;
      }).join('') + loadMorePurHtml);

  const isAdmin = currentUser && currentUser.role === 'admin';
  const phTbody = document.getElementById('phPurchasesTableBody');
  const adminTbody = document.getElementById('adminPurchasesTableBody');
  if (!isAdmin) {
    if (adminTbody) adminTbody.innerHTML = '';
    if (phTbody) {
      if (phTbody.closest('table')) phTbody.closest('table').classList.add('m-card-table', 'm-tx-table');
      phTbody.innerHTML = rowsHtml;
    }
  } else {
    if (phTbody) phTbody.innerHTML = '';
    if (adminTbody) {
      if (adminTbody.closest('table')) adminTbody.closest('table').classList.add('m-card-table', 'm-tx-table');
      adminTbody.innerHTML = rowsHtml;
    }
  }
}

// -------------------- 2. SADECE GÖNDERİMLERİM (TOPLU SEÇİM & ŞIK KOMPAKT TASARIM) --------------------
window.selectedShipmentKeys = new Set();
window.currentBulkShipmentKeys = [];
window.lastVisibleRezerveKeys = [];

function findShipmentItemByKey(key) {
  const k = String(key || '');
  if (Array.isArray(myDeliveriesCache)) {
    const found = myDeliveriesCache.find(x => String(x.key || x.id) === k);
    if (found) return found;
  }
  if (myDeliveriesCache && Array.isArray(myDeliveriesCache.outgoing)) {
    const found = myDeliveriesCache.outgoing.find(x => String(x.key || x.id) === k);
    if (found) return found;
  }
  if (currentDeliveries && Array.isArray(currentDeliveries.outgoing)) {
    const found = currentDeliveries.outgoing.find(x => String(x.key || x.id) === k);
    if (found) return found;
  }
  return null;
}

async function fetchMyDeliveries(forceRefresh = false) {
  if (!currentUser) return;

  const phTbody = document.getElementById('phDeliveriesTableBody') || document.getElementById('phOutgoingTableBody');
  const adminTbody = document.getElementById('adminDeliveriesTableBody');
  const activeFilter = (
    (currentUser.role === 'admin'
      ? document.getElementById('adminDeliveriesFilterInput')?.value
      : document.getElementById('phDeliveriesFilterInput')?.value) || ''
  ).trim();

  if (myDeliveriesCache && !forceRefresh) {
    renderDeliveriesList(myDeliveriesCache, activeFilter);
    return;
  }

  if (!myDeliveriesCache) {
    const loadingRow = '<tr><td colspan="11" class="text-center py-4" style="color: #009ef7; font-weight: 600;"><span class="spin-animation" style="display:inline-block; margin-right:8px;">⏳</span>Gönderimleriniz taranıyor ve çekiliyor...</td></tr>';
    if (phTbody) phTbody.innerHTML = loadingRow;
    if (adminTbody) adminTbody.innerHTML = loadingRow;
  }

  let list = [];
  try {
    const res = await fetch('/api/pharmacy/shipments', { headers: authHeaders() });
    if (res.ok) {
      const data = await res.json();
      list = data.shipments || [];
    }
  } catch (err) {
    console.error('Gönderimler çekilemedi:', err);
  }

  myDeliveriesCache = list;

  // Artık "Rezerve" olmayan kayıtları seçim havuzundan düşür
  const validRezerveSet = new Set(
    list
      .filter(it => (it.durum || it.status || 'Rezerve') === 'Rezerve')
      .map(it => String(it.key || it.id))
  );
  Array.from(window.selectedShipmentKeys).forEach(k => {
    if (!validRezerveSet.has(String(k))) {
      window.selectedShipmentKeys.delete(k);
    }
  });

  renderDeliveriesList(list, activeFilter);
}

function renderDeliveriesList(list, filterQuery = '') {
  if (!Array.isArray(list)) list = [];
  let filtered = list;
  if (filterQuery) {
    const q = filterQuery.toLowerCase().trim();
    filtered = list.filter(p =>
      String(p.teklifId || p.offerId || p.id || '').toLowerCase().includes(q) ||
      (p.productName || p.product || '').toLowerCase().includes(q) ||
      (p.buyer || p.katilan || '').toLowerCase().includes(q) ||
      (p.durum || p.status || '').toLowerCase().includes(q) ||
      (p.date || '').toLowerCase().includes(q) ||
      (p.barcode || '').toLowerCase().includes(q)
    );
  }

  window.lastVisibleRezerveKeys = filtered
    .filter(it => (it.durum || it.status || 'Rezerve') === 'Rezerve')
    .map(it => String(it.key || it.id));

  if (!window.shipmentsVisibleLimit) window.shipmentsVisibleLimit = 40;
  if (filterQuery !== (window.lastShipmentsFilterQuery || '')) {
    window.lastShipmentsFilterQuery = filterQuery;
    window.shipmentsVisibleLimit = 40;
  }
  window.loadMoreShipmentsRows = function() {
    window.shipmentsVisibleLimit = (window.shipmentsVisibleLimit || 40) + 40;
    if (myDeliveriesCache) renderDeliveriesList(myDeliveriesCache, window.lastShipmentsFilterQuery || '');
  };
  const visibleShipments = filtered.slice(0, window.shipmentsVisibleLimit);
  const remShipments = Math.max(0, filtered.length - visibleShipments.length);
  const loadMoreShipHtml = remShipments > 0
    ? `<tr class="m-load-more-row"><td colspan="11" style="padding: 14px; text-align: center;"><button type="button" onclick="loadMoreShipmentsRows()" style="background: #0284c7; color: #fff; border: none; border-radius: 10px; padding: 10px 20px; font-size: 12.5px; font-weight: 800; cursor: pointer;">👇 Daha Fazla Gönderim Göster (+${Math.min(40, remShipments)} • Kalan: ${remShipments})</button></td></tr>`
    : '';

  const rowsHtml = filtered.length === 0
    ? '<tr><td colspan="11" class="text-center py-4" style="color: var(--text-muted);">Kayıtlı gönderim bulunamadı.</td></tr>'
    : (visibleShipments.map(item => {
        const key = String(item.key || item.id || '');
        const safeJsKey = key.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
        const durum = item.durum || item.status || 'Rezerve';
        const isRezerve = durum === 'Rezerve';
        const isSelected = isRezerve && window.selectedShipmentKeys.has(key);
        const itsCount = Array.isArray(item.itsBarcodes) ? item.itsBarcodes.length : (item.itsBarcodesText ? item.itsBarcodesText.trim().split('\n').filter(Boolean).length : 0);
        
        const shippedTime = item.shippedAt ? new Date(item.shippedAt).getTime() : (item.createdAt || (item.date ? new Date(item.date).getTime() : Date.now()));
        const remainingMs = Math.max(0, (shippedTime + (3 * 24 * 60 * 60 * 1000)) - Date.now());
        const remHours = Math.floor(remainingMs / (1000 * 60 * 60));
        const remDays = Math.floor(remHours / 24);
        const remHoursOnly = remHours % 24;
        const countdownText = remainingMs > 0 
          ? (remDays > 0 ? `${remDays}g ${remHoursOnly}s` : `${remHours} saat`)
          : 'Süre doldu';
        const isAutoApproved = item.approvalType === 'Sistem Tarafından Onaylandı' || item.autoApproved;

        // Sol Seçim Kutusu (Sadece Rezerve satırlarda aktif boş kutu; diğerlerinde şık durum ikonu)
        let leftSelectCellHtml = '';
        if (isRezerve) {
          leftSelectCellHtml = `
            <td class="ship-cb-col" onclick="toggleShipmentRowSelection('${safeJsKey}', event)" title="Toplu gönderime eklemek için tıklayın" style="cursor: pointer;">
              <input type="checkbox" class="ship-row-cb" data-txkey="${escapeHtml(key)}" ${isSelected ? 'checked' : ''} onclick="event.stopPropagation(); toggleShipmentRowSelection('${safeJsKey}', event)">
            </td>
          `;
        } else if (durum === 'Gönderildi' || durum === 'Tamamlandı') {
          leftSelectCellHtml = `
            <td class="ship-cb-col" title="${escapeHtml(durum)}">
              <span class="ship-row-done-dot">✓</span>
            </td>
          `;
        } else {
          leftSelectCellHtml = `
            <td class="ship-cb-col" title="İptal Edildi">
              <span class="ship-row-done-dot" style="color:#cbd5e1;">–</span>
            </td>
          `;
        }

        // İşlem butonu mantığı:
        let islemBtn = '';
        if (isRezerve) {
          islemBtn = `
            <div style="display: inline-flex; align-items: center; gap: 4px; white-space: nowrap;">
              <button type="button" onclick="handleCancelShipment('${safeJsKey}')" class="btn btn-sm" style="background: #fff1f2; color: #e11d48; border: 1px solid #fecdd3; font-weight: 600; font-size: 11px; padding: 4px 7px; border-radius: 5px; cursor: pointer; transition: all 0.15s;" title="Gönderimi İptal Et">İptal</button>
              <button type="button" onclick="handleSendShipment('${safeJsKey}')" class="btn btn-sm" style="background: #10b981; color: #ffffff; border: 1px solid #059669; font-weight: 600; font-size: 11px; padding: 4px 8px; border-radius: 5px; cursor: pointer; transition: all 0.15s;" title="Kargoyu Gönderildi Olarak İşaretle">Gönder</button>
              <button type="button" onclick="openItsNotepadModal('${safeJsKey}')" class="btn btn-sm" style="background: ${itsCount > 0 ? '#f0fdf4' : '#f8fafc'}; color: ${itsCount > 0 ? '#15803d' : '#0284c7'}; border: 1px ${itsCount > 0 ? 'solid #86efac' : 'dashed #7dd3fc'}; font-weight: 600; font-size: 11px; padding: 4px 7px; border-radius: 5px; cursor: pointer; display: inline-flex; align-items: center; gap: 3px; transition: all 0.15s;" title="${itsCount > 0 ? itsCount + ' Karekod Kayıtlı - Görüntüle / Düzenle' : 'ITS Karekodları Ekle / Okut'}">
                <span>📋 ITS</span>
                ${itsCount > 0 ? `<span style="background: #22c55e; color: #ffffff; font-size: 10px; padding: 0 4px; border-radius: 4px; font-weight: 700;">${itsCount}</span>` : ''}
              </button>
            </div>
          `;
        } else if (durum === 'Gönderildi') {
          islemBtn = `
            <div style="display: inline-flex; align-items: center; gap: 4px; white-space: nowrap;">
              <span style="background: #e0f2fe; color: #0369a1; border: 1px solid #bae6fd; font-weight: 600; font-size: 11px; padding: 4px 7px; border-radius: 5px; display: inline-block;">Gönderildi</span>
              <span style="background: #fffbeb; color: #b45309; border: 1px solid #fde68a; font-size: 10px; font-weight: 700; padding: 3px 6px; border-radius: 4px;" title="Alıcı 3 gün içinde onaylamazsa sistem otomatik onaylayacaktır">⏳ ${countdownText}</span>
              <button type="button" onclick="openItsNotepadModal('${safeJsKey}', true)" class="btn btn-sm" style="background: ${itsCount > 0 ? '#f0fdf4' : '#f8fafc'}; color: ${itsCount > 0 ? '#15803d' : '#64748b'}; border: 1px solid ${itsCount > 0 ? '#86efac' : '#cbd5e1'}; font-weight: 600; font-size: 11px; padding: 4px 7px; border-radius: 5px; cursor: pointer; display: inline-flex; align-items: center; gap: 3px;" title="Karekodları görüntüle veya kopyala">
                <span>📋 ITS</span>
                <span style="background: ${itsCount > 0 ? '#22c55e' : '#94a3b8'}; color: #ffffff; font-size: 10px; padding: 0 4px; border-radius: 4px; font-weight: 700;">${itsCount}</span>
              </button>
            </div>
          `;
        } else if (durum === 'Tamamlandı') {
          const compBadge = isAutoApproved
            ? `<span style="background: #f1f5f9; color: #475569; border: 1px solid #cbd5e1; font-weight: 600; font-size: 11px; padding: 4px 7px; border-radius: 5px; display: inline-block;" title="Alıcı 3 gün içinde onaylamadığı için sistem otomatik onayladı">🤖 Sistem Onaylı</span>`
            : `<span style="background: #dcfce7; color: #15803d; border: 1px solid #bbf7d0; font-weight: 600; font-size: 11px; padding: 4px 7px; border-radius: 5px; display: inline-block;">Tamamlandı</span>`;
          islemBtn = `
            <div style="display: inline-flex; align-items: center; gap: 4px; white-space: nowrap;">
              ${compBadge}
              <button type="button" onclick="openItsNotepadModal('${safeJsKey}', true)" class="btn btn-sm" style="background: ${itsCount > 0 ? '#f0fdf4' : '#f8fafc'}; color: ${itsCount > 0 ? '#15803d' : '#64748b'}; border: 1px solid ${itsCount > 0 ? '#86efac' : '#cbd5e1'}; font-weight: 600; font-size: 11px; padding: 4px 7px; border-radius: 5px; cursor: pointer; display: inline-flex; align-items: center; gap: 3px;" title="Karekodları görüntüle veya kopyala">
                <span>📋 ITS</span>
                <span style="background: ${itsCount > 0 ? '#22c55e' : '#94a3b8'}; color: #ffffff; font-size: 10px; padding: 0 4px; border-radius: 4px; font-weight: 700;">${itsCount}</span>
              </button>
            </div>
          `;
        } else {
          islemBtn = `<span style="background: #f1f5f9; color: #64748b; font-weight: 600; font-size: 11px; padding: 4px 8px; border-radius: 5px; display: inline-block;">İptal</span>`;
        }

        // Durum rozeti:
        let durumBadge = '';
        if (isRezerve) {
          durumBadge = `<span style="color: #7239ea; font-weight: 600; font-size: 13px;">Rezerve</span>`;
        } else if (durum === 'Gönderildi') {
          durumBadge = `<span style="color: #009ef7; font-weight: 600; font-size: 13px;">Gönderildi</span>`;
        } else if (durum === 'Tamamlandı') {
          durumBadge = isAutoApproved
            ? `<span style="color: #475569; font-weight: 600; font-size: 12px;" title="3 gün dolduğu için sistem onayladı">Sistem Tarafından Onaylandı</span>`
            : `<span style="color: #50cd89; font-weight: 600; font-size: 13px;">Tamamlandı</span>`;
        } else {
          durumBadge = `<span style="color: #f1416c; font-weight: 600; font-size: 13px;">İptal Edildi</span>`;
        }

        let shipMethodBadge = '';
        if (item.deliveryMethod) {
          const icon = item.deliveryMethod === 'Plasiyer' ? '🛵' : (item.deliveryMethod === 'Kargo' ? '📦' : (item.deliveryMethod === 'Elden' ? '🤝' : '🏢'));
          shipMethodBadge = `<div style="font-size: 11px; color: #0284c7; font-weight: 700; margin-top: 3px;">${icon} ${escapeHtml(item.deliveryMethod)}${item.deliveryDetail ? ': ' + escapeHtml(item.deliveryDetail) : ''}${item.deliveryNote ? ' (' + escapeHtml(item.deliveryNote) + ')' : ''}</div>`;
        }

        const expiryDisplay = (item.expiry === 'DEPODAN_YENI' || item.sourceType === 'depo')
          ? '<span style="background:#e0f2fe;color:#0369a1;font-size:11px;font-weight:700;padding:2px 6px;border-radius:4px;">🏢 Depo Sevk</span>'
          : `<span style="font-size: 12.5px; font-weight: 500; color: #3f4254;">${escapeHtml(item.expiry || '-')}</span>`;

        const daysHtml = item.daysLeft && item.expiry !== 'DEPODAN_YENI'
          ? `<div><span style="color: #31b0d5; font-size: 11px; font-weight: 600;">${escapeHtml(item.daysLeft)}</span></div>`
          : '';

        const baremHtml = item.barem || item.discountRule
          ? `<br><small style="color: #7e8299; font-size: 11px;">${escapeHtml(item.barem || item.discountRule)}</small>`
          : '';

        const hideMoney = Boolean(window.isStaffModeActive);
        const depoCellHtml = hideMoney ? '<span style="color:#94a3b8;">•••</span>' : formatCurrency(item.depoPrice);
        const saleCellHtml = hideMoney
          ? '<span style="color:#94a3b8;">•••</span>'
          : `<span style="font-weight: 700; color: #181c32;">${formatCurrency(item.salePrice || item.unitPrice)}</span>${baremHtml}`;

        return `
          <tr class="m-card-row ${isSelected ? 'ship-row-selected' : ''}" data-shiprowkey="${escapeHtml(key)}">
            ${leftSelectCellHtml}
            <td class="m-col-id" data-label="Teklif No" style="font-weight: 700; color: #3f4254; font-size: 12.5px; white-space: nowrap;">#${escapeHtml(String(item.teklifId || '-').replace(/^#/, ''))}</td>
            <td class="m-col-action" data-label="İşlem">${islemBtn}</td>
            <td class="m-col-title" data-label="Ürün" style="font-weight: 600; color: #181c32;">
              <span title="${escapeHtml(item.productName || item.product || '')}">${escapeHtml(item.productName || item.product || '')}</span>
            </td>
            <td class="m-col-kalan text-center font-bold" data-label="Adet" style="color: #3f4254;">${(item.quantity || 0).toLocaleString('tr-TR')} Kutu</td>
            <td class="m-col-status" data-label="Durum">${durumBadge}${shipMethodBadge}</td>
            <td class="m-col-ph" data-label="Alıcı Eczane" style="font-weight: 500; color: #3f4254;">${escapeHtml(item.buyer || '-')}</td>
            <td class="m-col-expiry text-center" data-label="Miad">
              ${expiryDisplay}
              ${daysHtml}
            </td>
            <td class="m-col-depo text-right" data-label="Depo Fiyatı" style="font-weight: 500; color: #3f4254; white-space: nowrap;">${depoCellHtml}</td>
            <td class="m-col-sale text-right" data-label="Birim Fiyat" style="white-space: nowrap;">
              ${saleCellHtml}
            </td>
            <td class="m-col-date text-center" data-label="Tarih" style="font-size: 12px; color: #7e8299; white-space: nowrap;">${escapeHtml(item.date || '-')}</td>
          </tr>
        `;
      }).join('') + loadMoreShipHtml);

  const phTbody = document.getElementById('phDeliveriesTableBody') || document.getElementById('phOutgoingTableBody');
  const adminTbody = document.getElementById('adminDeliveriesTableBody');
  const isAdmin = currentUser && currentUser.role === 'admin';
  if (!isAdmin) {
    if (adminTbody) adminTbody.innerHTML = '';
    if (phTbody) {
      if (phTbody.closest('table')) phTbody.closest('table').classList.add('m-card-table', 'm-shipments-table');
      phTbody.innerHTML = rowsHtml;
    }
  } else {
    if (phTbody) phTbody.innerHTML = '';
    if (adminTbody) {
      if (adminTbody.closest('table')) adminTbody.closest('table').classList.add('m-card-table', 'm-shipments-table');
      adminTbody.innerHTML = rowsHtml;
    }
  }

  updateBulkShipmentUI();
}

// -------------------- TOPLU VE TEKLİ GÖNDERİM YÖNETİMİ --------------------
window.toggleShipmentRowSelection = function(key, event) {
  const k = String(key || '');
  if (!k) return;
  if (window.selectedShipmentKeys.has(k)) {
    window.selectedShipmentKeys.delete(k);
  } else {
    window.selectedShipmentKeys.add(k);
  }

  // Satır görünümünü ve checkbox'ı anında güncelle (tüm tabloyu yeniden çizmeden akıcı geçiş)
  const isSel = window.selectedShipmentKeys.has(k);
  document.querySelectorAll(`input.ship-row-cb`).forEach(cb => {
    if (cb.getAttribute('data-txkey') === k) cb.checked = isSel;
  });
  document.querySelectorAll(`tr[data-shiprowkey]`).forEach(tr => {
    if (tr.getAttribute('data-shiprowkey') === k) {
      tr.classList.toggle('ship-row-selected', isSel);
    }
  });

  updateBulkShipmentUI();
};

window.handleMasterShipmentCbChange = function(checked) {
  const visibleKeys = window.lastVisibleRezerveKeys || [];
  if (checked) {
    visibleKeys.forEach(k => window.selectedShipmentKeys.add(String(k)));
  } else {
    visibleKeys.forEach(k => window.selectedShipmentKeys.delete(String(k)));
  }
  const activeFilter = (
    (currentUser && currentUser.role === 'admin'
      ? document.getElementById('adminDeliveriesFilterInput')?.value
      : document.getElementById('phDeliveriesFilterInput')?.value) || ''
  ).trim();
  renderDeliveriesList(myDeliveriesCache || [], activeFilter);
};

window.toggleSelectAllVisibleShipments = function() {
  const visibleKeys = window.lastVisibleRezerveKeys || [];
  if (visibleKeys.length === 0) return;
  const allSelected = visibleKeys.every(k => window.selectedShipmentKeys.has(String(k)));
  window.handleMasterShipmentCbChange(!allSelected);
};

window.clearShipmentSelection = function() {
  window.selectedShipmentKeys.clear();
  const activeFilter = (
    (currentUser && currentUser.role === 'admin'
      ? document.getElementById('adminDeliveriesFilterInput')?.value
      : document.getElementById('phDeliveriesFilterInput')?.value) || ''
  ).trim();
  renderDeliveriesList(myDeliveriesCache || [], activeFilter);
};

function updateBulkShipmentUI() {
  const visibleKeys = window.lastVisibleRezerveKeys || [];
  const selectedArr = Array.from(window.selectedShipmentKeys);
  const selectedCount = selectedArr.length;

  let totalBoxes = 0;
  let totalAmount = 0;
  const buyersSet = new Set();

  selectedArr.forEach(k => {
    const item = findShipmentItemByKey(k);
    if (item) {
      const q = Number(item.quantity) || 0;
      const p = Number(item.salePrice || item.unitPrice || 0);
      totalBoxes += q;
      totalAmount += q * p;
      if (item.buyer || item.buyerPharmacy) buyersSet.add(item.buyer || item.buyerPharmacy);
    }
  });

  const allVisibleSelected = visibleKeys.length > 0 && visibleKeys.every(k => window.selectedShipmentKeys.has(String(k)));
  const someVisibleSelected = !allVisibleSelected && visibleKeys.some(k => window.selectedShipmentKeys.has(String(k)));

  ['admin', 'ph'].forEach(prefix => {
    const masterCb = document.getElementById(`${prefix}SelectAllShipmentsCb`);
    if (masterCb) {
      masterCb.disabled = visibleKeys.length === 0;
      masterCb.checked = allVisibleSelected;
      masterCb.indeterminate = someVisibleSelected;
    }

    const quickBtn = document.getElementById(`${prefix}BtnQuickSelectRezerve`);
    const quickTxt = document.getElementById(`${prefix}QuickSelectRezerveText`);
    if (quickBtn && quickTxt) {
      if (visibleKeys.length > 0) {
        quickBtn.style.display = 'inline-flex';
        quickTxt.innerText = allVisibleSelected
          ? `Seçimi Kaldır (${visibleKeys.length})`
          : `Bekleyenleri Seç (${visibleKeys.length})`;
      } else {
        quickBtn.style.display = 'none';
      }
    }

    const bar = document.getElementById(`${prefix}BulkShipmentBar`);
    const countEl = document.getElementById(`${prefix}BulkSelectedCount`);
    const metaEl = document.getElementById(`${prefix}BulkSelectedMeta`);
    const btnTextEl = document.getElementById(`${prefix}BulkSendBtnText`);

    if (bar) {
      if (selectedCount > 0) {
        bar.style.display = 'flex';
        if (countEl) countEl.innerText = `✅ ${selectedCount} Gönderim Seçildi`;
        const moneyPart = window.isStaffModeActive ? '' : ` • 💰 ${formatCurrency(totalAmount)}`;
        if (metaEl) metaEl.innerText = `📦 Toplam ${totalBoxes.toLocaleString('tr-TR')} Kutu • 🏥 ${buyersSet.size} Alıcı Eczane${moneyPart}`;
        if (btnTextEl) btnTextEl.innerText = `Seçilenleri Toplu Gönder (${selectedCount})`;
      } else {
        bar.style.display = 'none';
      }
    }
  });
}

window.handleSendShipment = function(key) {
  const modal = document.getElementById('modalSendShipmentMethod');
  if (!modal) return;
  window.currentBulkShipmentKeys = [];
  document.getElementById('shipmentActionTxKey').value = key;

  const item = findShipmentItemByKey(key);
  const pTitle = document.getElementById('shipmentModalProductTitle');
  const bTitle = document.getElementById('shipmentModalBuyerTitle');
  if (item) {
    if (pTitle) pTitle.innerText = `💊 ${item.productName || item.product || 'İlaç'} (${item.quantity || 1} Kutu)`;
    if (bTitle) bTitle.innerText = `Alıcı Eczane: ${item.buyerPharmacy || item.buyer || 'Eczane'}`;
  } else {
    if (pTitle) pTitle.innerText = 'Paket Gönderimi';
    if (bTitle) bTitle.innerText = '';
  }

  const noteInput = document.getElementById('shipmentNoteInput');
  if (noteInput) noteInput.value = '';
  const customInput = document.getElementById('shipCustomDetailInput');
  if (customInput) customInput.value = '';

  const rDepo = document.querySelector('input[name="shipMethodRadio"][value="Depo"]');
  if (rDepo) rDepo.checked = true;
  window.toggleShipmentFields();

  modal.style.display = 'flex';
};

window.openBulkSendShipmentModal = function() {
  const keys = Array.from(window.selectedShipmentKeys);
  if (keys.length === 0) {
    alert('Lütfen önce tablonun solundaki kutucuklardan en az bir bekleyen (Rezerve) gönderim seçiniz.');
    return;
  }
  if (keys.length === 1) {
    window.handleSendShipment(keys[0]);
    return;
  }

  const modal = document.getElementById('modalSendShipmentMethod');
  if (!modal) return;

  window.currentBulkShipmentKeys = keys;
  document.getElementById('shipmentActionTxKey').value = '';

  const selectedItems = keys.map(k => findShipmentItemByKey(k)).filter(Boolean);
  const totalBoxes = selectedItems.reduce((s, it) => s + (Number(it.quantity) || 0), 0);
  const buyers = Array.from(new Set(selectedItems.map(it => it.buyerPharmacy || it.buyer || 'Eczane')));

  const pTitle = document.getElementById('shipmentModalProductTitle');
  const bTitle = document.getElementById('shipmentModalBuyerTitle');

  if (pTitle) {
    pTitle.innerHTML = `📦 Toplu Gönderim — <span style="color:#059669;">${keys.length} Sipariş</span> (Toplam ${totalBoxes} Kutu)`;
  }
  if (bTitle) {
    const summaryRows = selectedItems.map(it => `
      <div style="display:flex;justify-content:space-between;gap:8px;padding:4px 0;border-bottom:1px dashed #e2e8f0;font-size:11.5px;">
        <span style="font-weight:600;color:#1e293b;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(it.productName || it.product || 'Ürün')} <strong>(${it.quantity || 1} Kutu)</strong></span>
        <span style="color:#0284c7;font-weight:700;white-space:nowrap;">➔ ${escapeHtml(it.buyerPharmacy || it.buyer || '-')}</span>
      </div>
    `).join('');
    bTitle.innerHTML = `
      <div style="margin-bottom:6px;font-weight:600;color:#475569;">${buyers.length} Alıcı Eczane: ${escapeHtml(buyers.slice(0, 3).join(', '))}${buyers.length > 3 ? ` +${buyers.length - 3} diğer` : ''}</div>
      <div style="max-height:115px;overflow-y:auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:6px;padding:4px 8px;">${summaryRows}</div>
    `;
  }

  const noteInput = document.getElementById('shipmentNoteInput');
  if (noteInput) noteInput.value = '';
  const customInput = document.getElementById('shipCustomDetailInput');
  if (customInput) customInput.value = '';

  const rDepo = document.querySelector('input[name="shipMethodRadio"][value="Depo"]');
  if (rDepo) rDepo.checked = true;
  window.toggleShipmentFields();

  modal.style.display = 'flex';
};

window.closeSendShipmentModal = function() {
  const modal = document.getElementById('modalSendShipmentMethod');
  if (modal) modal.style.display = 'none';
};

window.toggleShipmentFields = function() {
  const method = document.querySelector('input[name="shipMethodRadio"]:checked')?.value || 'Depo';
  const depoBox = document.getElementById('shipDepoDetailBox');
  const customBox = document.getElementById('shipCustomDetailBox');
  const customLbl = document.getElementById('shipCustomDetailLabel');
  const customInput = document.getElementById('shipCustomDetailInput');

  if (method === 'Depo') {
    if (depoBox) depoBox.style.display = 'block';
    if (customBox) customBox.style.display = 'none';
  } else if (method === 'Plasiyer') {
    if (depoBox) depoBox.style.display = 'none';
    if (customBox) customBox.style.display = 'block';
    if (customLbl) customLbl.innerText = 'Plasiyer / Kurye Bilgisi:';
    if (customInput) customInput.placeholder = 'Örn: Selçuk Plasiyeri Ahmet Bey (05xx...)';
  } else if (method === 'Kargo') {
    if (depoBox) depoBox.style.display = 'none';
    if (customBox) customBox.style.display = 'block';
    if (customLbl) customLbl.innerText = 'Kargo Firması & Takip No:';
    if (customInput) customInput.placeholder = 'Örn: Yurtiçi Kargo - 123456789';
  } else {
    if (depoBox) depoBox.style.display = 'none';
    if (customBox) customBox.style.display = 'none';
  }
};

window.confirmSendShipmentWithMethod = async function() {
  const isBulk = Array.isArray(window.currentBulkShipmentKeys) && window.currentBulkShipmentKeys.length > 0;
  const singleKey = document.getElementById('shipmentActionTxKey').value;
  if (!isBulk && !singleKey) return;

  const method = document.querySelector('input[name="shipMethodRadio"]:checked')?.value || 'Depo';
  let detail = '';
  if (method === 'Depo') {
    detail = document.getElementById('shipDepoSelect')?.value || 'Selçuk Ecza Deposu';
  } else {
    detail = document.getElementById('shipCustomDetailInput')?.value.trim() || '';
  }
  const note = document.getElementById('shipmentNoteInput')?.value.trim() || '';

  const payload = {
    deliveryMethod: method,
    deliveryDetail: detail,
    deliveryNote: note
  };
  if (isBulk) {
    payload.transactionKeys = window.currentBulkShipmentKeys;
  } else {
    payload.transactionKey = singleKey;
  }

  try {
    const res = await fetch('/api/market/shipments/send', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(payload)
    });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || 'İşlem başarısız');

    if (isBulk) {
      window.currentBulkShipmentKeys.forEach(k => window.selectedShipmentKeys.delete(String(k)));
      window.currentBulkShipmentKeys = [];
    } else if (singleKey) {
      window.selectedShipmentKeys.delete(String(singleKey));
    }

    window.closeSendShipmentModal();
    alert(`✅ ${result.message || 'Gönderim başarıyla işaretlendi!'}\nTeslimat Yöntemi: ${method}${detail ? ' (' + detail + ')' : ''}`);
    await fetchMyDeliveries(true);
    fetchPharmacyDeliveries();
  } catch (err) {
    alert('Hata: ' + err.message);
  }
};

window.handleCancelShipment = async function(key) {
  if (!confirm('Bu gönderimi iptal etmek istediğinize emin misiniz?\n\nÜrün adedi teklif havuzuna geri iade edilecektir.')) return;
  try {
    const res = await fetch('/api/market/shipments/cancel', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ transactionKey: key })
    });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || 'İşlem başarısız');
    alert(result.message || 'Gönderim başarıyla iptal edildi.');
    await fetchMyDeliveries(true);
    fetchPharmacyDeliveries();
  } catch (err) {
    alert('Hata: ' + err.message);
  }
};

window.handleCancelPurchase = async function(key) {
  if (!confirm('Bu teklif alımınızı iptal etmek istediğinize emin misiniz?\n\nKural: Yalnızca henüz gönderilmemiş (Rezerve) alımlar iptal edilebilir.')) return;
  try {
    const res = await fetch('/api/market/purchases/cancel', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ transactionKey: key })
    });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || 'İşlem başarısız');
    alert(result.message || 'Alımınız başarıyla iptal edildi.');
    await fetchMyPurchases(true);
    fetchPharmacyDeliveries();
  } catch (err) {
    alert('Hata: ' + err.message);
  }
};

window.handleConfirmPurchase = async function(key) {
  if (!confirm('Ürünü teslim aldığınızı onaylıyor musunuz?\n\nBu işlem teslimatı tamamlandı olarak işaretleyecektir.')) return;
  try {
    const res = await fetch('/api/pharmacy/deliveries/confirm', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ transactionKey: key })
    });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || 'İşlem başarısız');
    alert(result.message || 'Teslimat başarıyla onaylandı ve tamamlandı.');
    await fetchMyPurchases(true);
    fetchPharmacyDeliveries();
  } catch (err) {
    alert('Hata: ' + err.message);
  }
};

window.togglePurchasesFilter = function(prefix) {
  const row = document.getElementById(`${prefix}PurchasesFilterRow`);
  if (!row) return;
  row.style.display = (row.style.display === 'none') ? 'block' : 'none';
};

window.filterPurchases = function(val, prefix) {
  renderPurchases(myPurchasesCache || [], val);
};

window.toggleDeliveriesFilter = function(prefix) {
  const row = document.getElementById(`${prefix}DeliveriesFilterRow`);
  if (!row) return;
  row.style.display = (row.style.display === 'none') ? 'block' : 'none';
};

window.filterDeliveries = function(val, prefix) {
  renderDeliveriesList(myDeliveriesCache || [], val);
};

window.exportPurchasesToExcel = function() {
  if (!myPurchasesCache || myPurchasesCache.length === 0) {
    alert('Dışa aktarılacak alım kaydı bulunamadı.');
    return;
  }
  const headers = ['İŞLEM', 'ÜRÜN ADI', 'ADET', 'DURUM', 'EKLEYEN', 'MİAD TARİHİ', 'DEPO FİYATI', 'SATIŞ FİYATI', 'İŞLEM TARİH'];
  const rows = myPurchasesCache.map(p => [
    p.durum || p.status,
    p.productName || p.product,
    p.quantity,
    p.durum || p.status,
    p.seller,
    p.expiry,
    p.depoPrice,
    p.salePrice || p.unitPrice,
    p.date
  ]);
  const csvContent = 'data:text/csv;charset=utf-8,\uFEFF' + [headers, ...rows].map(e => e.map(cell => `"${String(cell || '').replace(/"/g, '""')}"`).join(';')).join('\n');
  const encodedUri = encodeURI(csvContent);
  const link = document.createElement('a');
  link.setAttribute('href', encodedUri);
  link.setAttribute('download', `Alimlarim_${new Date().toISOString().split('T')[0]}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
};

window.exportShipmentsToExcel = function() {
  if (!myDeliveriesCache || myDeliveriesCache.length === 0) {
    alert('Dışa aktarılacak gönderim kaydı bulunamadı.');
    return;
  }
  const headers = ['TEKLİF ID', 'İŞLEM', 'ÜRÜN ADI', 'ADET', 'DURUM', 'KATILAN', 'MİAD TARİHİ', 'DEPO FİYATI', 'SATIŞ FİYATI', 'İŞLEM TARİH'];
  const rows = myDeliveriesCache.map(p => [
    p.teklifId,
    p.durum || p.status,
    p.productName || p.product,
    p.quantity,
    p.durum || p.status,
    p.buyer,
    p.expiry,
    p.depoPrice,
    p.salePrice || p.unitPrice,
    p.date
  ]);
  const csvContent = 'data:text/csv;charset=utf-8,\uFEFF' + [headers, ...rows].map(e => e.map(cell => `"${String(cell || '').replace(/"/g, '""')}"`).join(';')).join('\n');
  const encodedUri = encodeURI(csvContent);
  const link = document.createElement('a');
  link.setAttribute('href', encodedUri);
  link.setAttribute('download', `Gonderimlerim_${new Date().toISOString().split('T')[0]}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
};

window.confirmPharmacyDelivery = async function(txKey) {
  if (!confirm('İlaçları eksiksiz teslim aldığınızı ve bakiyenin kesinleştirilmesini onaylıyor musunuz?')) return;

  try {
    const res = await fetch('/api/pharmacy/deliveries/confirm', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ transactionKey: txKey })
    });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || 'Onaylama başarısız');

    alert('🎉 ' + result.message);
    fetchMyPurchases(true);
    fetchPharmacyDeliveries();
    fetchPharmacyDashboard();
  } catch (err) {
    alert('Hata: ' + err.message);
  }
};

// ==================== 3. ADMİN: RESMİ ÜYELER VE YETKİ YÖNETİMİ (TAB 9) ====================

let allOfficialMembers = [];
let allAdminUsersMap = {};
let allAdminUsersList = [];

function normMemberKey(s) {
  return String(s || '').replace(/\s*\(Admin\)\s*/i, '').trim().toLocaleLowerCase('tr-TR');
}

async function fetchAdminUsers() {
  try {
    let members = [];
    let summary = null;
    let users = [];

    try {
      const [resMem, resUsr] = await Promise.all([
        fetch('/api/admin/members', { headers: authHeaders() }),
        fetch('/api/admin/users', { headers: authHeaders() })
      ]);
      if (resMem.ok) {
        const data = await resMem.json();
        members = data.members || [];
        summary = data.summary;
      }
      if (resUsr.ok) {
        const uData = await resUsr.json();
        users = uData.users || [];
      }
    } catch (e) {}

    allAdminUsersList = users;
    allAdminUsersMap = {};
    users.forEach(u => {
      allAdminUsersMap[normMemberKey(u.pharmacyName)] = u;
    });

    // Sol menü bekleyen başvuru rozeti
    const pendingList = users.filter(u => u.status === 'PENDING');
    const sidePendingBadge = document.getElementById('sidebarPendingUsersBadge');
    if (sidePendingBadge) {
      sidePendingBadge.innerText = pendingList.length;
      sidePendingBadge.style.display = pendingList.length > 0 ? 'inline-block' : 'none';
    }

    // Statik dosya yedeği (Kesintisiz çalışma)
    if (!members || members.length === 0) {
      try {
        const res2 = await fetch('/data/official_members.json');
        if (res2.ok) {
          members = await res2.json();
        }
      } catch (e) {}
    }

    if (!summary && members.length > 0) {
      summary = {
        totalPharmacies: members.length,
        totalOpenedOffers: members.reduce((s, m) => s + (m.actigiTeklif || 0), 0),
        totalJoinedOffers: members.reduce((s, m) => s + (m.katildigiTeklif || 0), 0),
        groupTotalBoxes: members.reduce((s, m) => s + (m.dagittigiKutu || 0) + (m.aldigiKutu || 0), 0)
      };
    }

    allOfficialMembers = members || [];

    // KPI Özetlerini Doldur
    if (summary) {
      const elPharm = document.getElementById('kpiTotalPharmacies');
      const elOpen = document.getElementById('kpiTotalOpenedOffers');
      const elJoin = document.getElementById('kpiTotalJoinedOffers');
      const elBoxes = document.getElementById('kpiGroupTotalBoxes');

      if (elPharm) elPharm.innerText = (summary.totalPharmacies || 30).toLocaleString('tr-TR');
      if (elOpen) elOpen.innerText = (summary.totalOpenedOffers || 2963).toLocaleString('tr-TR');
      if (elJoin) elJoin.innerText = (summary.totalJoinedOffers || 9747).toLocaleString('tr-TR');
      if (elBoxes) elBoxes.innerText = (summary.groupTotalBoxes || 460559).toLocaleString('tr-TR');
    }

    renderPendingUserRequests(users);
    renderOfficialMembers(allOfficialMembers);
  } catch (e) {
    console.error('fetchAdminUsers hatası:', e);
  }
}

function renderPendingUserRequests(users) {
  const card = document.getElementById('pendingUserRequestsCard');
  const tbody = document.getElementById('pendingUserRequestsBody');
  const countBadge = document.getElementById('pendingRequestsCountBadge');
  if (!card || !tbody) return;

  const nonApproved = (users || []).filter(u => u.status && u.status !== 'APPROVED');
  if (nonApproved.length === 0) {
    card.style.display = 'none';
    tbody.innerHTML = '';
    return;
  }

  card.style.display = 'block';
  if (countBadge) countBadge.innerText = nonApproved.length;

  tbody.innerHTML = nonApproved.map(u => {
    const st = u.status || 'PENDING';
    const stBadge = st === 'PENDING'
      ? `<span style="background: #fef3c7; color: #b45309; padding: 4px 9px; border-radius: 6px; font-weight: 800; font-size: 11px;">⏳ Onay Bekliyor</span>`
      : (st === 'REJECTED'
        ? `<span style="background: #fee2e2; color: #b91c1c; padding: 4px 9px; border-radius: 6px; font-weight: 800; font-size: 11px;">❌ Reddedildi</span>`
        : `<span style="background: #e2e8f0; color: #475569; padding: 4px 9px; border-radius: 6px; font-weight: 800; font-size: 11px;">⏸️ Askıda</span>`);

    return `
      <tr style="border-bottom: 1px solid #f1f5f9;">
        <td style="padding: 12px 16px;">
          <div style="font-weight: 800; color: #0f172a; font-size: 13px;">${escapeHtml(u.pharmacyName)}</div>
          <div style="font-size: 11px; color: #64748b;">GLN: ${escapeHtml(u.gln || 'Belirtilmedi')}</div>
        </td>
        <td style="padding: 12px 14px;">
          <div style="font-weight: 600; color: #334155; font-size: 12.5px;">${escapeHtml(u.email)}</div>
          <div style="font-size: 11px; color: #64748b;">${escapeHtml(u.phone || '-')} • ${escapeHtml(u.district || 'Merkez')}</div>
        </td>
        <td style="padding: 12px 14px; text-align: center;">${stBadge}</td>
        <td style="padding: 12px 14px; text-align: center; font-size: 12px; color: #64748b;">${escapeHtml((u.createdAt || '').slice(0, 10) || '-')}</td>
        <td style="padding: 12px 16px; text-align: right;">
          <div style="display: inline-flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end;">
            <button type="button" onclick="setAdminUserStatus('${escapeHtml(u.id)}', 'APPROVED')" style="background: #16a34a; color: #fff; border: none; padding: 5px 10px; border-radius: 6px; font-size: 11.5px; font-weight: 700; cursor: pointer;">✅ Onayla</button>
            ${st !== 'REJECTED' ? `<button type="button" onclick="setAdminUserStatus('${escapeHtml(u.id)}', 'REJECTED')" style="background: #f59e0b; color: #fff; border: none; padding: 5px 10px; border-radius: 6px; font-size: 11.5px; font-weight: 700; cursor: pointer;">❌ Reddet</button>` : ''}
            <button type="button" onclick="deleteAdminUser('${escapeHtml(u.id)}', '${escapeHtml(u.pharmacyName).replace(/'/g, "\\'")}')" style="background: #dc2626; color: #fff; border: none; padding: 5px 10px; border-radius: 6px; font-size: 11.5px; font-weight: 700; cursor: pointer;">🗑️ Sil</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

window.filterAdminMembersTable = function() {
  const query = (document.getElementById('adminUsersSearchInput')?.value || '').trim().toLowerCase();
  if (!query) {
    renderOfficialMembers(allOfficialMembers);
    return;
  }
  const filtered = allOfficialMembers.filter(m => 
    (m.name && m.name.toLowerCase().includes(query)) ||
    (m.email && m.email.toLowerCase().includes(query)) ||
    (m.gln && m.gln.includes(query)) ||
    (m.phone && m.phone.includes(query))
  );
  renderOfficialMembers(filtered);
};

window.refreshOfficialMembersLive = async function() {
  const btn = document.getElementById('btnRefreshMembers');
  const spinner = document.getElementById('membersRefreshSpinner');
  if (btn) btn.disabled = true;
  if (spinner) spinner.classList.add('spin-animation');

  try {
    const res = await fetch('/api/admin/members/refresh', {
      method: 'POST',
      headers: authHeaders()
    });
    const result = await res.json();
    if (result.success) {
      showToast(`✅ ${result.count} Resmi Eczane bilgisi canlı güncellendi!`, 'success');
      await fetchAdminUsers();
    } else {
      showToast('Canlı çekme sırasında bir sorun oluştu.', 'warning');
    }
  } catch (err) {
    showToast('Güncelleme hatası: ' + err.message, 'danger');
  } finally {
    if (btn) btn.disabled = false;
    if (spinner) spinner.classList.remove('spin-animation');
  }
};

function renderOfficialMembers(members) {
  const tbody = document.getElementById('usersTableBody');
  if (!tbody) return;

  if (!members || members.length === 0) {
    tbody.innerHTML = '<tr><td colspan="8" class="text-center py-4" style="color: #a1a5b7;">Kayıtlı üye bulunamadı.</td></tr>';
    return;
  }

  const viewerIsSuperAdmin = Boolean(currentUser && (currentUser.isSuperAdmin || currentUser.adminTier === 'super_admin'));

  tbody.innerHTML = members.map(m => {
    const matchedUser = allAdminUsersMap[normMemberKey(m.name)] || null;
    const tier = (matchedUser && matchedUser.adminTier) || m.adminTier || null;
    const isTargetSuper = tier === 'super_admin' || normMemberKey(m.name) === 'soğuksu eczanesi';
    const isTargetCoAdmin = !isTargetSuper && (tier === 'co_admin' || (matchedUser && matchedUser.role === 'admin'));
    const uStatus = matchedUser ? matchedUser.status : 'APPROVED';

    let statusBadge = `<span style="background: #f1faff; color: #009ef7; padding: 4px 10px; border-radius: 6px; font-weight: 700; font-size: 11px;">✅ Onaylı Üye</span>`;
    if (isTargetSuper) {
      statusBadge = `<span style="background: #ede9fe; color: #6d28d9; padding: 4px 10px; border-radius: 6px; font-weight: 800; font-size: 11px; border: 1px solid #ddd6fe;">👑 Ana Admin</span>`;
    } else if (isTargetCoAdmin) {
      statusBadge = `<span style="background: #e0f2fe; color: #0369a1; padding: 4px 10px; border-radius: 6px; font-weight: 800; font-size: 11px; border: 1px solid #bae6fd;">🛡️ Yardımcı Admin</span>`;
    } else if (uStatus === 'SUSPENDED') {
      statusBadge = `<span style="background: #f1f5f9; color: #475569; padding: 4px 10px; border-radius: 6px; font-weight: 700; font-size: 11px;">⏸️ Askıda</span>`;
    } else if (uStatus === 'REJECTED') {
      statusBadge = `<span style="background: #fee2e2; color: #b91c1c; padding: 4px 10px; border-radius: 6px; font-weight: 700; font-size: 11px;">❌ Reddedildi</span>`;
    }

    const totalOps = (m.toplamIslem || ((m.actigiTeklif || 0) + (m.katildigiTeklif || 0))).toLocaleString('tr-TR');
    const totalUnits = (m.toplamKutu || ((m.dagittigiKutu || 0) + (m.aldigiKutu || 0))).toLocaleString('tr-TR');

    const isAdmin = currentUser && currentUser.role === 'admin';
    const memberNameHtml = isAdmin
      ? `<a href="javascript:void(0)" onclick="openBilateralFlowModal('${escapeHtml(m.name).replace(/'/g, "\\'")}')" style="color: #009ef7; text-decoration: none; display: inline-flex; align-items: center; gap: 6px;">
           <span>${escapeHtml(m.name)}</span>
           <span class="badge" style="background: #e8fff3; color: #50cd89; font-size: 10px; padding: 2px 6px; border: 1px solid #b7f2d0; font-weight: 600;" title="İkili Ticaret & Para/Mal Akışı Denetimi">🔍 İkili Akış</span>
         </a>`
      : `<span>${escapeHtml(m.name)}</span>`;

    let actionsHtml = `<span style="font-size: 11px; color: #94a3b8;">Korumalı</span>`;
    if (matchedUser && !isTargetSuper) {
      const canManageTarget = !isTargetCoAdmin || viewerIsSuperAdmin;
      const btns = [];
      if (canManageTarget) {
        if (uStatus === 'APPROVED') {
          btns.push(`<button type="button" onclick="setAdminUserStatus('${escapeHtml(matchedUser.id)}', 'SUSPENDED')" style="background: #fef3c7; color: #b45309; border: 1px solid #fde68a; padding: 4px 8px; border-radius: 6px; font-size: 11px; font-weight: 700; cursor: pointer;" title="Erişimi Geçici Durdur">Askıya Al</button>`);
        } else {
          btns.push(`<button type="button" onclick="setAdminUserStatus('${escapeHtml(matchedUser.id)}', 'APPROVED')" style="background: #dcfce7; color: #15803d; border: 1px solid #bbf7d0; padding: 4px 8px; border-radius: 6px; font-size: 11px; font-weight: 700; cursor: pointer;">Aktifleştir</button>`);
        }
        btns.push(`<button type="button" onclick="resetPasswordPrompt('${escapeHtml(matchedUser.id)}')" style="background: #f1f5f9; color: #334155; border: 1px solid #cbd5e1; padding: 4px 8px; border-radius: 6px; font-size: 11px; font-weight: 700; cursor: pointer;" title="Yeni Şifre Belirle">🔑 Şifre</button>`);
        btns.push(`<button type="button" onclick="deleteAdminUser('${escapeHtml(matchedUser.id)}', '${escapeHtml(m.name).replace(/'/g, "\\'")}')" style="background: #fff1f2; color: #e11d48; border: 1px solid #fecdd3; padding: 4px 8px; border-radius: 6px; font-size: 11px; font-weight: 700; cursor: pointer;" title="Kalıcı Olarak Sil">🗑️</button>`);
      }
      if (viewerIsSuperAdmin) {
        btns.push(`<button type="button" onclick="toggleCoAdminRole('${escapeHtml(matchedUser.id)}', ${isTargetCoAdmin ? 'false' : 'true'})" style="background: #ede9fe; color: #6d28d9; border: 1px solid #ddd6fe; padding: 4px 8px; border-radius: 6px; font-size: 11px; font-weight: 700; cursor: pointer;" title="Yalnızca Ana Admin Yetkisi">${isTargetCoAdmin ? 'Üye Yap' : '🛡️ Yrd. Admin'}</button>`);
      }
      if (btns.length > 0) {
        actionsHtml = `<div style="display: inline-flex; gap: 4px; flex-wrap: wrap; justify-content: flex-end;">${btns.join('')}</div>`;
      }
    }

    return `
      <tr style="border-bottom: 1px solid #f1f1f4; transition: background 0.15s ease;">
        <td style="padding: 14px 18px;">
          <div style="font-weight: 700; color: #181c32; font-size: 13px;">${memberNameHtml}</div>
          <div style="font-size: 11px; color: #a1a5b7; font-weight: 600; margin-top: 2px;">GLN : ${escapeHtml(m.gln || '---')} • ${escapeHtml(m.district || 'Merkez')}</div>
        </td>
        <td style="padding: 14px; text-align: center;">
          ${statusBadge}
        </td>
        <td style="padding: 14px 16px;">
          <div style="font-weight: 700; color: #3f4254; font-size: 13px;">${escapeHtml(m.email || '---')}</div>
          <div style="font-size: 11px; color: #7e8299; margin-top: 2px;">${escapeHtml(m.phone || '---')}</div>
        </td>
        <td style="padding: 14px 16px;">
          <div style="font-weight: 700; color: #181c32; font-size: 13px;">${(m.actigiTeklif || 0).toLocaleString('tr-TR')} Teklif</div>
          <div style="font-size: 11px; color: #7e8299; margin-top: 2px;">(${(m.dagittigiKutu || 0).toLocaleString('tr-TR')} Adet)</div>
        </td>
        <td style="padding: 14px 16px;">
          <div style="font-weight: 700; color: #181c32; font-size: 13px;">${(m.katildigiTeklif || 0).toLocaleString('tr-TR')} Teklif</div>
          <div style="font-size: 11px; color: #7e8299; margin-top: 2px;">(${(m.aldigiKutu || 0).toLocaleString('tr-TR')} Adet)</div>
        </td>
        <td style="padding: 14px; text-align: center;">
          <div style="color: #7e8299; font-size: 12px; font-weight: 600;">${escapeHtml(m.kayitTarihi || '2025-07-20')}</div>
        </td>
        <td style="padding: 14px 18px; text-align: center;">
          <div style="font-size: 13px; font-weight: 700; color: #181c32;">${totalOps} İşlem</div>
          <div style="font-size: 11px; color: #7e8299; margin-top: 2px;">(${totalUnits} Kutu)</div>
        </td>
        <td style="padding: 14px 16px; text-align: right;">
          ${actionsHtml}
        </td>
      </tr>
    `;
  }).join('');
}

window.setAdminUserStatus = async function(userId, status) {
  try {
    const res = await fetch('/api/admin/users/status', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ userId, status })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'İşlem başarısız');
    if (typeof showToast === 'function') {
      const msg = status === 'APPROVED' ? '✅ Eczane başvurusu onaylandı!' : (status === 'REJECTED' ? 'Başvuru reddedildi.' : 'Kullanıcı durumu güncellendi.');
      showToast(msg, 'success');
    }
    fetchAdminUsers();
  } catch (err) {
    alert('Hata: ' + err.message);
  }
};

window.deleteAdminUser = async function(userId, pharmacyName) {
  if (!confirm(`"${pharmacyName}" kaydını / başvurusunu sistemden kalıcı olarak silmek istediğinize emin misiniz?`)) return;
  try {
    const res = await fetch('/api/admin/users/delete', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ userId })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Silme işlemi başarısız');
    if (typeof showToast === 'function') showToast(data.message || 'Kayıt kalıcı olarak silindi.', 'success');
    fetchAdminUsers();
  } catch (err) {
    alert('Silinemiyor: ' + err.message);
  }
};

window.toggleCoAdminRole = async function(userId, makeAdmin) {
  const confirmMsg = makeAdmin
    ? 'Bu eczaneye Yardımcı Admin yetkisi vermek istediğinize emin misiniz?'
    : 'Bu eczanenin Yardımcı Admin yetkisini kaldırıp standart üye yapmak istediğinize emin misiniz?';
  if (!confirm(confirmMsg)) return;
  try {
    const res = await fetch('/api/admin/users/role', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ userId, makeAdmin })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Yetki güncellenemedi');
    if (typeof showToast === 'function') showToast(data.message || 'Yetki güncellendi.', 'success');
    fetchAdminUsers();
  } catch (err) {
    alert('Hata: ' + err.message);
  }
};

window.resetPasswordPrompt = async function(userId) {
  const newPass = prompt('Bu eczane için yeni şifreyi giriniz (en az 6 karakter):');
  if (!newPass) return;
  try {
    const res = await fetch('/api/admin/users/reset-password', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ userId, newPassword: newPass })
    });
    if (!res.ok) throw new Error('Şifre sıfırlanamadı');
    alert('Şifre başarıyla güncellendi! Yeni şifreyi eczacıya iletebilirsiniz.');
  } catch (err) {
    alert('Hata: ' + err.message);
  }
};

// ==================== 4. ADMİN ANALİTİK & SOL MENÜ ====================

const adminNavBtns = document.querySelectorAll('#adminSidebarNav .nav-link-btn');
const adminTabContents = document.querySelectorAll('#adminView .tab-content');
const periodFilterBar = document.getElementById('periodFilterBar');

adminNavBtns.forEach(btn => {
  btn.addEventListener('click', () => {
    const tabId = btn.getAttribute('data-tab');
    if (tabId) {
      const cleanKey = tabId.replace(/^tab-/, '');
      navigateToTab(cleanKey);
    }
  });
});

const filterBtns = document.querySelectorAll('.filter-btn');
filterBtns.forEach(btn => {
  btn.addEventListener('click', () => {
    const targetDays = btn.getAttribute('data-days');
    filterBtns.forEach(b => {
      if (b.getAttribute('data-days') === targetDays) {
        b.classList.add('active');
      } else {
        b.classList.remove('active');
      }
    });
    currentPeriod = parseInt(targetDays, 10);
    fetchAnalytics(currentPeriod);
  });
});

// ==================== 5. TEMA (KARANLIK / AYDINLIK MOD) & MENÜ YÖNETİMİ ====================

function applyTheme(theme) {
  const isDark = theme === 'dark';
  if (isDark) {
    document.documentElement.setAttribute('data-theme', 'dark');
  } else {
    document.documentElement.removeAttribute('data-theme');
  }

  const themeIcon = document.getElementById('themeIcon');
  const themeLabel = document.getElementById('themeLabel');
  const navThemeIcon = document.getElementById('navThemeIcon');

  if (themeIcon) themeIcon.innerText = isDark ? '☀️' : '🌙';
  if (themeLabel) themeLabel.innerText = isDark ? 'Aydınlık Mod' : 'Karanlık Mod';
  if (navThemeIcon) navThemeIcon.innerText = isDark ? '☀️' : '🌙';

  localStorage.setItem('eczane_theme', theme);
}

function toggleTheme() {
  const currentTheme = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  applyTheme(currentTheme === 'dark' ? 'light' : 'dark');
}

// Tema butonları
const btnThemeToggle = document.getElementById('btnThemeToggle');
if (btnThemeToggle) btnThemeToggle.addEventListener('click', toggleTheme);

const btnNavThemeToggle = document.getElementById('btnNavThemeToggle');
if (btnNavThemeToggle) btnNavThemeToggle.addEventListener('click', toggleTheme);

// Mobil Menü Kapatıcı
function closeMobileSidebar() {
  const sidebar = document.getElementById('sidebar');
  const backdrop = document.getElementById('sidebarBackdrop');
  if (sidebar) sidebar.classList.remove('open');
  if (backdrop) backdrop.classList.remove('active');
}

// Menü Aç/Kapat Butonu (Masaüstünde daraltır, mobilde çekmece açar)
const btnToggleSidebar = document.getElementById('btnToggleSidebar');
if (btnToggleSidebar) {
  btnToggleSidebar.addEventListener('click', () => {
    if (window.innerWidth <= 992) {
      const sidebar = document.getElementById('sidebar');
      const backdrop = document.getElementById('sidebarBackdrop');
      if (sidebar) sidebar.classList.toggle('open');
      if (backdrop) backdrop.classList.toggle('active');
    } else {
      document.body.classList.toggle('sidebar-collapsed');
    }
  });
}

const sidebarCloseBtn = document.getElementById('sidebarCloseBtn');
if (sidebarCloseBtn) sidebarCloseBtn.addEventListener('click', closeMobileSidebar);

const sidebarBackdrop = document.getElementById('sidebarBackdrop');
if (sidebarBackdrop) sidebarBackdrop.addEventListener('click', closeMobileSidebar);

// Sayfa yüklendiğinde temayı uygula
const initialTheme = localStorage.getItem('eczane_theme') || 'light';
applyTheme(initialTheme);

async function fetchLiveBalances() {
  try {
    const res = await fetch('/api/data', { headers: authHeaders() });
    if (!res.ok) throw new Error('Veri çekilemedi');
    liveBalancesData = await res.json();
    renderLiveBalances(liveBalancesData);
    populateScorecardSelect(liveBalancesData.pharmacies);
  } catch (err) {
    console.error('Canlı bakiye hatası:', err);
  }
}

async function fetchAnalytics(days) {
  try {
    const res = await fetch(`/api/analytics?period=${days}`, { headers: authHeaders() });
    if (!res.ok) throw new Error('Analitik verileri çekilemedi');
    currentAnalyticsData = await res.json();
    renderAnalytics(currentAnalyticsData);
  } catch (err) {
    console.error('Analitik hatası:', err);
  }
}

function renderLiveBalances(data) {
  if (!data) return;
  document.getElementById('lastUpdatedText').innerText = 'Son Güncelleme: ' + formatDate(data.updatedAt);

  if (data.topDebtor && data.topDebtor.liveBalance < 0) {
    document.getElementById('topDebtorName').innerText = data.topDebtor.name;
    document.getElementById('topDebtorAmount').innerText = formatCurrency(data.topDebtor.liveBalance);
    document.getElementById('topDebtorDesc').innerText = 
      `${data.topDebtor.name}, tamamlanmamış teslimatlar dahil edildiğinde toplam ${formatCurrency(Math.abs(data.topDebtor.liveBalance))} net borç ile ilk sıradadır. Bir sonraki teklifi/kampanyayı açması önerilir.`;
    document.getElementById('alertBanner').style.display = 'flex';
  } else {
    document.getElementById('alertBanner').style.display = 'none';
  }

  document.getElementById('statTopDebtor').innerText = data.topDebtor ? data.topDebtor.name : '-';
  document.getElementById('statVolume').innerText = formatCurrency(data.totalVolumeInFlight);
  document.getElementById('statOfferCount').innerText = data.openOffersCount || 0;
  document.getElementById('statPharmacyCount').innerText = data.totalPharmacies || 0;
  document.getElementById('tableRowCount').innerText = `${data.totalPharmacies || 0} Eczane`;

  renderBalancesTable(data.pharmacies);
}

function renderBalancesTable(pharmacies) {
  const tbody = document.getElementById('pharmacyTableBody');
  if (!pharmacies || pharmacies.length === 0) {
    tbody.innerHTML = '<tr><td colspan="8" class="text-center py-4">Kayıtlı eczane bulunamadı.</td></tr>';
    return;
  }

  tbody.innerHTML = pharmacies.map(p => {
    const isNegative = p.liveBalance < 0;
    const balanceColor = isNegative ? 'text-danger' : (p.liveBalance > 0 ? 'text-success' : 'text-muted');

    return `
      <tr>
        <td><strong>#${p.rank}</strong></td>
        <td><strong>${escapeHtml(p.name)}</strong></td>
        <td class="text-right text-muted">${formatCurrency(p.officialBalance)}</td>
        <td class="text-right ${p.pendingReceivable > 0 ? 'text-success' : 'text-muted'}">
          ${p.pendingReceivable > 0 ? '+' : ''}${formatCurrency(p.pendingReceivable)}
        </td>
        <td class="text-right ${p.pendingPayable > 0 ? 'text-danger' : 'text-muted'}">
          ${p.pendingPayable > 0 ? '-' : ''}${formatCurrency(p.pendingPayable)}
        </td>
        <td class="text-right balance-highlight ${balanceColor}">
          ${formatCurrency(p.liveBalance)}
        </td>
        <td class="text-center">
          <span class="badge badge-${p.statusBadge || 'secondary'}">${p.statusLabel}</span>
        </td>
        <td class="text-center">
          <button class="btn btn-secondary btn-sm" onclick="showPharmacyDetails('${encodeURIComponent(p.name)}')">
            Detay
          </button>
        </td>
      </tr>
    `;
  }).join('');
}

function renderAnalytics(data) {
  if (!data) return;

  if (data.pharmaciesByTurnover) {
    renderScorecardsBulk(data.pharmaciesByTurnover, data);
  }

  // Ciro Sekmesi
  document.getElementById('turnoverTotalMarket').innerText = formatCurrency(data.totalMarketTurnover);
  document.getElementById('turnoverTotalUnits').innerText = (data.totalMarketUnits || 0).toLocaleString('tr-TR') + ' Kutu';
  if (data.pharmaciesByTurnover && data.pharmaciesByTurnover.length > 0) {
    const topT = data.pharmaciesByTurnover[0];
    document.getElementById('turnoverLeaderName').innerText = topT.name;
    document.getElementById('turnoverLeaderDesc').innerText = `${formatCurrency(topT.totalTurnover)} ciro ile 1. sırada`;
  }

  const isAdminForFlow = currentUser && currentUser.role === 'admin';
  document.getElementById('turnoverTableBody').innerHTML = data.pharmaciesByTurnover.map((p, idx) => {
    const phNameHtml = isAdminForFlow
      ? `<a href="javascript:void(0)" onclick="openBilateralFlowModal('${escapeHtml(p.name).replace(/'/g, "\\'")}')" style="color: #009ef7; text-decoration: none; font-weight: 700; display: inline-flex; align-items: center; gap: 6px;">
           <span>${escapeHtml(p.name)}</span>
           <span class="badge" style="background: #e8fff3; color: #50cd89; font-size: 10px; padding: 2px 6px; border: 1px solid #b7f2d0; font-weight: 600; cursor: pointer;" title="İkili Ticaret & Para/Mal Akışı Denetimi">🔍 İkili Akış</span>
         </a>`
      : `<strong>${escapeHtml(p.name)}</strong>`;
    return `
      <tr>
        <td><strong>#${idx + 1}</strong></td>
        <td>${phNameHtml}</td>
        <td class="text-right text-muted">${formatCurrency(p.boughtAmount)}</td>
        <td class="text-right">${(p.boughtQuantity || 0).toLocaleString('tr-TR')}</td>
        <td class="text-right text-muted">${formatCurrency(p.soldAmount)}</td>
        <td class="text-right">${(p.soldQuantity || 0).toLocaleString('tr-TR')}</td>
        <td class="text-right font-bold text-primary">${formatCurrency(p.totalTurnover)}</td>
        <td class="text-center">${p.transactionCount}</td>
      </tr>
    `;
  }).join('');

  // Kârlılık Sekmesi (En Kârlı İlaçlar & Tasarruf)
  document.getElementById('savingsTotalMarket').innerText = formatCurrency(data.totalMarketSavings);
  document.getElementById('savingsAvgPercent').innerText = `%${data.averageSavingsPercent}`;

  const profMedicines = data.profitableProducts || (data.topProducts ? [...data.topProducts].sort((a,b) => b.totalSavings - a.totalSavings) : []);

  if (profMedicines.length > 0) {
    const topMed = profMedicines[0];
    const elTopMedName = document.getElementById('savingsTopMedicineName');
    const elTopMedDesc = document.getElementById('savingsTopMedicineDesc');
    if (elTopMedName) elTopMedName.innerText = topMed.product;
    if (elTopMedDesc) elTopMedDesc.innerText = `${formatCurrency(topMed.totalSavings)} grup kârı sağladı`;
  }

  // 1. ANA TABLO: En Kârlı İlaçlar Tablosu
  const tbodyProfMed = document.getElementById('profitableMedicinesTableBody');
  if (tbodyProfMed) {
    if (!profMedicines || profMedicines.length === 0) {
      tbodyProfMed.innerHTML = '<tr><td colspan="8" class="text-center py-4">Kârlılık verisi bulunamadı.</td></tr>';
    } else {
      tbodyProfMed.innerHTML = profMedicines.map((m, idx) => {
        const unitSaving = m.unitSaving !== undefined ? m.unitSaving : Math.max(0, (m.avgDepoPrice || 0) - (m.avgSalePrice || 0));
        return `
          <tr>
            <td><strong>#${idx + 1}</strong></td>
            <td><strong>${escapeHtml(m.product)}</strong></td>
            <td class="text-right text-muted">${formatCurrency(m.avgDepoPrice)}</td>
            <td class="text-right">${formatCurrency(m.avgSalePrice)}</td>
            <td class="text-right text-success font-bold">+${formatCurrency(unitSaving)}</td>
            <td class="text-right">${(m.totalQuantity || 0).toLocaleString('tr-TR')} Kutu</td>
            <td class="text-right font-bold text-success">${formatCurrency(m.totalSavings)}</td>
            <td class="text-center"><span class="badge badge-success">%${m.savingsRate || 25}</span></td>
          </tr>
        `;
      }).join('');
    }
  }

  // 2. İKİNCİL TABLO: Eczane Bazında Tasarruf Dağılımı
  const tbodySavingsPh = document.getElementById('savingsTableBody');
  if (tbodySavingsPh && data.pharmaciesBySavings) {
    tbodySavingsPh.innerHTML = data.pharmaciesBySavings.map((p, idx) => {
      const phNameHtml = isAdminForFlow
        ? `<a href="javascript:void(0)" onclick="openBilateralFlowModal('${escapeHtml(p.name).replace(/'/g, "\\'")}')" style="color: #009ef7; text-decoration: none; font-weight: 700; display: inline-flex; align-items: center; gap: 6px;">
             <span>${escapeHtml(p.name)}</span>
             <span class="badge" style="background: #e8fff3; color: #50cd89; font-size: 10px; padding: 2px 6px; border: 1px solid #b7f2d0; font-weight: 600; cursor: pointer;" title="İkili Ticaret & Para/Mal Akışı Denetimi">🔍 İkili Akış</span>
           </a>`
        : `<strong>${escapeHtml(p.name)}</strong>`;
      return `
        <tr>
          <td><strong>#${idx + 1}</strong></td>
          <td>${phNameHtml}</td>
          <td class="text-right text-muted">${formatCurrency(p.boughtAmount)}</td>
          <td class="text-right text-muted">${formatCurrency(p.depoEquivalentTotal)}</td>
          <td class="text-right font-bold text-success">${formatCurrency(p.totalSavings)}</td>
          <td class="text-center"><span class="badge badge-success">%${p.savingsPercentage}</span></td>
        </tr>
      `;
    }).join('');
  }

  // Güven Endeksi
  if (data.pharmaciesByTrust && data.pharmaciesByTrust.length > 0) {
    document.getElementById('trustLeaderName').innerText = data.pharmaciesByTrust[0].name;
    document.getElementById('trustLowestName').innerText = data.pharmaciesByTrust[data.pharmaciesByTrust.length - 1].name;
  }

  document.getElementById('trustTableBody').innerHTML = data.pharmaciesByTrust.map((p, idx) => `
    <tr>
      <td><strong>#${idx + 1}</strong></td>
      <td><strong>${escapeHtml(p.name)}</strong></td>
      <td class="text-center font-bold" style="font-size: 14px;">${p.trustScore} / 100</td>
      <td class="text-center"><span class="badge badge-${p.trustBadge}">${p.trustLabel}</span></td>
      <td class="text-center ${p.pendingUnconfirmedCount > 0 ? 'text-danger font-bold' : 'text-muted'}">
        ${p.pendingUnconfirmedCount > 0 ? p.pendingUnconfirmedCount + ' Onay Bekliyor' : '0 (Sorunsuz)'}
      </td>
      <td class="text-right">${formatCurrency(p.totalTurnover)}</td>
    </tr>
  `).join('');

  // 4.5. Grup Finansmanı & Eksi Bakiye İstismar Raporu
  if (data.financialLeverageReport) {
    const fl = data.financialLeverageReport;
    const elDebt = document.getElementById('flTotalDebt');
    if (elDebt) elDebt.innerText = formatCurrency(fl.totalDebtCarried);
    const elChronic = document.getElementById('flChronicCount');
    if (elChronic) elChronic.innerText = fl.chronicDebtorsCount + ' Eczane';
    const elBalanced = document.getElementById('flBalancedCount');
    if (elBalanced) elBalanced.innerText = fl.balancedCount + ' Eczane';
    const elFinancier = document.getElementById('flFinancierCount');
    if (elFinancier) elFinancier.innerText = fl.financiersCount + ' Eczane';

    const periodTitleEl = document.getElementById('leveragePeriodTitle');
    if (periodTitleEl && fl.periodLabel) {
      periodTitleEl.innerText = fl.periodLabel;
    }

    const tbody = document.getElementById('leverageTableBody');
    if (tbody && fl.pharmacies) {
      tbody.innerHTML = fl.pharmacies.map((p, idx) => {
        const netColor = (p.periodNet || 0) < 0 ? '#ef4444' : ((p.periodNet || 0) > 0 ? '#10b981' : '#64748b');
        const offColor = (p.officialBalance || 0) < 0 ? '#ef4444' : ((p.officialBalance || 0) > 0 ? '#10b981' : '#64748b');
        const riskColor = (p.leverageScore || 0) >= 65 ? '#ef4444' : ((p.leverageScore || 0) >= 35 ? '#f59e0b' : '#10b981');
        const newBadge = p.isNewMember ? '<span class="badge" style="background: #e0e7ff; color: #4338ca; font-size: 11px; margin-left: 6px; padding: 2px 6px; border-radius: 4px;">Yeni Üye</span>' : '';

        // Ekside Geçen Süre
        const pctNeg = p.pctNegative !== undefined ? p.pctNegative : 0;
        const negDays = p.negativeDays !== undefined ? p.negativeDays : 0;
        const pctColor = pctNeg >= 70 ? '#ef4444' : (pctNeg >= 30 ? '#f59e0b' : '#10b981');

        // Alım / Satım Gücü
        const powerHtml = `
          <div style="font-weight: 700; font-size: 12px; color: #1e293b;">${p.powerRatio !== undefined ? p.powerRatio : 1}x</div>
          <span class="badge ${p.powerBadgeClass || 'badge-warning'}" style="font-size: 10px; padding: 2px 5px;">${escapeHtml(p.powerLabel || 'Dengeli')}</span>
        `;

        // Dönem İşlemleri
        const bCount = p.periodBoughtCount !== undefined ? p.periodBoughtCount : (p.offersJoined || 0);
        const sCount = p.periodSoldCount !== undefined ? p.periodSoldCount : (p.offersOpened || 0);

        return `
        <tr>
          <td><strong>#${idx + 1}</strong></td>
          <td>
            <strong>${escapeHtml(p.name)}</strong>
            ${newBadge}
          </td>
          <td class="text-right font-bold" style="font-size: 13px; color: ${netColor};">
            ${(p.periodNet || 0) > 0 ? '+' : ''}${formatCurrency(p.periodNet || 0)}
          </td>
          <td class="text-right" style="color: #64748b; font-weight: 600;">
            ${formatCurrency(p.periodBought || 0)}
          </td>
          <td class="text-right" style="color: #10b981; font-weight: 600;">
            ${formatCurrency(p.periodSold || 0)}
          </td>
          <td class="text-center">${powerHtml}</td>
          <td class="text-center">
            <div style="font-weight: 700; color: #0284c7; font-size: 12px;">${bCount} Alım</div>
            <div style="font-size: 11px; color: #64748b;">${sCount} Satış</div>
          </td>
          <td class="text-center">
            <span style="font-weight: 700; color: ${pctColor};">%${pctNeg}</span>
            <div style="font-size: 11px; color: #64748b;">(${negDays} gün)</div>
          </td>
          <td class="text-right font-bold" style="font-size: 12px; color: ${offColor};">
            ${(p.officialBalance || 0) > 0 ? '+' : ''}${formatCurrency(p.officialBalance || 0)}
          </td>
          <td class="text-center">
            <span style="font-weight: 800; font-size: 13px; color: ${riskColor};">
              ${p.leverageScore !== undefined ? p.leverageScore : 0} / 100
            </span>
          </td>
          <td class="text-center">
            <span class="badge ${p.badgeClass || 'badge-secondary'}" style="font-size: 11px; padding: 4px 8px;">${escapeHtml(p.statusLabel || '')}</span>
          </td>
          <td style="font-size: 12px; color: #475569; line-height: 1.4;">
            ${escapeHtml(p.recommendation || '')}
          </td>
        </tr>
      `;
      }).join('');
    }
  }

  // İlaç Analitiği
  document.getElementById('productsTableBody').innerHTML = data.topProducts.map((p, idx) => `
    <tr>
      <td><strong>#${idx + 1}</strong></td>
      <td><strong>${escapeHtml(p.product)}</strong></td>
      <td class="text-right">${p.totalQuantity.toLocaleString('tr-TR')} Kutu</td>
      <td class="text-right font-bold">${formatCurrency(p.totalVolume)}</td>
      <td class="text-right text-success font-bold">${formatCurrency(p.totalSavings)}</td>
      <td class="text-center"><span class="badge badge-success">%${p.savingsRate}</span></td>
      <td class="text-center">${p.transactionCount}</td>
    </tr>
  `).join('');

  // AI Sezon
  document.getElementById('aiInsightsContainer').innerHTML = data.aiInsights.map(ai => `
    <div class="ai-card">
      <h4>${ai.title}</h4>
      <p>${ai.description}</p>
      <div class="ai-action">💡 <strong>Admin Önerisi:</strong> ${ai.action}</div>
    </div>
  `).join('');

  // Depo Pazarlık Gücü
  if (data.procurementPower) {
    document.getElementById('ppTotalUnits').innerText = (data.procurementPower.totalPowerKutu || 0).toLocaleString('tr-TR') + ' Kutu';
    document.getElementById('ppTotalTL').innerText = formatCurrency(data.procurementPower.totalPowerTL);

    document.getElementById('procurementTableBody').innerHTML = data.procurementPower.items.map(item => `
      <tr>
        <td><strong>${escapeHtml(item.product)}</strong></td>
        <td class="text-right">${item.annualVolumeKutu.toLocaleString('tr-TR')} Kutu</td>
        <td class="text-right font-bold">${formatCurrency(item.totalSpendingTL)}</td>
        <td class="text-right text-success font-bold">${formatCurrency(item.savedTL)}</td>
        <td style="font-size: 12px; color: #0284c7;">${escapeHtml(item.depoLeveragePitch)}</td>
      </tr>
    `).join('');
  }
}

// ==================== TOPLU ECZANE KARNESİ MERKEZİ ====================
let currentScorecardsData = [];
let currentScorecardsSummary = { totalTurnover: 0, totalSavings: 0, avgPercent: 0, highTrustCount: 0 };

function renderScorecardsBulk(pharmacies, analyticsSummary) {
  if (!pharmacies || pharmacies.length === 0) return;
  currentScorecardsData = pharmacies;

  if (analyticsSummary) {
    currentScorecardsSummary.totalTurnover = analyticsSummary.totalMarketTurnover || 0;
    currentScorecardsSummary.totalSavings = analyticsSummary.totalMarketSavings || 0;
    currentScorecardsSummary.avgPercent = analyticsSummary.averageSavingsPercent || 0;
    currentScorecardsSummary.highTrustCount = currentScorecardsData.filter(p => (p.trustScore || 0) >= 80).length;
  } else {
    const totalT = pharmacies.reduce((sum, p) => sum + (p.totalTurnover || 0), 0);
    const totalS = pharmacies.reduce((sum, p) => sum + (p.totalSavings || 0), 0);
    currentScorecardsSummary.totalTurnover = totalT;
    currentScorecardsSummary.totalSavings = totalS;
    currentScorecardsSummary.avgPercent = totalT > 0 ? Number(((totalS / (totalT + totalS)) * 100).toFixed(2)) : 0;
    currentScorecardsSummary.highTrustCount = currentScorecardsData.filter(p => (p.trustScore || 0) >= 80).length;
  }

  const elTotalT = document.getElementById('scTotalTurnover');
  const elTotalS = document.getElementById('scTotalSavings');
  const elAvgM = document.getElementById('scAvgMargin');
  const elHighT = document.getElementById('scHighTrustCount');

  if (elTotalT) elTotalT.innerText = formatCurrency(currentScorecardsSummary.totalTurnover);
  if (elTotalS) elTotalS.innerText = formatCurrency(currentScorecardsSummary.totalSavings);
  if (elAvgM) elAvgM.innerText = `%${currentScorecardsSummary.avgPercent}`;
  if (elHighT) elHighT.innerText = `${currentScorecardsSummary.highTrustCount} Eczane`;

  renderScorecardsTable(currentScorecardsData);
}

function renderScorecardsTable(list) {
  const tbody = document.getElementById('scorecardTableBody');
  if (!tbody) return;

  if (!list || list.length === 0) {
    tbody.innerHTML = '<tr><td colspan="9" class="text-center py-4" style="color: var(--text-muted);">Eşleşen eczane karnesi bulunamadı.</td></tr>';
    return;
  }

  tbody.innerHTML = list.map((p, idx) => {
    let rankHtml = `<span class="font-bold text-muted" style="font-size: 13px;">#${idx + 1}</span>`;
    if (idx === 0) {
      rankHtml = `<span class="badge" style="background: #fef08a; color: #854d0e; font-weight: 800; font-size: 12px; padding: 4px 8px; border-radius: 6px;">🥇 1</span>`;
    } else if (idx === 1) {
      rankHtml = `<span class="badge" style="background: #e2e8f0; color: #334155; font-weight: 800; font-size: 12px; padding: 4px 8px; border-radius: 6px;">🥈 2</span>`;
    } else if (idx === 2) {
      rankHtml = `<span class="badge" style="background: #ffedd5; color: #9a3412; font-weight: 800; font-size: 12px; padding: 4px 8px; border-radius: 6px;">🥉 3</span>`;
    }

    const trustBadgeBg = (p.trustScore >= 80 ? '#dcfce7' : p.trustScore >= 60 ? '#fef9c3' : '#fee2e2');
    const trustBadgeColor = (p.trustScore >= 80 ? '#15803d' : p.trustScore >= 60 ? '#854d0e' : '#b91c1c');

    return `
      <tr>
        <td style="text-align: center; vertical-align: middle;">${rankHtml}</td>
        <td style="vertical-align: middle;">
          <div style="font-weight: 700; color: #0f172a; font-size: 14px;">${escapeHtml(p.name)}</div>
          <div style="font-size: 11px; color: var(--text-muted);">${p.gln ? 'GLN: ' + p.gln : '30 Eczane Üyesi'}</div>
        </td>
        <td class="text-right font-bold text-primary" style="font-size: 14px; vertical-align: middle;">${formatCurrency(p.totalTurnover || 0)}</td>
        <td class="text-center" style="vertical-align: middle;">
          <span style="font-size: 12px; display: inline-flex; flex-direction: column; gap: 2px;">
            <span style="color: #0284c7; font-weight: 600;">📥 ${(p.boughtQuantity || 0).toLocaleString('tr-TR')} alım</span>
            <span style="color: #10b981; font-weight: 600;">📤 ${(p.soldQuantity || 0).toLocaleString('tr-TR')} satım</span>
          </span>
        </td>
        <td class="text-right font-bold text-success" style="font-size: 14px; vertical-align: middle;">${formatCurrency(p.totalSavings || 0)}</td>
        <td class="text-center" style="vertical-align: middle;">
          <span class="badge" style="background: #f0fdf4; color: #166534; font-weight: 700; font-size: 12px; padding: 4px 8px; border-radius: 6px; border: 1px solid #bbf7d0;">%${p.savingsPercentage || 0}</span>
        </td>
        <td class="text-center" style="vertical-align: middle;">
          <span style="font-weight: 600; font-size: 13px;">${p.transactionCount || 0}</span>
        </td>
        <td class="text-center" style="vertical-align: middle;">
          <div style="display: flex; flex-direction: column; align-items: center; gap: 3px;">
            <span class="badge" style="background: ${trustBadgeBg}; color: ${trustBadgeColor}; font-weight: 700; font-size: 11px; padding: 3px 8px; border-radius: 6px; white-space: nowrap;">${escapeHtml(p.trustLabel || (p.trustScore + ' Puan'))}</span>
            <span style="font-size: 11px; color: var(--text-muted); font-weight: 600;">${p.trustScore || 0} / 100</span>
          </div>
        </td>
        <td class="text-center" style="vertical-align: middle;">
          <div style="display: flex; gap: 6px; justify-content: center; align-items: center;">
            <button type="button" class="btn btn-sm btn-outline-success" onclick="copyPharmacyScorecardWhatsApp('${escapeHtml(p.name).replace(/'/g, "\\'")}')" title="Bu eczanenin aylık karnesini WhatsApp formatında kopyala" style="padding: 5px 10px; font-size: 12px; font-weight: 600; display: inline-flex; align-items: center; gap: 4px; border-radius: 6px;">
              <span>📲 WhatsApp</span>
            </button>
            <button type="button" class="btn btn-sm btn-outline-primary" onclick="openPharmacyScorecardModal('${escapeHtml(p.name).replace(/'/g, "\\'")}')" title="Karne ayrıntılarını ve en çok alıp sattığı ürünleri gör" style="padding: 5px 10px; font-size: 12px; font-weight: 600; display: inline-flex; align-items: center; gap: 4px; border-radius: 6px;">
              <span>👁️ Gör</span>
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

function filterScorecardsTable() {
  const input = document.getElementById('scorecardSearchInput');
  const q = (input ? input.value : '').toLowerCase().trim();
  if (!currentScorecardsData) return;
  const filtered = currentScorecardsData.filter(p => p.name.toLowerCase().includes(q));
  renderScorecardsTable(filtered);
}

function copyAllScorecardsWhatsApp() {
  if (!currentScorecardsData || currentScorecardsData.length === 0) {
    alert('Kopyalanacak karne verisi bulunamadı.');
    return;
  }

  let text = `📊 *30 ECZANE TAKAS GRUBU - TOPLU AYLIK KARNE & BAŞARI SIRALAMASI*\n`;
  text += `═════════════════════════════\n`;
  text += `🏢 *Toplam Grup Cirosu:* ${formatCurrency(currentScorecardsSummary.totalTurnover)}\n`;
  text += `💰 *Grubun Sağladığı Toplam Kazanç:* ${formatCurrency(currentScorecardsSummary.totalSavings)}\n`;
  text += `📈 *Ortalama Kârlılık Avantajı:* %${currentScorecardsSummary.avgPercent}\n`;
  text += `🌟 *Yüksek Güvenilirlik Notu (80+):* ${currentScorecardsSummary.highTrustCount} Eczane\n`;
  text += `═════════════════════════════\n\n`;
  text += `🏆 *ECZANE SIRALAMASI & KARNELERİ:*\n\n`;

  currentScorecardsData.forEach((p, idx) => {
    const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `${idx + 1}.`;
    text += `${medal} *${p.name}*\n`;
    text += `   • Ciro: ${formatCurrency(p.totalTurnover)} | Net Kazanç: ${formatCurrency(p.totalSavings)} (%${p.savingsPercentage})\n`;
    text += `   • Hacim: ${p.transactionCount} Takas | 📥 ${(p.boughtQuantity || 0).toLocaleString('tr-TR')} Alım / 📤 ${(p.soldQuantity || 0).toLocaleString('tr-TR')} Satım\n`;
    text += `   • Karne Notu: ${p.trustScore}/100 (${p.trustLabel || 'A'})\n\n`;
  });

  text += `💊 *Birlikte daha güçlüyüz! Tüm üyelerimize takasa sağladıkları katkıdan dolayı teşekkür ederiz.*`;

  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => {
      alert('Tüm grubun 30 eczanelik toplu karnesi panoya kopyalandı!\nWhatsApp grubuna doğrudan yapıştırabilirsiniz.');
    }).catch(() => {
      prompt('Panoya otomatik kopyalanamadı, lütfen metni kopyalayın:', text);
    });
  } else {
    prompt('Lütfen aşağıdaki toplu karne metnini kopyalayın:', text);
  }
}

function copyPharmacyScorecardWhatsApp(name) {
  const p = (currentScorecardsData || []).find(item => item.name === name);
  if (!p) {
    alert('Eczane bulunamadı.');
    return;
  }

  const msg = `🏥 *${p.name} - Aylık Takas Karnesi*\n` +
    `═════════════════════════════\n` +
    `📊 *Aylık Çevrilen Ciro:* ${formatCurrency(p.totalTurnover)}\n` +
    `💰 *Depoya Göre Net Kazanç:* ${formatCurrency(p.totalSavings)}\n` +
    `📈 *Kârlılık Avantajı:* %${p.savingsPercentage}\n` +
    `📦 *Takas İşlem Hacmi:* ${p.transactionCount} İşlem (📥 ${(p.boughtQuantity || 0).toLocaleString('tr-TR')} kutu alım / 📤 ${(p.soldQuantity || 0).toLocaleString('tr-TR')} kutu satım)\n` +
    `⭐ *Karne & Güven Notu:* ${p.trustScore} / 100 (${p.trustLabel || 'A'})\n` +
    `═════════════════════════════\n` +
    `💊 Grubumuza olan katkınız ve güvenilir ortaklığınız için teşekkür ederiz!`;

  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(msg).then(() => {
      alert(`"${p.name}" aylık karne mesajı panoya kopyalandı! Doğrudan WhatsApp sohbetine yapıştırabilirsiniz.`);
    }).catch(() => {
      prompt('Panoya otomatik kopyalanamadı, lütfen metni kopyalayın:', msg);
    });
  } else {
    prompt('Lütfen aşağıdaki karne metnini kopyalayın:', msg);
  }
}

function openPharmacyScorecardModal(name) {
  const p = (currentScorecardsData || []).find(item => item.name === name);
  if (!p) return;

  const modal = document.getElementById('scorecardDetailModal');
  if (!modal) return;

  document.getElementById('modalScName').innerText = p.name;
  document.getElementById('modalScGln').innerText = p.gln ? `GLN: ${p.gln}` : '30 Eczane Takas Üyesi';

  const trustBadgeEl = document.getElementById('modalScTrustBadge');
  if (trustBadgeEl) {
    trustBadgeEl.innerText = `${p.trustScore} Puan (${p.trustLabel || 'A'})`;
    trustBadgeEl.style.background = p.trustScore >= 80 ? '#dcfce7' : p.trustScore >= 60 ? '#fef9c3' : '#fee2e2';
    trustBadgeEl.style.color = p.trustScore >= 80 ? '#15803d' : p.trustScore >= 60 ? '#854d0e' : '#b91c1c';
  }

  document.getElementById('modalScTurnover').innerText = formatCurrency(p.totalTurnover);
  document.getElementById('modalScSavings').innerText = formatCurrency(p.totalSavings);
  document.getElementById('modalScPercent').innerText = `%${p.savingsPercentage}`;
  document.getElementById('modalScTxCount').innerText = `${p.transactionCount} Takas İşlemi`;
  document.getElementById('modalScBoughtInfo').innerText = `${(p.boughtQuantity || 0).toLocaleString('tr-TR')} Kutu (${formatCurrency(p.boughtAmount || 0)})`;
  document.getElementById('modalScSoldInfo').innerText = `${(p.soldQuantity || 0).toLocaleString('tr-TR')} Kutu (${formatCurrency(p.soldAmount || 0)})`;

  const topBoughtContainer = document.getElementById('modalScTopBought');
  if (topBoughtContainer) {
    const boughtItems = Object.entries(p.topProductsBought || {});
    if (boughtItems.length === 0) {
      topBoughtContainer.innerHTML = '<span class="text-muted" style="display:block; padding: 6px;">Alım kaydı yok</span>';
    } else {
      topBoughtContainer.innerHTML = boughtItems.slice(0, 6).map(([prod, qty]) => `
        <div style="display: flex; justify-content: space-between; padding: 4px 0; border-bottom: 1px dashed #f1f5f9;">
          <span style="font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 190px;" title="${escapeHtml(prod)}">${escapeHtml(prod)}</span>
          <span class="text-primary font-bold">${qty} Kutu</span>
        </div>
      `).join('');
    }
  }

  const topSoldContainer = document.getElementById('modalScTopSold');
  if (topSoldContainer) {
    const soldItems = Object.entries(p.topProductsSold || {});
    if (soldItems.length === 0) {
      topSoldContainer.innerHTML = '<span class="text-muted" style="display:block; padding: 6px;">Satım kaydı yok</span>';
    } else {
      topSoldContainer.innerHTML = soldItems.slice(0, 6).map(([prod, qty]) => `
        <div style="display: flex; justify-content: space-between; padding: 4px 0; border-bottom: 1px dashed #f1f5f9;">
          <span style="font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 190px;" title="${escapeHtml(prod)}">${escapeHtml(prod)}</span>
          <span class="text-success font-bold">${qty} Kutu</span>
        </div>
      `).join('');
    }
  }

  const btnCopy = document.getElementById('btnModalCopyWhatsApp');
  if (btnCopy) {
    btnCopy.onclick = () => copyPharmacyScorecardWhatsApp(p.name);
  }

  modal.classList.add('active');
}

function closeScorecardModal() {
  const modal = document.getElementById('scorecardDetailModal');
  if (modal) modal.classList.remove('active');
}

// Modal dışına tıklandığında kapatma
window.addEventListener('click', (e) => {
  const scModal = document.getElementById('scorecardDetailModal');
  if (e.target === scModal) closeScorecardModal();
});

// Eski çağrılarla tam geriye uyumluluk
function populateScorecardSelect(pharmacies) {
  renderScorecardsBulk(pharmacies, currentAnalyticsData);
}

// Arama Filtresi
document.getElementById('searchInput').addEventListener('input', (e) => {
  const query = e.target.value.toLowerCase().trim();
  if (!liveBalancesData || !liveBalancesData.pharmacies) return;
  const filtered = liveBalancesData.pharmacies.filter(p => p.name.toLowerCase().includes(query));
  renderBalancesTable(filtered);
});

// Detay Modal
window.showPharmacyDetails = function(encodedName) {
  const name = decodeURIComponent(encodedName);
  const pharmacy = liveBalancesData.pharmacies.find(p => p.name === name);
  if (!pharmacy) return;

  document.getElementById('modalTitle').innerText = `${pharmacy.name} - İşlem Detayı`;

  let html = `
    <div style="margin-bottom: 16px; background: #f8fafc; padding: 12px; border-radius: 8px;">
      <div><strong>Sistem Toplam Bakiyesi:</strong> ${formatCurrency(pharmacy.officialBalance)}</div>
      <div><strong>Bekleyen Alacak (Teklif Açtığı):</strong> +${formatCurrency(pharmacy.pendingReceivable)}</div>
      <div><strong>Bekleyen Borç (Katıldığı):</strong> -${formatCurrency(pharmacy.pendingPayable)}</div>
      <div style="font-size: 16px; margin-top: 6px;">
        <strong>Canlı Net Bakiye:</strong> 
        <span class="${pharmacy.liveBalance < 0 ? 'text-danger' : 'text-success'}">
          ${formatCurrency(pharmacy.liveBalance)}
        </span>
      </div>
    </div>
  `;

  html += `<h4>Bekleyen Alacaklar (Teslimatı Süren Açık Teklifleri):</h4>`;
  if (pharmacy.receivableDetails && pharmacy.receivableDetails.length > 0) {
    html += `<ul style="margin: 8px 0 16px 20px; font-size: 13px;">`;
    pharmacy.receivableDetails.forEach(r => {
      const statusBadge = r.status === 'Gönderildi' 
        ? `<span style="background: rgba(14,165,233,0.15); color: #38bdf8; padding: 2px 8px; border-radius: 4px; font-size: 11px; margin-left: 6px;">📦 Gönderildi</span>` 
        : `<span style="background: rgba(168,85,247,0.15); color: #c084fc; padding: 2px 8px; border-radius: 4px; font-size: 11px; margin-left: 6px;">⏳ Rezerve</span>`;
      html += `<li style="margin-bottom: 6px;"><strong>${r.offerTitle}</strong> - Alıcı: <strong>${r.buyer}</strong> - ${r.quantity} Adet - <span class="text-success" style="font-weight: 700;">+${formatCurrency(r.amount)}</span> ${statusBadge}</li>`;
    });
    html += `</ul>`;
  } else {
    html += `<p class="text-muted" style="margin: 4px 0 16px; font-size: 13px;">Açtığı bekleyen teslimat bulunmuyor.</p>`;
  }

  html += `<h4>Bekleyen Borçlar (Teslimatını Onaylamadığı Teklifler):</h4>`;
  if (pharmacy.payableDetails && pharmacy.payableDetails.length > 0) {
    html += `<ul style="margin: 8px 0 16px 20px; font-size: 13px;">`;
    pharmacy.payableDetails.forEach(d => {
      const statusBadge = d.status === 'Gönderildi' 
        ? `<span style="background: rgba(14,165,233,0.15); color: #38bdf8; padding: 2px 8px; border-radius: 4px; font-size: 11px; margin-left: 6px;">📦 Gönderildi</span>` 
        : `<span style="background: rgba(168,85,247,0.15); color: #c084fc; padding: 2px 8px; border-radius: 4px; font-size: 11px; margin-left: 6px;">⏳ Rezerve</span>`;
      html += `<li style="margin-bottom: 6px;"><strong>${d.offerTitle}</strong> - Satıcı: <strong>${d.seller}</strong> - ${d.quantity} Adet - <span class="text-danger" style="font-weight: 700;">-${formatCurrency(d.amount)}</span> ${statusBadge}</li>`;
    });
    html += `</ul>`;
  } else {
    html += `<p class="text-muted" style="margin: 4px 0 16px; font-size: 13px;">Katıldığı bekleyen teslimat bulunmuyor.</p>`;
  }

  document.getElementById('modalBody').innerHTML = html;
  document.getElementById('detailModal').classList.add('active');
};

document.getElementById('modalClose').addEventListener('click', () => {
  document.getElementById('detailModal').classList.remove('active');
});
window.addEventListener('click', (e) => {
  if (e.target.id === 'detailModal') document.getElementById('detailModal').classList.remove('active');
});

// Siteden Güncelle Butonu
document.getElementById('btnRefresh').addEventListener('click', async () => {
  const btn = document.getElementById('btnRefresh');
  const btnText = document.getElementById('refreshBtnText');
  btn.disabled = true;
  btnText.innerText = 'Siteden Çekiliyor...';

  try {
    const res = await fetch('/api/refresh', { method: 'POST', headers: authHeaders() });
    const result = await res.json();
    if (result.success) {
      liveBalancesData = result.data;
      renderLiveBalances(liveBalancesData);
      fetchAnalytics(currentPeriod);
      alert('Tüm veriler siteden başarıyla güncellendi!');
    } else {
      alert('Hata: ' + (result.error || 'Bilinmeyen hata'));
    }
  } catch (err) {
    alert('Güncelleme isteği başarısız: ' + err.message);
  } finally {
    btn.disabled = false;
    btnText.innerText = 'Siteden Güncelle';
  }
});

// ==================== DİNAMİK MALİYET & TAKAS FİYATI HESAPLAMA ====================
// Kural:
// 1) Alım Şartı 10+1 ise: Depo Satış Fiyatı * 10 / 11 = Birim Maliyet
// 2) İskonto / Komisyon (%) girilmişse: Birim Maliyetten yüzde iskonto düşülür
// 3) Ek Firma / Depo Desteği (TL) girilmişse: TL tutar "Destek Alınan Toplam Kutu"ya bölünerek kutu başı maliyetten düşülür
function setupDynamicPricingCalculator(depoPriceId, alimAnaId, alimMfId, komisyonId, salePriceId, calcBoxId, calcDetailsId) {
  const isAdm = String(depoPriceId).startsWith('admin');
  const depoEl = document.getElementById(depoPriceId);
  const alimAnaEl = document.getElementById(alimAnaId);
  const alimMfEl = document.getElementById(alimMfId);
  const komEl = document.getElementById(komisyonId);
  const qtyEl = document.getElementById(isAdm ? 'adminOfferQuantity' : 'offerQuantity');
  const ekDestekTlEl = document.getElementById(isAdm ? 'adminOfferEkDestekTl' : 'offerEkDestekTl');
  const ekDestekBazBoxEl = document.getElementById(isAdm ? 'adminEkDestekBazBox' : 'phEkDestekBazBox');
  const ekDestekAdetEl = document.getElementById(isAdm ? 'adminOfferEkDestekAdet' : 'offerEkDestekAdet');
  const ekDestekPerBoxEl = document.getElementById(isAdm ? 'adminEkDestekPerBoxInfo' : 'phEkDestekPerBoxInfo');
  const saleEl = document.getElementById(salePriceId);
  const calcBox = document.getElementById(calcBoxId);
  const calcDetails = document.getElementById(calcDetailsId);

  const intEl = document.getElementById(salePriceId + 'Int');
  const decEl = document.getElementById(salePriceId + 'Dec');

  if (!depoEl || !saleEl) return null;

  function syncSupportBoxVisibilityAndDefaultQty() {
    const rawTl = (ekDestekTlEl ? ekDestekTlEl.value : '').toString().trim().replace(',', '.');
    const supportTl = parseFloat(rawTl) || 0;
    if (ekDestekBazBoxEl) {
      ekDestekBazBoxEl.style.display = supportTl > 0 ? 'block' : 'none';
    }
    if (supportTl > 0 && ekDestekAdetEl && ekDestekAdetEl.dataset.manualEdited !== '1') {
      const offerQty = parseInt(qtyEl ? qtyEl.value : '', 10) || 0;
      if (offerQty > 0) {
        ekDestekAdetEl.value = String(offerQty);
      }
    }
  }

  function calculate() {
    syncSupportBoxVisibilityAndDefaultQty();

    const rawDepo = (depoEl.value || '').toString().trim().replace(',', '.');
    const depo = parseFloat(rawDepo);
    const rawTl = (ekDestekTlEl ? ekDestekTlEl.value : '').toString().trim().replace(',', '.');
    const ekDestekTl = Math.max(0, parseFloat(rawTl) || 0);
    const bazAdet = parseInt(ekDestekAdetEl ? ekDestekAdetEl.value : '', 10)
      || parseInt(qtyEl ? qtyEl.value : '', 10)
      || 0;

    if (ekDestekPerBoxEl) {
      if (ekDestekTl > 0 && bazAdet > 0) {
        const perBox = ekDestekTl / bazAdet;
        ekDestekPerBoxEl.innerText = `Kutu başı -₺${perBox.toFixed(2)}`;
      } else if (ekDestekTl > 0) {
        ekDestekPerBoxEl.innerText = 'Kutu adedi bekleniyor';
      } else {
        ekDestekPerBoxEl.innerText = '-';
      }
    }

    if (isNaN(depo) || depo <= 0) {
      if (calcBox) calcBox.style.display = 'none';
      return;
    }

    const ana = parseFloat(alimAnaEl ? alimAnaEl.value : '1') || 1;
    const mf = parseFloat(alimMfEl ? alimMfEl.value : '0') || 0;
    const komRaw = (komEl ? komEl.value : '').trim().replace(',', '.');
    const komPercent = parseFloat(komRaw) || 0;

    let birimMaliyet = depo;
    const steps = [];

    // 1. Barem hesaplama: Ana kutu + MF kutu (Örn: 10 + 1)
    if (ana > 0 && mf > 0) {
      birimMaliyet = (depo * ana) / (ana + mf);
      steps.push(`(${ana}+${mf}) baremi: ${depo.toFixed(2)} × ${ana} ÷ ${ana + mf} = ${birimMaliyet.toFixed(2)} TL`);
    } else {
      steps.push(`Depo Fiyatı: ${depo.toFixed(2)} TL`);
    }

    // 2. Yüzdesel iskonto / komisyon
    let finalPrice = birimMaliyet;
    if (komPercent > 0) {
      finalPrice = finalPrice * (1 - (komPercent / 100));
      steps.push(`%${komPercent} iskonto`);
    }

    // 3. Ek Nakit / Firma Desteği (TL)
    let waitingSupportQtyHint = '';
    if (ekDestekTl > 0) {
      if (bazAdet > 0) {
        const perBoxDrop = ekDestekTl / bazAdet;
        finalPrice = finalPrice - perBoxDrop;
        steps.push(`₺${formatOfferSupportTl(ekDestekTl)} Firma Desteği (${bazAdet} kutuda -${perBoxDrop.toFixed(2)} TL/kutu)`);
      } else {
        waitingSupportQtyHint = ` <span style="color:#b45309;font-weight:700;">(💡 ₺${formatOfferSupportTl(ekDestekTl)} desteğin düşülmesi için Adet / Toplam Kutu giriniz)</span>`;
      }
    }

    if (finalPrice <= 0) {
      saleEl.value = '0';
      if (intEl) intEl.value = '0';
      if (decEl) decEl.value = '00';
      if (calcBox && calcDetails) {
        calcDetails.innerHTML = `<span style="color:#dc2626;font-weight:700;">⚠️ Girilen firma desteği toplam ürün maliyetini aşıyor (Birim maliyet 0 TL'nin altına düştü). Lütfen kutu adedini veya TL tutarını kontrol ediniz.</span>`;
        calcBox.style.display = 'block';
      }
      return;
    }

    finalPrice = Math.round(finalPrice * 100) / 100;
    saleEl.value = finalPrice.toFixed(2);

    // [ 00 ] . [ 00 ] Alanlarını Senkronize Et
    const intPart = Math.floor(finalPrice);
    const decPart = Math.round((finalPrice - intPart) * 100);
    if (intEl) intEl.value = isNaN(intPart) ? '0' : String(intPart);
    if (decEl) decEl.value = isNaN(decPart) ? '00' : String(decPart).padStart(2, '0');

    if (calcBox && calcDetails) {
      calcDetails.innerHTML = `${steps.join(' ➔ ')} ➔ <strong>Net Birim Maliyet: ${finalPrice.toFixed(2)} TL</strong>${waitingSupportQtyHint}`;
      calcBox.style.display = 'block';
    }
  }

  // Kullanıcı fiyat kutularını doğrudan elle değiştirirse
  function onManualPriceInput() {
    const iVal = parseInt(intEl?.value, 10) || 0;
    const dVal = parseInt(decEl?.value, 10) || 0;
    const full = iVal + (dVal / 100);
    saleEl.value = full.toFixed(2);
  }

  depoEl.addEventListener('input', calculate);
  if (alimAnaEl) alimAnaEl.addEventListener('input', calculate);
  if (alimMfEl) alimMfEl.addEventListener('input', calculate);
  if (komEl) komEl.addEventListener('input', calculate);
  if (ekDestekTlEl) ekDestekTlEl.addEventListener('input', calculate);
  if (qtyEl) {
    qtyEl.addEventListener('input', () => {
      if (ekDestekAdetEl && ekDestekAdetEl.dataset.manualEdited !== '1') {
        ekDestekAdetEl.value = qtyEl.value || '';
      }
      calculate();
    });
  }
  if (ekDestekAdetEl) {
    ekDestekAdetEl.addEventListener('input', () => {
      ekDestekAdetEl.dataset.manualEdited = ekDestekAdetEl.value.trim() !== '' ? '1' : '0';
      calculate();
    });
  }
  if (intEl) intEl.addEventListener('input', onManualPriceInput);
  if (decEl) decEl.addEventListener('input', onManualPriceInput);

  return calculate;
}

// ==================== 6.166 İLAÇ & BARKOD MASTER OTOMATİK TAMAMLAMA ====================
function setupProductAutocomplete(inputId, dropdownId, badgeId, depoPriceId, onSelectCallback) {
  const input = document.getElementById(inputId);
  const dropdown = document.getElementById(dropdownId);
  const badge = document.getElementById(badgeId);
  const depoPriceInput = document.getElementById(depoPriceId);

  if (!input || !dropdown) return;

  let debounceTimer = null;

  const clearBtn = document.getElementById(inputId + 'ClearBtn');

  function updateClearBtnVisibility() {
    if (clearBtn) {
      clearBtn.style.display = input.value.trim().length > 0 ? 'inline-flex' : 'none';
    }
  }

  // Tıklandığında veya odaklandığında tüm satırı seç (yeni aramaya anında hazır hale getir)
  input.addEventListener('focus', () => {
    input.select();
  });
  input.addEventListener('click', () => {
    input.select();
  });

  input.addEventListener('input', () => {
    updateClearBtnVisibility();
    clearTimeout(debounceTimer);
    const query = input.value.trim();
    if (query.length < 2) {
      dropdown.style.display = 'none';
      return;
    }

    debounceTimer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/products/search?q=${encodeURIComponent(query)}&limit=15`);
        if (!res.ok) return;
        const data = await res.json();
        const list = data.results || [];

        if (list.length === 0) {
          dropdown.innerHTML = '<div style="padding: 10px 14px; font-size: 13px; color: var(--text-muted);">Eşleşen ilaç bulunamadı.</div>';
          dropdown.style.display = 'block';
          return;
        }

        dropdown.innerHTML = list.map(item => `
          <div class="autocomplete-item" style="padding: 10px 14px; border-bottom: 1px solid var(--border); cursor: pointer; transition: background 0.15s;" data-barcode="${item.barcode}">
            <div style="font-weight: 700; font-size: 14px; color: var(--text);">${escapeHtml(item.name)}</div>
            <div style="font-size: 12px; color: var(--text-muted); display: flex; justify-content: space-between; margin-top: 3px;">
              <span>📦 Barkod: <strong style="color: #2563eb;">${item.barcode}</strong> | ${item.manufacturer || 'Firma Belirtilmemiş'}</span>
              <span style="font-weight: 700; color: #10b981;">${item.depoPrice.toFixed(2)} TL</span>
            </div>
          </div>
        `).join('');
        dropdown.style.display = 'block';

        dropdown.querySelectorAll('.autocomplete-item').forEach((el, idx) => {
          const item = list[idx];
          el.addEventListener('mouseenter', () => el.style.background = 'rgba(59, 130, 246, 0.08)');
          el.addEventListener('mouseleave', () => el.style.background = 'transparent');
          el.addEventListener('click', () => {
            input.value = item.name;
            updateClearBtnVisibility();
            if (depoPriceInput) {
              depoPriceInput.value = item.depoPrice.toFixed(2);
              depoPriceInput.dispatchEvent(new Event('input'));
            }
            if (badge) {
              badge.innerHTML = `✅ <strong>Barkod:</strong> ${item.barcode} | <strong>Firma:</strong> ${item.manufacturer || '-'} | <strong>Resmi Depocu:</strong> ${item.depoPrice.toFixed(2)} TL`;
              badge.style.display = 'block';
            }
            if (typeof onSelectCallback === 'function') {
              onSelectCallback(item);
            }
            dropdown.style.display = 'none';
          });
        });

      } catch (e) {
        console.error('Autocomplete error:', e);
      }
    }, 200);
  });

  // Dışarı tıklandığında dropdown'ı kapat
  document.addEventListener('click', (e) => {
    if (!input.contains(e.target) && !dropdown.contains(e.target) && (!clearBtn || !clearBtn.contains(e.target)) && !e.target.closest('#adminOfferProductArrowBtn, #offerProductArrowBtn, .product-arrow-btn')) {
      dropdown.style.display = 'none';
    }
  });
}

// Teklif Oluştur Formu Sıfırlama Sayaçları (Arka planda kalan eski sorguların tekrar açılmasını önler)
window._offerFormResetSeq = { admin: 0, ph: 0 };

// Teklif Oluştur Ekranını Baştan Sona Tertemiz Sıfırlama (Sekme Değişimi / Çıkış / Yeniden Giriş)
window.resetNewOfferForm = function(prefix = 'ph', shouldFocus = false) {
  if (!window._offerFormResetSeq) window._offerFormResetSeq = { admin: 0, ph: 0 };
  window._offerFormResetSeq[prefix] = (window._offerFormResetSeq[prefix] || 0) + 1;

  const isAdminPrefix = prefix === 'admin';
  const form = document.getElementById(isAdminPrefix ? 'formAdminNewOffer' : 'formNewOffer');
  if (form) form.reset();

  const input = document.getElementById(isAdminPrefix ? 'adminOfferProduct' : 'offerProduct');
  const badge = document.getElementById(isAdminPrefix ? 'adminOfferProductBadge' : 'offerProductBadge');
  const clearBtn = document.getElementById(isAdminPrefix ? 'adminOfferProductClearBtn' : 'offerProductClearBtn');
  const dropdown = document.getElementById(isAdminPrefix ? 'adminOfferProductDropdown' : 'offerProductDropdown');
  const queryBox = document.getElementById(isAdminPrefix ? 'adminDepoQueryBox' : 'phDepoQueryBox');
  const depoContent = document.getElementById(isAdminPrefix ? 'adminDepoContent' : 'phDepoContent');
  const depoSpinner = document.getElementById(isAdminPrefix ? 'adminDepoLoadingSpinner' : 'phDepoLoadingSpinner');
  const depoCampaigns = document.getElementById(isAdminPrefix ? 'adminDepoCampaigns' : 'phDepoCampaigns');

  if (input) {
    input.value = '';
    if (shouldFocus && window.innerWidth > 768) {
      input.focus();
    } else {
      input.blur();
    }
  }
  if (badge) {
    badge.innerHTML = '';
    badge.style.display = 'none';
  }
  if (clearBtn) clearBtn.style.display = 'none';
  if (dropdown) {
    dropdown.innerHTML = '';
    dropdown.style.display = 'none';
  }
  if (queryBox) queryBox.style.display = 'none';
  if (depoContent) depoContent.style.display = 'none';
  if (depoSpinner) depoSpinner.style.display = 'none';
  if (depoCampaigns) depoCampaigns.innerHTML = '';

  // Depo hafızasını ve aktif depo sekmesini Selçuk'a sıfırla
  if (window.lastQueriedBarcode) window.lastQueriedBarcode[prefix] = '';
  if (window.lastDepoData) window.lastDepoData[prefix] = null;
  if (window.selectedDepoIndex) window.selectedDepoIndex[prefix] = 0;
  if (typeof window.switchDepoProvider === 'function') {
    window.switchDepoProvider(prefix, 'selcuk');
  }

  // Adet, Min Alım, Fiyat, Barem ve İskonto/Komisyon alanlarını sıfırla
  const qtyEl = document.getElementById(isAdminPrefix ? 'adminOfferQuantity' : 'offerQuantity');
  if (qtyEl) qtyEl.value = '';
  const minAlimEl = document.getElementById(isAdminPrefix ? 'adminOfferMinAlim' : 'offerMinAlim');
  if (minAlimEl) minAlimEl.value = '1';
  const dPriceEl = document.getElementById(isAdminPrefix ? 'adminOfferDepoPrice' : 'offerDepoPrice');
  if (dPriceEl) dPriceEl.value = '0';
  const sPriceInt = document.getElementById(isAdminPrefix ? 'adminOfferSalePriceInt' : 'offerSalePriceInt');
  if (sPriceInt) sPriceInt.value = '';
  const sPriceDec = document.getElementById(isAdminPrefix ? 'adminOfferSalePriceDec' : 'offerSalePriceDec');
  if (sPriceDec) sPriceDec.value = '';
  const sPrice = document.getElementById(isAdminPrefix ? 'adminOfferSalePrice' : 'offerSalePrice');
  if (sPrice) sPrice.value = '0';
  const anaEl = document.getElementById(isAdminPrefix ? 'adminOfferAlimSartiAna' : 'offerAlimSartiAna');
  if (anaEl) anaEl.value = '1';
  const mfEl = document.getElementById(isAdminPrefix ? 'adminOfferAlimSartiMf' : 'offerAlimSartiMf');
  if (mfEl) mfEl.value = '0';
  const komEl = document.getElementById(isAdminPrefix ? 'adminOfferKomisyonOrani' : 'offerKomisyonOrani');
  if (komEl) komEl.value = '0';
  const ekTlEl = document.getElementById(isAdminPrefix ? 'adminOfferEkDestekTl' : 'offerEkDestekTl');
  if (ekTlEl) ekTlEl.value = '';
  const ekAdetEl = document.getElementById(isAdminPrefix ? 'adminOfferEkDestekAdet' : 'offerEkDestekAdet');
  if (ekAdetEl) {
    ekAdetEl.value = '';
    ekAdetEl.dataset.manualEdited = '0';
  }
  const ekBoxEl = document.getElementById(isAdminPrefix ? 'adminEkDestekBazBox' : 'phEkDestekBazBox');
  if (ekBoxEl) ekBoxEl.style.display = 'none';
  const ekPerBoxEl = document.getElementById(isAdminPrefix ? 'adminEkDestekPerBoxInfo' : 'phEkDestekPerBoxInfo');
  if (ekPerBoxEl) ekPerBoxEl.innerText = '-';

  const calcBox = document.getElementById(isAdminPrefix ? 'adminOfferCalcBox' : 'offerCalcBox');
  if (calcBox) calcBox.style.display = 'none';
  const calcDetails = document.getElementById(isAdminPrefix ? 'adminOfferCalcDetails' : 'offerCalcDetails');
  if (calcDetails) calcDetails.innerHTML = '-';

  // Açık teklif çakışma uyarısı ve geçmiş barem kutularını kapat
  const cBox = document.getElementById(isAdminPrefix ? 'adminOfferConflictBox' : 'phOfferConflictBox');
  if (cBox) {
    cBox.innerHTML = '';
    cBox.style.display = 'none';
  }
  const hBox = document.getElementById(isAdminPrefix ? 'adminOfferHistoryBox' : 'phOfferHistoryBox');
  if (hBox) {
    hBox.innerHTML = '';
    hBox.style.display = 'none';
  }

  // Teklif Kaynağı'nı varsayılan "Depodan Çekilecek" yap ve Miad kutusunu gizle
  const depoRadio = document.querySelector(`input[name="${prefix}OfferSourceType"][value="depo"]`);
  const stokRadio = document.querySelector(`input[name="${prefix}OfferSourceType"][value="stok"]`);
  if (depoRadio) depoRadio.checked = true;
  if (stokRadio) stokRadio.checked = false;
  const expEl = document.getElementById(isAdminPrefix ? 'adminOfferExpiry' : 'offerExpiry');
  if (expEl) expEl.value = '';
  if (typeof window.toggleOfferSourceType === 'function') {
    window.toggleOfferSourceType(prefix);
  }

  // Admin başka eczane adına açma seçicisini ve Özel Eczane kota alanlarını sıfırla
  if (isAdminPrefix) {
    const creatorSel = document.getElementById('adminOfferCreatorSelect');
    if (creatorSel) creatorSel.value = '';
    if (typeof renderPharmacyChecklist === 'function' && Array.isArray(globalPharmaciesList) && globalPharmaciesList.length > 0) {
      renderPharmacyChecklist('.admin-pharmacy-checklist', 'admin-ph-cb', 'admin');
    }
  }
  const hedefEl = document.getElementById(isAdminPrefix ? 'adminOfferHedef' : 'offerHedef');
  if (hedefEl) hedefEl.value = '0';
  const ozelBox = document.getElementById(isAdminPrefix ? 'adminOfferOzelEczanelerBox' : 'offerOzelEczanelerBox');
  if (ozelBox) ozelBox.style.display = 'none';
  const searchPhEl = document.getElementById(isAdminPrefix ? 'adminOzelPhSearch' : 'phOzelPhSearch');
  if (searchPhEl) searchPhEl.value = '';
  const checklistRoot = isAdminPrefix ? '.admin-pharmacy-checklist' : '.ph-pharmacy-checklist';
  document.querySelectorAll(`${checklistRoot} .ph-quota-row`).forEach(row => {
    row.style.display = 'flex';
    row.classList.remove('is-selected');
    const cb = row.querySelector('input[type="checkbox"]');
    if (cb) cb.checked = false;
    const qInp = row.querySelector('.ph-quota-input');
    if (qInp) qInp.value = '';
  });
  if (typeof updateOfferQuotaSummary === 'function') {
    updateOfferQuotaSummary(isAdminPrefix ? 'admin' : 'ph', false);
  }

  // Teklif Notu, Bitiş Tarihi Switch ve Mesaj Kutusunu sıfırla
  const noteEl = document.getElementById(isAdminPrefix ? 'adminOfferNote' : 'offerNote');
  if (noteEl) noteEl.value = '';
  const hasEndEl = document.getElementById(isAdminPrefix ? 'adminOfferHasEndDate' : 'offerHasEndDate');
  if (hasEndEl) hasEndEl.checked = false;
  const endBox = document.getElementById(isAdminPrefix ? 'adminOfferEndDateBox' : 'offerEndDateBox');
  if (endBox) endBox.style.display = 'none';
  const endEl = document.getElementById(isAdminPrefix ? 'adminOfferEndDate' : 'offerEndDate');
  if (endEl) endEl.value = '';

  const msgEl = document.getElementById(isAdminPrefix ? 'adminNewOfferMsg' : 'newOfferMsg');
  if (msgEl) {
    msgEl.innerHTML = '';
    msgEl.style.display = 'none';
  }
};

// Tek Tıkla Seçilen Ürünü Temizleme ve Yeni Aramaya Hazır Hale Getirme
window.clearSelectedProduct = function(prefix = 'ph') {
  if (!window._offerFormResetSeq) window._offerFormResetSeq = { admin: 0, ph: 0 };
  window._offerFormResetSeq[prefix] = (window._offerFormResetSeq[prefix] || 0) + 1;

  const inputId = prefix === 'admin' ? 'adminOfferProduct' : 'offerProduct';
  const badgeId = prefix === 'admin' ? 'adminOfferProductBadge' : 'offerProductBadge';
  const clearBtnId = prefix === 'admin' ? 'adminOfferProductClearBtn' : 'offerProductClearBtn';
  const dropdownId = prefix === 'admin' ? 'adminOfferProductDropdown' : 'offerProductDropdown';
  const queryBoxId = prefix === 'admin' ? 'adminDepoQueryBox' : 'phDepoQueryBox';
  const depoPriceId = prefix === 'admin' ? 'adminOfferDepoPrice' : 'offerDepoPrice';
  const salePriceIntId = prefix === 'admin' ? 'adminOfferSalePriceInt' : 'offerSalePriceInt';
  const salePriceDecId = prefix === 'admin' ? 'adminOfferSalePriceDec' : 'offerSalePriceDec';
  const salePriceId = prefix === 'admin' ? 'adminOfferSalePrice' : 'offerSalePrice';
  const anaId = prefix === 'admin' ? 'adminOfferAlimSartiAna' : 'offerAlimSartiAna';
  const mfId = prefix === 'admin' ? 'adminOfferAlimSartiMf' : 'offerAlimSartiMf';

  const input = document.getElementById(inputId);
  const badge = document.getElementById(badgeId);
  const clearBtn = document.getElementById(clearBtnId);
  const dropdown = document.getElementById(dropdownId);
  const queryBox = document.getElementById(queryBoxId);

  if (input) {
    input.value = '';
    input.focus();
  }
  if (badge) {
    badge.innerHTML = '';
    badge.style.display = 'none';
  }
  if (clearBtn) {
    clearBtn.style.display = 'none';
  }
  if (dropdown) {
    dropdown.style.display = 'none';
  }
  if (queryBox) {
    queryBox.style.display = 'none';
  }

  // Fiyat ve barem alanlarını sıfırla
  const dPriceEl = document.getElementById(depoPriceId);
  if (dPriceEl) dPriceEl.value = '0';
  const sPriceInt = document.getElementById(salePriceIntId);
  if (sPriceInt) sPriceInt.value = '';
  const sPriceDec = document.getElementById(salePriceDecId);
  if (sPriceDec) sPriceDec.value = '';
  const sPrice = document.getElementById(salePriceId);
  if (sPrice) sPrice.value = '0';
  const anaEl = document.getElementById(anaId);
  if (anaEl) anaEl.value = '1';
  const mfEl = document.getElementById(mfId);
  if (mfEl) mfEl.value = '0';

  if (window.lastQueriedBarcode) window.lastQueriedBarcode[prefix] = '';
  if (window.lastDepoData) {
    window.lastDepoData[prefix] = null;
  }
  const cBox = document.getElementById(prefix === 'admin' ? 'adminOfferConflictBox' : 'phOfferConflictBox');
  if (cBox) cBox.style.display = 'none';
  const hBox = document.getElementById(prefix === 'admin' ? 'adminOfferHistoryBox' : 'phOfferHistoryBox');
  if (hBox) hBox.style.display = 'none';

  if (prefix === 'admin' && typeof calcAdminOffer === 'function') calcAdminOffer();
  if (prefix === 'ph' && typeof calcOffer === 'function') calcOffer();
}

// Sağdaki Ok Butonuna Basıldığında Listeyi Açma / Kapatma
window.toggleProductDropdown = async function(prefix = 'ph', event) {
  if (event && event.stopPropagation) event.stopPropagation();
  const inputId = prefix === 'admin' ? 'adminOfferProduct' : 'offerProduct';
  const dropdownId = prefix === 'admin' ? 'adminOfferProductDropdown' : 'offerProductDropdown';
  const input = document.getElementById(inputId);
  const dropdown = document.getElementById(dropdownId);

  if (!input || !dropdown) return;

  if (dropdown.style.display === 'block') {
    dropdown.style.display = 'none';
    return;
  }

  // Eğer açık değilse listeyi aç ve odakla
  input.focus();
  input.select();

  const query = input.value.trim();
  try {
    const res = await fetch(`/api/products/search?q=${encodeURIComponent(query)}&limit=15`);
    let list = [];
    if (res.ok) {
      const data = await res.json();
      list = data.results || [];
    }

    // Eğer o metinle eşleşme yoksa (veya zaten tam ürün seçilmişse), genel listeyi getir
    if (list.length === 0) {
      const fallbackRes = await fetch(`/api/products/search?q=&limit=15`);
      if (fallbackRes.ok) {
        const fallbackData = await fallbackRes.json();
        list = fallbackData.results || [];
      }
    }

    if (list.length === 0) {
      dropdown.innerHTML = '<div style="padding: 10px 14px; font-size: 13px; color: var(--text-muted);">Eşleşen ilaç bulunamadı.</div>';
      dropdown.style.display = 'block';
      return;
    }

    dropdown.innerHTML = list.map(item => `
      <div class="autocomplete-item" style="padding: 10px 14px; border-bottom: 1px solid var(--border); cursor: pointer; transition: background 0.15s;" data-barcode="${item.barcode}">
        <div style="font-weight: 700; font-size: 14px; color: var(--text);">${escapeHtml(item.name)}</div>
        <div style="font-size: 12px; color: var(--text-muted); display: flex; justify-content: space-between; margin-top: 3px;">
          <span>📦 Barkod: <strong style="color: #2563eb;">${item.barcode}</strong> | ${item.manufacturer || 'Firma Belirtilmemiş'}</span>
          <span style="font-weight: 700; color: #10b981;">${item.depoPrice.toFixed(2)} TL</span>
        </div>
      </div>
    `).join('');
    dropdown.style.display = 'block';

    const clearBtn = document.getElementById(inputId + 'ClearBtn');
    const badge = document.getElementById(prefix === 'admin' ? 'adminOfferProductBadge' : 'offerProductBadge');
    const depoPriceInput = document.getElementById(prefix === 'admin' ? 'adminOfferDepoPrice' : 'offerDepoPrice');

    dropdown.querySelectorAll('.autocomplete-item').forEach((el, idx) => {
      const item = list[idx];
      el.addEventListener('mouseenter', () => el.style.background = 'rgba(59, 130, 246, 0.08)');
      el.addEventListener('mouseleave', () => el.style.background = 'transparent');
      el.addEventListener('click', () => {
        input.value = item.name;
        if (clearBtn) clearBtn.style.display = 'inline-flex';
        if (depoPriceInput) {
          depoPriceInput.value = item.depoPrice.toFixed(2);
          depoPriceInput.dispatchEvent(new Event('input'));
        }
        if (badge) {
          badge.innerHTML = `✅ <strong>Barkod:</strong> ${item.barcode} | <strong>Firma:</strong> ${item.manufacturer || '-'} | <strong>Resmi Depocu:</strong> ${item.depoPrice.toFixed(2)} TL`;
          badge.style.display = 'block';
        }
        dropdown.style.display = 'none';

        if (prefix === 'admin') {
          if (typeof calcAdminOffer === 'function') calcAdminOffer();
          queryLiveDepoForOffer(item, 'admin');
          if (typeof fetchProductIntelligenceForOffer === 'function') fetchProductIntelligenceForOffer(item.name, 'admin');
        } else {
          if (typeof calcOffer === 'function') calcOffer();
          queryLiveDepoForOffer(item, 'ph');
          if (typeof fetchProductIntelligenceForOffer === 'function') fetchProductIntelligenceForOffer(item.name, 'ph');
        }
      });
    });

  } catch (err) {
    console.error('Dropdown açma hatası:', err);
  }
};

// ==================== ÖZEL ECZANE SEÇİCİ, KOTA & ADMİN ADINA AÇMA KONTROLÜ ====================
let globalPharmaciesList = [];

function populateAdminCreatorSelect() {
  const selectEl = document.getElementById('adminOfferCreatorSelect');
  if (!selectEl) return;
  const prevVal = selectEl.value || '';
  const rawMyPh = (currentUser && currentUser.pharmacyName)
    ? String(currentUser.pharmacyName).replace(/\s*\(Admin\)\s*/gi, '').trim()
    : 'Soğuksu Eczanesi';
  const myNorm = normPhNameClient(rawMyPh);

  const sortedPhs = [...(globalPharmaciesList || [])]
    .filter(p => p && p.name && normPhNameClient(p.name) !== myNorm)
    .sort((a, b) => String(a.name).localeCompare(String(b.name), 'tr-TR'));

  selectEl.innerHTML = `<option value="">${escapeHtml(rawMyPh)} (Kendi Adıma Aç)</option>` +
    sortedPhs.map(p => `<option value="${escapeHtml(p.name)}">${escapeHtml(p.name)}</option>`).join('');

  if (prevVal && sortedPhs.some(p => p.name === prevVal)) {
    selectEl.value = prevVal;
  }

  if (!selectEl.dataset.bound) {
    selectEl.dataset.bound = '1';
    selectEl.addEventListener('change', () => {
      renderPharmacyChecklist('.admin-pharmacy-checklist', 'admin-ph-cb', 'admin', true);
    });
  }
}

async function loadPharmaciesForOffers() {
  try {
    let res = await fetch('/api/pharmacies', { headers: authHeaders() });
    let data;
    if (res.ok) {
      data = await res.json();
      globalPharmaciesList = data.pharmacies || [];
    } else {
      res = await fetch('/data/eczanetakas_pharmacies.json');
      if (res.ok) {
        data = await res.json();
        globalPharmaciesList = Array.isArray(data) ? data : (data.pharmacies || []);
      }
    }

    populateAdminCreatorSelect();
    renderPharmacyChecklist('.admin-pharmacy-checklist', 'admin-ph-cb', 'admin', false);
    renderPharmacyChecklist('.ph-pharmacy-checklist', 'ph-ph-cb', 'ph', false);
  } catch (err) {
    console.error('Eczane listesi yüklenemedi:', err);
  }
}

function updateOfferQuotaSummary(prefix, syncQuantityInput = true) {
  const summaryEl = document.getElementById(prefix === 'admin' ? 'adminQuotaSummaryBar' : 'phQuotaSummaryBar');
  const qtyEl = document.getElementById(prefix === 'admin' ? 'adminOfferQuantity' : 'offerQuantity');
  const data = collectSpecialOfferTargets(prefix);

  if (summaryEl) {
    if (data.quotaSum > 0) {
      summaryEl.innerHTML = `<span>📊 Seçilen: <strong>${data.hedefEczaneler.length}</strong> Eczane • Dağıtılan Kota: <strong>${data.quotaSum}</strong> Kutu</span><span style="font-size:11px;font-weight:700;color:#047857;">✓ Adet otomatik eşitlendi</span>`;
    } else {
      summaryEl.innerHTML = `<span>📊 Seçilen: <strong>${data.hedefEczaneler.length}</strong> Eczane • Dağıtılan Kota: <strong>0</strong> Kutu</span>`;
    }
  }

  if (syncQuantityInput && qtyEl && data.quotaSum > 0) {
    qtyEl.value = String(data.quotaSum);
    qtyEl.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

function renderPharmacyChecklist(containerSelector, nameAttr, prefix = 'ph', preserveSelection = false) {
  const container = document.querySelector(containerSelector);
  if (!container) return;

  const prevState = {};
  if (preserveSelection) {
    container.querySelectorAll('.ph-quota-row').forEach(row => {
      const cb = row.querySelector('input[type="checkbox"]');
      const qInp = row.querySelector('.ph-quota-input');
      if (cb && cb.value) {
        prevState[cb.value] = {
          checked: cb.checked,
          quota: qInp ? qInp.value : ''
        };
      }
    });
  }

  let excludedPhNorm = normPhNameClient(currentUser && currentUser.pharmacyName ? currentUser.pharmacyName : '');
  if (prefix === 'admin') {
    const adminOverride = (document.getElementById('adminOfferCreatorSelect')?.value || '').trim();
    if (adminOverride) {
      excludedPhNorm = normPhNameClient(adminOverride);
    }
  }

  const sortedList = [...(globalPharmaciesList || [])]
    .filter(p => p && p.name && normPhNameClient(p.name) !== excludedPhNorm)
    .sort((a, b) => String(a.name).localeCompare(String(b.name), 'tr-TR'));

  container.innerHTML = sortedList.map(p => {
    const st = prevState[p.name] || { checked: false, quota: '' };
    const checkedAttr = st.checked ? ' checked' : '';
    const rowCls = st.checked ? 'ph-quota-row is-selected' : 'ph-quota-row';
    const searchNorm = normPhNameClient(p.name);
    return `
      <div class="${rowCls}" data-phsearch="${escapeHtml(searchNorm)}">
        <label class="ph-quota-label">
          <input type="checkbox" name="${nameAttr}" value="${escapeHtml(p.name)}" class="ph-checkbox-item"${checkedAttr}>
          <span class="ph-quota-name" title="${escapeHtml(p.name)}">${escapeHtml(p.name)}</span>
        </label>
        <input type="number" min="1" step="1" inputmode="numeric" placeholder="Adet" value="${escapeHtml(st.quota)}" class="ph-quota-input" data-pharmacy="${escapeHtml(p.name)}" title="${escapeHtml(p.name)} için ayrılacak kutu adedi">
      </div>
    `;
  }).join('');

  if (!container.dataset.boundQuota) {
    container.dataset.boundQuota = '1';
    container.addEventListener('input', (e) => {
      const qInp = e.target.closest('.ph-quota-input');
      if (!qInp) return;
      const row = qInp.closest('.ph-quota-row');
      const cb = row ? row.querySelector('input[type="checkbox"]') : null;
      const val = parseInt(qInp.value, 10) || 0;
      if (val > 0 && cb) {
        cb.checked = true;
        row.classList.add('is-selected');
      }
      updateOfferQuotaSummary(prefix, true);
    });

    container.addEventListener('change', (e) => {
      const cb = e.target.closest('input[type="checkbox"]');
      if (!cb) return;
      const row = cb.closest('.ph-quota-row');
      const qInp = row ? row.querySelector('.ph-quota-input') : null;
      if (cb.checked) {
        if (row) row.classList.add('is-selected');
      } else {
        if (row) row.classList.remove('is-selected');
        if (qInp) qInp.value = '';
      }
      updateOfferQuotaSummary(prefix, true);
    });
  }

  updateOfferQuotaSummary(prefix, preserveSelection);
}

function setupHedefToggle(selectId, boxId, selectAllBtnClass, clearAllBtnClass, checklistSelector, searchInputId, prefix) {
  const select = document.getElementById(selectId);
  const box = document.getElementById(boxId);
  if (!select || !box) return;
  if (select.dataset.boundHedef) return;
  select.dataset.boundHedef = '1';

  select.addEventListener('change', () => {
    box.style.display = select.value === '1' ? 'block' : 'none';
  });

  const selectAllBtn = document.querySelector(selectAllBtnClass);
  if (selectAllBtn) {
    selectAllBtn.addEventListener('click', () => {
      document.querySelectorAll(`${checklistSelector} .ph-quota-row`).forEach(row => {
        if (row.style.display === 'none') return;
        const cb = row.querySelector('input[type="checkbox"]');
        if (cb) cb.checked = true;
        row.classList.add('is-selected');
      });
      updateOfferQuotaSummary(prefix, false);
    });
  }

  const clearAllBtn = document.querySelector(clearAllBtnClass);
  if (clearAllBtn) {
    clearAllBtn.addEventListener('click', () => {
      document.querySelectorAll(`${checklistSelector} .ph-quota-row`).forEach(row => {
        const cb = row.querySelector('input[type="checkbox"]');
        const qInp = row.querySelector('.ph-quota-input');
        if (cb) cb.checked = false;
        if (qInp) qInp.value = '';
        row.classList.remove('is-selected');
      });
      updateOfferQuotaSummary(prefix, false);
    });
  }

  const searchInp = searchInputId ? document.getElementById(searchInputId) : null;
  if (searchInp) {
    searchInp.addEventListener('input', () => {
      const q = normPhNameClient(searchInp.value);
      document.querySelectorAll(`${checklistSelector} .ph-quota-row`).forEach(row => {
        const hay = row.getAttribute('data-phsearch') || '';
        row.style.display = (!q || hay.includes(q)) ? 'flex' : 'none';
      });
    });
  }
}

// Hedef Seçicileri Bağla
setupHedefToggle('adminOfferHedef', 'adminOfferOzelEczanelerBox', '.btn-check-all-admin', '.btn-clear-all-admin', '.admin-pharmacy-checklist', 'adminOzelPhSearch', 'admin');
setupHedefToggle('offerHedef', 'offerOzelEczanelerBox', '.btn-check-all-ph', '.btn-clear-all-ph', '.ph-pharmacy-checklist', 'phOzelPhSearch', 'ph');

// Eczane Listesini Çek
loadPharmaciesForOffers();

// Dinamik Fiyat Hesaplayıcılarını Başlat
const calcOffer = setupDynamicPricingCalculator('offerDepoPrice', 'offerAlimSartiAna', 'offerAlimSartiMf', 'offerKomisyonOrani', 'offerSalePrice', 'offerCalcBox', 'offerCalcDetails');
const calcAdminOffer = setupDynamicPricingCalculator('adminOfferDepoPrice', 'adminOfferAlimSartiAna', 'adminOfferAlimSartiMf', 'adminOfferKomisyonOrani', 'adminOfferSalePrice', 'adminOfferCalcBox', 'adminOfferCalcDetails');

// İlaç Arama Autocomplete'lerini Başlat (Canlı Depo ve Kampanya Sorgusuyla Birlikte)
setupProductAutocomplete('offerProduct', 'offerProductDropdown', 'offerProductBadge', 'offerDepoPrice', (item) => { 
  if (calcOffer) calcOffer(); 
  queryLiveDepoForOffer(item, 'ph');
  if (typeof fetchProductIntelligenceForOffer === 'function') fetchProductIntelligenceForOffer(item.name, 'ph');
});
setupProductAutocomplete('adminOfferProduct', 'adminOfferProductDropdown', 'adminOfferProductBadge', 'adminOfferDepoPrice', (item) => { 
  if (calcAdminOffer) calcAdminOffer(); 
  queryLiveDepoForOffer(item, 'admin');
  if (typeof fetchProductIntelligenceForOffer === 'function') fetchProductIntelligenceForOffer(item.name, 'admin');
});

// Başlangıç Kontrolü
checkSession();


// ==================== EVRENSEL TAB GEZİNTİSİ & DASHBOARD YÖNETİMİ ====================
window.toggleSidebarGroup = function(groupId) {
  const el = document.getElementById(groupId);
  if (el) {
    el.classList.toggle('open');
  }
};

window.toggleAdminOpsDropdown = function() {
  toggleSidebarGroup('adminOpsDropdown');
};

window.toggleAnalyticsDropdown = function(type) {
  const dropdown = document.getElementById(type === 'admin' ? 'adminAnalyticsDropdown' : 'phAnalyticsDropdown');
  if (!dropdown) return;
  const isAlreadyOpen = dropdown.classList.contains('open');
  dropdown.classList.toggle('open');
  if (!isAlreadyOpen) {
    if (type === 'admin') navigateToTab('products');
    else navigateToTab('karne');
  }
};

document.addEventListener('click', (e) => {
  const sub = e.target.closest('.submenu-link-btn');
  if (sub) {
    const tab = sub.dataset.tab || sub.dataset.phtab;
    if (tab) {
      const cleanKey = tab.replace('tab-', '').replace('ph-tab-', '');
      navigateToTab(cleanKey);
    }
  }
});

window.navigateToTab = function(key) {
  // Personel / Kargo Modu aktifse sadece Alımlarım ve Gönderimlerim sekmelerine izin ver
  if (window.isStaffModeActive && !['deliveries', 'gonderimler', 'my-purchases', 'alimlarim'].includes(key)) {
    key = 'deliveries';
  }
  const isAdmin = currentUser && currentUser.role === 'admin';

  // Teklif Oluştur ekranından çıkıldığında veya ekran tekrar açıldığında yarım kalan formu tamamen sıfırla
  const wasNewOfferOpen = !!(document.querySelector('#tab-new-offer.active') || document.querySelector('#ph-tab-new-offer.active'));
  const isGoingToNewOffer = (key === 'new-offer' || key === 'teklif-ekle');
  if ((wasNewOfferOpen || isGoingToNewOffer) && typeof window.resetNewOfferForm === 'function') {
    window.resetNewOfferForm(isAdmin ? 'admin' : 'ph', false);
  }

  // Sayfa bölünmesini önlemek için TÜM sekmeleri temizle
  document.querySelectorAll('.tab-content, .ph-tab-content').forEach(c => c.classList.remove('active'));
  document.querySelectorAll('.nav-link-btn, .submenu-link-btn, .ph-nav-link, .ph-sub-link').forEach(b => b.classList.remove('active'));

  if (isAdmin) {
    const tabMap = {
      'dashboard': 'tab-dashboard',
      'admin-settings': 'tab-admin-settings',
      'ayarlar': 'tab-admin-settings',
      'users': 'tab-users',
      'uyeler': 'tab-users',
      'admin-products': 'tab-admin-products',
      'urunler': 'tab-admin-products',
      'admin-logs': 'tab-admin-logs',
      'log-kayitlari': 'tab-admin-logs',
      'market': 'tab-market',
      'acilan-teklifler': 'tab-market',
      'join-offer': 'tab-join-offer',
      'new-offer': 'tab-new-offer',
      'teklif-ekle': 'tab-new-offer',
      'my-offers': 'tab-my-offers',
      'tekliflerim': 'tab-my-offers',
      'miad': 'tab-miad',
      'miad-destekleri': 'tab-miad',
      'my-purchases': 'tab-my-purchases',
      'alimlarim': 'tab-my-purchases',
      'deliveries': 'tab-deliveries',
      'gonderimler': 'tab-deliveries',
      'movements': 'tab-movements',
      'hesap-haraketleri': 'tab-movements',
      'my-balance': 'tab-my-balance',
      'bakiyem': 'tab-my-balance',
      'balances': 'tab-balances',
      'grup-bakiyesi': 'tab-balances',
      'profile': 'tab-profile',
      'profil': 'tab-profile',
      'depo-credentials': 'tab-depo-credentials',
      'depo-baglantilari': 'tab-depo-credentials',
      'password': 'tab-password',
      'sifre-degistir': 'tab-password',
      'analytics': 'tab-products',
      'turnover': 'tab-turnover',
      'savings': 'tab-savings',
      'trust': 'tab-trust',
      'leverage': 'tab-leverage',
      'grup-finansmani': 'tab-leverage',
      'products': 'tab-products',
      'procurement': 'tab-procurement',
      'ai': 'tab-ai',
      'scorecard': 'tab-scorecard'
    };
    const targetId = tabMap[key] || (document.getElementById('tab-' + key) ? 'tab-' + key : key);
    const targetEl = document.getElementById(targetId);
    if (targetEl) targetEl.classList.add('active');

    const navBtn = document.querySelector(`#adminSidebarNav .nav-link-btn[data-tab="${targetId}"]`) ||
                    document.querySelector(`#adminSidebarNav .submenu-link-btn[data-tab="${targetId}"]`);
    if (navBtn) navBtn.classList.add('active');

    // Admin İşlemleri grubu altındaysa menüyü açık tut
    const adminOpsKeys = ['admin-settings', 'ayarlar', 'users', 'uyeler', 'admin-products', 'urunler', 'admin-logs', 'log-kayitlari'];
    if (adminOpsKeys.includes(key)) {
      const opsDrop = document.getElementById('adminOpsDropdown');
      if (opsDrop) opsDrop.classList.add('open');
      const opsBtn = document.getElementById('btnAdminOpsToggle');
      if (opsBtn) opsBtn.classList.add('active');
    }

    // Profil grubu altındaysa açık tut
    if (key === 'profile' || key === 'depo-credentials' || key === 'depo-baglantilari' || key === 'password' || key === 'sifre-degistir' || key === 'external-credentials') {
      const profDrop = document.getElementById('adminProfileDropdown');
      if (profDrop) profDrop.classList.add('open');
      const profBtn = document.getElementById('btnAdminProfileToggle');
      if (profBtn) profBtn.classList.add('active');
    }
    if (key === 'external-credentials') {
      loadExternalCredentials();
      loadAdminExternalSummary();
    }

    const analyticsKeys = ['products', 'savings', 'scorecard', 'trust', 'leverage', 'grup-finansmani', 'ai', 'procurement', 'turnover', 'analytics'];
    const smartToolKeys = ['smart-demands', 'smart-watchlist', 'smart-advisor'];
    const isAnalyticsSub = analyticsKeys.includes(key) || targetId === 'tab-leverage';

    const adminDrop = document.getElementById('adminAnalyticsDropdown');
    if (isAnalyticsSub || smartToolKeys.includes(key)) {
      if (adminDrop) adminDrop.classList.add('open');
      document.querySelectorAll('#adminAnalyticsSubmenu .submenu-link-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.tab === targetId);
      });
      const btnToggle = document.getElementById('btnAdminAnalyticsToggle');
      if (btnToggle) btnToggle.classList.add('active');
    } else {
      document.querySelectorAll('#adminAnalyticsSubmenu .submenu-link-btn').forEach(b => b.classList.remove('active'));
      const btnToggle = document.getElementById('btnAdminAnalyticsToggle');
      if (btnToggle) btnToggle.classList.remove('active');
    }

    const periodBar = document.getElementById('periodFilterBar');
    if (isAnalyticsSub) {
      if (periodBar) periodBar.style.display = 'flex';
      if (currentAnalyticsData) {
        renderAnalytics(currentAnalyticsData);
      }
      fetchAnalytics(currentPeriod);
    } else {
      if (periodBar) periodBar.style.display = 'none';
    }

    if (key === 'smart-demands' && typeof loadSmartDemandsView === 'function') loadSmartDemandsView('admin');
    if (key === 'smart-watchlist' && typeof loadSmartWatchlistView === 'function') loadSmartWatchlistView('admin');
    if (key === 'smart-advisor' && typeof loadSmartAdvisorView === 'function') loadSmartAdvisorView('admin');

    if (key === 'market' || key === 'acilan-teklifler') fetchMarketOffers('', true);
    if (key === 'my-offers' || key === 'tekliflerim') fetchMyOffers();
    if (key === 'miad' || key === 'miad-destekleri') fetchMiadSupportOffers();
    if (key === 'my-purchases' || key === 'alimlarim') fetchMyPurchases();
    if (key === 'deliveries' || key === 'gonderimler') fetchMyDeliveries();
    if (key === 'movements' || key === 'hesap-haraketleri') fetchMovements();
    if (key === 'balances' || key === 'grup-bakiyesi') fetchLiveBalances();
    if (key === 'profile' || key === 'profil') populateProfileTab();
    if (key === 'depo-credentials' || key === 'depo-baglantilari') fetchUserDepoCredentials('admin');
    if (key === 'users' || key === 'uyeler') fetchAdminUsers();
    if (key === 'admin-settings' || key === 'ayarlar') fetchAdminSettings();
    if (key === 'admin-products' || key === 'urunler') fetchAdminProducts(1);
    if (key === 'admin-logs' || key === 'log-kayitlari') fetchAdminLogs(1);
    if (key === 'my-balance' || key === 'bakiyem') fetchMyBalance();
  } else {
    const sharedBiMap = {
      'products': 'tab-products',
      'savings': 'tab-savings',
      'ai': 'tab-ai',
      'leverage': 'tab-leverage',
      'grup-finansmani': 'tab-leverage'
    };
    const adminViewEl = document.getElementById('adminView');
    const phViewEl = document.getElementById('pharmacyPortalView');
    const periodBarEl = document.getElementById('periodFilterBar');

    if (sharedBiMap[key]) {
      const targetId = sharedBiMap[key];
      if (adminViewEl) adminViewEl.style.display = 'block';
      if (phViewEl) phViewEl.style.display = 'none';
      if (periodBarEl) periodBarEl.style.display = 'flex';

      const targetEl = document.getElementById(targetId);
      if (targetEl) targetEl.classList.add('active');

      const navBtn = document.querySelector(`.ph-sub-link[data-phtab="${targetId}"]`) ||
                      document.querySelector(`.ph-nav-link[data-phtab="${targetId}"]`);
      if (navBtn) navBtn.classList.add('active');

      const anDrop = document.getElementById('phAnalyticsDropdown');
      if (anDrop) anDrop.classList.add('open');
      const anBtn = document.getElementById('btnPhAnalyticsToggle');
      if (anBtn) anBtn.classList.add('active');

      if (currentAnalyticsData) renderAnalytics(currentAnalyticsData);
      fetchAnalytics(currentPeriod);
      closeMobileSidebar();
      return;
    }

    if (adminViewEl) adminViewEl.style.display = 'none';
    if (phViewEl) phViewEl.style.display = 'block';
    if (periodBarEl) periodBarEl.style.display = 'none';

    const phMap = {
      'dashboard': 'ph-tab-dashboard',
      'market': 'ph-tab-market',
      'join-offer': 'ph-tab-join-offer',
      'new-offer': 'ph-tab-new-offer',
      'my-offers': 'ph-tab-my-offers',
      'miad': 'ph-tab-miad',
      'my-purchases': 'ph-tab-my-purchases',
      'deliveries': 'ph-tab-deliveries',
      'movements': 'ph-tab-movements',
      'my-balance': 'ph-tab-my-balance',
      'bakiyem': 'ph-tab-my-balance',
      'karne': 'ph-tab-karne',
      'analytics': 'ph-tab-karne',
      'group-balances': 'ph-tab-group-balances',
      'balances': 'ph-tab-group-balances',
      'profile': 'ph-tab-profile',
      'depo-credentials': 'ph-tab-depo-credentials',
      'depo-baglantilari': 'ph-tab-depo-credentials',
      'external-credentials': 'ph-tab-external-credentials',
      'password': 'ph-tab-password',
      'sifre-degistir': 'ph-tab-password',
      'smart-demands': 'ph-tab-smart-demands',
      'smart-watchlist': 'ph-tab-smart-watchlist',
      'smart-advisor': 'ph-tab-smart-advisor'
    };
    const targetId = phMap[key] || key;
    const targetEl = document.getElementById(targetId);
    if (targetEl) targetEl.classList.add('active');

    const navBtn = document.querySelector(`.ph-nav-link[data-phtab="${targetId}"]`) ||
                    document.querySelector(`.ph-sub-link[data-phtab="${targetId}"]`);
    if (navBtn) navBtn.classList.add('active');

    if (['smart-demands', 'smart-watchlist', 'smart-advisor', 'karne', 'analytics'].includes(key)) {
      const anDrop = document.getElementById('phAnalyticsDropdown');
      if (anDrop) anDrop.classList.add('open');
      const anBtn = document.getElementById('btnPhAnalyticsToggle');
      if (anBtn) anBtn.classList.add('active');
    }

    if (key === 'profile' || key === 'depo-credentials' || key === 'depo-baglantilari' || key === 'password' || key === 'sifre-degistir' || key === 'external-credentials') {
      const profDrop = document.getElementById('phProfileDropdown');
      if (profDrop) profDrop.classList.add('open');
      const profBtn = document.getElementById('btnPhProfileToggle');
      if (profBtn) profBtn.classList.add('active');
    }

    if (key === 'market') fetchMarketOffers('', true);
    if (key === 'my-offers') fetchMyOffers();
    if (key === 'miad') fetchMiadSupportOffers();
    if (key === 'my-purchases') fetchMyPurchases();
    if (key === 'deliveries') fetchMyDeliveries();
    if (key === 'movements') fetchMovements();
    if (key === 'my-balance' || key === 'bakiyem') fetchMyBalance('ph');
    if (key === 'group-balances' || key === 'balances') fetchPharmacyBalances();
    if (key === 'karne' || key === 'analytics') fetchPharmacyDashboard();
    if (key === 'profile') populateProfileTab();
    if (key === 'depo-credentials' || key === 'depo-baglantilari') fetchUserDepoCredentials('ph');
    if (key === 'external-credentials') loadExternalCredentials();
    if (key === 'smart-demands' && typeof loadSmartDemandsView === 'function') loadSmartDemandsView('ph');
    if (key === 'smart-watchlist' && typeof loadSmartWatchlistView === 'function') loadSmartWatchlistView('ph');
    if (key === 'smart-advisor' && typeof loadSmartAdvisorView === 'function') loadSmartAdvisorView('ph');
  }

  syncMobileBottomNavState(key);
  closeMobileSidebar();
};

// ==================== MOBİL UYGULAMA DENEYİMİ (PWA & ALT NAVİGASYON) ====================
let deferredPwaInstallPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPwaInstallPrompt = e;
  updateMobilePwaBannerVisibility();
});

function isRunningStandaloneApp() {
  return Boolean(
    (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
    window.navigator.standalone === true
  );
}

function updateMobilePwaBannerVisibility() {
  const banner = document.getElementById('mobilePwaInstallBanner');
  if (!banner) return;
  const isSmallScreen = window.innerWidth <= 768;
  const dismissed = localStorage.getItem('eczane_pwa_banner_dismissed') === '1';
  if (currentUser && isSmallScreen && !isRunningStandaloneApp() && !dismissed) {
    banner.style.display = 'flex';
  } else {
    banner.style.display = 'none';
  }
}

function initMobileAppExperience() {
  const bottomNav = document.getElementById('mobileBottomAppNav');
  if (bottomNav) {
    bottomNav.classList.add('is-auth-ready');
  }
  updateMobilePwaBannerVisibility();
}

window.addEventListener('resize', () => {
  if (currentUser) updateMobilePwaBannerVisibility();
});

window.triggerMobileAppInstall = async function() {
  if (deferredPwaInstallPrompt) {
    try {
      deferredPwaInstallPrompt.prompt();
      const choice = await deferredPwaInstallPrompt.userChoice;
      if (choice && choice.outcome === 'accepted') {
        localStorage.setItem('eczane_pwa_banner_dismissed', '1');
      }
      deferredPwaInstallPrompt = null;
      updateMobilePwaBannerVisibility();
      return;
    } catch (e) {}
  }
  const guide = document.getElementById('iosInstallGuideModal');
  if (guide) guide.style.display = 'flex';
};

window.dismissMobileAppBanner = function() {
  localStorage.setItem('eczane_pwa_banner_dismissed', '1');
  updateMobilePwaBannerVisibility();
};

window.handleMobileBottomNav = function(target) {
  if (target === 'cargo') {
    const hasIncoming = (currentDeliveries?.incoming?.length || 0) > 0;
    const hasOutgoing = (currentDeliveries?.outgoing?.length || 0) > 0;
    if (!hasIncoming && hasOutgoing) {
      navigateToTab('deliveries');
    } else {
      navigateToTab('my-purchases');
    }
    return;
  }
  if (target === 'balance') {
    navigateToTab('my-balance');
    return;
  }
  navigateToTab(target);
};

function syncMobileBottomNavState(rawKey) {
  const bottomNav = document.getElementById('mobileBottomAppNav');
  const cargoSeg = document.getElementById('mobileCargoQuickSwitch');
  const k = String(rawKey || '').toLowerCase();

  let activeBottomKey = '';
  if (k === 'dashboard') activeBottomKey = 'dashboard';
  else if (k === 'market' || k === 'acilan-teklifler' || k === 'join-offer') activeBottomKey = 'market';
  else if (k === 'new-offer' || k === 'teklif-ekle') activeBottomKey = 'new-offer';
  else if (['my-purchases', 'alimlarim', 'deliveries', 'gonderimler', 'my-offers', 'tekliflerim'].includes(k)) activeBottomKey = 'cargo';
  else if (['my-balance', 'bakiyem', 'balances', 'grup-bakiyesi', 'movements', 'hesap-haraketleri'].includes(k)) activeBottomKey = 'balance';

  if (bottomNav) {
    bottomNav.querySelectorAll('.m-nav-item').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-mtab') === activeBottomKey);
    });
  }

  if (cargoSeg) {
    const isCargoFamily = ['my-purchases', 'alimlarim', 'deliveries', 'gonderimler', 'my-offers', 'tekliflerim'].includes(k);
    cargoSeg.classList.toggle('is-visible', isCargoFamily);
    const normSeg = (k === 'alimlarim' ? 'my-purchases' : (k === 'gonderimler' ? 'deliveries' : (k === 'tekliflerim' ? 'my-offers' : k)));
    cargoSeg.querySelectorAll('.mobile-cargo-seg-btn').forEach(b => {
      b.classList.toggle('active', b.getAttribute('data-mseg') === normSeg);
    });
  }

  if (window.innerWidth <= 768) {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}

// ==================== YENİ ADMİN İŞLEMLERİ (CANLI UYUMLU) ====================

// 1. GENEL AYARLAR
async function fetchAdminSettings() {
  try {
    const res = await fetch('/api/admin/settings', { headers: authHeaders() });
    if (!res.ok) return;
    const s = await res.json();
    if (document.getElementById('settingMiad')) document.getElementById('settingMiad').value = s.miad || 60;
    if (document.getElementById('settingAzamiAlim')) document.getElementById('settingAzamiAlim').value = s.azamialim || 75000;
    if (document.getElementById('settingAlimEngelle')) document.getElementById('settingAlimEngelle').checked = Boolean(s.alimengelle);
    if (document.getElementById('settingAzamiSatim')) document.getElementById('settingAzamiSatim').value = s.azamisatim || 75000;
    if (document.getElementById('settingSatimEngelle')) document.getElementById('settingSatimEngelle').checked = Boolean(s.satimengelle);
    if (document.getElementById('settingSmtpSunucu')) document.getElementById('settingSmtpSunucu').value = s.smtpsunucu || 'webmail.com';
    if (document.getElementById('settingSmtpUser')) document.getElementById('settingSmtpUser').value = s.smtpuser || 'user';
    if (document.getElementById('settingSmtpPass')) document.getElementById('settingSmtpPass').value = s.smtppass || '1234';
    if (document.getElementById('settingSmtpBaglanti')) document.getElementById('settingSmtpBaglanti').value = s.smtpbaglanti || '8800';
    if (document.getElementById('settingSmtpPort')) document.getElementById('settingSmtpPort').value = s.smtpport || '1';
  } catch (err) {
    console.error('Ayarlar yükleme hatası:', err);
  }
}

async function handleSaveSettings(e) {
  e.preventDefault();
  const btn = document.getElementById('btnSaveAdminSettings');
  if (btn) btn.disabled = true;
  try {
    const body = {
      miad: document.getElementById('settingMiad').value,
      azamialim: document.getElementById('settingAzamiAlim').value,
      alimengelle: document.getElementById('settingAlimEngelle').checked,
      azamisatim: document.getElementById('settingAzamiSatim').value,
      satimengelle: document.getElementById('settingSatimEngelle').checked,
      smtpsunucu: document.getElementById('settingSmtpSunucu').value,
      smtpuser: document.getElementById('settingSmtpUser').value,
      smtppass: document.getElementById('settingSmtpPass').value,
      smtpbaglanti: document.getElementById('settingSmtpBaglanti').value,
      smtpport: document.getElementById('settingSmtpPort').value
    };
    const res = await fetch('/api/admin/settings', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(body)
    });
    const d = await res.json();
    if (d.success) {
      alert('Ayarlar başarıyla güncellendi!');
    } else {
      alert('Hata: ' + (d.error || 'Ayarlar kaydedilemedi'));
    }
  } catch (err) {
    alert('Sunucu iletişim hatası: ' + err.message);
  } finally {
    if (btn) btn.disabled = false;
  }
}

// 2. ÜRÜNLER (KATALOG)
let currentAdminProductsPage = 1;
let currentAdminProductsSearch = '';
let searchAdminProductsTimer = null;

function debounceSearchAdminProducts() {
  clearTimeout(searchAdminProductsTimer);
  searchAdminProductsTimer = setTimeout(() => {
    const input = document.getElementById('adminProductsSearchInput');
    currentAdminProductsSearch = input ? input.value.trim() : '';
    fetchAdminProducts(1);
  }, 300);
}

async function fetchAdminProducts(page = 1) {
  currentAdminProductsPage = page;
  const tbody = document.getElementById('adminProductsTableBody');
  if (tbody) tbody.innerHTML = '<tr><td colspan="5" class="text-center py-4">Ürünler yükleniyor...</td></tr>';
  try {
    const url = `/api/admin/products?page=${page}&limit=20&q=${encodeURIComponent(currentAdminProductsSearch)}`;
    const res = await fetch(url, { headers: authHeaders() });
    if (!res.ok) return;
    const data = await res.json();
    
    const badge = document.getElementById('adminProductsTotalBadge');
    if (badge) badge.innerText = `${data.total.toLocaleString('tr-TR')} Ürün`;
    
    const pageInfo = document.getElementById('adminProductsPageInfo');
    if (pageInfo) pageInfo.innerText = `Sayfa ${data.page} / ${data.totalPages} (Toplam ${data.total.toLocaleString('tr-TR')} kayıt)`;

    const btnPrev = document.getElementById('btnAdminProdPrev');
    const btnNext = document.getElementById('btnAdminProdNext');
    if (btnPrev) btnPrev.disabled = data.page <= 1;
    if (btnNext) btnNext.disabled = data.page >= data.totalPages;

    if (!data.items || data.items.length === 0) {
      if (tbody) tbody.innerHTML = '<tr><td colspan="5" class="text-center py-4 text-muted">Aramanıza uygun ürün bulunamadı.</td></tr>';
      return;
    }

    if (tbody) {
      tbody.innerHTML = data.items.map(p => `
        <tr style="border-bottom: 1px solid #eff2f5;">
          <td style="padding: 14px 16px;">
            <div style="font-weight: 700; color: #181c32;">${escapeHtml(p.name)}</div>
            <div style="font-size: 11px; color: #a1a5b7;">${escapeHtml(p.manufacturer)}</div>
          </td>
          <td style="padding: 14px 16px;">
            <span class="badge badge-light-primary" style="padding: 5px 10px; font-weight: 600;">${escapeHtml(p.barcode)}</span>
          </td>
          <td style="padding: 14px 16px; text-align: right; font-weight: 700; color: #181c32;">
            ₺ ${Number(p.price).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </td>
          <td style="padding: 14px 16px; text-align: center; color: #7e8299; font-weight: 600; font-size: 12px;">
            ${escapeHtml(p.no)}
          </td>
          <td style="padding: 14px 16px; text-align: right;">
            <div style="display: inline-flex; gap: 6px;">
              <button class="btn btn-sm" onclick="alert('Ürün düzenleme yetkisi')" style="padding: 5px 10px; background: #f1faff; color: #009ef7; border: 1px solid #cbe9ff; border-radius: 6px; font-size: 11px; font-weight: 700; cursor: pointer;">Düzenle</button>
              <button class="btn btn-sm" onclick="alert('Ürün silme korumalıdır')" style="padding: 5px 10px; background: #fff5f8; color: #f1416c; border: 1px solid #fecdd3; border-radius: 6px; font-size: 11px; font-weight: 700; cursor: pointer;">Sil</button>
            </div>
          </td>
        </tr>
      `).join('');
    }
  } catch (err) {
    console.error('Ürünler yükleme hatası:', err);
  }
}

function changeAdminProductsPage(delta) {
  fetchAdminProducts(currentAdminProductsPage + delta);
}

function showAddProductModal() {
  alert('Yeni Ürün Ekleme: Ürün kataloğu Sağlık Bakanlığı ve ecza deposu resmi listesiyle (6.166 barkod) senkronizedir.');
}

// 3. LOG KAYITLARI
let currentAdminLogsPage = 1;
let currentAdminLogsSearch = '';
let searchAdminLogsTimer = null;

function debounceSearchAdminLogs() {
  clearTimeout(searchAdminLogsTimer);
  searchAdminLogsTimer = setTimeout(() => {
    const input = document.getElementById('adminLogsSearchInput');
    currentAdminLogsSearch = input ? input.value.trim() : '';
    fetchAdminLogs(1);
  }, 300);
}

async function fetchAdminLogs(page = 1) {
  currentAdminLogsPage = page;
  const tbody = document.getElementById('adminLogsTableBody');
  if (tbody) tbody.innerHTML = '<tr><td colspan="7" class="text-center py-4">Loglar yükleniyor...</td></tr>';
  try {
    const filterEl = document.getElementById('adminLogsActionFilter');
    const action = filterEl ? filterEl.value : '';
    const url = `/api/admin/logs?page=${page}&limit=25&q=${encodeURIComponent(currentAdminLogsSearch)}&action=${encodeURIComponent(action)}`;
    const res = await fetch(url, { headers: authHeaders() });
    if (!res.ok) return;
    const data = await res.json();

    const badge = document.getElementById('adminLogsTotalBadge');
    if (badge) badge.innerText = `${data.total.toLocaleString('tr-TR')} Canlı Kayıt`;

    const pageInfo = document.getElementById('adminLogsPageInfo');
    if (pageInfo) pageInfo.innerText = `Sayfa ${data.page} / ${data.totalPages} (Toplam ${data.total.toLocaleString('tr-TR')} log)`;

    const btnPrev = document.getElementById('btnAdminLogPrev');
    const btnNext = document.getElementById('btnAdminLogNext');
    if (btnPrev) btnPrev.disabled = data.page <= 1;
    if (btnNext) btnNext.disabled = data.page >= data.totalPages;

    if (!data.items || data.items.length === 0) {
      if (tbody) tbody.innerHTML = '<tr><td colspan="7" class="text-center py-4 text-muted">Kayıt bulunamadı.</td></tr>';
      return;
    }

    if (tbody) {
      tbody.innerHTML = data.items.map(l => {
        let actionBadge = `<span class="badge" style="background: #f1faff; color: #009ef7; font-weight: 700; padding: 4px 8px; border-radius: 4px; font-size: 11px;">${escapeHtml(l.yapilanIslem)}</span>`;
        if (l.yapilanIslem && l.yapilanIslem.includes('Katıldı')) {
          actionBadge = `<span class="badge" style="background: #e8fff3; color: #50cd89; font-weight: 700; padding: 4px 8px; border-radius: 4px; font-size: 11px;">Teklife Katıldı</span>`;
        } else if (l.yapilanIslem && l.yapilanIslem.includes('Onay')) {
          actionBadge = `<span class="badge" style="background: #fff8dd; color: #f59e0b; font-weight: 700; padding: 4px 8px; border-radius: 4px; font-size: 11px;">Onaylandı</span>`;
        }
        return `
          <tr style="border-bottom: 1px solid #eff2f5;">
            <td style="padding: 12px 16px; font-weight: 700; color: #181c32;">${escapeHtml(l.islemYapan)}</td>
            <td style="padding: 12px 16px;">${actionBadge}</td>
            <td style="padding: 12px 16px; text-align: center; font-weight: 600; color: #7e8299;">#${escapeHtml(l.teklifNo)}</td>
            <td style="padding: 12px 16px; font-weight: 600; color: #3f4254;">${escapeHtml(l.urunAdi)}</td>
            <td style="padding: 12px 16px; text-align: center; font-weight: 700; color: #181c32;">${escapeHtml(l.adet)}</td>
            <td style="padding: 12px 16px; color: #5e6278;">${escapeHtml(l.muhatap)}</td>
            <td style="padding: 12px 16px; text-align: right; color: #a1a5b7; font-size: 12px; font-weight: 500;">${escapeHtml(l.islemTarihi)}</td>
          </tr>
        `;
      }).join('');
    }
  } catch (err) {
    console.error('Log yükleme hatası:', err);
  }
}

function changeAdminLogsPage(delta) {
  fetchAdminLogs(currentAdminLogsPage + delta);
}

// 4. BAKİYE DETAYIM
async function fetchMyBalance(prefix = '') {
  try {
    const res = await fetch('/api/pharmacy/balance-detail', { headers: authHeaders() });
    if (!res.ok) return;
    const b = await res.json();
    const tbodyId = prefix === 'ph' ? 'phMyBalanceTableBody' : 'myBalanceTableBody';
    const tbody = document.getElementById(tbodyId);
    if (tbody) {
      tbody.innerHTML = `
        <tr style="border-bottom: 1px solid #eff2f5;">
          <td style="padding: 16px; font-weight: 700; color: #181c32;">${escapeHtml(b.pharmacy)}</td>
          <td style="padding: 16px; text-align: center;"><span class="badge badge-light-primary" style="padding: 5px 10px; font-weight: 600;">${escapeHtml(b.gln)}</span></td>
          <td style="padding: 16px; text-align: right; font-weight: 600; color: #50cd89;">₺ ${Number(b.gonderilen).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
          <td style="padding: 16px; text-align: right; font-weight: 600; color: #009ef7;">₺ ${Number(b.alinan).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
          <td style="padding: 16px; text-align: right; font-weight: 700; color: #f1416c;">₺ ${Number(b.kalanBakiye).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
          <td style="padding: 16px; text-align: right; font-weight: 800; color: #50cd89; font-size: 15px;">₺ ${Number(b.toplamBakiye).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
        </tr>
      `;
    }
  } catch (err) {
    console.error('Bakiye detayı yükleme hatası:', err);
  }
}

// 5. ŞİFRE DEĞİŞTİR
async function handleChangePasswordSubmit(e, prefix = '') {
  e.preventDefault();
  const newPass = document.getElementById(prefix === 'ph' ? 'phChangePassNew' : 'changePassNew').value;
  const confPass = document.getElementById(prefix === 'ph' ? 'phChangePassConfirm' : 'changePassConfirm').value;
  const errDiv = document.getElementById(prefix === 'ph' ? 'phChangePassError' : 'changePassError');
  const succDiv = document.getElementById(prefix === 'ph' ? 'phChangePassSuccess' : 'changePassSuccess');

  if (errDiv) errDiv.style.display = 'none';
  if (succDiv) succDiv.style.display = 'none';

  if (!newPass || newPass.length < 4) {
    if (errDiv) { errDiv.innerText = 'Şifre en az 4 karakter olmalıdır.'; errDiv.style.display = 'block'; }
    return;
  }
  if (newPass !== confPass) {
    if (errDiv) { errDiv.innerText = 'Şifreler eşleşmiyor!'; errDiv.style.display = 'block'; }
    return;
  }

  try {
    const res = await fetch('/api/auth/change-password', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ newPassword: newPass })
    });
    const d = await res.json();
    if (d.success) {
      if (succDiv) { succDiv.innerText = d.message || 'Şifre başarıyla güncellendi!'; succDiv.style.display = 'block'; }
    } else {
      if (errDiv) { errDiv.innerText = d.error || 'Şifre değiştirilemedi.'; errDiv.style.display = 'block'; }
    }
  } catch (err) {
    if (errDiv) { errDiv.innerText = 'Sunucu hatası: ' + err.message; errDiv.style.display = 'block'; }
  }
}

// ==================== DASHBOARD SAYILARI VE İSTATİSTİKLERİ ====================
function updateDashboardStats() {
  if (!currentUser) return;
  const rawName = currentUser.pharmacyName || '';
  const myName = rawName.replace(/\s*\(Admin\)\s*/i, '').trim().toLowerCase();
  const isAdmin = currentUser.role === 'admin';

  // 1. Eklediğim Teklifler Sayısı (Yardımcı Adminler yalnızca kendi eczanesini görür)
  const isSoguksuSuper = Boolean(currentUser.isSuperAdmin || currentUser.adminTier === 'super_admin');
  const myOffers = (currentMarketOffers || []).filter(o => {
    const creator = (o.creatorPharmacy || '').replace(/\s*\(Admin\)\s*/i, '').trim().toLowerCase();
    if (isSoguksuSuper) {
      return creator === myName || creator.includes('soğuksu') || creator.includes('soguksu');
    }
    return creator === myName;
  });
  const adminMyOfferEl = document.getElementById('adminDashMyOfferCount');
  const phMyOfferEl = document.getElementById('phDashMyOfferCount');
  if (adminMyOfferEl) adminMyOfferEl.innerText = myOffers.length;
  if (phMyOfferEl) phMyOfferEl.innerText = myOffers.length;

  // 2. Alımlarım (Onay Bekleyenler)
  let incomingCount = (currentDeliveries && currentDeliveries.incoming && currentDeliveries.incoming.length > 0)
    ? currentDeliveries.incoming.length
    : (myPurchasesCache ? myPurchasesCache.filter(p => p.durum !== 'Tamamlandı' && !String(p.durum).includes('İptal')).length : 0);

  const adminAlimEl = document.getElementById('adminDashAlimCount');
  const phAlimEl = document.getElementById('phDashAlimCount');
  if (adminAlimEl) adminAlimEl.innerText = incomingCount;
  if (phAlimEl) phAlimEl.innerText = incomingCount;

  const sideAdminAlimBadge = document.getElementById('sidebarAdminAlimBadge');
  const sidePhAlimBadge = document.getElementById('sidebarPhAlimBadge');
  if (sideAdminAlimBadge) {
    sideAdminAlimBadge.innerText = incomingCount;
    sideAdminAlimBadge.style.display = incomingCount > 0 ? 'inline-block' : 'none';
  }
  if (sidePhAlimBadge) {
    sidePhAlimBadge.innerText = incomingCount;
    sidePhAlimBadge.style.display = incomingCount > 0 ? 'inline-block' : 'none';
  }

  // 3. Gönderimlerim (Yolda Olanlar)
  let outgoingCount = (currentDeliveries && currentDeliveries.outgoing && currentDeliveries.outgoing.length > 0)
    ? currentDeliveries.outgoing.length
    : (myDeliveriesCache ? myDeliveriesCache.filter(s => s.durum !== 'Tamamlandı' && !String(s.durum).includes('İptal')).length : 0);

  const adminGonderimEl = document.getElementById('adminDashGonderimCount');
  const phGonderimEl = document.getElementById('phDashGonderimCount');
  if (adminGonderimEl) adminGonderimEl.innerText = outgoingCount;
  if (phGonderimEl) phGonderimEl.innerText = outgoingCount;

  const sideAdminGonderimBadge = document.getElementById('sidebarAdminGonderimBadge');
  const sidePhGonderimBadge = document.getElementById('sidebarPhGonderimBadge');
  if (sideAdminGonderimBadge) {
    sideAdminGonderimBadge.innerText = outgoingCount;
    sideAdminGonderimBadge.style.display = outgoingCount > 0 ? 'inline-block' : 'none';
  }
  if (sidePhGonderimBadge) {
    sidePhGonderimBadge.innerText = outgoingCount;
    sidePhGonderimBadge.style.display = outgoingCount > 0 ? 'inline-block' : 'none';
  }
  const mCargoBadge = document.getElementById('mobileBottomCargoBadge');
  if (mCargoBadge) {
    const totalPendingCargo = (incomingCount || 0) + (outgoingCount || 0);
    mCargoBadge.innerText = totalPendingCargo > 99 ? '99+' : String(totalPendingCargo);
    mCargoBadge.style.display = totalPendingCargo > 0 ? 'inline-flex' : 'none';
  }
}

// ==================== AÇTIĞIM TEKLİFLERİ LİSTELE (renderMyOffers) ====================
let currentRedirectOffer = null;
let myOffersCache = null;

async function fetchMyOffers(force = false) {
  if (myOffersCache && !force) {
    renderMyOffers();
    return;
  }
  try {
    const res = await fetch('/api/pharmacy/my-offers', { headers: authHeaders() });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.offers)) {
        myOffersCache = data.offers;
        renderMyOffers();
        return;
      }
    }
  } catch (err) {
    console.error('Açtığım teklifler yüklenemedi:', err);
  }
  renderMyOffers();
}

function renderMyOffers(filterQuery = '') {
  if (!currentUser) return;
  const cleanMyName = (currentUser.pharmacyName || '').replace(/\s*\(Admin\)\s*/i, '').toLowerCase().trim();
  const isAdmin = currentUser.role === 'admin';

  // Güncel pazar yeri tekliflerini (anlık kalan/rez değerleri) öncelikli olarak myOffersCache ile birleştir
  const combined = [];
  const seenIds = new Set();
  
  [...(currentMarketOffers || []), ...(myOffersCache || [])].forEach(o => {
    if (o && o.id && !seenIds.has(String(o.id))) {
      seenIds.add(String(o.id));
      combined.push(o);
    }
  });

  const isSoguksuSuper = Boolean(currentUser.isSuperAdmin || currentUser.adminTier === 'super_admin');
  let myOffers = combined.filter(o => {
    const creator = (o.creatorPharmacy || '').replace(/\s*\(Admin\)\s*/i, '').toLowerCase().trim();
    if (isSoguksuSuper) {
      return creator === cleanMyName || creator.includes('soğuksu') || creator.includes('soguksu') || !o.creatorPharmacy;
    }
    return creator === cleanMyName;
  });

  if (filterQuery) {
    const q = filterQuery.toLowerCase().trim();
    myOffers = myOffers.filter(o => 
      (o.product || '').toLowerCase().includes(q) ||
      String(o.id).includes(q)
    );
  }

  const renderRows = (list, isOpenSection = false) => {
    if (!list || list.length === 0) {
      const emptyMsg = isOpenSection ? 'Açık / aktif durumda teklifiniz bulunmamaktadır.' : 'Kapanan veya sonlandırılmış teklif kaydı bulunamadı.';
      return `<tr><td colspan="14" class="text-center py-4" style="color: #7e8299;">${emptyMsg}</td></tr>`;
    }

    return list.map(o => {
      const isPasif = (o.durum === 'PASİF' || (o.kalan === 0 && o.durum !== 'AKTİF'));
      const durumBadge = isPasif
        ? '<span style="background: #f1416c; color: #ffffff; font-weight: 700; font-size: 10px; padding: 3px 8px; border-radius: 4px; display: inline-block;">PASİF</span>'
        : '<span style="background: #50cd89; color: #ffffff; font-weight: 700; font-size: 10px; padding: 3px 8px; border-radius: 4px; display: inline-block;">AKTİF</span>';

      const acilanVal = o.acilan != null ? o.acilan : 0;
      const rezVal = o.rez != null ? o.rez : 0;
      const gondVal = o.gond != null ? o.gond : 0;
      const tamVal = o.tam != null ? o.tam : 0;
      const iptalVal = o.iptal != null ? o.iptal : 0;
      const kalanVal = o.kalan != null ? o.kalan : 0;

      // Kural kontrolü: Bu teklife başka bir eczane katıldı mı?
      const hasParticipants = Boolean(
        rezVal > 0 || 
        tamVal > 0 || 
        gondVal > 0 || 
        (acilanVal > o.kalan)
      );

      // Miad gün hesabı
      let daysHtml = '';
      if (o.expiry) {
        const exp = new Date(o.expiry);
        const now = new Date();
        if (!isNaN(exp.getTime())) {
          const days = Math.ceil((exp - now) / (1000 * 60 * 60 * 24));
          if (days > 0) {
            daysHtml = `<div style="font-size: 11px; color: #009ef7; font-weight: 600; margin-top: 2px;">${days} Gün</div>`;
          }
        }
      }

      const depoStr = Number(o.depoPrice || 0).toFixed(2);
      const saleStr = Number(o.salePrice || 0).toFixed(2);
      const hasSupportBadge = (Number(o.ekDestekTl) > 0) || String(o.discountRule || '').includes('Firma Desteği');
    const baremRuleStr = o.discountRule
      ? `<div style="font-size: 11px; color: ${hasSupportBadge ? '#0369a1' : '#7e8299'}; font-weight: ${hasSupportBadge ? '700' : '400'}; margin-top: 2px;">${escapeHtml(o.discountRule)}</div>`
      : '';

      const ozelBadge = (o.hedef === 1) ? '<div style="font-size: 11px; color: #e11d48; margin-top: 2px;">🎯 Özel Teklif</div>' : '';
      const scaleBadge = o.isProportionallyScaled ? '<span class="badge" style="background: #e0f2fe; color: #0284c7; font-size: 10px; padding: 2px 6px; border-radius: 4px; margin-left: 4px;">⚡ Orantılandı</span>' : '';
      const diffBadge = o.baremDiffSettled ? '<span class="badge" style="background: #ede9fe; color: #7c3aed; font-size: 10px; padding: 2px 6px; border-radius: 4px; margin-left: 4px;">⚖️ Fark Yansıtıldı</span>' : '';

      const dispatchBtnHtml = hasParticipants
        ? `<button type="button" onclick="openDepotDispatchModal('${o.id}')" class="btn btn-sm" style="background: #ccfbf1; color: #0f766e; border: 1px solid #5eead4; font-weight: 800; font-size: 11px; padding: 4px 8px; border-radius: 5px; cursor: pointer;" title="Fiyat ve MF bilgileri gizlenmiş sade Depo Sevk / Taşıma Listesini aç">🚚 Depo Sevk</button>`
        : '';

      let islemColHtml = '';
      if (isOpenSection) {
        const canScale = rezVal > 0 && kalanVal > 0;
        const canSettleDiff = (rezVal > 0 || gondVal > 0) && !o.baremDiffSettled;

        islemColHtml = `
          <div style="display: inline-flex; gap: 4px; align-items: center; justify-content: center; flex-wrap: wrap;">
            ${dispatchBtnHtml}
            ${canScale ? `<button type="button" onclick="openScaleProportionallyModal('${o.id}', '${escapeHtml(o.product)}', ${rezVal}, ${kalanVal}, ${o.targetQuantity || acilanVal || (rezVal + kalanVal)})" class="btn btn-sm" style="background: #e0f2fe; color: #0284c7; border: 1px solid #bae6fd; font-weight: 700; font-size: 11px; padding: 4px 6px; border-radius: 5px; cursor: pointer;" title="Talepleri hedeflenen kutu adedine orantısal olarak tamamla">⚡ Orantıla</button>` : ''}
            ${canSettleDiff ? `<button type="button" onclick="openSettleBaremDiffModal('${o.id}', '${escapeHtml(o.product)}', ${rezVal + gondVal})" class="btn btn-sm" style="background: #ede9fe; color: #7c3aed; border: 1px solid #ddd6fe; font-weight: 700; font-size: 11px; padding: 4px 6px; border-radius: 5px; cursor: pointer;" title="Kota dolmadıysa kutu başı MF barem farkını alıcılara resmi olarak yansıt">⚖️ Barem Farkı</button>` : ''}
            <button type="button" onclick="handleTerminateOffer('${o.id}')" class="btn btn-sm" style="background: #fff5f8; color: #f1416c; border: 1px solid #fecdd3; font-weight: 600; font-size: 11px; padding: 4px 6px; border-radius: 5px; cursor: pointer;" title="Teklifi Sonlandır">Sonlandır</button>
            <button type="button" onclick="handleRedirectClick('${o.id}', ${hasParticipants})" class="btn btn-sm" style="background: #f1faff; color: #009ef7; border: 1px solid #b5e4fc; font-weight: 600; font-size: 11px; padding: 4px 6px; border-radius: 5px; ${hasParticipants ? 'cursor: not-allowed; opacity: 0.6;' : 'cursor: pointer;'}" title="${hasParticipants ? 'Bu teklife katılım yapıldığı için yönlendirilemez' : 'Teklifi başka eczaneye yönlendir'}">Yönlendir</button>
          </div>
        `;
      } else {
        islemColHtml = `
          <div style="display: inline-flex; gap: 6px; align-items: center; justify-content: center; flex-wrap: wrap;">
            ${dispatchBtnHtml}
            <span style="color: #a1a5b7; font-size: 11px; font-weight: 600;">Sonlandırıldı</span>
          </div>
        `;
      }

      return `
        <tr class="m-card-row" style="border-bottom: 1px solid #eff2f5;">
          <td class="m-col-id" data-label="No" style="padding: 12px 10px; vertical-align: middle;">
            <strong style="color: #64748b; font-size: 13px;">#${escapeHtml(o.id)}</strong>
          </td>
          <td class="m-col-title" data-label="Ürün" style="padding: 12px 10px; vertical-align: middle;">
            <div style="font-weight: 600; color: #181c32; font-size: 13px;">
              ${escapeHtml(o.product)}
              ${scaleBadge}
              ${diffBadge}
            </div>
            ${ozelBadge}
          </td>
          <td class="m-col-status" data-label="Durum" style="text-align: center; padding: 12px 8px; vertical-align: middle;">
            ${durumBadge}
          </td>
          <td data-label="Açılan" style="text-align: center; color: #3f4254; font-size: 13px; font-weight: 500; padding: 12px 8px; vertical-align: middle;">
            ${acilanVal}
          </td>
          <td data-label="Rezerve" style="text-align: center; color: #3f4254; font-size: 13px; font-weight: 500; padding: 12px 8px; vertical-align: middle;">
            ${rezVal}
          </td>
          <td data-label="Gönd." style="text-align: center; color: #3f4254; font-size: 13px; font-weight: 500; padding: 12px 8px; vertical-align: middle;">
            ${gondVal}
          </td>
          <td data-label="Tamam" style="text-align: center; color: #3f4254; font-size: 13px; font-weight: 500; padding: 12px 8px; vertical-align: middle;">
            ${tamVal}
          </td>
          <td data-label="İptal" style="text-align: center; color: #3f4254; font-size: 13px; font-weight: 500; padding: 12px 8px; vertical-align: middle;">
            ${iptalVal}
          </td>
          <td class="m-col-kalan" data-label="Kalan" style="text-align: center; color: #3f4254; font-size: 13px; font-weight: 600; padding: 12px 8px; vertical-align: middle;">
            ${o.kalan}
          </td>
          <td class="m-col-expiry" data-label="Miad" style="text-align: center; padding: 12px 10px; vertical-align: middle;">
            <div style="font-size: 12px; color: #3f4254; font-weight: 500;">${escapeHtml(o.expiry)}</div>
            ${daysHtml}
          </td>
          <td class="m-col-depo" data-label="Depo Fiyatı" style="text-align: right; color: #7e8299; font-size: 13px; padding: 12px 10px; vertical-align: middle;">
            ₺ ${depoStr}
          </td>
          <td class="m-col-sale" data-label="Satış Fiyatı" style="text-align: right; padding: 12px 10px; vertical-align: middle;">
            <div style="color: #181c32; font-weight: 600; font-size: 13px;">₺ ${saleStr}</div>
            ${baremRuleStr}
          </td>
          <td class="m-col-date" data-label="Tarih" style="text-align: center; color: #7e8299; font-size: 12px; padding: 12px 10px; vertical-align: middle;">
            ${escapeHtml(o.date || '-')}
          </td>
          <td class="m-col-action" data-label="İşlem" style="text-align: center; padding: 12px 10px; vertical-align: middle;">
            ${islemColHtml}
          </td>
        </tr>
      `;
    }).join('');
  };

  const activeOffers = myOffers.filter(o => !(o.durum === 'PASİF' || (o.kalan === 0 && o.durum !== 'AKTİF')));
  const closedOffers = myOffers.filter(o => (o.durum === 'PASİF' || (o.kalan === 0 && o.durum !== 'AKTİF')));

  const activeRowsHtml = renderRows(activeOffers, true);
  const closedRowsHtml = renderRows(closedOffers, false);

  // 1. Açık Teklifler & 2. Kapanan Teklifler (Sadece aktif rolün tablosunu çiz, gizli DOM şişmesini önle)
  const adminActiveTbody = document.getElementById('adminMyOffersActiveTableBody');
  const phActiveTbody = document.getElementById('phMyOffersActiveTableBody');
  const adminClosedTbody = document.getElementById('adminMyOffersClosedTableBody');
  const phClosedTbody = document.getElementById('phMyOffersClosedTableBody');
  const adminTbody = document.getElementById('adminMyOffersTableBody');
  const phTbody = document.getElementById('phMyOffersTableBody');

  if (isAdmin) {
    if (phActiveTbody) phActiveTbody.innerHTML = '';
    if (phClosedTbody) phClosedTbody.innerHTML = '';
    if (phTbody) phTbody.innerHTML = '';
    if (adminActiveTbody) {
      if (adminActiveTbody.closest('table')) adminActiveTbody.closest('table').classList.add('m-card-table', 'm-myoffers-table');
      adminActiveTbody.innerHTML = activeRowsHtml;
    }
    if (adminClosedTbody) adminClosedTbody.innerHTML = closedRowsHtml;
    if (adminTbody) adminTbody.innerHTML = renderRows(myOffers, true);
  } else {
    if (adminActiveTbody) adminActiveTbody.innerHTML = '';
    if (adminClosedTbody) adminClosedTbody.innerHTML = '';
    if (adminTbody) adminTbody.innerHTML = '';
    if (phActiveTbody) {
      if (phActiveTbody.closest('table')) phActiveTbody.closest('table').classList.add('m-card-table', 'm-myoffers-table');
      phActiveTbody.innerHTML = activeRowsHtml;
    }
    if (phClosedTbody) phClosedTbody.innerHTML = closedRowsHtml;
    if (phTbody) phTbody.innerHTML = renderRows(myOffers, true);
  }

  // Açık Teklif Rozetleri
  const adminBadge = document.getElementById('adminActiveOffersCountBadge');
  const phBadge = document.getElementById('phActiveOffersCountBadge');
  if (adminBadge) adminBadge.innerText = `${activeOffers.length} Açık Teklif`;
  if (phBadge) phBadge.innerText = `${activeOffers.length} Açık Teklif`;

  // Sonlandırma dropdownlarını doldur
  populateTerminateOfferDropdowns(activeOffers);
}

function populateTerminateOfferDropdowns(activeOffers) {
  const adminSelect = document.getElementById('adminTerminateOfferSelect');
  const phSelect = document.getElementById('phTerminateOfferSelect');
  const optionsHtml = '<option value="">Açık teklif seçiniz...</option>' + 
    (activeOffers || []).map(o => `<option value="${o.id}">#${o.id} - ${escapeHtml(o.product)} (Kalan: ${o.kalan} Kutu, Satış: ${o.salePrice} TL)</option>`).join('');

  if (adminSelect) adminSelect.innerHTML = optionsHtml;
  if (phSelect) phSelect.innerHTML = optionsHtml;
}

window.handleTerminateSelectedOffer = async function(role) {
  const selectId = role === 'admin' ? 'adminTerminateOfferSelect' : 'phTerminateOfferSelect';
  const selectEl = document.getElementById(selectId);
  const offerId = selectEl ? selectEl.value : '';
  if (!offerId) {
    alert('Lütfen sonlandırmak istediğiniz açık teklifi seçiniz.');
    return;
  }
  await handleTerminateOffer(offerId);
};

// ==================== AÇTIĞIM TEKLİFLER İŞLEMLERİ (SONLANDIR / YÖNLENDİR) ====================
window.toggleOfferActionMenu = function(e, btn) {
  if (e) e.stopPropagation();
  const menu = btn.parentElement ? btn.parentElement.querySelector('.offer-action-dropdown') : null;
  if (!menu) return;
  const isAlreadyOpen = menu.style.display === 'flex';

  window.closeAllOfferActionMenus();

  if (!isAlreadyOpen) {
    menu.style.display = 'flex';
  }
};

window.closeAllOfferActionMenus = function() {
  document.querySelectorAll('.offer-action-dropdown').forEach(el => {
    el.style.display = 'none';
  });
};

document.addEventListener('click', (e) => {
  if (!e.target.closest('.btn-offer-action') && !e.target.closest('.offer-action-dropdown')) {
    window.closeAllOfferActionMenus();
  }
  if (!e.target.closest('#redirectDropdownWrapper')) {
    const dropMenu = document.getElementById('redirectPhDropdownMenu');
    if (dropMenu) dropMenu.style.display = 'none';
  }
});

window.handleTerminateOffer = async function(offerId) {
  window.closeAllOfferActionMenus();
  if (!confirm(`Teklif #${offerId} sonlandırılsın mı?\n\nBu işlem teklifi PASİF duruma alacak ve kalan stok adedini sıfırlayacaktır.`)) {
    return;
  }
  try {
    const res = await fetch('/api/market/offers/terminate', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ offerId })
    });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || 'Teklif sonlandırılamadı');

    alert(`Teklif #${offerId} başarıyla sonlandırıldı.`);
    await fetchMarketOffers('', true);
  } catch (err) {
    alert('Hata: ' + err.message);
  }
};

window.handleRedirectClick = function(offerId, hasParticipants) {
  window.closeAllOfferActionMenus();
  if (hasParticipants) {
    alert('Bu teklife başka bir eczane katılım yaptığı için yönlendirilemez!\n\nKural: Yalnızca henüz kimsenin katılmadığı teklifler başka eczaneye yönlendirilebilir.');
    return;
  }
  window.openRedirectOfferModal(offerId);
};

window.openRedirectOfferModal = function(offerId) {
  const offer = currentMarketOffers.find(o => String(o.id) === String(offerId));
  if (!offer) {
    alert('Teklif bulunamadı.');
    return;
  }
  currentRedirectOffer = offer;

  document.getElementById('redirectModalOfferId').value = offer.id;
  document.getElementById('redirectModalOfferNo').innerText = `#${offer.id}`;
  document.getElementById('redirectModalProdName').innerText = offer.product;
  document.getElementById('redirectModalSelectedPh').value = '';
  document.getElementById('redirectSelectedPhText').innerText = 'Yönlendirilecek Eczane';
  document.getElementById('redirectSelectedPhText').style.color = '#7e8299';
  document.getElementById('redirectModalErrorMsg').style.display = 'none';

  window.renderRedirectPharmacyOptions();

  const menu = document.getElementById('redirectPhDropdownMenu');
  if (menu) menu.style.display = 'none';

  const modal = document.getElementById('redirectOfferModal');
  if (modal) modal.classList.add('active');
};

window.renderRedirectPharmacyOptions = function(filterText = '') {
  const container = document.getElementById('redirectPhOptionsList');
  if (!container) return;

  const currentPh = (currentRedirectOffer && currentRedirectOffer.creatorPharmacy ? currentRedirectOffer.creatorPharmacy.toLowerCase().trim() : '');
  const myPh = (currentUser && currentUser.pharmacyName ? currentUser.pharmacyName.toLowerCase().trim() : '');

  let rawList = globalPharmaciesList && globalPharmaciesList.length > 0 ? globalPharmaciesList : [];
  if (rawList.length === 0 && allOfficialMembers && allOfficialMembers.length > 0) {
    rawList = allOfficialMembers;
  }

  // String isimleri çek
  let names = rawList.map(p => {
    if (typeof p === 'string') return p.trim();
    return (p.name || p.eczaneAdi || '').trim();
  }).filter(Boolean);

  // Tekil yap
  names = Array.from(new Set(names));

  // Mevcut eczane ve teklif sahibi hariç
  let available = names.filter(name => {
    const n = name.toLowerCase().trim();
    return n && n !== currentPh && n !== myPh;
  });

  if (filterText) {
    const q = filterText.toLowerCase().trim();
    available = available.filter(name => name.toLowerCase().includes(q));
  }

  if (available.length === 0) {
    container.innerHTML = '<div style="padding: 12px; font-size: 13px; color: #a1a5b7; text-align: center;">Eczane bulunamadı</div>';
    return;
  }

  const selectedPh = document.getElementById('redirectModalSelectedPh')?.value || '';

  container.innerHTML = available.map(name => {
    const isSelected = selectedPh.toLowerCase() === name.toLowerCase();
    const safeName = name.replace(/'/g, "\\'").replace(/"/g, '&quot;');
    return `
      <div onclick="selectRedirectPharmacy('${safeName}')" style="padding: 10px 14px; font-size: 13px; color: ${isSelected ? '#009ef7' : '#3f4254'}; font-weight: ${isSelected ? '700' : '500'}; background: ${isSelected ? '#f1faff' : 'transparent'}; cursor: pointer; display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid #f8fafc; transition: background 0.15s;" onmouseover="this.style.background='#f8fafc'" onmouseout="this.style.background='${isSelected ? '#f1faff' : 'transparent'}'">
        <span>${escapeHtml(name)}</span>
        ${isSelected ? '<span style="color: #009ef7; font-weight: 700;">✓</span>' : ''}
      </div>
    `;
  }).join('');
};

window.toggleRedirectPhDropdown = function(e) {
  if (e) e.stopPropagation();
  const menu = document.getElementById('redirectPhDropdownMenu');
  if (!menu) return;
  const isShown = menu.style.display === 'block';
  menu.style.display = isShown ? 'none' : 'block';
  if (!isShown) {
    const searchInput = document.getElementById('redirectPhSearchInput');
    if (searchInput) {
      searchInput.value = '';
      setTimeout(() => searchInput.focus(), 50);
      window.renderRedirectPharmacyOptions('');
    }
  }
};

window.filterRedirectPharmacies = function(val) {
  window.renderRedirectPharmacyOptions(val);
};

window.selectRedirectPharmacy = function(name) {
  document.getElementById('redirectModalSelectedPh').value = name;
  const labelEl = document.getElementById('redirectSelectedPhText');
  if (labelEl) {
    labelEl.innerText = name;
    labelEl.style.color = '#181c32';
    labelEl.style.fontWeight = '600';
  }
  const menu = document.getElementById('redirectPhDropdownMenu');
  if (menu) menu.style.display = 'none';
  const errEl = document.getElementById('redirectModalErrorMsg');
  if (errEl) errEl.style.display = 'none';
};

window.clearRedirectSelectedPh = function(e) {
  if (e) e.stopPropagation();
  document.getElementById('redirectModalSelectedPh').value = '';
  const labelEl = document.getElementById('redirectSelectedPhText');
  if (labelEl) {
    labelEl.innerText = 'Yönlendirilecek Eczane';
    labelEl.style.color = '#7e8299';
    labelEl.style.fontWeight = '500';
  }
};

window.closeRedirectModal = function() {
  const modal = document.getElementById('redirectOfferModal');
  if (modal) modal.classList.remove('active');
  currentRedirectOffer = null;
};

window.submitOfferRedirection = async function() {
  const offerId = document.getElementById('redirectModalOfferId')?.value;
  const targetPharmacy = document.getElementById('redirectModalSelectedPh')?.value;
  const errEl = document.getElementById('redirectModalErrorMsg');

  if (!offerId || !targetPharmacy) {
    if (errEl) {
      errEl.innerText = 'Lütfen yönlendirilecek eczaneyi seçiniz.';
      errEl.style.display = 'block';
    } else {
      alert('Lütfen yönlendirilecek eczaneyi seçiniz.');
    }
    return;
  }

  const submitBtn = document.getElementById('btnSubmitRedirect');
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.innerText = 'Yönlendiriliyor...';
  }

  try {
    const res = await fetch('/api/market/offers/redirect', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ offerId, targetPharmacy })
    });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || 'Yönlendirme işlemi başarısız');

    window.closeRedirectModal();
    alert(`Tebrikler! Teklif #${offerId} başarıyla "${targetPharmacy}" eczanesine yönlendirildi.`);

    await fetchMarketOffers('', true);
  } catch (err) {
    if (errEl) {
      errEl.innerText = err.message;
      errEl.style.display = 'block';
    } else {
      alert('Hata: ' + err.message);
    }
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.innerText = 'Yönlendir';
    }
  }
};

window.toggleMyOffersFilter = function(prefix) {
  const row = document.getElementById(`${prefix}MyOffersFilterRow`);
  if (!row) return;
  row.style.display = (row.style.display === 'none') ? 'flex' : 'none';
};

window.filterMyOffers = function(val, prefix) {
  renderMyOffers(val);
};

window.exportMyOffersToExcel = function() {
  window.open('/api/export/excel', '_blank');
};

// ==================== MİAD DESTEKLERİ LİSTESİ ====================
async function fetchMiadSupportOffers() {
  try {
    let offers = currentMarketOffers || [];
    const now = new Date();
    // Miadı 240 gün ve daha az kalmış veya baremli olanlar
    const miadOffers = offers.filter(o => {
      if (!o.expiry) return false;
      const exp = new Date(o.expiry);
      const diffDays = Math.ceil((exp - now) / (1000 * 60 * 60 * 24));
      return diffDays <= 240 || (o.discountRule && o.discountRule.includes('+'));
    });

    const renderRows = (list) => {
      if (!list || list.length === 0) {
        return '<tr><td colspan="9" class="text-center py-4" style="color: var(--text-muted);">Şu anda yaklaşan miadlı veya destek gerektiren teklif bulunmuyor.</td></tr>';
      }
      return list.map(o => {
        const exp = new Date(o.expiry);
        const diffDays = Math.ceil((exp - now) / (1000 * 60 * 60 * 24));
        let urgencyBadge = '<span class="badge" style="background: #fee2e2; color: #991b1b; font-weight: 700;">🚨 Acil Miad</span>';
        if (diffDays > 90 && diffDays <= 180) {
          urgencyBadge = '<span class="badge" style="background: #fef3c7; color: #b45309; font-weight: 700;">⚠️ Yakın Miad</span>';
        } else if (diffDays > 180) {
          urgencyBadge = '<span class="badge" style="background: #dbeafe; color: #1e40af; font-weight: 700;">📅 Normal Destek</span>';
        }

        const isMine = currentUser && (o.creatorPharmacy || '').toLowerCase() === (currentUser.pharmacyName || '').toLowerCase();
        const actionBtn = isMine 
          ? '<span class="badge badge-light">Sizin Teklifiniz</span>'
          : `<button class="btn btn-sm btn-primary" onclick="openJoinModal('${o.id}')" style="background: #e11d48; font-weight: 700; padding: 4px 10px; border-radius: 6px;">🛒 Destek Ol (Al)</button>`;

        return `
          <tr>
            <td><strong style="color: #64748b;">#${escapeHtml(o.id)}</strong></td>
            <td><strong>${escapeHtml(o.product)}</strong></td>
            <td>${escapeHtml(o.creatorPharmacy)}</td>
            <td class="text-center font-bold" style="color: #e11d48;">${escapeHtml(o.expiry)}</td>
            <td class="text-center font-bold">${o.kalan} Kutu</td>
            <td class="text-right text-muted">${formatCurrency(o.depoPrice)}</td>
            <td class="text-right font-bold text-success">${formatCurrency(o.salePrice)}</td>
            <td class="text-center">${urgencyBadge} <small style="display:block; color: var(--text-muted);">(${diffDays > 0 ? diffDays + ' gün' : 'Doldu'})</small></td>
            <td class="text-center">${actionBtn}</td>
          </tr>
        `;
      }).join('');
    };

    const adminTbody = document.getElementById('adminMiadTableBody');
    const phTbody = document.getElementById('phMiadTableBody');
    if (adminTbody) adminTbody.innerHTML = renderRows(miadOffers);
    if (phTbody) phTbody.innerHTML = renderRows(miadOffers);
  } catch (err) {
    console.error('Miad destekleri yükleme hatası:', err);
  }
}

// ==================== HESAP HAREKETLERİ (CARİ EKSTRE) ====================
let allMovementsCache = [];

async function fetchMovements() {
  try {
    let movements = [];
    const res = await fetch('/api/pharmacy/movements', { headers: authHeaders() }).catch(() => null);
    if (res && res.ok) {
      const data = await res.json();
      movements = data.movements || [];
    } else {
      // Statik dosya yedeği (/data/historical_transactions.json)
      const fRes = await fetch('/data/historical_transactions.json');
      if (fRes.ok) {
        const allTx = await fRes.json();
        const myName = (currentUser && currentUser.pharmacyName ? currentUser.pharmacyName.toLowerCase() : '');
        if (currentUser && currentUser.role === 'admin') {
          movements = allTx.slice(0, 150);
        } else {
          movements = allTx.filter(t => 
            (t.buyer && t.buyer.toLowerCase() === myName) || 
            (t.seller && t.seller.toLowerCase() === myName)
          ).slice(0, 150);
        }
      }
    }

    allMovementsCache = movements;
    renderMovementsTable(movements);
  } catch (err) {
    console.error('Hesap hareketleri yükleme hatası:', err);
  }
}

function renderMovementsTable(list) {
  if (!currentUser) return;
  const myName = (currentUser.pharmacyName || '').toLowerCase();

  const renderRows = (txList) => {
    if (!txList || txList.length === 0) {
      return '<tr><td colspan="9" class="text-center py-4" style="color: var(--text-muted);">Kayıtlı hesap hareketi bulunamadı.</td></tr>';
    }

    return txList.map(tx => {
      const isBuyer = (tx.buyer || '').toLowerCase() === myName;
      const isSeller = (tx.seller || '').toLowerCase() === myName;

      let typeBadge = '<span class="badge" style="background: #dbeafe; color: #1e40af;">İşlem</span>';
      let effectClass = 'text-muted';
      let effectSign = '';
      let karsiEczane = tx.seller || '-';

      if (isBuyer) {
        typeBadge = '<span class="badge" style="background: #fee2e2; color: #991b1b; font-weight: 700;">📥 Alım (Borç)</span>';
        effectClass = 'text-danger font-bold';
        effectSign = '-';
        karsiEczane = tx.seller;
      } else if (isSeller) {
        typeBadge = '<span class="badge" style="background: #dcfce7; color: #166534; font-weight: 700;">📤 Satım (Alacak)</span>';
        effectClass = 'text-success font-bold';
        effectSign = '+';
        karsiEczane = tx.buyer;
      }

      return `
        <tr>
          <td><strong style="color: #64748b;">${escapeHtml(tx.id || 'TX')}</strong></td>
          <td style="font-size: 12px; color: var(--text-muted);">${escapeHtml(tx.date || '-')}</td>
          <td class="text-center">${typeBadge}</td>
          <td><strong>${escapeHtml(karsiEczane)}</strong></td>
          <td>${escapeHtml(tx.product || '-')}</td>
          <td class="text-center font-bold">${tx.quantity || 1} Kutu</td>
          <td class="text-right text-muted">${formatCurrency(tx.salePrice || 0)}</td>
          <td class="text-right font-bold">${formatCurrency(tx.totalVolume || 0)}</td>
          <td class="text-center ${effectClass}">${effectSign}${formatCurrency(tx.totalVolume || 0)}</td>
        </tr>
      `;
    }).join('');
  };

  const isAdmin = currentUser && currentUser.role === 'admin';
  const adminTbody = document.getElementById('adminMovementsTableBody');
  const phTbody = document.getElementById('phMovementsTableBody');
  const rowsMarkup = renderRows(list);
  if (isAdmin) {
    if (phTbody) phTbody.innerHTML = '';
    if (adminTbody) adminTbody.innerHTML = rowsMarkup;
  } else {
    if (adminTbody) adminTbody.innerHTML = '';
    if (phTbody) phTbody.innerHTML = rowsMarkup;
  }
}

// Hesap Hareketleri Filtresi
const adminMovInput = document.getElementById('adminMovementFilterInput');
if (adminMovInput) {
  adminMovInput.addEventListener('input', (e) => {
    const q = e.target.value.toLowerCase().trim();
    const filtered = allMovementsCache.filter(tx => 
      (tx.product || '').toLowerCase().includes(q) || 
      (tx.buyer || '').toLowerCase().includes(q) || 
      (tx.seller || '').toLowerCase().includes(q)
    );
    renderMovementsTable(filtered);
  });
}
const phMovInput = document.getElementById('phMovementFilterInput');
if (phMovInput) {
  phMovInput.addEventListener('input', (e) => {
    const q = e.target.value.toLowerCase().trim();
    const filtered = allMovementsCache.filter(tx => 
      (tx.product || '').toLowerCase().includes(q) || 
      (tx.buyer || '').toLowerCase().includes(q) || 
      (tx.seller || '').toLowerCase().includes(q)
    );
    renderMovementsTable(filtered);
  });
}

// ==================== ECZANE GRUP BAKİYESİ LİSTESİ ====================
let groupBalancesCache = [];

async function fetchPharmacyBalances() {
  try {
    let balances = [];
    const res = await fetch('/api/balances', { headers: authHeaders() }).catch(() => null);
    if (res && res.ok) {
      const data = await res.json();
      balances = Array.isArray(data) ? data : (data.pharmacies || []);
    } else {
      const fRes = await fetch('/data/latest_balances.json');
      if (fRes.ok) {
        const data = await fRes.json();
        balances = Array.isArray(data) ? data : (data.pharmacies || []);
      }
    }
    groupBalancesCache = balances;
    renderPharmacyBalancesTable(balances);
  } catch (err) {
    console.error('Grup bakiyesi yükleme hatası:', err);
  }
}

function renderPharmacyBalancesTable(list) {
  const tbody = document.getElementById('phBalancesTableBody');
  if (!tbody) return;

  if (!list || list.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" class="text-center py-4">Bakiye verisi yüklenemedi.</td></tr>';
    return;
  }

  tbody.innerHTML = list.map((item, index) => {
    const isDebtor = item.canliNetBakiye < 0;
    const isCreditor = item.canliNetBakiye > 0;
    const netClass = isDebtor ? 'text-danger font-bold' : (isCreditor ? 'text-success font-bold' : 'text-muted');

    let statusBadge = '<span class="badge badge-success">Dengede</span>';
    if (item.canliNetBakiye < -10000) {
      statusBadge = '<span class="badge badge-danger">Yüksek Borçlu</span>';
    } else if (item.canliNetBakiye < 0) {
      statusBadge = '<span class="badge badge-warning">Borçlu</span>';
    } else if (item.canliNetBakiye > 10000) {
      statusBadge = '<span class="badge badge-primary">Yüksek Alacaklı</span>';
    } else if (item.canliNetBakiye > 0) {
      statusBadge = '<span class="badge badge-info">Alacaklı</span>';
    }

    const isMe = currentUser && (item.eczaneAdi || '').toLowerCase() === (currentUser.pharmacyName || '').toLowerCase();
    const rowBg = isMe ? 'style="background: rgba(37, 99, 235, 0.08); font-weight: 700;"' : '';

    return `
      <tr ${rowBg}>
        <td>${index + 1}</td>
        <td><strong>${escapeHtml(item.eczaneAdi)}</strong> ${isMe ? '<span class="badge badge-primary" style="font-size: 10px; margin-left: 6px;">Siz</span>' : ''}</td>
        <td class="text-right text-muted">${formatCurrency(item.toplamBakiye)}</td>
        <td class="text-right text-success">+${formatCurrency(item.bekleyenAlacak)}</td>
        <td class="text-right text-danger">-${formatCurrency(item.bekleyenBorc)}</td>
        <td class="text-right ${netClass}">${formatCurrency(item.canliNetBakiye)}</td>
        <td class="text-center">${statusBadge}</td>
      </tr>
    `;
  }).join('');
}

const phBalSearch = document.getElementById('phBalancesSearchInput');
if (phBalSearch) {
  phBalSearch.addEventListener('input', (e) => {
    const q = e.target.value.toLowerCase().trim();
    const filtered = groupBalancesCache.filter(item => 
      (item.eczaneAdi || '').toLowerCase().includes(q)
    );
    renderPharmacyBalancesTable(filtered);
  });
}

// ==================== PROFİL BİLGİLERİ GÖSTERİMİ ====================
function populateProfileTab() {
  if (!currentUser) return;
  const adminProfName = document.getElementById('adminProfPharmacyName');
  const adminProfMail = document.getElementById('adminProfEmail');
  if (adminProfName) adminProfName.innerText = currentUser.pharmacyName || 'Soğuksu Eczanesi';
  if (adminProfMail) adminProfMail.innerText = currentUser.email || 'admin@eczanetakas.com';

  const phProfName = document.getElementById('phProfPharmacyName');
  const phProfMail = document.getElementById('phProfEmail');
  if (phProfName) phProfName.innerText = currentUser.pharmacyName || 'Eczanem';
  if (phProfMail) phProfMail.innerText = currentUser.email || '-';
}

// ==================== TEKLİF BİTİŞ TARİHİ TOGGLE & SIDEBAR COLLAPSE ====================
const adminEndDateToggle = document.getElementById('adminOfferHasEndDate');
const adminEndDateBox = document.getElementById('adminOfferEndDateBox');
if (adminEndDateToggle && adminEndDateBox) {
  adminEndDateToggle.addEventListener('change', (e) => {
    adminEndDateBox.style.display = e.target.checked ? 'block' : 'none';
  });
}

const phEndDateToggle = document.getElementById('offerHasEndDate');
const phEndDateBox = document.getElementById('offerEndDateBox');
if (phEndDateToggle && phEndDateBox) {
  phEndDateToggle.addEventListener('change', (e) => {
    phEndDateBox.style.display = e.target.checked ? 'block' : 'none';
  });
}

const collapseBtn = document.getElementById('sidebarToggleCollapse');
if (collapseBtn) {
  collapseBtn.addEventListener('click', () => {
    const sidebar = document.getElementById('sidebar');
    if (sidebar) {
      sidebar.classList.toggle('collapsed');
      if (sidebar.classList.contains('collapsed')) {
        sidebar.style.width = '70px';
        document.querySelectorAll('.brand-logo-container span, .nav-text, .nav-section-label').forEach(el => el.style.display = 'none');
        collapseBtn.innerText = '>>';
      } else {
        sidebar.style.width = '270px';
        document.querySelectorAll('.brand-logo-container span, .nav-text, .nav-section-label').forEach(el => el.style.display = '');
        collapseBtn.innerText = '<<';
      }
    }
  });
}


// ==================== ADMİN: İKİLİ TİCARET & MAL/PARA AKIŞI DENETİMİ ====================
let currentFlowPharmacy = null;
let currentFlowData = null;

async function getPharmacyFlowData(pharmacyName, partnerName = '') {
  // 1. Önce backend REST API'sini dene
  try {
    const url = `/api/admin/pharmacy-flows?pharmacy=${encodeURIComponent(pharmacyName)}${partnerName ? '&partner=' + encodeURIComponent(partnerName) : ''}&period=${currentPeriod || 0}`;
    const res = await fetch(url, { headers: authHeaders() });
    if (res.ok) {
      const data = await res.json();
      return data;
    }
  } catch (err) {
    console.warn('Backend pharmacy-flows API failed, falling back to local transactions cache:', err);
  }

  // 2. Fallback: İstemci tarafında yerel historical_transactions.json üzerinden anlık hesapla
  if (!window.cachedHistoricalTransactions) {
    try {
      const res = await fetch('/data/historical_transactions.json');
      if (res.ok) {
        window.cachedHistoricalTransactions = await res.json();
      }
    } catch (e) {
      console.error('Failed to load transactions for flow modal:', e);
      window.cachedHistoricalTransactions = [];
    }
  }

  const allTx = window.cachedHistoricalTransactions || [];
  const now = Date.now();
  const period = currentPeriod || 0;
  const cutoff = period > 0 ? (now - period * 24 * 60 * 60 * 1000) : 0;
  const filteredTx = cutoff > 0 ? allTx.filter(t => (t.timestamp || 0) >= cutoff) : allTx;

  const pLower = pharmacyName.toLowerCase().trim();
  const sentMap = {};
  let totalSentAmount = 0;
  let totalSentUnits = 0;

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

  // Paslaşma / Şüpheli Döngü Uyarıları (%20 ve üzeri)
  const alerts = [];
  sentList.slice(0, 3).forEach(partner => {
    if (partner.percent >= 20) {
      alerts.push({
        type: 'HIGH_CONCENTRATION_SENT',
        partnerName: partner.name,
        message: `${pharmacyName}, satışlarının %${partner.percent}'ini tek başına ${partner.name} eczanesine yapmaktadır (${partner.units.toLocaleString('tr-TR')} kutu, ${partner.amount.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL).`
      });
    }
  });

  boughtList.slice(0, 3).forEach(partner => {
    if (partner.percent >= 20) {
      alerts.push({
        type: 'HIGH_CONCENTRATION_BOUGHT',
        partnerName: partner.name,
        message: `${pharmacyName}, alımlarının %${partner.percent}'ini tek başına ${partner.name} eczanesinden yapmaktadır (${partner.units.toLocaleString('tr-TR')} kutu, ${partner.amount.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL).`
      });
    }
  });

  // İkili Detay (Partner seçildiyse)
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

  return {
    pharmacy: pharmacyName,
    period,
    totalSent: { amount: Math.round(totalSentAmount * 100) / 100, units: totalSentUnits, partnerCount: sentList.length },
    totalBought: { amount: Math.round(totalBoughtAmount * 100) / 100, units: totalBoughtUnits, partnerCount: boughtList.length },
    sentToPartners: sentList,
    boughtFromPartners: boughtList,
    alerts,
    partnerBilateral
  };
}

window.openBilateralFlowModal = async function(pharmacyName, initialPartner = '') {
  if (!currentUser || currentUser.role !== 'admin') {
    alert('Bu analiz ekranı yalnızca Admin (Süper Yönetici) yetkisine özeldir.');
    return;
  }

  currentFlowPharmacy = pharmacyName;
  const modal = document.getElementById('modalAdminBilateralFlow');
  if (!modal) return;

  const titleEl = document.getElementById('flowModalPharmacyTitle');
  if (titleEl) {
    titleEl.innerText = `${pharmacyName} — İkili Ticaret & Para/Mal Akışı Denetimi`;
  }

  modal.classList.add('active');

  // Loading state
  const sentTbody = document.getElementById('flowSentTableBody');
  const boughtTbody = document.getElementById('flowBoughtTableBody');
  if (sentTbody) sentTbody.innerHTML = '<tr><td colspan="4" class="text-center py-3 text-muted">Akış verileri taranıyor...</td></tr>';
  if (boughtTbody) boughtTbody.innerHTML = '<tr><td colspan="4" class="text-center py-3 text-muted">Akış verileri taranıyor...</td></tr>';
  
  const alertsBox = document.getElementById('flowAlertsBox');
  if (alertsBox) alertsBox.style.display = 'none';
  const bar = document.getElementById('flowBilateralSummaryBar');
  if (bar) bar.style.display = 'none';
  const txWrapper = document.getElementById('flowBilateralTxWrapper');
  if (txWrapper) txWrapper.style.display = 'none';

  const data = await getPharmacyFlowData(pharmacyName, initialPartner);
  currentFlowData = data;

  // 1. Üst Özet Kartları
  const elSentAmt = document.getElementById('flowTotalSentAmount');
  if (elSentAmt) elSentAmt.innerText = formatCurrency(data.totalSent.amount);
  const elSentUnits = document.getElementById('flowTotalSentUnits');
  if (elSentUnits) elSentUnits.innerText = `${data.totalSent.units.toLocaleString('tr-TR')} Kutu · ${data.totalSent.partnerCount} Eczaneye`;

  const elBoughtAmt = document.getElementById('flowTotalBoughtAmount');
  if (elBoughtAmt) elBoughtAmt.innerText = formatCurrency(data.totalBought.amount);
  const elBoughtUnits = document.getElementById('flowTotalBoughtUnits');
  if (elBoughtUnits) elBoughtUnits.innerText = `${data.totalBought.units.toLocaleString('tr-TR')} Kutu · ${data.totalBought.partnerCount} Eczaneden`;

  const netDiff = data.totalSent.amount - data.totalBought.amount;
  const netEl = document.getElementById('flowNetBalanceStatus');
  const netDescEl = document.getElementById('flowNetBalanceDesc');
  if (netEl && netDescEl) {
    if (netDiff > 0) {
      netEl.innerText = `+${formatCurrency(netDiff)}`;
      netEl.style.color = '#50cd89';
      netDescEl.innerText = 'Genel Akışta Net ALACAKLI (Daha çok mal verdi)';
    } else if (netDiff < 0) {
      netEl.innerText = formatCurrency(netDiff);
      netEl.style.color = '#f1416c';
      netDescEl.innerText = 'Genel Akışta Net BORÇLU (Daha çok mal çekti)';
    } else {
      netEl.innerText = '0,00 TL';
      netEl.style.color = '#181c32';
      netDescEl.innerText = 'Alım ve Satım Birebir Dengede';
    }
  }

  // 2. Paslaşma / Konsantrasyon Alarmı
  const alertsContent = document.getElementById('flowAlertsContent');
  if (alertsBox && alertsContent) {
    if (data.alerts && data.alerts.length > 0) {
      alertsBox.style.display = 'block';
      alertsContent.innerHTML = data.alerts.map(a => `
        <div style="margin-top: 6px; display: flex; align-items: flex-start; gap: 6px; font-weight: 600;">
          <span style="font-weight: 700; color: #e11d48;">⚠️</span>
          <span>${escapeHtml(a.message)}</span>
        </div>
      `).join('');
    } else {
      alertsBox.style.display = 'none';
    }
  }

  // 3. Sol Tablo: Kime Mal Gönderdi
  const sentBadge = document.getElementById('flowSentCountBadge');
  if (sentBadge) sentBadge.innerText = `${data.sentToPartners.length} Eczane`;
  if (sentTbody) {
    if (!data.sentToPartners || data.sentToPartners.length === 0) {
      sentTbody.innerHTML = '<tr><td colspan="4" class="text-center py-3 text-muted">Gönderim kaydı yok</td></tr>';
    } else {
      sentTbody.innerHTML = data.sentToPartners.map(p => {
        const isHigh = p.percent >= 20;
        const badgeStyle = isHigh 
          ? 'background: #ffeef3; color: #f1416c; font-weight: 700; border: 1px solid #fecdd3;' 
          : 'background: #f1faff; color: #009ef7; font-weight: 600;';
        return `
          <tr style="cursor: pointer; transition: background 0.15s ease;" onclick="selectFlowPartner('${escapeHtml(p.name).replace(/'/g, "\\'")}')" title="İkili detay için tıklayın">
            <td>
              <div style="font-weight: 700; color: #1e293b; display: flex; align-items: center; gap: 4px;">
                <span>${escapeHtml(p.name)}</span>
                <span style="font-size: 10px; color: #009ef7;">🔍</span>
              </div>
              <div style="font-size: 10.5px; color: #64748b;">${p.txCount} işlem</div>
            </td>
            <td class="text-right font-medium">${p.units.toLocaleString('tr-TR')}</td>
            <td class="text-right font-bold text-primary">${formatCurrency(p.amount)}</td>
            <td class="text-center">
              <span class="badge" style="${badgeStyle} font-size: 11px; padding: 2px 6px;">%${p.percent}</span>
            </td>
          </tr>
        `;
      }).join('');
    }
  }

  // 4. Sağ Tablo: Kimden Mal Aldı
  const boughtBadge = document.getElementById('flowBoughtCountBadge');
  if (boughtBadge) boughtBadge.innerText = `${data.boughtFromPartners.length} Eczane`;
  if (boughtTbody) {
    if (!data.boughtFromPartners || data.boughtFromPartners.length === 0) {
      boughtTbody.innerHTML = '<tr><td colspan="4" class="text-center py-3 text-muted">Alım kaydı yok</td></tr>';
    } else {
      boughtTbody.innerHTML = data.boughtFromPartners.map(p => {
        const isHigh = p.percent >= 20;
        const badgeStyle = isHigh 
          ? 'background: #ffeef3; color: #f1416c; font-weight: 700; border: 1px solid #fecdd3;' 
          : 'background: #e8fff3; color: #50cd89; font-weight: 600;';
        return `
          <tr style="cursor: pointer; transition: background 0.15s ease;" onclick="selectFlowPartner('${escapeHtml(p.name).replace(/'/g, "\\'")}')" title="İkili detay için tıklayın">
            <td>
              <div style="font-weight: 700; color: #1e293b; display: flex; align-items: center; gap: 4px;">
                <span>${escapeHtml(p.name)}</span>
                <span style="font-size: 10px; color: #50cd89;">🔍</span>
              </div>
              <div style="font-size: 10.5px; color: #64748b;">${p.txCount} işlem</div>
            </td>
            <td class="text-right font-medium">${p.units.toLocaleString('tr-TR')}</td>
            <td class="text-right font-bold text-success">${formatCurrency(p.amount)}</td>
            <td class="text-center">
              <span class="badge" style="${badgeStyle} font-size: 11px; padding: 2px 6px;">%${p.percent}</span>
            </td>
          </tr>
        `;
      }).join('');
    }
  }

  // 5. Karşı Eczane Seçim Açılır Menüsü
  const partnerSelect = document.getElementById('flowPartnerSelect');
  if (partnerSelect) {
    const allPartners = new Set();
    data.sentToPartners.forEach(p => allPartners.add(p.name));
    data.boughtFromPartners.forEach(p => allPartners.add(p.name));
    if (window.globalPharmaciesList) {
      window.globalPharmaciesList.forEach(p => {
        if (p.name.toLowerCase() !== pharmacyName.toLowerCase()) allPartners.add(p.name);
      });
    }

    const sortedPartners = Array.from(allPartners).sort((a, b) => a.localeCompare(b, 'tr'));
    partnerSelect.innerHTML = `<option value="">İkili incelemek için karşı eczane seçin...</option>` +
      sortedPartners.map(p => `<option value="${escapeHtml(p)}" ${initialPartner && initialPartner.toLowerCase() === p.toLowerCase() ? 'selected' : ''}>${escapeHtml(p)}</option>`).join('');
  }

  if (initialPartner) {
    await renderBilateralDrilldown(pharmacyName, initialPartner);
  }
};

window.selectFlowPartner = async function(partnerName) {
  const sel = document.getElementById('flowPartnerSelect');
  if (sel) sel.value = partnerName;
  if (currentFlowPharmacy) {
    await renderBilateralDrilldown(currentFlowPharmacy, partnerName);
  }
};

async function renderBilateralDrilldown(p1, p2) {
  const bar = document.getElementById('flowBilateralSummaryBar');
  const txWrapper = document.getElementById('flowBilateralTxWrapper');
  if (!p1 || !p2) {
    if (bar) bar.style.display = 'none';
    if (txWrapper) txWrapper.style.display = 'none';
    return;
  }

  const data = await getPharmacyFlowData(p1, p2);
  const bi = data.partnerBilateral;
  if (!bi) return;

  if (bar) bar.style.display = 'block';
  if (txWrapper) txWrapper.style.display = 'block';

  const elP1 = document.getElementById('biPartP1');
  const elP2 = document.getElementById('biPartP2');
  const elSentSum = document.getElementById('biPartSentSummary');
  if (elP1) elP1.innerText = p1;
  if (elP2) elP2.innerText = p2;
  if (elSentSum) elSentSum.innerText = `${formatCurrency(bi.amtSentToPartner)} (${bi.unitsSentToPartner.toLocaleString('tr-TR')} kutu · ${bi.txCountSent} işlem)`;

  const elP2Back = document.getElementById('biPartP2Back');
  const elP1Back = document.getElementById('biPartP1Back');
  const elRecvSum = document.getElementById('biPartRecvSummary');
  if (elP2Back) elP2Back.innerText = p2;
  if (elP1Back) elP1Back.innerText = p1;
  if (elRecvSum) elRecvSum.innerText = `${formatCurrency(bi.amtReceivedFromPartner)} (${bi.unitsReceivedFromPartner.toLocaleString('tr-TR')} kutu · ${bi.txCountReceived} işlem)`;

  const netBadge = document.getElementById('biPartNetBadge');
  if (netBadge) {
    if (bi.netBalance > 0) {
      netBadge.className = 'badge';
      netBadge.style = 'background: #e8fff3; color: #50cd89; font-size: 13px; padding: 6px 12px; border: 1px solid #b7f2d0;';
      netBadge.innerText = `Net Bakiye: +${formatCurrency(bi.netBalance)} (${p1} Alacaklı)`;
    } else if (bi.netBalance < 0) {
      netBadge.className = 'badge';
      netBadge.style = 'background: #ffeef3; color: #f1416c; font-size: 13px; padding: 6px 12px; border: 1px solid #fecdd3;';
      netBadge.innerText = `Net Bakiye: ${formatCurrency(bi.netBalance)} (${p1} Borçlu)`;
    } else {
      netBadge.className = 'badge';
      netBadge.style = 'background: #f1f5f9; color: #475569; font-size: 13px; padding: 6px 12px; border: 1px solid #cbd5e1;';
      netBadge.innerText = `Net Bakiye: 0,00 TL (Birebir Dengede)`;
    }
  }

  const txTbody = document.getElementById('flowBilateralTxTableBody');
  if (txTbody) {
    if (!bi.transactions || bi.transactions.length === 0) {
      txTbody.innerHTML = '<tr><td colspan="7" class="text-center py-3 text-muted">Bu iki eczane arasında seçili dönemde doğrudan işlem bulunamadı.</td></tr>';
    } else {
      txTbody.innerHTML = bi.transactions.map(t => {
        const isP1Seller = (t.seller || '').toLowerCase() === p1.toLowerCase();
        return `
          <tr>
            <td style="color: #64748b; font-size: 11px;">${escapeHtml(t.date || '-')}</td>
            <td><strong>${escapeHtml(t.seller)}</strong></td>
            <td><strong>${escapeHtml(t.buyer)}</strong></td>
            <td style="font-weight: 600; color: #1e293b;">${escapeHtml(t.product || '-')}</td>
            <td class="text-right font-medium">${(t.quantity || 0).toLocaleString('tr-TR')}</td>
            <td class="text-right text-muted">${formatCurrency(t.salePrice)}</td>
            <td class="text-right font-bold ${isP1Seller ? 'text-success' : 'text-primary'}">${formatCurrency(t.totalVolume)}</td>
          </tr>
        `;
      }).join('');
    }
  }
}

// Modal etkileşim dinleyicileri
const flowPartnerSel = document.getElementById('flowPartnerSelect');
if (flowPartnerSel) {
  flowPartnerSel.addEventListener('change', (e) => {
    if (currentFlowPharmacy) {
      renderBilateralDrilldown(currentFlowPharmacy, e.target.value);
    }
  });
}

const flowCloseBtn = document.getElementById('modalFlowClose');
if (flowCloseBtn) {
  flowCloseBtn.addEventListener('click', () => {
    const m = document.getElementById('modalAdminBilateralFlow');
    if (m) m.classList.remove('active');
  });
}

const flowModalEl = document.getElementById('modalAdminBilateralFlow');
if (flowModalEl) {
  flowModalEl.addEventListener('click', (e) => {
    if (e.target === flowModalEl) {
      flowModalEl.classList.remove('active');
    }
  });
}


// Arama ve Filtreleme Dinleyicileri (Alımlarım & Gönderimlerim)
const phPurchFilter = document.getElementById('phPurchasesFilterInput');
if (phPurchFilter) {
  phPurchFilter.addEventListener('input', (e) => {
    if (myPurchasesCache) renderPurchases(myPurchasesCache, e.target.value);
  });
}

const adminPurchFilter = document.getElementById('adminPurchasesFilterInput');
if (adminPurchFilter) {
  adminPurchFilter.addEventListener('input', (e) => {
    if (myPurchasesCache) renderPurchases(myPurchasesCache, e.target.value);
  });
}

const phDelivFilter = document.getElementById('phDeliveriesFilterInput');
if (phDelivFilter) {
  phDelivFilter.addEventListener('input', (e) => {
    if (myDeliveriesCache) renderDeliveriesList(myDeliveriesCache, e.target.value);
  });
}

const adminDelivFilter = document.getElementById('adminDeliveriesFilterInput');
if (adminDelivFilter) {
  adminDelivFilter.addEventListener('input', (e) => {
    if (myDeliveriesCache) renderDeliveriesList(myDeliveriesCache, e.target.value);
  });
}

// ==================== DEPO ENTEGRASYONU & CANLI KAMPANYA YÖNETİMİ ====================

window.currentDepoProvider = { admin: 'selcuk', ph: 'selcuk' };

window.switchDepoProvider = function(prefix = 'ph', provider = 'selcuk') {
  window.currentDepoProvider[prefix] = provider;

  const btnSelcuk = document.getElementById(prefix === 'admin' ? 'adminDepoTabSelcuk' : 'phDepoTabSelcuk');
  const btnAlliance = document.getElementById(prefix === 'admin' ? 'adminDepoTabAlliance' : 'phDepoTabAlliance');
  const btnIskoop = document.getElementById(prefix === 'admin' ? 'adminDepoTabIskoop' : 'phDepoTabIskoop');
  const titleEl = document.getElementById(prefix === 'admin' ? 'adminDepoTitle' : 'phDepoTitle');

  const setBtnStyle = (btn, active, activeBg = '#2563eb', activeBorder = '#1d4ed8') => {
    if (!btn) return;
    if (active) {
      btn.style.background = activeBg;
      btn.style.color = '#ffffff';
      btn.style.borderColor = activeBorder;
    } else {
      btn.style.background = '#ffffff';
      btn.style.color = '#334155';
      btn.style.borderColor = '#cbd5e1';
    }
  };

  setBtnStyle(btnSelcuk, provider === 'selcuk');
  setBtnStyle(btnAlliance, provider === 'alliance');
  setBtnStyle(btnIskoop, provider === 'iskoop', '#16a34a', '#15803d');

  if (titleEl) {
    if (provider === 'selcuk') titleEl.innerText = '🏛️ Selçuk Ecza Webdepo (Canlı Hızlı Sipariş & Kampanyalar)';
    else if (provider === 'alliance') titleEl.innerText = '🏥 Alliance Healthcare (Cencora Canlı Hızlı Sipariş & Kampanyalar)';
    else if (provider === 'iskoop') titleEl.innerText = '🟢 İskoop (İstanbul Ecza Koop Canlı SAP Sipariş & Kampanyalar)';
  }

  const barcode = window.lastQueriedBarcode[prefix];
  if (barcode) {
    queryLiveDepoForOffer({ barcode }, prefix, false);
  }
};

// 1. Kullanıcının Depo Giriş Bilgilerini Yükle
async function fetchUserDepoCredentials(prefix = 'admin') {
  try {
    const res = await fetch('/api/user/depo-credentials', { headers: authHeaders() });
    if (!res.ok) return;
    const creds = await res.json();
    const selcuk = creds.selcuk || {};
    const alliance = creds.alliance || {};
    const iskoop = creds.iskoop || {};

    // Selçuk ecza alanları
    const userInput = document.getElementById(prefix === 'admin' ? 'adminSelcukUser' : 'phSelcukUser');
    const passInput = document.getElementById(prefix === 'admin' ? 'adminSelcukPass' : 'phSelcukPass');
    const badge = document.getElementById(prefix === 'admin' ? 'adminSelcukBadge' : 'phSelcukBadge');

    if (userInput) userInput.value = selcuk.username || '';
    if (passInput) passInput.value = selcuk.password || '';
    if (badge) {
      const hasSelcuk = Boolean(selcuk.username);
      badge.innerText = hasSelcuk ? (selcuk.status === 'CONNECTED' ? '● Aktif / Bağlı' : '● Hazır') : '○ Tanımlı Değil';
      badge.style.background = hasSelcuk ? '#e8fff3' : '#f1f5f9';
      badge.style.color = hasSelcuk ? '#50cd89' : '#64748b';
    }

    // Alliance Healthcare alanları
    const alCodeInput = document.getElementById(prefix === 'admin' ? 'adminAllianceCode' : 'phAllianceCode');
    const alUserInput = document.getElementById(prefix === 'admin' ? 'adminAllianceUser' : 'phAllianceUser');
    const alPassInput = document.getElementById(prefix === 'admin' ? 'adminAlliancePass' : 'phAlliancePass');
    const alBadge = document.getElementById(prefix === 'admin' ? 'adminAllianceBadge' : 'phAllianceBadge');

    if (alCodeInput) alCodeInput.value = alliance.pharmacyCode || alliance.eczaneKodu || '';
    if (alUserInput) alUserInput.value = alliance.username || '';
    if (alPassInput) alPassInput.value = alliance.password || '';
    if (alBadge) {
      const hasAlliance = Boolean(alliance.username);
      alBadge.innerText = hasAlliance ? (alliance.status === 'CONNECTED' ? '● Aktif / Bağlı' : '● Hazır') : '○ Tanımlı Değil';
      alBadge.style.background = hasAlliance ? '#e8fff3' : '#f1f5f9';
      alBadge.style.color = hasAlliance ? '#50cd89' : '#64748b';
    }

    // İskoop alanları
    const iskUserInput = document.getElementById(prefix === 'admin' ? 'adminIskoopUser' : 'phIskoopUser');
    const iskPassInput = document.getElementById(prefix === 'admin' ? 'adminIskoopPass' : 'phIskoopPass');
    const iskBadge = document.getElementById(prefix === 'admin' ? 'adminIskoopBadge' : 'phIskoopBadge');

    if (iskUserInput) iskUserInput.value = iskoop.username || '';
    if (iskPassInput) iskPassInput.value = iskoop.password || '';
    if (iskBadge) {
      const hasIskoop = Boolean(iskoop.username);
      iskBadge.innerText = hasIskoop ? (iskoop.status === 'CONNECTED' ? '● Aktif / Bağlı' : '● Hazır') : '○ Tanımlı Değil';
      iskBadge.style.background = hasIskoop ? '#e8fff3' : '#f1f5f9';
      iskBadge.style.color = hasIskoop ? '#50cd89' : '#64748b';
    }
  } catch (err) {
    console.error('Depo kimlik bilgisi yükleme hatası:', err);
  }
}

// 2. Kullanıcının Selçuk Depo Bilgilerini Kaydet
async function handleSaveSelcukCreds(e, prefix = 'admin') {
  e.preventDefault();
  const username = document.getElementById(prefix === 'admin' ? 'adminSelcukUser' : 'phSelcukUser').value.trim();
  const password = document.getElementById(prefix === 'admin' ? 'adminSelcukPass' : 'phSelcukPass').value;
  const statusBox = document.getElementById(prefix === 'admin' ? 'adminSelcukStatusBox' : 'phSelcukStatusBox');

  if (!username || !password) {
    alert('Kullanıcı adı ve şifre zorunludur.');
    return;
  }

  try {
    const payload = {
      selcuk: {
        enabled: true,
        username,
        password,
        status: 'CONNECTED',
        lastUpdated: new Date().toISOString()
      }
    };
    const res = await fetch('/api/user/depo-credentials', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(payload)
    });
    const d = await res.json();
    if (d.success) {
      if (statusBox) {
        statusBox.style.display = 'block';
        statusBox.style.background = '#e8fff3';
        statusBox.style.border = '1px solid #bbf7d0';
        statusBox.style.color = '#166534';
        statusBox.innerText = '✅ Selçuk Ecza Deposu giriş bilgileriniz başarıyla kaydedildi!';
      }
      const accBadge = document.getElementById(prefix === 'admin' ? 'adminDepoAccountBadge' : 'phDepoAccountBadge');
      if (accBadge && window.currentDepoProvider[prefix] === 'selcuk') accBadge.innerText = `Kullanıcı: ${username}`;
      alert('Selçuk Ecza Deposu giriş bilgileriniz şahsi hesabınıza kaydedildi.');
    } else {
      alert('Kayıt hatası: ' + (d.error || 'Bilinmeyen hata'));
    }
  } catch (err) {
    alert('Sunucu hatası: ' + err.message);
  }
}

// 2.1 Kullanıcının Alliance Healthcare Bilgilerini Kaydet
window.handleSaveAllianceCreds = async function(e, prefix = 'admin') {
  if (e) e.preventDefault();
  const pharmacyCode = document.getElementById(prefix === 'admin' ? 'adminAllianceCode' : 'phAllianceCode').value.trim();
  const username = document.getElementById(prefix === 'admin' ? 'adminAllianceUser' : 'phAllianceUser').value.trim();
  const password = document.getElementById(prefix === 'admin' ? 'adminAlliancePass' : 'phAlliancePass').value;
  const statusBox = document.getElementById(prefix === 'admin' ? 'adminAllianceStatusBox' : 'phAllianceStatusBox');

  if (!pharmacyCode || !username || !password) {
    alert('Eczane kodu, kullanıcı adı ve şifre zorunludur.');
    return;
  }

  try {
    const payload = {
      alliance: {
        enabled: true,
        pharmacyCode,
        username,
        password,
        status: 'CONNECTED',
        lastUpdated: new Date().toISOString()
      }
    };
    const res = await fetch('/api/user/depo-credentials', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(payload)
    });
    const d = await res.json();
    if (d.success) {
      if (statusBox) {
        statusBox.style.display = 'block';
        statusBox.style.background = '#e8fff3';
        statusBox.style.border = '1px solid #bbf7d0';
        statusBox.style.color = '#166534';
        statusBox.innerText = '✅ Alliance Healthcare giriş bilgileriniz başarıyla kaydedildi!';
      }
      const accBadge = document.getElementById(prefix === 'admin' ? 'adminDepoAccountBadge' : 'phDepoAccountBadge');
      if (accBadge && window.currentDepoProvider[prefix] === 'alliance') accBadge.innerText = `Kullanıcı: ${pharmacyCode} - ${username}`;
      alert('Alliance Healthcare (Cencora) giriş bilgileriniz kaydedildi.');
    } else {
      alert('Kayıt hatası: ' + (d.error || 'Bilinmeyen hata'));
    }
  } catch (err) {
    alert('Sunucu hatası: ' + err.message);
  }
};

// 2.2 Kullanıcının İskoop Bilgilerini Kaydet
window.handleSaveIskoopCreds = async function(e, prefix = 'admin') {
  if (e) e.preventDefault();
  const username = document.getElementById(prefix === 'admin' ? 'adminIskoopUser' : 'phIskoopUser').value.trim();
  const password = document.getElementById(prefix === 'admin' ? 'adminIskoopPass' : 'phIskoopPass').value;
  const statusBox = document.getElementById(prefix === 'admin' ? 'adminIskoopStatusBox' : 'phIskoopStatusBox');

  if (!username || !password) {
    alert('Ortak numarası ve şifre zorunludur.');
    return;
  }

  try {
    const payload = {
      iskoop: {
        enabled: true,
        username,
        password,
        status: 'CONNECTED',
        lastUpdated: new Date().toISOString()
      }
    };
    const res = await fetch('/api/user/depo-credentials', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(payload)
    });
    const d = await res.json();
    if (d.success) {
      if (statusBox) {
        statusBox.style.display = 'block';
        statusBox.style.background = '#e8fff3';
        statusBox.style.border = '1px solid #bbf7d0';
        statusBox.style.color = '#166534';
        statusBox.innerText = '✅ İskoop giriş bilgileriniz başarıyla kaydedildi!';
      }
      const accBadge = document.getElementById(prefix === 'admin' ? 'adminDepoAccountBadge' : 'phDepoAccountBadge');
      if (accBadge && window.currentDepoProvider[prefix] === 'iskoop') accBadge.innerText = `Kullanıcı: ${username}`;
      alert('İskoop (İstanbul Ecza Koop) giriş bilgileriniz kaydedildi.');
    } else {
      alert('Kayıt hatası: ' + (d.error || 'Bilinmeyen hata'));
    }
  } catch (err) {
    alert('Sunucu hatası: ' + err.message);
  }
};

// 3. Depo Bağlantısını Test Et (Selçuk, Alliance veya İskoop)
async function testDepoConnection(warehouse = 'selcuk', prefix = 'admin') {
  let payload = { warehouse };
  let statusBox;

  if (warehouse === 'alliance') {
    const pharmacyCode = document.getElementById(prefix === 'admin' ? 'adminAllianceCode' : 'phAllianceCode')?.value.trim();
    const username = document.getElementById(prefix === 'admin' ? 'adminAllianceUser' : 'phAllianceUser')?.value.trim();
    const password = document.getElementById(prefix === 'admin' ? 'adminAlliancePass' : 'phAlliancePass')?.value;
    statusBox = document.getElementById(prefix === 'admin' ? 'adminAllianceStatusBox' : 'phAllianceStatusBox');
    payload.pharmacyCode = pharmacyCode;
    payload.username = username;
    payload.password = password;
  } else if (warehouse === 'iskoop') {
    const username = document.getElementById(prefix === 'admin' ? 'adminIskoopUser' : 'phIskoopUser')?.value.trim();
    const password = document.getElementById(prefix === 'admin' ? 'adminIskoopPass' : 'phIskoopPass')?.value;
    statusBox = document.getElementById(prefix === 'admin' ? 'adminIskoopStatusBox' : 'phIskoopStatusBox');
    payload.username = username;
    payload.password = password;
  } else {
    const username = document.getElementById(prefix === 'admin' ? 'adminSelcukUser' : 'phSelcukUser')?.value.trim();
    const password = document.getElementById(prefix === 'admin' ? 'adminSelcukPass' : 'phSelcukPass')?.value;
    statusBox = document.getElementById(prefix === 'admin' ? 'adminSelcukStatusBox' : 'phSelcukStatusBox');
    payload.username = username;
    payload.password = password;
  }

  if (statusBox) {
    statusBox.style.display = 'block';
    statusBox.style.background = '#eff6ff';
    statusBox.style.border = '1px solid #bfdbfe';
    statusBox.style.color = '#1e40af';
    statusBox.innerText = `⏳ ${warehouse.toUpperCase()} sistemine bağlanılıyor, lütfen bekleyin...`;
  }

  try {
    const res = await fetch('/api/user/test-depo-connection', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(payload)
    });
    const d = await res.json();
    if (d.success) {
      if (statusBox) {
        statusBox.style.background = '#e8fff3';
        statusBox.style.border = '1px solid #bbf7d0';
        statusBox.style.color = '#166534';
        statusBox.innerText = `✅ ${d.message || 'Bağlantı başarılı! Depo hesabınız doğrulandı.'}`;
      }
    } else {
      if (statusBox) {
        statusBox.style.background = '#fff5f8';
        statusBox.style.border = '1px solid #fecdd3';
        statusBox.style.color = '#991b1b';
        statusBox.innerText = `❌ ${d.error || 'Bağlantı kurulamadı.'}`;
      }
    }
  } catch (err) {
    if (statusBox) {
      statusBox.style.background = '#fff5f8';
      statusBox.style.border = '1px solid #fecdd3';
      statusBox.style.color = '#991b1b';
      statusBox.innerText = `❌ Sunucu iletişim hatası: ${err.message}`;
    }
  }
}

// 4. Teklif Açarken Canlı Depo ve Kampanya Sorgusu
window.lastDepoData = { admin: null, ph: null };
window.selectedDepoIndex = { admin: 0, ph: 0 };
window.lastQueriedBarcode = { admin: '', ph: '' };

async function queryLiveDepoForOffer(item, prefix = 'ph', forceRefresh = false) {
  if (!item || !item.barcode) return;
  const reqSeq = (window._offerFormResetSeq && window._offerFormResetSeq[prefix]) || 0;
  window.lastQueriedBarcode[prefix] = item.barcode;

  const currentProvider = window.currentDepoProvider[prefix] || 'selcuk';
  const boxId = prefix === 'admin' ? 'adminDepoQueryBox' : 'phDepoQueryBox';
  const spinnerId = prefix === 'admin' ? 'adminDepoLoadingSpinner' : 'phDepoLoadingSpinner';
  const contentId = prefix === 'admin' ? 'adminDepoContent' : 'phDepoContent';
  const accountBadgeId = prefix === 'admin' ? 'adminDepoAccountBadge' : 'phDepoAccountBadge';
  const titleEl = document.getElementById(prefix === 'admin' ? 'adminDepoTitle' : 'phDepoTitle');

  if (titleEl) {
    titleEl.innerText = currentProvider === 'alliance' 
      ? '🏥 Alliance Healthcare (Cencora Canlı Hızlı Sipariş & Kampanyalar)'
      : (currentProvider === 'iskoop'
        ? '🟢 İskoop (İstanbul Ecza Koop Canlı SAP Sipariş & Kampanyalar)'
        : '🏛️ Selçuk Ecza Webdepo (Canlı Hızlı Sipariş & Kampanyalar)');
  }

  const box = document.getElementById(boxId);
  const spinner = document.getElementById(spinnerId);
  const content = document.getElementById(contentId);

  if (!box) return;
  box.style.display = 'block';
  if (spinner) spinner.style.display = 'inline';
  if (content) content.style.display = 'none';

  try {
    const res = await fetch('/api/depo/query-product', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ barcode: item.barcode, depoType: currentProvider, forceRefresh })
    });
    if (((window._offerFormResetSeq && window._offerFormResetSeq[prefix]) || 0) !== reqSeq) return;
    if (!res.ok) throw new Error('Depo yanıt vermedi');
    const result = await res.json();
    if (((window._offerFormResetSeq && window._offerFormResetSeq[prefix]) || 0) !== reqSeq) return;
    const data = result.data;
    if (!data) return;

    window.lastDepoData[prefix] = data;
    window.selectedDepoIndex[prefix] = 0; // İlk / en avantajlı kampanyayı seç

    if (spinner) spinner.style.display = 'none';
    if (content) content.style.display = 'block';

    const accBadge = document.getElementById(accountBadgeId);
    if (accBadge) accBadge.innerText = `Kullanıcı: ${data.connectedUser || 'Bağlı'}`;

    renderDepoDataToBox(data, prefix);

  } catch (err) {
    if (((window._offerFormResetSeq && window._offerFormResetSeq[prefix]) || 0) !== reqSeq) return;
    if (spinner) spinner.style.display = 'none';
    if (content) {
      content.style.display = 'block';
      const cList = document.getElementById(prefix === 'admin' ? 'adminDepoCampaigns' : 'phDepoCampaigns');
      if (cList) cList.innerHTML = `<div style="font-size: 12px; color: #ef4444; padding: 8px;">Depo sorgu notu: ${err.message}</div>`;
    }
  }
}

function refreshCurrentDepoQuery(prefix = 'ph') {
  const barcode = window.lastQueriedBarcode[prefix];
  if (!barcode) return;
  queryLiveDepoForOffer({ barcode }, prefix, true);
}

function renderDepoDataToBox(data, prefix = 'ph') {
  const priceValId = prefix === 'admin' ? 'adminDepoPriceVal' : 'phDepoPriceVal';
  const netTutarValId = prefix === 'admin' ? 'adminDepoNetTutarVal' : 'phDepoNetTutarVal';
  const retailPriceValId = prefix === 'admin' ? 'adminDepoRetailPriceVal' : 'phDepoRetailPriceVal';
  const campListId = prefix === 'admin' ? 'adminDepoCampaigns' : 'phDepoCampaigns';

  const pVal = document.getElementById(priceValId);
  if (pVal) pVal.innerText = `₺ ${Number(data.depoPrice || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const nVal = document.getElementById(netTutarValId);
  if (nVal) nVal.innerText = `₺ ${Number(data.netTutar || data.depoPrice || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const rVal = document.getElementById(retailPriceValId);
  if (rVal) rVal.innerText = `₺ ${Number(data.perakendeFiyat || (data.depoPrice * 1.4) || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const cList = document.getElementById(campListId);
  if (!cList) return;

  const campaigns = data.campaigns && data.campaigns.length > 0 ? data.campaigns : [];
  const depoLabel = data.depoType === 'alliance' ? 'Alliance' : 'Selçuk';
  
  const allChoices = [
    ...campaigns,
    {
      title: 'Standart Alım (1+0)',
      al: 1,
      bedava: 0,
      barem: '1+0',
      toplamRakam: 1,
      unitCost: Number(data.netTutar || data.depoPrice),
      unitCostKdvDahil: Number(data.netTutar || data.depoPrice),
      unitCostHaric: Number(data.netDepoPrice || (data.netTutar ? (data.netTutar / 1.10) : data.depoPrice)),
      savingsPercent: 0,
      isStandard: true
    }
  ];

  data._allChoices = allChoices;

  let noCampBanner = '';
  if (campaigns.length === 0) {
    noCampBanner = `
      <div style="grid-column: 1 / -1; background: #fff8dd; border: 1px solid #ffe8a1; border-radius: 6px; padding: 6px 12px; margin-bottom: 6px; font-size: 12px; color: #b45309; display: flex; align-items: center; gap: 6px; font-weight: 600;">
        <span>ℹ️</span>
        <span>Bu ürün için ${depoLabel} deposunda tanımlı bir MF kampanyası bulunmamaktadır. Standart 1+0 şartları geçerlidir.</span>
      </div>
    `;
  }

  cList.innerHTML = noCampBanner + allChoices.map((c, idx) => {
    const isSelected = idx === window.selectedDepoIndex[prefix];
    const kdvMode = getDepoKdvMode(prefix);
    const displayUnitCost = kdvMode === 'dahil' ? (c.unitCostKdvDahil || c.unitCost) : (c.unitCostHaric || c.unitCost);
    const basePrice = kdvMode === 'dahil' ? (data.netTutar || data.depoPrice) : (data.netDepoPrice || data.depoPrice);

    return `
      <div class="depo-campaign-card ${isSelected ? 'selected' : ''}" onclick="selectDepoCampaign('${prefix}', ${idx})">
        <div class="card-head">
          <div class="card-title">${c.barem === '1+0' ? '1+0 Standart Alım' : escapeHtml(c.barem) + ' Kampanyası'}</div>
          <span class="card-badge" style="background: ${isSelected ? '#2563eb' : '#e0f2fe'}; color: ${isSelected ? '#ffffff' : '#0369a1'};">
            ${isSelected ? '✓ SEÇİLDİ' : (c.savingsPercent > 0 ? `%${c.savingsPercent} Kâr` : 'Kampanyasız')}
          </span>
        </div>
        <div style="font-size: 11px; color: #475569; margin-bottom: 4px;">
          ${c.bedava > 0 ? `${c.al} Alana <strong>${c.bedava} MF Hediye</strong> (Toplam ${c.al + c.bedava} Kutu)` : 'Mal Fazlası Yok (1 Kutu)'}
        </div>
        <div style="display: flex; justify-content: space-between; align-items: baseline; margin-top: 4px;">
          <div style="font-size: 11px; color: #64748b;">Birim Maliyet:</div>
          <div class="card-unit-cost" style="color: ${isSelected ? '#2563eb' : '#16a34a'};">
            ₺ ${Number(displayUnitCost).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
        </div>
        <div class="card-formula">
          ${c.bedava > 0 ? (c.formulaStr || `(${c.al} × ₺ ${Number(basePrice).toFixed(2)}) ÷ ${c.al + c.bedava}`) : `1 Kutu ${depoLabel} Net Tutar: ₺ ${Number(basePrice).toFixed(2)}`}
        </div>
      </div>
    `;
  }).join('');

  applySelectedDepoChoice(prefix);
}

function getDepoKdvMode(prefix = 'ph') {
  const radioName = prefix === 'admin' ? 'adminDepoKdvMode' : 'phDepoKdvMode';
  const checked = document.querySelector(`input[name="${radioName}"]:checked`);
  return checked ? checked.value : 'dahil';
}

function selectDepoCampaign(prefix, index) {
  window.selectedDepoIndex[prefix] = index;
  const data = window.lastDepoData[prefix];
  if (data) {
    renderDepoDataToBox(data, prefix);
  }
}

function recalculateSelectedDepoCampaign(prefix = 'ph') {
  const data = window.lastDepoData[prefix];
  if (data) {
    renderDepoDataToBox(data, prefix);
  }
}

function applySelectedDepoChoice(prefix = 'ph') {
  const data = window.lastDepoData[prefix];
  if (!data || !data._allChoices) return;
  const index = window.selectedDepoIndex[prefix] || 0;
  const choice = data._allChoices[index] || data._allChoices[0];

  const anaInputId = prefix === 'admin' ? 'adminOfferAlimSartiAna' : 'offerAlimSartiAna';
  const mfInputId = prefix === 'admin' ? 'adminOfferAlimSartiMf' : 'offerAlimSartiMf';
  const priceIntId = prefix === 'admin' ? 'adminOfferSalePriceInt' : 'offerSalePriceInt';
  const priceDecId = prefix === 'admin' ? 'adminOfferSalePriceDec' : 'offerSalePriceDec';
  const priceHiddenId = prefix === 'admin' ? 'adminOfferSalePrice' : 'offerSalePrice';
  const depoPriceId = prefix === 'admin' ? 'adminOfferDepoPrice' : 'offerDepoPrice';
  const bannerTextId = prefix === 'admin' ? 'adminDepoCalculationText' : 'phDepoCalculationText';

  const kdvMode = getDepoKdvMode(prefix);
  const basePrice = kdvMode === 'dahil' ? (data.netTutar || data.depoPrice) : (data.netDepoPrice || data.depoPrice);
  const choiceCost = kdvMode === 'dahil' ? (choice.unitCostKdvDahil || choice.unitCost || basePrice) : (choice.unitCostHaric || choice.unitCost || basePrice);
  const unitCost = Number(choiceCost);

  const anaEl = document.getElementById(anaInputId);
  const mfEl = document.getElementById(mfInputId);
  if (anaEl) anaEl.value = choice.al || 1;
  if (mfEl) mfEl.value = choice.bedava || 0;

  const dPriceEl = document.getElementById(depoPriceId);
  if (dPriceEl) dPriceEl.value = Number(basePrice).toFixed(2);

  const roundedCost = Math.round(unitCost * 100) / 100;
  const intPart = Math.floor(roundedCost);
  const decPart = Math.round((roundedCost - intPart) * 100);

  const pIntEl = document.getElementById(priceIntId);
  const pDecEl = document.getElementById(priceDecId);
  const pHidden = document.getElementById(priceHiddenId);

  if (pIntEl) pIntEl.value = intPart;
  if (pDecEl) pDecEl.value = String(decPart).padStart(2, '0');
  if (pHidden) pHidden.value = roundedCost.toFixed(2);

  const bannerText = document.getElementById(bannerTextId);
  const depoLabel = data.depoType === 'alliance' ? 'Alliance' : 'Selçuk';
  if (bannerText) {
    if (choice.bedava > 0) {
      const formulaDisplay = choice.formulaStr || `(${choice.al} × ₺ ${Number(basePrice).toFixed(2)}) ÷ ${choice.al + choice.bedava} = ₺ ${roundedCost.toFixed(2)}`;
      bannerText.innerHTML = `<strong>✓ Aktif Kampanya:</strong> ${escapeHtml(choice.barem)} | <strong>Hesaplanan Birim Maliyet:</strong> ${escapeHtml(formulaDisplay)} (${kdvMode === 'dahil' ? 'KDV Dahil' : 'KDV Hariç'}) <span style="margin-left: 8px; font-weight: 600; color: #2563eb;">(Teklife Aktarıldı)</span>`;
    } else {
      bannerText.innerHTML = `<strong>✓ Standart Alım (1+0 - Kampanya Yok):</strong> ${depoLabel} Net Tutar = <span style="font-weight: 800; color: #16a34a; font-size: 13px;">₺ ${roundedCost.toFixed(2)}</span> (${kdvMode === 'dahil' ? 'KDV Dahil' : 'KDV Hariç'}) <span style="margin-left: 8px; font-weight: 600; color: #2563eb;">(Teklife Aktarıldı)</span>`;
    }
  }

  if (prefix === 'admin' && typeof calcAdminOffer === 'function') calcAdminOffer();
  if (prefix === 'ph' && typeof calcOffer === 'function') calcOffer();
}

// ==================== ITS KAREKOD NOTEPAD SİSTEMİ ====================
let currentItsShipment = null;

window.openItsNotepadModal = function(transactionKey, isReadOnly = false) {
  let list = myDeliveriesCache || [];
  let item = list.find(s => (s.key === transactionKey || String(s.id) === String(transactionKey)));
  if (!item && myPurchasesCache) {
    item = myPurchasesCache.find(p => (p.key === transactionKey || String(p.id) === String(transactionKey)));
  }
  if (!item) {
    alert('Gönderim kaydı bulunamadı.');
    return;
  }
  currentItsShipment = item;

  const modal = document.getElementById('modalItsNotepad');
  if (!modal) return;

  const txKeyInput = document.getElementById('itsNotepadTxKey');
  if (txKeyInput) txKeyInput.value = item.key || item.id;

  const subTitleEl = document.getElementById('itsNotepadSubtitle');
  if (subTitleEl) {
    subTitleEl.innerText = `${item.productName || item.product || '-'} | ${item.quantity || 1} Kutu | Alıcı: ${item.buyer || '-'}`;
  }

  const targetEl = document.getElementById('itsNotepadTargetKutu');
  if (targetEl) targetEl.innerText = `${item.quantity || 1} Kutu`;

  const textarea = document.getElementById('itsNotepadTextarea');
  const alertEl = document.getElementById('itsNotepadAlert');
  if (alertEl) alertEl.style.display = 'none';

  // Mevcut kayıtlı karekodlar varsa doldur
  let initialText = '';
  if (Array.isArray(item.itsBarcodes) && item.itsBarcodes.length > 0) {
    initialText = item.itsBarcodes.join('\n');
  } else if (item.itsBarcodesText) {
    initialText = item.itsBarcodesText;
  }
  if (textarea) {
    textarea.value = initialText;
    textarea.readOnly = isReadOnly;
  }

  const actionButtons = document.getElementById('itsNotepadActionButtons');
  if (actionButtons) {
    actionButtons.style.display = isReadOnly ? 'none' : 'flex';
  }

  // Karşı Eczane GLN Bilgisini Göster
  const counterparty = isReadOnly ? (item.seller || item.ekleyen || '') : (item.buyer || item.katilan || '');
  const roleLabelEl = document.getElementById('itsCounterpartyRoleLabel');
  const glnEl = document.getElementById('itsCounterpartyGlnText');
  if (roleLabelEl) roleLabelEl.innerText = isReadOnly ? 'Gönderici GLN' : 'Alıcı GLN';
  if (glnEl) {
    const map = window.cachedGlnMap || {};
    const foundGln = map[counterparty] || map[(counterparty || '').toLowerCase().trim()] || '-';
    glnEl.innerText = foundGln;
  }

  window.handleItsNotepadInput();

  modal.classList.add('active');
  if (!isReadOnly && textarea) {
    setTimeout(() => textarea.focus(), 150);
  }
};

window.closeItsNotepadModal = function() {
  const modal = document.getElementById('modalItsNotepad');
  if (modal) modal.classList.remove('active');
  currentItsShipment = null;
};

window.parseGs1ExpiryClient = function(lines) {
  for (const raw of lines) {
    const m = raw.match(/\(17\)(\d{2})(\d{2})(\d{2})/) || raw.match(/^01\d{14}17(\d{2})(\d{2})(\d{2})/);
    if (m) {
      const year = 2000 + parseInt(m[1], 10);
      const mm = parseInt(m[2], 10);
      let dd = parseInt(m[3], 10);
      if (mm >= 1 && mm <= 12) {
        if (dd === 0) dd = new Date(year, mm, 0).getDate();
        return `${year}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
      }
    }
  }
  return null;
};

window.deduplicateItsNotepad = function() {
  const textarea = document.getElementById('itsNotepadTextarea');
  if (!textarea || textarea.readOnly) return;
  const unique = Array.from(new Set(textarea.value.split('\n').map(l => l.trim()).filter(Boolean)));
  textarea.value = unique.join('\n');
  window.handleItsNotepadInput();
};

window.handleItsNotepadInput = function() {
  const textarea = document.getElementById('itsNotepadTextarea');
  const targetKutu = currentItsShipment ? (currentItsShipment.quantity || 1) : 1;
  const rawText = textarea ? textarea.value : '';

  const lines = rawText.split('\n').map(l => l.trim()).filter(Boolean);
  const uniqueSet = new Set(lines);
  const uniqueCount = uniqueSet.size;
  const dupCount = lines.length - uniqueCount;

  const countEl = document.getElementById('itsNotepadCurrentCount');
  if (countEl) countEl.innerText = `${uniqueCount} Karekod`;

  const smartBar = document.getElementById('itsSmartLiveBar');
  const detectedExpiry = window.parseGs1ExpiryClient(lines);
  if (smartBar) {
    if (dupCount > 0) {
      smartBar.style.display = 'flex';
      smartBar.style.background = '#fef2f2';
      smartBar.style.border = '1px solid #fca5a5';
      smartBar.style.color = '#b91c1c';
      smartBar.innerHTML = `
        <span>🚨 DİKKAT: <strong>${dupCount} adet mükerrer (aynı kutu)</strong> karekod okutuldu!</span>
        <button type="button" onclick="deduplicateItsNotepad()" style="background:#dc2626;color:#fff;border:none;border-radius:5px;padding:3px 10px;font-size:11px;font-weight:700;cursor:pointer;">✨ Çiftleri Temizle</button>
      `;
    } else if (detectedExpiry) {
      smartBar.style.display = 'flex';
      smartBar.style.background = '#eff6ff';
      smartBar.style.border = '1px solid #93c5fd';
      smartBar.style.color = '#1e40af';
      smartBar.innerHTML = `<span>📅 GS1 Karekoddan Otomatik Okunan Miad: <strong>${detectedExpiry}</strong></span>`;
    } else {
      smartBar.style.display = 'none';
    }
  }

  const statusBadge = document.getElementById('itsNotepadStatusBadge');
  if (statusBadge) {
    if (uniqueCount === 0) {
      statusBadge.style.background = '#fef9c3';
      statusBadge.style.color = '#854d0e';
      statusBadge.innerText = '⏳ Karekod Bekleniyor';
    } else if (uniqueCount === targetKutu) {
      statusBadge.style.background = '#dcfce7';
      statusBadge.style.color = '#15803d';
      statusBadge.innerText = `✅ Tamamlandı (${uniqueCount}/${targetKutu} Kutu)`;
    } else if (uniqueCount < targetKutu) {
      statusBadge.style.background = '#fed7aa';
      statusBadge.style.color = '#9a3412';
      statusBadge.innerText = `⚠️ Eksik: ${targetKutu - uniqueCount} Karekod Daha Gerekli`;
    } else {
      statusBadge.style.background = '#e0f2fe';
      statusBadge.style.color = '#0369a1';
      statusBadge.innerText = `ℹ️ ${uniqueCount}/${targetKutu} Kutu (${uniqueCount - targetKutu} Fazla Okutuldu)`;
    }
  }
};

window.copyCounterpartyGln = function() {
  const gln = document.getElementById('itsCounterpartyGlnText')?.innerText?.trim();
  if (!gln || gln === '-') {
    alert('GLN numarası bulunamadı.');
    return;
  }
  navigator.clipboard?.writeText(gln);
  alert(`✅ Eczane GLN Kodu kopyalandı: ${gln}`);
};

window.downloadItsNotepadTxt = function() {
  const textarea = document.getElementById('itsNotepadTextarea');
  const lines = Array.from(new Set((textarea ? textarea.value : '').split('\n').map(l => l.trim()).filter(Boolean)));
  if (lines.length === 0) {
    alert('İndirilecek karekod bulunamadı.');
    return;
  }
  const prod = (currentItsShipment?.productName || currentItsShipment?.product || 'TAKAS_ITS').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 30);
  const gln = document.getElementById('itsCounterpartyGlnText')?.innerText?.trim() || '';
  const blob = new Blob([lines.join('\r\n') + '\r\n'], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ITS_${prod}_${gln !== '-' ? gln + '_' : ''}${lines.length}Adet.txt`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

window.copyItsNotepadToClipboard = function() {
  const textarea = document.getElementById('itsNotepadTextarea');
  const text = textarea ? textarea.value.trim() : '';
  if (!text) {
    alert('Kopyalanacak karekod bulunamadı.');
    return;
  }
  window.safeCopyText(text, 'Tüm ITS karekodları panoya kopyalandı! Eczane programınıza veya ITS portalına doğrudan yapıştırabilirsiniz.');
};

window.clearItsNotepad = function() {
  const textarea = document.getElementById('itsNotepadTextarea');
  if (!textarea || textarea.readOnly) return;
  if (!textarea.value.trim()) return;
  if (confirm('Notepaddeki tüm karekodlar temizlensin mi?')) {
    textarea.value = '';
    window.handleItsNotepadInput();
    textarea.focus();
  }
};

window.submitItsNotepad = async function(andSend = false) {
  const key = document.getElementById('itsNotepadTxKey')?.value;
  const textarea = document.getElementById('itsNotepadTextarea');
  const rawText = textarea ? textarea.value.trim() : '';
  const lines = rawText.split('\n').map(l => l.trim()).filter(Boolean);

  if (!key) {
    alert('Gönderim kaydı seçilmedi.');
    return;
  }

  const alertEl = document.getElementById('itsNotepadAlert');
  if (alertEl) alertEl.style.display = 'none';

  try {
    if (andSend) {
      // Önce karekodları kaydet, ardından Depo mu Plasiyer mi seçim penceresini aç!
      const res = await fetch('/api/market/shipments/its', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          transactionKey: key,
          itsBarcodes: lines,
          itsBarcodesText: rawText
        })
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || 'Karekod kaydedilemedi');

      window.closeItsNotepadModal();
      await fetchMyDeliveries(true);
      if (typeof handleSendShipment === 'function') {
        handleSendShipment(key);
      }
    } else {
      // Yalnızca karekodları kaydet
      const res = await fetch('/api/market/shipments/its', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          transactionKey: key,
          itsBarcodes: lines,
          itsBarcodesText: rawText
        })
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || 'Kaydedilemedi');

      alert(`✅ ${lines.length} adet ITS karekodu notepade kaydedildi! Kargoya vereceğiniz zaman doğrudan "Gönder" diyebilirsiniz.`);
      window.closeItsNotepadModal();
      await fetchMyDeliveries(true);
      if (typeof fetchPharmacyDeliveries === 'function') fetchPharmacyDeliveries();
    }
  } catch (err) {
    if (alertEl) {
      alertEl.style.display = 'block';
      alertEl.style.background = '#fff5f8';
      alertEl.style.color = '#f1416c';
      alertEl.style.border = '1px solid #fecdd3';
      alertEl.innerText = 'Hata: ' + err.message;
    } else {
      alert('Hata: ' + err.message);
    }
  }
};

window.copyBuyerItsBarcodes = function(transactionKey) {
  let item = null;
  if (myPurchasesCache) {
    item = myPurchasesCache.find(p => (p.key === transactionKey || String(p.id) === String(transactionKey)));
  }
  if (!item && myDeliveriesCache) {
    item = myDeliveriesCache.find(p => (p.key === transactionKey || String(p.id) === String(transactionKey)));
  }
  if (!item) {
    alert('Kayıt bulunamadı.');
    return;
  }

  let text = '';
  if (Array.isArray(item.itsBarcodes) && item.itsBarcodes.length > 0) {
    text = item.itsBarcodes.join('\n');
  } else if (item.itsBarcodesText) {
    text = item.itsBarcodesText;
  }

  if (!text) {
    alert('Satıcı henüz bu paket için ITS karekodu girmemiş.');
    return;
  }

  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => {
      alert(`✅ "${item.productName || item.product}" ürününe ait ${item.itsBarcodes ? item.itsBarcodes.length : ''} adet ITS karekodu panoya kopyalandı!\nDoğrudan eczane programınıza veya ITS'ye yapıştırabilirsiniz.`);
    }).catch(() => {
      prompt('Lütfen aşağıdaki karekod metnini kopyalayın:', text);
    });
  } else {
    prompt('Lütfen aşağıdaki karekod metnini kopyalayın:', text);
  }
};

window.addEventListener('click', (e) => {
  const itsModal = document.getElementById('modalItsNotepad');
  if (e.target === itsModal) window.closeItsNotepadModal();
  const auditModal = document.getElementById('modalAdminLoginAudit');
  if (e.target === auditModal) window.closeAdminLoginAuditModal();
  const shipModal = document.getElementById('modalSendShipmentMethod');
  if (e.target === shipModal) window.closeSendShipmentModal();
});

// ==================== ADMİN ŞİFRE & GİRİŞ TAKİP SİSTEMİ ====================

let globalAuditList = [];

window.openAdminLoginAuditModal = async function() {
  const modal = document.getElementById('modalAdminLoginAudit');
  if (!modal) return;
  modal.style.display = 'flex';
  const tbody = document.getElementById('auditTableBody');
  tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; padding: 25px; color: #64748b;">Yükleniyor...</td></tr>';

  try {
    const res = await fetch('/api/admin/pharmacy-logins', {
      headers: authHeaders()
    });
    if (!res.ok) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; padding: 25px; color: #ef4444;">Yetkisiz erişim veya sunucu hatası.</td></tr>';
      return;
    }
    const data = await res.json();
    globalAuditList = data.pharmacies || [];
    renderAuditTable(globalAuditList);
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; padding: 25px; color: #ef4444;">Bağlantı hatası: ${err.message}</td></tr>`;
  }
};

window.closeAdminLoginAuditModal = function() {
  const modal = document.getElementById('modalAdminLoginAudit');
  if (modal) modal.style.display = 'none';
};

function renderAuditTable(list) {
  const tbody = document.getElementById('auditTableBody');
  if (!tbody) return;

  const total = list.length;
  const loggedInCount = list.filter(p => p.hasLoggedIn).length;
  const pendingCount = total - loggedInCount;

  const totalBadge = document.getElementById('auditTotalCount');
  if (totalBadge) totalBadge.innerText = `Toplam: ${total} Eczane`;
  const loggedBadge = document.getElementById('auditLoggedInCount');
  if (loggedBadge) loggedBadge.innerText = `Giriş Yapan: ${loggedInCount}`;
  const pendingBadge = document.getElementById('auditPendingCount');
  if (pendingBadge) pendingBadge.innerText = `Henüz Girmeyen: ${pendingCount}`;

  if (list.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" style="text-align: center; padding: 25px; color: #64748b;">Kayıt bulunamadı.</td></tr>';
    return;
  }

  tbody.innerHTML = list.map((p, idx) => {
    const isLogged = p.hasLoggedIn;
    const statusBadge = isLogged 
      ? `<span style="background: #dcfce7; color: #16a34a; padding: 3px 8px; border-radius: 4px; font-weight: 700; font-size: 11px;">✅ Girdi (${p.loginCount} kez)</span>`
      : `<span style="background: #f1f5f9; color: #64748b; padding: 3px 8px; border-radius: 4px; font-weight: 600; font-size: 11px;">⏳ Henüz Girmedi</span>`;

    let lastLoginText = '-';
    if (p.lastLoginAt) {
      const d = new Date(p.lastLoginAt);
      lastLoginText = d.toLocaleDateString('tr-TR') + ' ' + d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
    }

    return `
      <tr style="border-bottom: 1px solid #f1f5f9; ${isLogged ? 'background: #f8fafc;' : ''}">
        <td style="padding: 9px 8px; color: #94a3b8; font-size: 12px;">${idx + 1}</td>
        <td style="padding: 9px 10px; font-weight: 700; color: #1e293b;">${p.pharmacyName}</td>
        <td style="padding: 9px 10px; color: #64748b; font-size: 12px;">${p.email}</td>
        <td style="padding: 9px 10px; text-align: center;">
          <code style="background: #f1f5f9; color: #0284c7; padding: 3px 8px; border-radius: 4px; font-weight: 800; font-size: 14px; border: 1px solid #bae6fd;">${p.testPin}</code>
        </td>
        <td style="padding: 9px 10px; text-align: center;">${statusBadge}</td>
        <td style="padding: 9px 10px; text-align: center; color: #475569; font-size: 12px;">${lastLoginText}</td>
        <td style="padding: 9px 10px; text-align: center;">
          <button onclick="copyPharmacyPassword('${escapeHtml(p.pharmacyName)}', '${p.testPin}')" class="btn btn-sm" style="background: #2563eb; color: #fff; font-size: 11px; padding: 4px 10px; border-radius: 4px; border: none; cursor: pointer; display: inline-flex; align-items: center; gap: 4px;">
            📋 Kopyala
          </button>
        </td>
      </tr>
    `;
  }).join('');
}

window.copyPharmacyPassword = function(pharmacyName, pin) {
  const msg = `Merhaba ${pharmacyName},\nEczane Takas Test Portalı size özel şifreniz: ${pin}\n\nGiriş Adresi: https://eczane-takas-test.onrender.com\n(Listeden eczanenizi seçip bu şifre ile giriş yapabilirsiniz)`;
  window.safeCopyText(msg, `✅ ${pharmacyName} için hazır WhatsApp bilgilendirme mesajı panoya kopyalandı!\nDoğrudan WhatsApp'a yapıştırıp gönderebilirsiniz.`);
};

window.filterAuditTable = function() {
  const q = (document.getElementById('auditSearchInput')?.value || '').toLowerCase().trim();
  if (!q) {
    renderAuditTable(globalAuditList);
    return;
  }
  const filtered = globalAuditList.filter(p => 
    p.pharmacyName.toLowerCase().includes(q) || 
    p.email.toLowerCase().includes(q)
  );
  renderAuditTable(filtered);
};

// ==========================================
// 1. ORANTISAL TAMAMLAMA İŞLEMLERİ
// ==========================================
window.openScaleProportionallyModal = function(offerId, product, currentRez, kalan, targetQty) {
  document.getElementById('scaleOfferId').value = offerId;
  document.getElementById('scaleProductTitle').innerText = product;
  document.getElementById('scaleCurrentQty').innerText = `${currentRez} Kutu`;
  document.getElementById('scaleTargetQty').innerText = `${targetQty} Kutu`;
  document.getElementById('scaleTargetInput').value = targetQty;
  document.getElementById('scaleErrorMsg').style.display = 'none';
  document.getElementById('modalScaleProportionally').style.display = 'flex';
};

window.closeScaleProportionallyModal = function() {
  document.getElementById('modalScaleProportionally').style.display = 'none';
};

window.confirmScaleProportionally = async function() {
  const offerId = document.getElementById('scaleOfferId').value;
  const targetQuantity = parseInt(document.getElementById('scaleTargetInput').value, 10);
  const errEl = document.getElementById('scaleErrorMsg');

  if (!targetQuantity || targetQuantity <= 0) {
    errEl.innerText = 'Geçerli bir hedef kutu adedi giriniz.';
    errEl.style.display = 'block';
    return;
  }

  try {
    const res = await fetch('/api/market/offers/scale-proportionally', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ offerId, targetQuantity })
    });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || 'Orantısal tamamlama başarısız oldu');

    alert(`✅ ${result.message}\nKatılımcıların kutuları orantısal olarak güncellendi ve canlı bakiyelere yansıtıldı.`);
    closeScaleProportionallyModal();
    if (typeof fetchMyOffers === 'function') fetchMyOffers(true);
    if (typeof fetchLiveTrueData === 'function') fetchLiveTrueData();
  } catch (err) {
    errEl.innerText = err.message;
    errEl.style.display = 'block';
  }
};

// ==========================================
// 2. BAREM FARK FİŞİ İŞLEMLERİ
// ==========================================
window.openSettleBaremDiffModal = function(offerId, product, totalShipped) {
  document.getElementById('settleDiffOfferId').value = offerId;
  document.getElementById('settleDiffProductTitle').innerText = `${product} (Toplam Dağıtılan: ${totalShipped} Kutu)`;
  document.getElementById('settleDiffUnitInput').value = '9.00';
  document.getElementById('settleDiffErrorMsg').style.display = 'none';
  document.getElementById('modalSettleBaremDiff').style.display = 'flex';
};

window.closeSettleBaremDiffModal = function() {
  document.getElementById('modalSettleBaremDiff').style.display = 'none';
};

window.confirmSettleBaremDiff = async function() {
  const offerId = document.getElementById('settleDiffOfferId').value;
  const unitDifference = parseFloat(document.getElementById('settleDiffUnitInput').value);
  const actualBarem = document.getElementById('settleDiffActualBarem').value.trim();
  const errEl = document.getElementById('settleDiffErrorMsg');

  if (!unitDifference || unitDifference <= 0) {
    errEl.innerText = 'Lütfen kutu başı geçerli bir maliyet fark tutarı giriniz (örn: 9.00).';
    errEl.style.display = 'block';
    return;
  }

  try {
    const res = await fetch('/api/market/offers/settle-barem-diff', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ offerId, unitDifference, actualBarem })
    });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || 'Barem fark fişi oluşturulamadı');

    alert(`✅ ${result.message}\nOluşan fark fişleri resmi cari kayıtlara ve ana site senkronizasyon kuyruğuna eklendi.`);
    closeSettleBaremDiffModal();
    if (typeof fetchMyOffers === 'function') fetchMyOffers(true);
    if (typeof fetchLiveTrueData === 'function') fetchLiveTrueData();
  } catch (err) {
    errEl.innerText = err.message;
    errEl.style.display = 'block';
  }
};

// ==========================================
// 3. ANA SİTE SENKRONİZASYON (AUDIT LOG)
// ==========================================
window.openSyncAuditModal = async function() {
  document.getElementById('modalSyncAudit').style.display = 'flex';
  const tbody = document.getElementById('tbodySyncAuditList');
  tbody.innerHTML = '<tr><td colspan="6" class="text-center py-4" style="color: #94a3b8;">Kayıtlar getiriliyor...</td></tr>';

  try {
    const res = await fetch('/api/market/sync-audit', { headers: authHeaders() });
    const logs = await res.json();
    if (!logs || logs.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="text-center py-4" style="color: #94a3b8;">Henüz ana site işlem kaydı bulunmamaktadır.</td></tr>';
      return;
    }

    tbody.innerHTML = logs.map(l => {
      let badgeBg = '#dcfce7';
      let badgeColor = '#16a34a';
      if (l.status === 'FAILED') { badgeBg = '#fee2e2'; badgeColor = '#ef4444'; }
      if (l.status === 'PENDING') { badgeBg = '#fef3c7'; badgeColor = '#d97706'; }

      let actName = l.action;
      if (l.action === 'OFFER_CREATE') actName = '➕ Teklif Açılışı';
      if (l.action === 'OFFER_JOIN') actName = '🛒 Teklif Katılımı';
      if (l.action === 'PROPORTIONAL_SCALE') actName = '⚡ Orantısal Tamamlama';
      if (l.action === 'BAREM_DIFF_SETTLEMENT') actName = '⚖️ Barem Fark Fişi';

      const d = new Date(l.timestamp);
      const timeStr = d.toLocaleDateString('tr-TR') + ' ' + d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });

      return `
        <tr style="border-bottom: 1px solid #f1f5f9;">
          <td style="padding: 10px; color: #64748b; font-size: 11px;">${timeStr}</td>
          <td style="padding: 10px; font-weight: 700; color: #1e293b;">${actName}</td>
          <td style="padding: 10px; color: #334155; font-weight: 600;">${escapeHtml(l.pharmacyName)}</td>
          <td style="padding: 10px; color: #475569;">${escapeHtml(l.details)}</td>
          <td style="padding: 10px;"><code>${escapeHtml(l.refCode || '-')}</code></td>
          <td style="padding: 10px;">
            <span style="background: ${badgeBg}; color: ${badgeColor}; font-weight: 700; padding: 2px 8px; border-radius: 4px; font-size: 11px;">${l.status}</span>
          </td>
        </tr>
      `;
    }).join('');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="6" class="text-center py-4" style="color: #ef4444;">Hata: ${err.message}</td></tr>`;
  }
};

window.closeSyncAuditModal = function() {
  document.getElementById('modalSyncAudit').style.display = 'none';
};

// ==========================================
// 4. KİMLİK KASASI (eczanetakas.com) YÖNETİMİ
// ==========================================
window.loadExternalCredentials = async function() {
  try {
    const res = await fetch('/api/user/external-credentials', { headers: authHeaders() });
    if (!res.ok) return;
    const cred = await res.json();
    const emailInput = document.getElementById('inputExternalEmail');
    const badge = document.getElementById('phExternalBadge');

    if (cred.hasCredentials) {
      if (emailInput) emailInput.value = cred.externalEmail || '';
      if (badge) {
        badge.innerText = '● Kasa Aktif (AES-256)';
        badge.style.background = '#e8fff3';
        badge.style.color = '#50cd89';
      }
    }
  } catch (e) {}
};

window.handleSaveExternalCredentials = async function(e, mode = 'ph') {
  e.preventDefault();
  const isAdm = mode === 'admin';
  const emailInput = isAdm ? document.getElementById('adminInputExternalEmail') : document.getElementById('inputExternalEmail');
  const passInput = isAdm ? document.getElementById('adminInputExternalPassword') : document.getElementById('inputExternalPassword');
  const msgEl = isAdm ? document.getElementById('adminExternalCredsStatusMsg') : document.getElementById('externalCredsStatusMsg');

  const externalEmail = emailInput.value.trim();
  const externalPassword = passInput.value;

  try {
    const res = await fetch('/api/user/external-credentials', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ externalEmail, externalPassword })
    });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || 'Kaydedilemedi');

    msgEl.style.background = '#dcfce7';
    msgEl.style.color = '#15803d';
    msgEl.innerText = `✅ ${result.message}`;
    msgEl.style.display = 'block';

    const badge = document.getElementById(isAdm ? 'adminExternalBadge' : 'phExternalBadge');
    if (badge) {
      badge.innerText = '● Kasa Aktif (AES-256)';
      badge.style.background = '#e8fff3';
      badge.style.color = '#50cd89';
    }
  } catch (err) {
    msgEl.style.background = '#fee2e2';
    msgEl.style.color = '#b91c1c';
    msgEl.innerText = `Hata: ${err.message}`;
    msgEl.style.display = 'block';
  }
};

window.testExternalCredentials = async function(mode = 'ph') {
  const isAdm = mode === 'admin';
  const msgEl = document.getElementById(isAdm ? 'adminExternalCredsStatusMsg' : 'externalCredsStatusMsg');
  msgEl.style.background = '#e0f2fe';
  msgEl.style.color = '#0369a1';
  msgEl.innerText = '🔄 eczanetakas.com sunucuları ile bağlantı testi yapılıyor...';
  msgEl.style.display = 'block';

  try {
    const res = await fetch('/api/user/test-external-credentials', {
      method: 'POST',
      headers: authHeaders()
    });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || 'Bağlantı testi başarısız');

    msgEl.style.background = '#dcfce7';
    msgEl.style.color = '#15803d';
    msgEl.innerText = `✅ ${result.message}`;
  } catch (err) {
    msgEl.style.background = '#fee2e2';
    msgEl.style.color = '#b91c1c';
    msgEl.innerText = `Hata: ${err.message}`;
  }
};

window.loadAdminExternalSummary = async function() {
  const tbody = document.getElementById('tbodyAdminExternalSummary');
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="4" class="text-center py-4" style="color: #94a3b8;">Yükleniyor...</td></tr>';

  try {
    const res = await fetch('/api/admin/external-credentials-summary', { headers: authHeaders() });
    const list = await res.json();
    if (!list || list.length === 0) {
      tbody.innerHTML = '<tr><td colspan="4" class="text-center py-4" style="color: #94a3b8;">Kayıt bulunamadı.</td></tr>';
      return;
    }

    tbody.innerHTML = list.map(item => {
      const isConfigured = item.hasCredentials;
      const statusBadge = isConfigured
        ? '<span style="background: #e8fff3; color: #50cd89; font-weight: 700; padding: 2px 8px; border-radius: 4px; font-size: 11px;">● Bağlantı Aktif</span>'
        : '<span style="background: #f1f5f9; color: #94a3b8; font-weight: 600; padding: 2px 8px; border-radius: 4px; font-size: 11px;">○ Bekliyor</span>';

      return `
        <tr style="border-bottom: 1px solid #f1f5f9;">
          <td style="padding: 8px 10px; font-weight: 700; color: #1e293b;">${escapeHtml(item.pharmacyName)}</td>
          <td style="padding: 8px 10px; color: #64748b;">${escapeHtml(item.externalEmail || item.email)}</td>
          <td style="padding: 8px 10px;">${statusBadge}</td>
          <td style="padding: 8px 10px; color: #94a3b8; font-size: 11px;">${item.lastTestedAt ? new Date(item.lastTestedAt).toLocaleDateString('tr-TR') : '-'}</td>
        </tr>
      `;
    }).join('');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="4" class="text-center py-4" style="color: #ef4444;">Yüklenemedi: ${err.message}</td></tr>`;
  }
};

// Sayfa yüklendiğinde veya profil açıldığında kasayı ve akıllı sistemleri başlat
document.addEventListener('DOMContentLoaded', () => {
  setTimeout(() => {
    if (typeof loadExternalCredentials === 'function') loadExternalCredentials();
    if (typeof initSmartPlatformFeatures === 'function') initSmartPlatformFeatures();
  }, 800);
});

// ============================================================================
// YENİ NESİL AKILLI PLATFORM MODÜLLERİ (Madde 3, 4, 6, 7, 8, 9, 11, 12, 13, 14)
// ============================================================================
window.cachedGlnMap = {};
window.isStaffModeActive = localStorage.getItem('takas_staff_mode') === '1';

window.initSmartPlatformFeatures = async function() {
  // 1. GLN Haritasını Önbelleğe Al
  try {
    const gRes = await fetch('/api/pharmacy/gln-map', { headers: authHeaders() });
    if (gRes.ok) window.cachedGlnMap = await gRes.json();
  } catch (e) {}

  // 2. Personel Modu Önceden Açık Bırakıldıysa Uygula
  applyStaffModeUI(window.isStaffModeActive);

  // 3. Watchlist Zilini ve Admin Kaçak İşlem Radarını Kontrol Et
  refreshWatchlistBell();
  checkAdminUnauthorizedRadar();

  // 4. Tam Otomatik Arka Plan Veri Yenileme (30 saniyede bir sessiz nabız - Madde 4)
  startSilentAutoSync();
};

// --- MADDE 14: HIZLI TEKLİF KAYNAĞI (DEPODAN ÇEKİLECEK VS ELİMDEKİ STOK) ---
window.toggleOfferSourceType = function(prefix = 'ph') {
  const isAdm = prefix === 'admin';
  const radioName = isAdm ? 'adminOfferSourceType' : 'phOfferSourceType';
  const selected = document.querySelector(`input[name="${radioName}"]:checked`)?.value || 'depo';

  const expGroup = document.getElementById(isAdm ? 'adminOfferExpiryGroup' : 'phOfferExpiryGroup');
  const expInput = document.getElementById(isAdm ? 'adminOfferExpiry' : 'offerExpiry');
  const depoInfo = document.getElementById(isAdm ? 'adminSourceDepoInfo' : 'phSourceDepoInfo');
  const lblDepo = document.getElementById(isAdm ? 'lblAdminSourceDepo' : 'lblPhSourceDepo');
  const lblStok = document.getElementById(isAdm ? 'lblAdminSourceStok' : 'lblPhSourceStok');

  if (selected === 'depo') {
    if (expGroup) expGroup.style.display = 'none';
    if (expInput) expInput.required = false;
    if (depoInfo) depoInfo.style.display = 'block';
    if (lblDepo) { lblDepo.style.border = '2px solid #0284c7'; lblDepo.style.background = '#f0f9ff'; lblDepo.style.color = '#0369a1'; lblDepo.style.fontWeight = '700'; }
    if (lblStok) { lblStok.style.border = '1px solid #e4e6ef'; lblStok.style.background = '#ffffff'; lblStok.style.color = '#475569'; lblStok.style.fontWeight = '600'; }
  } else {
    if (expGroup) expGroup.style.display = 'block';
    if (expInput) expInput.required = true;
    if (depoInfo) depoInfo.style.display = 'none';
    if (lblStok) { lblStok.style.border = '2px solid #16a34a'; lblStok.style.background = '#f0fdf4'; lblStok.style.color = '#15803d'; lblStok.style.fontWeight = '700'; }
    if (lblDepo) { lblDepo.style.border = '1px solid #e4e6ef'; lblDepo.style.background = '#ffffff'; lblDepo.style.color = '#475569'; lblDepo.style.fontWeight = '600'; }
  }
};

// --- MADDE 7 & 8: AÇIK TEKLİF ÇAKIŞMA UYARISI + GEÇMİŞ BAREM PUSULASI ---
window.fetchProductIntelligenceForOffer = async function(productName, prefix = 'ph') {
  if (!productName || productName.trim().length < 3) return;
  const reqSeq = (window._offerFormResetSeq && window._offerFormResetSeq[prefix]) || 0;
  const conflictBox = document.getElementById(prefix === 'admin' ? 'adminOfferConflictBox' : 'phOfferConflictBox');
  const historyBox = document.getElementById(prefix === 'admin' ? 'adminOfferHistoryBox' : 'phOfferHistoryBox');

  try {
    const res = await fetch(`/api/market/product-intelligence?product=${encodeURIComponent(productName.trim())}`, {
      headers: authHeaders()
    });
    if (((window._offerFormResetSeq && window._offerFormResetSeq[prefix]) || 0) !== reqSeq) return;
    if (!res.ok) return;
    const data = await res.json();
    if (((window._offerFormResetSeq && window._offerFormResetSeq[prefix]) || 0) !== reqSeq) return;

    // 1. Esnek Açık Teklif Uyarısı
    if (conflictBox) {
      if (data.activeConflicts && data.activeConflicts.length > 0) {
        const itemsHtml = data.activeConflicts.map(c => {
          const miadTag = c.sourceType === 'depo' || c.expiry === 'DEPODAN_YENI' ? 'Depo Yeni Sevk' : c.expiry;
          return `
            <div style="display:flex;justify-content:space-between;align-items:center;padding:6px 8px;background:#ffffff;border:1px solid #fde68a;border-radius:6px;margin-top:6px;gap:8px;flex-wrap:wrap;">
              <div>
                <strong style="color:#b45309;">${escapeHtml(c.creatorPharmacy)}</strong> — Kalan: <strong>${c.kalan} Kutu</strong> | 
                Fiyat: <strong>₺${Number(c.salePrice).toFixed(2)}</strong> (${escapeHtml(c.discountRule)}) | Miad: ${escapeHtml(miadTag)}
              </div>
              <button type="button" onclick="openJoinOfferScreen('${c.id}')" style="background:#0284c7;color:#fff;border:none;border-radius:5px;padding:4px 10px;font-size:11px;font-weight:700;cursor:pointer;">👉 Bu Teklife Katıl</button>
            </div>
          `;
        }).join('');

        conflictBox.innerHTML = `
          <div style="font-weight:800;font-size:12px;color:#b45309;margin-bottom:4px;">
            ⚠️ DİKKAT: Bu İlaç İçin Şu Anda Açık Teklif Bulunuyor!
          </div>
          <div style="font-size:11px;color:#92400e;">
            Dilerseniz mevcut teklifin bitmesini bekleyebilir, doğrudan o teklife katılabilir veya farklı barem/miad şartınız varsa yine de yeni teklifinizi açabilirsiniz:
          </div>
          ${itemsHtml}
        `;
        conflictBox.style.display = 'block';
      } else {
        conflictBox.style.display = 'none';
      }
    }

    // 2. Geçmiş Teklif & Barem Hafızası (Ticari Sır Korumalı)
    if (historyBox) {
      if (data.history && data.history.length > 0) {
        const rowsHtml = data.history.map(h => `
          <tr style="border-bottom:1px solid #e2e8f0;">
            <td style="padding:6px 4px;font-size:11px;color:#64748b;">${escapeHtml(h.date || '-')}</td>
            <td style="padding:6px 4px;font-size:11px;font-weight:700;color:#1e293b;">${escapeHtml(h.creatorPharmacy)}</td>
            <td style="padding:6px 4px;font-size:11px;">
              <span style="background:#e0f2fe;color:#0369a1;padding:2px 6px;border-radius:4px;font-weight:700;">${escapeHtml(h.discountRule)}</span>
              <div style="font-size:10px;color:#16a34a;font-weight:700;margin-top:2px;">Depo altı %${h.advantagePercent} avantaj</div>
            </td>
            <td style="padding:6px 4px;font-size:11px;font-weight:700;text-align:right;color:#0f172a;">₺${Number(h.salePrice).toFixed(2)}</td>
            <td style="padding:6px 4px;font-size:11px;text-align:right;font-weight:700;color:#15803d;">${escapeHtml(h.fillStatus)}</td>
          </tr>
        `).join('');

        historyBox.innerHTML = `
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            <span style="font-weight:800;font-size:13px;color:#0f172a;">📜 Bu İlacın Grup Geçmişi & Barem Pusulası</span>
            <span style="font-size:10px;background:#dcfce7;color:#166534;padding:2px 7px;border-radius:4px;font-weight:700;">Son ${data.history.length} Kayıt</span>
          </div>
          <div style="font-size:11px;color:#64748b;margin-bottom:8px;">
            İlaç zamlarından yanılmamak için TL fiyatıyla birlikte <strong>Barem Şartı</strong> ve <strong>Depo Altı % Avantaj</strong> oranını baz alabilirsiniz:
          </div>
          <div style="overflow-x:auto;">
            <table style="width:100%;border-collapse:collapse;">
              <thead>
                <tr style="border-bottom:2px solid #cbd5e1;text-align:left;font-size:10px;color:#64748b;text-transform:uppercase;">
                  <th style="padding:4px;">Tarih</th>
                  <th style="padding:4px;">Açan Eczane</th>
                  <th style="padding:4px;">Barem & % Kâr</th>
                  <th style="padding:4px;text-align:right;">Birim</th>
                  <th style="padding:4px;text-align:right;">Sonuç</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        `;
        historyBox.style.display = 'block';
      } else {
        historyBox.innerHTML = `
          <div style="font-size:12px;color:#64748b;font-weight:600;">
            📜 <strong>Grup Geçmişi:</strong> Bu ilaç için henüz kapanmış geçmiş teklif kaydı bulunmuyor (İlk teklifi siz açıyorsunuz).
          </div>
        `;
        historyBox.style.display = 'block';
      }
    }
  } catch (e) {}
};

// iOS Safari & Tüm Tarayıcılar İçin %100 Garantili Panoya Kopyalama Yardımcısı
window.safeCopyText = function(text, successAlertMsg) {
  const fallbackCopy = () => {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '0';
      ta.style.left = '-9999px';
      ta.style.fontSize = '16px';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, text.length);
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      if (ok) {
        if (successAlertMsg) alert(successAlertMsg);
        return;
      }
    } catch (e) {}
    prompt('Metni kopyalayın:', text);
  };

  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => {
      if (successAlertMsg) alert(successAlertMsg);
    }).catch(fallbackCopy);
  } else {
    fallbackCopy();
  }
};

// --- WHATSAPP GRUP DUYURU KARTI ---
window.shareOfferOnWhatsApp = function(offerId) {
  const all = [...(currentMarketOffers || []), ...(myOffersCache || [])];
  const o = all.find(x => String(x.id) === String(offerId));
  if (!o) {
    alert('Teklif bilgisi bulunamadı.');
    return;
  }
  const depo = Number(o.depoPrice || 0);
  const sale = Number(o.salePrice || 0);
  const advPct = depo > sale && depo > 0 ? Math.round(((depo - sale) / depo) * 100) : 0;
  const miadInfo = (o.sourceType === 'depo' || o.expiry === 'DEPODAN_YENI') ? '🏢 Depo Yeni Sevk' : o.expiry;

  const text =
    `💊 *YENİ GRUP TEKLİFİ AÇILDI* (#${o.id})\n` +
    `🏥 *Açan:* ${o.creatorPharmacy}\n` +
    `📦 *Ürün:* ${o.product}\n` +
    `🔢 *Adet:* ${o.kalan} Kutu (Min. Alım: ${o.minAlim || 1})\n` +
    `💰 *Depo:* ${depo.toFixed(2)} TL ➔ *Takas:* ${sale.toFixed(2)} TL ${o.discountRule || ''}\n` +
    (advPct > 0 ? `🎯 *Avantaj:* Depo fiyatının %${advPct} altında!\n` : '') +
    `📅 *Kaynak/Miad:* ${miadInfo}\n` +
    `👉 Katılmak için portal linki: ${window.location.origin}`;

  window.safeCopyText(text, '✅ Şık WhatsApp grup duyuru mesajı panoya kopyalandı!\nWhatsApp grubuna doğrudan yapıştırıp gönderebilirsiniz.');
};

// --- MADDE 11: PERSONEL / KARGO MODU (BAKİYE GİZLİ MOD) ---
window.toggleStaffMode = function() {
  if (!window.isStaffModeActive) {
    const pin = prompt('🔒 Personel / Kargo Moduna geçiliyor.\n\nBu modda tüm TL cari bakiyeler, grup bakiyesi ve analizler gizlenir; yalnızca Gönderimlerim, Alımlarım ve Karekod Okutma açık kalır.\n\nPersonel modundan geri çıkmak için 4 haneli bir Eczacı Kilidi belirleyin (boş bırakırsanız şifresiz çıkılır):', '');
    if (pin === null) return;
    if (pin.trim()) localStorage.setItem('takas_staff_pin', pin.trim());
    else localStorage.removeItem('takas_staff_pin');

    window.isStaffModeActive = true;
    localStorage.setItem('takas_staff_mode', '1');
    applyStaffModeUI(true);
  } else {
    const savedPin = localStorage.getItem('takas_staff_pin');
    if (savedPin) {
      const entered = prompt('🔑 Tam Yetkili Eczacı Moduna dönmek için belirlediğiniz kilit şifresini giriniz:');
      if (entered === null) return;
      if (entered.trim() !== savedPin) {
        alert('❌ Hatalı kilit şifresi! Personel modu aktif kalmaya devam ediyor.');
        return;
      }
    }
    window.isStaffModeActive = false;
    localStorage.setItem('takas_staff_mode', '0');
    applyStaffModeUI(false);
  }
};

function applyStaffModeUI(active) {
  const btn = document.getElementById('btnStaffModeToggle');
  const icon = document.getElementById('staffModeIcon');
  const lbl = document.getElementById('staffModeLabel');
  const topLinks = document.querySelector('.et-top-nav-links');

  // Gizlenecek menü sekmeleri (Sadece Alımlarım ve Gönderimlerim kalır)
  const allowedTabs = new Set(['tab-deliveries', 'tab-my-purchases', 'ph-tab-deliveries', 'ph-tab-my-purchases']);
  document.querySelectorAll('#adminSidebarNav .nav-link-btn, #phSidebarNav .ph-nav-link').forEach(el => {
    const t = el.getAttribute('data-tab') || el.getAttribute('data-phtab');
    if (!t) {
      el.style.display = active ? 'none' : '';
      return;
    }
    el.style.display = (active && !allowedTabs.has(t)) ? 'none' : '';
  });
  document.querySelectorAll('.sidebar-dropdown-group').forEach(g => {
    g.style.display = active ? 'none' : '';
  });
  if (topLinks) topLinks.style.display = active ? 'none' : 'flex';

  if (btn && icon && lbl) {
    if (active) {
      btn.style.background = '#dc2626';
      btn.style.color = '#ffffff';
      btn.style.borderColor = '#b91c1c';
      icon.innerText = '🔓';
      lbl.innerText = 'Personel Modundan Çık';
      navigateToTab('deliveries');
    } else {
      btn.style.background = '#f8fafc';
      btn.style.color = '#334155';
      btn.style.borderColor = '#cbd5e1';
      icon.innerText = '👨‍🔬';
      lbl.innerText = 'Personel Modu';
    }
  }
}

// --- MADDE 3: ADMİN ESKİ SİTEDEN "KAÇAK İŞLEM" RADARI ---
window.checkAdminUnauthorizedRadar = async function() {
  if (!currentUser || currentUser.role !== 'admin') return;
  const banner = document.getElementById('adminUnauthorizedRadarBanner');
  if (!banner) return;

  try {
    const res = await fetch('/api/admin/unauthorized-radar', { headers: authHeaders() });
    if (!res.ok) return;
    const data = await res.json();
    if (!data.alerts || data.alerts.length === 0) {
      banner.style.display = 'none';
      return;
    }

    window.latestRadarAlerts = data.alerts;
    const itemsHtml = data.alerts.slice(0, 4).map((a, idx) => `
      <div style="display:flex;justify-content:space-between;align-items:center;background:#ffffff;border:1px solid #fecaca;border-radius:8px;padding:8px 12px;margin-top:8px;gap:10px;flex-wrap:wrap;">
        <div style="font-size:12px;color:#7f1d1d;">
          🚨 <strong>${escapeHtml(a.pharmacyName)}</strong> eski siteden (eczanetakas.com) doğrudan <strong>#${escapeHtml(a.offerId)} - ${escapeHtml(a.product)}</strong> (${a.quantity} kutu) teklifi açtı! <span style="color:#991b1b;">(${escapeHtml(a.date)})</span>
        </div>
        <div style="display:flex;gap:6px;">
          <button type="button" onclick="copyRadarWhatsappWarning(${idx})" style="background:#16a34a;color:#fff;border:none;border-radius:6px;padding:5px 10px;font-size:11px;font-weight:700;cursor:pointer;">📱 WhatsApp Uyarı Kopyala</button>
          <button type="button" onclick="dismissRadarItem('${a.alertId}')" style="background:#f1f5f9;color:#475569;border:1px solid #cbd5e1;border-radius:6px;padding:5px 10px;font-size:11px;font-weight:600;cursor:pointer;">✓ İncelendi</button>
        </div>
      </div>
    `).join('');

    banner.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <div style="font-weight:800;font-size:14px;color:#991b1b;">
          🛰️ Kaçak İşlem Radarı: ${data.alerts.length} Eczane Yeni Sistem Yerine Eski Siteden İşlem Yaptı!
        </div>
      </div>
      ${itemsHtml}
    `;
    banner.style.display = 'block';
  } catch (e) {}
};

window.copyRadarWhatsappWarning = function(idx) {
  const a = (window.latestRadarAlerts || [])[idx];
  if (!a) return;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(a.whatsappText).then(() => {
      alert(`✅ ${a.pharmacyName} için kurumsal hatırlatma mesajı panoya kopyalandı!`);
    });
  } else {
    prompt('Mesajı kopyalayın:', a.whatsappText);
  }
};

window.dismissRadarItem = async function(alertId) {
  try {
    await fetch('/api/admin/unauthorized-radar/dismiss', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ alertId })
    });
    checkAdminUnauthorizedRadar();
  } catch (e) {}
};

// --- MADDE 4: TAM OTOMATİK SESSİZ EKRAN YENİLEME (30 SANİYE) ---
let autoSyncTimer = null;
function startSilentAutoSync() {
  if (autoSyncTimer) clearInterval(autoSyncTimer);
  autoSyncTimer = setInterval(() => {
    if (!currentUser || document.hidden) return;
    // Aktif sekmeyi sessizce tazele ("Siteden Güncelle"ye basmaya gerek kalmadan)
    const activeMarket = document.querySelector('#tab-market.active, #ph-tab-market.active');
    if (activeMarket) {
      const q = (document.getElementById('phMarketSearch')?.value || document.getElementById('adminMarketSearch')?.value || '').trim();
      fetchMarketOffers(q, false);
    }
    const activeDeliveries = document.querySelector('#tab-deliveries.active, #ph-tab-deliveries.active');
    if (activeDeliveries && typeof fetchMyDeliveries === 'function') fetchMyDeliveries(true);
    const activePurchases = document.querySelector('#tab-my-purchases.active, #ph-tab-my-purchases.active');
    if (activePurchases && typeof fetchMyPurchases === 'function') fetchMyPurchases(true);

    refreshWatchlistBell();
    if (currentUser.role === 'admin') checkAdminUnauthorizedRadar();
  }, 30000);
}

// --- MADDE 6: ORTAK ALIM & ACİL İLAÇ TALEP HAVUZU ---
window.navigateToSmartTab = function(which) {
  if (which === 'watchlist') navigateToTab('smart-watchlist');
  else if (which === 'demands') navigateToTab('smart-demands');
  else navigateToTab('smart-advisor');
};

window.loadSmartDemandsView = async function(prefix = 'ph') {
  const root = document.getElementById(prefix === 'admin' ? 'adminSmartDemandsRoot' : 'phSmartDemandsRoot');
  if (!root) return;
  root.innerHTML = '<div class="card p-4">Yükleniyor...</div>';

  try {
    const res = await fetch('/api/market/demands', { headers: authHeaders() });
    const list = res.ok ? await res.json() : [];

    const cardsHtml = list.map(d => {
      const isUrgent = d.type === 'urgent';
      const pct = Math.min(100, Math.round(((d.collectedQuantity || 0) / Math.max(1, d.targetQuantity || 1)) * 100));
      const badge = isUrgent
        ? '<span style="background:#fee2e2;color:#dc2626;font-weight:800;font-size:11px;padding:3px 8px;border-radius:6px;">🚨 Acil / Yok İlaç Talebi</span>'
        : '<span style="background:#dbeafe;color:#1d4ed8;font-weight:800;font-size:11px;padding:3px 8px;border-radius:6px;">🤝 Ortak Barem / MF Toplama</span>';

      const closedBadge = d.status !== 'OPEN'
        ? `<span style="background:#dcfce7;color:#15803d;font-weight:800;font-size:11px;padding:3px 8px;border-radius:6px;">✅ ${escapeHtml(d.fulfilledBy || 'Karşılandı')} Tarafından Üstlenildi</span>`
        : '';

      return `
        <div class="card p-4" style="background:#ffffff;border:1.5px solid ${isUrgent ? '#fca5a5' : '#bfdbfe'};border-radius:12px;margin-bottom:14px;">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
            <div>
              <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;flex-wrap:wrap;">
                ${badge}
                ${closedBadge}
                <span style="font-size:12px;color:#64748b;font-weight:600;">Başlatan: <strong>${escapeHtml(d.creatorPharmacy)}</strong> (${escapeHtml(d.createdAt)})</span>
              </div>
              <h3 style="margin:0;font-size:16px;font-weight:800;color:#0f172a;">${escapeHtml(d.product)}</h3>
              <div style="font-size:12px;color:#475569;margin-top:4px;">
                <strong>Hedef Şart:</strong> ${escapeHtml(d.suggestedBarem)} ${d.note ? ' — <em>' + escapeHtml(d.note) + '</em>' : ''}
              </div>
            </div>
            <div style="text-align:right;min-width:190px;">
              <div style="font-size:14px;font-weight:800;color:#0284c7;">
                Toplanan: ${d.collectedQuantity} / ${d.targetQuantity} Kutu
              </div>
              <div style="font-size:11px;color:#64748b;">(${d.participantCount} Eczane Katıldı${d.myRequestedQuantity ? ' • Sizin Talebiniz: ' + d.myRequestedQuantity + ' Kutu' : ''})</div>
              <div style="width:100%;height:8px;background:#e2e8f0;border-radius:99px;overflow:hidden;margin-top:6px;">
                <div style="width:${pct}%;height:100%;background:${pct >= 100 ? '#16a34a' : '#0284c7'};"></div>
              </div>
            </div>
          </div>

          ${d.status === 'OPEN' ? `
            <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;padding-top:10px;border-top:1px solid #f1f5f9;flex-wrap:wrap;">
              <button type="button" onclick="promptJoinDemand('${d.id}', '${escapeHtml(d.product)}')" style="background:#0284c7;color:#fff;border:none;border-radius:6px;padding:7px 14px;font-size:12px;font-weight:700;cursor:pointer;">
                ➕ Bana da Yaz (Talebe Katıl)
              </button>
              <button type="button" onclick="fulfillDemandAndOpenOffer('${d.id}', '${escapeHtml(d.product)}', ${d.collectedQuantity})" style="background:#16a34a;color:#fff;border:none;border-radius:6px;padding:7px 14px;font-size:12px;font-weight:700;cursor:pointer;">
                🚀 Bu Havuzu Ben Çekip Dağıtıyorum (Borç Erit)
              </button>
            </div>
          ` : ''}
        </div>
      `;
    }).join('');

    root.innerHTML = `
      <div style="margin-bottom:20px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;">
        <div>
          <h2 style="margin:0;font-size:20px;font-weight:800;color:#181c32;">🙋‍♂️ Ortak Alım & Acil İlaç Talep Havuzu</h2>
          <p style="margin:4px 0 0;font-size:13px;color:#64748b;">
            İhtiyacınız olan ilacı veya ortak MF baremi toplamak istediğiniz ürünü yazın; kota dolduğunda bakiyesi ekside olan eczane depodan çekip dağıtsın!
          </p>
        </div>
      </div>

      <div class="card p-4" style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:12px;margin-bottom:20px;">
        <h3 style="margin:0 0 12px;font-size:15px;font-weight:800;color:#0f172a;">➕ Yeni İlaç Talebi / Ortak Alım Havuzu Başlat</h3>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;margin-bottom:10px;">
          <select id="${prefix}DemandType" class="form-control" style="height:40px;border:1px solid #cbd5e1;border-radius:6px;padding:0 10px;font-weight:700;">
            <option value="pool">🤝 Ortak Barem / MF Toplama</option>
            <option value="urgent">🚨 Acil Hasta / Yok İlaç Talebi</option>
          </select>
          <input type="text" id="${prefix}DemandProduct" placeholder="İlaç Adı (Örn: ARVELES 25 MG)" class="form-control" style="height:40px;border:1px solid #cbd5e1;border-radius:6px;padding:0 12px;">
          <input type="number" id="${prefix}DemandMyQty" min="1" placeholder="Benim İhtiyacım (Kutu)" class="form-control" style="height:40px;border:1px solid #cbd5e1;border-radius:6px;padding:0 12px;">
          <input type="number" id="${prefix}DemandTargetQty" min="1" placeholder="Hedef Havuz (Örn: 50 Kutu)" class="form-control" style="height:40px;border:1px solid #cbd5e1;border-radius:6px;padding:0 12px;">
          <input type="text" id="${prefix}DemandBarem" placeholder="Hedef Şart (Örn: 50+15 Barem)" class="form-control" style="height:40px;border:1px solid #cbd5e1;border-radius:6px;padding:0 12px;">
        </div>
        <div style="display:flex;gap:10px;">
          <input type="text" id="${prefix}DemandNote" placeholder="Kısa açıklama (opsiyonel)..." class="form-control" style="flex:1;height:40px;border:1px solid #cbd5e1;border-radius:6px;padding:0 12px;">
          <button type="button" onclick="submitNewDemand('${prefix}')" style="background:#0284c7;color:#fff;border:none;border-radius:6px;padding:0 20px;font-weight:800;cursor:pointer;">Havuzu Yayınla</button>
        </div>
      </div>

      <div>${cardsHtml || '<div class="card p-4 text-muted">Henüz açık talep havuzu bulunmuyor.</div>'}</div>
    `;
  } catch (err) {
    root.innerHTML = `<div class="card p-4 text-danger">Hata: ${escapeHtml(err.message)}</div>`;
  }
};

window.submitNewDemand = async function(prefix) {
  const type = document.getElementById(`${prefix}DemandType`)?.value || 'pool';
  const product = document.getElementById(`${prefix}DemandProduct`)?.value.trim();
  const myQuantity = parseInt(document.getElementById(`${prefix}DemandMyQty`)?.value, 10);
  const targetQuantity = parseInt(document.getElementById(`${prefix}DemandTargetQty`)?.value, 10) || myQuantity;
  const suggestedBarem = document.getElementById(`${prefix}DemandBarem`)?.value.trim();
  const note = document.getElementById(`${prefix}DemandNote`)?.value.trim();

  if (!product || !myQuantity) {
    alert('Lütfen ilaç adını ve kendi talep kutu adedinizi giriniz.');
    return;
  }
  const res = await fetch('/api/market/demands', {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ type, product, myQuantity, targetQuantity, suggestedBarem, note })
  });
  const d = await res.json();
  if (!res.ok) { alert(d.error || 'Talep açılamadı'); return; }
  loadSmartDemandsView(prefix);
};

window.promptJoinDemand = async function(demandId, product) {
  const qtyStr = prompt(`${product} ortak alım havuzundan kaç kutu talep ediyorsunuz?`, '10');
  if (!qtyStr) return;
  const quantity = parseInt(qtyStr, 10);
  if (!quantity || quantity <= 0) return;
  const res = await fetch('/api/market/demands/join', {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ demandId, quantity })
  });
  const d = await res.json();
  if (!res.ok) { alert(d.error || 'Katılım başarısız'); return; }
  alert(`✅ ${d.message}`);
  loadSmartDemandsView(currentUser?.role === 'admin' ? 'admin' : 'ph');
};

window.fulfillDemandAndOpenOffer = async function(demandId, product, totalQty) {
  if (!confirm(`${product} için toplanan ${totalQty} kutuluk talebi üstlenip Teklif Oluştur ekranına geçmek istiyor musunuz?`)) return;
  const res = await fetch('/api/market/demands/fulfill', {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ demandId })
  });
  if (res.ok) {
    navigateToTab('new-offer');
    const isAdm = currentUser?.role === 'admin';
    const prodInput = document.getElementById(isAdm ? 'adminOfferProduct' : 'offerProduct');
    const qtyInput = document.getElementById(isAdm ? 'adminOfferQuantity' : 'offerQuantity');
    if (prodInput) prodInput.value = product;
    if (qtyInput) qtyInput.value = totalQty;
  }
};

// --- MADDE 6: İLAÇ TAKİP ALARMLARIM (WATCHLIST) ---
async function refreshWatchlistBell() {
  if (!currentUser || window.isStaffModeActive) return;
  const bell = document.getElementById('btnWatchlistBell');
  const countSpan = document.getElementById('watchlistBellCount');
  if (!bell || !countSpan) return;

  try {
    const res = await fetch('/api/user/watchlist', { headers: authHeaders() });
    if (!res.ok) return;
    const data = await res.json();
    const matchCount = (data.matches || []).length;
    if (matchCount > 0) {
      countSpan.innerText = `${matchCount} Fırsat`;
      bell.style.display = 'inline-flex';
    } else {
      bell.style.display = 'none';
    }
  } catch (e) {}
}

window.loadSmartWatchlistView = async function(prefix = 'ph') {
  const root = document.getElementById(prefix === 'admin' ? 'adminSmartWatchlistRoot' : 'phSmartWatchlistRoot');
  if (!root) return;
  root.innerHTML = '<div class="card p-4">Yükleniyor...</div>';

  try {
    const res = await fetch('/api/user/watchlist', { headers: authHeaders() });
    const data = res.ok ? await res.json() : { items: [], matches: [] };

    const tagsHtml = (data.items || []).map(item => `
      <span style="display:inline-flex;align-items:center;gap:6px;background:#e0f2fe;color:#0369a1;padding:6px 12px;border-radius:99px;font-size:12px;font-weight:700;">
        🔔 ${escapeHtml(item)}
        <button type="button" onclick="removeWatchlistTerm('${escapeHtml(item)}', '${prefix}')" style="background:none;border:none;color:#dc2626;font-weight:900;cursor:pointer;">✕</button>
      </span>
    `).join('');

    const matchesHtml = (data.matches || []).map(m => `
      <div style="display:flex;justify-content:space-between;align-items:center;padding:12px 16px;background:#f0fdf4;border:1px solid #86efac;border-radius:10px;margin-bottom:10px;flex-wrap:wrap;gap:10px;">
        <div>
          <div style="font-weight:800;color:#166534;font-size:14px;">🎯 ${escapeHtml(m.product)}</div>
          <div style="font-size:12px;color:#15803d;">Açan: <strong>${escapeHtml(m.creatorPharmacy)}</strong> • Kalan: <strong>${m.kalan} Kutu</strong> • Fiyat: <strong>₺${Number(m.salePrice).toFixed(2)}</strong> ${escapeHtml(m.discountRule)}</div>
        </div>
        <button type="button" onclick="openJoinOfferScreen('${m.offerId}')" style="background:#16a34a;color:#fff;border:none;border-radius:6px;padding:7px 14px;font-weight:700;cursor:pointer;">Hemen Katıl</button>
      </div>
    `).join('');

    root.innerHTML = `
      <div style="margin-bottom:20px;">
        <h2 style="margin:0;font-size:20px;font-weight:800;color:#181c32;">🔔 İlaç Takip Alarmlarım</h2>
        <p style="margin:4px 0 0;font-size:13px;color:#64748b;">Çok sattığınız ilaçları ekleyin; gruptan biri teklif açtığı anda üst barda zil uyarısı yanar.</p>
      </div>

      <div class="card p-4" style="background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;margin-bottom:20px;">
        <div style="display:flex;gap:10px;margin-bottom:14px;">
          <input type="text" id="${prefix}WatchInput" placeholder="Takip edilecek ilaç adını yazın (Örn: CORASPIN, AUGMENTIN, MAJEZIK)..." class="form-control" style="flex:1;height:42px;border:1px solid #cbd5e1;border-radius:8px;padding:0 14px;">
          <button type="button" onclick="addWatchlistTerm('${prefix}')" style="background:#0284c7;color:#fff;border:none;border-radius:8px;padding:0 22px;font-weight:800;cursor:pointer;">➕ Alarm Ekle</button>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">${tagsHtml || '<span style="font-size:12px;color:#94a3b8;">Henüz takip listesine ilaç eklemediniz.</span>'}</div>
      </div>

      <div class="card p-4" style="background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;">
        <h3 style="margin:0 0 12px;font-size:15px;font-weight:800;color:#0f172a;">🟢 Şu An Açık Olan Eşleşen Teklifler (${(data.matches || []).length})</h3>
        ${matchesHtml || '<div style="font-size:13px;color:#64748b;">Takip ettiğiniz ilaçlar için şu an açık teklif bulunmuyor. Açıldığı an üst barda bildirim alacaksınız.</div>'}
      </div>
    `;
  } catch (e) {}
};

window.addWatchlistTerm = async function(prefix) {
  const val = document.getElementById(`${prefix}WatchInput`)?.value.trim();
  if (!val) return;
  await fetch('/api/user/watchlist', {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ product: val })
  });
  refreshWatchlistBell();
  loadSmartWatchlistView(prefix);
};

window.removeWatchlistTerm = async function(term, prefix) {
  await fetch('/api/user/watchlist/remove', {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ product: term })
  });
  refreshWatchlistBell();
  loadSmartWatchlistView(prefix);
};

// --- MADDE 6, 12, 13: BORÇ ERİTME REHBERİ + YAKIN MİAD KURTARMA + AYLIK GRUP KATKI ÖZETİ ---
window.loadSmartAdvisorView = async function(prefix = 'ph') {
  const root = document.getElementById(prefix === 'admin' ? 'adminSmartAdvisorRoot' : 'phSmartAdvisorRoot');
  if (!root) return;
  root.innerHTML = '<div class="card p-4">Analiz hazırlanıyor...</div>';

  try {
    const res = await fetch('/api/pharmacy/smart-advisor', { headers: authHeaders() });
    const data = await res.json();
    const mc = data.monthlyContribution || {};

    const suggestionsHtml = (data.fastMovingSuggestions || []).map(s => `
      <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;margin-bottom:8px;">
        <div>
          <div style="font-weight:800;color:#0f172a;font-size:13px;">💊 ${escapeHtml(s.product)}</div>
          <div style="font-size:11px;color:#64748b;">Grupta toplam <strong>${s.totalBoxes} kutu</strong> hızlı sirkülasyon • Şu an açık teklifi <strong>YOK!</strong></div>
        </div>
        <button type="button" onclick="quickStartSuggestedOffer('${escapeHtml(s.product)}')" style="background:#0284c7;color:#fff;border:none;border-radius:6px;padding:6px 12px;font-size:11px;font-weight:700;cursor:pointer;">➕ Hemen Teklif Aç</button>
      </div>
    `).join('');

    const nearMiadHtml = (data.nearExpiryOffers || []).map(n => `
      <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 14px;background:${n.recommendedForYou ? '#fff1f2' : '#f8fafc'};border:1px solid ${n.recommendedForYou ? '#fda4af' : '#e2e8f0'};border-radius:8px;margin-bottom:8px;">
        <div>
          <div style="font-weight:800;color:#9f1239;font-size:13px;">
            🔥 ${escapeHtml(n.product)}
            ${n.recommendedForYou ? '<span style="background:#e11d48;color:#fff;padding:2px 6px;border-radius:4px;font-size:10px;margin-left:6px;">Sirkülasyonunuza Uygun Öneri</span>' : ''}
          </div>
          <div style="font-size:11px;color:#475569;">${escapeHtml(n.creatorPharmacy)} • Kalan: <strong>${n.kalan} Kutu</strong> • Miad: <strong>${n.daysLeft} Gün Kaldı</strong> • ₺${Number(n.salePrice).toFixed(2)}</div>
        </div>
        <button type="button" onclick="openJoinOfferScreen('${n.id}')" style="background:#e11d48;color:#fff;border:none;border-radius:6px;padding:6px 12px;font-size:11px;font-weight:700;cursor:pointer;">Destek Ol & Al</button>
      </div>
    `).join('');

    root.innerHTML = `
      <div style="margin-bottom:20px;">
        <h2 style="margin:0;font-size:20px;font-weight:800;color:#181c32;">🧭 Akıllı Borç Eritme Rehberi & Aylık Grup Katkım</h2>
        <p style="margin:4px 0 0;font-size:13px;color:#64748b;">Gruba sağladığınız aylık fayda, kişisel kârınız ve en hızlı eriyecek fırsat ilaçlar.</p>
      </div>

      <!-- Madde 13: Aylık Grup Katkım & Kazancım Kartları -->
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px;margin-bottom:22px;">
        <div class="card p-4" style="background:linear-gradient(135deg,#0284c7,#0369a1);color:#fff;border-radius:12px;">
          <div style="font-size:11px;opacity:0.9;font-weight:700;text-transform:uppercase;">Son 30 Gün Meslektaşlara Sağladığınız Avantaj</div>
          <div style="font-size:24px;font-weight:900;margin-top:6px;">₺ ${(mc.communitySavingsGenerated || 0).toLocaleString('tr-TR')}</div>
          <div style="font-size:12px;opacity:0.9;margin-top:4px;">${mc.offersOpened || 0} Teklif • ${mc.boxesDistributed || 0} Kutu Dağıtım</div>
        </div>
        <div class="card p-4" style="background:linear-gradient(135deg,#16a34a,#15803d);color:#fff;border-radius:12px;">
          <div style="font-size:11px;opacity:0.9;font-weight:700;text-transform:uppercase;">Son 30 Gün Alımlarınızdan Cebinizde Kalan Kâr</div>
          <div style="font-size:24px;font-weight:900;margin-top:6px;">₺ ${(mc.personalSavingsEarned || 0).toLocaleString('tr-TR')}</div>
          <div style="font-size:12px;opacity:0.9;margin-top:4px;">Toplam ${mc.boxesPurchased || 0} Kutu Avantajlı Alım</div>
        </div>
        <div class="card p-4" style="background:#ffffff;border:1.5px solid ${data.isDebtor ? '#fca5a5' : '#bbf7d0'};border-radius:12px;">
          <div style="font-size:11px;color:#64748b;font-weight:700;text-transform:uppercase;">Güncel Canlı Takas Bakiyeniz</div>
          <div style="font-size:24px;font-weight:900;margin-top:6px;color:${data.liveBalance < 0 ? '#dc2626' : '#16a34a'};">
            ₺ ${Number(data.liveBalance || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2 })}
          </div>
          <div style="font-size:12px;color:#475569;margin-top:4px;">
            ${data.isDebtor ? '💡 Bakiyenizi dengelemek için aşağıdaki hazır talepli ilaçlardan teklif açabilirsiniz.' : '✅ Grup dengeniz pozitif / dengeli durumda.'}
          </div>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(360px,1fr));gap:18px;">
        <!-- Madde 6: Ne Açsam Hemen Gider? -->
        <div class="card p-4" style="background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;">
          <h3 style="margin:0 0 6px;font-size:15px;font-weight:800;color:#0f172a;">🚀 "Ne Açsam Hemen Gider?" (Açık Teklifi Olmayan Popüler İlaçlar)</h3>
          <p style="margin:0 0 12px;font-size:12px;color:#64748b;">Grupta en hızlı tükenen ancak şu an vitrinde hiç açık teklifi bulunmayan ürünler:</p>
          ${suggestionsHtml || '<div style="font-size:12px;color:#94a3b8;">Tüm popüler ürünlerde aktif teklif bulunuyor.</div>'}
        </div>

        <!-- Madde 12: Yakın Miad Erime Alarmı -->
        <div class="card p-4" style="background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;">
          <h3 style="margin:0 0 6px;font-size:15px;font-weight:800;color:#9f1239;">⏳ Yakın Miad Kurtarma Vitrini (6 Aydan Az Kalanlar)</h3>
          <p style="margin:0 0 12px;font-size:12px;color:#64748b;">Meslektaşlarımızın elinde miadı yaklaşan ve sirkülasyonunuza uygun ürünler:</p>
          ${nearMiadHtml || '<div style="font-size:12px;color:#94a3b8;">Şu an 6 ayın altında yakın miadlı açık teklif bulunmuyor.</div>'}
        </div>
      </div>
    `;
  } catch (err) {
    root.innerHTML = `<div class="card p-4 text-danger">Hata: ${escapeHtml(err.message)}</div>`;
  }
};

window.quickStartSuggestedOffer = function(productName) {
  navigateToTab('new-offer');
  const isAdm = currentUser?.role === 'admin';
  const input = document.getElementById(isAdm ? 'adminOfferProduct' : 'offerProduct');
  const clearBtn = document.getElementById(isAdm ? 'adminOfferProductClearBtn' : 'offerProductClearBtn');
  if (input) {
    input.value = productName;
    if (clearBtn) clearBtn.style.display = 'inline-flex';
    fetchProductIntelligenceForOffer(productName, isAdm ? 'admin' : 'ph');
  }
};

// iOS Safari / Mobil BFCache geri dönüşlerinde yarım kalan Teklif Oluştur formunu sıfırla
window.addEventListener('pageshow', (e) => {
  if (e.persisted && typeof window.resetNewOfferForm === 'function') {
    window.resetNewOfferForm('admin', false);
    window.resetNewOfferForm('ph', false);
  }
});

// ==================== DEPO SEVK / TAŞIMA LİSTESİ POPUP (TİCARİ SIR KORUMALI) ====================
window.currentDepotDispatchData = null;

window.openDepotDispatchModal = async function(offerId) {
  const modal = document.getElementById('modalDepotDispatchList');
  if (!modal) return;

  const prodEl = document.getElementById('depotDispatchProductName');
  const sellerEl = document.getElementById('depotDispatchSellerInfo');
  const totalEl = document.getElementById('depotDispatchTotalBoxes');
  const countEl = document.getElementById('depotDispatchPharmacyCount');
  const tbody = document.getElementById('depotDispatchTableBody');
  const tfoot = document.getElementById('depotDispatchTableFoot');
  const footTotal = document.getElementById('depotDispatchFootTotal');

  window.currentDepotDispatchData = null;
  if (prodEl) prodEl.innerText = 'Yükleniyor...';
  if (sellerEl) sellerEl.innerText = 'Gönderen Eczane: -';
  if (totalEl) totalEl.innerText = '0 Kutu';
  if (countEl) countEl.innerText = '0 Eczane';
  if (tfoot) tfoot.style.display = 'none';
  if (tbody) {
    tbody.innerHTML = '<tr><td colspan="4" style="padding: 20px; text-align: center; color: #64748b; font-weight: 600;">⏳ Sevk listesi hazırlanıyor...</td></tr>';
  }
  modal.style.display = 'flex';

  try {
    const res = await fetch(`/api/market/offers/depot-dispatch?offerId=${encodeURIComponent(offerId)}`, {
      headers: authHeaders()
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Depo sevk listesi alınamadı');
    }

    window.currentDepotDispatchData = data;
    if (prodEl) prodEl.innerText = data.product || '-';
    if (sellerEl) {
      const distPart = data.sellerDistrict ? ` (${data.sellerDistrict})` : '';
      sellerEl.innerText = `Gönderen Eczane: ${data.sellerPharmacy || '-'}${distPart}`;
    }
    if (totalEl) totalEl.innerText = `${data.totalBoxes || 0} Kutu`;
    if (countEl) countEl.innerText = `${data.pharmacyCount || 0} Eczane`;

    const items = Array.isArray(data.items) ? data.items : [];
    if (items.length === 0) {
      if (tbody) {
        tbody.innerHTML = '<tr><td colspan="4" style="padding: 22px; text-align: center; color: #94a3b8;">Bu teklif için henüz aktif katılım / sevk kaydı bulunmuyor.</td></tr>';
      }
      if (tfoot) tfoot.style.display = 'none';
    } else {
      if (tbody) {
        tbody.innerHTML = items.map((it, idx) => `
          <tr style="border-bottom: 1px solid #f1f5f9;">
            <td style="padding: 10px 12px; text-align: center; color: #64748b; font-weight: 700;">${idx + 1}</td>
            <td style="padding: 10px 12px; font-weight: 700; color: #0f172a;">${escapeHtml(it.pharmacyName || '-')}</td>
            <td style="padding: 10px 12px;">
              <span style="background: #f1f5f9; color: #334155; font-size: 11.5px; font-weight: 700; padding: 3px 9px; border-radius: 999px;">📍 ${escapeHtml(it.district || 'Belirtilmemiş')}</span>
            </td>
            <td style="padding: 10px 14px; text-align: right; font-weight: 900; font-size: 14px; color: #0f766e;">${Number(it.quantity) || 0} Kutu</td>
          </tr>
        `).join('');
      }
      if (footTotal) footTotal.innerText = `${data.totalBoxes || 0} Kutu`;
      if (tfoot) tfoot.style.display = 'table-footer-group';
    }
  } catch (err) {
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="4" style="padding: 20px; text-align: center; color: #dc2626; font-weight: 600;">Hata: ${escapeHtml(err.message)}</td></tr>`;
    }
  }
};

window.closeDepotDispatchModal = function() {
  const modal = document.getElementById('modalDepotDispatchList');
  if (modal) modal.style.display = 'none';
};

function buildCleanDepotDispatchMessage(data) {
  if (!data || !Array.isArray(data.items) || data.items.length === 0) return '';
  const sellerDist = data.sellerDistrict ? ` (${data.sellerDistrict})` : '';
  let lines = [
    `🚚 *DEPO SEVK / DAĞITIM LİSTESİ*`,
    `💊 *Ürün:* ${data.product || '-'}`,
    `🏥 *Gönderen Eczane:* ${data.sellerPharmacy || '-'}${sellerDist}`,
    `📦 *Toplam Sevk:* ${data.totalBoxes || 0} Kutu (${data.pharmacyCount || data.items.length} Eczane)`,
    `─────────────────────`
  ];
  data.items.forEach((it, i) => {
    const dStr = it.district ? ` (${it.district})` : '';
    lines.push(`${i + 1}. *${it.pharmacyName}*${dStr} ➔ *${it.quantity} Kutu*`);
  });
  lines.push(`─────────────────────`);
  lines.push(`📌 Yukarıdaki eczanelere belirtilen adetlerde sevk edilmesini rica ederiz.`);
  return lines.join('\n');
}

window.copyDepotDispatchText = function() {
  const msg = buildCleanDepotDispatchMessage(window.currentDepotDispatchData);
  if (!msg) {
    alert('Kopyalanacak sevk listesi bulunamadı.');
    return;
  }
  const btn = document.getElementById('btnCopyDepotDispatch');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(msg).then(() => {
      if (btn) {
        const orig = btn.innerHTML;
        btn.innerHTML = '<span>✅ Kopyalandı!</span>';
        setTimeout(() => { btn.innerHTML = orig; }, 2000);
      } else {
        alert('Depo sevk listesi panoya kopyalandı!');
      }
    }).catch(() => {
      prompt('Sevk listesini aşağıdan kopyalayabilirsiniz:', msg);
    });
  } else {
    prompt('Sevk listesini aşağıdan kopyalayabilirsiniz:', msg);
  }
};

window.shareDepotDispatchOnWhatsApp = function() {
  const msg = buildCleanDepotDispatchMessage(window.currentDepotDispatchData);
  if (!msg) {
    alert('Gönderilecek sevk listesi bulunamadı.');
    return;
  }
  const waUrl = `https://wa.me/?text=${encodeURIComponent(msg)}`;
  window.open(waUrl, '_blank', 'noopener,noreferrer');
};

window.printDepotDispatchModal = function() {
  if (!window.currentDepotDispatchData || !Array.isArray(window.currentDepotDispatchData.items) || window.currentDepotDispatchData.items.length === 0) {
    alert('Yazdırılacak sevk listesi bulunamadı.');
    return;
  }
  document.body.classList.add('printing-depot-dispatch');
  window.print();
  setTimeout(() => {
    document.body.classList.remove('printing-depot-dispatch');
  }, 500);
};

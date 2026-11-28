# 🏥 Eczane Takas BI & Yönetim Platformu (Canlı Test Sandbox)

Bu platform, 30 eczanenin aralarındaki ilaç takas işlemlerini (teklif açma, katılma, ITS karekod takibi, 3 günlük otomatik teslimat onayı ve anlık bakiye hesaplamalarını) gerçek zamanlı ve izole bir ortamda test etmeleri için hazırlanmış karar destek sistemidir.

> 🔒 **GÜVENLİK NOTU (İZOLE SANDBOX):**  
> Bu sistem tamamen bağımsız bir test ortamında çalışır. Eczanelerin burada yaptığı alım, satım, kargo veya bakiye hareketleri **asla gerçek eczanetakas.com sitesine iletilmez**. Eczacılar güvenle tüm senaryoları deneyebilir.

---

## 🚀 1 Dakikada Buluta Dağıtım (Render.com / Railway)

### Seçenek A: Render.com (Ücretsiz & 7/24 Aktif)
1. [Render.com](https://render.com) adresine gidin ve GitHub hesabınızla giriş yapın.
2. **"New +" -> "Web Service"** seçeneğine tıklayın.
3. Bu GitHub reposunu seçin.
4. Ayarlar:
   - **Environment:** `Node`
   - **Build Command:** `npm install`
   - **Start Command:** `node server.js`
   - **Instance Type:** `Free`
5. **"Deploy Web Service"** butonuna basın.  
   Yaklaşık 1 dakika içinde size özel `https://eczane-takas-test.onrender.com` gibi güvenli (HTTPS) bir bağlantı linki üretilecektir.

---

## 🔑 Test Giriş Bilgileri

Sistemde 30 eczanenin tamamı ve Yönetici (Admin) hesabı tanımlıdır:

* **Yönetici Girişi:**
  - **E-Posta:** `soguksuecz@gmail.com`
  - **Şifre:** `admin` veya `Golf55`
* **Eczane Girişi:**
  - Herhangi bir eczane adı seçilerek doğrudan şifresiz/hızlı giriş yapılabilir veya listeden eczane kartına tıklanabilir.

---

## 🌟 Öne Çıkan Özellikler

1. **Açtığım Teklifler & Teklif Sonlandırma:**
   - Aktif teklifler listenin en tepesinde yer alır.
   - Sayfanın altında teklif sonlandırma merkezi ve kapanan teklifler arşivi bulunur.
2. **ITS Karekod Notepad:**
   - Gönderimlerim tablosunda tek satırda şık `📋 ITS` butonu bulunur.
   - Karekod okuyucu (2D optik silah) ile okutulabilir veya topluca yapıştırılabilir.
   - Alıcı eczane tek tıkla tüm karekodları panoya kopyalayabilir.
3. **3 Günlük Canlı Sayaç & Otomatik Sistem Onayı:**
   - Gönderici kargoyu işaretlediğinde 72 saatlik geri sayım başlar (`⏳ 1g 14s`).
   - Alıcı 3 gün içinde onaylarsa durum `Tamamlandı` olur.
   - 3 gün boyunca onay verilmezse sistem otomatik olarak devreye girip `Sistem Tarafından Onaylandı` statüsüne geçirir.
4. **9.700+ Tarihsel Takas Arşivi:**
   - Eczacılar 3 ay veya 6 ay önce hangi ürünü kimden kaç TL'ye aldıklarını arama kutusundan anında filtreleyebilir ve Excel'e aktarabilir.
5. **Canlı Sıfır-Toplamlı Takas Dengesi:**
   - Sistem genelindeki $\sum \text{Alacak} \equiv \sum \text{Borç}$ dengesi her an kuruşu kuruşuna korunur.

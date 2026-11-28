const fs = require('fs');
const path = require('path');
let chromium = null;
try {
  chromium = require('playwright-core').chromium;
} catch (e) {}
const config = require('./config');

const membersFilePath = path.join(config.dataDir, 'official_members.json');
const rawMembersFilePath = path.join(config.dataDir, 'kayitli_uyeler_raw.json');

function getOfficialMembers() {
  if (fs.existsSync(membersFilePath)) {
    try {
      return JSON.parse(fs.readFileSync(membersFilePath, 'utf-8'));
    } catch (e) {
      console.error('official_members.json okuma hatası:', e);
    }
  }
  return [];
}

function parseRawMembers(raw) {
  const members = [];
  raw.forEach((row, i) => {
    if (i === 0 || row.length < 7) return;

    // Eczane adı ve GLN
    const eczCell = row[0] || '';
    const eczLines = eczCell.split('\n').map(s => s.trim()).filter(Boolean);
    const name = eczLines[0] || '';
    const glnMatch = eczCell.match(/GLN\s*:\s*(\d+)/i);
    const gln = glnMatch ? glnMatch[1] : '';

    // Durum
    const status = (row[1] || '').trim();

    // İletişim
    const contactCell = row[2] || '';
    const contactLines = contactCell.split('\n').map(s => s.trim()).filter(Boolean);
    const email = contactLines[0] || '';
    const phone = contactLines[1] || '';

    // Açtığı Teklif & Kutu Adedi
    const actigiCell = row[3] || '';
    const actigiTeklifMatch = actigiCell.match(/(\d+)\s*Teklif/i);
    const actigiAdetMatch = actigiCell.match(/\((\d+)\s*Adet\)/i);
    const actigiTeklif = actigiTeklifMatch ? parseInt(actigiTeklifMatch[1], 10) : 0;
    const dagittigiKutu = actigiAdetMatch ? parseInt(actigiAdetMatch[1], 10) : 0;

    // Katıldığı Teklif & Kutu Adedi
    const katildigiCell = row[4] || '';
    const katildigiTeklifMatch = katildigiCell.match(/(\d+)\s*Teklif/i);
    const katildigiAdetMatch = katildigiCell.match(/\((\d+)\s*Adet\)/i);
    const katildigiTeklif = katildigiTeklifMatch ? parseInt(katildigiTeklifMatch[1], 10) : 0;
    const aldigiKutu = katildigiAdetMatch ? parseInt(katildigiAdetMatch[1], 10) : 0;

    // Kayıt Tarihi
    const kayitTarihi = (row[5] || '').trim();

    members.push({
      name,
      gln,
      status,
      email,
      phone,
      actigiTeklif,
      dagittigiKutu,
      katildigiTeklif,
      aldigiKutu,
      toplamKutu: dagittigiKutu + aldigiKutu,
      toplamIslem: actigiTeklif + katildigiTeklif,
      kayitTarihi
    });
  });
  return members;
}

async function scrapeAndSaveMembers() {
  if (!chromium) {
    return getOfficialMembers();
  }
  console.log('--- Eczanetakas Kayıtlı Üyeler Canlı Çekiliyor ---');
  const browser = await chromium.launch({
    executablePath: config.chromePath,
    headless: true,
    args: ['--no-sandbox']
  });

  try {
    const page = await browser.newPage();
    await page.goto('https://eczanetakas.com/giris.php', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.fill('input[name="eposta"]', config.userEmail);
    await page.fill('input[name="sifre"]', config.userPassword);
    await Promise.all([
      page.waitForNavigation({ timeout: 20000 }).catch(() => {}),
      page.click('button[type="submit"]')
    ]);

    await page.waitForTimeout(1500);
    await page.goto('https://eczanetakas.com/uyeler/', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2000);

    const data = await page.evaluate(() => {
      const rows = Array.from(document.querySelectorAll('table tr'));
      return rows.map(tr => {
        const cells = Array.from(tr.querySelectorAll('td, th')).map(c => c.innerText.trim());
        return cells;
      });
    });

    if (data && data.length > 1) {
      fs.writeFileSync(rawMembersFilePath, JSON.stringify(data, null, 2), 'utf-8');
      const parsed = parseRawMembers(data);
      fs.writeFileSync(membersFilePath, JSON.stringify(parsed, null, 2), 'utf-8');
      console.log(`Başarıyla ${parsed.length} resmi eczane güncellendi.`);
      return parsed;
    }
    return getOfficialMembers();
  } catch (err) {
    console.error('Üye scrape hatası:', err.message);
    return getOfficialMembers();
  } finally {
    await browser.close();
  }
}

module.exports = {
  getOfficialMembers,
  parseRawMembers,
  scrapeAndSaveMembers,
  membersFilePath
};

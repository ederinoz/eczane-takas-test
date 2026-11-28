const path = require('path');
const fs = require('fs');

const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  if (typeof process.loadEnvFile === 'function') {
    try { process.loadEnvFile(envPath); } catch (e) {}
  } else {
    try { require('dotenv').config({ path: envPath }); } catch (e) {}
  }
}

function getChromePath() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe')
  ];
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  return 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
}

module.exports = {
  port: process.env.PORT || 3000,
  siteUrl: process.env.SITE_URL || 'https://eczanetakas.com',
  userEmail: process.env.USER_EMAIL || 'soguksuecz@gmail.com',
  userPassword: process.env.USER_PASSWORD || 'Golf55',
  chromePath: getChromePath(),
  headless: process.env.HEADLESS === 'true',
  dataDir: path.join(__dirname, 'data'),
  balancesJsonPath: path.join(__dirname, 'data', 'latest_balances.json'),
  excelPath: path.join(__dirname, 'data', 'eczane_bakiye_raporu.xlsx')
};

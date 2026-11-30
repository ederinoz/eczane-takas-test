const fs = require('fs');
const path = require('path');
const config = require('./config');
const { getExternalCredentials } = require('./authService');

const syncAuditPath = path.join(config.dataDir, 'sync_audit.json');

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

function recordSyncAudit({ action, offerId, pharmacyName, targetPharmacy, details, status, refCode }) {
  const logs = loadSyncAudit();
  const entry = {
    id: `sync_${Date.now()}_${Math.random().toString(36).slice(-4)}`,
    timestamp: new Date().toISOString(),
    action, // 'OFFER_CREATE', 'OFFER_JOIN', 'PROPORTIONAL_SCALE', 'BAREM_DIFF_SETTLEMENT', 'PARTIAL_DISPATCH'
    offerId: String(offerId || ''),
    pharmacyName: pharmacyName || '',
    targetPharmacy: targetPharmacy || '',
    details: details || '',
    status: status || 'SUCCESS', // 'SUCCESS', 'SIMULATED_DEMO', 'PENDING', 'FAILED'
    refCode: refCode || `ET-${Date.now().toString().slice(-6)}`
  };
  logs.unshift(entry);
  saveSyncAudit(logs);
  return entry;
}

function getSyncAuditLogs(limit = 100) {
  const logs = loadSyncAudit();
  return logs.slice(0, limit);
}

module.exports = {
  recordSyncAudit,
  getSyncAuditLogs
};

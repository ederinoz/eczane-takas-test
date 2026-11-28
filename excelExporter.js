const XLSX = require('xlsx');
const path = require('path');
const fs = require('fs');

function exportToExcel(calculatedData, outputPath, analyticsData = null) {
  const dir = path.dirname(outputPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const wb = XLSX.utils.book_new();

  // 1. Sayfa: Canlı Bakiyeler & Sıralama
  const summaryRows = (calculatedData.pharmacies || []).map(p => ({
    'Sıra': p.rank,
    'Eczane Adı': p.name,
    'Sistem Bakiyesi (TL)': p.officialBalance,
    'Bekleyen Alacak (+) (TL)': p.pendingReceivable,
    'Bekleyen Borç (-) (TL)': p.pendingPayable,
    'Canlı Net Bakiye (TL)': p.liveBalance,
    'Durum / Öneri': p.statusLabel
  }));

  const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
  wsSummary['!cols'] = [
    { wch: 8 }, { wch: 30 }, { wch: 22 }, { wch: 25 }, { wch: 25 }, { wch: 24 }, { wch: 32 }
  ];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Canlı Bakiyeler');

  // Eğer Analitik Verileri de Varsa Zengin Sekmeleri Ekle
  if (analyticsData) {
    // 2. Sayfa: Ciro ve Hacim Raporu
    if (analyticsData.pharmaciesByTurnover) {
      const turnoverRows = analyticsData.pharmaciesByTurnover.map((p, idx) => ({
        'Sıra': idx + 1,
        'Eczane Adı': p.name,
        'Alım Hacmi (TL)': p.boughtAmount,
        'Alınan Kutu': p.boughtQuantity,
        'Gönderim Hacmi (TL)': p.soldAmount,
        'Gönderilen Kutu': p.soldQuantity,
        'Toplam Çevrilen Ciro (TL)': p.totalTurnover,
        'İşlem Sayısı': p.transactionCount
      }));
      const wsTurnover = XLSX.utils.json_to_sheet(turnoverRows);
      wsTurnover['!cols'] = [{ wch: 8 }, { wch: 28 }, { wch: 18 }, { wch: 14 }, { wch: 18 }, { wch: 16 }, { wch: 24 }, { wch: 14 }];
      XLSX.utils.book_append_sheet(wb, wsTurnover, 'Ciro ve Hacim Analizi');
    }

    // 3. Sayfa: Kârlılık ve Tasarruf Analizi
    if (analyticsData.pharmaciesBySavings) {
      const savingsRows = analyticsData.pharmaciesBySavings.map((p, idx) => ({
        'Sıra': idx + 1,
        'Eczane Adı': p.name,
        'Takas Harcaması (TL)': p.boughtAmount,
        'Depodan Alınsaydı (TL)': p.depoEquivalentTotal,
        'Sağlanan Net Tasarruf (TL)': p.totalSavings,
        'Kârlılık Oranı (%)': `%${p.savingsPercentage}`
      }));
      const wsSavings = XLSX.utils.json_to_sheet(savingsRows);
      wsSavings['!cols'] = [{ wch: 8 }, { wch: 28 }, { wch: 22 }, { wch: 24 }, { wch: 25 }, { wch: 18 }];
      XLSX.utils.book_append_sheet(wb, wsSavings, 'Kârlılık ve Tasarruf');
    }

    // 4. Sayfa: Eczane Güven Endeksi (Findeks Skoru)
    if (analyticsData.pharmaciesByTrust) {
      const trustRows = analyticsData.pharmaciesByTrust.map((p, idx) => ({
        'Sıra': idx + 1,
        'Eczane Adı': p.name,
        'Güven Skoru (100)': p.trustScore,
        'Seviye': p.trustLabel,
        'Bekleyen Onay Sayısı': p.pendingUnconfirmedCount,
        'Toplam Çevrilen Ciro (TL)': p.totalTurnover
      }));
      const wsTrust = XLSX.utils.json_to_sheet(trustRows);
      wsTrust['!cols'] = [{ wch: 8 }, { wch: 28 }, { wch: 20 }, { wch: 24 }, { wch: 22 }, { wch: 24 }];
      XLSX.utils.book_append_sheet(wb, wsTrust, 'Güven Endeksi');
    }

    // 5. Sayfa: İlaç Tüketim & Depo Barem Gücü
    if (analyticsData.topProducts) {
      const productRows = analyticsData.topProducts.map((p, idx) => ({
        'Sıra': idx + 1,
        'İlaç Adı': p.product,
        'Toplam Kutu': p.totalQuantity,
        'Toplam Takas Hacmi (TL)': p.totalVolume,
        'Sağlanan Toplam Tasarruf (TL)': p.totalSavings,
        'Ortalama Kâr Oranı (%)': `%${p.savingsRate}`
      }));
      const wsProd = XLSX.utils.json_to_sheet(productRows);
      wsProd['!cols'] = [{ wch: 8 }, { wch: 32 }, { wch: 14 }, { wch: 24 }, { wch: 26 }, { wch: 22 }];
      XLSX.utils.book_append_sheet(wb, wsProd, 'İlaç Analizi & Barem');
    }
  }

  XLSX.writeFile(wb, outputPath);
  return outputPath;
}

module.exports = {
  exportToExcel
};

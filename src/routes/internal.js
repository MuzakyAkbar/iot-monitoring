/**
 * src/routes/internal.js
 * POST /api/internal/notify-anomaly
 * Endpoint internal untuk dipanggil oleh skrip Python
 */

const router = require('express').Router();
const db     = require('../db');
const waBot  = require('../whatsapp');

/**
 * Format pesan WhatsApp untuk notifikasi anomali
 */
function formatPesanAnomali(anomali) {
  const waktu = new Date(anomali.detected_at || new Date()).toLocaleString('id-ID', {
    timeZone: 'Asia/Jakarta',
    dateStyle: 'full',
    timeStyle: 'medium',
  });

  const score = anomali.anomaly_score
    ? `${(anomali.anomaly_score * 100).toFixed(1)}%`
    : 'N/A';

  return `🚨 *PERINGATAN ANOMALI LISTRIK*

📍 *Device:* ${anomali.device_id || 'Unknown'}
🕐 *Waktu:* ${waktu}
⚡ *Skor Anomali:* ${score}

📊 *Data Sensor Saat Anomali:*
• Tegangan     : ${anomali.tegangan    ?? '-'} V
• Arus         : ${anomali.arus        ?? '-'} A
• Daya         : ${anomali.daya        ?? '-'} W
• Energi       : ${anomali.energi      ?? '-'} kWh
• Frekuensi    : ${anomali.frekuensi   ?? '-'} Hz
• Power Factor : ${anomali.power_factor ?? '-'}

📝 *Keterangan:*
${anomali.keterangan || 'Terdeteksi pola tidak normal oleh sistem AI'}

⚠️ Harap segera lakukan pengecekan pada panel listrik.

_Pesan otomatis dari IoT Monitoring System_`;
}

// POST /api/internal/notify-anomaly
// Dipanggil oleh Python setelah mendeteksi anomali dan menyimpan ke DB
// Validasi secret hanya jika header dikirim DAN env di-set — tidak wajib dari lokal
router.post('/notify-anomaly', async (req, res) => {
  const secret = req.headers['x-internal-secret'];
  if (process.env.INTERNAL_API_SECRET && secret && secret !== process.env.INTERNAL_API_SECRET) {
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }

  const anomali = req.body;

  // Validasi payload minimal
  if (!anomali || !anomali.device_id) {
    return res.status(400).json({ success: false, error: 'Payload tidak valid: device_id diperlukan' });
  }

  console.log('[Internal] Notifikasi anomali diterima:', anomali);

  // Broadcast ke dashboard via Socket.IO
  if (global.io) {
    global.io.emit('anomali:new', anomali);
  }

  try {
    // Ambil semua kontak aktif
    const kontakResult = await db.query(
      `SELECT id, nama, nomor_wa FROM pengelola_kontak WHERE is_active = true ORDER BY id ASC`
    );

    if (kontakResult.rowCount === 0) {
      console.warn('[WA] Tidak ada kontak aktif untuk dikirim notifikasi');
      return res.json({ success: true, sent: 0, message: 'Tidak ada kontak aktif' });
    }

    const kontak = kontakResult.rows;
    const pesan  = formatPesanAnomali(anomali);
    const results = [];

    // Loop kirim WA ke semua kontak
    for (const k of kontak) {
      let logStatus = 'pending';
      let errorMsg  = null;

      try {
        await waBot.kirimPesan(k.nomor_wa, pesan);
        logStatus = 'sent';
        console.log(`[WA] ✓ Notifikasi terkirim ke ${k.nama} (${k.nomor_wa})`);
      } catch (e) {
        logStatus = 'failed';
        errorMsg  = e.message;
        console.error(`[WA] ✗ Gagal kirim ke ${k.nama} (${k.nomor_wa}):`, e.message);
      }

      // Simpan log notifikasi ke DB
      await db.query(
        `INSERT INTO notifikasi_log
           (anomali_id, nomor_wa, nama_penerima, pesan, status, error_msg)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          anomali.anomali_id || null,
          k.nomor_wa,
          k.nama,
          pesan,
          logStatus,
          errorMsg,
        ]
      );

      results.push({ nomor: k.nomor_wa, nama: k.nama, status: logStatus });

      // Jeda kecil agar tidak terlalu cepat
      await new Promise(r => setTimeout(r, 1000));
    }

    // Update flag notif_sent di anomali_log jika ada anomali_id
    if (anomali.anomali_id) {
      await db.query(
        `UPDATE anomali_log SET notif_sent = true WHERE id = $1`,
        [anomali.anomali_id]
      );
    }

    const sentCount   = results.filter(r => r.status === 'sent').length;
    const failedCount = results.filter(r => r.status === 'failed').length;

    res.json({
      success : true,
      sent    : sentCount,
      failed  : failedCount,
      total   : kontak.length,
      details : results,
    });

  } catch (err) {
    console.error('[Internal] Error saat proses notifikasi:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/internal/wa-status
router.get('/wa-status', (req, res) => {
  res.json({ success: true, status: waBot.getStatus() });
});

// POST /api/internal/wa-logout
// Logout WhatsApp, hapus session, dan mulai QR baru
router.post('/wa-logout', async (req, res) => {
  try {
    console.log('[Internal] Request logout WhatsApp...');
    await waBot.logout();
    res.json({ success: true, message: 'WhatsApp session dihapus. Bot akan re-initialize.' });
  } catch (err) {
    console.error('[Internal] Error wa-logout:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
// POST /api/internal/retry-pending-notif
// Kirim ulang notifikasi untuk semua anomali yang notif_sent = false
router.post('/retry-pending-notif', async (req, res) => {
  const { requireAuth } = require('../middleware/auth');

  try {
    const pendingResult = await db.query(
      `SELECT id, device_id, anomaly_score, tegangan, arus, daya, energi,
              frekuensi, power_factor, keterangan, detected_at
       FROM anomali_log
       WHERE notif_sent = false
       ORDER BY detected_at DESC
       LIMIT 20`
    );

    if (pendingResult.rowCount === 0) {
      return res.json({ success: true, sent: 0, message: 'Tidak ada anomali pending' });
    }

    const kontakResult = await db.query(
      `SELECT id, nama, nomor_wa FROM pengelola_kontak WHERE is_active = true ORDER BY id ASC`
    );

    if (kontakResult.rowCount === 0) {
      return res.json({ success: false, message: 'Tidak ada kontak aktif' });
    }

    const kontak = kontakResult.rows;
    let totalSent = 0;
    let totalFailed = 0;

    for (const anomali of pendingResult.rows) {
      const pesan = formatPesanAnomali(anomali);
      let anySent = false;

      for (const k of kontak) {
        try {
          await waBot.kirimPesan(k.nomor_wa, pesan);
          await db.query(
            `INSERT INTO notifikasi_log (anomali_id, nomor_wa, nama_penerima, pesan, status)
             VALUES ($1, $2, $3, $4, 'sent')
             ON CONFLICT DO NOTHING`,
            [anomali.id, k.nomor_wa, k.nama, pesan]
          );
          totalSent++;
          anySent = true;
        } catch (e) {
          await db.query(
            `INSERT INTO notifikasi_log (anomali_id, nomor_wa, nama_penerima, pesan, status, error_msg)
             VALUES ($1, $2, $3, $4, 'failed', $5)
             ON CONFLICT DO NOTHING`,
            [anomali.id, k.nomor_wa, k.nama, pesan, e.message]
          );
          totalFailed++;
        }
        await new Promise(r => setTimeout(r, 800));
      }

      if (anySent) {
        await db.query(`UPDATE anomali_log SET notif_sent = true WHERE id = $1`, [anomali.id]);
      }
    }

    res.json({
      success   : true,
      processed : pendingResult.rowCount,
      sent      : totalSent,
      failed    : totalFailed,
    });

  } catch (err) {
    console.error('[Internal] retry-pending-notif error:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});
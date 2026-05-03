/**
 * src/routes/notifikasi.js
 * Endpoint log notifikasi WhatsApp
 * Semua endpoint dilindungi JWT
 */

const router = require('express').Router();
const db     = require('../db');
const { requireAuth } = require('../middleware/auth');

router.use(requireAuth);

// GET /api/notifikasi/log
// Query params: limit (default 50)
router.get('/notifikasi/log', async (req, res) => {
  const limit = Math.min(parseInt(req.query.limit || '50', 10), 500);

  try {
    const result = await db.query(
      `SELECT
         nl.id,
         nl.anomali_id,
         nl.nomor_wa,
         nl.nama_penerima,
         nl.pesan,
         nl.status,
         nl.error_msg,
         nl.sent_at,
         al.device_id,
         al.anomaly_score
       FROM notifikasi_log nl
       LEFT JOIN anomali_log al ON al.id = nl.anomali_id
       ORDER BY nl.sent_at DESC
       LIMIT $1`,
      [limit]
    );

    res.json({ success: true, count: result.rowCount, data: result.rows });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
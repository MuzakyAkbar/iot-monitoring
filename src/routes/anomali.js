/**
 * src/routes/anomali.js
 * Endpoint log anomali listrik
 * Semua endpoint dilindungi JWT (semua role bisa GET)
 */

const router = require('express').Router();
const db     = require('../db');
const { requireAuth } = require('../middleware/auth');

// Semua endpoint anomali butuh auth
router.use(requireAuth);

// GET /api/anomali
// Query params: limit (default 50), device_id
router.get('/anomali', async (req, res) => {
  const limit     = Math.min(parseInt(req.query.limit || '50', 10), 500);
  const device_id = req.query.device_id || null;

  try {
    const params = [limit];
    let where = '';
    if (device_id) {
      params.push(device_id);
      where = `WHERE a.device_id = $${params.length}`;
    }

    const result = await db.query(
      `SELECT
         a.id,
         a.device_id,
         a.anomaly_score,
         a.tegangan,
         a.arus,
         a.daya,
         a.energi,
         a.frekuensi,
         a.power_factor,
         a.keterangan,
         a.notif_sent,
         a.detected_at,
         a.sensor_data_id,
         (
           SELECT json_agg(json_build_object(
             'nomor_wa', nl.nomor_wa,
             'nama_penerima', nl.nama_penerima,
             'status', nl.status,
             'sent_at', nl.sent_at
           ))
           FROM notifikasi_log nl
           WHERE nl.anomali_id = a.id
         ) AS notifikasi
       FROM anomali_log a
       ${where}
       ORDER BY a.detected_at DESC
       LIMIT $1`,
      params
    );

    res.json({ success: true, count: result.rowCount, data: result.rows });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/anomali/stats
// Statistik: total, 24h, 7d, pending notif
router.get('/anomali/stats', async (req, res) => {
  try {
    const result = await db.query(
      `SELECT
         COUNT(*)                                              AS total,
         COUNT(*) FILTER (WHERE detected_at >= NOW() - INTERVAL '24 hours') AS last_24h,
         COUNT(*) FILTER (WHERE detected_at >= NOW() - INTERVAL '7 days')   AS last_7d,
         COUNT(*) FILTER (WHERE notif_sent = false)                         AS pending_notif
       FROM anomali_log`
    );

    // Per device stats
    const perDevice = await db.query(
      `SELECT
         device_id,
         COUNT(*)                                                              AS total,
         COUNT(*) FILTER (WHERE detected_at >= NOW() - INTERVAL '24 hours')   AS last_24h,
         ROUND(AVG(anomaly_score)::numeric, 4)                                AS avg_score,
         MAX(detected_at)                                                      AS last_anomaly
       FROM anomali_log
       GROUP BY device_id
       ORDER BY last_anomaly DESC`
    );

    res.json({
      success    : true,
      summary    : result.rows[0],
      per_device : perDevice.rows,
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
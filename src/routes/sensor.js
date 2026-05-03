/**
 * src/routes/sensor.js
 * Endpoint data sensor listrik (read-only)
 * Semua endpoint dilindungi JWT
 */

const router = require('express').Router();
const db     = require('../db');
const { requireAuth } = require('../middleware/auth');

// Semua endpoint sensor butuh auth
router.use(requireAuth);

// GET /api/sensor/data
// Query params: limit (default 100), device_id, offset
router.get('/sensor/data', async (req, res) => {
  const limit     = Math.min(parseInt(req.query.limit  || '100', 10), 1000);
  const offset    = parseInt(req.query.offset || '0', 10);
  const device_id = req.query.device_id || null;

  try {
    const params = [limit, offset];
    let where = '';
    if (device_id) {
      where = 'WHERE device_id = $3';
      params.push(device_id);
    }

    const result = await db.query(
      `SELECT id, device_id, topic, tegangan, arus, daya, energi,
              frekuensi, power_factor, received_at
       FROM listrik_sensor_data
       ${where}
       ORDER BY received_at DESC
       LIMIT $1 OFFSET $2`,
      params
    );

    res.json({ success: true, count: result.rowCount, data: result.rows });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/sensor/latest
// Data paling terakhir per device
router.get('/sensor/latest', async (req, res) => {
  try {
    const result = await db.query(
      `SELECT DISTINCT ON (device_id)
              id, device_id, tegangan, arus, daya, energi,
              frekuensi, power_factor, received_at
       FROM listrik_sensor_data
       ORDER BY device_id, received_at DESC`
    );

    res.json({ success: true, data: result.rows });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/sensor/devices
// Daftar device aktif + statistik
router.get('/sensor/devices', async (req, res) => {
  try {
    const result = await db.query(
      `SELECT
         device_id,
         COUNT(*)                                                      AS total_data,
         MAX(received_at)                                              AS last_seen,
         ROUND(AVG(tegangan)::numeric, 2)                             AS avg_tegangan,
         ROUND(AVG(arus)::numeric, 4)                                 AS avg_arus,
         ROUND(AVG(daya)::numeric, 2)                                 AS avg_daya,
         ROUND(AVG(frekuensi)::numeric, 3)                            AS avg_frekuensi,
         ROUND(AVG(power_factor)::numeric, 4)                         AS avg_power_factor,
         (MAX(received_at) > NOW() - INTERVAL '10 minutes')           AS is_online
       FROM listrik_sensor_data
       GROUP BY device_id
       ORDER BY last_seen DESC`
    );

    res.json({ success: true, data: result.rows });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/sensor/history
// Query params: device_id (wajib), from, to, limit (default 500)
router.get('/sensor/history', async (req, res) => {
  const { device_id, from, to } = req.query;
  const limit = Math.min(parseInt(req.query.limit || '500', 10), 5000);

  if (!device_id) {
    return res.status(400).json({ success: false, error: 'device_id wajib diisi' });
  }

  try {
    const params = [device_id, limit];
    let timeFilter = '';

    if (from) {
      params.push(new Date(from));
      timeFilter += ` AND received_at >= $${params.length}`;
    }
    if (to) {
      params.push(new Date(to));
      timeFilter += ` AND received_at <= $${params.length}`;
    }

    const result = await db.query(
      `SELECT id, device_id, tegangan, arus, daya, energi,
              frekuensi, power_factor, received_at
       FROM listrik_sensor_data
       WHERE device_id = $1
         ${timeFilter}
       ORDER BY received_at ASC
       LIMIT $2`,
      params
    );

    res.json({ success: true, count: result.rowCount, data: result.rows });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/sensor/stats
// Query params: device_id, period (1h | 6h | 24h | 7d | 30d, default 24h)
router.get('/sensor/stats', async (req, res) => {
  const device_id = req.query.device_id || null;
  const period    = req.query.period || '24h';

  const periodMap = {
    '1h' : '1 hour',
    '6h' : '6 hours',
    '24h': '24 hours',
    '7d' : '7 days',
    '30d': '30 days',
  };

  const interval = periodMap[period] || '24 hours';

  try {
    const params = [`${interval}`];
    let whereDevice = '';
    if (device_id) {
      params.push(device_id);
      whereDevice = `AND device_id = $${params.length}`;
    }

    const result = await db.query(
      `SELECT
         device_id,
         COUNT(*)                                AS total_readings,
         ROUND(MIN(tegangan)::numeric, 2)        AS min_tegangan,
         ROUND(MAX(tegangan)::numeric, 2)        AS max_tegangan,
         ROUND(AVG(tegangan)::numeric, 2)        AS avg_tegangan,
         ROUND(MIN(arus)::numeric, 4)            AS min_arus,
         ROUND(MAX(arus)::numeric, 4)            AS max_arus,
         ROUND(AVG(arus)::numeric, 4)            AS avg_arus,
         ROUND(MIN(daya)::numeric, 2)            AS min_daya,
         ROUND(MAX(daya)::numeric, 2)            AS max_daya,
         ROUND(AVG(daya)::numeric, 2)            AS avg_daya,
         ROUND(AVG(frekuensi)::numeric, 3)       AS avg_frekuensi,
         ROUND(AVG(power_factor)::numeric, 4)    AS avg_power_factor,
         MAX(energi)                             AS total_energi,
         MIN(received_at)                        AS period_start,
         MAX(received_at)                        AS period_end
       FROM listrik_sensor_data
       WHERE received_at >= NOW() - ($1)::interval
         ${whereDevice}
       GROUP BY device_id
       ORDER BY device_id`,
      params
    );

    res.json({ success: true, period, data: result.rows });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
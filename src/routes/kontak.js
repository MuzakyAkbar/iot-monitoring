/**
 * src/routes/kontak.js
 * CRUD kontak pengelola notifikasi WA
 * Semua endpoint dilindungi JWT
 * Tambah/hapus/ubah hanya untuk role admin atau operator
 */

const router = require('express').Router();
const db     = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');

// Semua endpoint kontak butuh auth
router.use(requireAuth);

// GET /api/kontak
router.get('/kontak', async (req, res) => {
  try {
    const result = await db.query(`
      SELECT k.id, k.nama, k.nomor_wa, k.jabatan, k.is_active,
             k.user_id, u.username AS linked_username,
             k.created_at, k.updated_at
      FROM pengelola_kontak k
      LEFT JOIN users u ON u.id = k.user_id
      ORDER BY k.id ASC
    `);
    res.json({ success: true, data: result.rows });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/kontak — hanya admin & operator
router.post('/kontak', requireRole('admin', 'operator'), async (req, res) => {
  const { nama, nomor_wa, jabatan, user_id } = req.body;

  if (!nama || !nomor_wa) {
    return res.status(400).json({ success: false, error: 'nama dan nomor_wa wajib diisi' });
  }

  // Validasi format nomor
  if (!/^62\d{8,13}$/.test(nomor_wa)) {
    return res.status(400).json({ success: false, error: 'Format nomor WA tidak valid. Gunakan 628xxx (tanpa +)' });
  }

  try {
    // Validasi user_id jika dikirim
    if (user_id) {
      const u = await db.query(`SELECT id FROM users WHERE id = $1`, [user_id]);
      if (u.rowCount === 0) {
        return res.status(400).json({ success: false, error: 'user_id tidak ditemukan' });
      }
    }

    const result = await db.query(
      `INSERT INTO pengelola_kontak (nama, nomor_wa, jabatan, user_id)
       VALUES ($1, $2, $3, $4)
       RETURNING id, nama, nomor_wa, jabatan, user_id, is_active, created_at`,
      [nama, nomor_wa, jabatan || null, user_id || null]
    );
    res.status(201).json({ success: true, data: result.rows[0] });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ success: false, error: 'Nomor WA sudah terdaftar' });
    }
    res.status(500).json({ success: false, error: err.message });
  }
});

// PUT /api/kontak/:id — hanya admin & operator
router.put('/kontak/:id', requireRole('admin', 'operator'), async (req, res) => {
  const { nama, nomor_wa, jabatan, is_active, user_id } = req.body;
  const { id } = req.params;

  if (nomor_wa && !/^62\d{8,13}$/.test(nomor_wa)) {
    return res.status(400).json({ success: false, error: 'Format nomor WA tidak valid' });
  }

  try {
    const result = await db.query(
      `UPDATE pengelola_kontak
       SET nama       = COALESCE($1, nama),
           nomor_wa   = COALESCE($2, nomor_wa),
           jabatan    = COALESCE($3, jabatan),
           is_active  = COALESCE($4, is_active),
           user_id    = $5,
           updated_at = NOW()
       WHERE id = $6
       RETURNING *`,
      [nama, nomor_wa, jabatan, is_active, user_id !== undefined ? user_id : null, id]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ success: false, error: 'Kontak tidak ditemukan' });
    }
    res.json({ success: true, data: result.rows[0] });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ success: false, error: 'Nomor WA sudah terdaftar' });
    }
    res.status(500).json({ success: false, error: err.message });
  }
});

// DELETE /api/kontak/:id — hanya admin
router.delete('/kontak/:id', requireRole('admin'), async (req, res) => {
  try {
    const result = await db.query(`DELETE FROM pengelola_kontak WHERE id = $1 RETURNING id`, [req.params.id]);
    if (result.rowCount === 0) {
      return res.status(404).json({ success: false, error: 'Kontak tidak ditemukan' });
    }
    res.json({ success: true, message: 'Kontak dihapus' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
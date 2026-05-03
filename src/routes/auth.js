/**
 * src/routes/auth.js
 * Endpoint autentikasi: login, refresh, logout, me, change-password
 *
 * Catatan: Tidak ada endpoint register publik.
 * Admin pertama dibuat via schema.sql (INSERT langsung ke DB).
 * Penambahan user berikutnya dilakukan oleh admin dari dalam dashboard.
 */

const router  = require('express').Router();
const bcrypt  = require('bcrypt');
const jwt     = require('jsonwebtoken');
const crypto  = require('crypto');
const db      = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');

const ACCESS_EXPIRES  = process.env.JWT_EXPIRES_IN            || '15m';
const REFRESH_DAYS    = parseInt(process.env.JWT_REFRESH_EXPIRES_DAYS || '7', 10);
const BCRYPT_ROUNDS   = 12;

// ─── Helper: buat access token ────────────────────────────────────────────────
function signAccessToken(user) {
    return jwt.sign(
        { id: user.id, username: user.username, email: user.email, role: user.role },
        process.env.JWT_SECRET,
        { expiresIn: ACCESS_EXPIRES }
    );
}

// ─── Helper: buat dan simpan refresh token ────────────────────────────────────
async function createRefreshToken(userId) {
    const raw       = crypto.randomBytes(64).toString('hex');
    const hash      = crypto.createHash('sha256').update(raw).digest('hex');
    const expiresAt = new Date(Date.now() + REFRESH_DAYS * 86400 * 1000);

    await db.query(
        `INSERT INTO refresh_tokens (user_id, token_hash, expires_at)
         VALUES ($1, $2, $3)`,
        [userId, hash, expiresAt]
    );

    return raw;
}

// ─── Helper: set cookie refresh token ─────────────────────────────────────────
function setRefreshCookie(res, raw) {
    res.cookie('refresh_token', raw, {
        httpOnly : true,
        sameSite : 'lax',
        secure   : process.env.NODE_ENV === 'production',
        maxAge   : REFRESH_DAYS * 86400 * 1000,
        path     : '/api/auth/refresh',
    });
}

// ─── Helper: set cookie access token (untuk akses halaman HTML) ───────────────
function setAccessCookie(res, token) {
    res.cookie('access_token', token, {
        httpOnly : true,
        sameSite : 'lax',
        secure   : process.env.NODE_ENV === 'production',
        maxAge   : 15 * 60 * 1000, // 15 menit
    });
}

// ─── POST /api/auth/login ─────────────────────────────────────────────────────
router.post('/login', async (req, res) => {
    const { username, password } = req.body;

    if (!username || !password) {
        return res.status(400).json({ success: false, error: 'Username dan password wajib diisi' });
    }

    try {
        const result = await db.query(
            `SELECT * FROM users
             WHERE (username = $1 OR email = $1) AND is_active = true`,
            [username]
        );

        if (result.rowCount === 0) {
            return res.status(401).json({ success: false, error: 'Username atau password salah' });
        }

        const user  = result.rows[0];
        const match = await bcrypt.compare(password, user.password_hash);

        if (!match) {
            return res.status(401).json({ success: false, error: 'Username atau password salah' });
        }

        // Update last_login
        await db.query(`UPDATE users SET last_login = NOW() WHERE id = $1`, [user.id]);

        const access_token  = signAccessToken(user);
        const refresh_token = await createRefreshToken(user.id);

        setAccessCookie(res, access_token);
        setRefreshCookie(res, refresh_token);

        res.json({
            success      : true,
            access_token,
            user : {
                id           : user.id,
                username     : user.username,
                email        : user.email,
                nama_lengkap : user.nama_lengkap,
                role         : user.role,
            },
        });

    } catch (err) {
        console.error('[Auth/login]', err);
        res.status(500).json({ success: false, error: 'Terjadi kesalahan server' });
    }
});

// ─── POST /api/auth/refresh ───────────────────────────────────────────────────
router.post('/refresh', async (req, res) => {
    const raw = req.cookies && req.cookies['refresh_token'];

    if (!raw) {
        return res.status(401).json({ success: false, error: 'Refresh token tidak ditemukan' });
    }

    const hash = crypto.createHash('sha256').update(raw).digest('hex');

    try {
        const result = await db.query(
            `SELECT rt.*, u.id as uid, u.username, u.email, u.role, u.is_active, u.nama_lengkap
             FROM refresh_tokens rt
             JOIN users u ON u.id = rt.user_id
             WHERE rt.token_hash = $1
               AND rt.revoked = false
               AND rt.expires_at > NOW()`,
            [hash]
        );

        if (result.rowCount === 0) {
            res.clearCookie('refresh_token', { path: '/api/auth/refresh' });
            return res.status(401).json({ success: false, error: 'Refresh token tidak valid atau kadaluarsa' });
        }

        const row = result.rows[0];

        if (!row.is_active) {
            return res.status(403).json({ success: false, error: 'Akun dinonaktifkan' });
        }

        // Rotasi token: hapus lama, buat baru
        await db.query(`UPDATE refresh_tokens SET revoked = true WHERE token_hash = $1`, [hash]);

        const user = {
            id           : row.uid,
            username     : row.username,
            email        : row.email,
            role         : row.role,
            nama_lengkap : row.nama_lengkap,
        };

        const access_token  = signAccessToken(user);
        const new_refresh   = await createRefreshToken(user.id);

        setAccessCookie(res, access_token);
        setRefreshCookie(res, new_refresh);

        res.json({ success: true, access_token });

    } catch (err) {
        console.error('[Auth/refresh]', err);
        res.status(500).json({ success: false, error: 'Terjadi kesalahan server' });
    }
});

// ─── POST /api/auth/logout ────────────────────────────────────────────────────
router.post('/logout', async (req, res) => {
    const raw = req.cookies && req.cookies['refresh_token'];

    if (raw) {
        const hash = crypto.createHash('sha256').update(raw).digest('hex');
        try {
            await db.query(
                `UPDATE refresh_tokens SET revoked = true WHERE token_hash = $1`,
                [hash]
            );
        } catch (_) {}
    }

    res.clearCookie('access_token');
    res.clearCookie('refresh_token', { path: '/api/auth/refresh' });
    res.json({ success: true, message: 'Logout berhasil' });
});

// ─── GET /api/auth/me ─────────────────────────────────────────────────────────
router.get('/me', requireAuth, async (req, res) => {
    try {
        const result = await db.query(
            `SELECT id, username, email, nama_lengkap, role, last_login, created_at
             FROM users WHERE id = $1`,
            [req.user.id]
        );

        if (result.rowCount === 0) {
            return res.status(404).json({ success: false, error: 'User tidak ditemukan' });
        }

        res.json({ success: true, user: result.rows[0] });

    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ─── PUT /api/auth/change-password ───────────────────────────────────────────
router.put('/change-password', requireAuth, async (req, res) => {
    const { current_password, new_password } = req.body;

    if (!current_password || !new_password) {
        return res.status(400).json({ success: false, error: 'current_password dan new_password wajib diisi' });
    }

    if (new_password.length < 8) {
        return res.status(400).json({ success: false, error: 'Password baru minimal 8 karakter' });
    }

    try {
        const result = await db.query(
            `SELECT password_hash FROM users WHERE id = $1`,
            [req.user.id]
        );

        const match = await bcrypt.compare(current_password, result.rows[0].password_hash);
        if (!match) {
            return res.status(401).json({ success: false, error: 'Password saat ini salah' });
        }

        const new_hash = await bcrypt.hash(new_password, BCRYPT_ROUNDS);
        await db.query(`UPDATE users SET password_hash = $1 WHERE id = $2`, [new_hash, req.user.id]);

        // Cabut semua refresh token
        await db.query(
            `UPDATE refresh_tokens SET revoked = true WHERE user_id = $1`,
            [req.user.id]
        );

        res.json({ success: true, message: 'Password berhasil diubah. Silakan login ulang.' });

    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ─── POST /api/auth/users (admin: tambah user baru) ──────────────────────────
router.post('/users', requireAuth, requireRole('admin'), async (req, res) => {
    const { username, email, password, nama_lengkap, role } = req.body;

    if (!username || !email || !password) {
        return res.status(400).json({ success: false, error: 'username, email, dan password wajib diisi' });
    }

    if (password.length < 8) {
        return res.status(400).json({ success: false, error: 'Password minimal 8 karakter' });
    }

    const allowedRoles = ['admin', 'operator', 'viewer'];
    const assignedRole = allowedRoles.includes(role) ? role : 'viewer';

    if (!/^[a-z0-9_]+$/.test(username)) {
        return res.status(400).json({ success: false, error: 'Username hanya boleh huruf kecil, angka, dan underscore' });
    }

    try {
        const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);

        const result = await db.query(
            `INSERT INTO users (username, email, password_hash, nama_lengkap, role)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING id, username, email, nama_lengkap, role, created_at`,
            [username, email, hash, nama_lengkap || null, assignedRole]
        );

        res.status(201).json({ success: true, user: result.rows[0] });

    } catch (err) {
        if (err.code === '23505') {
            return res.status(409).json({ success: false, error: 'Username atau email sudah digunakan' });
        }
        res.status(500).json({ success: false, error: err.message });
    }
});

// ─── GET /api/auth/users (admin: daftar semua user) ──────────────────────────
router.get('/users', requireAuth, requireRole('admin'), async (req, res) => {
    try {
        const result = await db.query(
            `SELECT id, username, email, nama_lengkap, role, is_active, last_login, created_at
             FROM users ORDER BY id ASC`
        );
        res.json({ success: true, data: result.rows });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ─── PUT /api/auth/users/:id (admin: edit role / status user) ─────────────────
router.put('/users/:id', requireAuth, requireRole('admin'), async (req, res) => {
    const { role, is_active, nama_lengkap } = req.body;
    const { id } = req.params;

    try {
        const result = await db.query(
            `UPDATE users
             SET role         = COALESCE($1, role),
                 is_active    = COALESCE($2, is_active),
                 nama_lengkap = COALESCE($3, nama_lengkap)
             WHERE id = $4
             RETURNING id, username, email, nama_lengkap, role, is_active`,
            [role || null, is_active !== undefined ? is_active : null, nama_lengkap || null, id]
        );

        if (result.rowCount === 0) {
            return res.status(404).json({ success: false, error: 'User tidak ditemukan' });
        }

        res.json({ success: true, user: result.rows[0] });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ─── DELETE /api/auth/users/:id (admin: hapus user) ──────────────────────────
router.delete('/users/:id', requireAuth, requireRole('admin'), async (req, res) => {
    if (parseInt(req.params.id) === req.user.id) {
        return res.status(400).json({ success: false, error: 'Tidak dapat menghapus akun sendiri' });
    }
    try {
        const result = await db.query(
            `DELETE FROM users WHERE id = $1 RETURNING id`,
            [req.params.id]
        );
        if (result.rowCount === 0) {
            return res.status(404).json({ success: false, error: 'User tidak ditemukan' });
        }
        res.json({ success: true, message: 'User dihapus' });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

module.exports = router;
/**
 * src/middleware/auth.js
 * Middleware verifikasi JWT untuk melindungi endpoint dan halaman HTML
 */

const jwt = require('jsonwebtoken');

/**
 * Middleware untuk endpoint API (respons JSON)
 * Token dibaca dari header: Authorization: Bearer <token>
 */
function requireAuth(req, res, next) {
    const authHeader = req.headers['authorization'];
    const token      = authHeader && authHeader.split(' ')[1];

    if (!token) {
        return res.status(401).json({ success: false, error: 'Token tidak ditemukan' });
    }

    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        req.user = decoded; // { id, username, email, role }
        next();
    } catch (err) {
        if (err.name === 'TokenExpiredError') {
            return res.status(401).json({
                success : false,
                error   : 'Token kadaluarsa',
                code    : 'TOKEN_EXPIRED',
            });
        }
        return res.status(403).json({ success: false, error: 'Token tidak valid' });
    }
}

/**
 * Middleware untuk halaman HTML (redirect ke /login jika tidak terautentikasi)
 * Token dibaca dari cookie httpOnly "access_token"
 */
function requireAuthPage(req, res, next) {
    const token = req.cookies && req.cookies['access_token'];

    if (!token) {
        return res.redirect('/login');
    }

    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        req.user = decoded;
        next();
    } catch (err) {
        res.clearCookie('access_token');
        return res.redirect('/login');
    }
}

/**
 * Middleware role-based — gunakan setelah requireAuth
 * @param {...string} roles - role yang diizinkan
 * Contoh: requireRole('admin', 'operator')
 */
function requireRole(...roles) {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({ success: false, error: 'Tidak terautentikasi' });
        }
        if (!roles.includes(req.user.role)) {
            return res.status(403).json({
                success : false,
                error   : `Akses ditolak. Role dibutuhkan: ${roles.join(' / ')}`,
            });
        }
        next();
    };
}

module.exports = { requireAuth, requireAuthPage, requireRole };
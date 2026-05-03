/**
 * public/js/auth-client.js
 * Helper sisi client untuk:
 * - Menyisipkan Authorization header ke semua fetch API
 * - Auto-refresh access token via /api/auth/refresh
 * - Logout dan redirect ke /login
 */

(function () {
    const TOKEN_KEY = 'access_token';
    const USER_KEY  = 'user';

    function getToken() {
        return localStorage.getItem(TOKEN_KEY);
    }

    function getUser() {
        try { return JSON.parse(localStorage.getItem(USER_KEY)); } catch { return null; }
    }

    // Cek apakah token sudah expired (decode payload tanpa verifikasi signature)
    function isTokenExpired(token) {
        try {
            const payload = JSON.parse(atob(token.split('.')[1]));
            return Date.now() / 1000 > payload.exp - 30; // buffer 30 detik
        } catch { return true; }
    }

    // Minta access token baru menggunakan refresh token (cookie dikirim otomatis)
    async function refreshAccessToken() {
        try {
            const res  = await fetch('/api/auth/refresh', { method: 'POST', credentials: 'include' });
            const data = await res.json();
            if (data.success && data.access_token) {
                localStorage.setItem(TOKEN_KEY, data.access_token);
                return data.access_token;
            }
        } catch (_) {}
        return null;
    }

    // Wrapper fetch: inject token + auto-refresh jika expired
    window.authFetch = async function (url, options = {}) {
        let token = getToken();

        if (!token || isTokenExpired(token)) {
            token = await refreshAccessToken();
            if (!token) {
                doLogout();
                return null;
            }
        }

        const headers = {
            'Content-Type': 'application/json',
            ...options.headers,
            Authorization : `Bearer ${token}`,
        };

        let res = await fetch(url, { ...options, headers, credentials: 'include' });

        // Jika 401 coba refresh sekali lagi
        if (res.status === 401) {
            token = await refreshAccessToken();
            if (!token) { doLogout(); return null; }
            headers.Authorization = `Bearer ${token}`;
            res = await fetch(url, { ...options, headers, credentials: 'include' });
        }

        return res;
    };

    window.doLogout = async function () {
        try {
            await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
        } catch (_) {}
        localStorage.removeItem(TOKEN_KEY);
        localStorage.removeItem(USER_KEY);
        window.location.replace('/login');
    };

    function renderUserInfo() {
        const user = getUser();
        if (!user) return;

        const el = document.getElementById('headerUser');
        if (el) {
            el.textContent = `${user.nama_lengkap || user.username}  [${user.role}]`;
        }

        // Sembunyikan elemen khusus admin dari non-admin
        if (user.role !== 'admin') {
            document.querySelectorAll('[data-admin-only]').forEach(e => e.style.display = 'none');
        }

        // Sembunyikan elemen khusus admin+operator dari viewer
        if (user.role === 'viewer') {
            document.querySelectorAll('[data-operator-only]').forEach(e => e.style.display = 'none');
        }
    }

    async function checkAuth() {
        let token = getToken();
        if (!token) { window.location.replace('/login'); return; }

        if (isTokenExpired(token)) {
            token = await refreshAccessToken();
            if (!token) { window.location.replace('/login'); return; }
        }

        renderUserInfo();
    }

    document.addEventListener('DOMContentLoaded', checkAuth);

    window.authClient = { getUser, getToken, doLogout };
})();
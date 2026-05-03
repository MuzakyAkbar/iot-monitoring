/**
 * server.js - IoT Monitoring Backend (v2 + Auth)
 * ESP32 MQTT -> PostgreSQL + WhatsApp Notifikasi + JWT Auth
 */

require('dotenv').config();

const express      = require('express');
const http         = require('http');
const { Server }   = require('socket.io');
const cors         = require('cors');
const morgan       = require('morgan');
const path         = require('path');
const cookieParser = require('cookie-parser');

const db         = require('./src/db');
const mqttClient = require('./src/mqtt');
const waBot      = require('./src/whatsapp');
const { requireAuthPage } = require('./src/middleware/auth');

// --- Express + HTTP + Socket.IO ---
const app    = express();
const server = http.createServer(app);
const io     = new Server(server, { cors: { origin: '*' } });

global.io = io;

// --- Middleware ---
app.use(cors({
    origin      : process.env.CORS_ORIGIN || 'http://localhost:3000',
    credentials : true,
}));
app.use(morgan('dev'));
app.use(express.json());
app.use(cookieParser());

// --- Halaman Login (publik) ---
app.get('/login', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'login.html'));
});

// --- API Auth (publik) ---
app.use('/api/auth', require('./src/routes/auth'));

// --- API Internal (publik - dipanggil dari Python, tidak butuh JWT) ---
// HARUS didaftarkan SEBELUM middleware JWT lainnya
app.use('/api/internal', require('./src/routes/internal'));

// --- API (dilindungi JWT via Authorization header) ---
app.use('/api', require('./src/routes/sensor'));
app.use('/api', require('./src/routes/kontak'));
app.use('/api', require('./src/routes/anomali'));
app.use('/api', require('./src/routes/notifikasi'));

// --- Health Check (publik) ---
app.get('/health', (req, res) => {
    res.json({
        status   : 'ok',
        uptime   : process.uptime(),
        time     : new Date().toISOString(),
        services : {
            database : db.isConnected()         ? 'connected'    : 'disconnected',
            mqtt     : mqttClient.isConnected()  ? 'connected'    : 'disconnected',
            whatsapp : waBot.getStatus(),
        },
    });
});

// --- Static files ---
app.use(express.static(path.join(__dirname, 'public')));

// --- Dashboard utama (dilindungi cookie JWT) ---
app.get('/', requireAuthPage, (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// --- Fallback ---
app.get('*', (req, res) => res.redirect('/login'));

// --- Socket.IO ---
io.on('connection', async (socket) => {
    console.log(`[Socket.IO] Client terhubung: ${socket.id}`);

    const waStatus = waBot.getStatus();
    socket.emit('wa:status', { status: waStatus });

    // Jika WA sedang menunggu scan QR, langsung kirim QR ke client yang baru connect
    if (waStatus === 'qr') {
        const qr = waBot.getQR();
        if (qr) {
            try {
                const qrcode   = require('qrcode');
                const qrBase64 = await qrcode.toDataURL(qr);
                socket.emit('wa:qr', { qr: qrBase64 });
            } catch (e) {
                console.error('[Socket.IO] Gagal kirim QR ke client baru:', e.message);
            }
        }
    }

    socket.on('disconnect', () => {
        console.log(`[Socket.IO] Client disconnect: ${socket.id}`);
    });
});

// --- Startup ---
async function start() {
    try {
        await db.connect();
        console.log('[DB] PostgreSQL terhubung');

        mqttClient.connect();
        console.log('[MQTT] Menghubungkan ke broker...');

        await waBot.init();

        const PORT = process.env.PORT || 3000;
        server.listen(PORT, () => {
            console.log(`\n  IoT Monitoring Server aktif di http://localhost:${PORT}\n`);
        });

    } catch (err) {
        console.error('[STARTUP ERROR]', err);
        process.exit(1);
    }
}

start();
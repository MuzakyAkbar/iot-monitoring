/**
 * src/whatsapp.js - WhatsApp Bot (whatsapp-web.js)
 * Menampilkan QR Code di browser + terminal
 */

const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode     = require('qrcode');
const qrTerminal = require('qrcode-terminal');
const fs         = require('fs');

let client        = null;
let status        = 'initializing';  // initializing | qr | ready | disconnected
let qrData        = null;
let isDestroying  = false;           // flag: sedang dalam proses logout/destroy

async function init() {
  isDestroying = false;
  status       = 'initializing';
  qrData       = null;

  client = new Client({
    authStrategy: new LocalAuth({
      dataPath: process.env.WA_SESSION_PATH || './wa_session',
    }),
    puppeteer: {
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
      ],
    },
  });

  client.on('qr', async (qr) => {
    if (isDestroying) return;
    status = 'qr';
    qrData = qr;

    // Tampilkan di terminal
    console.log('\n[WhatsApp] QR Code - Scan dengan HP Anda:');
    qrTerminal.generate(qr, { small: true });

    // Buat base64 PNG untuk dikirim ke browser via Socket.IO
    try {
      const qrBase64 = await qrcode.toDataURL(qr);
      if (global.io) {
        global.io.emit('wa:qr', { qr: qrBase64 });
      }
    } catch (e) {
      console.error('[WA] Gagal generate QR base64:', e.message);
    }
  });

  client.on('ready', () => {
    if (isDestroying) return;
    status = 'ready';
    qrData = null;
    console.log(`\n[WhatsApp] ✓ Bot siap! Nama: ${process.env.WA_BOT_NAME || 'IoT Bot'}`);

    if (global.io) {
      global.io.emit('wa:status', { status: 'ready' });
    }
  });

  client.on('authenticated', () => {
    if (isDestroying) return;
    console.log('[WhatsApp] Autentikasi berhasil ✓');
    if (global.io) {
      global.io.emit('wa:status', { status: 'authenticated' });
    }
  });

  client.on('auth_failure', (msg) => {
    if (isDestroying) return;
    status = 'disconnected';
    console.error('[WhatsApp] Autentikasi gagal:', msg);
    if (global.io) {
      global.io.emit('wa:status', { status: 'auth_failure', message: msg });
    }
  });

  client.on('disconnected', (reason) => {
    status = 'disconnected';
    console.warn('[WhatsApp] Terputus:', reason);

    if (global.io) {
      global.io.emit('wa:status', { status: 'disconnected', reason });
    }

    // Jangan auto-reconnect jika sedang logout
    if (isDestroying) {
      console.log('[WA] Disconnected karena logout — skip auto-reconnect');
      return;
    }

    // Auto reconnect setelah 10 detik (hanya jika bukan logout)
    setTimeout(() => {
      if (isDestroying) return;
      console.log('[WhatsApp] Mencoba reconnect...');
      client.initialize();
    }, 10000);
  });

  console.log('[WhatsApp] Menginisialisasi bot...');
  await client.initialize();
}

/**
 * Kirim pesan WhatsApp ke satu nomor
 * @param {string} nomor  - Format: 628xxx (tanpa @c.us)
 * @param {string} pesan  - Teks pesan
 */
async function kirimPesan(nomor, pesan) {
  if (status !== 'ready') {
    throw new Error(`WhatsApp bot belum siap (status: ${status})`);
  }

  // Format nomor: 628xxx@c.us
  const chatId = nomor.includes('@c.us') ? nomor : `${nomor}@c.us`;

  const msg = await client.sendMessage(chatId, pesan);
  console.log(`[WhatsApp] ✓ Pesan terkirim ke ${nomor}: ${msg.id.id}`);
  return msg;
}

/**
 * Logout WhatsApp, hapus session, lalu re-initialize dengan QR baru
 */
async function logout() {
  console.log('[WA] Memulai proses logout...');
  isDestroying = true;
  status       = 'initializing';
  qrData       = null;

  // Destroy client yang ada
  try {
    if (client) {
      await client.destroy();
      client = null;
      console.log('[WA] Client destroyed');
    }
  } catch (e) {
    console.warn('[WA] Error saat destroy (aman diabaikan):', e.message);
    client = null;
  }

  // Hapus folder session
  const sessionPath = process.env.WA_SESSION_PATH || './wa_session';
  if (fs.existsSync(sessionPath)) {
    fs.rmSync(sessionPath, { recursive: true, force: true });
    console.log('[WA] Session folder dihapus:', sessionPath);
  }

  // Emit ke browser: minta QR baru
  if (global.io) {
    global.io.emit('wa:status', { status: 'qr_pending' });
  }

  // Re-init setelah jeda agar puppeteer lama benar-benar mati
  setTimeout(() => {
    console.log('[WA] Re-initializing untuk QR baru...');
    init().catch(e => {
      console.error('[WA] Re-init error:', e.message);
      if (global.io) {
        global.io.emit('wa:status', { status: 'disconnected', reason: e.message });
      }
    });
  }, 3000);
}

function getStatus() {
  return status;
}

function getQR() {
  return qrData;
}

module.exports = { init, kirimPesan, getStatus, getQR, logout };
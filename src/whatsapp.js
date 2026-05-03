/**
 * src/whatsapp.js - WhatsApp Bot (whatsapp-web.js)
 * Menampilkan QR Code di browser + terminal
 */

const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode  = require('qrcode');
const qrTerminal = require('qrcode-terminal');

let client  = null;
let status  = 'initializing';  // initializing | qr | ready | disconnected
let qrData  = null;            // base64 QR untuk dikirim ke browser

async function init() {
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
    status = 'ready';
    qrData = null;
    console.log(`\n[WhatsApp] ✓ Bot siap! Nama: ${process.env.WA_BOT_NAME || 'IoT Bot'}`);

    if (global.io) {
      global.io.emit('wa:status', { status: 'ready' });
    }
  });

  client.on('authenticated', () => {
    console.log('[WhatsApp] Autentikasi berhasil ✓');
    if (global.io) {
      global.io.emit('wa:status', { status: 'authenticated' });
    }
  });

  client.on('auth_failure', (msg) => {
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
    // Auto reconnect setelah 10 detik
    setTimeout(() => {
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

function getStatus() {
  return status;
}

function getQR() {
  return qrData;
}

module.exports = { init, kirimPesan, getStatus, getQR };
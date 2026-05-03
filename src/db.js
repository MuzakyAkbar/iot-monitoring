/**
 * src/db.js - PostgreSQL Connection Pool
 */

const { Pool } = require('pg');

let pool = null;
let _connected = false;

async function connect() {
  pool = new Pool({
    host     : process.env.DB_HOST     || 'localhost',
    port     : parseInt(process.env.DB_PORT || '5432', 10),
    database : process.env.DB_NAME     || 'iot_monitoring',
    user     : process.env.DB_USER     || 'postgres',
    password : process.env.DB_PASSWORD || '',
    max      : 10,                // max koneksi dalam pool
    idleTimeoutMillis   : 30000,
    connectionTimeoutMillis: 5000,
  });

  // Test koneksi
  const client = await pool.connect();
  await client.query('SELECT 1');
  client.release();
  _connected = true;

  pool.on('error', (err) => {
    console.error('[DB] Pool error:', err.message);
    _connected = false;
  });
}

function query(text, params) {
  if (!pool) throw new Error('Database belum terhubung. Panggil connect() terlebih dahulu.');
  return pool.query(text, params);
}

function isConnected() {
  return _connected;
}

module.exports = { connect, query, isConnected };
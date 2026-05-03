/**
 * src/mqtt.js - MQTT Client + Handler INSERT ke PostgreSQL
 *
 * Format payload JSON dari ESP32:
 * {
 *   "device_id"    : "esp32-panel-01",
 *   "tegangan"     : 220.5,
 *   "arus"         : 1.23,
 *   "daya"         : 271.21,
 *   "energi"       : 0.0753,
 *   "frekuensi"    : 50.01,
 *   "power_factor" : 0.998
 * }
 */

const mqtt = require('mqtt');
const db   = require('./db');

let client      = null;
let _connected  = false;

const BROKER_URL = `${process.env.MQTT_BROKER_URL || 'mqtt://localhost'}:${process.env.MQTT_BROKER_PORT || 1883}`;
const TOPIC      = process.env.MQTT_TOPIC_LISTRIK || 'sensor/listrik/#';
const CLIENT_ID  = process.env.MQTT_CLIENT_ID || 'server-iot-monitoring';

function connect() {
  const options = {
    clientId : CLIENT_ID,
    clean    : true,
    reconnectPeriod: 5000,
  };

  if (process.env.MQTT_USERNAME) {
    options.username = process.env.MQTT_USERNAME;
    options.password = process.env.MQTT_PASSWORD;
  }

  client = mqtt.connect(BROKER_URL, options);

  client.on('connect', () => {
    _connected = true;
    console.log(`[MQTT] Terhubung ke broker: ${BROKER_URL} ✓`);
    client.subscribe(TOPIC, { qos: 1 }, (err) => {
      if (err) {
        console.error('[MQTT] Subscribe error:', err.message);
      } else {
        console.log(`[MQTT] Subscribe topik: ${TOPIC}`);
      }
    });
  });

  client.on('message', handleMessage);

  client.on('error', (err) => {
    console.error('[MQTT] Error:', err.message);
    _connected = false;
  });

  client.on('close', () => {
    _connected = false;
    console.warn('[MQTT] Koneksi terputus, mencoba reconnect...');
  });

  client.on('reconnect', () => {
    console.log('[MQTT] Mencoba reconnect...');
  });
}

/**
 * Handle pesan MQTT masuk → INSERT ke PostgreSQL
 */
async function handleMessage(topic, message) {
  let payload;

  try {
    payload = JSON.parse(message.toString());
  } catch (e) {
    console.warn(`[MQTT] Payload bukan JSON valid dari topik ${topic}:`, message.toString());
    return;
  }

  console.log(`[MQTT] Pesan diterima dari ${topic}:`, payload);

  // Ekstrak device_id dari topik atau payload
  const device_id = payload.device_id || topic.split('/').pop() || 'unknown';

  try {
    const result = await db.query(
      `INSERT INTO listrik_sensor_data
         (device_id, topic, tegangan, arus, daya, energi, frekuensi, power_factor, raw_payload)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, received_at`,
      [
        device_id,
        topic,
        payload.tegangan     ?? null,
        payload.arus         ?? null,
        payload.daya         ?? null,
        payload.energi       ?? null,
        payload.frekuensi    ?? null,
        payload.power_factor ?? null,
        payload,
      ]
    );

    const inserted = result.rows[0];
    console.log(`[MQTT] ✓ Data tersimpan id=${inserted.id} device=${device_id}`);

    // Broadcast ke dashboard via Socket.IO
    if (global.io) {
      global.io.emit('sensor:data', {
        id        : inserted.id,
        device_id,
        topic,
        ...payload,
        received_at: inserted.received_at,
      });
    }

  } catch (err) {
    console.error(`[MQTT] Gagal INSERT ke DB:`, err.message);
  }
}

function isConnected() {
  return _connected;
}

function publish(topic, message) {
  if (client && _connected) {
    client.publish(topic, JSON.stringify(message), { qos: 1 });
  }
}

module.exports = { connect, isConnected, publish };
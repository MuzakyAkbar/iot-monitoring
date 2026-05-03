-- schema.sql - IoT Monitoring Database (Consolidated Version)
-- Database: iot_monitoring
-- Jalankan: psql -U postgres -d iot_monitoring -f schema.sql

-- ============================================================
-- 1. TABEL USERS (Master Data)
-- ============================================================
CREATE TABLE IF NOT EXISTS users (
    id            SERIAL PRIMARY KEY,
    username      VARCHAR(50)  UNIQUE NOT NULL,
    email         VARCHAR(150) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    nama_lengkap  VARCHAR(100),
    role          VARCHAR(20)  NOT NULL DEFAULT 'viewer',  -- admin | operator | viewer
    is_active     BOOLEAN      NOT NULL DEFAULT TRUE,
    last_login    TIMESTAMPTZ,
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- ============================================================
-- 2. TABEL REFRESH TOKENS (Auth)
-- ============================================================
CREATE TABLE IF NOT EXISTS refresh_tokens (
    id          BIGSERIAL PRIMARY KEY,
    user_id     INTEGER      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash  VARCHAR(255) UNIQUE NOT NULL,  -- SHA-256 dari raw token
    expires_at  TIMESTAMPTZ  NOT NULL,
    revoked     BOOLEAN      NOT NULL DEFAULT FALSE,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user ON refresh_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_hash ON refresh_tokens(token_hash);

-- ============================================================
-- 3. TABEL KONTAK PENGELOLA (Master Data)
-- ============================================================
CREATE TABLE IF NOT EXISTS pengelola_kontak (
    id         SERIAL PRIMARY KEY,
    nama       VARCHAR(100) NOT NULL,
    nomor_wa   VARCHAR(20)  UNIQUE NOT NULL, -- Format: 628xxx (tanpa +)
    jabatan    VARCHAR(100),
    is_active  BOOLEAN      NOT NULL DEFAULT TRUE,
    user_id    INTEGER      REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- ============================================================
-- 4. TABEL DATA SENSOR LISTRIK (Transaksi)
-- Menyimpan data real-time dari ESP32 via MQTT
-- ============================================================
CREATE TABLE IF NOT EXISTS listrik_sensor_data (
    id           BIGSERIAL PRIMARY KEY,
    device_id    VARCHAR(50)  NOT NULL,
    topic        VARCHAR(150),
    tegangan     NUMERIC(8,3),  -- Volt (V)
    arus         NUMERIC(8,4),  -- Ampere (A)
    daya         NUMERIC(10,3), -- Watt (W)
    energi       NUMERIC(12,6), -- kWh
    frekuensi    NUMERIC(6,3),  -- Hz
    power_factor NUMERIC(5,4),  -- 0.0000 - 1.0000
    raw_payload  JSONB,         -- Payload mentah dari MQTT
    received_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sensor_device       ON listrik_sensor_data(device_id);
CREATE INDEX IF NOT EXISTS idx_sensor_received     ON listrik_sensor_data(received_at DESC);
CREATE INDEX IF NOT EXISTS idx_sensor_device_time  ON listrik_sensor_data(device_id, received_at DESC);

-- ============================================================
-- 5. TABEL LOG ANOMALI (Transaksi)
-- Menyimpan log anomali yang dideteksi Python (Isolation Forest)
-- ============================================================
CREATE TABLE IF NOT EXISTS anomali_log (
    id             BIGSERIAL PRIMARY KEY,
    device_id      VARCHAR(50)  NOT NULL,
    sensor_data_id BIGINT       REFERENCES listrik_sensor_data(id) ON DELETE SET NULL,
    anomaly_score  NUMERIC(8,6), -- Skor presisi tinggi dari algoritma
    tegangan       NUMERIC(8,3),
    arus           NUMERIC(8,4),
    daya           NUMERIC(10,3),
    energi         NUMERIC(12,6),
    frekuensi      NUMERIC(6,3),
    power_factor   NUMERIC(5,4),
    keterangan     TEXT,
    notif_sent     BOOLEAN      NOT NULL DEFAULT FALSE,
    detected_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_anomali_device   ON anomali_log(device_id);
CREATE INDEX IF NOT EXISTS idx_anomali_detected ON anomali_log(detected_at DESC);
-- Index khusus untuk mencari anomali yang belum dikirim notifikasinya (mempercepat query)
CREATE INDEX IF NOT EXISTS idx_anomali_notif    ON anomali_log(notif_sent) WHERE notif_sent = FALSE;

-- ============================================================
-- 6. TABEL LOG NOTIFIKASI (Transaksi)
-- Log pengiriman notifikasi WhatsApp Baileys
-- ============================================================
CREATE TABLE IF NOT EXISTS notifikasi_log (
    id            BIGSERIAL PRIMARY KEY,
    anomali_id    BIGINT       REFERENCES anomali_log(id) ON DELETE SET NULL,
    nomor_wa      VARCHAR(20),
    nama_penerima VARCHAR(100),
    pesan         TEXT,
    status        VARCHAR(20)  NOT NULL DEFAULT 'pending', -- pending | sent | failed
    error_msg     TEXT,
    sent_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notif_anomali ON notifikasi_log(anomali_id);


-- ============================================================
-- SEED DATA (DATA AWAL)
-- ============================================================

-- 1. Insert Admin Pertama
-- Password default: Admin@1234  (bcrypt rounds=12)
INSERT INTO users (username, email, password_hash, nama_lengkap, role)
VALUES (
    'adminsck2',
    'admin@sck2.id',
    '$2b$12$LQv3c1yqBWVHxkd0LHAkCOYz6TtxMQJqhN8/LewdBPj/RKJGpE7Oy',
    'Administrator',
    'admin'
)
ON CONFLICT (username) DO NOTHING;

-- 2. Insert Contoh Kontak Pengelola
INSERT INTO pengelola_kontak (nama, nomor_wa, jabatan) 
VALUES
    ('Admin Utama',   '6281234567890', 'Administrator'),
    ('Teknisi Listrik','6289876543210', 'Teknisi')
ON CONFLICT (nomor_wa) DO NOTHING;
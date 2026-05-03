-- ============================================================
-- seed_dummy.sql - Data Dummy Sensor MQTT untuk Testing
-- Simulasi data dari ESP32 via MQTT ke listrik_sensor_data
-- Anomali akan dideteksi oleh Python (Isolation Forest)
-- Jalankan: psql -U postgres -h localhost -d iot_monitoring -f seed_dummy.sql
-- ============================================================

-- Bersihkan data lama jika ada
TRUNCATE listrik_sensor_data RESTART IDENTITY CASCADE;

-- ============================================================
-- esp32-panel-01 — 60 menit data normal sebagai baseline training
-- lalu sisipkan anomali di menit-menit tertentu
-- ============================================================
INSERT INTO listrik_sensor_data
    (device_id, topic, tegangan, arus, daya, energi, frekuensi, power_factor, received_at)
SELECT
    'esp32-panel-01',
    'sensor/listrik/esp32-panel-01',
    -- Tegangan normal 218-222V
    220.0 + (random() * 4 - 2),
    -- Arus normal 2.5-3.5A
    3.0 + (random() * 1 - 0.5),
    -- Daya ~660W
    (220.0 + (random() * 4 - 2)) * (3.0 + (random() * 1 - 0.5)) * (0.96 + random() * 0.03),
    -- Energi akumulasi
    ROUND((0.500 + gs * 0.0012)::numeric, 6),
    -- Frekuensi stabil
    50.0 + (random() * 0.1 - 0.05),
    -- Power factor bagus
    ROUND((0.96 + random() * 0.03)::numeric, 4),
    NOW() - INTERVAL '65 minutes' + (gs * INTERVAL '1 minute')
FROM generate_series(0, 54) AS gs;

-- ANOMALI: Tegangan drop parah
INSERT INTO listrik_sensor_data
    (device_id, topic, tegangan, arus, daya, energi, frekuensi, power_factor, received_at)
VALUES
    ('esp32-panel-01', 'sensor/listrik/esp32-panel-01',
     163.4, 6.1, 997.3, 0.568, 48.9, 0.769, NOW() - INTERVAL '10 minutes'),
    ('esp32-panel-01', 'sensor/listrik/esp32-panel-01',
     159.8, 6.5, 1038.7, 0.569, 48.7, 0.751, NOW() - INTERVAL '9 minutes'),
    ('esp32-panel-01', 'sensor/listrik/esp32-panel-01',
     167.2, 5.9, 986.5, 0.570, 49.1, 0.778, NOW() - INTERVAL '8 minutes');

-- ANOMALI: Arus sangat tinggi (beban berlebih)
INSERT INTO listrik_sensor_data
    (device_id, topic, tegangan, arus, daya, energi, frekuensi, power_factor, received_at)
VALUES
    ('esp32-panel-01', 'sensor/listrik/esp32-panel-01',
     217.3, 36.8, 7996.6, 0.612, 50.0, 0.998, NOW() - INTERVAL '4 minutes'),
    ('esp32-panel-01', 'sensor/listrik/esp32-panel-01',
     215.8, 39.2, 8459.4, 0.614, 49.9, 0.997, NOW() - INTERVAL '3 minutes');

-- Data terbaru normal (agar device terdeteksi aktif dalam 10 menit)
INSERT INTO listrik_sensor_data
    (device_id, topic, tegangan, arus, daya, energi, frekuensi, power_factor, received_at)
VALUES
    ('esp32-panel-01', 'sensor/listrik/esp32-panel-01',
     219.8, 3.1, 681.4, 0.616, 50.0, 0.968, NOW() - INTERVAL '2 minutes'),
    ('esp32-panel-01', 'sensor/listrik/esp32-panel-01',
     220.2, 3.0, 660.6, 0.617, 50.0, 0.972, NOW() - INTERVAL '1 minute');

-- ============================================================
-- esp32-panel-02 — 60 menit data normal sebagai baseline
-- lalu sisipkan anomali tegangan tinggi dan power factor buruk
-- ============================================================
INSERT INTO listrik_sensor_data
    (device_id, topic, tegangan, arus, daya, energi, frekuensi, power_factor, received_at)
SELECT
    'esp32-panel-02',
    'sensor/listrik/esp32-panel-02',
    219.5 + (random() * 3 - 1.5),
    1.8 + (random() * 0.6 - 0.3),
    (219.5 + (random() * 3 - 1.5)) * (1.8 + (random() * 0.6 - 0.3)) * (0.94 + random() * 0.04),
    ROUND((0.200 + gs * 0.0008)::numeric, 6),
    50.0 + (random() * 0.12 - 0.06),
    ROUND((0.94 + random() * 0.04)::numeric, 4),
    NOW() - INTERVAL '65 minutes' + (gs * INTERVAL '1 minute')
FROM generate_series(0, 54) AS gs;

-- ANOMALI: Tegangan sangat tinggi (overvoltage)
INSERT INTO listrik_sensor_data
    (device_id, topic, tegangan, arus, daya, energi, frekuensi, power_factor, received_at)
VALUES
    ('esp32-panel-02', 'sensor/listrik/esp32-panel-02',
     257.3, 2.2, 566.1, 0.244, 51.1, 0.712, NOW() - INTERVAL '7 minutes'),
    ('esp32-panel-02', 'sensor/listrik/esp32-panel-02',
     263.1, 2.4, 631.4, 0.245, 51.4, 0.693, NOW() - INTERVAL '6 minutes');

-- ANOMALI: Power factor sangat buruk
INSERT INTO listrik_sensor_data
    (device_id, topic, tegangan, arus, daya, energi, frekuensi, power_factor, received_at)
VALUES
    ('esp32-panel-02', 'sensor/listrik/esp32-panel-02',
     220.5, 4.8, 634.7, 0.248, 50.0, 0.599, NOW() - INTERVAL '3 minutes'),
    ('esp32-panel-02', 'sensor/listrik/esp32-panel-02',
     221.0, 4.6, 609.0, 0.249, 50.1, 0.612, NOW() - INTERVAL '2 minutes');

-- Data terbaru normal (agar device aktif)
INSERT INTO listrik_sensor_data
    (device_id, topic, tegangan, arus, daya, energi, frekuensi, power_factor, received_at)
VALUES
    ('esp32-panel-02', 'sensor/listrik/esp32-panel-02',
     219.9, 1.9, 417.8, 0.250, 50.0, 0.951, NOW() - INTERVAL '1 minute');

-- ============================================================
-- VERIFIKASI
-- ============================================================
SELECT '=== DATA TERSIMPAN ===' AS info;
SELECT
    device_id,
    COUNT(*)                             AS total_rows,
    ROUND(MIN(tegangan)::numeric, 1)     AS min_tegangan,
    ROUND(MAX(tegangan)::numeric, 1)     AS max_tegangan,
    ROUND(MIN(arus)::numeric, 2)         AS min_arus,
    ROUND(MAX(arus)::numeric, 2)         AS max_arus,
    ROUND(MIN(power_factor)::numeric, 3) AS min_pf,
    MAX(received_at)                     AS data_terakhir
FROM listrik_sensor_data
GROUP BY device_id
ORDER BY device_id;

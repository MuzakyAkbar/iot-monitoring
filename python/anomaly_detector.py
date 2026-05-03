#!/usr/bin/env python3
"""
anomaly_detector.py - Deteksi Anomali Listrik dengan Isolation Forest
Berjalan sebagai background scheduler, query DB, deteksi anomali,
lalu POST ke Express backend untuk kirim notifikasi WA.
"""

import os
import time
import json
import logging
import requests
import psycopg2
import psycopg2.extras
import numpy as np
import pandas as pd

from datetime   import datetime, timezone
from dotenv     import load_dotenv
from sklearn.ensemble         import IsolationForest
from sklearn.preprocessing    import StandardScaler

# ─── Load .env ────────────────────────────────────────────────────────────────
load_dotenv()

# ─── Logging ──────────────────────────────────────────────────────────────────
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s [%(levelname)s] %(message)s',
    datefmt='%Y-%m-%d %H:%M:%S',
    handlers=[
        logging.StreamHandler(),
        logging.FileHandler('anomaly_detector.log', encoding='utf-8'),
    ]
)
logger = logging.getLogger(__name__)

# ─── Konfigurasi ──────────────────────────────────────────────────────────────
DB_CONFIG = {
    'host'    : os.getenv('PYTHON_DB_HOST',     'localhost'),
    'port'    : int(os.getenv('PYTHON_DB_PORT', '5432')),
    'dbname'  : os.getenv('PYTHON_DB_NAME',     'iot_monitoring'),
    'user'    : os.getenv('PYTHON_DB_USER',     'postgres'),
    'password': os.getenv('PYTHON_DB_PASSWORD', ''),
}

NOTIFY_URL       = os.getenv('PYTHON_NOTIFY_URL',         'http://localhost:3000/api/internal/notify-anomaly')
INTERNAL_SECRET  = os.getenv('INTERNAL_API_SECRET',       '')
CHECK_INTERVAL   = int(os.getenv('ANOMALY_CHECK_INTERVAL', '60'))   # detik
CONTAMINATION    = float(os.getenv('ANOMALY_CONTAMINATION', '0.05'))  # 5% dianggap anomali
LOOKBACK_MINUTES = int(os.getenv('ANOMALY_LOOKBACK_MINUTES', '60'))  # menit data untuk training
MIN_SAMPLES      = 20   # Minimum data agar model bisa dilatih


# ─── Fitur yang digunakan untuk deteksi ───────────────────────────────────────
FEATURES = ['tegangan', 'arus', 'daya', 'frekuensi', 'power_factor']


# ─── Database ─────────────────────────────────────────────────────────────────
def get_db_connection():
    return psycopg2.connect(**DB_CONFIG, cursor_factory=psycopg2.extras.RealDictCursor)


def fetch_recent_data(device_id: str, minutes: int) -> pd.DataFrame:
    """Ambil data sensor terbaru dari PostgreSQL."""
    sql = """
        SELECT id, device_id, tegangan, arus, daya, energi,
               frekuensi, power_factor, received_at
        FROM listrik_sensor_data
        WHERE device_id = %s
          AND received_at >= NOW() - INTERVAL '%s minutes'
          AND tegangan    IS NOT NULL
          AND arus        IS NOT NULL
          AND daya        IS NOT NULL
        ORDER BY received_at ASC
    """
    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(sql, (device_id, minutes))
                rows = cur.fetchall()
        return pd.DataFrame([dict(r) for r in rows])
    except Exception as e:
        logger.error(f"[DB] Gagal fetch data device {device_id}: {e}")
        return pd.DataFrame()


def get_active_devices() -> list:
    """Ambil daftar device yang aktif dalam 10 menit terakhir."""
    sql = """
        SELECT DISTINCT device_id
        FROM listrik_sensor_data
        WHERE received_at >= NOW() - INTERVAL '10 minutes'
    """
    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(sql)
                return [row['device_id'] for row in cur.fetchall()]
    except Exception as e:
        logger.error(f"[DB] Gagal get devices: {e}")
        return []


def get_unnotified_anomalies() -> list:
    """Ambil anomali yang belum dikirim notifikasinya."""
    sql = """
        SELECT id, device_id, anomaly_score, tegangan, arus, daya,
               energi, frekuensi, power_factor, keterangan, detected_at
        FROM anomali_log
        WHERE notif_sent = false
        ORDER BY detected_at DESC
        LIMIT 10
    """
    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(sql)
                return [dict(r) for r in cur.fetchall()]
    except Exception as e:
        logger.error(f"[DB] Gagal get anomali pending: {e}")
        return []


def save_anomaly(device_id: str, row: dict, score: float, keterangan: str) -> int | None:
    """Simpan anomali ke tabel anomali_log, return id."""
    sql = """
        INSERT INTO anomali_log
          (device_id, anomaly_score, tegangan, arus, daya, energi,
           frekuensi, power_factor, keterangan, sensor_data_id, notif_sent)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, false)
        RETURNING id
    """
    try:
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                cur.execute(sql, (
                    device_id,
                    float(score),
                    row.get('tegangan'),
                    row.get('arus'),
                    row.get('daya'),
                    row.get('energi'),
                    row.get('frekuensi'),
                    row.get('power_factor'),
                    keterangan,
                    row.get('id'),
                ))
                anomali_id = cur.fetchone()['id']
            conn.commit()
        return anomali_id
    except Exception as e:
        logger.error(f"[DB] Gagal simpan anomali: {e}")
        return None


# ─── Isolation Forest ─────────────────────────────────────────────────────────
class AnomalyDetector:
    def __init__(self, contamination: float = 0.05):
        self.contamination = contamination
        self.model   = None
        self.scaler  = None
        self._trained_on = 0  # jumlah sample saat training terakhir

    def fit(self, df: pd.DataFrame) -> bool:
        """Latih model dengan data historis."""
        valid = df[FEATURES].dropna()
        if len(valid) < MIN_SAMPLES:
            logger.warning(f"Data tidak cukup untuk training: {len(valid)} < {MIN_SAMPLES}")
            return False

        self.scaler = StandardScaler()
        X = self.scaler.fit_transform(valid.values)

        self.model = IsolationForest(
            n_estimators   = 200,
            contamination  = self.contamination,
            max_samples    = min(256, len(X)),
            random_state   = 42,
            n_jobs         = -1,
        )
        self.model.fit(X)
        self._trained_on = len(valid)
        logger.info(f"[Model] Training selesai dengan {len(valid)} sampel (contamination={self.contamination})")
        return True

    def predict(self, df: pd.DataFrame) -> pd.DataFrame:
        """
        Prediksi anomali pada data terbaru.
        Return DataFrame dengan kolom tambahan: is_anomaly, anomaly_score
        """
        if self.model is None or self.scaler is None:
            raise RuntimeError("Model belum dilatih, panggil fit() terlebih dahulu")

        result = df.copy()
        valid_mask = result[FEATURES].notna().all(axis=1)

        # Default: semua normal
        result['is_anomaly']   = False
        result['anomaly_score'] = 0.0

        if valid_mask.sum() == 0:
            return result

        X = self.scaler.transform(result.loc[valid_mask, FEATURES].values)

        # decision_function: semakin negatif = semakin anomali
        # Konversi ke skor 0-1: lebih tinggi = lebih anomali
        raw_scores = self.model.decision_function(X)
        # Normalisasi ke [0,1] — skor anomali tinggi = lebih mencurigakan
        min_s, max_s = raw_scores.min(), raw_scores.max()
        if max_s - min_s > 1e-9:
            normalized = 1 - (raw_scores - min_s) / (max_s - min_s)
        else:
            normalized = np.zeros_like(raw_scores)

        predictions = self.model.predict(X)  # -1 = anomali, 1 = normal

        result.loc[valid_mask, 'is_anomaly']    = predictions == -1
        result.loc[valid_mask, 'anomaly_score'] = normalized

        return result

    def generate_keterangan(self, row: dict) -> str:
        """Buat teks keterangan anomali berdasarkan nilai sensor."""
        issues = []

        teg = row.get('tegangan')
        if teg is not None:
            if teg < 180:
                issues.append(f"Tegangan sangat rendah ({teg:.1f}V, normal 198-242V)")
            elif teg > 242:
                issues.append(f"Tegangan sangat tinggi ({teg:.1f}V, normal 198-242V)")
            elif teg < 198:
                issues.append(f"Tegangan rendah ({teg:.1f}V)")

        arus = row.get('arus')
        if arus is not None and arus > 30:
            issues.append(f"Arus tinggi ({arus:.2f}A)")

        pf = row.get('power_factor')
        if pf is not None and pf < 0.8:
            issues.append(f"Power factor buruk ({pf:.3f}, ideal ≥ 0.85)")

        freq = row.get('frekuensi')
        if freq is not None and (freq < 49 or freq > 51):
            issues.append(f"Frekuensi tidak stabil ({freq:.2f}Hz, ideal 50Hz)")

        if issues:
            return "Indikasi: " + "; ".join(issues)
        return "Pola data tidak normal terdeteksi oleh Isolation Forest AI"


# ─── Notifikasi ke Express ─────────────────────────────────────────────────────
def kirim_notifikasi(anomali_data: dict) -> bool:
    """HTTP POST ke Express backend untuk trigger WA."""
    headers = {'Content-Type': 'application/json'}
    if INTERNAL_SECRET:
        headers['X-Internal-Secret'] = INTERNAL_SECRET

    try:
        response = requests.post(
            NOTIFY_URL,
            json=anomali_data,
            headers=headers,
            timeout=30,
        )
        if response.status_code == 200:
            data = response.json()
            logger.info(f"[Notify] Notifikasi terkirim: {data.get('sent',0)} WA sukses")
            return True
        else:
            logger.error(f"[Notify] Gagal: HTTP {response.status_code} - {response.text}")
            return False
    except requests.exceptions.ConnectionError:
        logger.error("[Notify] Tidak bisa connect ke Express server (apakah server.js berjalan?)")
        return False
    except Exception as e:
        logger.error(f"[Notify] Exception: {e}")
        return False


# ─── Main Loop ────────────────────────────────────────────────────────────────
def process_device(device_id: str, detector: AnomalyDetector):
    """Proses satu device: ambil data, training, deteksi, simpan, notif."""
    logger.info(f"[Detector] Memproses device: {device_id}")

    # Ambil data historis untuk training
    df = fetch_recent_data(device_id, LOOKBACK_MINUTES)
    if df.empty:
        logger.warning(f"[Detector] Tidak ada data untuk device {device_id}")
        return

    logger.info(f"[Detector] {len(df)} baris data ditemukan untuk {device_id}")

    # Training Isolation Forest
    if not detector.fit(df):
        return

    # Ambil data terbaru (5 menit terakhir) untuk diprediksi
    df_recent = fetch_recent_data(device_id, minutes=5)
    if df_recent.empty:
        return

    # Prediksi
    result = detector.predict(df_recent)
    anomalies = result[result['is_anomaly'] == True]

    if anomalies.empty:
        logger.info(f"[Detector] ✓ Tidak ada anomali pada device {device_id}")
        return

    logger.warning(f"[Detector] ⚠️  {len(anomalies)} anomali terdeteksi pada {device_id}!")

    # Ambil anomali terburuk (skor tertinggi)
    worst = anomalies.sort_values('anomaly_score', ascending=False).iloc[0]
    row_dict = worst.to_dict()

    keterangan  = detector.generate_keterangan(row_dict)
    anomaly_id  = save_anomaly(device_id, row_dict, row_dict['anomaly_score'], keterangan)

    if anomaly_id is None:
        logger.error(f"[Detector] Gagal menyimpan anomali ke DB")
        return

    # Kirim notifikasi ke Express
    payload = {
        'anomali_id'   : anomaly_id,
        'device_id'    : device_id,
        'anomaly_score': float(row_dict['anomaly_score']),
        'tegangan'     : float(row_dict.get('tegangan') or 0),
        'arus'         : float(row_dict.get('arus') or 0),
        'daya'         : float(row_dict.get('daya') or 0),
        'energi'       : float(row_dict.get('energi') or 0) if row_dict.get('energi') else None,
        'frekuensi'    : float(row_dict.get('frekuensi') or 0),
        'power_factor' : float(row_dict.get('power_factor') or 0),
        'keterangan'   : keterangan,
        'detected_at'  : datetime.now(timezone.utc).isoformat(),
    }

    kirim_notifikasi(payload)


def main():
    logger.info("=" * 60)
    logger.info(" IoT Anomaly Detector - Isolation Forest")
    logger.info(f" Interval  : {CHECK_INTERVAL} detik")
    logger.info(f" Lookback  : {LOOKBACK_MINUTES} menit")
    logger.info(f" Contamin. : {CONTAMINATION*100:.0f}%")
    logger.info(f" DB        : {DB_CONFIG['host']}:{DB_CONFIG['port']}/{DB_CONFIG['dbname']}")
    logger.info(f" Notify URL: {NOTIFY_URL}")
    logger.info("=" * 60)

    # Satu detector per device (cached)
    detectors: dict[str, AnomalyDetector] = {}

    while True:
        try:
            devices = get_active_devices()

            if not devices:
                logger.info("[Main] Tidak ada device aktif saat ini, menunggu...")
            else:
                logger.info(f"[Main] Memproses {len(devices)} device aktif: {devices}")
                for device_id in devices:
                    if device_id not in detectors:
                        detectors[device_id] = AnomalyDetector(contamination=CONTAMINATION)
                    process_device(device_id, detectors[device_id])

        except KeyboardInterrupt:
            logger.info("\n[Main] Dihentikan oleh pengguna. Sampai jumpa!")
            break
        except Exception as e:
            logger.exception(f"[Main] Error tidak terduga: {e}")

        logger.info(f"[Main] Tidur {CHECK_INTERVAL} detik...\n")
        time.sleep(CHECK_INTERVAL)


if __name__ == '__main__':
    main()
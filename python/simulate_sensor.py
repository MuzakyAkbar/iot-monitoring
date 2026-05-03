#!/usr/bin/env python3
"""
simulate_sensor.py - Simulasi data sensor ESP32
Insert data langsung ke DB setiap 30 detik.
Setiap ~3 siklus normal, akan ada 1 siklus anomali.
"""

import os
import time
import random
import psycopg2
import psycopg2.extras
from datetime import datetime, timezone
from dotenv import load_dotenv

load_dotenv(dotenv_path=os.path.join(os.path.dirname(__file__), '..', '.env'))

DB_CONFIG = {
    'host'    : os.getenv('PYTHON_DB_HOST',     'localhost'),
    'port'    : int(os.getenv('PYTHON_DB_PORT', '5432')),
    'dbname'  : os.getenv('PYTHON_DB_NAME',     'iot_monitoring'),
    'user'    : os.getenv('PYTHON_DB_USER',     'postgres'),
    'password': os.getenv('PYTHON_DB_PASSWORD', ''),
}

DEVICES = ['esp32-panel-01', 'esp32-panel-02']
INTERVAL = 30  # detik

def get_conn():
    return psycopg2.connect(**DB_CONFIG, cursor_factory=psycopg2.extras.RealDictCursor)

def insert_sensor(device_id, tegangan, arus, daya, energi, frekuensi, power_factor):
    sql = """
        INSERT INTO listrik_sensor_data
            (device_id, topic, tegangan, arus, daya, energi, frekuensi, power_factor)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
        RETURNING id, received_at
    """
    topic = f"sensor/listrik/{device_id}"
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(sql, (device_id, topic, tegangan, arus, daya, energi, frekuensi, power_factor))
            row = cur.fetchone()
        conn.commit()
    return row

def normal_data(device_id, energi_base):
    tegangan     = round(random.uniform(218, 222), 2)
    arus         = round(random.uniform(2.5, 3.5), 3)
    power_factor = round(random.uniform(0.95, 0.99), 4)
    daya         = round(tegangan * arus * power_factor, 2)
    frekuensi    = round(random.uniform(49.95, 50.05), 3)
    energi       = round(energi_base + random.uniform(0.001, 0.002), 6)
    return tegangan, arus, daya, energi, frekuensi, power_factor

def anomaly_data(device_id, energi_base, anomaly_type):
    energi = round(energi_base + random.uniform(0.001, 0.002), 6)

    if anomaly_type == 'voltage_drop':
        tegangan     = round(random.uniform(155, 170), 2)
        arus         = round(random.uniform(5.5, 7.0), 3)
        frekuensi    = round(random.uniform(48.5, 49.2), 3)
        power_factor = round(random.uniform(0.72, 0.78), 4)
        daya         = round(tegangan * arus * power_factor, 2)
        print(f"  ⚡ ANOMALI tegangan drop: {tegangan}V")

    elif anomaly_type == 'overcurrent':
        tegangan     = round(random.uniform(215, 219), 2)
        arus         = round(random.uniform(35, 42), 3)
        frekuensi    = round(random.uniform(49.8, 50.1), 3)
        power_factor = round(random.uniform(0.96, 0.99), 4)
        daya         = round(tegangan * arus * power_factor, 2)
        print(f"  ⚡ ANOMALI arus tinggi: {arus}A")

    elif anomaly_type == 'overvoltage':
        tegangan     = round(random.uniform(255, 268), 2)
        arus         = round(random.uniform(1.8, 2.5), 3)
        frekuensi    = round(random.uniform(51.0, 51.5), 3)
        power_factor = round(random.uniform(0.68, 0.75), 4)
        daya         = round(tegangan * arus * power_factor, 2)
        print(f"  ⚡ ANOMALI overvoltage: {tegangan}V")

    elif anomaly_type == 'bad_pf':
        tegangan     = round(random.uniform(218, 222), 2)
        arus         = round(random.uniform(4.0, 5.0), 3)
        frekuensi    = round(random.uniform(49.9, 50.1), 3)
        power_factor = round(random.uniform(0.55, 0.65), 4)
        daya         = round(tegangan * arus * power_factor, 2)
        print(f"  ⚡ ANOMALI power factor buruk: {power_factor}")

    return tegangan, arus, daya, energi, frekuensi, power_factor


def main():
    print("=" * 50)
    print(" Simulator Sensor ESP32")
    print(f" Devices : {DEVICES}")
    print(f" Interval: {INTERVAL} detik")
    print(f" DB      : {DB_CONFIG['host']}:{DB_CONFIG['port']}/{DB_CONFIG['dbname']}")
    print("=" * 50)
    print("Tekan Ctrl+C untuk berhenti\n")

    # Siklus anomali per device
    # Format: {device_id: siklus_ke}
    cycle = {d: 0 for d in DEVICES}
    energi = {d: round(random.uniform(0.3, 1.0), 3) for d in DEVICES}

    # Pola anomali bergilir per device
    anomaly_patterns = {
        'esp32-panel-01': ['voltage_drop', 'overcurrent'],
        'esp32-panel-02': ['overvoltage', 'bad_pf'],
    }

    while True:
        now = datetime.now().strftime('%H:%M:%S')
        print(f"\n[{now}] Siklus insert...")

        for device_id in DEVICES:
            cycle[device_id] += 1
            is_anomaly = (cycle[device_id] % 4 == 0)  # setiap 4 siklus = anomali

            if is_anomaly:
                patterns = anomaly_patterns.get(device_id, ['voltage_drop'])
                atype = patterns[(cycle[device_id] // 4 - 1) % len(patterns)]
                teg, arus, daya, eng, freq, pf = anomaly_data(device_id, energi[device_id], atype)
            else:
                teg, arus, daya, eng, freq, pf = normal_data(device_id, energi[device_id])

            energi[device_id] = eng

            try:
                row = insert_sensor(device_id, teg, arus, daya, eng, freq, pf)
                status = "⚠️ ANOMALI" if is_anomaly else "✓ normal"
                print(f"  [{device_id}] {status} | V={teg} A={arus} PF={pf} → id={row['id']}")
            except Exception as e:
                print(f"  [{device_id}] ERROR: {e}")

        print(f"  Menunggu {INTERVAL} detik...")
        time.sleep(INTERVAL)


if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        print("\n\nSimulator dihentikan.")

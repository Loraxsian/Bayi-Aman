# BAYI-AMAN — Sistem Keamanan & Kenyamanan Bayi Berbasis IoT, Edge Computer Vision, Kamera PTZ, dan Kontrol Suhu Ruangan

> **Proyek Individu Ujian Tengah Semester (UTS) — Pengantar Rekayasa dan Desain (PRD)**  
> **Mahasiswa:** Andrian Gilbert Tampubolon (`NIM: 2622006`)  
> **Program Studi:** Teknik Komputer, Fakultas Teknologi Informasi, Institut Teknologi Batam (ITEBA)  
> **Dosen Pengampu:** Zainul Munir, S.T., Me.TC  

---

## Ringkasan Sistem

**BAYI-AMAN** adalah purwarupa sistem pengawasan keamanan ruang tidur/bermain bayi dan pengendali kenyamanan termal kamar yang dirancang khusus untuk iklim tropis lembap **Kota Batam** (`30–33 °C`, `78–85% RH`) dengan prinsip **100% Privasi Lokal (*Edge Computing*)** sesuai **UU Pelindungan Data Pribadi (UU PDP) No. 27 Tahun 2022**.

### Fitur Utama Prototipe
1. **Deteksi 3 Zona Poligon Fleksibel (`YOLOv8n` + `OpenCV`):** Membedakan **Zona Aman (Hijau)**, **Zona Pantau/Siaga (Kuning)**, dan **Zona Bahaya (Merah)** secara *real-time* (`>= 10 FPS`, latensi `<= 100 ms`).
2. **Pelacakan Kamera PTZ Proporsional & *Auto-Reset Home View*:** Menggerakkan servo Pan (`0°–180°`) dan Tilt (`15°–120°`) dengan konstanta `Kp = 0,09°/piksel` saat bayi memasuki Zona Pantau, serta kembali otomatis ke **Preset Utama (`Pan 90°, Tilt 60°`)** ketika bayi kembali aman.
3. **Peringatan Darurat Cepat (`<= 1,0 Detik`):** Mengaktifkan *Active Buzzer* lokal `85 dB` pada ESP32 (`GPIO 25`), *Digital Zoom*, dan log peringatan di dasbor web.
4. **Kendali Suhu Histeresis Bebas *Chattering* (`DHT22`):** Menyalakan kipas melalui *Relay Optocoupler* berisolasi galvanik (`GPIO 26`) saat suhu kamar `>= 27,5 °C` dan mematikannya saat `<= 26,5 °C` (ditambah dukungan opsional *IR Blaster* `38 kHz` pada `GPIO 27` untuk AC *Split*).
5. **Arsitektur *Dual-Buck* Anti-*Brownout* & UPS DC 2S 18650 (`19,24 Wh`):** Memisahkan jalur daya logika `5V` (**Buck 1**) dari jalur motor servo `5V` (**Buck 2**) serta menopang operasi penuh `>= 60 menit` saat pemadaman listrik.

---

## Struktur Repositori

```text
bayi-aman-iot-edge/
├── docs/                              # Website Prototipe Interaktif (Siap GitHub Pages!)
│   ├── index.html                     # Antarmuka Dual-Persona 3-Tab (Pantau, Atur 3 Zona, Lab Uji & MQTT)
│   ├── style.css                      # Desain responsif Mobile-First + Mode Terang/Gelap (100% lokal)
│   └── app.js                         # Mesin simulasi Poligon CV 640x480, PTZ Proporsional, Histeresis & Fault Handling
├── firmware/
│   └── esp32_bayiaman/
│       └── esp32_bayiaman.ino         # Firmware C++ ESP32 (DHT22, 2x Servo, Relay, Buzzer, IR, AP Fallback)
├── edge-vision/
│   ├── bayiaman_edge_cv.py            # Skrip Python Edge-CV (OpenCV + YOLOv8n + Paho-MQTT + Mode Simulasi)
│   ├── zones_config.json              # Kalibrasi koordinat poligon 3 zona pada Home View (640x480)
│   └── requirements.txt               # Daftar pustaka Python untuk Raspberry Pi 4B / Laptop
├── wokwi/
│   ├── diagram.json                   # Rangkaian simulator perangkat keras ESP32 di Wokwi
│   └── wokwi.toml                     # Konfigurasi proyek Wokwi
└── README.md
```

---

## Pemetaan Pinout ESP32 (Sesuai Skema Rangkaian)

| Komponen / Subsistem | Pin ESP32 | Tipe Sinyal | Keterangan Rekayasa |
| :--- | :---: | :---: | :--- |
| Sensor Suhu & RH **DHT22** | `GPIO 4` | Digital 1-Wire | Laju baca `0,5 Hz` + *Fail-Safe* `NaN` paksa kipas OFF |
| Motor **Servo Pan** (MG90S) | `GPIO 13` | PWM `50 Hz` | Sudut `0°–180°` (*Home View* = `90°`), Catu Daya **Buck 2** |
| Motor **Servo Tilt** (MG90S) | `GPIO 14` | PWM `50 Hz` | Sudut `15°–120°` (*Home View* = `60°`), Catu Daya **Buck 2** |
| **Active Buzzer** 85 dB | `GPIO 25` | Digital Output | Peringatan lokal otonom tanpa bergantung internet |
| **Relay Optocoupler** Kipas | `GPIO 26` | Digital Output | Isolasi galvanik beban 220V AC + Sekering 3A |
| **IR Blaster** 940 nm | `GPIO 27` | Carrier `38 kHz` | Opsional kendali AC *Split* setpoint nyaman `26 °C` |

---

## Cara Menjalankan Prototipe

### 1. Membuka Website Prototipe Interaktif (Lokal maupun GitHub Pages)
* **Secara Lokal (Tanpa Server):** Buka langsung berkas `docs/index.html` menggunakan peramban modern (Chrome / Firefox / Edge). Seret ikon bayi pada kanvas kamera, ubah titik poligon zona, geser slider suhu kamar Batam, atau klik **"Jalankan Skenario Demo Otomatis"** serta tombol **Uji Fault Handling**.
* **Melalui GitHub Pages:** Setelah repositori di-*push* ke GitHub, buka **Settings -> Pages -> Build and deployment**, pilih **Branch: `main`** dan folder **`/docs`**, lalu klik **Save**. Website prototipe langsung dapat diakses publik melalui tautan `https://<username-github>.github.io/bayi-aman-iot-edge/`.

### 2. Menjalankan Verifikasi Logika Python Edge-Vision
```bash
python3 edge-vision/bayiaman_edge_cv.py --simulate
```
Untuk menjalankan bersama webcam nyata dan model `YOLOv8n`:
```bash
pip install -r edge-vision/requirements.txt
python3 edge-vision/bayiaman_edge_cv.py
```

### 3. Menjalankan Simulasi Rangkaian ESP32 di Wokwi
1. Buka [wokwi.com](https://wokwi.com) -> pilih proyek baru **ESP32**.
2. Salin isi `firmware/esp32_bayiaman/esp32_bayiaman.ino` ke tab sketsa utama.
3. Salin isi `wokwi/diagram.json` ke tab `diagram.json`, lalu klik **Start Simulation**.

---

## Lisensi & Etika Privasi
Dikembangkan untuk keperluan akademik Program Studi Teknik Komputer ITEBA Batam. Seluruh pemrosesan citra kamera dirancang berjalan pada memori lokal perangkat tepi (*Edge*) tanpa mengunggah rekaman ruang privat anak ke pihak ketiga.

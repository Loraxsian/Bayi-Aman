/**
 * ============================================================================
 * PROYEK   : BAYI-AMAN (Sistem Keamanan & Kenyamanan Bayi Berbasis Edge-IoT)
 * MODUL    : Firmware Node Aktuator & Sensor Lingkungan ESP32 (v2.0)
 * PENULIS  : Andrian Gilbert Tampubolon (NIM: 2622006)
 * INSTITUSI: Program Studi Teknik Komputer, ITEBA Batam
 * ============================================================================
 * Pemetaan Pinout Perangkat Keras (Sesuai Skema Rangkaian Tabel 17 Laporan):
 *   - GPIO 4  : Data Digital Sensor Suhu & Kelembapan DHT22 (Pull-up 4,7 kOhm)
 *   - GPIO 13 : Sinyal PWM Servo Pan Horizontal (0 - 180 derajat, Home = 90)
 *   - GPIO 14 : Sinyal PWM Servo Tilt Vertikal  (15 - 120 derajat, Home = 60)
 *   - GPIO 25 : Penggerak Active Buzzer Lokal 85 dB (Alarm <= 1,0 detik)
 *   - GPIO 26 : Input Driver Relay Optocoupler 1-Ch (Kipas Angin 220V AC)
 *   - GPIO 27 : Emiter LED Inframerah 940 nm (38 kHz Carrier untuk AC Split)
 *
 * Catatan Catu Daya Anti-Brownout (RT-01):
 *   - ESP32 disuplai dari Buck 1 (5,0V Logika Stabil).
 *   - Kedua Servo MG90S disuplai terpisah dari Buck 2 (5,0V Aktuator + Elko 1000uF)
 *     dengan referensi GND disatukan (Common Ground).
 * ============================================================================
 */

#include <WiFi.h>
#include <PubSubClient.h>
#include <ESP32Servo.h>
#include <DHT.h>
#include <ArduinoJson.h>

// -------------------- KONFIGURASI PIN GPIO AMAN BOOT --------------------
constexpr uint8_t PIN_DHT22       = 4;
constexpr uint8_t PIN_SERVO_PAN   = 13;
constexpr uint8_t PIN_SERVO_TILT  = 14;
constexpr uint8_t PIN_BUZZER      = 25;
constexpr uint8_t PIN_RELAY_FAN   = 26;
constexpr uint8_t PIN_IR_BLASTER  = 27;

// -------------------- PARAMETER KENDALI & KALIBRASI ---------------------
constexpr int   HOME_PAN_DEG      = 90;
constexpr int   HOME_TILT_DEG     = 60;
constexpr int   MIN_TILT_DEG      = 15;
constexpr int   MAX_TILT_DEG      = 120;
constexpr int   MAX_STEP_DEG      = 4;     // Pembatas laju sudut servo per siklus (anti-stall)

constexpr float TEMP_FAN_ON_C     = 27.5f; // Ambang atas histeresis (iklim panas Batam)
constexpr float TEMP_FAN_OFF_C    = 26.5f; // Ambang bawah histeresis (cegah hipotermia)
constexpr uint8_t MAX_NAN_COUNT   = 3;     // Fail-safe sensor error berturut-turut

// -------------------- KONFIGURASI JARINGAN LOKAL (EDGE) -----------------
const char* WIFI_SSID             = "RUMAH_BAYIAMAN_WLAN";
const char* WIFI_PASS             = "GantiPasswordLokal123";
const char* AP_FALLBACK_SSID      = "BAYI-AMAN-LOCAL";
const char* AP_FALLBACK_PASS      = "BayiAman2026";

const char* MQTT_BROKER_IP        = "192.168.1.10"; // Raspberry Pi 4B Mosquitto Lokal
const uint16_t MQTT_PORT          = 1883;
const char* MQTT_USER             = "bayiaman_node";
const char* MQTT_PASS             = "EdgePrivacy2026";

// Topik MQTT Sistem
const char* TOPIC_PTZ_CMD         = "bayiaman/ptz/cmd";
const char* TOPIC_ALERT_CMD       = "bayiaman/alert/cmd";
const char* TOPIC_FAN_CMD         = "bayiaman/fan/cmd";
const char* TOPIC_ENV_TELEMETRY   = "bayiaman/env/telemetry";
const char* TOPIC_SYS_FAULT       = "bayiaman/system/fault";

// -------------------- OBJEK & VARIABEL STATUS ---------------------------
DHT dht(PIN_DHT22, DHT22);
Servo servoPan;
Servo servoTilt;
WiFiClient espClient;
PubSubClient mqtt(espClient);

int currentPan   = HOME_PAN_DEG;
int currentTilt  = HOME_TILT_DEG;
int targetPan    = HOME_PAN_DEG;
int targetTilt   = HOME_TILT_DEG;

bool autoTempMode      = true;
bool fanRelayActive    = false;
bool buzzerAlarmActive = false;
bool apFallbackActive  = false;

uint8_t dhtNanCounter  = 0;
float lastTempC        = 26.8f;
float lastHumPct       = 78.0f;

uint32_t lastDhtReadMs    = 0;
uint32_t lastServoStepMs  = 0;
uint32_t lastNetCheckMs   = 0;
uint32_t lastBuzzerBeepMs = 0;
bool buzzerToneState      = false;

// Fungsi pembantu kendali Relay Kipas (diasumsikan modul aktif-HIGH; sesuaikan jika aktif-LOW)
void setFanRelay(bool enable) {
  fanRelayActive = enable;
  digitalWrite(PIN_RELAY_FAN, enable ? HIGH : LOW);
}

// Pancaran pulsa pembawa 38 kHz sederhana untuk perintah IR AC Split (non-invasif)
void sendIrPulse38kHz(uint16_t durationUs) {
  uint32_t cycles = durationUs / 26;
  for (uint32_t i = 0; i < cycles; i++) {
    digitalWrite(PIN_IR_BLASTER, HIGH);
    delayMicroseconds(13);
    digitalWrite(PIN_IR_BLASTER, LOW);
    delayMicroseconds(13);
  }
}

void triggerOptionalAcCool26C() {
  // Header NEC standar 9ms mark + 4.5ms space (kerangka prototipe)
  sendIrPulse38kHz(9000);
  delayMicroseconds(4500);
  sendIrPulse38kHz(560);
}

// Callback penerimaan paket perintah waktu-nyata dari Raspberry Pi 4B / Dasbor Web
void onMqttMessage(char* topic, byte* payload, unsigned int length) {
  StaticJsonDocument<256> doc;
  DeserializationError err = deserializeJson(doc, payload, length);
  if (err) return;

  String t(topic);
  if (t == TOPIC_PTZ_CMD) {
    if (doc.containsKey("pan")) {
      targetPan = constrain(doc["pan"].as<int>(), 0, 180);
    }
    if (doc.containsKey("tilt")) {
      targetTilt = constrain(doc["tilt"].as<int>(), MIN_TILT_DEG, MAX_TILT_DEG);
    }
    if (doc["reset_home"] == true) {
      targetPan  = HOME_PAN_DEG;
      targetTilt = HOME_TILT_DEG;
    }
  } else if (t == TOPIC_ALERT_CMD) {
    bool danger = doc["danger"] | false;
    buzzerAlarmActive = danger;
    if (!danger) {
      digitalWrite(PIN_BUZZER, LOW);
    }
  } else if (t == TOPIC_FAN_CMD) {
    if (doc.containsKey("auto_temp")) {
      autoTempMode = doc["auto_temp"].as<bool>();
    }
    if (!autoTempMode && doc.containsKey("fan_on")) {
      setFanRelay(doc["fan_on"].as<bool>());
    }
    if (doc["send_ir_ac26"] == true) {
      triggerOptionalAcCool26C();
    }
  }
}

// Manajemen konektivitas non-blocking + Fail-Safe Access Point Lokal (RT-06)
void maintainNetworkNonBlocking() {
  if (millis() - lastNetCheckMs < 5000) return;
  lastNetCheckMs = millis();

  if (WiFi.status() == WL_CONNECTED) {
    if (apFallbackActive) {
      WiFi.mode(WIFI_STA);
      apFallbackActive = false;
    }
    if (!mqtt.connected()) {
      if (mqtt.connect("ESP32_BAYIAMAN_NODE", MQTT_USER, MQTT_PASS)) {
        mqtt.subscribe(TOPIC_PTZ_CMD, 1);
        mqtt.subscribe(TOPIC_ALERT_CMD, 1);
        mqtt.subscribe(TOPIC_FAN_CMD, 1);
      }
    }
  } else {
    // Jika router rumah padam saat mati lampu, aktifkan AP Hotspot Fallback lokal
    if (!apFallbackActive) {
      WiFi.mode(WIFI_AP_STA);
      WiFi.softAP(AP_FALLBACK_SSID, AP_FALLBACK_PASS);
      apFallbackActive = true;
      Serial.println(F("[FAIL-SAFE] Router terputus -> AP Hotspot BAYI-AMAN-LOCAL diaktifkan."));
    }
    WiFi.begin(WIFI_SSID, WIFI_PASS);
  }
}

// Pembacaan sensor DHT22 (0,5 Hz) + Histeresis Termal + Proteksi Fail-Safe NaN
void updateEnvironmentAndHysteresis() {
  if (millis() - lastDhtReadMs < 2000) return;
  lastDhtReadMs = millis();

  float t = dht.readTemperature();
  float h = dht.readHumidity();

  if (isnan(t) || isnan(h)) {
    dhtNanCounter++;
    Serial.println(F("[WARN] Bacaan sensor DHT22 NaN!"));
    if (dhtNanCounter >= MAX_NAN_COUNT) {
      // Fail-safe utama (Tabel 16): matikan kipas otomatis agar bayi tidak kedinginan
      if (autoTempMode && fanRelayActive) {
        setFanRelay(false);
      }
      if (mqtt.connected()) {
        mqtt.publish(TOPIC_SYS_FAULT, "{\"fault\":\"DHT22_NAN\",\"auto_fan_forced_off\":true}");
      }
    }
    return;
  }

  dhtNanCounter = 0;
  lastTempC  = t;
  lastHumPct = h;

  if (autoTempMode) {
    if (!fanRelayActive && lastTempC >= TEMP_FAN_ON_C) {
      setFanRelay(true);
    } else if (fanRelayActive && lastTempC <= TEMP_FAN_OFF_C) {
      setFanRelay(false);
    }
  }

  if (mqtt.connected()) {
    StaticJsonDocument<192> tele;
    tele["temp_c"]    = serialized(String(lastTempC, 1));
    tele["rh_pct"]    = serialized(String(lastHumPct, 1));
    tele["fan_on"]    = fanRelayActive;
    tele["auto_temp"] = autoTempMode;
    tele["pan"]       = currentPan;
    tele["tilt"]      = currentTilt;
    char buf[192];
    serializeJson(tele, buf);
    mqtt.publish(TOPIC_ENV_TELEMETRY, buf);
  }
}

// Pergerakan mulus servo Pan-Tilt untuk mencegah lonjakan arus stall (RT-01)
void stepServosSmoothly() {
  if (millis() - lastServoStepMs < 35) return;
  lastServoStepMs = millis();

  if (currentPan != targetPan) {
    int diffP = targetPan - currentPan;
    currentPan += constrain(diffP, -MAX_STEP_DEG, MAX_STEP_DEG);
    servoPan.write(currentPan);
  }
  if (currentTilt != targetTilt) {
    int diffT = targetTilt - currentTilt;
    currentTilt += constrain(diffT, -MAX_STEP_DEG, MAX_STEP_DEG);
    servoTilt.write(currentTilt);
  }
}

// Pola bunyi intermiten tegas Active Buzzer 85 dB saat Zona Bahaya aktif
void updateLocalBuzzer() {
  if (!buzzerAlarmActive) {
    digitalWrite(PIN_BUZZER, LOW);
    return;
  }
  if (millis() - lastBuzzerBeepMs >= 180) {
    lastBuzzerBeepMs = millis();
    buzzerToneState = !buzzerToneState;
    digitalWrite(PIN_BUZZER, buzzerToneState ? HIGH : LOW);
  }
}

void setup() {
  Serial.begin(115200);

  // Pastikan seluruh aktuator berada pada kondisi aman saat pertama kali boot
  pinMode(PIN_BUZZER, OUTPUT);
  pinMode(PIN_RELAY_FAN, OUTPUT);
  pinMode(PIN_IR_BLASTER, OUTPUT);
  digitalWrite(PIN_BUZZER, LOW);
  digitalWrite(PIN_RELAY_FAN, LOW);
  digitalWrite(PIN_IR_BLASTER, LOW);

  dht.begin();

  ESP32PWM::allocateTimer(0);
  ESP32PWM::allocateTimer(1);
  servoPan.setPeriodHertz(50);
  servoTilt.setPeriodHertz(50);
  servoPan.attach(PIN_SERVO_PAN, 500, 2400);
  servoTilt.attach(PIN_SERVO_TILT, 500, 2400);

  // Kalibrasi awal ke posisi Preset Utama (Home View: Pan 90, Tilt 60)
  servoPan.write(HOME_PAN_DEG);
  servoTilt.write(HOME_TILT_DEG);

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  mqtt.setServer(MQTT_BROKER_IP, MQTT_PORT);
  mqtt.setCallback(onMqttMessage);

  Serial.println(F("[BOOT] Node ESP32 BAYI-AMAN siap pada Home View (90, 60)."));
}

void loop() {
  maintainNetworkNonBlocking();
  if (mqtt.connected()) {
    mqtt.loop();
  }
  stepServosSmoothly();
  updateEnvironmentAndHysteresis();
  updateLocalBuzzer();
}

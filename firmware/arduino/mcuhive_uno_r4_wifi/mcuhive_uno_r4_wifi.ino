/*
 * MCUHive Native Wi-Fi Agent for Arduino UNO R4 WiFi / Nano ESP32 (v0.9.0-arduino)
 * Speaks the MCUHive /ws/device JSON protocol directly over RFC6455 WebSocket!
 *
 * Libraries required (Arduino Library Manager):
 *   - Built-in WiFiS3 (Arduino UNO R4 WiFi) or WiFi (Nano ESP32)
 *   - ArduinoJson (v7+)
 *
 * Electrical reminder (Arduino UNO R4 WiFi — 5.0V RA4M1 logic, 8 mA max/pin):
 *   - Use 680 Ohm series resistors for PC817 optocouplers & LEDs (5.6 mA safe)
 *   - Use 220 Ohm 0.1% shunt resistor for 4-20 mA loops (0.88-4.40V into 14-bit 5V ADC)
 *   - Use BSS138 5V<->3.3V level shifter for 3.3V-only I2C/SPI sensors!
 */

#include <Arduino.h>
#include <Wire.h>
#include <ArduinoJson.h>
#if defined(ARDUINO_UNOR4_WIFI)
  #include <WiFiS3.h>
#else
  #include <WiFi.h>
  #include <WiFiClientSecure.h>
#endif

// ==================== CONFIG (auto-filled by MCUHive Provision Wizard) ====================
const char* WIFI_SSID    = "{{WIFI_SSID}}";
const char* WIFI_PASS    = "{{WIFI_PASSWORD}}";
const char* SERVER_HOST  = "{{SERVER_HOST}}";
const int   SERVER_PORT  = {{SERVER_PORT}};
const bool  USE_TLS      = {{USE_TLS}};
const char* WS_PATH      = "/ws/device";
const char* SITE_ID      = "{{SITE_ID}}";
const char* DEVICE_ID    = "{{DEVICE_ID}}";
const char* DEVICE_TOKEN = "{{DEVICE_TOKEN}}";
const char* BOARD_TYPE   = "arduino_uno_r4_wifi";
// ==========================================================================================

#if defined(ARDUINO_UNOR4_WIFI)
  WiFiSSLClient tlsClient;
#else
  WiFiClientSecure tlsClient;
#endif
WiFiClient plainClient;
Client* netClient = nullptr;

struct PinCfg {
  char compId[40];
  char role[16];
  char mode[16];
  uint8_t gpio;
  float minVal;
  float maxVal;
  bool invert;
  float setpoint;
};

static const int MAX_PINS = 20;
PinCfg activePins[MAX_PINS];
int activePinCount = 0;
unsigned long telemetryMs = 2000;
unsigned long lastTxMs = 0;
bool wsConnected = false;

void wsSendText(const String& payload) {
  if (!netClient || !netClient->connected()) return;
  size_t len = payload.length();
  uint8_t mask[4] = {
    (uint8_t)random(1, 255), (uint8_t)random(1, 255),
    (uint8_t)random(1, 255), (uint8_t)random(1, 255)
  };
  netClient->write((uint8_t)0x81);
  if (len < 126) {
    netClient->write((uint8_t)(0x80 | len));
  } else {
    netClient->write((uint8_t)(0x80 | 126));
    netClient->write((uint8_t)((len >> 8) & 0xFF));
    netClient->write((uint8_t)(len & 0xFF));
  }
  netClient->write(mask, 4);
  for (size_t i = 0; i < len; i++) {
    netClient->write((uint8_t)(payload[i] ^ mask[i & 3]));
  }
}

bool wsConnect() {
  netClient = USE_TLS ? (Client*)&tlsClient : (Client*)&plainClient;
  Serial.print("MCUHive connecting to ");
  Serial.print(SERVER_HOST); Serial.print(":"); Serial.println(SERVER_PORT);
  if (!netClient->connect(SERVER_HOST, SERVER_PORT)) {
    Serial.println("TCP/TLS connect failed");
    return false;
  }
  String req = String("GET ") + WS_PATH + " HTTP/1.1\r\n" +
               "Host: " + SERVER_HOST + "\r\n" +
               "Upgrade: websocket\r\n" +
               "Connection: Upgrade\r\n" +
               "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n" +
               "Sec-WebSocket-Version: 13\r\n\r\n";
  netClient->print(req);
  unsigned long t0 = millis();
  while (!netClient->available() && millis() - t0 < 4000) delay(10);
  String statusLine = netClient->readStringUntil('\n');
  if (statusLine.indexOf("101") < 0) {
    Serial.print("WS upgrade failed: "); Serial.println(statusLine);
    netClient->stop();
    return false;
  }
  while (netClient->available()) {
    String h = netClient->readStringUntil('\n');
    if (h == "\r" || h.length() == 0) break;
  }

  JsonDocument hello;
  hello["type"] = "hello";
  hello["site_id"] = SITE_ID;
  hello["device_id"] = DEVICE_ID;
  hello["token"] = DEVICE_TOKEN;
  hello["board_type"] = BOARD_TYPE;
  hello["firmware_version"] = "0.9.0-arduino";
  hello["ip_address"] = WiFi.localIP().toString();
  hello["rssi"] = WiFi.RSSI();
  String out;
  serializeJson(hello, out);
  wsSendText(out);
  Serial.println("MCUHive WebSocket connected!");
  return true;
}

void applyPinSetpoint(const char* compId, float val) {
  for (int i = 0; i < activePinCount; i++) {
    if (strcmp(activePins[i].compId, compId) != 0) continue;
    activePins[i].setpoint = val;
    float frac = (activePins[i].maxVal > activePins[i].minVal)
      ? constrain((val - activePins[i].minVal) / (activePins[i].maxVal - activePins[i].minVal), 0.0f, 1.0f)
      : 0.0f;
    if (strcmp(activePins[i].mode, "pwm") == 0) {
      int duty = (int)((activePins[i].invert ? (1.0f - frac) : frac) * 255.0f);
      analogWrite(activePins[i].gpio, duty);
    } else if (strcmp(activePins[i].mode, "digital_out") == 0) {
      bool on = val > activePins[i].minVal;
      digitalWrite(activePins[i].gpio, (activePins[i].invert ? !on : on) ? HIGH : LOW);
    }
  }
}

void handleServerMessage(const String& text) {
  JsonDocument doc;
  if (deserializeJson(doc, text)) return;
  const char* mt = doc["type"] | "";
  if (strcmp(mt, "sync_config") == 0) {
    activePinCount = 0;
    if (doc["telemetry_interval_ms"].is<unsigned long>()) {
      telemetryMs = constrain(doc["telemetry_interval_ms"].as<unsigned long>(), 250UL, 60000UL);
    }
    for (JsonObject comp : doc["components"].as<JsonArray>()) {
      const char* cid = comp["id"] | "";
      float mn = comp["config"]["min_value"] | 0.0f;
      float mx = comp["config"]["max_value"] | 100.0f;
      bool inv = comp["config"]["invert"] | false;
      float sp = comp["state"]["setpoint"] | 0.0f;
      for (JsonObject p : comp["pins"].as<JsonArray>()) {
        if (activePinCount >= MAX_PINS) break;
        PinCfg& slot = activePins[activePinCount++];
        strncpy(slot.compId, cid, sizeof(slot.compId) - 1);
        strncpy(slot.role, p["role"] | "signal", sizeof(slot.role) - 1);
        strncpy(slot.mode, p["mode"] | "digital_in", sizeof(slot.mode) - 1);
        slot.gpio = p["gpio"] | 2;
        slot.minVal = mn; slot.maxVal = mx; slot.invert = inv; slot.setpoint = sp;
        if (strcmp(slot.mode, "digital_out") == 0 || strcmp(slot.mode, "pwm") == 0) {
          pinMode(slot.gpio, OUTPUT);
          applyPinSetpoint(cid, sp);
        } else if (strcmp(slot.mode, "digital_in") == 0) {
          pinMode(slot.gpio, INPUT_PULLUP);
        }
      }
    }
  } else if (strcmp(mt, "command") == 0) {
    const char* cid = doc["component_id"] | "";
    float val = doc["value"] | 0.0f;
    applyPinSetpoint(cid, val);
    JsonDocument ack;
    ack["type"] = "ack";
    ack["command_id"] = doc["command_id"] | "";
    ack["ok"] = true;
    String out; serializeJson(ack, out); wsSendText(out);
  } else if (strcmp(mt, "scan_i2c") == 0) {
    JsonDocument res;
    res["type"] = "i2c_scan_result";
    res["request_id"] = doc["request_id"] | "";
    JsonArray addrs = res["addresses"].to<JsonArray>();
    for (uint8_t a = 1; a < 127; a++) {
      Wire.beginTransmission(a);
      if (Wire.endTransmission() == 0) addrs.add(a);
    }
    String out; serializeJson(res, out); wsSendText(out);
  } else if (strcmp(mt, "ping") == 0) {
    wsSendText("{\"type\":\"pong\"}");
  }
}

void pollIncomingWs() {
  if (!netClient || !netClient->available()) return;
  int b1 = netClient->read();
  int b2 = netClient->read();
  if (b1 < 0 || b2 < 0) return;
  uint8_t opcode = b1 & 0x0F;
  size_t len = b2 & 0x7F;
  if (len == 126) {
    len = ((size_t)netClient->read() << 8) | (size_t)netClient->read();
  }
  String payload;
  payload.reserve(len + 1);
  for (size_t i = 0; i < len; i++) {
    unsigned long t0 = millis();
    while (!netClient->available() && millis() - t0 < 200) delay(1);
    if (netClient->available()) payload += (char)netClient->read();
  }
  if (opcode == 0x1) handleServerMessage(payload);
  else if (opcode == 0x8) { netClient->stop(); wsConnected = false; }
}

void sendTelemetry() {
  JsonDocument tel;
  tel["type"] = "telemetry";
  tel["rssi"] = WiFi.RSSI();
  tel["uptime_s"] = millis() / 1000UL;
  JsonObject pstates = tel["pin_states"].to<JsonObject>();
  JsonArray comps = tel["components"].to<JsonArray>();

  for (int i = 0; i < activePinCount; i++) {
    PinCfg& s = activePins[i];
    JsonObject c = comps.add<JsonObject>();
    c["component_id"] = s.compId;
    if (strcmp(s.mode, "adc") == 0 || strcmp(s.mode, "adc_4_20ma") == 0) {
      float v = (analogRead(s.gpio) / 16383.0f) * 5.0f; // 14-bit 5V ADC on UNO R4
      float outV = (strcmp(s.mode, "adc_4_20ma") == 0) ? ((v / 220.0f) * 1000.0f) : v;
      c["raw_value"] = outV;
      pstates[String(s.gpio)]["mode"] = s.mode;
      pstates[String(s.gpio)]["value"] = outV;
    } else if (strcmp(s.mode, "digital_in") == 0) {
      float v = digitalRead(s.gpio) ? 1.0f : 0.0f;
      c["raw_value"] = v;
      pstates[String(s.gpio)]["mode"] = "digital_in";
      pstates[String(s.gpio)]["value"] = v;
    } else {
      c["value"] = s.setpoint;
      pstates[String(s.gpio)]["mode"] = s.mode;
      pstates[String(s.gpio)]["value"] = s.setpoint;
    }
  }
  String out;
  serializeJson(tel, out);
  wsSendText(out);
}

void setup() {
  Serial.begin(115200);
  Wire.begin();
#if defined(ARDUINO_UNOR4_WIFI)
  analogReadResolution(14);
#endif
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }
  Serial.print("\nWi-Fi IP: "); Serial.println(WiFi.localIP());
}

void loop() {
  if (!wsConnected || !netClient || !netClient->connected()) {
    wsConnected = wsConnect();
    if (!wsConnected) { delay(3000); return; }
    lastTxMs = millis();
  }
  pollIncomingWs();
  if (millis() - lastTxMs >= telemetryMs) {
    lastTxMs = millis();
    sendTelemetry();
  }
  delay(15);
}

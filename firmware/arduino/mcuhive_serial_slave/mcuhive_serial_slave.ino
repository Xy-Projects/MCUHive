/*
 * MCUHive USB-Serial Bridge Firmware for Arduino UNO R3 / Nano / Mega 2560 (v0.9.0-avr)
 * Pair with firmware/serial-bridge/mcuhive_serial_bridge.py on any host PC or Raspberry Pi!
 *
 * Line protocol @ 115200 baud:
 *   PING             -> PONG
 *   MODE <pin> <O|I|U|A> -> OK
 *   SET <pin> <0..255>   -> OK  (digital or PWM)
 *   DIG <pin> <0|1>      -> OK
 *   READ <pin> <A|D>     -> VAL <pin> <float>
 *   SCAN                 -> I2C 0x44,0x68
 */

#include <Arduino.h>
#include <Wire.h>

String rxBuf;

void handleLine(String line) {
  line.trim();
  if (line.length() == 0) return;

  if (line == "PING") {
    Serial.println("PONG");
    return;
  }
  if (line == "SCAN") {
    Serial.print("I2C ");
    bool first = true;
    for (uint8_t addr = 1; addr < 127; addr++) {
      Wire.beginTransmission(addr);
      if (Wire.endTransmission() == 0) {
        if (!first) Serial.print(",");
        Serial.print(addr);
        first = false;
      }
    }
    Serial.println();
    return;
  }

  int sp1 = line.indexOf(' ');
  if (sp1 < 0) return;
  String cmd = line.substring(0, sp1);
  String rest = line.substring(sp1 + 1);
  int sp2 = rest.indexOf(' ');
  int pin = (sp2 < 0 ? rest : rest.substring(0, sp2)).toInt();
  String arg = sp2 < 0 ? "" : rest.substring(sp2 + 1);

  if (cmd == "MODE") {
    if (arg == "O") pinMode(pin, OUTPUT);
    else if (arg == "U") pinMode(pin, INPUT_PULLUP);
    else pinMode(pin, INPUT);
    Serial.println("OK");
  } else if (cmd == "DIG") {
    pinMode(pin, OUTPUT);
    digitalWrite(pin, arg.toInt() ? HIGH : LOW);
    Serial.println("OK");
  } else if (cmd == "SET") {
    pinMode(pin, OUTPUT);
    analogWrite(pin, constrain(arg.toInt(), 0, 255));
    Serial.println("OK");
  } else if (cmd == "READ") {
    if (arg == "A") {
      float volts = (analogRead(pin) / 1023.0f) * 5.0f;
      Serial.print("VAL "); Serial.print(pin); Serial.print(" "); Serial.println(volts, 4);
    } else {
      Serial.print("VAL "); Serial.print(pin); Serial.print(" "); Serial.println(digitalRead(pin));
    }
  }
}

void setup() {
  Serial.begin(115200);
  Wire.begin();
  Serial.println("MCUHIVE_AVR_READY 0.9.0");
}

void loop() {
  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\n') {
      handleLine(rxBuf);
      rxBuf = "";
    } else if (c != '\r') {
      rxBuf += c;
    }
  }
}

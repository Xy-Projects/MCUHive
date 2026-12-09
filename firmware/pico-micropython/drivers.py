# MCUHive MicroPython Hardware Bus Driver Suite (Pico W / Pico 2 W)
# Zero external dependencies — uses built-in machine, onewire, ds18x20, neopixel, struct, time.

import struct
import time
import machine

try:
    import onewire
    import ds18x20
except ImportError:
    onewire = None
    ds18x20 = None

try:
    import neopixel
except ImportError:
    neopixel = None


def make_i2c(sda_gpio, scl_gpio, freq=100000):
    """Create a SoftI2C (works on any GPIO pair reliably on RP2040 & RP2350)."""
    return machine.SoftI2C(
        sda=machine.Pin(int(sda_gpio)),
        scl=machine.Pin(int(scl_gpio)),
        freq=freq,
        timeout=50000,
    )


def scan_i2c_bus(sda_gpio, scl_gpio):
    i2c = make_i2c(sda_gpio, scl_gpio)
    return i2c.scan()


def read_mcp9808_c(i2c, addr=0x18):
    raw = i2c.readfrom_mem(addr, 0x05, 2)
    val = ((raw[0] & 0x1F) << 8) | raw[1]
    if val & 0x1000:
        val -= 0x2000
    return round(val * 0.0625, 3)


def read_sht40(i2c, addr=0x44):
    i2c.writeto(addr, b"\xFD")
    time.sleep_ms(12)
    data = i2c.readfrom(addr, 6)
    t_ticks = (data[0] << 8) | data[1]
    rh_ticks = (data[3] << 8) | data[4]
    temp_c = -45.0 + 175.0 * (t_ticks / 65535.0)
    rh = max(0.0, min(100.0, -6.0 + 125.0 * (rh_ticks / 65535.0)))
    return round(temp_c, 2), round(rh, 1)


def read_aht20(i2c, addr=0x38):
    i2c.writeto(addr, b"\xAC\x33\x00")
    time.sleep_ms(85)
    data = i2c.readfrom(addr, 6)
    rh_raw = ((data[1] << 12) | (data[2] << 4) | (data[3] >> 4))
    t_raw = (((data[3] & 0x0F) << 16) | (data[4] << 8) | data[5])
    rh = (rh_raw / 1048576.0) * 100.0
    temp_c = (t_raw / 1048576.0) * 200.0 - 50.0
    return round(temp_c, 2), round(rh, 1)


def read_bme280(i2c, addr=0x76):
    # Probe 0x76 or 0x77
    devs = i2c.scan()
    if addr not in devs and 0x77 in devs:
        addr = 0x77
    # Read temperature calibration T1..T3
    cal = i2c.readfrom_mem(addr, 0x88, 6)
    dig_t1, dig_t2, dig_t3 = struct.unpack("<Hhh", cal)
    # Forced measurement: osrs_t=1, osrs_p=1, mode=forced
    i2c.writeto_mem(addr, 0xF2, b"\x01")
    i2c.writeto_mem(addr, 0xF4, b"\x25")
    time.sleep_ms(12)
    raw = i2c.readfrom_mem(addr, 0xFA, 3)
    adc_t = (raw[0] << 12) | (raw[1] << 4) | (raw[2] >> 4)
    var1 = ((adc_t / 16384.0) - (dig_t1 / 1024.0)) * dig_t2
    var2 = (((adc_t / 131072.0) - (dig_t1 / 8192.0)) ** 2) * dig_t3
    temp_c = (var1 + var2) / 5120.0
    return round(temp_c, 2)


def set_emc2101_pwm(i2c, pct, addr=0x4C):
    # Enable PWM mode in config register 0x03 (bit 2 = PWM output)
    i2c.writeto_mem(addr, 0x03, b"\x04")
    val = int(max(0.0, min(100.0, pct)) / 100.0 * 63)
    i2c.writeto_mem(addr, 0x4C, bytes([val]))


def read_emc2101_rpm(i2c, addr=0x4C):
    hi = i2c.readfrom_mem(addr, 0x47, 1)[0]
    lo = i2c.readfrom_mem(addr, 0x46, 1)[0]
    count = (hi << 8) | lo
    if count >= 0xFFFF or count == 0:
        return 0.0
    return round(5400000.0 / count, 1)


def set_qwiic_relay(i2c, on, addr=0x18):
    i2c.writeto(addr, b"\x01" if on else b"\x00")


def read_ina219(i2c, addr=0x40):
    bus_raw = struct.unpack(">H", i2c.readfrom_mem(addr, 0x02, 2))[0]
    bus_v = ((bus_raw >> 3) * 4.0) / 1000.0
    shunt_raw = struct.unpack(">h", i2c.readfrom_mem(addr, 0x01, 2))[0]
    shunt_mv = shunt_raw * 0.01
    # Standard 0.1 ohm shunt on Adafruit INA219 -> I(mA) = shunt_mv / 0.1
    current_ma = shunt_mv / 0.1
    return round(current_ma, 1), round(bus_v, 2)


def read_ds18b20_c(gpio):
    if onewire is None or ds18x20 is None:
        return None
    ow = onewire.OneWire(machine.Pin(int(gpio)))
    ds = ds18x20.DS18X20(ow)
    roms = ds.scan()
    if not roms:
        return None
    ds.convert_temp()
    time.sleep_ms(750)
    return round(ds.read_temp(roms[0]), 2)


def set_neopixel_brightness(gpio, pct, num_leds=30):
    if neopixel is None:
        return False
    np = neopixel.NeoPixel(machine.Pin(int(gpio)), num_leds)
    lvl = int(max(0.0, min(100.0, pct)) / 100.0 * 255)
    for i in range(num_leds):
        np[i] = (lvl, int(lvl * 0.9), int(lvl * 0.75))
    np.write()
    return True


def run_pin_test(gpio, mode, value=None, duration_ms=500):
    """Interactive wiring test: drive HIGH/LOW/PULSE/PWM or read a single GPIO pin."""
    g = int(gpio)
    if mode == "high":
        p = machine.Pin(g, machine.Pin.OUT)
        p.value(1)
        return 1.0
    if mode == "low":
        p = machine.Pin(g, machine.Pin.OUT)
        p.value(0)
        return 0.0
    if mode == "pulse":
        p = machine.Pin(g, machine.Pin.OUT)
        p.value(1)
        time.sleep_ms(min(3000, max(50, int(duration_ms or 500))))
        p.value(0)
        return 0.0
    if mode == "pwm":
        pwm = machine.PWM(machine.Pin(g))
        pwm.freq(1000)
        pct = max(0.0, min(100.0, float(value if value is not None else 50.0)))
        pwm.duty_u16(int(pct / 100.0 * 65535))
        return pct
    if mode == "read":
        if g in (26, 27, 28):
            adc = machine.ADC(machine.Pin(g))
            return round((adc.read_u16() / 65535.0) * 3.3, 4)
        p = machine.Pin(g, machine.Pin.IN, machine.Pin.PULL_UP)
        return float(p.value())
    raise ValueError("Unsupported pin_test mode: " + str(mode))

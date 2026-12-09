# MCUHive MicroPython Hardware Bus Driver Suite (Pico W / Pico 2 W)
# Zero external dependencies — uses built-in machine, onewire, ds18x20, neopixel, struct, time.

import math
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
    try:
        sda = machine.Pin(int(sda_gpio), machine.Pin.OPEN_DRAIN, machine.Pin.PULL_UP)
        scl = machine.Pin(int(scl_gpio), machine.Pin.OPEN_DRAIN, machine.Pin.PULL_UP)
    except Exception:
        sda = machine.Pin(int(sda_gpio))
        scl = machine.Pin(int(scl_gpio))
    return machine.SoftI2C(
        sda=sda,
        scl=scl,
        freq=freq,
        timeout=5000,
    )


def _probe_addrs(i2c, candidates):
    """Fast, watchdog-safe probe of only specific candidate I2C addresses (<20 ms worst-case)."""
    for addr in candidates:
        try:
            i2c.writeto(addr, b"")
            return addr
        except OSError:
            pass
    return None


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
    # Fast probe 0x76 or 0x77 without full 112-address scan
    found = _probe_addrs(i2c, (addr, 0x77 if addr == 0x76 else 0x76))
    if found is None:
        return None
    addr = found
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


def read_l3g_gyro(i2c, state):
    """STMicro L3G4200D (0x68/0x69) & L3GD20/L3GD20H (0x6A/0x6B) 3-axis gyroscope driver.
    Returns (magnitude_dps, channels_list) with live X/Y/Z angular rates (°/s) and integrated 3-axis angles (°).
    """
    addr = state.get("addr")
    if addr is None:
        now_ms = time.ticks_ms()
        next_probe = state.get("next_probe_ms")
        if next_probe is not None and time.ticks_diff(now_ms, next_probe) < 0:
            return None, []
        state["next_probe_ms"] = time.ticks_add(now_ms, 5000)

        for cand in (0x69, 0x68, 0x6B, 0x6A):
            try:
                who = i2c.readfrom_mem(cand, 0x0F, 1)[0]
                if who in (0xD3, 0xD4, 0xD7):
                    addr = cand
                    break
            except OSError:
                pass
        if addr is None:
            addr = _probe_addrs(i2c, (0x69, 0x68, 0x6B, 0x6A))
        if addr is None:
            if not state.get("warned_missing"):
                state["warned_missing"] = True
                print("I2C L3G4200D/L3GD20 not detected at 0x68-0x6B; check VCC->3V3, GND, CS->3V3, SDO->GND/3V3, SDA/SCL")
            return None, []
        # CTRL_REG1 (0x20): Normal mode, X/Y/Z enabled, 100 Hz ODR
        i2c.writeto_mem(addr, 0x20, b"\x0F")
        # CTRL_REG4 (0x23): Block Data Update (BDU=1), ±250 dps (8.75 mdps/LSB)
        i2c.writeto_mem(addr, 0x23, b"\x80")
        time.sleep_ms(30)
        # Quick stationary zero-rate bias calibration (8 samples)
        bx = by = bz = 0
        for _ in range(8):
            raw = i2c.readfrom_mem(addr, 0xA8, 6)  # 0x28 | 0x80 auto-increment
            rx, ry, rz = struct.unpack("<hhh", raw)
            bx += rx
            by += ry
            bz += rz
            time.sleep_ms(12)
        state["addr"] = addr
        state["bias"] = (bx / 8.0, by / 8.0, bz / 8.0)
        state["angles"] = [0.0, 0.0, 0.0]
        state["last_ms"] = time.ticks_ms()
        state["warned_missing"] = False
        print("I2C L3G gyro initialized at {}".format(hex(addr)))

    # Read 6 bytes starting at OUT_X_L (0x28) with auto-increment bit (0x80 -> 0xA8)
    try:
        raw = i2c.readfrom_mem(addr, 0xA8, 6)
    except OSError:
        state["addr"] = None
        state["next_probe_ms"] = time.ticks_add(time.ticks_ms(), 5000)
        return None, []
    rx, ry, rz = struct.unpack("<hhh", raw)
    bx, by, bz = state.get("bias", (0.0, 0.0, 0.0))
    scale = 0.00875  # ±250 dps sensitivity = 8.75 mdps/LSB
    gx = round((rx - bx) * scale, 2)
    gy = round((ry - by) * scale, 2)
    gz = round((rz - bz) * scale, 2)

    now_ms = time.ticks_ms()
    dt = time.ticks_diff(now_ms, state.get("last_ms", now_ms)) / 1000.0
    state["last_ms"] = now_ms
    angles = state.get("angles", [0.0, 0.0, 0.0])
    if 0.0 < dt <= 0.6:
        for idx, rate in enumerate((gx, gy, gz)):
            if abs(rate) >= 1.2:  # deadband suppresses stationary thermal drift
                angles[idx] += rate * dt
                if angles[idx] > 360.0:
                    angles[idx] -= 360.0
                elif angles[idx] < -360.0:
                    angles[idx] += 360.0
    state["angles"] = angles
    state["last_rates"] = (gx, gy, gz)

    mag = round(math.sqrt(gx * gx + gy * gy + gz * gz), 1)
    channels = [
        {"label": "X", "value": gx, "unit": "°/s"},
        {"label": "Y", "value": gy, "unit": "°/s"},
        {"label": "Z", "value": gz, "unit": "°/s"},
        {"label": "Angle X", "value": round(angles[0], 1), "unit": "°"},
        {"label": "Angle Y", "value": round(angles[1], 1), "unit": "°"},
        {"label": "Angle Z", "value": round(angles[2], 1), "unit": "°"},
    ]
    return mag, channels


def read_mpu6050(i2c, state):
    """MPU-6050 / MPU-6500 / MPU-9250 6-DOF IMU driver (0x68/0x69)."""
    addr = state.get("addr")
    if addr is None:
        now_ms = time.ticks_ms()
        if state.get("next_probe_ms") is not None and time.ticks_diff(now_ms, state["next_probe_ms"]) < 0:
            return None, []
        state["next_probe_ms"] = time.ticks_add(now_ms, 5000)
        addr = _probe_addrs(i2c, (0x68, 0x69))
        if addr is None:
            return None, []
        i2c.writeto_mem(addr, 0x6B, b"\x00")  # wake from sleep
        time.sleep_ms(20)
        state["addr"] = addr

    raw = i2c.readfrom_mem(addr, 0x3B, 14)
    ax, ay, az, _t, gx, gy, gz = struct.unpack(">hhhhhhh", raw)
    ax_g, ay_g, az_g = round(ax / 16384.0, 3), round(ay / 16384.0, 3), round(az / 16384.0, 3)
    gx_d, gy_d, gz_d = round(gx / 131.0, 1), round(gy / 131.0, 1), round(gz / 131.0, 1)
    roll = round(math.degrees(math.atan2(ay_g, az_g if az_g != 0 else 0.0001)), 1)
    pitch = round(math.degrees(math.atan2(-ax_g, math.sqrt(ay_g * ay_g + az_g * az_g) or 0.0001)), 1)
    mag = round(math.sqrt(ax_g * ax_g + ay_g * ay_g + az_g * az_g), 2)
    return mag, [
        {"label": "X", "value": ax_g, "unit": "g"},
        {"label": "Y", "value": ay_g, "unit": "g"},
        {"label": "Z", "value": az_g, "unit": "g"},
        {"label": "Roll", "value": roll, "unit": "°"},
        {"label": "Pitch", "value": pitch, "unit": "°"},
        {"label": "Gyro Z", "value": gz_d, "unit": "°/s"},
    ]


def read_adxl345(i2c, state):
    """ADXL345 3-axis accelerometer driver (0x53/0x1D)."""
    addr = state.get("addr")
    if addr is None:
        now_ms = time.ticks_ms()
        if state.get("next_probe_ms") is not None and time.ticks_diff(now_ms, state["next_probe_ms"]) < 0:
            return None, []
        state["next_probe_ms"] = time.ticks_add(now_ms, 5000)
        addr = _probe_addrs(i2c, (0x53, 0x1D))
        if addr is None:
            return None, []
        i2c.writeto_mem(addr, 0x31, b"\x08")  # FULL_RES ±2g (3.9 mg/LSB)
        i2c.writeto_mem(addr, 0x2D, b"\x08")  # Measure mode
        state["addr"] = addr

    raw = i2c.readfrom_mem(addr, 0x32, 6)
    x, y, z = struct.unpack("<hhh", raw)
    xg, yg, zg = round(x * 0.0039, 3), round(y * 0.0039, 3), round(z * 0.0039, 3)
    mag = round(math.sqrt(xg * xg + yg * yg + zg * zg), 2)
    return mag, [
        {"label": "X", "value": xg, "unit": "g"},
        {"label": "Y", "value": yg, "unit": "g"},
        {"label": "Z", "value": zg, "unit": "g"},
    ]


def read_lis3dh(i2c, state):
    """LIS3DH 3-axis accelerometer driver (0x18/0x19)."""
    addr = state.get("addr")
    if addr is None:
        now_ms = time.ticks_ms()
        if state.get("next_probe_ms") is not None and time.ticks_diff(now_ms, state["next_probe_ms"]) < 0:
            return None, []
        state["next_probe_ms"] = time.ticks_add(now_ms, 5000)
        addr = _probe_addrs(i2c, (0x18, 0x19))
        if addr is None:
            return None, []
        i2c.writeto_mem(addr, 0x20, b"\x57")  # 100 Hz, XYZ enabled
        i2c.writeto_mem(addr, 0x23, b"\x88")  # BDU + High-Res ±2g
        state["addr"] = addr

    raw = i2c.readfrom_mem(addr, 0xA8, 6)
    x, y, z = struct.unpack("<hhh", raw)
    xg, yg, zg = round(x / 16384.0, 3), round(y / 16384.0, 3), round(z / 16384.0, 3)
    mag = round(math.sqrt(xg * xg + yg * yg + zg * zg), 2)
    return mag, [
        {"label": "X", "value": xg, "unit": "g"},
        {"label": "Y", "value": yg, "unit": "g"},
        {"label": "Z", "value": zg, "unit": "g"},
    ]


def read_bh1750(i2c):
    addr = _probe_addrs(i2c, (0x23, 0x5C))
    if addr is None:
        return None
    i2c.writeto(addr, b"\x10")
    time.sleep_ms(125)
    raw = i2c.readfrom(addr, 2)
    return round(((raw[0] << 8) | raw[1]) / 1.2, 1)


def read_sht3x(i2c):
    addr = _probe_addrs(i2c, (0x44, 0x45))
    if addr is None:
        return None, None
    i2c.writeto(addr, b"\x2C\x06")
    time.sleep_ms(15)
    data = i2c.readfrom(addr, 6)
    t_c = -45.0 + 175.0 * (((data[0] << 8) | data[1]) / 65535.0)
    rh = 100.0 * (((data[3] << 8) | data[4]) / 65535.0)
    return round(t_c, 2), round(rh, 1)


def read_ads1115(i2c):
    addr = _probe_addrs(i2c, (0x48, 0x49, 0x4A, 0x4B))
    if addr is None:
        return None, []
    channels = []
    for ch in range(4):
        mux = (0x04 + ch) << 12
        cfg = 0x8000 | mux | 0x0200 | 0x0100 | 0x0080 | 0x0003  # single-shot, ±4.096V, 128 SPS
        i2c.writeto_mem(addr, 0x01, struct.pack(">H", cfg))
        time.sleep_ms(10)
        val = struct.unpack(">h", i2c.readfrom_mem(addr, 0x00, 2))[0]
        volts = round(val * (4.096 / 32768.0), 4)
        channels.append({"label": "A{}".format(ch), "value": volts, "unit": "V"})
    return channels[0]["value"], channels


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

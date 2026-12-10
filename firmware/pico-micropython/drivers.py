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

try:
    import dht
except ImportError:
    dht = None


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


def _throttled_probe(i2c, state, candidates):
    """Cached, 5-second throttled I2C address probe (watchdog-safe when sensor is disconnected)."""
    addr = state.get("addr")
    if addr is not None:
        return addr
    now_ms = time.ticks_ms()
    nxt = state.get("next_probe_ms")
    if nxt is not None and time.ticks_diff(now_ms, nxt) < 0:
        return None
    state["next_probe_ms"] = time.ticks_add(now_ms, 5000)
    addr = _probe_addrs(i2c, candidates)
    if addr is not None:
        state["addr"] = addr
    return addr


def _mark_lost(state):
    state["addr"] = None
    state["next_probe_ms"] = time.ticks_add(time.ticks_ms(), 5000)


def read_tmp102_117_lm75_c(i2c, state, ident):
    """TMP102 / TMP117 / LM75 I2C temperature sensor (0x48-0x4B/0x4F)."""
    addr = _throttled_probe(i2c, state, (0x48, 0x49, 0x4A, 0x4B, 0x4F))
    if addr is None:
        return None
    try:
        raw = i2c.readfrom_mem(addr, 0x00, 2)
        if "tmp117" in ident:
            val = struct.unpack(">h", raw)[0]
            return round(val * 0.0078125, 3)
        if "tmp102" in ident:
            val = ((raw[0] << 8) | raw[1]) >> 4
            if val & 0x800:
                val -= 0x1000
            return round(val * 0.0625, 2)
        val = struct.unpack(">h", raw)[0] >> 7
        return round(val * 0.5, 2)
    except OSError:
        _mark_lost(state)
        return None


def read_htu21_si7021(i2c, state):
    """HTU21D / Si7021 I2C temperature & humidity sensor (0x40)."""
    addr = _throttled_probe(i2c, state, (0x40,))
    if addr is None:
        return None, None
    try:
        i2c.writeto(addr, b"\xF3")
        time.sleep_ms(55)
        rt = i2c.readfrom(addr, 3)
        t_c = -46.85 + 175.72 * (((rt[0] << 8) | (rt[1] & 0xFC)) / 65536.0)
        i2c.writeto(addr, b"\xF5")
        time.sleep_ms(20)
        rh_b = i2c.readfrom(addr, 3)
        rh = max(0.0, min(100.0, -6.0 + 125.0 * (((rh_b[0] << 8) | (rh_b[1] & 0xFC)) / 65536.0)))
        return round(t_c, 2), round(rh, 1)
    except OSError:
        _mark_lost(state)
        return None, None


def read_mlx90614(i2c, state):
    """MLX90614 contactless IR thermometer (0x5A): returns (object_c, ambient_c)."""
    addr = _throttled_probe(i2c, state, (0x5A,))
    if addr is None:
        return None, None
    try:
        amb_raw = struct.unpack("<H", i2c.readfrom_mem(addr, 0x06, 2))[0]
        obj_raw = struct.unpack("<H", i2c.readfrom_mem(addr, 0x07, 2))[0]
        return round(obj_raw * 0.02 - 273.15, 2), round(amb_raw * 0.02 - 273.15, 2)
    except OSError:
        _mark_lost(state)
        return None, None


def read_veml7700(i2c, state):
    """VEML7700 high-accuracy I2C ambient light sensor (0x10)."""
    addr = state.get("addr")
    if addr is None:
        addr = _throttled_probe(i2c, state, (0x10,))
        if addr is None:
            return None
        try:
            i2c.writeto_mem(addr, 0x00, b"\x00\x00")  # ALS_GAIN=1x, IT=100ms, power on
            time.sleep_ms(12)
        except OSError:
            _mark_lost(state)
            return None
    try:
        raw = struct.unpack("<H", i2c.readfrom_mem(addr, 0x04, 2))[0]
        return round(raw * 0.0576, 1)
    except OSError:
        _mark_lost(state)
        return None


def read_tsl2591(i2c, state):
    """TSL2591 high-dynamic-range I2C light sensor (0x29)."""
    addr = state.get("addr")
    if addr is None:
        addr = _throttled_probe(i2c, state, (0x29,))
        if addr is None:
            return None, []
        try:
            i2c.writeto_mem(addr, 0xA0, b"\x03")  # Power on + AEN
            i2c.writeto_mem(addr, 0xA1, b"\x10")  # Medium gain (25x), 100ms
            time.sleep_ms(20)
        except OSError:
            _mark_lost(state)
            return None, []
    try:
        ch0 = struct.unpack("<H", i2c.readfrom_mem(addr, 0xB4, 2))[0]
        ch1 = struct.unpack("<H", i2c.readfrom_mem(addr, 0xB6, 2))[0]
        lux = round(max(0.0, (ch0 - ch1) * (1.0 - (ch1 / float(ch0))) / 6.12) if ch0 > 0 else 0.0, 1)
        return lux, [{"label": "Lux", "value": lux, "unit": "lux"}, {"label": "Full", "value": float(ch0), "unit": "cnt"}, {"label": "IR", "value": float(ch1), "unit": "cnt"}]
    except OSError:
        _mark_lost(state)
        return None, []


def read_tcs34725(i2c, state):
    """TCS34725 RGB + Clear color/lux sensor (0x29)."""
    addr = state.get("addr")
    if addr is None:
        addr = _throttled_probe(i2c, state, (0x29,))
        if addr is None:
            return None, []
        try:
            i2c.writeto_mem(addr, 0x80, b"\x03")  # PON + AEN
            i2c.writeto_mem(addr, 0x81, b"\xEB")  # 50ms integration
            time.sleep_ms(12)
        except OSError:
            _mark_lost(state)
            return None, []
    try:
        c, r, g, b = struct.unpack("<HHHH", i2c.readfrom_mem(addr, 0x94, 8))
        lux = round(max(0.0, (-0.32466 * r) + (1.57837 * g) + (-0.73191 * b)), 1)
        return lux, [
            {"label": "Lux", "value": lux, "unit": "lux"},
            {"label": "Red", "value": float(r), "unit": ""},
            {"label": "Green", "value": float(g), "unit": ""},
            {"label": "Blue", "value": float(b), "unit": ""},
        ]
    except OSError:
        _mark_lost(state)
        return None, []


def read_ina260(i2c, state):
    """INA260 integrated-shunt current (mA) & bus voltage (V) monitor (0x40-0x45)."""
    addr = _throttled_probe(i2c, state, (0x40, 0x41, 0x44, 0x45))
    if addr is None:
        return None, None
    try:
        cur_raw = struct.unpack(">h", i2c.readfrom_mem(addr, 0x01, 2))[0]
        bus_raw = struct.unpack(">H", i2c.readfrom_mem(addr, 0x02, 2))[0]
        return round(cur_raw * 1.25, 1), round(bus_raw * 0.00125, 2)
    except OSError:
        _mark_lost(state)
        return None, None


def read_ina3221(i2c, state):
    """INA3221 3-channel high-side shunt/bus monitor (0x40-0x43, assumes 0.1 ohm shunts)."""
    addr = _throttled_probe(i2c, state, (0x40, 0x41, 0x42, 0x43))
    if addr is None:
        return None, None, []
    try:
        channels = []
        ch1_ma = 0.0
        ch1_v = 0.0
        for ch in range(3):
            shunt = struct.unpack(">h", i2c.readfrom_mem(addr, 0x01 + ch * 2, 2))[0] >> 3
            bus = struct.unpack(">h", i2c.readfrom_mem(addr, 0x02 + ch * 2, 2))[0] >> 3
            ma = round((shunt * 0.04) / 0.1, 1)
            bv = round(bus * 0.008, 2)
            if ch == 0:
                ch1_ma, ch1_v = ma, bv
            channels.append({"label": "CH{} mA".format(ch + 1), "value": ma, "unit": "mA"})
            channels.append({"label": "CH{} V".format(ch + 1), "value": bv, "unit": "V"})
        return ch1_ma, ch1_v, channels
    except OSError:
        _mark_lost(state)
        return None, None, []


def read_magnetometer(i2c, state, is_qmc=False):
    """HMC5883L (0x1E) or QMC5883L (0x0D) 3-axis compass / magnetometer."""
    addr = state.get("addr")
    if addr is None:
        addr = _throttled_probe(i2c, state, (0x0D,) if is_qmc else (0x1E, 0x0D))
        if addr is None:
            return None, []
        try:
            if addr == 0x0D:
                i2c.writeto_mem(addr, 0x0B, b"\x01")
                i2c.writeto_mem(addr, 0x09, b"\x1D")  # Continuous, 200Hz, 8G
            else:
                i2c.writeto_mem(addr, 0x00, b"\x70")
                i2c.writeto_mem(addr, 0x01, b"\x20")
                i2c.writeto_mem(addr, 0x02, b"\x00")
            time.sleep_ms(10)
        except OSError:
            _mark_lost(state)
            return None, []
    try:
        if addr == 0x0D:
            x, y, z = struct.unpack("<hhh", i2c.readfrom_mem(addr, 0x00, 6))
            ux, uy, uz = round(x * 0.083, 1), round(y * 0.083, 1), round(z * 0.083, 1)
        else:
            x, z, y = struct.unpack(">hhh", i2c.readfrom_mem(addr, 0x03, 6))
            ux, uy, uz = round(x * 0.092, 1), round(y * 0.092, 1), round(z * 0.092, 1)
        hdg = round(math.degrees(math.atan2(uy, ux)) % 360.0, 1)
        return hdg, [
            {"label": "Heading", "value": hdg, "unit": "°"},
            {"label": "X", "value": ux, "unit": "µT"},
            {"label": "Y", "value": uy, "unit": "µT"},
            {"label": "Z", "value": uz, "unit": "µT"},
        ]
    except OSError:
        _mark_lost(state)
        return None, []


def read_ds3231_temp_c(i2c, state):
    """DS3231 RTC on-chip temperature sensor (0x68)."""
    addr = _throttled_probe(i2c, state, (0x68,))
    if addr is None:
        return None
    try:
        raw = i2c.readfrom_mem(addr, 0x11, 2)
        msb = struct.unpack("b", raw[0:1])[0]
        return round(msb + ((raw[1] >> 6) * 0.25), 2)
    except OSError:
        _mark_lost(state)
        return None


def set_mcp4725_dac(i2c, pct, addr=0x60):
    """MCP4725 12-bit I2C DAC (0–100% -> 0–4095)."""
    found = _probe_addrs(i2c, (addr, 0x61, 0x62, 0x63))
    if found is None:
        return False
    val = int(max(0.0, min(100.0, float(pct))) / 100.0 * 4095)
    i2c.writeto(found, bytes([(val >> 8) & 0x0F, val & 0xFF]))
    return True


def set_pca9685_pwm(i2c, pct, state, channel=0):
    """PCA9685 16-channel I2C PWM controller (drives channel 0 duty 0–100%)."""
    addr = _throttled_probe(i2c, state, (0x40, 0x41))
    if addr is None:
        return False
    if not state.get("pca_init"):
        i2c.writeto_mem(addr, 0x00, b"\x10")  # Sleep
        i2c.writeto_mem(addr, 0xFE, b"\x79")  # ~50 Hz prescale (25MHz/(4096*50)-1)
        i2c.writeto_mem(addr, 0x00, b"\xA0")  # Auto-increment + normal mode
        time.sleep_ms(2)
        state["pca_init"] = True
    off = int(max(0.0, min(100.0, float(pct))) / 100.0 * 4095)
    reg = 0x06 + 4 * int(channel)
    i2c.writeto_mem(addr, reg, struct.pack("<HH", 0, off))
    return True


def read_dht(gpio, is_dht11=False):
    """DHT11 / DHT22 / AM2302 single-wire sensor via MicroPython built-in dht module."""
    if dht is None:
        return None, None
    p = machine.Pin(int(gpio))
    s = dht.DHT11(p) if is_dht11 else dht.DHT22(p)
    s.measure()
    return round(float(s.temperature()), 2), round(float(s.humidity()), 1)


def read_hx711(dt_pin, sck_pin):
    """HX711 24-bit load cell amplifier (bit-banged DT + PD_SCK, Channel A gain 128)."""
    sck_pin.value(0)
    t0 = time.ticks_ms()
    while dt_pin.value() == 1:
        if time.ticks_diff(time.ticks_ms(), t0) > 40:
            return None
    val = 0
    for _ in range(24):
        sck_pin.value(1)
        time.sleep_us(1)
        val = (val << 1) | dt_pin.value()
        sck_pin.value(0)
        time.sleep_us(1)
    # 25th pulse selects Channel A, gain 128
    sck_pin.value(1)
    time.sleep_us(1)
    sck_pin.value(0)
    if val & 0x800000:
        val -= 0x1000000
    return float(val)


def read_max6675_c(sck_pin, miso_pin, cs_pin):
    """MAX6675 K-type thermocouple SPI amplifier (0.25 °C resolution)."""
    cs_pin.value(0)
    time.sleep_us(2)
    val = 0
    for _ in range(16):
        sck_pin.value(1)
        time.sleep_us(2)
        val = (val << 1) | miso_pin.value()
        sck_pin.value(0)
        time.sleep_us(2)
    cs_pin.value(1)
    if val & 0x04:  # Open thermocouple fault bit
        return None
    return round((val >> 3) * 0.25, 2)


def _spi_mode1_rw(sck_pin, mosi_pin, miso_pin, cs_pin, tx_bytes, rx_len=0):
    """Compact bit-banged SPI Mode 1 (CPOL=0, CPHA=1) transfer for MAX31856 / MAX31865 on any Pico GPIOs."""
    sck_pin.value(0)
    cs_pin.value(0)
    time.sleep_us(2)
    for b in tx_bytes:
        for bit in range(7, -1, -1):
            sck_pin.value(1)
            if mosi_pin is not None:
                mosi_pin.value((b >> bit) & 1)
            time.sleep_us(1)
            sck_pin.value(0)
            time.sleep_us(1)
    rx = bytearray(rx_len)
    for idx in range(rx_len):
        v = 0
        for _ in range(8):
            sck_pin.value(1)
            time.sleep_us(1)
            sck_pin.value(0)
            time.sleep_us(1)
            v = (v << 1) | (miso_pin.value() if miso_pin is not None else 0)
        rx[idx] = v
    cs_pin.value(1)
    time.sleep_us(2)
    return rx


def read_max31855_c(sck_pin, miso_pin, cs_pin):
    """MAX31855 K-type thermocouple SPI amplifier (-200 to +1350 °C, 0.25 °C/LSB + CJ + fault bits)."""
    cs_pin.value(0)
    time.sleep_us(2)
    val = 0
    for _ in range(32):
        sck_pin.value(1)
        time.sleep_us(2)
        val = (val << 1) | miso_pin.value()
        sck_pin.value(0)
        time.sleep_us(2)
    cs_pin.value(1)
    if val == 0 or val == 0xFFFFFFFF:
        return None, [{"label": "MAX31855", "value": 0.0, "unit": "no reply"}]
    fault = val & 0x07
    cj_raw = (val >> 4) & 0xFFF
    if cj_raw & 0x800:
        cj_raw -= 0x1000
    cj_c = round(cj_raw * 0.0625, 2)
    if (val & 0x10000) or fault:
        ftxt = "OPEN" if (fault & 1) else ("SHORT GND" if (fault & 2) else "SHORT VCC")
        return None, [{"label": "TC Fault", "value": float(fault), "unit": ftxt}, {"label": "Cold Junc", "value": cj_c, "unit": "°C"}]
    tc_raw = (val >> 18) & 0x3FFF
    if tc_raw & 0x2000:
        tc_raw -= 0x4000
    tc_c = round(tc_raw * 0.25, 2)
    return tc_c, [{"label": "Thermocouple", "value": tc_c, "unit": "°C"}, {"label": "Cold Junc", "value": cj_c, "unit": "°C"}]


def read_max31856_c(sck_pin, mosi_pin, miso_pin, cs_pin, state, tc_type=3):
    """MAX31856 universal 19-bit thermocouple SPI driver (Types B/E/J/K/N/R/S/T, K=3 default)."""
    if not state.get("m56_init"):
        # Write CR0 (0x80): Auto-convert (0x80) + 60Hz filter (0x00); CR1 (0x81): 2-avg (0x10) + tc_type
        _spi_mode1_rw(sck_pin, mosi_pin, miso_pin, cs_pin, bytes([0x80, 0x80, 0x10 | (tc_type & 0x0F)]), 0)
        state["m56_init"] = True
        time.sleep_ms(120)
    raw = _spi_mode1_rw(sck_pin, mosi_pin, miso_pin, cs_pin, b"\x0A", 6)
    if raw == b"\x00\x00\x00\x00\x00\x00" or raw == b"\xFF\xFF\xFF\xFF\xFF\xFF":
        state["m56_init"] = False
        return None, [{"label": "MAX31856", "value": 0.0, "unit": "no reply"}]
    cj_raw = ((raw[0] << 8) | raw[1]) >> 2
    if cj_raw & 0x2000:
        cj_raw -= 0x4000
    cj_c = round(cj_raw * 0.015625, 2)
    tc_raw = ((raw[2] << 16) | (raw[3] << 8) | raw[4]) >> 5
    if tc_raw & 0x40000:
        tc_raw -= 0x80000
    tc_c = round(tc_raw * 0.0078125, 2)
    sr = raw[5]
    if sr & 0x01:
        return None, [{"label": "TC Fault", "value": float(sr), "unit": "OPEN"}, {"label": "Cold Junc", "value": cj_c, "unit": "°C"}]
    return tc_c, [{"label": "Thermocouple", "value": tc_c, "unit": "°C"}, {"label": "Cold Junc", "value": cj_c, "unit": "°C"}]


def read_max31865_rtd_c(sck_pin, mosi_pin, miso_pin, cs_pin, state, is_pt1000=False, wires=3):
    """MAX31865 15-bit Platinum RTD (PT100/PT1000) SPI driver with Callendar-Van Dusen conversion."""
    if not state.get("m65_init"):
        cfg_b = 0xC2 | (0x10 if wires == 3 else 0x00)  # Vbias ON + Auto + 60Hz + fault clear
        _spi_mode1_rw(sck_pin, mosi_pin, miso_pin, cs_pin, bytes([0x80, cfg_b]), 0)
        state["m65_init"] = True
        time.sleep_ms(65)
    raw = _spi_mode1_rw(sck_pin, mosi_pin, miso_pin, cs_pin, b"\x01", 7)
    rtd_word = (raw[0] << 8) | raw[1]
    fault_reg = raw[6]
    if rtd_word == 0 or rtd_word == 0xFFFF:
        state["m65_init"] = False
        return None, [{"label": "MAX31865", "value": 0.0, "unit": "no reply"}]
    if (rtd_word & 1) or fault_reg:
        _spi_mode1_rw(sck_pin, mosi_pin, miso_pin, cs_pin, bytes([0x80, 0xC2 | (0x10 if wires == 3 else 0x00)]), 0)
        return None, [{"label": "RTD Fault", "value": float(fault_reg or 1), "unit": "FAULT"}]
    adc_code = rtd_word >> 1
    r_ref = 4300.0 if is_pt1000 else 430.0
    r_nom = 1000.0 if is_pt1000 else 100.0
    ohms = (adc_code / 32768.0) * r_ref
    # Callendar-Van Dusen exact quadratic for T >= 0 °C (accurate to <0.1°C down to -100°C as well)
    a = 3.9083e-3
    b = -5.775e-7
    z1 = -a
    z2 = a * a - (4.0 * b)
    z3 = (4.0 * b) / r_nom
    z4 = 2.0 * b
    disc = z2 + z3 * ohms
    if disc < 0.0:
        temp_c = (ohms / r_nom - 1.0) / a
    else:
        temp_c = (math.sqrt(disc) + z1) / z4
    if temp_c < 0.0:
        r_poly = (ohms / r_nom) * 100.0
        temp_c = -242.02 + 2.2228 * r_poly + 2.5859e-3 * (r_poly ** 2) - 4.8260e-6 * (r_poly ** 3)
    temp_c = round(temp_c, 2)
    return temp_c, [{"label": "RTD Temp", "value": temp_c, "unit": "°C"}, {"label": "Resistance", "value": round(ohms, 2), "unit": "Ω"}]


def read_4_20ma_loop(adc, r_shunt=150.0):
    """Oversampled 4-20 mA industrial current-loop receiver (150 Ω 0.1% shunt -> 0.60-3.00V) w/ NAMUR NE43 diagnostics."""
    total = 0
    for _ in range(16):
        total += adc.read_u16()
        time.sleep_us(250)
    volts = ((total / 16.0) / 65535.0) * 3.3
    ma = round((volts / r_shunt) * 1000.0, 3)
    if ma < 3.2:
        fault_code, st_lbl = -1.0, "OPEN WIRE"
    elif ma > 21.0:
        fault_code, st_lbl = 1.0, "SHORT"
    else:
        fault_code, st_lbl = 0.0, "OK"
    channels = [
        {"label": "Loop Current", "value": ma, "unit": "mA"},
        {"label": "Shunt V", "value": round(volts, 4), "unit": "V"},
        {"label": "NAMUR Status", "value": fault_code, "unit": st_lbl},
    ]
    return ma, fault_code, channels


def read_scpi_ascii(uart, state, ident):
    """Watchdog-safe RS-232 / UART SCPI & ASCII numeric instrument poller (Alicat, Bronkhorst, Fisher, PyMeasure/QCoDeS)."""
    now_ms = time.ticks_ms()
    nxt = state.get("scpi_next_ms")
    if nxt is not None and time.ticks_diff(now_ms, nxt) < 0:
        return state.get("scpi_last_val"), state.get("scpi_last_ch") or []

    # Flush old RX buffer only if we are actively polling
    if "alicat" in ident:
        cmd = b"A\r"
    elif "fisher" in ident or "orion" in ident:
        cmd = b"GETMEAS\r\n"
    elif "bronkhorst" in ident:
        cmd = b":06800401210120\r\n"  # ProPar ASCII read fMeasure
    else:
        cmd = b"MEAS?\n"

    try:
        while uart.any():
            uart.read()
        uart.write(cmd)
    except Exception:
        pass

    buf = bytearray()
    t0 = time.ticks_ms()
    while time.ticks_diff(time.ticks_ms(), t0) < 140:
        if uart.any():
            chunk = uart.read()
            if chunk:
                buf.extend(chunk)
                if b"\n" in buf or b"\r" in buf or len(buf) >= 96:
                    break
        time.sleep_ms(5)

    if not buf:
        state["scpi_next_ms"] = time.ticks_add(now_ms, 5000)
        return None, [{"label": "Serial SCPI", "value": 0.0, "unit": "no reply"}]

    state["scpi_next_ms"] = None
    txt = buf.decode("utf-8", "ignore").strip()
    # Extract first signed float (handles scientific notation like +1.234E-02)
    num = None
    cur = []
    for ch in txt:
        if ch in "0123456789.-+eE":
            cur.append(ch)
        else:
            if cur:
                try:
                    num = float("".join(cur))
                    break
                except Exception:
                    cur = []
    if num is None and cur:
        try:
            num = float("".join(cur))
        except Exception:
            num = None

    if num is None:
        return None, [{"label": "Serial RX", "value": float(len(txt)), "unit": "bytes"}]
    val = round(num, 4)
    ch = [{"label": "SCPI Val", "value": val, "unit": ""}]
    state["scpi_last_val"] = val
    state["scpi_last_ch"] = ch
    return val, ch


def modbus_crc16(data):
    """Standard Modbus RTU CRC-16 (polynomial 0xA001, init 0xFFFF)."""
    crc = 0xFFFF
    for b in data:
        crc ^= b
        for _ in range(8):
            if crc & 1:
                crc = (crc >> 1) ^ 0xA001
            else:
                crc >>= 1
    return crc & 0xFFFF


def read_modbus_rtu_regs(uart, de_pin=None, slave_id=1, func=3, reg=0, count=2, timeout_ms=140, baud=9600):
    """Watchdog-safe Modbus RTU register read (FC03 Holding / FC04 Input) over UART + optional SP3485 DE/RE pin."""
    frame = bytearray([
        slave_id & 0xFF,
        func & 0xFF,
        (reg >> 8) & 0xFF,
        reg & 0xFF,
        (count >> 8) & 0xFF,
        count & 0xFF,
    ])
    crc = modbus_crc16(frame)
    frame.append(crc & 0xFF)
    frame.append((crc >> 8) & 0xFF)

    # Flush stale RX bytes
    try:
        while uart.any():
            uart.read()
    except Exception:
        pass

    if de_pin is not None:
        de_pin.value(1)
        time.sleep_us(120)
    uart.write(frame)
    # Wait for full 8-byte frame TX shift-out before switching RS-485 transceiver back to RX
    tx_ms = max(2, int((88000 / max(1200, baud)) + 2))
    time.sleep_ms(tx_ms)
    if de_pin is not None:
        de_pin.value(0)

    expected = 5 + 2 * count
    buf = bytearray()
    t0 = time.ticks_ms()
    while time.ticks_diff(time.ticks_ms(), t0) < timeout_ms:
        if uart.any():
            chunk = uart.read()
            if chunk:
                buf.extend(chunk)
                if len(buf) >= expected:
                    break
        time.sleep_ms(4)

    if len(buf) < expected:
        return None
    if buf[0] != (slave_id & 0xFF) or buf[1] != (func & 0xFF):
        return None
    byte_cnt = buf[2]
    if byte_cnt < 2 * count or len(buf) < 5 + byte_cnt:
        return None
    payload = buf[: 3 + byte_cnt]
    rx_crc = buf[3 + byte_cnt] | (buf[4 + byte_cnt] << 8)
    if rx_crc != modbus_crc16(payload):
        return None
    regs = []
    for i in range(count):
        off = 3 + i * 2
        regs.append((buf[off] << 8) | buf[off + 1])
    return regs


def read_modbus_sensor(uart, de_pin, state, ident):
    """High-level Modbus RTU reader with smart device presets & throttled offline probing."""
    now_ms = time.ticks_ms()
    nxt = state.get("mb_next_ms")
    if nxt is not None and time.ticks_diff(now_ms, nxt) < 0:
        return state.get("mb_last_val"), state.get("mb_last_ch") or []

    baud = int(state.get("mb_baud") or 9600)
    slave = int(state.get("mb_slave") or 1)
    func = 3
    reg = 0
    count = 2
    mode_tag = "generic"

    if "renogy" in ident:
        func, reg, count, mode_tag = 3, 0x0100, 8, "renogy"
    elif "epever" in ident:
        func, reg, count, mode_tag = 4, 0x3100, 6, "epever"
    elif "sdm120" in ident or "sdm630" in ident or "eastron" in ident:
        func, reg, count, mode_tag = 4, 0x0000, 2, "eastron"
    elif "soil" in ident or "npk" in ident:
        func, reg, count, mode_tag = 3, 0x0000, 4, "soil"
    elif "7in1" in ident or "weather" in ident:
        func, reg, count, mode_tag = 3, 0x0000, 4, "wx7"
    elif "omron" in ident or "e5cc" in ident or "e5cn" in ident or "e5dc" in ident:
        func, reg, count, mode_tag = 3, 0x2000, 2, "omron"

    regs = read_modbus_rtu_regs(uart, de_pin, slave_id=slave, func=func, reg=reg, count=count, baud=baud)
    if regs is None and mode_tag == "generic":
        regs = read_modbus_rtu_regs(uart, de_pin, slave_id=slave, func=4, reg=0, count=2, baud=baud)

    if regs is None:
        state["mb_next_ms"] = time.ticks_add(now_ms, 5000)
        return None, [{"label": "Modbus RTU", "value": 0.0, "unit": "no reply"}]

    state["mb_next_ms"] = None
    channels = []
    primary = float(regs[0])

    if mode_tag == "renogy" and len(regs) >= 8:
        soc = float(regs[0] & 0xFF)
        batt_v = round(regs[1] * 0.1, 2)
        pv_w = float(regs[7])
        primary = pv_w
        channels = [
            {"label": "PV Power", "value": pv_w, "unit": "W"},
            {"label": "Batt SOC", "value": soc, "unit": "%"},
            {"label": "Batt V", "value": batt_v, "unit": "V"},
        ]
    elif mode_tag == "epever" and len(regs) >= 6:
        pv_v = round(regs[0] * 0.01, 2)
        pv_a = round(regs[1] * 0.01, 2)
        pv_w = round(((regs[3] << 16) | regs[2]) * 0.01, 1)
        batt_v = round(regs[4] * 0.01, 2)
        primary = pv_w
        channels = [
            {"label": "PV Power", "value": pv_w, "unit": "W"},
            {"label": "PV V", "value": pv_v, "unit": "V"},
            {"label": "PV A", "value": pv_a, "unit": "A"},
            {"label": "Batt V", "value": batt_v, "unit": "V"},
        ]
    elif mode_tag == "eastron" and len(regs) >= 2:
        raw_f = struct.unpack(">f", struct.pack(">HH", regs[0], regs[1]))[0]
        primary = round(raw_f, 2)
        channels = [{"label": "Line V", "value": primary, "unit": "V"}]
    elif mode_tag == "soil" and len(regs) >= 4:
        moist = round(regs[0] * 0.1, 1)
        t_raw = regs[1] - 65536 if regs[1] >= 32768 else regs[1]
        temp_c = round(t_raw * 0.1, 1)
        ec = float(regs[2])
        ph = round(regs[3] * 0.1, 2)
        primary = float(regs[0])  # raw ×0.1 scale -> % moisture
        channels = [
            {"label": "Moisture", "value": moist, "unit": "%"},
            {"label": "Soil Temp", "value": temp_c, "unit": "°C"},
            {"label": "EC", "value": ec, "unit": "µS/cm"},
            {"label": "pH", "value": ph, "unit": "pH"},
        ]
    else:
        for i, rv in enumerate(regs[:4]):
            channels.append({"label": "Reg {}".format(reg + i), "value": float(rv), "unit": ""})

    state["mb_last_val"] = primary
    state["mb_last_ch"] = channels
    return primary, channels


def probe_i2c_wiring(i2c, state):
    """Fallback wiring-verification probe for I2C parts without a full native driver yet.
    Checks cached address or scans common sensor addresses every 5s (watchdog-safe) and reports ACK presence."""
    now_ms = time.ticks_ms()
    addr = state.get("addr")
    if addr is not None:
        try:
            i2c.writeto(addr, b"")
            return 1.0, [{"label": "I2C ACK", "value": float(addr), "unit": hex(addr)}]
        except OSError:
            _mark_lost(state)
            return 0.0, [{"label": "I2C ACK", "value": 0.0, "unit": "missing"}]
    nxt = state.get("next_probe_ms")
    if nxt is not None and time.ticks_diff(now_ms, nxt) < 0:
        return None, []
    state["next_probe_ms"] = time.ticks_add(now_ms, 5000)
    # Probe common maker I2C addresses (<150 ms total at 5ms SoftI2C timeout)
    common = (
        0x10, 0x18, 0x19, 0x1D, 0x1E, 0x20, 0x23, 0x27, 0x28, 0x29, 0x33,
        0x38, 0x39, 0x3C, 0x3D, 0x40, 0x44, 0x48, 0x49, 0x4A, 0x52, 0x53,
        0x57, 0x58, 0x5A, 0x60, 0x62, 0x68, 0x69, 0x6A, 0x70, 0x76, 0x77,
    )
    found = _probe_addrs(i2c, common)
    if found is not None:
        state["addr"] = found
        return 1.0, [{"label": "I2C ACK", "value": float(found), "unit": hex(found)}]
    return 0.0, [{"label": "I2C ACK", "value": 0.0, "unit": "not found"}]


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

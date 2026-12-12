# MCUHive MicroPython Driver Suite (0.9.5-mpy)
# Partitioned into <=4 KB `# ===DRV:<name>===` sections so RP2040 compiles ONLY
# the active sensor's section (~8 KB peak RAM) instead of all 30+ KB after TLS!
import math
import struct
import time
import machine

# ===DRV:core===
def _ch(lbl, val, unit=""):
    return {"label": lbl, "value": val, "unit": unit}


def make_i2c(sda_gpio, scl_gpio, freq=100000):
    try:
        sda = machine.Pin(int(sda_gpio), machine.Pin.OPEN_DRAIN, machine.Pin.PULL_UP)
        scl = machine.Pin(int(scl_gpio), machine.Pin.OPEN_DRAIN, machine.Pin.PULL_UP)
    except Exception:
        sda = machine.Pin(int(sda_gpio))
        scl = machine.Pin(int(scl_gpio))
    return machine.SoftI2C(sda=sda, scl=scl, freq=freq, timeout=5000)


def _probe_addrs(i2c, cands):
    for a in cands:
        try:
            i2c.writeto(a, b"")
            return a
        except OSError:
            pass
    return None


def _throttled_probe(i2c, st, cands):
    a = st.get("addr")
    if a is not None:
        return a
    now = time.ticks_ms()
    nxt = st.get("next_probe_ms")
    if nxt is not None and time.ticks_diff(now, nxt) < 0:
        return None
    st["next_probe_ms"] = time.ticks_add(now, 5000)
    a = _probe_addrs(i2c, cands)
    if a is not None:
        st["addr"] = a
    return a


def _mark_lost(st):
    st["addr"] = None
    st["next_probe_ms"] = time.ticks_add(time.ticks_ms(), 5000)


# ===DRV:imu===
def read_l3g_gyro(i2c, st):
    a = st.get("addr")
    if a is None:
        now = time.ticks_ms()
        nxt = st.get("next_probe_ms")
        if nxt is not None and time.ticks_diff(now, nxt) < 0:
            return None, []
        st["next_probe_ms"] = time.ticks_add(now, 5000)
        for c in (0x69, 0x68, 0x6B, 0x6A):
            try:
                if i2c.readfrom_mem(c, 0x0F, 1)[0] in (0xD3, 0xD4, 0xD7):
                    a = c
                    break
            except OSError:
                pass
        if a is None:
            a = _probe_addrs(i2c, (0x69, 0x68, 0x6B, 0x6A))
        if a is None:
            if not st.get("warned_missing"):
                st["warned_missing"] = True
                print("I2C L3G gyro not found at 0x68-0x6B")
            return None, []
        i2c.writeto_mem(a, 0x20, b"\x0F")
        i2c.writeto_mem(a, 0x23, b"\x80")
        time.sleep_ms(30)
        bx = by = bz = 0
        for _ in range(8):
            rx, ry, rz = struct.unpack("<hhh", i2c.readfrom_mem(a, 0xA8, 6))
            bx += rx
            by += ry
            bz += rz
            time.sleep_ms(12)
        st["addr"] = a
        st["bias"] = (bx / 8.0, by / 8.0, bz / 8.0)
        st["angles"] = [0.0, 0.0, 0.0]
        st["last_ms"] = time.ticks_ms()
        st["warned_missing"] = False
        print("I2C L3G gyro init:", hex(a))
    try:
        rx, ry, rz = struct.unpack("<hhh", i2c.readfrom_mem(a, 0xA8, 6))
    except OSError:
        _mark_lost(st)
        return None, []
    bx, by, bz = st.get("bias", (0.0, 0.0, 0.0))
    gx = round((rx - bx) * 0.00875, 2)
    gy = round((ry - by) * 0.00875, 2)
    gz = round((rz - bz) * 0.00875, 2)
    now = time.ticks_ms()
    dt = time.ticks_diff(now, st.get("last_ms", now)) / 1000.0
    st["last_ms"] = now
    ang = st.get("angles", [0.0, 0.0, 0.0])
    if 0.0 < dt <= 0.6:
        for i, rt in enumerate((gx, gy, gz)):
            if abs(rt) >= 1.2:
                ang[i] += rt * dt
                if ang[i] > 360.0:
                    ang[i] -= 360.0
                elif ang[i] < -360.0:
                    ang[i] += 360.0
    st["angles"] = ang
    mag = round(math.sqrt(gx * gx + gy * gy + gz * gz), 1)
    return mag, [
        _ch("X", gx, "°/s"), _ch("Y", gy, "°/s"), _ch("Z", gz, "°/s"),
        _ch("Angle X", round(ang[0], 1), "°"), _ch("Angle Y", round(ang[1], 1), "°"), _ch("Angle Z", round(ang[2], 1), "°"),
    ]


def read_mpu6050(i2c, st):
    a = st.get("addr")
    if a is None:
        a = _throttled_probe(i2c, st, (0x68, 0x69))
        if a is None:
            return None, []
        i2c.writeto_mem(a, 0x6B, b"\x00")
        time.sleep_ms(20)
    ax, ay, az, _t, _gx, _gy, gz = struct.unpack(">hhhhhhh", i2c.readfrom_mem(a, 0x3B, 14))
    axg, ayg, azg = round(ax / 16384.0, 3), round(ay / 16384.0, 3), round(az / 16384.0, 3)
    roll = round(math.degrees(math.atan2(ayg, azg or 0.0001)), 1)
    pitch = round(math.degrees(math.atan2(-axg, math.sqrt(ayg * ayg + azg * azg) or 0.0001)), 1)
    mag = round(math.sqrt(axg * axg + ayg * ayg + azg * azg), 2)
    return mag, [_ch("X", axg, "g"), _ch("Y", ayg, "g"), _ch("Z", azg, "g"), _ch("Roll", roll, "°"), _ch("Pitch", pitch, "°"), _ch("Gyro Z", round(gz / 131.0, 1), "°/s")]


def read_adxl345(i2c, st):
    a = st.get("addr")
    if a is None:
        a = _throttled_probe(i2c, st, (0x53, 0x1D))
        if a is None:
            return None, []
        i2c.writeto_mem(a, 0x31, b"\x08")
        i2c.writeto_mem(a, 0x2D, b"\x08")
    x, y, z = struct.unpack("<hhh", i2c.readfrom_mem(a, 0x32, 6))
    xg, yg, zg = round(x * 0.0039, 3), round(y * 0.0039, 3), round(z * 0.0039, 3)
    return round(math.sqrt(xg * xg + yg * yg + zg * zg), 2), [_ch("X", xg, "g"), _ch("Y", yg, "g"), _ch("Z", zg, "g")]


def read_lis3dh(i2c, st):
    a = st.get("addr")
    if a is None:
        a = _throttled_probe(i2c, st, (0x18, 0x19))
        if a is None:
            return None, []
        i2c.writeto_mem(a, 0x20, b"\x57")
        i2c.writeto_mem(a, 0x23, b"\x88")
    x, y, z = struct.unpack("<hhh", i2c.readfrom_mem(a, 0xA8, 6))
    xg, yg, zg = round(x / 16384.0, 3), round(y / 16384.0, 3), round(z / 16384.0, 3)
    return round(math.sqrt(xg * xg + yg * yg + zg * zg), 2), [_ch("X", xg, "g"), _ch("Y", yg, "g"), _ch("Z", zg, "g")]


# ===DRV:env===
def read_mcp9808_c(i2c, addr=0x18):
    r = i2c.readfrom_mem(addr, 0x05, 2)
    v = ((r[0] & 0x1F) << 8) | r[1]
    if v & 0x1000:
        v -= 0x2000
    return round(v * 0.0625, 3)


def read_sht40(i2c, addr=0x44):
    i2c.writeto(addr, b"\xFD")
    time.sleep_ms(12)
    d = i2c.readfrom(addr, 6)
    tc = -45.0 + 175.0 * (((d[0] << 8) | d[1]) / 65535.0)
    rh = max(0.0, min(100.0, -6.0 + 125.0 * (((d[3] << 8) | d[4]) / 65535.0)))
    return round(tc, 2), round(rh, 1)


def read_sht3x(i2c):
    a = _probe_addrs(i2c, (0x44, 0x45))
    if a is None:
        return None, None
    i2c.writeto(a, b"\x2C\x06")
    time.sleep_ms(15)
    d = i2c.readfrom(a, 6)
    return round(-45.0 + 175.0 * (((d[0] << 8) | d[1]) / 65535.0), 2), round(100.0 * (((d[3] << 8) | d[4]) / 65535.0), 1)


def read_aht20(i2c, addr=0x38):
    i2c.writeto(addr, b"\xAC\x33\x00")
    time.sleep_ms(85)
    d = i2c.readfrom(addr, 6)
    rh = (((d[1] << 12) | (d[2] << 4) | (d[3] >> 4)) / 1048576.0) * 100.0
    tc = ((((d[3] & 0x0F) << 16) | (d[4] << 8) | d[5]) / 1048576.0) * 200.0 - 50.0
    return round(tc, 2), round(rh, 1)


def read_bme280(i2c, addr=0x76):
    a = _probe_addrs(i2c, (addr, 0x77 if addr == 0x76 else 0x76))
    if a is None:
        return None
    t1, t2, t3 = struct.unpack("<Hhh", i2c.readfrom_mem(a, 0x88, 6))
    i2c.writeto_mem(a, 0xF2, b"\x01")
    i2c.writeto_mem(a, 0xF4, b"\x25")
    time.sleep_ms(12)
    r = i2c.readfrom_mem(a, 0xFA, 3)
    at = (r[0] << 12) | (r[1] << 4) | (r[2] >> 4)
    v1 = ((at / 16384.0) - (t1 / 1024.0)) * t2
    v2 = (((at / 131072.0) - (t1 / 8192.0)) ** 2) * t3
    return round((v1 + v2) / 5120.0, 2)


# ===DRV:env2===
def read_tmp102_117_lm75_c(i2c, st, ident):
    a = _throttled_probe(i2c, st, (0x48, 0x49, 0x4A, 0x4B, 0x4F))
    if a is None:
        return None
    try:
        r = i2c.readfrom_mem(a, 0x00, 2)
        if "tmp117" in ident:
            return round(struct.unpack(">h", r)[0] * 0.0078125, 3)
        if "tmp102" in ident:
            v = ((r[0] << 8) | r[1]) >> 4
            return round((v - 0x1000 if v & 0x800 else v) * 0.0625, 2)
        return round((struct.unpack(">h", r)[0] >> 7) * 0.5, 2)
    except OSError:
        _mark_lost(st)
        return None


def read_htu21_si7021(i2c, st):
    a = _throttled_probe(i2c, st, (0x40,))
    if a is None:
        return None, None
    try:
        i2c.writeto(a, b"\xF3")
        time.sleep_ms(55)
        rt = i2c.readfrom(a, 3)
        i2c.writeto(a, b"\xF5")
        time.sleep_ms(20)
        rb = i2c.readfrom(a, 3)
        tc = -46.85 + 175.72 * (((rt[0] << 8) | (rt[1] & 0xFC)) / 65536.0)
        rh = max(0.0, min(100.0, -6.0 + 125.0 * (((rb[0] << 8) | (rb[1] & 0xFC)) / 65536.0)))
        return round(tc, 2), round(rh, 1)
    except OSError:
        _mark_lost(st)
        return None, None


def read_mlx90614(i2c, st):
    a = _throttled_probe(i2c, st, (0x5A,))
    if a is None:
        return None, None
    try:
        amb = struct.unpack("<H", i2c.readfrom_mem(a, 0x06, 2))[0]
        obj = struct.unpack("<H", i2c.readfrom_mem(a, 0x07, 2))[0]
        return round(obj * 0.02 - 273.15, 2), round(amb * 0.02 - 273.15, 2)
    except OSError:
        _mark_lost(st)
        return None, None


def read_ds3231_temp_c(i2c, st):
    a = _throttled_probe(i2c, st, (0x68,))
    if a is None:
        return None
    try:
        r = i2c.readfrom_mem(a, 0x11, 2)
        return round(struct.unpack("b", r[0:1])[0] + ((r[1] >> 6) * 0.25), 2)
    except OSError:
        _mark_lost(st)
        return None


# ===DRV:pwr===
def set_emc2101_pwm(i2c, pct, addr=0x4C):
    i2c.writeto_mem(addr, 0x03, b"\x04")
    i2c.writeto_mem(addr, 0x4C, bytes([int(max(0.0, min(100.0, pct)) / 100.0 * 63)]))


def read_emc2101_rpm(i2c, addr=0x4C):
    c = (i2c.readfrom_mem(addr, 0x47, 1)[0] << 8) | i2c.readfrom_mem(addr, 0x46, 1)[0]
    return 0.0 if (c >= 0xFFFF or c == 0) else round(5400000.0 / c, 1)


def set_qwiic_relay(i2c, on, addr=0x18):
    i2c.writeto(addr, b"\x01" if on else b"\x00")


def read_ina219(i2c, addr=0x40):
    bv = ((struct.unpack(">H", i2c.readfrom_mem(addr, 0x02, 2))[0] >> 3) * 4.0) / 1000.0
    ma = (struct.unpack(">h", i2c.readfrom_mem(addr, 0x01, 2))[0] * 0.01) / 0.1
    return round(ma, 1), round(bv, 2)


def read_ina260(i2c, st):
    a = _throttled_probe(i2c, st, (0x40, 0x41, 0x44, 0x45))
    if a is None:
        return None, None
    try:
        return (
            round(struct.unpack(">h", i2c.readfrom_mem(a, 0x01, 2))[0] * 1.25, 1),
            round(struct.unpack(">H", i2c.readfrom_mem(a, 0x02, 2))[0] * 0.00125, 2),
        )
    except OSError:
        _mark_lost(st)
        return None, None


def read_ina3221(i2c, st):
    a = _throttled_probe(i2c, st, (0x40, 0x41, 0x42, 0x43))
    if a is None:
        return None, None, []
    try:
        chs = []
        m1 = v1 = 0.0
        for c in range(3):
            sh = struct.unpack(">h", i2c.readfrom_mem(a, 0x01 + c * 2, 2))[0] >> 3
            bs = struct.unpack(">h", i2c.readfrom_mem(a, 0x02 + c * 2, 2))[0] >> 3
            ma, bv = round((sh * 0.04) / 0.1, 1), round(bs * 0.008, 2)
            if c == 0:
                m1, v1 = ma, bv
            chs.append(_ch("CH{} mA".format(c + 1), ma, "mA"))
            chs.append(_ch("CH{} V".format(c + 1), bv, "V"))
        return m1, v1, chs
    except OSError:
        _mark_lost(st)
        return None, None, []


def read_ads1115(i2c):
    a = _probe_addrs(i2c, (0x48, 0x49, 0x4A, 0x4B))
    if a is None:
        return None, []
    chs = []
    for c in range(4):
        cfg = 0x8000 | ((0x04 + c) << 12) | 0x0383
        i2c.writeto_mem(a, 0x01, struct.pack(">H", cfg))
        time.sleep_ms(10)
        v = round(struct.unpack(">h", i2c.readfrom_mem(a, 0x00, 2))[0] * (4.096 / 32768.0), 4)
        chs.append(_ch("A" + str(c), v, "V"))
    return chs[0]["value"], chs


def set_mcp4725_dac(i2c, pct, addr=0x60):
    a = _probe_addrs(i2c, (addr, 0x61, 0x62, 0x63))
    if a is None:
        return False
    v = int(max(0.0, min(100.0, float(pct))) / 100.0 * 4095)
    i2c.writeto(a, bytes([(v >> 8) & 0x0F, v & 0xFF]))
    return True


def set_pca9685_pwm(i2c, pct, st, ch=0):
    a = _throttled_probe(i2c, st, (0x40, 0x41))
    if a is None:
        return False
    if not st.get("pca_init"):
        i2c.writeto_mem(a, 0x00, b"\x10")
        i2c.writeto_mem(a, 0xFE, b"\x79")
        i2c.writeto_mem(a, 0x00, b"\xA0")
        time.sleep_ms(2)
        st["pca_init"] = True
    off = int(max(0.0, min(100.0, float(pct))) / 100.0 * 4095)
    i2c.writeto_mem(a, 0x06 + 4 * int(ch), struct.pack("<HH", 0, off))
    return True


def read_4_20ma_loop(adc, r_shunt=150.0):
    tot = 0
    for _ in range(16):
        tot += adc.read_u16()
        time.sleep_us(250)
    v = ((tot / 16.0) / 65535.0) * 3.3
    ma = round((v / r_shunt) * 1000.0, 3)
    fc, sl = (-1.0, "OPEN WIRE") if ma < 3.2 else ((1.0, "SHORT") if ma > 21.0 else (0.0, "OK"))
    return ma, fc, [_ch("Loop Current", ma, "mA"), _ch("Shunt V", round(v, 4), "V"), _ch("NAMUR Status", fc, sl)]


# ===DRV:opt===
def read_bh1750(i2c):
    a = _probe_addrs(i2c, (0x23, 0x5C))
    if a is None:
        return None
    i2c.writeto(a, b"\x10")
    time.sleep_ms(125)
    r = i2c.readfrom(a, 2)
    return round(((r[0] << 8) | r[1]) / 1.2, 1)


def read_veml7700(i2c, st):
    a = st.get("addr")
    if a is None:
        a = _throttled_probe(i2c, st, (0x10,))
        if a is None:
            return None
        try:
            i2c.writeto_mem(a, 0x00, b"\x00\x00")
            time.sleep_ms(12)
        except OSError:
            _mark_lost(st)
            return None
    try:
        return round(struct.unpack("<H", i2c.readfrom_mem(a, 0x04, 2))[0] * 0.0576, 1)
    except OSError:
        _mark_lost(st)
        return None


def read_tsl2591(i2c, st):
    a = st.get("addr")
    if a is None:
        a = _throttled_probe(i2c, st, (0x29,))
        if a is None:
            return None, []
        try:
            i2c.writeto_mem(a, 0xA0, b"\x03")
            i2c.writeto_mem(a, 0xA1, b"\x10")
            time.sleep_ms(20)
        except OSError:
            _mark_lost(st)
            return None, []
    try:
        c0 = struct.unpack("<H", i2c.readfrom_mem(a, 0xB4, 2))[0]
        c1 = struct.unpack("<H", i2c.readfrom_mem(a, 0xB6, 2))[0]
        lux = round(max(0.0, (c0 - c1) * (1.0 - (c1 / float(c0))) / 6.12) if c0 > 0 else 0.0, 1)
        return lux, [_ch("Lux", lux, "lux"), _ch("Full", float(c0), "cnt"), _ch("IR", float(c1), "cnt")]
    except OSError:
        _mark_lost(st)
        return None, []


def read_tcs34725(i2c, st):
    a = st.get("addr")
    if a is None:
        a = _throttled_probe(i2c, st, (0x29,))
        if a is None:
            return None, []
        try:
            i2c.writeto_mem(a, 0x80, b"\x03")
            i2c.writeto_mem(a, 0x81, b"\xEB")
            time.sleep_ms(12)
        except OSError:
            _mark_lost(st)
            return None, []
    try:
        _c, r, g, b = struct.unpack("<HHHH", i2c.readfrom_mem(a, 0x94, 8))
        lux = round(max(0.0, -0.32466 * r + 1.57837 * g - 0.73191 * b), 1)
        return lux, [_ch("Lux", lux, "lux"), _ch("Red", float(r)), _ch("Green", float(g)), _ch("Blue", float(b))]
    except OSError:
        _mark_lost(st)
        return None, []


def read_magnetometer(i2c, st, is_qmc=False):
    a = st.get("addr")
    if a is None:
        a = _throttled_probe(i2c, st, (0x0D,) if is_qmc else (0x1E, 0x0D))
        if a is None:
            return None, []
        try:
            if a == 0x0D:
                i2c.writeto_mem(a, 0x0B, b"\x01")
                i2c.writeto_mem(a, 0x09, b"\x1D")
            else:
                i2c.writeto_mem(a, 0x00, b"\x70")
                i2c.writeto_mem(a, 0x01, b"\x20")
                i2c.writeto_mem(a, 0x02, b"\x00")
            time.sleep_ms(10)
        except OSError:
            _mark_lost(st)
            return None, []
    try:
        if a == 0x0D:
            x, y, z = struct.unpack("<hhh", i2c.readfrom_mem(a, 0x00, 6))
            k = 0.083
        else:
            x, z, y = struct.unpack(">hhh", i2c.readfrom_mem(a, 0x03, 6))
            k = 0.092
        ux, uy, uz = round(x * k, 1), round(y * k, 1), round(z * k, 1)
        hdg = round(math.degrees(math.atan2(uy, ux)) % 360.0, 1)
        return hdg, [_ch("Heading", hdg, "°"), _ch("X", ux, "µT"), _ch("Y", uy, "µT"), _ch("Z", uz, "µT")]
    except OSError:
        _mark_lost(st)
        return None, []


def set_neopixel_brightness(gpio, pct, n=30):
    try:
        import neopixel
    except ImportError:
        return False
    np = neopixel.NeoPixel(machine.Pin(int(gpio)), n)
    lv = int(max(0.0, min(100.0, pct)) / 100.0 * 255)
    c = (lv, int(lv * 0.9), int(lv * 0.75))
    for i in range(n):
        np[i] = c
    np.write()
    return True


# ===DRV:wire===
def read_dht(gpio, is_dht11=False):
    try:
        import dht
    except ImportError:
        return None, None
    p = machine.Pin(int(gpio))
    s = dht.DHT11(p) if is_dht11 else dht.DHT22(p)
    s.measure()
    return round(float(s.temperature()), 2), round(float(s.humidity()), 1)


def read_ds18b20_c(gpio):
    try:
        import onewire
        import ds18x20
    except ImportError:
        return None
    ds = ds18x20.DS18X20(onewire.OneWire(machine.Pin(int(gpio))))
    roms = ds.scan()
    if not roms:
        return None
    ds.convert_temp()
    time.sleep_ms(750)
    return round(ds.read_temp(roms[0]), 2)


def read_hx711(dt_p, sck_p):
    sck_p.value(0)
    t0 = time.ticks_ms()
    while dt_p.value() == 1:
        if time.ticks_diff(time.ticks_ms(), t0) > 40:
            return None
    v = 0
    for _ in range(24):
        sck_p.value(1)
        time.sleep_us(1)
        v = (v << 1) | dt_p.value()
        sck_p.value(0)
        time.sleep_us(1)
    sck_p.value(1)
    time.sleep_us(1)
    sck_p.value(0)
    return float(v - 0x1000000 if v & 0x800000 else v)


# ===DRV:spi===
def _spi_rd_bits(sck, miso, cs, n):
    cs.value(0)
    time.sleep_us(2)
    v = 0
    for _ in range(n):
        sck.value(1)
        time.sleep_us(2)
        v = (v << 1) | miso.value()
        sck.value(0)
        time.sleep_us(2)
    cs.value(1)
    return v


def read_max6675_c(sck, miso, cs):
    v = _spi_rd_bits(sck, miso, cs, 16)
    return None if (v & 0x04) else round((v >> 3) * 0.25, 2)


def _spi_m1(sck, mosi, miso, cs, tx, rx_n=0):
    sck.value(0)
    cs.value(0)
    time.sleep_us(2)
    for b in tx:
        for bit in range(7, -1, -1):
            sck.value(1)
            if mosi is not None:
                mosi.value((b >> bit) & 1)
            time.sleep_us(1)
            sck.value(0)
            time.sleep_us(1)
    rx = bytearray(rx_n)
    for i in range(rx_n):
        v = 0
        for _ in range(8):
            sck.value(1)
            time.sleep_us(1)
            sck.value(0)
            time.sleep_us(1)
            v = (v << 1) | (miso.value() if miso is not None else 0)
        rx[i] = v
    cs.value(1)
    time.sleep_us(2)
    return rx


def read_max31855_c(sck, miso, cs):
    v = _spi_rd_bits(sck, miso, cs, 32)
    if v == 0 or v == 0xFFFFFFFF:
        return None, [_ch("MAX31855", 0.0, "no reply")]
    flt = v & 0x07
    cj = (v >> 4) & 0xFFF
    cj_c = round((cj - 0x1000 if cj & 0x800 else cj) * 0.0625, 2)
    if (v & 0x10000) or flt:
        ft = "OPEN" if (flt & 1) else ("SHORT GND" if (flt & 2) else "SHORT VCC")
        return None, [_ch("TC Fault", float(flt), ft), _ch("Cold Junc", cj_c, "°C")]
    tc = (v >> 18) & 0x3FFF
    tc_c = round((tc - 0x4000 if tc & 0x2000 else tc) * 0.25, 2)
    return tc_c, [_ch("Thermocouple", tc_c, "°C"), _ch("Cold Junc", cj_c, "°C")]


def read_max31856_c(sck, mosi, miso, cs, st, tc_type=3):
    if not st.get("m56"):
        _spi_m1(sck, mosi, miso, cs, bytes([0x80, 0x80, 0x10 | (tc_type & 0x0F)]), 0)
        st["m56"] = True
        time.sleep_ms(120)
    r = _spi_m1(sck, mosi, miso, cs, b"\x0A", 6)
    if r == b"\x00\x00\x00\x00\x00\x00" or r == b"\xFF\xFF\xFF\xFF\xFF\xFF":
        st["m56"] = False
        return None, [_ch("MAX31856", 0.0, "no reply")]
    cj = ((r[0] << 8) | r[1]) >> 2
    cj_c = round((cj - 0x4000 if cj & 0x2000 else cj) * 0.015625, 2)
    tc = ((r[2] << 16) | (r[3] << 8) | r[4]) >> 5
    tc_c = round((tc - 0x80000 if tc & 0x40000 else tc) * 0.0078125, 2)
    if r[5] & 1:
        return None, [_ch("TC Fault", float(r[5]), "OPEN"), _ch("Cold Junc", cj_c, "°C")]
    return tc_c, [_ch("Thermocouple", tc_c, "°C"), _ch("Cold Junc", cj_c, "°C")]


def read_max31865_rtd_c(sck, mosi, miso, cs, st, is_pt1000=False, wires=3):
    cb = 0xC2 | (0x10 if wires == 3 else 0)
    if not st.get("m65"):
        _spi_m1(sck, mosi, miso, cs, bytes([0x80, cb]), 0)
        st["m65"] = True
        time.sleep_ms(65)
    r = _spi_m1(sck, mosi, miso, cs, b"\x01", 7)
    w = (r[0] << 8) | r[1]
    if w == 0 or w == 0xFFFF:
        st["m65"] = False
        return None, [_ch("MAX31865", 0.0, "no reply")]
    if (w & 1) or r[6]:
        _spi_m1(sck, mosi, miso, cs, bytes([0x80, cb]), 0)
        return None, [_ch("RTD Fault", float(r[6] or 1), "FAULT")]
    rref, rnom = (4300.0, 1000.0) if is_pt1000 else (430.0, 100.0)
    ohms = ((w >> 1) / 32768.0) * rref
    a, b = 3.9083e-3, -5.775e-7
    disc = a * a - 4.0 * b + (4.0 * b / rnom) * ohms
    tc = (ohms / rnom - 1.0) / a if disc < 0.0 else (math.sqrt(disc) - a) / (2.0 * b)
    if tc < 0.0:
        rp = (ohms / rnom) * 100.0
        tc = -242.02 + 2.2228 * rp + 2.5859e-3 * rp * rp - 4.826e-6 * rp * rp * rp
    tc = round(tc, 2)
    return tc, [_ch("RTD Temp", tc, "°C"), _ch("Resistance", round(ohms, 2), "Ω")]


# ===DRV:scpi===
def read_scpi_ascii(uart, st, ident):
    now = time.ticks_ms()
    nxt = st.get("scpi_next")
    if nxt is not None and time.ticks_diff(now, nxt) < 0:
        return st.get("scpi_v"), st.get("scpi_c") or []
    cmd = b"A\r" if "alicat" in ident else (
        b"GETMEAS\r\n" if ("fisher" in ident or "orion" in ident) else (
            b":06800401210120\r\n" if "bronkhorst" in ident else b"MEAS?\n"
        )
    )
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
            c = uart.read()
            if c:
                buf.extend(c)
                if b"\n" in buf or b"\r" in buf or len(buf) >= 96:
                    break
        time.sleep_ms(5)
    if not buf:
        st["scpi_next"] = time.ticks_add(now, 5000)
        return None, [_ch("Serial SCPI", 0.0, "no reply")]
    st["scpi_next"] = None
    txt = buf.decode("utf-8", "ignore").strip()
    num = None
    cur = []
    for ch in txt + " ":
        if ch in "0123456789.-+eE":
            cur.append(ch)
        elif cur:
            try:
                num = float("".join(cur))
                break
            except Exception:
                cur = []
    if num is None:
        return None, [_ch("Serial RX", float(len(txt)), "bytes")]
    v = round(num, 4)
    chs = [_ch("SCPI Val", v)]
    st["scpi_v"], st["scpi_c"] = v, chs
    return v, chs


# ===DRV:modbus===
def modbus_crc16(data):
    crc = 0xFFFF
    for b in data:
        crc ^= b
        for _ in range(8):
            crc = ((crc >> 1) ^ 0xA001) if (crc & 1) else (crc >> 1)
    return crc & 0xFFFF


def read_modbus_rtu_regs(uart, de_pin=None, slave=1, func=3, reg=0, count=2, timeout_ms=140, baud=9600):
    fr = bytearray([slave & 0xFF, func & 0xFF, (reg >> 8) & 0xFF, reg & 0xFF, (count >> 8) & 0xFF, count & 0xFF])
    crc = modbus_crc16(fr)
    fr.append(crc & 0xFF)
    fr.append((crc >> 8) & 0xFF)
    try:
        while uart.any():
            uart.read()
    except Exception:
        pass
    if de_pin is not None:
        de_pin.value(1)
        time.sleep_us(120)
    uart.write(fr)
    time.sleep_ms(max(2, int((88000 / max(1200, baud)) + 2)))
    if de_pin is not None:
        de_pin.value(0)
    exp = 5 + 2 * count
    buf = bytearray()
    t0 = time.ticks_ms()
    while time.ticks_diff(time.ticks_ms(), t0) < timeout_ms:
        if uart.any():
            c = uart.read()
            if c:
                buf.extend(c)
                if len(buf) >= exp:
                    break
        time.sleep_ms(4)
    if len(buf) < exp or buf[0] != (slave & 0xFF) or buf[1] != (func & 0xFF):
        return None
    bc = buf[2]
    if bc < 2 * count or len(buf) < 5 + bc:
        return None
    if (buf[3 + bc] | (buf[4 + bc] << 8)) != modbus_crc16(buf[: 3 + bc]):
        return None
    return [(buf[3 + i * 2] << 8) | buf[4 + i * 2] for i in range(count)]


def read_modbus_sensor(uart, de_pin, st, ident):
    now = time.ticks_ms()
    nxt = st.get("mb_next")
    if nxt is not None and time.ticks_diff(now, nxt) < 0:
        return st.get("mb_v"), st.get("mb_c") or []
    baud = int(st.get("mb_baud") or 9600)
    sl = int(st.get("mb_slave") or 1)
    fn, reg, cnt, tag = 3, 0, 2, "gen"
    for keys, pf, pr, pc, pt in (
        (("renogy",), 3, 0x0100, 8, "ren"),
        (("epever",), 4, 0x3100, 6, "epe"),
        (("sdm120", "sdm630", "eastron"), 4, 0, 2, "eas"),
        (("soil", "npk"), 3, 0, 4, "soil"),
        (("7in1", "weather"), 3, 0, 4, "wx"),
        (("omron", "e5cc", "e5cn", "e5dc"), 3, 0x2000, 2, "omr"),
    ):
        if any(k in ident for k in keys):
            fn, reg, cnt, tag = pf, pr, pc, pt
            break
    regs = read_modbus_rtu_regs(uart, de_pin, sl, fn, reg, cnt, 140, baud)
    if regs is None and tag == "gen":
        regs = read_modbus_rtu_regs(uart, de_pin, sl, 4, 0, 2, 140, baud)
    if regs is None:
        st["mb_next"] = time.ticks_add(now, 5000)
        return None, [_ch("Modbus RTU", 0.0, "no reply")]
    st["mb_next"] = None
    pri = float(regs[0])
    if tag == "ren" and len(regs) >= 8:
        pri = float(regs[7])
        chs = [_ch("PV Power", pri, "W"), _ch("Batt SOC", float(regs[0] & 0xFF), "%"), _ch("Batt V", round(regs[1] * 0.1, 2), "V")]
    elif tag == "epe" and len(regs) >= 6:
        pri = round(((regs[3] << 16) | regs[2]) * 0.01, 1)
        chs = [_ch("PV Power", pri, "W"), _ch("PV V", round(regs[0] * 0.01, 2), "V"), _ch("PV A", round(regs[1] * 0.01, 2), "A"), _ch("Batt V", round(regs[4] * 0.01, 2), "V")]
    elif tag == "eas" and len(regs) >= 2:
        pri = round(struct.unpack(">f", struct.pack(">HH", regs[0], regs[1]))[0], 2)
        chs = [_ch("Line V", pri, "V")]
    elif tag == "soil" and len(regs) >= 4:
        tr = regs[1] - 65536 if regs[1] >= 32768 else regs[1]
        chs = [_ch("Moisture", round(regs[0] * 0.1, 1), "%"), _ch("Soil Temp", round(tr * 0.1, 1), "°C"), _ch("EC", float(regs[2]), "µS/cm"), _ch("pH", round(regs[3] * 0.1, 2), "pH")]
    else:
        chs = [_ch("Reg " + str(reg + i), float(rv)) for i, rv in enumerate(regs[:4])]
    st["mb_v"], st["mb_c"] = pri, chs
    return pri, chs


# ===DRV:modbus_bus===
def read_modbus_bus(uart, de_pin, st, bus_channels):
    now = time.ticks_ms()
    nxt = st.get("mb_next")
    if nxt is not None and time.ticks_diff(now, nxt) < 0:
        return st.get("mb_v"), st.get("mb_c") or []
    baud = int(st.get("mb_baud") or 9600)
    chs, pri = [], None
    for ch in bus_channels or []:
        if not ch.get("enabled", True):
            continue
        ps = str(ch.get("address") or "").split(":")
        if len(ps) < 4 or ps[0] != "MB":
            continue
        try:
            sl, fn, reg = int(ps[1], 0), int(ps[2].replace("FC", ""), 10), int(ps[3], 0)
            fm = ps[4].lower() if len(ps) > 4 else "u16"
            rs = read_modbus_rtu_regs(uart, de_pin, sl, fn, reg, 2 if fm in ("u32", "i32", "f32") else 1, 140, baud)
            if not rs:
                continue
            if fm == "f32" and len(rs) >= 2:
                raw = struct.unpack(">f", struct.pack(">HH", rs[0], rs[1]))[0]
            elif fm == "u32" and len(rs) >= 2:
                raw = float((rs[0] << 16) | rs[1])
            else:
                raw = float(rs[0] - 65536 if (fm == "i16" and rs[0] >= 32768) else rs[0])
            v = round(raw * float(ch.get("scale", 1.0)) + float(ch.get("offset", 0.0)), 2)
            if pri is None:
                pri = v
            chs.append(_ch(ch.get("label") or ps[3], v, ch.get("unit") or ""))
        except Exception:
            pass
    if chs:
        st["mb_next"], st["mb_v"], st["mb_c"] = None, pri, chs
        return pri, chs
    st["mb_next"] = time.ticks_add(now, 5000)
    return None, [_ch("Modbus RTU", 0.0, "no reply")]


# ===DRV:davis_loop===
def _dv_crc(data):
    c = 0
    for b in data:
        c ^= (b << 8)
        for _ in range(8):
            c = (((c << 1) ^ 0x1021) & 0xFFFF) if (c & 0x8000) else ((c << 1) & 0xFFFF)
    return c


def read_davis_loop(uart, st, bus_channels):
    now = time.ticks_ms()
    nxt = st.get("dv_next")
    if nxt is not None and time.ticks_diff(now, nxt) < 0:
        return st.get("dv_v"), st.get("dv_c") or []
    try:
        while uart.any():
            uart.read()
        ok = False
        wb = bytearray()
        for _ in range(2):
            uart.write(b"\n")
            t0 = time.ticks_ms()
            while time.ticks_diff(time.ticks_ms(), t0) < 650:
                if uart.any():
                    wb.extend(uart.read() or b"")
                    if b"\n\r" in wb or b"\r\n" in wb:
                        ok = True
                        break
                time.sleep_ms(12)
            if ok:
                break
        if not ok:
            print("Davis wake timeout, rx:", bytes(wb))
            st["dv_next"] = time.ticks_add(now, 3000)
            return st.get("dv_v"), st.get("dv_c") or [_ch("Console UART", 0.0, "no wakeup")]
        uart.write(b"LOOP 1\n")
        buf, t0 = bytearray(), time.ticks_ms()
        while time.ticks_diff(time.ticks_ms(), t0) < 1200:
            if uart.any():
                buf.extend(uart.read() or b"")
                if len(buf) >= 100:
                    break
            time.sleep_ms(10)
        ix = buf.find(b"LOO")
        if ix < 0 or len(buf) < ix + 99:
            print("Davis LOOP bad reply:", bytes(buf[:32]))
            st["dv_next"] = time.ticks_add(now, 3000)
            msg = "v3.00+ locked" if b"NO" in buf else "bad reply"
            return st.get("dv_v"), st.get("dv_c") or [_ch("Console UART", 0.0, msg)]
        pkt = bytes(buf[ix : ix + 99])
        if _dv_crc(pkt) != 0:
            print("Davis LOOP CRC fail")
            return st.get("dv_v"), st.get("dv_c") or [_ch("Console UART", 0.0, "crc err")]
        chs, pri = [], None
        for ch in bus_channels or []:
            if not ch.get("enabled", True):
                continue
            ps = str(ch.get("address") or "").split(":")
            if len(ps) < 3 or ps[0] != "LOOP":
                continue
            off, ft = int(ps[1]), ps[2].lower()
            if ft == "u8" and off < 97:
                rv = pkt[off]
                if rv == 0xFF:
                    continue
            elif ft in ("u16", "i16") and off + 1 < 97:
                rv = pkt[off] | (pkt[off + 1] << 8)
                if rv in (0xFFFF, 0x7FFF):
                    continue
                if ft == "i16" and rv >= 32768:
                    rv -= 65536
            else:
                continue
            v = round(float(rv) * float(ch.get("scale", 1.0)) + float(ch.get("offset", 0.0)), 2)
            if pri is None:
                pri = v
            chs.append(_ch(ch.get("label") or ps[1], v, ch.get("unit") or ""))
        st["dv_next"] = None
        if chs:
            st["dv_v"], st["dv_c"] = pri, chs
        return pri, chs
    except Exception:
        st["dv_next"] = time.ticks_add(now, 4000)
        return st.get("dv_v"), st.get("dv_c") or []


# ===DRV:davis_iss===
def _iss_crc(data):
    c = 0
    for b in data:
        c ^= (b << 8)
        for _ in range(8):
            c = (((c << 1) ^ 0x1021) & 0xFFFF) if (c & 0x8000) else ((c << 1) & 0xFFFF)
    return c


def read_davis_cabled_iss(uart, de_pin, st, bus_channels):
    if de_pin is not None:
        de_pin.value(0)
    buf = st.setdefault("iss_buf", bytearray())
    iss = st.setdefault("iss", {})
    try:
        while uart.any():
            c = uart.read()
            if c:
                buf.extend(c)
                if len(buf) > 128:
                    del buf[: len(buf) - 64]
    except Exception:
        pass
    i = 0
    while i + 8 <= len(buf):
        fr = bytes(buf[i : i + 8])
        if _iss_crc(fr) == 0 and (fr[0] & 0x0F) <= 7:
            iss["ISS:wind_spd"] = float(fr[1])
            iss["ISS:wind_dir"] = round(fr[2] * 360.0 / 255.0, 1)
            sid = fr[0] & 0xF0
            if sid == 0x80 and fr[3] != 0xFF:
                tr = (fr[3] << 8) | fr[4]
                iss["ISS:0x80"] = float(tr - 65536 if tr >= 32768 else tr)
            elif sid == 0xA0 and fr[4] != 0xFF:
                iss["ISS:0xA0"] = float(((fr[4] >> 4) << 8) | fr[3]) / 10.0
            elif sid == 0xE0 and fr[3] != 0xFF:
                iss["ISS:0xE0"] = float(fr[3] & 0x7F)
            elif sid == 0x40 and fr[3] != 0xFF:
                iss["ISS:0x40"] = float(((fr[3] << 2) | (fr[4] >> 6))) / 5.0
            elif sid == 0x60 and fr[3] != 0xFF:
                iss["ISS:0x60"] = float(((fr[3] << 2) | (fr[4] >> 6)) * 1.757936)
            i += 8
        else:
            i += 1
    if i > 0:
        del buf[:i]
    chs, pri = [], None
    for ch in bus_channels or []:
        if not ch.get("enabled", True):
            continue
        addr = str(ch.get("address") or "")
        if addr in iss:
            v = round(float(iss[addr]) * float(ch.get("scale", 1.0)) + float(ch.get("offset", 0.0)), 2)
            if pri is None:
                pri = v
            chs.append(_ch(ch.get("label") or addr, v, ch.get("unit") or ""))
    return pri, chs


# ===DRV:tools===
def scan_i2c_bus(sda_gpio, scl_gpio):
    return make_i2c(sda_gpio, scl_gpio).scan()


def probe_i2c_wiring(i2c, st):
    a = st.get("addr")
    if a is not None:
        try:
            i2c.writeto(a, b"")
            return 1.0, [_ch("I2C ACK", float(a), hex(a))]
        except OSError:
            _mark_lost(st)
            return 0.0, [_ch("I2C ACK", 0.0, "missing")]
    now = time.ticks_ms()
    nxt = st.get("next_probe_ms")
    if nxt is not None and time.ticks_diff(now, nxt) < 0:
        return None, []
    st["next_probe_ms"] = time.ticks_add(now, 5000)
    a = _probe_addrs(i2c, (0x10, 0x18, 0x19, 0x1D, 0x1E, 0x20, 0x23, 0x27, 0x28, 0x29, 0x33, 0x38, 0x39, 0x3C, 0x3D, 0x40, 0x44, 0x48, 0x49, 0x4A, 0x52, 0x53, 0x57, 0x58, 0x5A, 0x60, 0x62, 0x68, 0x69, 0x6A, 0x70, 0x76, 0x77))
    if a is not None:
        st["addr"] = a
        return 1.0, [_ch("I2C ACK", float(a), hex(a))]
    return 0.0, [_ch("I2C ACK", 0.0, "not found")]


def run_pin_test(gpio, mode, val=None, dur_ms=500):
    g = int(gpio)
    if mode in ("high", "low"):
        machine.Pin(g, machine.Pin.OUT).value(1 if mode == "high" else 0)
        return 1.0 if mode == "high" else 0.0
    if mode == "pulse":
        p = machine.Pin(g, machine.Pin.OUT)
        p.value(1)
        time.sleep_ms(min(3000, max(50, int(dur_ms or 500))))
        p.value(0)
        return 0.0
    if mode == "pwm":
        pwm = machine.PWM(machine.Pin(g))
        pwm.freq(1000)
        pct = max(0.0, min(100.0, float(val if val is not None else 50.0)))
        pwm.duty_u16(int(pct / 100.0 * 65535))
        return pct
    if mode == "read":
        if g in (26, 27, 28):
            return round((machine.ADC(machine.Pin(g)).read_u16() / 65535.0) * 3.3, 4)
        return float(machine.Pin(g, machine.Pin.IN, machine.Pin.PULL_UP).value())
    raise ValueError("Bad mode: " + str(mode))


# ===DRV:hs_util===
def _parse_hs_bytes(s):
    if not s:
        return b""
    st = str(s).strip()
    if st.lower().startswith("hex:"):
        return bytes(int(t, 16) & 0xFF for t in st[4:].replace(",", " ").split() if t)
    toks = st.replace(",", " ").split()
    if toks and all(t.lower().startswith("0x") for t in toks):
        return bytes(int(t, 16) & 0xFF for t in toks)
    out = bytearray()
    i, n = 0, len(s)
    esc = {"n": 10, "r": 13, "t": 9, "0": 0, "\\": 92}
    while i < n:
        c = s[i]
        if c == "\\" and i + 1 < n:
            nx = s[i + 1]
            if nx in esc:
                out.append(esc[nx]); i += 2
            elif nx == "x" and i + 3 < n:
                try:
                    out.append(int(s[i + 2 : i + 4], 16) & 0xFF); i += 4
                except Exception:
                    out.append(ord(c)); i += 1
            else:
                out.extend(nx.encode("utf-8")); i += 2
        else:
            out.extend(c.encode("utf-8")); i += 1
    return bytes(out)


def _hs_hex(b):
    return " ".join("{:02X}".format(x) for x in b[:64]) if b else ""


def _hs_asc(b):
    if not b:
        return ""
    m = {13: "\\r", 10: "\\n", 9: "\\t"}
    return "".join(m[x] if x in m else (chr(x) if 32 <= x <= 126 else "\\x{:02X}".format(x)) for x in b[:64])


def _hs_sleep(ms, feed):
    rem = max(0, int(ms))
    while rem > 0:
        sl = 50 if rem > 50 else rem
        time.sleep_ms(sl)
        rem -= sl
        if feed:
            feed()


def _hs_adc_v(h):
    if hasattr(h, "read_uv"):
        try:
            return h.read_uv() / 1000000.0
        except Exception:
            pass
    if hasattr(h, "read_u16"):
        return (h.read_u16() / 65535.0) * 3.3
    return (h.read() / 1023.0) * 3.3 if hasattr(h, "read") else 0.0


def _hs_pull(name):
    if name == "pull_up":
        return machine.Pin.PULL_UP
    if name == "pull_down":
        return getattr(machine.Pin, "PULL_DOWN", None)
    return None


def _hs_match(rx, exp, mask):
    if not exp:
        return len(rx) > 0
    if mask:
        if len(rx) < len(exp):
            return False
        ml = len(mask)
        return all((rx[i] & mask[i % ml]) == (exp[i] & mask[i % ml]) for i in range(len(exp)))
    return exp in rx


def _match_hs_edge(fired, trole, edge, hs=None):
    if edge in ("high", "low"):
        tgt = 1 if edge == "high" else 0
        if not hs:
            return False
        if trole:
            p = hs.get(trole)
            return p is not None and hasattr(p, "value") and p.value() == tgt
        return any(hasattr(p, "value") and p.value() == tgt for p in hs.values())
    if fired is None:
        return True
    items = [(trole, fired[trole])] if (trole and trole in fired) else ([] if trole else list(fired.items()))
    for _, (pv, cv) in items:
        if (edge == "rising" and pv == 0 and cv == 1) or (edge == "falling" and pv == 1 and cv == 0) or (edge == "any" and pv != cv):
            return True
    return False


def _hs_cond_ok(st, prev_ok, hs):
    c = (st.get("condition") or "always").lower()
    if c in ("", "always"):
        return True
    if c == "if_prev_ok":
        return bool(prev_ok)
    if c == "if_prev_failed":
        return not bool(prev_ok)
    p = hs.get(st.get("condition_pin_role") or st.get("pin_role") or "")
    if p is None:
        return False
    if c == "if_pin_high":
        return hasattr(p, "value") and p.value() == 1
    if c == "if_pin_low":
        return hasattr(p, "value") and p.value() == 0
    thr = float(st.get("condition_threshold") or 0.0)
    return (_hs_adc_v(p) >= thr) if c == "if_adc_above" else (_hs_adc_v(p) <= thr if c == "if_adc_below" else True)


# ===DRV:hs_uart===
def _hs_crc(data, mode):
    if not mode or mode == "none" or not data:
        return data
    if mode == "xor8":
        v = 0
        for x in data:
            v ^= x
        return data + bytes([v & 0xFF])
    if mode == "sum8":
        return data + bytes([sum(data) & 0xFF])
    if mode == "modbus_crc16":
        c = 0xFFFF
        for x in data:
            c ^= x
            for _ in range(8):
                c = ((c >> 1) ^ 0xA001) if (c & 1) else (c >> 1)
        return data + bytes([c & 0xFF, (c >> 8) & 0xFF])
    if mode == "ccitt_crc16":
        c = 0xFFFF
        for x in data:
            c ^= x << 8
            for _ in range(8):
                c = (((c << 1) ^ 0x1021) & 0xFFFF) if (c & 0x8000) else ((c << 1) & 0xFFFF)
        return data + bytes([(c >> 8) & 0xFF, c & 0xFF])
    return data


def _exec_hs_uart(act, st, hs, uart, feed, ctx, dur):
    if uart is None:
        return False, "error", "no UART bound", b""
    ser = ctx.get("serial") or {}
    if act == "uart_flush":
        fl = 0
        while uart.any():
            c = uart.read()
            fl += len(c) if c else 0
        return True, "ok", "flushed {}B".format(fl), b""
    if act == "uart_send":
        data = _hs_crc(_parse_hs_bytes(st.get("payload")), st.get("append_crc"))
        rts_p = hs.get(ser.get("rts_pin_role") or "")
        rts_a = 0 if ser.get("rts_active_low", True) else 1
        cts_p = hs.get(ser.get("cts_pin_role") or "")
        cts_a = 0 if ser.get("cts_active_low", True) else 1
        de_p = hs.get(ser.get("de_re_pin_role") or "") or ctx.get("de_pin")
        tus = min(5000, max(20, int(ser.get("de_re_turnaround_us") or 120)))
        if rts_p is not None and hasattr(rts_p, "value"):
            rts_p.value(rts_a)
        if cts_p is not None and hasattr(cts_p, "value"):
            t0 = time.ticks_ms()
            while time.ticks_diff(time.ticks_ms(), t0) < min(dur, 500):
                if cts_p.value() == cts_a:
                    break
                if feed: feed()
                time.sleep_ms(3)
            else:
                if rts_p is not None and hasattr(rts_p, "value"): rts_p.value(1 - rts_a)
                return False, "timeout", "CTS not ready", b""
        if data:
            if de_p is not None and hasattr(de_p, "value"):
                de_p.value(1); time.sleep_us(tus)
            uart.write(data)
            if de_p is not None and hasattr(de_p, "value"):
                baud = int(ser.get("baud_rate") or ctx.get("baud") or 9600)
                _hs_sleep(max(2, int((len(data) * 11000 / max(300, baud)) + 2)), feed)
                time.sleep_us(tus); de_p.value(0)
        if rts_p is not None and hasattr(rts_p, "value"):
            rts_p.value(1 - rts_a)
        return True, "ok", "TX {}B".format(len(data)), b""
    if act == "uart_expect":
        exp, mask = _parse_hs_bytes(st.get("payload")), _parse_hs_bytes(st.get("bus_mask"))
        buf, t0 = bytearray(), time.ticks_ms()
        while time.ticks_diff(time.ticks_ms(), t0) < dur:
            if uart.any():
                c = uart.read()
                if c:
                    buf.extend(c)
                    if _hs_match(buf, exp, mask):
                        return True, "ok", "RX {}B matched".format(len(buf)), bytes(buf)
            if feed: feed()
            time.sleep_ms(4)
        return False, "timeout", "RX {}B (no match)".format(len(buf)), bytes(buf)
    if act == "uart_break":
        if not hasattr(uart, "sendbreak"):
            return False, "error", "UART break unavailable", b""
        uart.sendbreak()
        if dur > 2: _hs_sleep(min(dur, 500), feed)
        return True, "ok", "UART break", b""
    return False, "error", "unknown uart action: " + act, b""


# ===DRV:hs_bus===
def _hs_spi_xfer(spi, cs_p, tx, read_n, mode):
    sck, mosi, miso = spi.get("sck"), spi.get("mosi"), spi.get("miso")
    if sck is None:
        return None, "missing spi_sck"
    cpol, cpha = (1 if (mode & 2) else 0), (1 if (mode & 1) else 0)
    n = max(len(tx), read_n)
    rx = bytearray(n)
    sck.value(cpol)
    if cs_p is not None and hasattr(cs_p, "value"):
        cs_p.value(0); time.sleep_us(2)
    for i in range(n):
        tb, rb = (tx[i] if i < len(tx) else 0), 0
        for bit in range(7, -1, -1):
            if not cpha:
                if mosi is not None: mosi.value((tb >> bit) & 1)
                time.sleep_us(2); sck.value(1 - cpol)
                if miso is not None: rb = (rb << 1) | (miso.value() & 1)
                time.sleep_us(2); sck.value(cpol)
            else:
                sck.value(1 - cpol)
                if mosi is not None: mosi.value((tb >> bit) & 1)
                time.sleep_us(2); sck.value(cpol)
                if miso is not None: rb = (rb << 1) | (miso.value() & 1)
                time.sleep_us(2)
        rx[i] = rb
    if cs_p is not None and hasattr(cs_p, "value"):
        time.sleep_us(2); cs_p.value(1)
    return bytes(rx), None


def _exec_hs_bus(act, st, ctx, p):
    if act in ("i2c_write", "i2c_read_expect"):
        i2c = ctx.get("i2c")
        if i2c is None:
            return False, "error", "no I2C bound", b""
        try:
            addr = int(str(st.get("bus_addr") or "0"), 0) & 0x7F
            rs = (st.get("bus_reg") or "").strip()
            reg = (int(rs, 0) & 0xFF) if rs else None
            if act == "i2c_write":
                data = _parse_hs_bytes(st.get("payload"))
                if reg is not None:
                    i2c.writeto_mem(addr, reg, data) if data else i2c.writeto(addr, bytes([reg]))
                else:
                    i2c.writeto(addr, data)
                return True, "ok", "I2C W 0x{:02X} ({}B)".format(addr, len(data)), b""
            exp, mask = _parse_hs_bytes(st.get("payload")), _parse_hs_bytes(st.get("bus_mask"))
            n = max(1, min(64, int(st.get("read_len") or len(exp) or 1)))
            rx = i2c.readfrom_mem(addr, reg, n) if reg is not None else i2c.readfrom(addr, n)
            ok = _hs_match(rx, exp, mask)
            return ok, ("ok" if ok else "failed"), "I2C R 0x{:02X} ({}B)".format(addr, len(rx)), bytes(rx)
        except Exception as e:
            return False, "error", str(e), b""
    if act == "spi_transfer":
        spi = ctx.get("spi")
        if not spi:
            return False, "error", "no SPI pins bound", b""
        tx, exp, mask = _parse_hs_bytes(st.get("payload")), _parse_hs_bytes(st.get("expect_payload")), _parse_hs_bytes(st.get("bus_mask"))
        n = max(len(tx), min(64, int(st.get("read_len") or len(exp) or len(tx) or 1)))
        try: mode = int(str(st.get("bus_addr") or "0"), 0) & 3
        except Exception: mode = 0
        rx, err = _hs_spi_xfer(spi, p if p is not None else spi.get("cs"), tx, n, mode)
        if err: return False, "error", err, b""
        ok = True if not exp else _hs_match(rx, exp, mask)
        return ok, ("ok" if ok else "failed"), "SPI {}B".format(len(rx)), rx
    return False, "error", "unknown bus action: " + act, b""


# ===DRV:hs_pin===
def _exec_hs_pin(act, st, feed, dur, dur_us, p, role):
    if act in ("pin_high", "pin_low", "pin_toggle"):
        if p is None or not hasattr(p, "value"):
            return False, "error", "unbound pin: " + role, b""
        nv = (0 if p.value() else 1) if act == "pin_toggle" else (1 if act == "pin_high" else 0)
        try: p.init(machine.Pin.OUT)
        except Exception: pass
        p.value(nv)
        return True, "ok", role + ("=HIGH" if nv else "=LOW"), b""
    if act == "pin_high_z":
        if p is None or not hasattr(p, "init"):
            return False, "error", "unbound pin: " + role, b""
        p.init(machine.Pin.IN, _hs_pull(st.get("pin_pull") or "none"))
        return True, "ok", role + "=HiZ", b""
    if act == "pin_open_drain_low":
        if p is None or not hasattr(p, "init"):
            return False, "error", "unbound pin: " + role, b""
        p.init(getattr(machine.Pin, "OPEN_DRAIN", machine.Pin.OUT))
        p.value(0)
        return True, "ok", role + "=OD_LOW", b""
    if act in ("pin_pulse_high", "pin_pulse_low"):
        if p is None or not hasattr(p, "value"):
            return False, "error", "unbound pin: " + role, b""
        hi = 1 if act == "pin_pulse_high" else 0
        try: p.init(machine.Pin.OUT)
        except Exception: pass
        p.value(hi)
        time.sleep_us(min(50000, dur_us)) if dur_us > 0 else _hs_sleep(dur, feed)
        p.value(0 if hi else 1)
        return True, "ok", "pulsed " + role, b""
    if act == "pin_clock_pulses":
        if p is None or not hasattr(p, "value"):
            return False, "error", "unbound pin: " + role, b""
        cnt = min(256, max(1, int(st.get("repeat_count") or 8)))
        hp = min(50000, max(2, dur_us if dur_us > 0 else dur * 1000))
        try: p.init(machine.Pin.OUT)
        except Exception: pass
        for k in range(cnt):
            p.value(1); (_hs_sleep(hp // 1000, feed) if hp > 2000 else time.sleep_us(hp))
            p.value(0); (_hs_sleep(hp // 1000, feed) if hp > 2000 else time.sleep_us(hp))
            if feed and (k & 7) == 7: feed()
        return True, "ok", "{}x clk".format(cnt), b""
    if act in ("wait_pin_high", "wait_pin_low"):
        if p is None or not hasattr(p, "value"):
            return False, "error", "unbound pin: " + role, b""
        tgt, t0 = (1 if act == "wait_pin_high" else 0), time.ticks_ms()
        while time.ticks_diff(time.ticks_ms(), t0) < dur:
            if p.value() == tgt:
                return True, "ok", role + ("==HIGH" if tgt else "==LOW"), b""
            if feed: feed()
            time.sleep_ms(3)
        return False, "timeout", "timeout " + role, b""
    if act in ("wait_adc_above", "wait_adc_below"):
        if p is None:
            return False, "error", "unbound adc: " + role, b""
        thr, t0, lv = float(st.get("condition_threshold") or 0.0), time.ticks_ms(), 0.0
        while time.ticks_diff(time.ticks_ms(), t0) < dur:
            lv = _hs_adc_v(p)
            if (act == "wait_adc_above" and lv >= thr) or (act == "wait_adc_below" and lv <= thr):
                return True, "ok", "ADC={:.3f}V".format(lv), b""
            if feed: feed()
            time.sleep_ms(5)
        return False, "timeout", "ADC={:.3f}V".format(lv), b""
    if act == "delay_ms":
        _hs_sleep(dur, feed)
        return True, "ok", "{}ms".format(dur), b""
    if act == "delay_us":
        us = min(50000, max(1, dur_us if dur_us > 0 else dur))
        time.sleep_us(us)
        return True, "ok", "{}us".format(us), b""
    return False, "error", "unknown action: " + act, b""


# ===DRV:handshake===
def run_handshake_steps(steps, trigger, hs, uart=None, feed=None, fired_pins=None, ctx=None):
    ctx = ctx or {}
    trace, grp_f = bool(ctx.get("trace")), ctx.get("group")
    st_s = ctx.get("state")
    if st_s is None: st_s = {}
    db_m, per_m = st_s.setdefault("hs_db", {}), st_s.setdefault("hs_per", {})
    rx_b, now = ctx.get("uart_rx"), time.ticks_ms()
    t_start, sel = now, []
    for idx, st in enumerate(steps or []):
        if st.get("enabled") is False: continue
        if grp_f and (st.get("group") or "") != grp_f: continue
        tr = st.get("trigger") or "on_init"
        if trigger != "all" and tr != trigger: continue
        sid = st.get("id") or str(idx)
        if trigger == "on_pin_trigger" and not trace:
            ed = (st.get("trigger_edge") or "rising").lower()
            if not _match_hs_edge(fired_pins, st.get("trigger_pin_role"), ed, hs): continue
            db = int(st.get("debounce_ms") or (250 if ed in ("high", "low") else 0))
            if db > 0 and sid in db_m and time.ticks_diff(now, db_m[sid]) < db: continue
            db_m[sid] = now
        elif trigger == "on_uart_rx" and not trace:
            pat = _parse_hs_bytes(st.get("trigger_payload"))
            if rx_b is None or (pat and pat not in rx_b) or (not pat and not rx_b): continue
            db = int(st.get("debounce_ms") or 0)
            if db > 0 and sid in db_m and time.ticks_diff(now, db_m[sid]) < db: continue
            db_m[sid] = now
        elif trigger == "periodic" and not trace:
            iv = max(200, int(st.get("interval_ms") or 5000))
            if sid in per_m and time.ticks_diff(now, per_m[sid]) < iv: continue
            per_m[sid] = now
        sel.append((idx, st))

    res, i, prev_ok, all_ok, aborted, skip_poll, g_tries, budget = [], 0, True, True, False, False, {}, 64
    uart_fn, bus_fn, pin_fn = ctx.get("uart_fn"), ctx.get("bus_fn"), ctx.get("pin_fn")
    while i < len(sel) and budget > 0:
        oi, st = sel[i]
        sid, act = st.get("id") or str(oi), st.get("action") or ""
        if feed: feed()
        if not _hs_cond_ok(st, prev_ok, hs):
            if trace: res.append({"step_id": sid, "index": oi, "action": act, "status": "skipped", "duration_ms": 0, "attempts": 0, "detail": "condition false"})
            i += 1; continue
        on_fail = (st.get("on_fail") or "continue").lower()
        retries = min(10, max(0, int(st.get("retry_count") or 0)))
        rdelay = min(5000, max(0, int(st.get("retry_delay_ms") or 50)))
        max_att = 1 if on_fail == "retry_group" else (retries + 1)
        role = st.get("pin_role") or ""
        p = hs.get(role) if role else None
        dur = min(10000, max(1, int(st.get("duration_ms") or 50)))
        dur_us = int(st.get("duration_us") or 0)
        st_t0, ok, status, detail, rx, att = time.ticks_ms(), False, "error", "", b"", 0
        while att < max_att and budget > 0:
            att += 1; budget -= 1
            if act.startswith("uart_"):
                ok, status, detail, rx = uart_fn(act, st, hs, uart, feed, ctx, dur) if uart_fn else (False, "error", "hs_uart unavailable", b"")
            elif act.startswith("i2c_") or act == "spi_transfer":
                ok, status, detail, rx = bus_fn(act, st, ctx, p) if bus_fn else (False, "error", "hs_bus unavailable", b"")
            else:
                ok, status, detail, rx = pin_fn(act, st, feed, dur, dur_us, p, role) if pin_fn else (False, "error", "hs_pin unavailable", b"")
            if ok or att >= max_att or budget <= 0: break
            _hs_sleep(rdelay, feed)
        el = max(0, time.ticks_diff(time.ticks_ms(), st_t0))
        if trace:
            ent = {"step_id": sid, "index": oi, "action": act, "status": status, "duration_ms": el, "attempts": att, "detail": detail}
            if rx: ent["rx_hex"], ent["rx_ascii"] = _hs_hex(rx), _hs_asc(rx)
            res.append(ent)
        prev_ok = ok
        if not ok:
            if on_fail == "retry_group":
                used = g_tries.get(i, 0)
                if used < retries and budget > 0:
                    g_tries[i] = used + 1
                    gn = st.get("group") or ""
                    gs = 0
                    for j in range(i, -1, -1):
                        if (sel[j][1].get("group") or "") != gn: gs = j + 1; break
                    _hs_sleep(rdelay, feed); prev_ok = True; i = gs; continue
                all_ok, aborted = False, True
                if trigger == "before_poll": skip_poll = True
                break
            all_ok = False
            if on_fail == "abort": aborted = True; break
            if on_fail == "skip_poll": aborted = True; skip_poll = True; break
        i += 1
        if feed: feed()
    return {"ok": all_ok and not aborted, "aborted": aborted, "skip_poll": skip_poll, "total_ms": max(0, time.ticks_diff(time.ticks_ms(), t_start)), "steps": res}


# ===DRV:hs_spi_irq===
def _spi_slave_service_py(cfg, rmeta, rblob, stats):
    m = machine.mem32
    sio_a = 0xD0000004
    sb, rb, rbit = cfg[0], cfg[1], cfg[2]
    cm, ce, nr, msp = cfg[5], cfg[6], cfg[7], cfg[8]
    if (m[sio_a] & cm) != ce:
        return
    st = dum = fl = off = bl = txp = rxc = sp = 0
    for k in range(6, 14):
        stats[k] = 0
    while (m[sio_a] & cm) == ce and sp < msp:
        if m[sb + 0x0C] & 4:
            b = m[sb + 0x08] & 0xFF
            sp = 0
            if rxc < 32:
                stats[6 + (rxc >> 2)] |= b << ((rxc & 3) * 8)
            rxc += 1
            if st == 0:
                stats[4] = b
                mi = -1
                for r in range(nr):
                    if rmeta[r * 5] == b:
                        mi = r; break
                if mi >= 0:
                    stats[1] += 1
                    p = mi * 5
                    dum, fl, off, bl = rmeta[p + 1], rmeta[p + 2], rmeta[p + 3], rmeta[p + 4]
                    txp, st = 0, 1
                else:
                    stats[2] += 1; st = 2
            if st == 1:
                if txp < dum:
                    if m[sb + 0x0C] & 2:
                        m[sb + 0x08] = fl; stats[3] += 1
                    txp += 1
                elif txp < dum + bl:
                    if m[sb + 0x0C] & 2:
                        m[sb + 0x08] = rblob[off + (txp - dum)]; stats[3] += 1
                    txp += 1
                else:
                    st = 2
        else:
            sp += 1
    stats[0] += 1; stats[5] = rxc
    if cfg[9]:
        m[rb + 0x2000] = rbit
        m[rb + 0x3000] = rbit
        while (m[rb + 0x08] & rbit) == 0:
            pass
        m[sb] = cfg[3]; m[sb + 0x10] = cfg[4]; m[sb + 0x04] = 0x06


def _mk_viper_spi_svc():
    try:
        import micropython
        @micropython.viper
        def _svc(cfg: ptr32, rmeta: ptr16, rblob: ptr8, stats: ptr32):
            sio = ptr32(0xD0000004)
            spi = ptr32(cfg[0])
            cm = uint(cfg[5]); ce = uint(cfg[6])
            if (sio[0] & cm) != ce:
                return
            nr = int(cfg[7]); msp = int(cfg[8])
            st = 0; dum = 0; fl = 0; off = 0; bl = 0; txp = 0; rxc = 0; sp = 0
            k = 6
            while k < 14:
                stats[k] = 0; k += 1
            while (sio[0] & cm) == ce and sp < msp:
                if spi[3] & 4:
                    b = int(spi[2] & 0xFF)
                    sp = 0
                    if rxc < 32:
                        wi = 6 + (rxc >> 2)
                        stats[wi] = stats[wi] | uint(b << ((rxc & 3) * 8))
                    rxc += 1
                    if st == 0:
                        stats[4] = uint(b)
                        mi = -1; r = 0
                        while r < nr:
                            if int(rmeta[r * 5]) == b:
                                mi = r; break
                            r += 1
                        if mi >= 0:
                            stats[1] = stats[1] + 1
                            p = mi * 5
                            dum = int(rmeta[p + 1]); fl = int(rmeta[p + 2])
                            off = int(rmeta[p + 3]); bl = int(rmeta[p + 4])
                            txp = 0; st = 1
                        else:
                            stats[2] = stats[2] + 1; st = 2
                    if st == 1:
                        if txp < dum:
                            if spi[3] & 2:
                                spi[2] = uint(fl); stats[3] = stats[3] + 1
                            txp += 1
                        elif txp < dum + bl:
                            if spi[3] & 2:
                                spi[2] = uint(rblob[off + (txp - dum)]); stats[3] = stats[3] + 1
                            txp += 1
                        else:
                            st = 2
                else:
                    sp += 1
            stats[0] = stats[0] + 1; stats[5] = uint(rxc)
            if cfg[9] != 0:
                rb = uint(cfg[1]); rbit = uint(cfg[2])
                ptr32(rb + 0x2000)[0] = rbit
                ptr32(rb + 0x3000)[0] = rbit
                rdone = ptr32(rb + 0x08)
                while (rdone[0] & rbit) == 0:
                    pass
                spi[0] = cfg[3]; spi[4] = cfg[4]; spi[1] = 0x06
        return _svc
    except Exception:
        return _spi_slave_service_py


# ===DRV:hs_spi_gen===
def _parse_spi_hex(s):
    if not s:
        return b""
    st = str(s).strip()
    if st.lower().startswith("hex:"):
        st = st[4:]
    for ch in ("{", "}", "[", "]", ";", "\n", "\r", "\t", ","):
        st = st.replace(ch, " ")
    out = bytearray()
    for t in st.split():
        tl = t.lower()
        if tl.startswith("0x"):
            out.append(int(tl, 16) & 0xFF)
        elif len(tl) <= 2:
            out.append(int(tl, 16) & 0xFF)
        else:
            for k in range(0, len(tl), 2):
                out.append(int(tl[k : k + 2], 16) & 0xFF)
    return bytes(out)


def _build_lut_resp(r, rng_box=None, mix_override=None):
    tlen = min(1024, max(1, int(r.get("total_length") or 128)))
    buf = bytearray(tlen)
    if rng_box is not None and rng_box[0]:
        rng = rng_box[0]
    else:
        try:
            seed = int(str(r.get("rng_seed_hex") or "0xA53C91E7").strip(), 0) & 0xFFFFFFFF
        except Exception:
            seed = 0xA53C91E7
        mix = bool(r.get("rng_mix_time", True)) if mix_override is None else bool(mix_override)
        if mix:
            t_us = time.ticks_us() if hasattr(time, "ticks_us") else int(time.time() * 1000000)
            seed = (seed ^ (t_us & 0xFFFFFFFF)) & 0xFFFFFFFF
        rng = seed or 0xA53C91E7
    rs = max(0, min(tlen, int(r.get("random_start") if r.get("random_start") is not None else 64)))
    re = max(rs, min(tlen, int(r.get("random_end") if r.get("random_end") is not None else tlen)))
    for i in range(rs, re):
        rng = (rng ^ ((rng << 13) & 0xFFFFFFFF)) & 0xFFFFFFFF
        rng = (rng ^ (rng >> 17)) & 0xFFFFFFFF
        rng = (rng ^ ((rng << 5) & 0xFFFFFFFF)) & 0xFFFFFFFF
        buf[i] = rng & 0xFF
    if rng_box is not None:
        rng_box[0] = rng or 0xA53C91E7
    lut = _parse_spi_hex(r.get("lut_hex"))
    if lut:
        ll = len(lut)
        cs = max(0, min(tlen, int(r.get("calc_start") if r.get("calc_start") is not None else 3)))
        ce = max(cs, min(tlen, int(r.get("calc_end") if r.get("calc_end") is not None else rs)))
        soff = int(r.get("calc_source_offset") if r.get("calc_source_offset") is not None else 64)
        op = (r.get("calc_index_op") or "add_i").lower()
        for i in range(cs, ce):
            si = i + soff
            sv = buf[si] if 0 <= si < tlen else 0
            if op == "xor_i":
                idx = (sv ^ i) & 0xFF
            elif op == "sub_i":
                idx = (sv - i) & 0xFF
            elif op == "direct":
                idx = sv & 0xFF
            else:
                idx = (sv + i) & 0xFF
            buf[i] = lut[idx % ll]
    hdr = _parse_spi_hex(r.get("header_hex"))
    hoff = max(0, min(tlen, int(r.get("header_offset") or 0)))
    for k, hb in enumerate(hdr):
        if hoff + k < tlen:
            buf[hoff + k] = hb
    return bytes(buf)


def refresh_spi_slave(handle):
    if not handle or not handle.get("ok") or not handle.get("regen"):
        return
    txns = int(handle["stats"][0])
    if txns == handle.get("last_txn", 0):
        return
    handle["last_txn"] = txns
    blob = handle["rblob"]
    for off, blen, r, rbox in handle["regen"]:
        nb = _build_lut_resp(r, rbox)
        for k in range(min(blen, len(nb))):
            blob[off + k] = nb[k]


def read_spi_slave_status(handle):
    if not handle:
        return {"ok": False, "error": "SPI slave not armed"}
    if not handle.get("ok"):
        return handle
    st = handle["stats"]
    rxc = int(st[5])
    rx = bytearray()
    for i in range(min(32, rxc)):
        rx.append((int(st[6 + (i >> 2)]) >> ((i & 3) * 8)) & 0xFF)
    return {
        "ok": True, "spi_id": handle["spi_id"], "mode": handle["mode"], "rules": handle["rules"],
        "transactions": int(st[0]), "matched": int(st[1]), "unmatched": int(st[2]),
        "tx_bytes": int(st[3]), "last_cmd": int(st[4]), "last_rx_len": rxc, "last_rx": bytes(rx),
    }


def stop_rp2_spi_slave(handle):
    if not handle:
        return
    cp = handle.get("cs_pin")
    if cp is not None and hasattr(cp, "irq"):
        try: cp.irq(handler=None)
        except Exception: pass
    so = handle.get("spi_obj")
    if so is not None and hasattr(so, "deinit"):
        try: so.deinit()
        except Exception: pass


# ===DRV:hs_spi_slave===
def start_rp2_spi_slave(pins, slave_cfg):
    import array, os
    if not slave_cfg or not slave_cfg.get("enabled"):
        return None
    pm = {b.get("mode"): int(b["gpio"]) for b in (pins or [])}
    sck, mosi, miso, cs = pm.get("spi_sck"), pm.get("spi_mosi"), pm.get("spi_miso"), pm.get("spi_cs")
    if None in (sck, mosi, miso, cs):
        return {"ok": False, "error": "Bind spi_sck, spi_mosi, spi_miso, and spi_cs pins for SPI Slave mode"}
    s0 = ((0, 4, 16, 20), (1, 5, 17, 21), (2, 6, 18), (3, 7, 19))
    s1 = ((8, 12), (9, 13), (10, 14), (11, 15))
    if sck in s0[2] and mosi in s0[0] and miso in s0[3] and cs in s0[1]:
        sid = 0
    elif sck in s1[2] and mosi in s1[0] and miso in s1[3] and cs in s1[1]:
        sid = 1
    else:
        return {"ok": False, "error": "RP2040/RP2350 SPI{} slave pins invalid (SPI0: MOSI=0/4/16/20 CS=1/5/17/21 SCK=2/6/18 MISO=3/7/19; SPI1: MOSI=8/12 CS=9/13 SCK=10/14 MISO=11/15)".format(0 if sck in s0[2] else 1)}
    mstr = os.uname().machine.lower()
    rp2350 = ("rp2350" in mstr) or ("pico 2" in mstr)
    sbase = (0x40080000 + sid * 0x8000) if rp2350 else (0x4003C000 + sid * 0x4000)
    rbase = 0x40020000 if rp2350 else 0x4000C000
    rbit = 1 << ((18 if rp2350 else 16) + sid)
    iobank = 0x40028000 if rp2350 else 0x40014000

    idle_b = (_parse_spi_hex(slave_cfg.get("idle_byte_hex") or "0x00") or b"\x00")[0]
    mode = int(slave_cfg.get("spi_mode") or 0) & 3
    baud = min(10000000, max(10000, int(slave_cfg.get("spi_baud_hz") or 1000000)))
    fb = machine.SPI.LSB if (slave_cfg.get("bit_order") or "msb").lower() == "lsb" else machine.SPI.MSB
    cs_al = bool(slave_cfg.get("cs_active_low", True))
    rst_fifo = 1 if slave_cfg.get("reset_fifo_on_cs_high", True) else 0
    max_ms = min(500, max(5, int(slave_cfg.get("max_transaction_ms") or 50)))

    rmeta_l, rblob, regen = [], bytearray(), []
    for r in (slave_cfg.get("rules") or []):
        if r.get("enabled") is False: continue
        cb = _parse_spi_hex(r.get("command_hex"))
        if not cb: continue
        if (r.get("response_mode") or "static").lower() == "lut_random":
            rbox = [0]
            rb = _build_lut_resp(r, rbox)
        else:
            rbox = None
            rb = _parse_spi_hex(r.get("response_hex"))
        df = (_parse_spi_hex(r.get("dummy_fill_hex")) or bytes([idle_b]))[0]
        off = len(rblob)
        rblob.extend(rb)
        if rbox is not None and (r.get("rng_regen_policy") or "on_init").lower() == "per_transaction":
            regen.append((off, len(rb), r, rbox))
        rmeta_l.extend((cb[0], min(65535, max(0, int(r.get("dummy_bytes") or 0))), df, off, len(rb)))
    nr = len(rmeta_l) // 5
    rmeta = array.array("H", rmeta_l or [0, 0, 0, 0, 0])
    if not rblob: rblob.append(0)
    stats = array.array("I", [0] * 14)

    # In RP2040/RP2350 slave mode: SPIx TX = Slave MISO, SPIx RX = Slave MOSI
    spi_obj = machine.SPI(sid, baudrate=baud, polarity=(mode >> 1) & 1, phase=mode & 1, bits=8, firstbit=fb, sck=machine.Pin(sck), mosi=machine.Pin(miso), miso=machine.Pin(mosi))
    m = machine.mem32
    m[sbase + 0x04] = 0
    cr0 = m[sbase]
    cpsr = m[sbase + 0x10] or 2
    m[sbase + 0x10] = cpsr
    m[sbase + 0x04] = 0x04
    m[sbase + 0x04] = 0x06
    while m[sbase + 0x0C] & 4:
        _ = m[sbase + 0x08]

    cs_p = machine.Pin(cs, machine.Pin.IN, machine.Pin.PULL_UP if cs_al else getattr(machine.Pin, "PULL_DOWN", None))
    cfg = array.array("I", [sbase, rbase, rbit, cr0, cpsr, 1 << cs, 0 if cs_al else (1 << cs), nr, max_ms * 12000, rst_fifo])
    svc = _mk_viper_spi_svc()

    def _irq(_p):
        svc(cfg, rmeta, rblob, stats)

    trig = machine.Pin.IRQ_FALLING if cs_al else machine.Pin.IRQ_RISING
    try:
        cs_p.irq(trigger=trig, handler=_irq, hard=True)
    except TypeError:
        cs_p.irq(trigger=trig, handler=_irq)
    # Route CSn pad to SPIx peripheral while keeping GPIO input & IRQ active
    ctrl_a = iobank + (cs * 8) + 4
    m[ctrl_a] = (m[ctrl_a] & ~0x1F) | 1
    return {"ok": True, "spi_id": sid, "mode": mode, "rules": nr, "spi_obj": spi_obj, "cs_pin": cs_p, "stats": stats, "rblob": rblob, "regen": regen, "last_txn": 0, "sck": sck, "mosi": mosi, "miso": miso, "cs": cs}

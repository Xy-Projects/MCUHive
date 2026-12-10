# MCUHive MicroPython Driver Suite (0.8.3-mpy) — lazy-loaded after TLS connect
import math
import struct
import time
import machine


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


def scan_i2c_bus(sda_gpio, scl_gpio):
    return make_i2c(sda_gpio, scl_gpio).scan()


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
    gx, gy, gz = round((rx - bx) * 0.00875, 2), round((ry - by) * 0.00875, 2), round((rz - bz) * 0.00875, 2)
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


def read_bh1750(i2c):
    a = _probe_addrs(i2c, (0x23, 0x5C))
    if a is None:
        return None
    i2c.writeto(a, b"\x10")
    time.sleep_ms(125)
    r = i2c.readfrom(a, 2)
    return round(((r[0] << 8) | r[1]) / 1.2, 1)


def read_sht3x(i2c):
    a = _probe_addrs(i2c, (0x44, 0x45))
    if a is None:
        return None, None
    i2c.writeto(a, b"\x2C\x06")
    time.sleep_ms(15)
    d = i2c.readfrom(a, 6)
    return round(-45.0 + 175.0 * (((d[0] << 8) | d[1]) / 65535.0), 2), round(100.0 * (((d[3] << 8) | d[4]) / 65535.0), 1)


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


def read_dht(gpio, is_dht11=False):
    try:
        import dht
    except ImportError:
        return None, None
    p = machine.Pin(int(gpio))
    s = dht.DHT11(p) if is_dht11 else dht.DHT22(p)
    s.measure()
    return round(float(s.temperature()), 2), round(float(s.humidity()), 1)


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


def read_4_20ma_loop(adc, r_shunt=150.0):
    tot = 0
    for _ in range(16):
        tot += adc.read_u16()
        time.sleep_us(250)
    v = ((tot / 16.0) / 65535.0) * 3.3
    ma = round((v / r_shunt) * 1000.0, 3)
    fc, sl = (-1.0, "OPEN WIRE") if ma < 3.2 else ((1.0, "SHORT") if ma > 21.0 else (0.0, "OK"))
    return ma, fc, [_ch("Loop Current", ma, "mA"), _ch("Shunt V", round(v, 4), "V"), _ch("NAMUR Status", fc, sl)]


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


def dispatch_setpoint(ident, cat_id, comp, cid, value, i2c_buses, driver_states):
    i2c = i2c_buses.get(cid)
    if i2c is not None:
        if cat_id == "emc2101_fan":
            set_emc2101_pwm(i2c, value)
            return True
        if cat_id == "sparkfun_qwiic_relay":
            set_qwiic_relay(i2c, value > 0.5)
            return True
        if "mcp4725" in ident:
            return set_mcp4725_dac(i2c, value)
        if "pca9685" in ident:
            return set_pca9685_pwm(i2c, value, driver_states.setdefault(cid, {}))
    if cat_id == "neopixel_ws2812b" or "ws2812" in ident or "neopixel" in ident:
        for b in comp.get("pins", []):
            return set_neopixel_brightness(b["gpio"], value)
    return None


def dispatch_i2c_read(i2c, ident, st, cid, setpoints):
    raw = val = sec = None
    chs = []
    if "l3g4200" in ident or "l3gd20" in ident:
        raw, chs = read_l3g_gyro(i2c, st)
    elif "mpu6050" in ident or "mpu-6050" in ident or "mpu6500" in ident or "mpu9250" in ident:
        raw, chs = read_mpu6050(i2c, st)
    elif "adxl345" in ident:
        raw, chs = read_adxl345(i2c, st)
    elif "lis3dh" in ident:
        raw, chs = read_lis3dh(i2c, st)
    elif "mcp9808" in ident:
        raw = read_mcp9808_c(i2c)
    elif "sht40" in ident or "sht41" in ident or "sht45" in ident:
        raw, sec = read_sht40(i2c)
    elif "sht30" in ident or "sht31" in ident or "sht35" in ident:
        raw, sec = read_sht3x(i2c)
    elif "aht20" in ident or "aht10" in ident or "aht21" in ident:
        raw, sec = read_aht20(i2c)
    elif "bme280" in ident or "bmp280" in ident:
        raw = read_bme280(i2c)
    elif "emc2101" in ident:
        val, sec = setpoints.get(cid, 0.0), read_emc2101_rpm(i2c)
    elif "ina219" in ident:
        raw, sec = read_ina219(i2c)
    elif "ina260" in ident:
        raw, sec = read_ina260(i2c, st)
    elif "ina3221" in ident:
        raw, sec, chs = read_ina3221(i2c, st)
    elif "bh1750" in ident:
        raw = read_bh1750(i2c)
    elif "veml7700" in ident:
        raw = read_veml7700(i2c, st)
    elif "tsl2591" in ident:
        raw, chs = read_tsl2591(i2c, st)
    elif "tcs34725" in ident:
        raw, chs = read_tcs34725(i2c, st)
    elif "ads1115" in ident or "ads1015" in ident:
        raw, chs = read_ads1115(i2c)
    elif "tmp102" in ident or "tmp117" in ident or "lm75" in ident:
        raw = read_tmp102_117_lm75_c(i2c, st, ident)
    elif "htu21" in ident or "si7021" in ident:
        raw, sec = read_htu21_si7021(i2c, st)
    elif "mlx90614" in ident:
        raw, sec = read_mlx90614(i2c, st)
    elif "hmc5883" in ident:
        raw, chs = read_magnetometer(i2c, st, False)
    elif "qmc5883" in ident:
        raw, chs = read_magnetometer(i2c, st, True)
    elif "ds3231" in ident:
        raw = read_ds3231_temp_c(i2c, st)
    elif "mcp4725" in ident or "pca9685" in ident or "qwiic_relay" in ident:
        val = setpoints.get(cid, 0.0)
    else:
        raw, chs = probe_i2c_wiring(i2c, st)
    return raw, val, sec, chs


def dispatch_chip_read(ident, comp, hs, st, pin_states):
    raw = sec = None
    chs = []
    if "dht11" in ident or "dht22" in ident or "am2302" in ident:
        for b in comp.get("pins", []):
            raw, sec = read_dht(b["gpio"], "dht11" in ident)
            if raw is not None:
                pin_states[str(int(b["gpio"]))] = {"mode": "digital_in", "value": raw}
            break
    elif "hx711" in ident:
        dt, sck = hs.get("dt") or hs.get("dout"), hs.get("sck") or hs.get("pd_sck")
        if dt is not None and sck is not None:
            raw = read_hx711(dt, sck)
    elif "max6675" in ident:
        sck, mi, cs = hs.get("sck"), hs.get("miso") or hs.get("so"), hs.get("cs")
        if sck and mi and cs:
            raw = read_max6675_c(sck, mi, cs)
    elif "max31855" in ident:
        sck, mi, cs = hs.get("sck") or hs.get("clk"), hs.get("miso") or hs.get("do") or hs.get("so"), hs.get("cs")
        if sck and mi and cs:
            raw, chs = read_max31855_c(sck, mi, cs)
    elif "max31856" in ident:
        sck, mo, mi, cs = hs.get("sck") or hs.get("clk"), hs.get("mosi") or hs.get("sdi"), hs.get("miso") or hs.get("sdo"), hs.get("cs")
        if sck and mo and mi and cs:
            raw, chs = read_max31856_c(sck, mo, mi, cs, st)
    elif "max31865" in ident or "pt100" in ident or "pt1000" in ident:
        sck, mo, mi, cs = hs.get("sck") or hs.get("clk"), hs.get("mosi") or hs.get("sdi"), hs.get("miso") or hs.get("sdo"), hs.get("cs")
        if sck and mo and mi and cs:
            raw, chs = read_max31865_rtd_c(sck, mo, mi, cs, st, "pt1000" in ident)
    return raw, sec, chs


def dispatch_uart_read(u_obj, de_pin, st, ident):
    if any(k in ident for k in ("modbus", "rs485", "rs-485", "eastron", "sdm", "renogy", "epever", "pylontech", "soil", "7in1", "evcc", "mbmap", "mbdb", "omron", "e5cc", "e5cn")):
        return read_modbus_sensor(u_obj, de_pin, st, ident)
    return read_scpi_ascii(u_obj, st, ident)

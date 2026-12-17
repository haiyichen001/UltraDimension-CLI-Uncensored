"""V3 onion address validation and explicit local Tor transport for static reads."""

import base64
import hashlib
import ipaddress
import os
import re
import socket
from functools import lru_cache

P25519 = (1 << 255) - 19
ORDER = 2**252 + 27742317777372353535851937790883648493
DCONST = -121665 * pow(121666, P25519 - 2, P25519) % P25519  # ed25519 d=-121665/121666
SQ_M1 = pow(2, (P25519 - 1) // 4, P25519)  # true sqrt(-1) mod p (p == 5 mod 8)


class TorError(Exception):
    def __init__(self, stage, message):
        super().__init__(f"[{stage}] {message}")
        self.stage = stage


# Only public service identifiers are processed here. Circuit establishment
# and all private-key operations belong to the configured Tor client.
def _x_for_y(y):
    return (y * y - 1) * pow(DCONST * y * y + 1, P25519 - 2, P25519) % P25519


def _sqrt(a):
    r = pow(a, (P25519 + 3) // 8, P25519)
    if (r * r - a) % P25519 != 0:
        r = r * SQ_M1 % P25519
    return r if r % 2 == 0 else P25519 - r


def _ed_decode(b32):
    if len(b32) != 32:
        raise TorError("ed25519", "bad key length")
    y = int.from_bytes(b32[:31], "little") + ((b32[31] & 0x7F) << 248)
    if y >= P25519:
        raise TorError("ed25519", "coordinate out of range")
    x2 = _x_for_y(y)
    x = _sqrt(x2)
    if x * x % P25519 != x2 or (not x and b32[31] >> 7):
        raise TorError("ed25519", "invalid point")
    if (x & 1) != (b32[31] >> 7):
        x = P25519 - x
    return (x, y)


def _ed_add(p, q):
    x1, y1 = p
    x2, y2 = q
    k = DCONST * x1 * x2 * y1 * y2 % P25519
    # twisted Edwards a=-1: x3=(x1y2+y1x2)/(1+k), y3=(y1y2+x1x2)/(1-k)
    inv = pow((1 + k) % P25519 * ((1 - k) % P25519) % P25519, P25519 - 2, P25519)
    i1 = inv * ((1 - k) % P25519) % P25519
    i2 = inv * ((1 + k) % P25519) % P25519
    return ((x1 * y2 + x2 * y1) % P25519 * i1 % P25519, (y1 * y2 + x1 * x2) % P25519 * i2 % P25519)


def _ed_mul(s, p):
    r, base = (0, 1), p
    while s:
        if s & 1:
            r = _ed_add(r, base)
        base = _ed_add(base, base)
        s >>= 1
    return r


@lru_cache(maxsize=32)
def onion_decode(host):
    """Return the public identity from a complete, canonical v3 service name."""
    if not re.fullmatch(r"[a-z2-7]{56}\.onion", host, re.ASCII | re.I):
        raise TorError("address", "需要完整的 v3 onion 地址")
    raw = base64.b32decode(host[:-6].upper())
    pk, checksum, version = raw[:32], raw[32:34], raw[34:]
    if version != b"\x03" or hashlib.sha3_256(b".onion checksum" + pk + version).digest()[:2] != checksum:
        raise TorError("address", "onion 地址版本或校验和错误")
    point = _ed_decode(pk)
    if point == (0, 1) or _ed_mul(ORDER, point) != (0, 1):
        raise TorError("address", "onion 公钥无效")
    return pk


def onion_encode(pk32):
    if len(pk32) != 32:
        raise TorError("address", "onion 公钥长度应为 32 字节")
    cs = hashlib.sha3_256(b".onion checksum" + pk32 + b"\x03").digest()[:2]
    return base64.b32encode(pk32 + cs + b"\x03").decode().lower() + ".onion"


def connection_pool(url, tls):
    """One pool per hop. Never resolve the destination on the local network."""
    port = os.environ.get("PI_WEB_TOR_PORT", "")
    if not port:
        raise TorError("config", "未启用 Tor。请将 PI_WEB_TOR_PORT 设为本机 Tor 的 SOCKS 端口")
    if not re.fullmatch(r"[1-9][0-9]{0,4}", port) or int(port) > 65535:
        raise TorError("config", "PI_WEB_TOR_PORT 应为 1 到 65535 的整数")
    try:
        from urllib3.contrib.socks import SOCKSProxyManager
    except ImportError as exc:
        raise TorError("config", "网页环境缺少 PySocks，请更新网页环境或运行 ud web install") from exc
    loopback = ipaddress.IPv4Address(socket.INADDR_LOOPBACK)
    manager = SOCKSProxyManager(f"socks5h://{loopback}:{port}", ssl_context=tls)
    return manager.connection_from_url(url)

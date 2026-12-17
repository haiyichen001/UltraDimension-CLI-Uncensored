"""Pin public requests to validated IPs. Keep explicit onion reads on a separate transport."""

import ipaddress
import json
import math
import os
import sqlite3
from contextlib import closing
from hashlib import sha256
import re
import socket
import ssl
import time
import zlib
from dataclasses import dataclass
from urllib.parse import quote, unquote_plus, urljoin, urlsplit, urlunsplit
from urllib.request import getproxies

import certifi
import urllib3
import tor

AGENT = "PiWeb/1.0"
MAX_BYTES = 12 * 1024 * 1024
TLS = ssl.create_default_context(cafile=certifi.where())


def local_proxy(host):
    # Only use an already-configured loopback HTTP tunnel. CONNECT targets
    # the validated IP. Host and TLS hostname still identify the original site.
    if host.endswith(
        (".cn", ".so.com", ".baidu.com", ".qq.com", ".bilibili.com", ".bing.com", ".zhihu.com")
    ):
        return None
    proxy = getproxies().get("https")
    if proxy:
        u = urlsplit(proxy)
        if (
            u.scheme == "http"
            and u.hostname
            and not u.username
            and not u.password
            and not u.query
            and not u.fragment
            and u.path in ("", "/")
            and u.port
        ):
            try:
                if ipaddress.ip_address(u.hostname).is_loopback:
                    return proxy
            except ValueError:
                pass
    return None


class WebError(ValueError):
    pass


class CrawlWait(WebError):
    """The next allowed start is beyond this worker's wait budget."""


class Throttled(WebError):
    def __init__(self, retry="", message="HTTP 429，服务限流"):
        super().__init__(message)
        self.retry = retry


def clean_url(value, *, allow_onion=False):
    value = str(value).strip()
    if (
        not value
        or len(value) > 4096
        or re.search(r"[\x00-\x1f\x7f\\]", value)
        or value.startswith(("/", "?", "#"))
    ):
        raise WebError("需要完整的公开网页地址")
    if "://" not in value:
        value = "https://" + value
    u = urlsplit(value)
    if u.scheme not in ("http", "https") or not u.hostname or "@" in u.netloc:
        raise WebError("仅支持不含登录凭据的 HTTP(S) 网址")
    if u.port is not None and u.port != (443 if u.scheme == "https" else 80):
        raise WebError("仅允许标准 HTTP(S) 端口")
    host = u.hostname.lower().rstrip(".").encode("idna").decode()
    if ":" in host:
        host = "[" + str(ipaddress.IPv6Address(host)) + "]"
    elif allow_onion and host.endswith(".onion"):
        if host != u.hostname.rstrip(".") or not u.netloc.isascii():
            raise WebError("onion 地址仅支持 ASCII 字符")
        try:
            tor.onion_decode(host)
        except tor.TorError as exc:
            raise WebError("无效的 v3 onion 地址，请检查域名和校验和") from exc
    elif not re.fullmatch(r"[a-z0-9_-]+(?:\.[a-z0-9_-]+)+", host) or host.endswith(
        (".internal", ".local", ".localhost", ".home.arpa", ".onion")
    ):
        raise WebError("只接受公网域名或公网地址")
    if re.search(
        r"(?:^|&)(?:api[_-]?key|access_token|token|signature|x-amz-signature|password|secret)=",
        unquote_plus(u.query).replace(";", "&"),
        re.I,
    ):
        raise WebError("链接包含疑似凭据，请改用公开网址")
    return urlunsplit(
        (
            u.scheme,
            host,
            quote(u.path or "/", safe="/:@%+!$&'()*,-.;=_~"),
            quote(u.query, safe="/?:@%+!$&'()*,-.;=_~"),
            "",
        )
    )


def public_ips(host):
    # Treat A and AAAA as separate route sets. Reject the entire affected
    # family on mixed trust. Only validated numeric addresses reach the
    # connection pool, including when using a proxy or following a redirect.
    families = {}
    for family, _, _, _, address in socket.getaddrinfo(host, None, type=socket.SOCK_STREAM):
        families.setdefault(family, []).append(address[0])
    allowed = []
    for family, values in families.items():
        try:
            checked = checked_ips(values)
        except WebError:
            continue
        if family in (socket.AF_INET, socket.AF_INET6):
            allowed.extend(checked)
    if not allowed:
        raise WebError("拒绝访问本机、内网或保留地址" if families else "未解析到公网地址")
    return sorted(allowed, key=lambda address: ":" in address)


def checked_ips(values):
    addresses = []
    for value in values:
        ip = ipaddress.ip_address(value)
        if (
            not ip.is_global
            or ip.is_multicast
            or ip.is_reserved
            or ip.is_loopback
            or ip.is_link_local
            or ip.is_unspecified
            or (ip.version == 6 and (ip.ipv4_mapped or ip.sixtofour or ip.teredo))
        ):
            raise WebError("拒绝访问本机、内网或保留地址")
        if str(ip) not in addresses:
            addresses.append(str(ip))
    if not addresses:
        raise WebError("未解析到公网地址")
    return sorted(addresses, key=lambda a: ":" in a)


def ttl(key, seconds=0, *, reserve=False):
    path = os.environ.get("PI_WEB_STATE")
    if not path:
        return 0
    with closing(sqlite3.connect(path, timeout=5)) as db, db:
        db.execute("CREATE TABLE IF NOT EXISTS delays (k TEXT PRIMARY KEY, until REAL NOT NULL)")
        if reserve:
            # Multiple CLI tool calls may run in independent Python processes.
            db.execute("BEGIN IMMEDIATE")
        now = time.time()
        if reserve:
            previous = db.execute("SELECT until FROM delays WHERE k=?", (key,)).fetchone()
            if previous and previous[0] > now:
                return math.ceil(previous[0] - now)
        if seconds:
            db.execute("DELETE FROM delays WHERE until<=?", (now,))
            db.execute(
                "INSERT INTO delays VALUES (?,?) ON CONFLICT(k) DO UPDATE SET until=max(until,excluded.until)",
                (key, now + seconds),
            )
        if reserve:
            return 0
        result = db.execute("SELECT until FROM delays WHERE k=?", (key,)).fetchone()
        return max(0, math.ceil(result[0] - now)) if result else 0


def proxy_pool(tunnel, host, ip):
    manager = urllib3.ProxyManager(
        tunnel, server_hostname=host, assert_hostname=host, ssl_context=TLS, retries=False,
    )
    return manager.connection_from_host(ip, 443, "https")


def alternate_ips(host, tunnel):
    """One fixed HTTPS resolver, no redirects, only the public hostname leaves the client."""
    resolver = "cloudflare-dns.com"
    pool = proxy_pool(tunnel, resolver, public_ips(resolver)[0])
    try:
        reply = pool.urlopen(
            "GET", "/dns-query?name=" + quote(host, safe="") + "&type=A",
            headers={"Host": resolver, "Accept": "application/dns-json", "User-Agent": AGENT},
            redirect=False, retries=False, preload_content=False, timeout=urllib3.Timeout(connect=3, read=4),
        )
        try:
            if reply.status != 200:
                raise WebError(f"备用 DNS HTTP {reply.status}")
            data = json.loads(limited_body(reply, 65536))
        finally:
            reply.close()
    finally:
        pool.close()
    if not isinstance(data, dict) or data.get("Status") != 0 or data.get("TC"):
        raise WebError("备用 DNS 未返回完整记录")
    questions = data.get("Question")
    if not isinstance(questions, list) or len(questions) != 1 or not isinstance(questions[0], dict) or (
        questions[0].get("type") != 1 or str(questions[0].get("name")).rstrip(".").lower() != host
    ):
        raise WebError("备用 DNS 问题不匹配")
    answers = data.get("Answer")
    if not isinstance(answers, list):
        raise WebError("备用 DNS 无地址")
    return checked_ips(str(a.get("data")) for a in answers if isinstance(a, dict) and a.get("type") in (1, 28))


@dataclass
class Response:
    url: str
    status: int
    headers: dict
    data: bytes


def limited_body(response, limit):
    if int(response.headers.get("Content-Length") or 0) > limit:
        raise WebError("文件超过单次读取上限")
    encoding = response.headers.get("Content-Encoding", "").lower()
    if encoding not in ("", "identity", "gzip", "deflate"):
        raise WebError(f"暂不支持压缩编码 {encoding}")
    inflater = (
        zlib.decompressobj(31 if encoding == "gzip" else 15) if encoding in ("gzip", "deflate") else None
    )
    data = bytearray()
    total = 0
    for piece in response.stream(32768, decode_content=False):
        total += len(piece)
        if inflater:
            piece = inflater.decompress(piece, limit - len(data) + 1)
        data.extend(piece)
        if len(data) > limit or total > limit:
            raise WebError("解压前或解压后超过读取上限")
    if inflater and total and not inflater.eof:
        raise WebError("压缩响应不完整")
    return bytes(data)


def public_addresses(u, body, single):
    tunnel = local_proxy(u.hostname) if u.scheme == "https" else None
    fallback = (tunnel and body is None and os.environ.get("PI_WEB_DOH") != "0"
                and not re.fullmatch(r"[\d.]+", u.hostname) and ":" not in u.hostname)
    # This fixed provider has unstable system DNS in some networks. Select the resolver
    # before resolving, validate every answer, and never retry a denied address.
    if fallback and u.hostname == "html.duckduckgo.com" and u.path == "/html/" and single:
        try:
            ips = alternate_ips(u.hostname, tunnel)
        except (OSError, urllib3.exceptions.HTTPError):
            ips = public_ips(u.hostname)
        fallback = False
    else:
        ips = public_ips(u.hostname)
    return ips, tunnel, fallback


def request(
    url, *, limit=MAX_BYTES, check=None, exa=None, single=False, timeout=16, pdf=False, exa_key=None,
    allow_onion=False,
):
    """Only the fixed search provider can receive a POST. No cookies or remote proxies."""
    previous = set()
    onion = None
    for _ in range(7):
        # Only the initial, explicit GET can select Tor. Later hops cannot
        # enter or leave that transport, change service, or downgrade TLS.
        url = clean_url(url, allow_onion=allow_onion and exa is None and (not previous or bool(onion)))
        u = urlsplit(url)
        if onion and (u.hostname != onion.hostname or (onion.scheme == "https" and u.scheme != "https")):
            raise WebError("不能从 onion 服务跳转到其他主机或降级 HTTPS")
        if u.hostname.endswith(".onion"):
            onion = u
        if url in previous:
            raise WebError("重定向循环")
        previous.add(url)
        if check:
            check(url)
        headers = {
            "Host": u.netloc,
            "Accept": "*/*",
            "Accept-Encoding": "gzip, deflate",
            "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
            "User-Agent": AGENT,
        }
        body = None
        if exa is not None:
            if exa_key is not None:
                if url != "https://api.exa.ai/search" or not re.fullmatch(
                    r"[A-Za-z0-9._-]{8,256}", exa_key
                ):
                    raise WebError("Exa API 目标或授权配置无效")
                headers["x-api-key"] = exa_key
            elif url != "https://mcp.exa.ai/mcp":
                raise WebError("搜索请求不能转发")
            headers.update(
                {"Content-Type": "application/json", "Accept": "application/json, text/event-stream"}
            )
            body = json.dumps(exa, ensure_ascii=False).encode()
        path = u.path + ("?" + u.query if u.query else "")
        challenge_key = "challenge/" + sha256(origin(url).encode()).hexdigest()
        wait = ttl(challenge_key)
        if wait and os.environ.get("PI_WEB_REFRESH") != "1":
            raise WebError(f"{u.hostname} 要求验证，未重复访问，{wait} 秒后可重试")
        secure = u.scheme == "https"
        if onion:
            routes, fallback = [(None, None)], False
        else:
            ips, tunnel, fallback = public_addresses(u, body, single)
            routes = ([(ips[0], tunnel)] if tunnel else []) + [(ip, None) for ip in ips[:2]]
        errors = []
        for i, (ip, via) in enumerate(routes):
            if onion:
                try:
                    pool = tor.connection_pool(url, TLS)
                except tor.TorError as exc:
                    raise WebError(str(exc)) from exc
            elif via:
                pool = proxy_pool(via, u.hostname, ip)
            else:
                pool = (
                    urllib3.HTTPSConnectionPool(
                        ip, 443, ssl_context=TLS, assert_hostname=u.hostname, server_hostname=u.hostname
                    )
                    if secure
                    else urllib3.HTTPConnectionPool(ip, 80)
                )
            try:
                res = pool.urlopen(
                    "GET" if body is None else "POST",
                    path,
                    body=body,
                    headers=headers,
                    redirect=False,
                    retries=False,
                    preload_content=False,
                    timeout=urllib3.Timeout(connect=min(3 if fallback and not i else 7, timeout), read=timeout),
                )
                try:
                    h = {k.lower(): v for k, v in res.headers.items()}
                    if h.get("cf-mitigated", "").lower() == "challenge":
                        ttl(challenge_key, 120)
                        raise WebError(f"{u.hostname} HTTP {res.status}，Cloudflare 要求验证，未取得正文")
                    if res.status in (301, 302, 303, 307, 308) and h.get("location") and not single:
                        if body is not None:
                            raise WebError("搜索请求不能转发")
                        url = urljoin(url, h["location"])
                        break
                    if res.status == 429:
                        return Response(url, res.status, h, b"")
                    # Only an explicit document open may use the larger PDF allowance.
                    cap = (
                        48 * 1024 * 1024
                        if pdf
                        and h.get("content-type", "").lower().split(";")[0].strip() == "application/pdf"
                        else limit
                    )
                    return Response(url, res.status, h, limited_body(res, cap))
                finally:
                    res.close()
            except (OSError, urllib3.exceptions.HTTPError) as exc:
                if onion:
                    raise WebError(f"Tor 连接失败（{type(exc).__name__}），请检查本机 Tor 客户端") from exc
                errors.append(("本地代理" if via else "直连") + " " + type(exc).__name__)
                # Retry connection failures only. Never retry an HTTP denial,
                # private DNS result, redirect or provider POST through DoH.
                if fallback and not i:
                    try:
                        fresh = alternate_ips(u.hostname, tunnel)
                        extra = [(addr, tunnel) for addr in fresh if addr not in ips]
                        routes[1:1] = extra[:2]
                    except (ValueError, OSError, urllib3.exceptions.HTTPError) as dns_error:
                        errors.append("备用 DNS " + type(dns_error).__name__)
                if i == len(routes) - 1:
                    raise WebError(f"{u.hostname} 连接失败 ({'，'.join(errors)})") from exc
            finally:
                pool.close()
    raise WebError("重定向次数过多")


def require_ok(r):
    if r.status == 429:
        raise Throttled(r.headers.get("retry-after", ""))
    if r.status in (404, 410):
        raise WebError(f"HTTP {r.status}，网页不存在或已移除。请从已核实的链接重新查找，不要重复请求原地址。")
    if r.status < 200 or r.status >= 300:
        raise WebError(f"HTTP {r.status}，未读到正文")
    return r


def origin(url):
    u = urlsplit(url)
    return u.scheme + "://" + u.netloc


class CrawlPolicy:
    """Apply the longest matching robots rule, including * and terminal $."""

    def __init__(self, root, download=request):
        self.origin = origin(clean_url(root))
        self.window = "crawl-delay/" + sha256(self.origin.encode()).hexdigest()
        remaining = ttl(self.window)
        if remaining:
            raise CrawlWait(f"站点要求抓取间隔，{remaining} 秒后可继续")
        robots = download(self.origin + "/robots.txt", limit=512 * 1024, timeout=4)
        if robots.status == 429:
            require_ok(robots)
        if robots.status not in (200, 204, 404, 410):
            raise WebError(f"无法确认站点抓取许可 (robots.txt HTTP {robots.status})")
        self.delay = 0.8
        self.last = 0
        self.sitemaps = []
        groups, agents, rules = [], [], []
        for line in (
            robots.data.decode("utf-8-sig", "replace") if robots.status == 200 else ""
        ).splitlines():
            key, sep, val = line.split("#", 1)[0].partition(":")
            key, val = key.strip().lower(), val.strip()
            if not sep:
                continue
            if key == "sitemap" and val and len(self.sitemaps) < 12:
                self.sitemaps.append(val)
            elif key == "user-agent":
                if rules:
                    groups.append((agents, rules))
                    agents, rules = [], []
                agents.append(val.lower())
            elif agents and key in ("allow", "disallow", "crawl-delay"):
                rules.append((key, val))
        groups.append((agents, rules))
        specific = any("piweb" in names for names, _ in groups)
        self.rules = []
        for names, rules in groups:
            if ("piweb" if specific else "*") not in names:
                continue
            for key, value in rules:
                if key == "crawl-delay":
                    if re.fullmatch(r"\d+(\.\d+)?", value):
                        if not math.isfinite(float(value)):
                            raise WebError("站点要求的抓取间隔超出可用范围")
                        self.delay = max(self.delay, float(value))
                elif value:
                    self.rules.append((value, key == "allow"))

    def check(self, url):
        if origin(url) != self.origin:
            raise WebError("跳过跨站重定向")
        path = url[len(self.origin) :]
        if not max(
            [(len(v.replace("*", "")), allow) for v, allow in self.rules if self.match(v, path)],
            default=(0, True),
        )[1]:
            raise WebError("robots.txt 禁止抓取该路径")
        if self.delay > 15:
            if not os.environ.get("PI_WEB_STATE"):
                raise CrawlWait("站点要求较长抓取间隔，未配置共享访问记录，暂停访问")
            remaining = ttl(self.window, self.delay, reserve=True)
            if remaining:
                raise CrawlWait(f"站点要求抓取间隔，{remaining} 秒后可继续")
            return
        time.sleep(max(0, self.last + self.delay - time.monotonic()))
        self.last = time.monotonic()

    @staticmethod
    def match(pattern, path):
        # Ordered literal matches avoid regex backtracking on untrusted patterns.
        anchored = pattern.endswith("$")
        pieces = pattern.removesuffix("$").split("*")
        if not path.startswith(pieces[0]):
            return False
        pos = len(pieces[0])
        for i, piece in enumerate(pieces[1:], 1):
            if anchored and i == len(pieces) - 1:
                return path[pos:].endswith(piece)
            index = path.find(piece, pos)
            if index < 0:
                return False
            pos = index + len(piece)
        return not anchored or pos == len(path)

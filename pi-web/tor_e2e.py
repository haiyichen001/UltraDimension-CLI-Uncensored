"""Explicit, single-page Tor smoke test. No default destination or live CI calls."""

import sys
from urllib.parse import urlsplit

from network import clean_url, request, require_ok


def main(args):
    if len(args) != 1:
        print("需要提供一个完整的 v3 onion 网址", file=sys.stderr)
        return 2
    try:
        url = clean_url(args[0], allow_onion=True)
        if not urlsplit(url).hostname.endswith(".onion"):
            print("仅接受 v3 onion 网址", file=sys.stderr)
            return 2
        result = require_ok(request(url, allow_onion=True))
    except (ValueError, OSError) as exc:
        # A probe may be attached to a public issue. Never echo endpoints or content.
        print(f"读取失败（{type(exc).__name__}）", file=sys.stderr)
        return 1
    print(f"HTTP {result.status}, {len(result.data)} bytes")
    return 0 if result.data else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

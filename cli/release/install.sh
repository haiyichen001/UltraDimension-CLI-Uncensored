#!/bin/sh
set -eu
version='@VERSION@'
case "$(uname -s)-$(uname -m)" in
  Darwin-arm64) target=darwin-arm64; expected='@darwin-arm64@' ;;
  Darwin-x86_64) target=darwin-x64; expected='@darwin-x64@' ;;
  Linux-aarch64|Linux-arm64) target=linux-arm64; expected='@linux-arm64@' ;;
  Linux-x86_64) target=linux-x64; expected='@linux-x64@' ;;
  *) echo 'Unsupported platform' >&2; exit 1 ;;
esac
name="ud-$version-$target.tar.gz"
source_dir=${1:-$(dirname "$0")}
prefix=${UD_PREFIX:-"$HOME/.local"}
case "$prefix" in /*) ;; *) echo "UD_PREFIX must be absolute" >&2; exit 1 ;; esac
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
case "$source_dir" in
  https://*) curl --proto '=https' --proto-redir '=https' -fsSL "${source_dir%/}/$name" -o "$tmp/$name"; file="$tmp/$name" ;;
  *) file="$source_dir/$name" ;;
esac
if command -v sha256sum >/dev/null 2>&1; then hash=$(sha256sum < "$file"); else hash=$(shasum -a 256 < "$file"); fi
[ "${hash%% *}" = "$expected" ] || { echo 'SHA256 mismatch' >&2; exit 1; }
entry="$prefix/bin/ud"
if [ -e "$entry" ] || [ -L "$entry" ]; then
  grep -q '^# UltraDimension Pi launcher$' "$entry" || { echo "Existing $entry, use another UD_PREFIX" >&2; exit 1; }
fi
mkdir -p "$prefix/bin" "$prefix/lib/ud"
dest=$(mktemp -d "$prefix/lib/ud/$version.XXXXXX")
tar -xzf "$file" -C "$dest"
"$dest/bin/ud" --version
launcher=$(mktemp "$prefix/bin/.ud.XXXXXX")
printf '%s\n' '#!/bin/sh' '# UltraDimension Pi launcher' 'exec "$(dirname "$0")/../lib/ud/'"$(basename "$dest")"'/bin/ud" "$@"' > "$launcher"
chmod 755 "$launcher"
mv -f "$launcher" "$entry"
echo "Add $prefix/bin to PATH and run ud login."

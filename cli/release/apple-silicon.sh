#!/bin/bash
# Run on the Intel macOS builder after its portable package passes integration.
set -euo pipefail
version=$(node -p "require('./package.json').version")
archive="ud-$version-darwin-arm64.tar.gz"
node_name="node-v24.13.0-darwin-arm64"
url=$(node -p "new URL('$node_name.tar.gz', process.release.sourceUrl).href")
tmp=$(mktemp -d)
curl --proto '=https' --proto-redir '=https' -fsSL --retry 3 "$url" -o "$tmp/node.tar.gz"
(
  cd "$tmp"
  echo 'd595961e563fcae057d4a0fb992f175a54d97fcc4a14dc2d474d92ddeea3b9f8  node.tar.gz' | shasum -a 256 -c -
)
tar -xzf "$tmp/node.tar.gz" -C "$tmp" "$node_name/bin/node"
mkdir "$tmp/portable"
tar -xzf "out/ud-$version-darwin-x64.tar.gz" -C "$tmp/portable"
cd "$tmp/portable"
install -m 755 "$tmp/$node_name/bin/node" node
lipo node -verify_arch arm64
# The JS package ships both macOS architectures. Refuse a missing counterpart
# or a new platform-specific dependency until its packaging is reviewed.
test -f package/node_modules/@earendil-works/pi-tui/native/darwin/prebuilds/darwin-arm64/darwin-platform.node
while IFS= read -r -d '' addon; do
  case "$addon" in
    */darwin-x64/*) lipo "${addon/darwin-x64/darwin-arm64}" -verify_arch arm64 ;;
    */darwin-arm64/*) lipo "$addon" -verify_arch arm64 ;;
    */win32-*/*|*/linux-*/*) ;;
    *) lipo "$addon" -verify_arch arm64 ;;
  esac
done < <(find package -type f -name '*.node' -print0)
node_check=$(command -v node)
"$node_check" -e 'const deps = require(process.argv[1]).packages
  for (const [name,dep] of Object.entries(deps)) {
    if (!dep.dev && dep.cpu) throw Error("Review CPU-specific dependency: " + name)
  }' "$GITHUB_WORKSPACE/cli/package-lock.json"
tar -czf "$GITHUB_WORKSPACE/cli/out/$archive" bin package node NODE-LICENSE LICENSE README.md

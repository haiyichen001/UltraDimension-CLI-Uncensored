import { createHash, sign, createPublicKey } from "node:crypto";
import { createReadStream, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { app, pkg } from "../lib/profile.mjs";

const version = pkg.version;
const out = join(app,"out");
const base = process.env.UD_RELEASE_BASE;
if (base) {
  const u = new URL(base);
  if (u.protocol !== "https:" || u.username || u.password || u.search || u.hash ||
      !/^https:\/\/[\w./-]+$/.test(base) || base.endsWith("/")) throw Error("Invalid UD_RELEASE_BASE");
}
const strict = process.argv.includes("--all");
const hashes = new Map();
async function hash(name) {
  const h = createHash("sha256");
  for await (const chunk of createReadStream(join(out,name))) h.update(chunk);
  const digest = h.digest("hex");
  hashes.set(name,digest);
  return digest;
}
async function emit(name,text) {
  writeFileSync(join(out,name),text);
  await hash(name);
}
const prefix = "ud-" + version + "-";
const windows = prefix + "win32-x64";
const unix = ["darwin-arm64","darwin-x64","linux-arm64","linux-x64"];
const setup = windows + "-setup.exe", zip = windows + ".zip";
const npm = "ultradimension-cli-" + version + ".tgz";
const tar = name => prefix + name + ".tar.gz";
const template = name => readFileSync(join(import.meta.dirname,name),"utf8").replaceAll("@VERSION@",version);
const names = [setup,zip,npm,...unix.map(tar)];
for (const name of names) {
  if (strict || existsSync(join(out,name))) await hash(name);
}
if (!hashes.size) throw Error("No packages found");
if (hashes.has(setup)) {
  await emit("install.ps1",template("install.ps1").replace("@SETUP@", hashes.get(setup)));
  if (base) await emit("UltraDimension.Pi.yaml",`# yaml-language-server: $schema=https://aka.ms/winget-manifest.singleton.1.9.0.schema.json
PackageIdentifier: UltraDimension.Pi
PackageVersion: ${version}
PackageLocale: en-US
Publisher: ${pkg.author}
PackageName: UltraDimension
License: ${pkg.license}
ShortDescription: UltraDimension terminal assistant
Moniker: ud
InstallerType: inno
Scope: user
Commands:
  - ud
Installers:
  - Architecture: x64
    InstallerUrl: ${base}/${setup}
    InstallerSha256: ${hashes.get(setup).toUpperCase()}
    ProductCode: UltraDimension.Pi_is1
ManifestType: singleton
ManifestVersion: 1.9.0
`);
}
if (hashes.has(zip) && base) await emit("ud.json",JSON.stringify({
  version,description:"UltraDimension terminal assistant",homepage:"https://ultradimension.cn/",
  license:pkg.license,architecture:{"64bit":{url:base+"/"+zip,hash:hashes.get(zip)}},bin:"bin\\ud.cmd"
},null,2)+"\n");
if (unix.every(name=>hashes.has(tar(name)))) {
  let script = template("install.sh");
  for (const name of unix) script = script.replace("@"+name+"@",hashes.get(tar(name)));
  await emit("install.sh",script);
  const section = name => `      url "${base}/${tar(name)}"
      sha256 "${hashes.get(tar(name))}"`;
  if (base) await emit("ud.rb",`class Ud < Formula
  desc "UltraDimension terminal assistant"
  homepage "https://ultradimension.cn/"
  version "${version}"
  license "${pkg.license}"

  on_macos do
    if Hardware::CPU.arm?
${section("darwin-arm64")}
    else
${section("darwin-x64")}
    end
  end
  on_linux do
    if Hardware::CPU.arm?
${section("linux-arm64")}
    else
${section("linux-x64")}
    end
  end

  def install
    libexec.install "package", "node", "LICENSE", "NODE-LICENSE"
    (bin/"ud").write <<~EOS
      #!/bin/sh
      exec "#{libexec}/node" "#{libexec}/package/ud.mjs" "$@"
    EOS
    chmod 0755, bin/"ud"
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/ud --version")
  end
end
`);
}
const sums = [...hashes.keys()].sort().map(name=>hashes.get(name)+"  "+name+"\n").join("");
writeFileSync(join(out,"SHA256SUMS"),sums);
if (process.env.UD_SIGNING_KEY) {
  const key = process.env.UD_SIGNING_KEY;
  const pub = createPublicKey(key);
  if (pub.asymmetricKeyType !== "ed25519") throw Error("Expected an Ed25519 signing key");
  writeFileSync(join(out,"SHA256SUMS.sig"),sign(null,Buffer.from(sums),key));
  writeFileSync(join(out,"release.pub"),pub.export({type:"spki",format:"pem"}));
}
console.log(sums);

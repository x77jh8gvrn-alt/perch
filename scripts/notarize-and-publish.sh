#!/usr/bin/env bash
#
# notarize-and-publish.sh — turn a draft CI-built Notegami release into a notarized one,
# including the in-app updater archive, and publish it as the latest GitHub Release.
#
# GitHub Actions builds Notegami but cannot Apple-notarize it, so it creates a draft
# release. The .dmg and updater archive (Notegami_universal.app.tar.gz) are only ad-hoc signed.
# Run this on the release Mac after the tag build finishes:
#
#   scripts/notarize-and-publish.sh v1.3.0
#
# What it does:
#   1. Finds the draft GitHub Release, downloads Notegami_<ver>_universal.dmg and extracts Notegami.app.
#   2. Signs perch, notegami-cli, perch-cli and the bundle with Developer ID + hardened runtime.
#   3. Notarizes and staples Notegami.app, verifies with spctl.
#   4. Builds, signs, notarizes and staples Notegami_<ver>_universal.dmg.
#   5. Packs the stapled Notegami.app into Notegami_universal.app.tar.gz and signs it with
#      the Tauri updater key (~/.perch-updater.key) -> Notegami_universal.app.tar.gz.sig.
#   6. Writes latest.json with the final public download URLs.
#   7. Uploads the dmg, tar.gz, .sig and latest.json to the draft release.
#   8. Verifies the uploaded assets, removes stale CI-named assets, and publishes the release.
#
# Credentials (never stored in this repo):
#   Apple:   APPLE_ID, APPLE_PASSWORD (app-specific), APPLE_TEAM_ID from the environment,
#            or sourced from ~/Desktop/sitful-v2/desktop/.env.release
#            (or PERCH_RELEASE_ENV=<file>). Alternatively NOTARY_PROFILE=<keychain profile>.
#   Updater: PERCH_UPDATER_KEY (default ~/.perch-updater.key), optional
#            PERCH_UPDATER_KEY_PASSWORD (default empty; ~/.perch-updater.env is sourced if present).
#
# Options:
#   --no-upload        Do everything except uploading (artifacts stay in the work dir).
#   --work-dir <dir>   Use this working directory instead of a temp dir.
#   --notes <text>     Release notes for latest.json (default: the GitHub release body).
#
set -euo pipefail

REPO="${PERCH_REPO:-x77jh8gvrn-alt/perch}"
IDENTITY="${APPLE_SIGNING_IDENTITY:-Developer ID Application: SEOForger, LLC (2CL3959UYK)}"
UPDATER_KEY="${PERCH_UPDATER_KEY:-$HOME/.perch-updater.key}"
RELEASE_ENV="${PERCH_RELEASE_ENV:-$HOME/Desktop/sitful-v2/desktop/.env.release}"

UPLOAD=1
WORK=""
NOTES=""
TAG=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --no-upload) UPLOAD=0; shift ;;
    --work-dir) WORK="$2"; shift 2 ;;
    --notes) NOTES="$2"; shift 2 ;;
    -h|--help) sed -n '2,34p' "$0"; exit 0 ;;
    v*) TAG="$1"; shift ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done
[[ -n "$TAG" ]] || { echo "Usage: $0 v<version> [--no-upload] [--work-dir dir] [--notes text]" >&2; exit 2; }
[[ "$TAG" =~ ^v[0-9]+\.[0-9]+\.[0-9]+ ]] || { echo "Tag must look like v0.5.1 (got $TAG)" >&2; exit 2; }
VERSION="${TAG#v}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TAURI_CONFIG="$SCRIPT_DIR/../src-tauri/tauri.conf.json"

log() { printf '\n==> %s\n' "$*"; }
die() { echo "error: $*" >&2; exit 1; }

[[ "$(uname -s)" == "Darwin" ]] || die "This script must run on macOS."
for tool in gh hdiutil codesign xcrun ditto tar python3; do
  command -v "$tool" >/dev/null 2>&1 || die "Missing required tool: $tool"
done

# ---- credentials -----------------------------------------------------------
# Read only the variables we need, so unrelated values in those files (for example
# Sitful's own updater key password) never leak into this release.
read_env_var() {
  local file="$1" name="$2" line
  [[ -f "$file" ]] || return 0
  line="$(grep -E "^(export[[:space:]]+)?${name}=" "$file" | tail -n 1 || true)"
  [[ -n "$line" ]] || return 0
  line="${line#export }"
  line="${line#"$name"=}"
  case "$line" in
    \'*\') line="${line#\'}"; line="${line%\'}" ;;
    '"'*'"') line="${line#\"}"; line="${line%\"}" ;;
  esac
  printf '%s' "$line"
}
if [[ -z "${NOTARY_PROFILE:-}" ]]; then
  [[ -n "${APPLE_ID:-}" ]] || APPLE_ID="$(read_env_var "$RELEASE_ENV" APPLE_ID)"
  [[ -n "${APPLE_PASSWORD:-}" ]] || APPLE_PASSWORD="$(read_env_var "$RELEASE_ENV" APPLE_PASSWORD)"
  [[ -n "${APPLE_TEAM_ID:-}" ]] || APPLE_TEAM_ID="$(read_env_var "$RELEASE_ENV" APPLE_TEAM_ID)"
fi
UPDATER_PASSWORD="${PERCH_UPDATER_KEY_PASSWORD:-}"
if [[ -z "$UPDATER_PASSWORD" && -f "$HOME/.perch-updater.env" ]]; then
  UPDATER_PASSWORD="$(read_env_var "$HOME/.perch-updater.env" PERCH_UPDATER_KEY_PASSWORD)"
fi
[[ -f "$UPDATER_KEY" ]] || die "Updater private key not found at $UPDATER_KEY"
if [[ -z "${NOTARY_PROFILE:-}" ]]; then
  [[ -n "${APPLE_ID:-}" && -n "${APPLE_PASSWORD:-}" && -n "${APPLE_TEAM_ID:-}" ]] \
    || die "Apple notarization credentials missing (APPLE_ID, APPLE_PASSWORD, APPLE_TEAM_ID or NOTARY_PROFILE)."
fi
security find-identity -v -p codesigning | grep -qF "$IDENTITY" || die "Signing identity not found: $IDENTITY"

notarize() {
  local target="$1"
  if [[ -n "${NOTARY_PROFILE:-}" ]]; then
    xcrun notarytool submit "$target" --keychain-profile "$NOTARY_PROFILE" --wait
  else
    xcrun notarytool submit "$target" --apple-id "$APPLE_ID" --password "$APPLE_PASSWORD" --team-id "$APPLE_TEAM_ID" --wait
  fi
}

# ---- workspace ---------------------------------------------------------------
if [[ -z "$WORK" ]]; then WORK="$(mktemp -d "${TMPDIR:-/tmp}/perch-notarize-${VERSION}.XXXX")"; fi
mkdir -p "$WORK"
WORK="$(cd "$WORK" && pwd)"
log "Working in $WORK"
cd "$WORK"

DMG="Notegami_${VERSION}_universal.dmg"
TAR="Notegami_universal.app.tar.gz"

# ---- draft release API -------------------------------------------------------
# The releases/tags/<tag> endpoint only finds published releases. List releases
# to include drafts, then use the release ID and asset IDs for every operation.
fetch_release() {
  gh api "repos/$REPO/releases/$RELEASE_ID" > "$WORK/.release.json" \
    || die "Could not read release $TAG on $REPO"
  gh api --paginate "repos/$REPO/releases/$RELEASE_ID/assets?per_page=100" --jq '.[]' > "$WORK/.assets.ndjson" \
    || die "Could not list assets for release $TAG"
}

asset_id() {
  ASSET_NAME="$1" python3 - <<'PY'
import json, os
with open(".assets.ndjson", encoding="utf-8") as f:
    for line in f:
        if line.strip():
            asset = json.loads(line)
            if asset["name"] == os.environ["ASSET_NAME"]:
                print(asset["id"])
                break
PY
}

download_asset() {
  local name="$1" dest="$2" id
  id="$(asset_id "$name")"
  [[ -n "$id" ]] || die "Asset $name not found in release $TAG"
  rm -f "$dest"
  gh api -H "Accept: application/octet-stream" "repos/$REPO/releases/assets/$id" > "$dest" \
    || die "Could not download $name from release $TAG"
  [[ -s "$dest" ]] || die "Downloaded asset $name is empty"
}

require_draft() {
  TAG="$TAG" python3 - <<'PY'
import json, os, sys
with open(".release.json", encoding="utf-8") as f:
    release = json.load(f)
if release.get("tag_name") != os.environ["TAG"]:
    sys.exit("error: release tag does not match " + os.environ["TAG"])
if release.get("draft") is not True:
    sys.exit("error: release " + os.environ["TAG"] + " is already published; expected a draft release")
PY
}

# ---- cryptographic updater verification ---------------------------------------
verify_updater() {
  python3 - "$1" "$TAURI_CONFIG" "$VERSION" "$REPO" "$TAG" <<'PY'
import base64, hashlib, json, os, plistlib, sys, tarfile

def require(condition, message):
    if not condition:
        raise ValueError(message)

# Ed25519 verification (RFC 8032). Use the standard library so verification
# does not depend on extra Python packages on the release Mac.
P = 2**255 - 19
L = 2**252 + 27742317777372353535851937790883648493
D = -121665 * pow(121666, P - 2, P) % P

def add(a, b):
    x1, y1, z1, t1 = a
    x2, y2, z2, t2 = b
    e = (y1 - x1) * (y2 - x2) % P
    f = (y1 + x1) * (y2 + x2) % P
    g = 2 * t1 * t2 * D % P
    h = 2 * z1 * z2 % P
    e, f, g, h = f - e, h - g, h + g, f + e
    return (e * f % P, g * h % P, f * g % P, e * h % P)

def mul(n, a):
    q = (0, 1, 1, 0)
    while n:
        if n & 1:
            q = add(q, a)
        a = add(a, a)
        n >>= 1
    return q

def decode_point(data):
    require(len(data) == 32, "invalid Ed25519 point length")
    y = int.from_bytes(data, "little")
    sign = y >> 255
    y &= (1 << 255) - 1
    require(y < P, "invalid Ed25519 point")
    x2 = (y*y - 1) * pow(D*y*y + 1, P - 2, P) % P
    x = pow(x2, (P + 3) // 8, P)
    if (x*x - x2) % P:
        x = x * pow(2, (P - 1) // 4, P) % P
    require((x*x - x2) % P == 0, "invalid Ed25519 point")
    require(not (x == 0 and sign), "invalid Ed25519 point")
    if (x & 1) != sign:
        x = P - x
    return (x, y, 1, x*y % P)

BASE = decode_point((4 * pow(5, P - 2, P) % P).to_bytes(32, "little"))

def equal(a, b):
    return ((a[0]*b[2] - b[0]*a[2]) % P == 0 and
            (a[1]*b[2] - b[1]*a[2]) % P == 0)

def ed25519(public, signature, message):
    require(len(public) == 32 and len(signature) == 64, "invalid Ed25519 data length")
    a = decode_point(public)
    r = decode_point(signature[:32])
    s = int.from_bytes(signature[32:], "little")
    require(s < L, "invalid Ed25519 scalar")
    k = int.from_bytes(hashlib.sha512(signature[:32] + public + message).digest(), "little") % L
    return equal(mul(s, BASE), add(r, mul(k, a)))

def b64(value):
    return base64.b64decode(value, validate=True)

def verify(directory, config, version, repo, tag):
    def raw(name):
        with open(os.path.join(directory, name), "rb") as f:
            return f.read()

    with open(config, encoding="utf-8") as f:
        pubkey = b64(json.load(f)["plugins"]["updater"]["pubkey"].strip()).decode("utf-8").splitlines()
    key = b64(pubkey[1])
    require(len(key) == 42 and key[:2] == b"Ed", "invalid updater public key")
    tar_name = "Notegami_universal.app.tar.gz"
    manifest = json.loads(raw("latest.json"))
    signature_text = raw(tar_name + ".sig").decode("utf-8")
    platforms = manifest.get("platforms", {})
    expected = {"darwin-aarch64", "darwin-x86_64", "darwin-aarch64-app", "darwin-x86_64-app"}
    require(manifest.get("version") == version, "latest.json has the wrong version")
    require(set(platforms) == expected, "latest.json has unexpected platforms")
    url = "https://github.com/%s/releases/download/%s/%s" % (repo, tag, tar_name)
    for name, entry in platforms.items():
        require(entry.get("url") == url, "latest.json has the wrong download URL for " + name)
        require(entry.get("signature") == signature_text, "latest.json signature differs from .sig for " + name)

    lines = b64(signature_text).decode("utf-8").splitlines()
    require(len(lines) == 4, "invalid minisign signature format")
    sig = b64(lines[1])
    require(len(sig) == 74, "invalid minisign signature length")
    require(sig[2:10] == key[2:10], "updater signature was made with a different key")
    algorithm = sig[:2]
    require(algorithm in (b"ED", b"Ed"), "unsupported minisign algorithm")
    prehash = hashlib.blake2b(digest_size=64)
    with open(os.path.join(directory, tar_name), "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            prehash.update(chunk)
    message = prehash.digest() if algorithm == b"ED" else raw(tar_name)
    require(ed25519(key[10:], sig[10:], message), "updater signature does not verify against the updater public key")
    require(lines[2].startswith("trusted comment: "), "missing minisign trusted comment")
    trusted = lines[2][len("trusted comment: "):].encode("utf-8")
    require(ed25519(key[10:], b64(lines[3]), sig[10:] + trusted), "minisign trusted comment signature is invalid")

    with tarfile.open(os.path.join(directory, tar_name), "r:gz") as archive:
        members = archive.getmembers()
        require(all(m.name == "Notegami.app" or m.name.startswith("Notegami.app/") for m in members),
                "updater archive has an unexpected layout")
        info = plistlib.loads(archive.extractfile("Notegami.app/Contents/Info.plist").read())
        require(info.get("CFBundleShortVersionString") == version, "updater archive contains the wrong app version")
        staple = archive.getmember("Notegami.app/Contents/CodeResources")
        require(staple.isfile() and staple.size > 0, "updater archive app has no stapled notarization ticket")

if __name__ == "__main__":
    try:
        verify(*sys.argv[1:])
    except Exception as error:
        sys.exit("ERROR: updater verification failed: %s" % error)
    print("Updater signatures verified against src-tauri/tauri.conf.json.")
PY
}

verify_remote_updater() {
  local dir="$WORK/.updater-check" name attempt ok
  rm -rf "$dir"
  mkdir -p "$dir"
  for attempt in 1 2 3; do
    ok=1
    fetch_release
    for name in "$TAR" "$TAR.sig" latest.json; do
      rm -f "$dir/$name"
      local id
      id="$(asset_id "$name")"
      if [[ -z "$id" ]] || ! gh api -H "Accept: application/octet-stream" "repos/$REPO/releases/assets/$id" > "$dir/$name" || [[ ! -s "$dir/$name" ]]; then
        ok=0
        break
      fi
      if ! cmp -s "$WORK/$name" "$dir/$name"; then
        echo "error: uploaded $name differs from the local notarized release file" >&2
        ok=0
        break
      fi
    done
    if [[ "$ok" == "1" ]]; then
      verify_updater "$dir" || die "Uploaded updater assets failed signature verification. Do not use release $TAG."
      rm -rf "$dir"
      return 0
    fi
    if [[ "$attempt" -lt 3 ]]; then sleep 2; fi
  done
  die "Could not re-download and verify the uploaded updater assets for $TAG."
}

# Publishing a draft creates its tag if that tag does not already exist.
# A newly created tag starts another CI build, which can overwrite published assets.
require_release_ready() {
  [[ "$UPLOAD" == "1" ]] || return 0
  gh api "repos/$REPO/git/ref/tags/$TAG" >/dev/null || die "Could not find existing tag $TAG on $REPO. Push the tag and wait for its build before publishing, so publishing does not start another build."
  gh api --paginate "repos/$REPO/actions/runs?branch=$TAG&per_page=100" --jq '.workflow_runs[]' > "$WORK/.runs.ndjson" || die "Could not check GitHub Actions runs for $TAG"
  TAG="$TAG" python3 - <<'PY'
import json, os, sys
with open(".runs.ndjson", encoding="utf-8") as f:
    for line in f:
        if not line.strip():
            continue
        run = json.loads(line)
        if run.get("head_branch") == os.environ["TAG"] and run.get("status") != "completed":
            sys.exit("error: GitHub Actions run %s for %s is still %s; wait for it to finish before publishing"
                     % (run.get("id"), os.environ["TAG"], run.get("status")))
PY
}

# The release script can also be run as a standalone copy outside the checkout.
if [[ ! -f "$TAURI_CONFIG" ]]; then
  TAURI_CONFIG="$WORK/.tauri.conf.json"
  gh api -H "Accept: application/vnd.github.raw+json" "repos/$REPO/contents/src-tauri/tauri.conf.json?ref=$TAG" > "$TAURI_CONFIG" \
    || { gh api -H "Accept: application/vnd.github.raw+json" "repos/$REPO/contents/src-tauri/tauri.conf.json?ref=main" > "$TAURI_CONFIG" \
      || die "Could not read src-tauri/tauri.conf.json for the updater public key"; }
fi

log "Checking draft release $TAG on $REPO"
gh api --paginate "repos/$REPO/releases?per_page=100" --jq '.[]' > "$WORK/.releases.ndjson" \
  || die "Could not list releases on $REPO"
TAG="$TAG" python3 - > "$WORK/.release-id" <<'PY'
import json, os, sys
with open(".releases.ndjson", encoding="utf-8") as f:
    matches = [r for r in (json.loads(line) for line in f if line.strip())
               if r.get("tag_name") == os.environ["TAG"]]
if len(matches) != 1:
    sys.exit("error: expected one release for %s, found %d (check GitHub login and permissions)" % (os.environ["TAG"], len(matches)))
print(matches[0]["id"])
PY
RELEASE_ID="$(cat "$WORK/.release-id")" || die "Release $TAG not found on $REPO"
fetch_release
require_draft
require_release_ready

log "Downloading $DMG"
download_asset "$DMG" "$WORK/$DMG"

log "Extracting Notegami.app"
MNT="$WORK/mnt"
mkdir -p "$MNT"
hdiutil attach -nobrowse -readonly -mountpoint "$MNT" "$DMG" >/dev/null
trap 'hdiutil detach "$MNT" -quiet >/dev/null 2>&1 || true' EXIT
rm -rf "$WORK/Notegami.app"
ditto "$MNT/Notegami.app" "$WORK/Notegami.app"
hdiutil detach "$MNT" -quiet
trap - EXIT
APP="$WORK/Notegami.app"

BUNDLE_VERSION="$(defaults read "$APP/Contents/Info.plist" CFBundleShortVersionString)"
[[ "$BUNDLE_VERSION" == "$VERSION" ]] || die "Downloaded app is version $BUNDLE_VERSION, expected $VERSION"
for bin in perch notegami-cli perch-cli; do
  [[ -f "$APP/Contents/MacOS/$bin" ]] || die "Missing Contents/MacOS/$bin in bundle"
done

# ---- sign + notarize the app -------------------------------------------------
log "Signing Notegami.app with $IDENTITY"
xattr -cr "$APP" || true
for bin in notegami-cli perch-cli perch; do
  codesign --force --options runtime --timestamp --sign "$IDENTITY" "$APP/Contents/MacOS/$bin"
done
codesign --force --options runtime --timestamp --sign "$IDENTITY" "$APP"
codesign --verify --deep --strict --verbose=2 "$APP"

log "Notarizing Notegami.app"
rm -f "$WORK/Notegami-notarize.zip"
ditto -c -k --keepParent "$APP" "$WORK/Notegami-notarize.zip"
notarize "$WORK/Notegami-notarize.zip"
xcrun stapler staple "$APP"
xcrun stapler validate "$APP"
spctl -a -vvv --type execute "$APP"

# ---- notarized DMG -----------------------------------------------------------
log "Building $DMG"
STAGE="$WORK/dmg-stage"
rm -rf "$STAGE"
mkdir -p "$STAGE"
ditto "$APP" "$STAGE/Notegami.app"
ln -s /Applications "$STAGE/Applications"
rm -f "$WORK/$DMG"
hdiutil create -volname "Notegami" -srcfolder "$STAGE" -ov -format UDZO "$WORK/$DMG" >/dev/null
codesign --force --timestamp --sign "$IDENTITY" "$WORK/$DMG"

log "Notarizing $DMG"
notarize "$WORK/$DMG"
xcrun stapler staple "$WORK/$DMG"
xcrun stapler validate "$WORK/$DMG"
spctl -a -vvv --type open --context context:primary-signature "$WORK/$DMG"

# ---- updater archive from the stapled app ------------------------------------
log "Packaging notarized updater archive"
rm -f "$WORK/$TAR" "$WORK/$TAR.sig"
COPYFILE_DISABLE=1 tar -czf "$WORK/$TAR" Notegami.app

log "Signing updater archive with Tauri key"
TAURI_BIN=""
if command -v tauri >/dev/null 2>&1; then TAURI_BIN="tauri"; fi
if [[ -n "$TAURI_BIN" ]]; then
  env -u TAURI_SIGNING_PRIVATE_KEY -u TAURI_SIGNING_PRIVATE_KEY_PASSWORD "$TAURI_BIN" signer sign -f "$UPDATER_KEY" -p "$UPDATER_PASSWORD" "$WORK/$TAR" >/dev/null
else
  env -u TAURI_SIGNING_PRIVATE_KEY -u TAURI_SIGNING_PRIVATE_KEY_PASSWORD npx --yes @tauri-apps/cli@^2 signer sign -f "$UPDATER_KEY" -p "$UPDATER_PASSWORD" "$WORK/$TAR" >/dev/null
fi
[[ -s "$WORK/$TAR.sig" ]] || die "Updater signature was not produced"

# ---- latest.json -------------------------------------------------------------
log "Writing latest.json"
if [[ -z "$NOTES" ]]; then
  fetch_release
  python3 - > "$WORK/.release-notes" <<'PY'
import json
with open('.release.json', encoding='utf-8') as f:
    print(json.load(f).get('body') or '')
PY
  NOTES="$(cat "$WORK/.release-notes")"
fi
VERSION="$VERSION" TAG="$TAG" REPO="$REPO" NOTES="$NOTES" python3 - <<'PY'
import datetime, json, os
version, tag, repo, notes = os.environ["VERSION"], os.environ["TAG"], os.environ["REPO"], os.environ["NOTES"].strip()
with open("Notegami_universal.app.tar.gz.sig", encoding="utf-8") as f:
    signature = f.read().strip()
# Keep the standalone signature byte-for-byte identical to the manifest value.
with open("Notegami_universal.app.tar.gz.sig", "w", encoding="utf-8") as f:
    f.write(signature)
url = f"https://github.com/{repo}/releases/download/{tag}/Notegami_universal.app.tar.gz"
entry = {"signature": signature, "url": url}
manifest = {
    "version": version,
    "notes": notes,
    "pub_date": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z",
    "platforms": {
        "darwin-aarch64": entry,
        "darwin-x86_64": entry,
        "darwin-aarch64-app": entry,
        "darwin-x86_64-app": entry,
    },
}
with open("latest.json", "w", encoding="utf-8") as f:
    json.dump(manifest, f, indent=2)
    f.write("\n")
PY

# Confirm the archive really contains the stapled, notarized app.
VERIFY="$WORK/verify"
rm -rf "$VERIFY" && mkdir -p "$VERIFY"
tar -xzf "$WORK/$TAR" -C "$VERIFY"
xcrun stapler validate "$VERIFY/Notegami.app"
spctl -a -vvv --type execute "$VERIFY/Notegami.app"

log "Verifying latest.json"
VERSION="$VERSION" TAG="$TAG" REPO="$REPO" python3 - <<'PY'
import json, os, sys
with open("latest.json", encoding="utf-8") as f:
    manifest = json.load(f)
with open("Notegami_universal.app.tar.gz.sig", encoding="utf-8") as f:
    signature = f.read().strip()
url = "https://github.com/%s/releases/download/%s/Notegami_universal.app.tar.gz" % (os.environ["REPO"], os.environ["TAG"])
platforms = manifest.get("platforms", {})
expected = {"darwin-aarch64", "darwin-x86_64", "darwin-aarch64-app", "darwin-x86_64-app"}
if (manifest.get("version") != os.environ["VERSION"] or set(platforms) != expected
        or not signature
        or any(p.get("url") != url or p.get("signature") != signature for p in platforms.values())):
    sys.exit("error: latest.json does not match the notarized updater archive")
PY

verify_uploaded_assets() {
  local name
  fetch_release
  for name in "$DMG" "$TAR" "$TAR.sig" latest.json; do
    [[ -s "$WORK/$name" ]] || die "Missing local artifact: $name"
    download_asset "$name" "$WORK/.uploaded-check"
    cmp -s "$WORK/$name" "$WORK/.uploaded-check" || die "Uploaded asset differs from local file: $name"
    ASSET_NAME="$name" python3 - <<'PY'
import json, os, sys
with open(".assets.ndjson", encoding="utf-8") as f:
    assets = [json.loads(line) for line in f if line.strip()]
name = os.environ["ASSET_NAME"]
matches = [a for a in assets if a["name"] == name]
if len(matches) != 1 or matches[0].get("state") != "uploaded" or matches[0].get("size") != os.path.getsize(name):
    sys.exit(1)
PY
  done
  rm -f "$WORK/.uploaded-check"
}


log "Verifying local updater signature"
verify_updater "$WORK" || die "Local updater archive failed signature verification"

if [[ "$UPLOAD" == "1" ]]; then
  log "Removing CI updater assets from draft release $TAG"
  fetch_release
  require_draft
  require_release_ready
  python3 - > "$WORK/.ci-updater-assets" <<'PY'
import json
with open(".assets.ndjson", encoding="utf-8") as f:
    for line in f:
        if not line.strip():
            continue
        asset = json.loads(line)
        name = asset["name"]
        if name == "latest.json" or name.endswith((".tar.gz", ".tgz", ".tar", ".sig", ".app.zip")):
            print("%s\t%s" % (asset["id"], name))
PY
  while IFS=$'\t' read -r ci_id ci_name; do
    [[ -n "$ci_id" ]] || continue
    echo "Removing $ci_name"
    gh api --method DELETE "repos/$REPO/releases/assets/$ci_id" || die "Could not remove previous updater asset $ci_name; release remains a draft"
  done < "$WORK/.ci-updater-assets"

  log "Uploading to draft release $TAG"
  fetch_release
  require_draft
  for name in "$DMG" "$TAR" "$TAR.sig" latest.json; do
    old_id="$(asset_id "$name")"
    if [[ -n "$old_id" ]]; then
      gh api --method DELETE "repos/$REPO/releases/assets/$old_id"
    fi
    gh api --method POST \
      -H "Content-Type: application/octet-stream" \
      --input "$WORK/$name" \
      "https://uploads.github.com/repos/$REPO/releases/$RELEASE_ID/assets?name=$name" >/dev/null \
      || die "Could not upload $name; release remains a draft"
  done

  log "Verifying uploaded assets"
  verify_uploaded_assets

  log "Removing stale CI assets"
  DMG="$DMG" TAR="$TAR" python3 - > "$WORK/.stale-assets" <<'PY'
import json, os
keep = {os.environ["DMG"], os.environ["TAR"], os.environ["TAR"] + ".sig", "latest.json"}
with open(".assets.ndjson", encoding="utf-8") as f:
    for line in f:
        if not line.strip():
            continue
        asset = json.loads(line)
        name = asset["name"]
        if name in keep:
            continue
        if (name.lower().startswith(("notegami", "perch"))
                and name.endswith((".dmg", ".app.tar.gz", ".app.zip", ".sig"))):
            print("%s\t%s" % (asset["id"], name))
PY
  STALE="$(cat "$WORK/.stale-assets")"
  if [[ -n "$STALE" ]]; then
    while IFS=$'\t' read -r stale_id stale_name; do
      [[ -n "$stale_id" ]] || continue
      echo "Removing $stale_name"
      gh api --method DELETE "repos/$REPO/releases/assets/$stale_id"
    done < "$WORK/.stale-assets"
  fi

  # Read back the final state and refuse to publish anything unexpected.
  fetch_release
  require_draft
  DMG="$DMG" TAR="$TAR" python3 - <<'PY'
import json, os, sys
with open(".assets.ndjson", encoding="utf-8") as f:
    assets = [json.loads(line) for line in f if line.strip()]
keep = [os.environ["DMG"], os.environ["TAR"], os.environ["TAR"] + ".sig", "latest.json"]
by_name = {a["name"]: a for a in assets}
for name in keep:
    a = by_name.get(name)
    if not a or a.get("state") != "uploaded" or a.get("size") != os.path.getsize(name):
        sys.exit("error: final release asset verification failed: " + name)
for a in assets:
    name = a["name"]
    print("%s\t%s" % (name, a.get("updated_at", "")))
    if name not in keep and name.lower().startswith(("notegami", "perch")) and name.endswith((".dmg", ".app.tar.gz", ".app.zip", ".sig")):
        sys.exit("error: stale release asset remains: " + name)
PY

  log "Re-downloading and verifying updater signatures"
  verify_remote_updater
  require_release_ready

  log "Publishing $TAG as the latest release"
  gh release edit "$TAG" -R "$REPO" --draft=false --latest

  log "Verifying published updater assets"
  verify_remote_updater
  log "Done: Notegami $VERSION notarized, signed and published."
else
  log "Skipping upload (--no-upload). Artifacts:"
  ls -la "$WORK/$DMG" "$WORK/$TAR" "$WORK/$TAR.sig" "$WORK/latest.json"
  log "Done: Notegami $VERSION notarized and updater archive signed."
fi

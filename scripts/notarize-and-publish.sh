#!/usr/bin/env bash
#
# notarize-and-publish.sh — turn a CI-built Perch release into a notarized one,
# including the in-app updater archive, and upload it back to the GitHub Release.
#
# GitHub Actions builds Perch but cannot Apple-notarize it, so the .dmg and the
# updater archive (Perch_universal.app.tar.gz) it publishes are only ad-hoc signed.
# Run this on the release Mac after the tag build finishes:
#
#   scripts/notarize-and-publish.sh v0.5.1
#
# What it does:
#   1. Downloads Perch_<ver>_universal.dmg from the GitHub Release and extracts Perch.app.
#   2. Signs perch-cli, perch and the bundle with Developer ID + hardened runtime.
#   3. Notarizes and staples Perch.app, verifies with spctl.
#   4. Builds, signs, notarizes and staples Perch_<ver>_universal.dmg.
#   5. Packs the stapled Perch.app into Perch_universal.app.tar.gz and signs it with
#      the Tauri updater key (~/.perch-updater.key) -> Perch_universal.app.tar.gz.sig.
#   6. Writes latest.json (same platform keys as earlier releases).
#   7. Uploads the dmg, tar.gz, .sig and latest.json to the release with --clobber.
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
    -h|--help) sed -n '2,30p' "$0"; exit 0 ;;
    v*) TAG="$1"; shift ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done
[[ -n "$TAG" ]] || { echo "Usage: $0 v<version> [--no-upload] [--work-dir dir] [--notes text]" >&2; exit 2; }
[[ "$TAG" =~ ^v[0-9]+\.[0-9]+\.[0-9]+ ]] || { echo "Tag must look like v0.5.1 (got $TAG)" >&2; exit 2; }
VERSION="${TAG#v}"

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

DMG="Perch_${VERSION}_universal.dmg"
TAR="Perch_universal.app.tar.gz"

log "Checking release $TAG on $REPO"
gh release view "$TAG" -R "$REPO" --json tagName >/dev/null || die "Release $TAG not found on $REPO"

log "Downloading $DMG"
rm -f "$DMG"
gh release download "$TAG" -R "$REPO" -p "$DMG" --clobber

log "Extracting Perch.app"
MNT="$WORK/mnt"
mkdir -p "$MNT"
hdiutil attach -nobrowse -readonly -mountpoint "$MNT" "$DMG" >/dev/null
trap 'hdiutil detach "$MNT" -quiet >/dev/null 2>&1 || true' EXIT
rm -rf "$WORK/Perch.app"
ditto "$MNT/Perch.app" "$WORK/Perch.app"
hdiutil detach "$MNT" -quiet
trap - EXIT
APP="$WORK/Perch.app"

BUNDLE_VERSION="$(defaults read "$APP/Contents/Info.plist" CFBundleShortVersionString)"
[[ "$BUNDLE_VERSION" == "$VERSION" ]] || die "Downloaded app is version $BUNDLE_VERSION, expected $VERSION"
for bin in perch perch-cli; do
  [[ -f "$APP/Contents/MacOS/$bin" ]] || die "Missing Contents/MacOS/$bin in bundle"
done

# ---- sign + notarize the app -------------------------------------------------
log "Signing Perch.app with $IDENTITY"
xattr -cr "$APP" || true
for bin in perch-cli perch; do
  codesign --force --options runtime --timestamp --sign "$IDENTITY" "$APP/Contents/MacOS/$bin"
done
codesign --force --options runtime --timestamp --sign "$IDENTITY" "$APP"
codesign --verify --deep --strict --verbose=2 "$APP"

log "Notarizing Perch.app"
rm -f "$WORK/Perch-notarize.zip"
ditto -c -k --keepParent "$APP" "$WORK/Perch-notarize.zip"
notarize "$WORK/Perch-notarize.zip"
xcrun stapler staple "$APP"
xcrun stapler validate "$APP"
spctl -a -vvv --type execute "$APP"

# ---- notarized DMG -----------------------------------------------------------
log "Building $DMG"
STAGE="$WORK/dmg-stage"
rm -rf "$STAGE"
mkdir -p "$STAGE"
ditto "$APP" "$STAGE/Perch.app"
ln -s /Applications "$STAGE/Applications"
rm -f "$WORK/$DMG"
hdiutil create -volname "Perch" -srcfolder "$STAGE" -ov -format UDZO "$WORK/$DMG" >/dev/null
codesign --force --timestamp --sign "$IDENTITY" "$WORK/$DMG"

log "Notarizing $DMG"
notarize "$WORK/$DMG"
xcrun stapler staple "$WORK/$DMG"
xcrun stapler validate "$WORK/$DMG"
spctl -a -vvv --type open --context context:primary-signature "$WORK/$DMG"

# ---- updater archive from the stapled app ------------------------------------
log "Packaging notarized updater archive"
rm -f "$WORK/$TAR" "$WORK/$TAR.sig"
COPYFILE_DISABLE=1 tar -czf "$WORK/$TAR" Perch.app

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
  NOTES="$(gh release view "$TAG" -R "$REPO" --json body -q .body || true)"
fi
VERSION="$VERSION" TAG="$TAG" REPO="$REPO" NOTES="$NOTES" python3 - <<'PY'
import datetime, json, os
version, tag, repo, notes = os.environ["VERSION"], os.environ["TAG"], os.environ["REPO"], os.environ["NOTES"].strip()
with open("Perch_universal.app.tar.gz.sig", encoding="utf-8") as f:
    signature = f.read().strip()
url = f"https://github.com/{repo}/releases/download/{tag}/Perch_universal.app.tar.gz"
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
xcrun stapler validate "$VERIFY/Perch.app"
spctl -a -vvv --type execute "$VERIFY/Perch.app"

if [[ "$UPLOAD" == "1" ]]; then
  log "Uploading to release $TAG"
  gh release upload "$TAG" -R "$REPO" "$WORK/$DMG" "$WORK/$TAR" "$WORK/$TAR.sig" "$WORK/latest.json" --clobber
  gh release view "$TAG" -R "$REPO" --json assets -q '.assets[] | "\(.name)\t\(.updatedAt)"'
else
  log "Skipping upload (--no-upload). Artifacts:"
  ls -la "$WORK/$DMG" "$WORK/$TAR" "$WORK/$TAR.sig" "$WORK/latest.json"
fi

log "Done: Perch $VERSION notarized and updater archive signed."

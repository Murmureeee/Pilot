#!/usr/bin/env bash
set -euo pipefail

version=$(node -p "require('./package.json').version")
desktop_name=$(node -p "require('./package.json').desktopName")
desktop_id=${desktop_name%.desktop}
case "$(uname -m)" in
  x86_64) image_arch=x86_64; deb_arch=amd64 ;;
  aarch64) image_arch=arm64; deb_arch=arm64 ;;
  *) echo 'Expected a Linux x86_64 or ARM64 host' >&2; exit 1 ;;
esac
appimage="$PWD/dist/pilot-$version-linux-$image_arch.AppImage"
deb="$PWD/dist/pilot-$version-linux-$deb_arch.deb"

test -s "$appimage"
test -x "$appimage"
test -s "$deb"
test "$(dpkg-deb -f "$deb" Package)" = pilot
test "$(dpkg-deb -f "$deb" Conflicts)" = pi-desktop
test "$(dpkg-deb -f "$deb" Replaces)" = pi-desktop
test "$(dpkg-deb -f "$deb" Version)" = "$version"
test "$(dpkg-deb -f "$deb" Architecture)" = "$deb_arch"

scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
export TMPDIR="$scratch"
dpkg-deb -x "$deb" "$scratch/deb"

# Wayland uses the filename and WM class to identify the app to the desktop.
(cd "$scratch" && "$appimage" --appimage-extract "$desktop_name")
grep -Fxq "StartupWMClass=$desktop_id" "$scratch/squashfs-root/$desktop_name"
grep -Fxq "StartupWMClass=$desktop_id" "$scratch/deb/usr/share/applications/$desktop_name"

smoke() {
  local platform="$1"
  shift
  xvfb-run -a timeout --kill-after=10s 90s "$@" --no-sandbox --smoke \
    "--user-data-dir=$scratch/$platform" | tee "$scratch/$platform.log"
  # The AppImage extractor and Electron can interleave writes to stdout.
  node -e '
    const report = require("node:fs").readFileSync(0, "utf8").match(/SMOKE_RESULT (\{[^\r\n]*\})/);
    if (!report || JSON.parse(report[1]).ok !== true) throw new Error("Packaged Electron smoke failed");
  ' < "$scratch/$platform.log"
  echo "Verified $platform $version"
}

smoke appimage env APPIMAGE_EXTRACT_AND_RUN=1 "$appimage"
smoke deb "$scratch/deb/opt/Pilot/pilot"

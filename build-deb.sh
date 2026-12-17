#!/bin/sh
# Builds dist/powerwidget_<version>_all.deb. No root needed.
set -e
here=$(cd "$(dirname "$0")" && pwd)
uuid=powerwidget@yunkoroman
version=${1:-1.0.0}
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
ext="$stage/usr/share/gnome-shell/extensions/$uuid"

glib-compile-schemas --strict "$here/schemas"
mkdir -p "$ext" "$stage/usr/share/applications" \
    "$stage/usr/share/icons/hicolor/scalable/apps" "$stage/DEBIAN"
cp -r "$here/lib" "$here/schemas" "$ext/"
cp "$here/extension.js" "$here/prefs.js" "$here/metadata.json" "$here/stylesheet.css" "$ext/"
mkdir -p "$stage/usr/libexec" "$stage/usr/share/polkit-1/actions"
cp "$here/fan/powerwidget-fan" "$stage/usr/libexec/powerwidget-fan"
cp "$here/fan/org.powerwidget.fan.policy" "$stage/usr/share/polkit-1/actions/org.powerwidget.fan.policy"
cp "$here/powerwidget.desktop" "$stage/usr/share/applications/powerwidget.desktop"
cp "$here/powerwidget.svg" "$stage/usr/share/icons/hicolor/scalable/apps/powerwidget.svg"

cat > "$stage/DEBIAN/control" <<CTL
Package: powerwidget
Version: $version
Section: gnome
Priority: optional
Architecture: all
Depends: gnome-shell (>= 49), polkitd | policykit-1
Recommends: ddcutil
Maintainer: Roman Yunko <romanyunko96@gmail.com>
Homepage: https://github.com/YunkoRoman/PowerWidget
Description: Power draw and system rings in the GNOME Shell top bar
 Pulsing dot in the top bar, battery power and forecast, CPU/MEM/DISK
 rings and a few small tools. Port of the macOS PowerWidget.
CTL

cat > "$stage/DEBIAN/postinst" <<'POST'
#!/bin/sh
set -e
command -v gtk-update-icon-cache >/dev/null && gtk-update-icon-cache -q -t /usr/share/icons/hicolor || true
command -v update-desktop-database >/dev/null && update-desktop-database -q /usr/share/applications || true
echo "PowerWidget installed. Log out and in, then: gnome-extensions enable powerwidget@yunkoroman"
POST
chmod 755 "$stage/DEBIAN/postinst"

find "$stage" -type d -exec chmod 755 {} +
find "$stage/usr" -type f -exec chmod 644 {} +
chmod 755 "$stage/usr/libexec/powerwidget-fan"
mkdir -p "$here/dist"
out="$here/dist/powerwidget_${version}_all.deb"
fakeroot dpkg-deb --build "$stage" "$out" >/dev/null
echo "$out"

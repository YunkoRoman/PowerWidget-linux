#!/bin/sh
# Links this folder as a GNOME Shell extension and enables it. No root.
# On Wayland the shell notices a new extension only after you log out and in again.
set -e
here=$(cd "$(dirname "$0")" && pwd)
uuid=powerwidget@yunkoroman
dest="$HOME/.local/share/gnome-shell/extensions/$uuid"
glib-compile-schemas --strict "$here/schemas"
mkdir -p "$(dirname "$dest")"
ln -sfn "$here" "$dest"
python3 -I - "$uuid" <<'PY'
import ast, subprocess, sys
get = subprocess.check_output(['gsettings', 'get', 'org.gnome.shell', 'enabled-extensions'], text=True).strip()
current = [] if get.startswith('@as') else ast.literal_eval(get)
if sys.argv[1] not in current:
    subprocess.check_call(['gsettings', 'set', 'org.gnome.shell', 'enabled-extensions', str(current + [sys.argv[1]])])
PY
icons="$HOME/.local/share/icons/hicolor/scalable/apps"
mkdir -p "$icons"
cp "$here/powerwidget.svg" "$icons/powerwidget.svg"
gtk-update-icon-cache -q -t "$HOME/.local/share/icons/hicolor" 2>/dev/null || true
mkdir -p "$HOME/.local/share/applications"
cp "$here/powerwidget.desktop" "$HOME/.local/share/applications/powerwidget.desktop"
update-desktop-database "$HOME/.local/share/applications" 2>/dev/null || true
if [ "$(gsettings get org.gnome.shell disable-user-extensions)" = "true" ]; then
    echo "WARNING: user extensions are disabled. Run: gsettings set org.gnome.shell disable-user-extensions false"
fi
echo "Installed. Log out and in to load it."

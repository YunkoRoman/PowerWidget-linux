#!/bin/sh
# Installs the fan helper and its polkit rule (needs root): sudo ./install-fan.sh
set -e
here=$(cd "$(dirname "$0")" && pwd)
install -m 755 "$here/fan/powerwidget-fan" /usr/libexec/powerwidget-fan
install -m 644 "$here/fan/org.powerwidget.fan.policy" /usr/share/polkit-1/actions/org.powerwidget.fan.policy
echo "Fan helper installed."

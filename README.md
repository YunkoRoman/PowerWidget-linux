# PowerWidget for Linux

GNOME Shell 49+ port of the macOS [PowerWidget](https://github.com/YunkoRoman/PowerWidget): a pulsing dot in the top bar,
battery power and forecast, CPU/MEM/DISK rings and a few small tools. Interface in Ukrainian. No root; the only optional dependency is `ddcutil`.
Developed and tested on Ubuntu 26.04 (Wayland), Dell Latitude E5550.

## Install

    ./install.sh        # then log out and in

Remove: `gnome-extensions disable powerwidget@yunkoroman`, delete the link in
`~/.local/share/gnome-shell/extensions/` and, for the saved clipboard, `~/.local/share/powerwidget/`.

## Test

    gjs -m tests/test.js

## New GNOME versions

On a GNOME Shell newer than `TESTED` in `lib/health.js` the widget warns once that it needs an update. A feature that
fails is reported once and listed at the top of the popup; the rest keeps working. After testing a new version raise
`TESTED`, and add the version to `shell-version` in `metadata.json` if it is not there.

## Dot colours

| Colour | Meaning |
|---|---|
| green | battery is charging |
| red | on the charger, but the battery adds power |
| blue | on the charger, battery holds |
| yellow | on battery |
| grey | no data |

## Differences from the macOS app

- On the charger Linux does not report what the laptop draws, only the battery flow. No adapter input, loss or rating.
- Power is `current_now × voltage_now` of the battery from `/sys/class/power_supply`.
- Clipboard actions: paste (Ctrl+V, Ctrl+Shift+V in terminals), copy only, delete. History is text only.
- Keyboard cleaning covers the screen with an "enable keyboard" button; a short press of the power button is ignored too (holding it still powers off).
- Locking the screen disables extensions: sleep prevention turns off and the graph starts again.
- External monitor (needs `sudo apt install ddcutil`, otherwise the controls are hidden): brightness slider, and for LG
  one-way buttons for the other inputs the monitor lists in its capabilities (the current HDMI one, known from the EDID,
  is left out). (Vendor command; the LG WK95U ignores the standard one, reports a wrong current input and does not listen
  on an inactive one, so switching back is done with the monitor's joystick or from the device on the other input.)
- No launch-at-login switch (extensions load by themselves).
- Not built: CPU power from RAPL (needs root), charge limit via `charge_control_end_threshold` (needs root).

## Layout

    extension.js      loader, warns if the widget cannot start
    lib/app.js        top bar dot, popup, shortcuts
    lib/health.js     isolates broken features, update warnings (tested)
    prefs.js          preferences window
    lib/core.js       pure logic (tested)
    lib/system.js     sysfs and procfs reads
    lib/store.js      sampling, state, history
    lib/view.js       popup content
    lib/clipboard.js  history and search window
    lib/tools.js      sleep prevention, keyboard lock
    lib/monitor.js    external monitor over ddcutil

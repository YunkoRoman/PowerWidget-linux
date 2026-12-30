import * as C from '../lib/core.js';
import {F, Health, TESTED} from '../lib/health.js';
import System from 'system';

let failed = 0;
const check = (ok, msg) => { if (!ok) failed++; print(`${ok ? 'ok:  ' : 'FAIL:'} ${msg}`); };

// Real uevent captured on the Dell Latitude E5550 (on battery).
const real = C.parseUevent(`POWER_SUPPLY_STATUS=Discharging
POWER_SUPPLY_CYCLE_COUNT=0
POWER_SUPPLY_VOLTAGE_MIN_DESIGN=7600000
POWER_SUPPLY_VOLTAGE_NOW=7886000
POWER_SUPPLY_CURRENT_NOW=1865000
POWER_SUPPLY_CHARGE_FULL_DESIGN=7080000
POWER_SUPPLY_CHARGE_FULL=4538000
POWER_SUPPLY_CHARGE_NOW=4443000
POWER_SUPPLY_CAPACITY=98
`);
const t = C.parseBattery(real, false);
check(t.batMW === -14707, 'discharge power = current x voltage, negative');
check(t.percent === 98 && t.external === false, 'percent and source');
check(t.health === 64, 'health 4538/7080 rounded down');
check(Math.abs(t.fullWh - 35.786668) < 0.001, 'full energy uses the same voltage as the power, so time = charge / current');
check(t.cycles === null && t.tempC === null, 'zero cycles and missing temperature are unknown');
check(t.nowMAh === 4443 && t.maxMAh === 4538 && t.designMAh === 7080, 'capacities in mAh');
check(C.parseBattery({STATUS: 'Charging', POWER_NOW: '12000000', CAPACITY: '50'}, true).batMW === 12000, 'power_now wins, charging positive');
check(C.parseBattery({STATUS: 'Discharging', CURRENT_NOW: '-1000000', VOLTAGE_NOW: '8000000'}, false).batMW === -8000, 'firmware with negative current');
check(C.parseBattery({STATUS: 'Not charging', CURRENT_NOW: '1000', VOLTAGE_NOW: '8000000'}, true).batMW === 0, 'not charging = zero flow');
const e = C.parseBattery({STATUS: 'Full', ENERGY_FULL: '40000000', ENERGY_FULL_DESIGN: '50000000', ENERGY_NOW: '40000000', TEMP: '305', CYCLE_COUNT: '12'}, true);
check(e.fullWh === 40 && e.health === 80 && e.tempC === 30.5 && e.cycles === 12 && e.maxMAh === null, 'energy_* batteries');

check(C.nextState('holding', -1723) === 'discharging', 'discharging detected');
check(C.nextState('discharging', -200) === 'discharging', 'hysteresis keeps discharging');
check(C.nextState('discharging', -100) === 'holding', 'leaves below 150 mW');
check(C.nextState('holding', 1620) === 'charging', 'charging detected');
check(C.nextState('holding', 250) === 'holding', 'small values hold');
check(C.menuKind(null, 'holding') === 'unknown' && C.menuKind(t, 'discharging') === 'battery', 'dot: unknown, battery');
check(C.menuKind({external: true}, 'discharging') === 'notEnough' && C.menuKind({external: true}, 'charging') === 'charging' && C.menuKind({external: true}, 'holding') === 'holding', 'dot on charger');

const h = [{time: 940, batMW: 10000}, {time: 970, batMW: 10000}, {time: 1002, batMW: -8000}, {time: 1004, batMW: -9000}];
check(C.averageBattery(h, 1005, 1000, 120, 0) === -8500, 'average only after plug/unplug');
check(C.averageBattery([], 1005, 1000, 120, -7300) === -7300, 'no samples: instant value');

const f = C.estimateTime(50, 40, -10000, 'discharging');
check(f.kind === 'toEmpty' && f.minutes === 120 && f.watts === 10, 'to empty');
check(C.estimateTime(50, 40, 20000, 'charging').minutes === 60, 'to full');
check(C.estimateTime(100, 40, 5000, 'charging') === null && C.estimateTime(80, 40, 50, 'holding') === null && C.estimateTime(80, null, -5000, 'discharging') === null, 'no forecast cases');
check(C.fmtDuration(212) === '3 год 32 хв' && C.fmtDuration(45) === '45 хв' && C.fmtDuration(1500) === 'понад 24 год', 'duration');
check(C.fmtW(-14707) === '14.7' && C.fmtW(10000) === '10.0', 'watts, one decimal, no sign');

const a = C.parseCpu('cpu  100 0 50 800 50 0 0 0 0 0\ncpu0 1 1 1 1');
check(a.busy === 150 && a.total === 1000, 'cpu ticks: idle and iowait are not busy');
check(C.cpuPercent({busy: 100, total: 1000}, {busy: 150, total: 1200}) === 25, 'cpu delta');
check(C.cpuPercent({busy: 5, total: 10}, {busy: 5, total: 10}) === null, 'cpu no ticks');
check(C.memPercent('MemTotal: 1000 kB\nMemFree: 100 kB\nMemAvailable: 250 kB\n') === 75, 'memory used = total - available');
const mem = C.memBytes('MemTotal: 1000 kB\nMemFree: 100 kB\nMemAvailable: 250 kB\n');
check(mem.total === 1024000 && mem.free === 256000 && C.memBytes('') === null, 'memory total and free bytes');
check(C.formatSpace({total: 8 * 1024 ** 3, free: 3.25 * 1024 ** 3}, 1024) === '8.0 / 3.3 ГБ', 'total / free, binary');
check(C.formatSpace({total: 250e9, free: 177.4e9}, 1000) === '250 / 177 ГБ', 'big sizes without decimals');
check(C.formatSpace(null, 1000) === '', 'no size, no text');

let clips = C.addClip([], 'one', 1);
clips = C.addClip(clips, 'two', 2);
clips = C.addClip(clips, 'one', 3);
check(clips.map(c => c.text).join() === 'one,two', 'newest first, no duplicates');
check(C.addClip(clips, ' \n ', 4) === clips && C.addClip(clips, 'x'.repeat(20001), 4) === clips, 'blank and huge ignored');
let many = [];
for (let i = 0; i < 30; i++) many = C.addClip(many, `item ${i}`, i);
check(many.length === 20 && many[0].text === 'item 29', 'limit 20');
const src = C.addClip(C.addClip([], 'Hello World', 1, 'Firefox'), 'other', 2, 'Terminal');
check(C.filterClips(src, 'hello').length === 1 && C.filterClips(src, 'terminal').length === 1 && C.filterClips(src, ' ').length === 2, 'search text and app');
check(C.clipPreview('  hello\n   world  ') === 'hello world' && C.clipPreview('a'.repeat(200)).length === 91, 'preview');
check(C.parseClips('garbage').length === 0 && C.parseClips('{"a":1}').length === 0 && C.parseClips('[{"text":"a","time":1},{"x":2},null]').length === 1, 'bad history file is tolerated');
const bad = C.parseClips('[{"text":"a","time":"x","app":5}]')[0];
check(bad.app === null && bad.time === 0, 'wrong field types in the history file are cleaned');
check(C.isTerminal('org.gnome.Ptyxis') && C.isTerminal('kitty') && !C.isTerminal('firefox') && !C.isTerminal(null), 'terminals paste with Ctrl+Shift+V');

const sc = (key, mods) => C.isValidShortcut(key, new Set(mods));
check(!sc('v', []) && !sc('v', ['shift']), 'needs super/ctrl/alt');
check(!sc('v', ['ctrl']) && !sc('c', ['super']) && !sc('s', ['alt']), 'single modifier refused');
check(sc('v', ['super', 'shift']) && sc('space', ['ctrl', 'alt']), 'super+shift and two modifiers ok');
check(sc('F12', ['super']) && !sc('F12', []), 'F key needs one modifier');

// Real `ddcutil detect --terse` and `getvcp 10 --terse` output from this machine.
const detect = `Display 1
   I2C bus:          /dev/i2c-2
   DRM connector:    card0-HDMI-A-1
   drm_connector_id: 100
   Monitor:          GSM:LG HDR 4K:

Invalid display
   I2C bus:          /dev/i2c-4
   DRM connector:    card0-eDP-1
   drm_connector_id: 92
   Monitor:          LGD::

`;
const mon = C.parseDetect(detect);
check(mon.bus === 2 && mon.maker === 'GSM' && mon.model === 'LG HDR 4K', 'external monitor found, laptop panel skipped');
check(mon.connector === 'card0-HDMI-A-1', 'DRM connector of the monitor');

// Real EDID extension data blocks of the LG WK95U read over its HDMI 2 input (timings and serial cut off).
const hex = '02033b714d9022201f1203040161605d5e5f230907076d030c002000b83c20006001020367d85dc401788003e30f0003e305c000e606050152485d';
const edid = new Uint8Array([...new Array(128).fill(0), ...hex.match(/../g).map(b => parseInt(b, 16))]);
check(C.hdmiPort(edid) === 2, 'monitor input of the cable from the EDID');
check(C.hdmiPort(edid.slice(0, 128)) === null && C.hdmiPort(new Uint8Array(0)) === null, 'no HDMI block: port unknown');

// Real part of `ddcutil capabilities` output of the LG WK95U.
const caps = `   Feature: 14 (Select color preset)
      Values:
         05: 6500 K
         0b: User 1
   Feature: 60 (Input Source)
      Values:
         11: HDMI-1
         12: HDMI-2
         0f: DisplayPort-1
         10: DisplayPort-2
   Feature: AC (Horizontal frequency)
   Feature: D6 (Power mode)
      Values:
         01: DPM: On,  DPMS: Off
`;
const inputs = C.parseInputs(caps);
check(inputs.map(i => i.name).join() === 'HDMI-1,HDMI-2,DisplayPort-1,DisplayPort-2' && inputs[2].code === 0x0f, 'inputs listed by the monitor');
check(C.parseInputs('DDC communication failed').length === 0, 'no input list');
check(C.otherInputs(inputs, 2).map(i => i.name).join() === 'HDMI-1,DisplayPort-1,DisplayPort-2', 'current input has no button');
check(C.otherInputs(inputs, null).length === 4, 'current input unknown: all buttons');
check(C.parseDetect(detect.slice(detect.indexOf('Invalid'))) === null && C.parseDetect('') === null, 'no usable monitor');
const v = C.parseVcp('VCP 10 C 59 100\n');
check(v.value === 59 && v.max === 100, 'brightness value and maximum');
check(C.parseVcp('VCP 10 ERR') === null && C.parseVcp('DDC communication failed') === null && C.parseVcp('VCP 10 C 5 0') === null, 'bad brightness reply');

// compatibility warnings
const health = (version, warned = []) => {
    const shown = [], saved = [];
    const h = new Health({version, warned, notify: t => shown.push(t), log: () => {}, save: w => saved.splice(0, Infinity, ...w)});
    return {h, shown, saved};
};
const good = health(`${TESTED}.1`);
good.h.warnUntested();
check(good.shown.length === 0 && good.h.banner === '' && good.h.run(F.power, () => 5) === 5, 'tested shell: no warnings');
const boom = () => { throw new Error('x'); };
check(good.h.run(F.sleep, boom) === null && good.h.run(F.sleep, boom) === null && good.shown.length === 1, 'broken feature is reported once');
check(good.h.banner.includes(F.sleep) && !good.h.banner.includes(F.power), 'banner lists only what is broken');
const next = health(`${TESTED + 1}.0`, [`${TESTED}`, `${TESTED}:${F.sleep}`]);
next.h.warnUntested();
next.h.run(F.sleep, boom);
check(next.shown.length === 2 && next.h.banner.includes(`GNOME ${TESTED + 1}`), 'newer shell: update warning');
const again = health(`${TESTED + 1}.0`, next.saved);
again.h.warnUntested();
again.h.run(F.sleep, boom);
check(again.shown.length === 0 && again.h.banner !== '', 'after unlock: banner, no repeated notification');

print(failed ? `${failed} FAILED` : 'ALL PASSED');
System.exit(failed ? 1 : 0);

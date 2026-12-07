// Pure logic, no GNOME imports: covered by tests/test.js. Power is in mW, > 0 = into the battery.

export function parseUevent(text) {
    const out = {};
    for (const line of text.split('\n')) {
        const m = line.match(/^POWER_SUPPLY_([A-Z0-9_]+)=(.*)$/);
        if (m) out[m[1]] = m[2];
    }
    return out;
}

const num = v => v === undefined || v === '' || isNaN(Number(v)) ? null : Number(v);

export function parseBattery(u, external) {
    const status = u.STATUS ?? 'Unknown';
    const voltage = num(u.VOLTAGE_NOW);          // µV
    const current = num(u.CURRENT_NOW);          // µA
    const power = num(u.POWER_NOW);              // µW
    let mw = null;
    if (power !== null) mw = Math.abs(power) / 1000;
    else if (current !== null && voltage !== null) mw = Math.abs(current) * voltage / 1e9;
    const sign = status === 'Charging' ? 1 : status === 'Discharging' ? -1 : 0;

    // the same voltage as in the power above, so that time = charge / current
    const packV = voltage ?? num(u.VOLTAGE_MIN_DESIGN);
    const energyFull = num(u.ENERGY_FULL), chargeFull = num(u.CHARGE_FULL);
    let fullWh = null;
    if (energyFull) fullWh = energyFull / 1e6;
    else if (chargeFull && packV) fullWh = chargeFull * packV / 1e12;

    const full = energyFull || chargeFull;
    const design = energyFull ? num(u.ENERGY_FULL_DESIGN) : num(u.CHARGE_FULL_DESIGN);
    const mAh = v => v ? Math.round(v / 1000) : null;
    const temp = num(u.TEMP);                    // tenths of °C

    return {
        percent: num(u.CAPACITY) ?? 0,
        external,
        batMW: mw === null ? null : Math.round(mw * sign) || 0,
        voltageMV: voltage === null ? null : Math.round(voltage / 1000),
        currentMA: current === null ? null : Math.round(Math.abs(current) / 1000),
        fullWh,
        health: full && design ? Math.floor(full * 100 / design) : null,
        nowMAh: mAh(num(u.CHARGE_NOW)),
        maxMAh: mAh(chargeFull),
        designMAh: mAh(num(u.CHARGE_FULL_DESIGN)),
        cycles: num(u.CYCLE_COUNT) || null,
        tempC: temp === null ? null : temp / 10,
    };
}

export function nextState(prev, batMW) {
    if (prev === 'charging' && batMW >= 150) return 'charging';
    if (prev === 'discharging' && batMW <= -150) return 'discharging';
    if (batMW > 300) return 'charging';
    if (batMW < -300) return 'discharging';
    return 'holding';
}

export function menuKind(t, state) {
    if (!t) return 'unknown';
    if (!t.external) return 'battery';
    return {charging: 'charging', discharging: 'notEnough', holding: 'holding'}[state];
}

/** Times are in seconds. Only samples after `since` (the last plug/unplug) count. */
export function averageBattery(history, now, since, window, fallback) {
    const from = Math.max(now - window, since);
    const xs = history.filter(s => s.time >= from);
    return xs.length ? Math.round(xs.reduce((a, s) => a + s.batMW, 0) / xs.length) : fallback;
}

export function estimateTime(percent, fullWh, avgBatMW, state) {
    if (!fullWh) return null;
    const watts = Math.abs(avgBatMW) / 1000;
    const minutes = share => Math.round(share / 100 * fullWh / watts * 60);
    if (state === 'discharging' && avgBatMW < -100)
        return {kind: 'toEmpty', minutes: minutes(percent), watts};
    if (state === 'charging' && avgBatMW > 100 && percent < 100)
        return {kind: 'toFull', minutes: minutes(100 - percent), watts};
    return null;
}

export function fmtDuration(minutes) {
    if (minutes >= 24 * 60) return 'понад 24 год';
    if (minutes < 60) return `${Math.max(minutes, 1)} хв`;
    return `${Math.floor(minutes / 60)} год ${minutes % 60} хв`;
}

export const fmtW = mw => (Math.abs(mw) / 1000).toFixed(1);

export function parseCpu(stat) {
    // user nice system idle iowait irq softirq steal; guest time is already inside user
    const v = stat.split('\n')[0].trim().split(/\s+/).slice(1, 9).map(Number);
    const total = v.reduce((a, b) => a + b, 0);
    return {busy: total - v[3] - v[4], total};
}

export function cpuPercent(prev, now) {
    const dt = now.total - prev.total;
    if (dt <= 0 || now.busy < prev.busy) return null;
    return Math.min(100, (now.busy - prev.busy) / dt * 100);
}

export function memBytes(meminfo) {
    const get = k => Number(meminfo.match(new RegExp(`^${k}:\\s+(\\d+)`, 'm'))?.[1]);
    const total = get('MemTotal'), available = get('MemAvailable');
    return total && !isNaN(available) ? {total: total * 1024, free: available * 1024} : null;
}

/** "total / free" in gigabytes; base is 1024 for memory, 1000 for disks (as the system tools count). */
export function formatSpace(space, base) {
    if (!space) return '';
    const gb = bytes => {
        const v = bytes / base ** 3;
        return v.toFixed(v < 100 ? 1 : 0);
    };
    return `${gb(space.total)} / ${gb(space.free)} ГБ`;
}

export function memPercent(meminfo) {
    const m = memBytes(meminfo);
    return m ? (m.total - m.free) / m.total * 100 : null;
}

/** Newest first, no duplicates, blank or huge texts are ignored. */
export function addClip(list, text, time, app = null, limit = 20, maxChars = 20000) {
    if (!text || !text.trim() || text.length > maxChars) return list;
    return [{text, time, app}, ...list.filter(c => c.text !== text)].slice(0, limit);
}

export function filterClips(list, query) {
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter(c => c.text.toLowerCase().includes(q) || c.app?.toLowerCase().includes(q));
}

export function clipPreview(s, max = 90) {
    const one = s.split(/\s+/).filter(Boolean).join(' ');
    return one.length > max ? `${one.slice(0, max)}…` : one;
}

export function parseClips(json) {
    try {
        const list = JSON.parse(json);
        if (!Array.isArray(list)) return [];
        return list.filter(c => typeof c?.text === 'string').slice(0, 20).map(c => ({
            text: c.text,
            time: Number.isFinite(c.time) ? c.time : 0,
            app: typeof c.app === 'string' ? c.app : null,
        }));
    } catch {
        return [];
    }
}

export const isTerminal = wmClass =>
    /terminal|console|ptyxis|kitty|alacritty|foot|wezterm|ghostty|konsole|xterm|tilix/i.test(wmClass ?? '');

/** A global shortcut must not steal typing or the usual editing keys. mods: Set of ctrl, alt, super, shift. */
export function isValidShortcut(key, mods) {
    const main = ['ctrl', 'alt', 'super'].filter(m => mods.has(m)).length;
    if (main === 0) return false;
    if (/^F([1-9]|1[0-2])$/.test(key)) return true;
    return main >= 2 || (mods.has('super') && mods.has('shift'));
}

/** First monitor that answers DDC in `ddcutil detect --terse` ("Invalid display" blocks are skipped). */
export function parseDetect(text) {
    for (const block of text.split(/\n\s*\n/)) {
        if (!/^Display \d+/.test(block.trim())) continue;
        const bus = block.match(/I2C bus:\s+\/dev\/i2c-(\d+)/);
        const id = block.match(/Monitor:\s+([^:\n]*):([^:\n]*):/);
        const connector = block.match(/DRM connector:\s+(\S+)/)?.[1] ?? '';
        if (bus) return {bus: Number(bus[1]), connector, maker: id?.[1] ?? '', model: id?.[2] ?? ''};
    }
    return null;
}

/**
 * Which HDMI input of the monitor the cable is in: first number of the CEC physical address
 * in the HDMI vendor block of the EDID. Null if there is none (e.g. DisplayPort).
 */
export function hdmiPort(edid) {
    for (let base = 128; base < edid.length; base += 128) {
        if (edid[base] !== 0x02) continue;  // CTA-861 extension
        for (let i = base + 4; i < base + edid[base + 2]; i += (edid[i] & 31) + 1) {
            const vendor = edid[i] >> 5 === 3 && edid[i + 1] === 0x03 && edid[i + 2] === 0x0c && edid[i + 3] === 0;
            if (vendor && edid[i + 4] >> 4) return edid[i + 4] >> 4;
        }
    }
    return null;
}

/** Input list (feature 0x60) from `ddcutil capabilities`: [{code, name}]. */
export function parseInputs(text) {
    const block = text.match(/Feature: 60 .*\n\s*Values:\n((?:\s+[0-9a-f]{2}: .*\n?)+)/i)?.[1] ?? '';
    return [...block.matchAll(/([0-9a-f]{2}): (.+)/gi)].map(m => ({code: parseInt(m[1], 16), name: m[2].trim()}));
}

/** Inputs to offer: all but the HDMI one our cable is in (port is null if unknown). */
export function otherInputs(inputs, port) {
    return inputs.filter(i => i.name !== `HDMI-${port}`);
}

/** `getvcp <code> --terse` of a continuous feature: "VCP 10 C <value> <max>". */
export function parseVcp(text) {
    const m = text.match(/^VCP \w+ C (\d+) (\d+)/m);
    return m && Number(m[2]) > 0 ? {value: Number(m[1]), max: Number(m[2])} : null;
}

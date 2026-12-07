// Reads from sysfs and procfs. No root needed.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as C from './core.js';

const SUPPLY = '/sys/class/power_supply';

function read(path) {
    try {
        const [, bytes] = GLib.file_get_contents(path);
        return new TextDecoder().decode(bytes);
    } catch {
        return null;
    }
}

/** The battery files are slow ACPI calls (milliseconds), so they are read off the main thread. */
function readAsync(path) {
    return new Promise(resolve => {
        Gio.File.new_for_path(path).load_contents_async(null, (file, res) => {
            try {
                const [, bytes] = file.load_contents_finish(res);
                resolve(new TextDecoder().decode(bytes));
            } catch {
                resolve(null);
            }
        });
    });
}

function supplies() {
    try {
        const dir = GLib.Dir.open(SUPPLY, 0);
        const names = [];
        let name;
        while ((name = dir.read_name()) !== null) names.push(name);
        dir.close();
        return names.sort();
    } catch {
        return [];
    }
}

/** First system battery (mice and headsets report scope=Device). null if there is none. */
export async function readPower() {
    let battery = null, mains = null;
    for (const name of supplies()) {
        const base = `${SUPPLY}/${name}`;
        const type = (await readAsync(`${base}/type`))?.trim();
        if (type === 'Mains')
            mains = (await readAsync(`${base}/online`))?.trim() === '1' || mains === true;
        else if (type === 'Battery' && !battery && (await readAsync(`${base}/scope`))?.trim() !== 'Device')
            battery = await readAsync(`${base}/uevent`);
    }
    if (!battery) return null;
    const u = C.parseUevent(battery);
    return C.parseBattery(u, mains ?? u.STATUS !== 'Discharging');
}

export class Usage {
    constructor() {
        this._prev = null;
        this._cpu = null;
    }

    read() {
        const stat = read('/proc/stat');
        if (stat) {
            const now = C.parseCpu(stat);
            // under ~50 ms of CPU time the percentage is noise: keep the previous one
            if (!this._prev || now.total - this._prev.total >= 20) {
                if (this._prev) this._cpu = C.cpuPercent(this._prev, now);
                this._prev = now;
            }
        }
        const meminfo = read('/proc/meminfo');
        let disk = null, diskSpace = null;
        try {
            const info = Gio.File.new_for_path('/').query_filesystem_info('filesystem::size,filesystem::free', null);
            const size = info.get_attribute_uint64('filesystem::size');
            if (size) {
                diskSpace = {total: size, free: info.get_attribute_uint64('filesystem::free')};
                disk = (size - diskSpace.free) / size * 100;
            }
        } catch {}
        return {cpu: this._cpu, mem: meminfo ? C.memPercent(meminfo) : null, disk,
            memSpace: meminfo ? C.memBytes(meminfo) : null, diskSpace};
    }
}

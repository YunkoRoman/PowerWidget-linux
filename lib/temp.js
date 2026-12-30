// CPU temperature from sysfs (no root).
import GLib from 'gi://GLib';

function read(path) {
    try {
        const [, bytes] = GLib.file_get_contents(path);
        return new TextDecoder().decode(bytes).trim();
    } catch {
        return null;
    }
}

function findHwmon(name) {
    for (let i = 0; i < 20; i++)
        if (read(`/sys/class/hwmon/hwmon${i}/name`) === name) return `/sys/class/hwmon/hwmon${i}`;
    return null;
}

export class CpuTemp {
    constructor() {
        this._cpu = findHwmon('coretemp');
        this._dell = findHwmon('dell_smm');
    }

    /** CPU package temperature in °C, or null. */
    read() {
        const v = read(this._cpu ? `${this._cpu}/temp1_input` : '/sys/class/thermal/thermal_zone8/temp')
            ?? (this._dell ? read(`${this._dell}/temp1_input`) : null);
        return v === null || isNaN(Number(v)) ? null : Number(v) / 1000;
    }
}

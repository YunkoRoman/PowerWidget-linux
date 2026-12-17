// CPU temperature (sysfs, no root) and the Dell fan. Writing the fan needs root, so it goes through the
// powerwidget-fan helper with pkexec (see fan/ and install.sh).
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const HELPER = '/usr/libexec/powerwidget-fan';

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

export class Fan {
    constructor() {
        this._cpu = findHwmon('coretemp');
        this._dell = findHwmon('dell_smm');
        this.available = !!this._dell && read(`${this._dell}/pwm1`) !== null;
        this.canControl = this.available && GLib.file_test(HELPER, GLib.FileTest.IS_EXECUTABLE);
        this.error = '';
        this.onChange = () => {};
        this._busy = false;
        this._wanted = null;
    }

    /** CPU package temperature in °C, or null. */
    cpuTemp() {
        const v = read(this._cpu ? `${this._cpu}/temp1_input` : '/sys/class/thermal/thermal_zone8/temp')
            ?? (this._dell ? read(`${this._dell}/temp1_input`) : null);
        return v === null || isNaN(Number(v)) ? null : Number(v) / 1000;
    }

    /** {rpm, max, percent: of the maximum RPM, auto} or null. */
    state() {
        if (!this.available) return null;
        const rpm = Number(read(`${this._dell}/fan1_input`)), max = Number(read(`${this._dell}/fan1_max`)) || 0;
        return {rpm, max, percent: max ? Math.min(100, Math.round(rpm / max * 100)) : 0,
            auto: read(`${this._dell}/pwm1_enable`) === '2'};
    }

    /** value: 'auto' or 0..100 (percent of the maximum). One helper at a time, only the newest value is kept. */
    set(value) {
        this._wanted = value === 'auto' ? 'auto' : `${Math.round(Math.min(Math.max(value, 0), 100) * 2.55)}`;
        this._run();
    }

    _run() {
        if (this._busy || this._wanted === null) return;
        const arg = this._wanted;
        this._wanted = null;
        this._busy = true;
        try {
            const proc = Gio.Subprocess.new(['pkexec', HELPER, arg], Gio.SubprocessFlags.STDERR_PIPE);
            proc.communicate_utf8_async(null, null, (p, res) => {
                this._busy = false;
                try {
                    const [, , err] = p.communicate_utf8_finish(res);
                    this.error = p.get_successful() ? '' : (err.trim() || 'Не вдалося змінити вентилятор.');
                } catch (e) {
                    this.error = `${e.message}`;
                }
                this.onChange();
                this._run();
            });
        } catch (e) {
            this._busy = false;
            this.error = `${e.message}`;
            this.onChange();
        }
    }

    destroy() {
        this.onChange = () => {};
        this._wanted = null;
    }
}

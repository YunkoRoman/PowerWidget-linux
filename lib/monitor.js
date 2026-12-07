// External monitor over DDC/CI with the ddcutil command. Everything is asynchronous: a DDC call takes seconds.
import Gio from 'gi://Gio';
import * as C from './core.js';

// LG ignores the standard input feature (0x60). This vendor command works on the LG WK95U.
// 0x90 = HDMI 1, 0x91 = HDMI 2. The monitor does not listen on an inactive input, so this is one way.
const LG_HDMI1 = ['setvcp', '0xF4', '0x90', '--i2c-source-addr=x50', '--noverify'];

export class Monitor {
    constructor() {
        this.info = null;          // {bus, maker, model}
        this.brightness = null;    // percent
        this.onChange = () => {};
        this._max = 100;
        this._busy = false;
        this._wanted = null;
        this._cancellable = new Gio.Cancellable();
    }

    get canSwitch() {
        return this.info?.maker === 'GSM';
    }

    /** Resolves with stdout, or null on any failure (including ddcutil not installed). */
    _run(args) {
        return new Promise(resolve => {
            try {
                const proc = Gio.Subprocess.new(['timeout', '20', 'ddcutil', ...args],
                    Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
                proc.communicate_utf8_async(null, this._cancellable, (p, res) => {
                    try {
                        const [, out] = p.communicate_utf8_finish(res);
                        resolve(p.get_successful() ? out : null);
                    } catch {
                        p.force_exit();
                        resolve(null);
                    }
                });
            } catch {
                resolve(null);
            }
        });
    }

    /** Looks for the monitor and reads its brightness. */
    async refresh() {
        if (this._busy) return;
        this._busy = true;
        const detected = await this._run(['detect', '--terse']);
        const info = detected === null ? null : C.parseDetect(detected);
        const reply = info ? await this._run(['--bus', `${info.bus}`, 'getvcp', '10', '--terse']) : null;
        const vcp = reply === null ? null : C.parseVcp(reply);
        this._busy = false;
        if (this._cancellable.is_cancelled()) return;
        this.info = info;
        this._max = vcp?.max ?? 100;
        this.brightness = vcp ? Math.round(vcp.value / vcp.max * 100) : null;
        this.onChange();
        this._write();
    }

    /** One write at a time; while it runs only the newest slider value is kept. */
    setBrightness(percent) {
        this.brightness = Math.round(percent);
        this._wanted = this.brightness;
        this._write();
    }

    async _write() {
        if (this._busy || this._wanted === null || !this.info) return;
        this._busy = true;
        const value = Math.round(this._wanted / 100 * this._max);
        this._wanted = null;
        await this._run(['--bus', `${this.info.bus}`, 'setvcp', '10', `${value}`, '--noverify']);
        this._busy = false;
        if (!this._cancellable.is_cancelled()) this._write();
    }

    /** Hands the screen to whatever is on HDMI 1. Resolves false if the command could not be sent. */
    async switchToHdmi1() {
        if (!this.canSwitch) return false;
        return await this._run(['--bus', `${this.info.bus}`, ...LG_HDMI1]) !== null;
    }

    destroy() {
        this.onChange = () => {};
        this._wanted = null;
        this._cancellable.cancel();
    }
}

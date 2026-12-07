// External monitor over DDC/CI with the ddcutil command. Everything is asynchronous: a DDC call takes seconds.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as C from './core.js';

// LG ignores the standard input feature (0x60). This vendor command works on the LG WK95U.
// Keys are the standard 0x60 codes the monitor lists, values are LG's own codes for the same inputs.
// The monitor does not listen on an inactive input, so switching is one way.
const LG_INPUT = {0x11: '0x90', 0x12: '0x91', 0x0f: '0xD0', 0x10: '0xD1'};

function readPort(connector) {
    try {
        const [, bytes] = GLib.file_get_contents(`/sys/class/drm/${connector}/edid`);
        return C.hdmiPort(bytes);
    } catch {
        return null;
    }
}

export class Monitor {
    constructor() {
        this.info = null;          // {bus, connector, maker, model}
        this.port = null;          // HDMI input of the monitor our cable is in
        this.brightness = null;    // percent
        this._inputs = [];         // [{code, name}] listed by the monitor
        this.onChange = () => {};
        this._max = 100;
        this._busy = false;
        this._wanted = null;
        this._cancellable = new Gio.Cancellable();
    }

    /** Inputs that can be switched to. */
    get targets() {
        if (this.info?.maker !== 'GSM') return [];
        return C.otherInputs(this._inputs, this.port).filter(i => i.code in LG_INPUT);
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
        // The input list takes seconds to read and does not change, so it is read once per monitor.
        const key = info ? `${info.bus} ${info.maker} ${info.model}` : '';
        if (info && (key !== this._inputsKey || !this._inputs.length)) {
            this._inputs = C.parseInputs(await this._run(['--bus', `${info.bus}`, 'capabilities']) ?? '');
            this._inputsKey = key;
        }
        this._busy = false;
        if (this._cancellable.is_cancelled()) return;
        this.info = info;
        this.port = info ? readPort(info.connector) : null;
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

    /** Hands the screen to another input. Resolves false if the command could not be sent. */
    async switchInput(code) {
        if (!this.targets.some(i => i.code === code)) return false;
        return await this._run(['--bus', `${this.info.bus}`, 'setvcp', '0xF4', LG_INPUT[code],
            '--i2c-source-addr=x50', '--noverify']) !== null;
    }

    destroy() {
        this.onChange = () => {};
        this._wanted = null;
        this._cancellable.cancel();
    }
}

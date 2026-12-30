// Power sampling: current reading, state, 15 minute history.
import GLib from 'gi://GLib';
import * as C from './core.js';
import {readPower} from './system.js';

export const HISTORY_SPAN = 15 * 60;
const IDLE_S = 5, LIVE_S = 1;

export class PowerStore {
    constructor(onChange, onError) {
        this._onChange = onChange;
        this._onError = onError;
        this.t = null;
        this.state = 'holding';
        this.history = [];
        this._since = 0;
        this._timer = 0;
        this._reading = false;
        this._destroyed = false;
        this._schedule(IDLE_S);
    }

    /** Sample every second while the popup is open, every 5 s otherwise. */
    setLive(live) {
        this._schedule(live ? LIVE_S : IDLE_S);
    }

    _schedule(seconds) {
        if (this._destroyed) return;
        if (this._timer) GLib.source_remove(this._timer);
        this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
            this.sample().catch(this._onError);
            return GLib.SOURCE_CONTINUE;
        });
        this.sample().catch(this._onError);
    }

    _now() {
        // wall clock: unlike the monotonic one it counts suspend, so old samples age out
        return GLib.get_real_time() / 1e6;
    }

    async sample() {
        if (this._reading) return;
        this._reading = true;
        let t;
        try {
            t = await readPower();
        } finally {
            this._reading = false;
        }
        if (this._destroyed) return;
        const now = this._now();
        if (this.t && t && this.t.external !== t.external) {
            this._since = now;
            this.state = 'holding';
        }
        this.t = t;
        if (t && t.batMW !== null) {
            // at most one history point per second, however often sample() is called
            if (!this.history.length || now - this.history.at(-1).time >= 0.9)
                this.history.push({time: now, batMW: t.batMW, external: t.external});
            this.history = this.history.filter(s => s.time >= now - HISTORY_SPAN);
            this.state = C.nextState(this.state, C.averageBattery(this.history, now, this._since, 30, t.batMW));
        }
        this._onChange();
    }

    get now() {
        return this._now();
    }

    get kind() {
        return C.menuKind(this.t, this.state);
    }

    /** Uses a 2 minute average: a single reading jumps too much for a time estimate. */
    get forecast() {
        const t = this.t;
        if (!t || t.batMW === null) return null;
        const avg = C.averageBattery(this.history, this._now(), this._since, 120, t.batMW);
        return C.estimateTime(t.percent, t.fullWh, avg, this.state);
    }

    destroy() {
        this._destroyed = true;
        if (this._timer) GLib.source_remove(this._timer);
        this._timer = 0;
        this._onChange = () => {};
    }
}

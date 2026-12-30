// "No sleep" (session inhibitor) and keyboard cleaning (modal grab).
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Layout from 'resource:///org/gnome/shell/ui/layout.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const SM = ['org.gnome.SessionManager', '/org/gnome/SessionManager', 'org.gnome.SessionManager'];
const INHIBIT_SUSPEND = 4, INHIBIT_IDLE = 8;
const LOCK_SECONDS = 120;

export class SleepGuard {
    constructor() {
        this.isOn = false;
        this._cookie = null;
        this._pending = false;
        this.onChange = () => {};
        this.onError = () => {};
    }

    set(on) {
        this.isOn = on;
        this._sync();
        this.onChange();
    }

    /** Brings the session manager in line with isOn; safe against quick toggling. */
    _sync() {
        if (this._pending) return;
        if (this.isOn && this._cookie === null) {
            this._pending = true;
            Gio.DBus.session.call(...SM, 'Inhibit',
                new GLib.Variant('(susu)', ['PowerWidget', 0, 'Заборона сну', INHIBIT_SUSPEND | INHIBIT_IDLE]),
                new GLib.VariantType('(u)'), Gio.DBusCallFlags.NONE, -1, null, (bus, res) => {
                    this._pending = false;
                    try {
                        [this._cookie] = bus.call_finish(res).deepUnpack();
                    } catch (e) {
                        this.onError(e);
                        this.isOn = false;
                        this.onChange();
                    }
                    this._sync();
                });
        } else if (!this.isOn && this._cookie !== null) {
            Gio.DBus.session.call(...SM, 'Uninhibit', new GLib.Variant('(u)', [this._cookie]),
                null, Gio.DBusCallFlags.NONE, -1, null, null);
            this._cookie = null;
        }
    }

    destroy() {
        this.onChange = this.onError = () => {};
        this.set(false);
    }
}

export class KeyboardLock {
    constructor() {
        this._overlay = null;
        this._grab = null;
        this._timer = 0;
    }

    /** Returns false if the keyboard could not be grabbed. The mouse keeps working. */
    start() {
        if (this._overlay) return true;
        const overlay = new St.Widget({reactive: true, style_class: 'pw-lock', layout_manager: new Clutter.BinLayout()});
        overlay.add_constraint(new Clutter.BindConstraint({source: global.stage, coordinate: Clutter.BindCoordinate.ALL}));
        const box = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL, style_class: 'pw-lock-box',
            x_expand: true, y_expand: true, x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER,
        });
        const title = new St.Label({text: 'Клавіатура вимкнена, можна протирати', style_class: 'pw-lock-title'});
        const left = new St.Label({style_class: 'pw-lock-time'});
        const button = new St.Button({label: 'Увімкнути клавіатуру', style_class: 'pw-lock-button', x_align: Clutter.ActorAlign.CENTER});
        button.connect('clicked', () => this.stop());
        for (const child of [title, left, button]) box.add_child(child);
        const area = new St.Widget({layout_manager: new Clutter.BinLayout()});
        area.add_constraint(new Layout.MonitorConstraint({primary: true}));
        area.add_child(box);
        overlay.add_child(area);
        for (const signal of ['key-press-event', 'key-release-event'])
            overlay.connect(signal, () => Clutter.EVENT_STOP);

        this._overlay = overlay;   // set before anything can throw, so that stop() cleans up
        Main.layoutManager.addTopChrome(overlay);
        // ActionMode.NONE: no shell or window manager shortcut fires while the grab is held
        const grab = this._grab = Main.pushModal(overlay, {actionMode: Shell.ActionMode.NONE});
        // GNOME 50 replaced get_seat_state() with is_revoked()
        const held = grab.get_seat_state ? grab.get_seat_state() & Clutter.GrabState.KEYBOARD : !grab.is_revoked();
        if (!held) {
            this.stop();
            return false;
        }
        overlay.grab_key_focus();

        // counted from a deadline, not from timer ticks
        // wall clock, so a suspend does not extend the lock
        const deadline = GLib.get_real_time() + LOCK_SECONDS * 1e6;
        const tick = () => {
            const s = Math.ceil((deadline - GLib.get_real_time()) / 1e6);
            if (s <= 0) {
                this._timer = 0;
                this.stop();
                return GLib.SOURCE_REMOVE;
            }
            left.text = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
            return GLib.SOURCE_CONTINUE;
        };
        tick();
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, tick);
        return true;
    }

    stop() {
        if (this._timer) GLib.source_remove(this._timer);
        this._timer = 0;
        const grab = this._grab, overlay = this._overlay;
        this._grab = this._overlay = null;
        try {
            if (grab) Main.popModal(grab);
        } finally {
            overlay?.destroy();   // also takes it out of the chrome
        }
    }
}

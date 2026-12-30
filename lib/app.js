// Top bar dot, popup and shortcuts.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {ClipboardHistory} from './clipboard.js';
import {CpuTemp} from './temp.js';
import {F} from './health.js';
import {Monitor} from './monitor.js';
import {PowerStore} from './store.js';
import {Usage} from './system.js';
import {KeyboardLock, SleepGuard} from './tools.js';
import {COLORS, View} from './view.js';

const SHORTCUTS = ['shortcut-clipboard', 'shortcut-popup', 'shortcut-sleep'];
const TITLES = {
    unknown: 'Немає даних', battery: 'Від батареї', holding: 'Від мережі, батарея тримає заряд',
    charging: 'Заряджається', notEnough: 'Зарядці не вистачає: батарея додає',
};

export class App {
    constructor(extension, settings, health) {
        this._extension = extension;
        this._settings = settings;
        this._health = health;
    }

    enable() {
        const h = this._health;
        this._view = null;
        this._kind = null;
        this._pulseTimer = 0;

        this._indicator = new PanelMenu.Button(0.5, 'PowerWidget', false);
        this._dot = new St.Widget({style_class: 'pw-dot', y_align: Clutter.ActorAlign.CENTER});
        this._indicator.add_child(this._dot);
        this._item = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
        this._indicator.menu.addMenuItem(this._item);

        h.run(F.rings, () => {
            this._usage = new Usage();
            this._usage.read();   // first CPU snapshot
            this._temp = new CpuTemp();
        });
        this._sleep = new SleepGuard();
        this._sleep.onError = e => h.fail(F.sleep, e);
        this._lock = new KeyboardLock();
        this._monitor = new Monitor();
        this._clips = h.run(F.clipboard, () => new ClipboardHistory(this._settings, h));
        this._store = new PowerStore(() => this._onSample(), e => h.fail(F.power, e));
        this._sleep.onChange = () => this._indicator.menu.isOpen && this._view?.changed(1);
        if (this._clips) this._clips.onChange = () => this._indicator.menu.isOpen && this._view?.changed(2);
        this._monitor.onChange = () => this._indicator.menu.isOpen && this._view?.changed(1);

        this._openId = this._indicator.menu.connect('open-state-changed', (_menu, open) => (open ? this._open() : this._close()));
        Main.panel.addToStatusArea(this._extension.uuid, this._indicator);
        this._onSample();

        this._pulseId = this._settings.connect('changed::pulse', () => this._pulse());
        this._pulse();

        const actions = {
            'shortcut-clipboard': () => this._clips?.toggleWindow(),
            'shortcut-popup': () => this._indicator.menu.toggle(),
            'shortcut-sleep': () => this._toggleSleep(),
        };
        for (const name of SHORTCUTS) {
            h.run(F.shortcuts, () => Main.wm.addKeybinding(name, this._settings, Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
                Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW | Shell.ActionMode.POPUP, actions[name]));
        }
    }

    _toggleSleep() {
        this._health.run(F.sleep, () => this._sleep.set(!this._sleep.isOn));
        Main.osdWindowManager.showAll(Gio.ThemedIcon.new('weather-clear-night-symbolic'),
            this._sleep.isOn ? 'Заборона сну увімкнена' : 'Заборона сну вимкнена');
    }

    _onSample() {
        if (!this._store) return;
        const kind = this._store.kind;
        if (kind !== this._kind) {
            this._kind = kind;
            this._dot.style = `background-color: ${COLORS[kind]};`;
            this._indicator.accessible_name = `PowerWidget: ${TITLES[kind]}`;
        }
        if (this._indicator.menu.isOpen) this._view?.tick();
    }

    /** 10 fps opacity pulse, as in the macOS app. */
    _pulse() {
        if (this._pulseTimer) GLib.source_remove(this._pulseTimer);
        this._pulseTimer = 0;
        this._dot.opacity = 255;
        if (!this._settings.get_boolean('pulse')) return;
        this._pulseTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => {
            const phase = GLib.get_monotonic_time() / 1e6 % 2 / 2;
            this._dot.opacity = Math.round(255 * (0.7 + 0.3 * Math.cos(phase * 2 * Math.PI)));
            return GLib.SOURCE_CONTINUE;
        });
    }

    _open() {
        this._health.run(F.view, () => {
            this._view ??= this._createView();
            this._view.opened();
        });
        this._store.setLive(true);
    }

    _createView() {
        const view = new View({
            store: this._store,
            usage: this._usage,
            temp: this._temp,
            clips: this._clips,
            sleep: this._sleep,
            monitor: this._monitor,
            lockKeyboard: () => this._lockKeyboard(),
            openPreferences: () => this._extension.openPreferences(),
            close: () => this._indicator.menu.close(),
            health: this._health,
            openUpdates: () => Gio.AppInfo.launch_default_for_uri(this._extension.metadata.url,
                global.create_app_launch_context(0, -1)),
        });
        this._item.add_child(view.actor);
        return view;
    }

    _close() {
        this._view?.closed();
        this._store.setLive(false);
    }

    _lockKeyboard() {
        this._indicator.menu.close(false);
        // after the menu has released its own grab
        if (this._lockIdle) return;
        this._lockIdle = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._lockIdle = 0;
            const locked = this._health.run(F.keyboard, () => this._lock.start());
            // failed half way: never leave the screen covered or the keyboard grabbed
            if (locked === null) this._health.run(F.keyboard, () => this._lock.stop());
            else if (!locked) Main.notify('PowerWidget', 'Не вдалося перехопити клавіатуру. Спробуйте ще раз.');
            return GLib.SOURCE_REMOVE;
        });
    }

    disable() {
        // one failing step must not leave the rest behind
        const steps = [
            // first: destroying an open menu would otherwise call back into half destroyed objects
            () => this._openId && this._indicator.menu.disconnect(this._openId),
            ...SHORTCUTS.map(name => () => Main.wm.removeKeybinding(name)),
            () => this._pulseTimer && GLib.source_remove(this._pulseTimer),
            () => this._lockIdle && GLib.source_remove(this._lockIdle),
            () => this._pulseId && this._settings.disconnect(this._pulseId),
            () => this._lock?.stop(),
            () => this._sleep?.destroy(),
            () => this._clips?.destroy(),
            () => this._monitor?.destroy(),
            () => this._store?.destroy(),
            () => this._indicator?.destroy(),
        ];
        for (const step of steps) {
            try {
                step();
            } catch (e) {
                logError(e, 'PowerWidget: disable');
            }
        }
        this._pulseTimer = this._lockIdle = this._openId = this._pulseId = 0;
        this._view = this._lock = this._sleep = this._monitor = this._temp = this._clips = this._store = this._indicator = null;
        this._dot = this._item = this._usage = this._settings = null;
    }
}

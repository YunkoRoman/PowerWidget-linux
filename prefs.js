import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import {isValidShortcut} from './lib/core.js';

const SHORTCUTS = [
    ['shortcut-clipboard', 'Вікно історії буфера'],
    ['shortcut-popup', 'Відкрити віджет'],
    ['shortcut-sleep', 'Заборона сну: увімк/вимк'],
];

export default class PowerWidgetPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const page = new Adw.PreferencesPage();
        window.add(page);

        const keys = new Adw.PreferencesGroup({
            title: 'Скорочення клавіш',
            description: 'Super+Shift+клавіша, дві з Ctrl, Alt, Super або F-клавіша з одним із них. Esc скасовує, Backspace стирає.',
        });
        for (const [key, title] of SHORTCUTS) keys.add(this._shortcutRow(window, settings, key, title));
        page.add(keys);

        const other = new Adw.PreferencesGroup({title: 'Інше'});
        for (const [key, title, subtitle] of [
            ['clipboard-history', 'Історія буфера обміну', 'Лише текст, до 20 записів'],
            ['pulse', 'Пульсація крапки', 'Вимкніть, щоб заощадити трохи процесора'],
        ]) {
            const row = new Adw.SwitchRow({title, subtitle});
            settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
            other.add(row);
        }
        page.add(other);
    }

    _shortcutRow(window, settings, key, title) {
        const row = new Adw.ActionRow({title, activatable: true});
        const label = new Gtk.ShortcutLabel({disabled_text: 'Не задано', valign: Gtk.Align.CENTER});
        row.add_suffix(label);
        const show = () => (label.accelerator = settings.get_strv(key)[0] ?? '');
        const id = settings.connect(`changed::${key}`, show);
        window.connect('close-request', () => {
            settings.disconnect(id);
            return false;
        });
        show();
        row.connect('activated', () => this._record(window, settings, key, title));
        return row;
    }

    _record(window, settings, key, title) {
        const dialog = new Adw.Dialog({title, content_width: 360, content_height: 200});
        const status = new Adw.StatusPage({title: 'Натисніть комбінацію', focusable: true});
        dialog.set_child(status);
        const controller = new Gtk.EventControllerKey({propagation_phase: Gtk.PropagationPhase.CAPTURE});
        controller.connect('key-pressed', (_c, keyval, keycode, state) => {
            let mods = state & Gtk.accelerator_get_default_mod_mask();
            if (!mods && keyval === Gdk.KEY_Escape) {
                dialog.close();
                return true;
            }
            if (!mods && keyval === Gdk.KEY_BackSpace) {
                settings.set_strv(key, []);
                dialog.close();
                return true;
            }
            // the key of the first (Latin) layout, so the shortcut works whatever layout is active now
            const [ok, latin] = Gdk.Display.get_default().translate_key(keycode, 0, 0);
            const value = ok ? latin : Gdk.keyval_to_lower(keyval);
            const names = new Set();
            if (mods & Gdk.ModifierType.CONTROL_MASK) names.add('ctrl');
            if (mods & Gdk.ModifierType.ALT_MASK) names.add('alt');
            if (mods & Gdk.ModifierType.SUPER_MASK) names.add('super');
            if (mods & Gdk.ModifierType.SHIFT_MASK) names.add('shift');
            if (!Gtk.accelerator_valid(value, mods)) return true;   // a modifier alone
            if (!isValidShortcut(Gdk.keyval_name(value), names)) {
                status.description = 'Ця комбінація зламала б звичайний набір тексту.';
                return true;
            }
            const accel = Gtk.accelerator_name(value, mods);
            if (SHORTCUTS.some(([other]) => other !== key && settings.get_strv(other)[0] === accel)) {
                status.description = 'Уже зайнята іншою дією PowerWidget.';
                return true;
            }
            settings.set_strv(key, [accel]);
            dialog.close();
            return true;
        });
        dialog.add_controller(controller);
        // without this the compositor takes Super combinations before the dialog sees them
        const surface = window.get_surface();
        surface.inhibit_system_shortcuts(null);
        dialog.connect('closed', () => surface.restore_system_shortcuts());
        dialog.present(window);
        status.grab_focus();
    }
}

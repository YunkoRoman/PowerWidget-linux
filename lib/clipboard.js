// Clipboard history (text only) and the search window.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';
import * as C from './core.js';
import {F} from './health.js';

const DIR = `${GLib.get_user_data_dir()}/powerwidget`;
const FILE = `${DIR}/clipboard.json`;
const MAX_BYTES = 80004;   // 20000 characters of up to 4 bytes, plus one to notice overflow
const SECRET_TYPE = 'x-kde-passwordManagerHint';
const KEY_LEFTCTRL = 29, KEY_LEFTSHIFT = 42, KEY_V = 47;   // evdev codes, independent of the layout

export class ClipboardHistory {
    constructor(settings, health) {
        this._health = health;
        this._settings = settings;
        this._clipboard = St.Clipboard.get_default();
        this._selection = global.display.get_selection();
        this._ownerId = 0;
        this._settingId = settings.connect('changed::clipboard-history', () => this._watch());
        this.items = this._load();
        this.onChange = () => {};
        this._dialog = null;
        this._pasteTimer = 0;
        this._keyboard = null;
        this._watch();
    }

    get enabled() {
        return this._settings.get_boolean('clipboard-history');
    }

    setEnabled(on) {
        this._settings.set_boolean('clipboard-history', on);
    }

    get hasStored() {
        return this.items.length > 0 || GLib.file_test(FILE, GLib.FileTest.EXISTS);
    }

    _watch() {
        if (this.enabled && !this._ownerId) {
            this._ownerId = this._selection.connect('owner-changed', (_s, type) => {
                if (type === Meta.SelectionType.SELECTION_CLIPBOARD) this._health.run(F.clipboard, () => this._capture());
            });
        } else if (!this.enabled && this._ownerId) {
            this._selection.disconnect(this._ownerId);
            this._ownerId = 0;
        }
        this.onChange();
    }

    _capture() {
        const types = this._clipboard.get_mimetypes(St.ClipboardType.CLIPBOARD);
        const type = ['text/plain;charset=utf-8', 'UTF8_STRING', 'text/plain'].find(t => types.includes(t));
        if (!type || types.includes(SECRET_TYPE)) return;
        const window = global.display.focus_window;
        const app = window ? Shell.WindowTracker.get_default().get_window_app(window)?.get_name() ?? null : null;
        // read at most MAX_BYTES, so that copying a huge log never loads it all into the shell
        const stream = Gio.MemoryOutputStream.new_resizable();
        this._selection.transfer_async(Meta.SelectionType.SELECTION_CLIPBOARD, type, MAX_BYTES, stream, null, (selection, res) => {
            try {
                selection.transfer_finish(res);
                stream.close(null);
                const bytes = stream.steal_as_bytes().toArray();
                if (!this._ownerId || bytes.length >= MAX_BYTES) return;
                const next = C.addClip(this.items, new TextDecoder().decode(bytes), Math.floor(Date.now() / 1000), app);
                if (next !== this.items) this._set(next);
            } catch (e) {
                logError(e, 'PowerWidget: cannot read the clipboard');
            }
        });
    }

    _load() {
        try {
            const [, bytes] = GLib.file_get_contents(FILE);
            return C.parseClips(new TextDecoder().decode(bytes));
        } catch {
            return [];
        }
    }

    _set(items) {
        this.items = items;
        try {
            if (!items.length) {
                if (GLib.file_test(FILE, GLib.FileTest.EXISTS)) Gio.File.new_for_path(FILE).delete(null);
            } else {
                GLib.mkdir_with_parents(DIR, 0o700);
                GLib.chmod(DIR, 0o700);
                // PRIVATE = 0600
                Gio.File.new_for_path(FILE).replace_contents(new TextEncoder().encode(JSON.stringify(items)), null, false,
                    Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION, null);
            }
        } catch (e) {
            logError(e, 'PowerWidget: cannot save clipboard history');
        }
        this.onChange();
    }

    remove(item) {
        this._set(this.items.filter(c => c !== item));
    }

    clear() {
        this._set([]);
    }

    copy(item) {
        this._clipboard.set_text(St.ClipboardType.CLIPBOARD, item.text);
    }

    /** Copy and press Ctrl+V (Ctrl+Shift+V in terminals) in the window that had the focus. */
    _paste(item, window) {
        this.copy(item);
        if (!window) return;
        if (this._pasteTimer) GLib.source_remove(this._pasteTimer);
        this._pasteTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
            this._pasteTimer = 0;
            this._health.run(F.clipboard, () => this._typePaste(window));
            return GLib.SOURCE_REMOVE;
        });
    }

    _typePaste(window) {
        // never type into some other window than the one the search was opened from
        if (global.display.focus_window !== window || Main.actionMode !== Shell.ActionMode.NORMAL ||
            global.stage.key_focus !== null) return;
        this._keyboard ??= Clutter.get_default_backend().get_default_seat()
            .create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        const keys = C.isTerminal(window.get_wm_class()) ? [KEY_LEFTCTRL, KEY_LEFTSHIFT, KEY_V] : [KEY_LEFTCTRL, KEY_V];
        let time = GLib.get_monotonic_time();
        for (const key of keys) this._keyboard.notify_key(time++, key, Clutter.KeyState.PRESSED);
        for (const key of [...keys].reverse()) this._keyboard.notify_key(time++, key, Clutter.KeyState.RELEASED);
    }

    toggleWindow() {
        if (this._dialog) {
            this._dialog.close();
            return;
        }
        if (!this.enabled) {
            Main.notify('PowerWidget', 'Історію буфера обміну вимкнено.');
            return;
        }
        // in the overview or with a menu open the keys would go to the shell, so there is nothing to paste into
        const target = Main.actionMode === Shell.ActionMode.NORMAL ? global.display.focus_window : null;
        const dialog = this._health.run(F.clipboard, () => new ModalDialog.ModalDialog({destroyOnClose: true, styleClass: 'pw-dialog'}));
        if (!dialog) return;
        this._dialog = dialog;
        dialog.connect('destroy', () => (this._dialog = null));
        try {
            this._fillWindow(dialog, target);
            if (!dialog.open()) dialog.destroy();
        } catch (e) {
            this._health.fail(F.clipboard, e);
            dialog.destroy();
        }
    }

    _fillWindow(dialog, target) {
        const entry = new St.Entry({hint_text: 'Пошук в історії буфера', can_focus: true, style_class: 'pw-search'});
        const list = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL});
        const scroll = new St.ScrollView({child: list, style_class: 'pw-search-scroll', hscrollbar_policy: St.PolicyType.NEVER});
        const hint = new St.Label({style_class: 'pw-hint'});
        dialog.contentLayout.add_child(entry);
        dialog.contentLayout.add_child(scroll);
        dialog.contentLayout.add_child(hint);

        let found = [], rows = [], chosen = 0, menu = false;

        const mark = () => {
            rows.forEach((row, i) => (i === chosen ? row.add_style_pseudo_class('selected') : row.remove_style_pseudo_class('selected')));
            const row = rows[chosen];
            if (row) {
                const adj = scroll.vadjustment, box = row.get_allocation_box();
                if (box.y1 < adj.value) adj.value = box.y1;
                else if (box.y2 > adj.value + adj.page_size) adj.value = box.y2 - adj.page_size;
            }
            hint.text = menu
                ? 'Enter або O: вставити · C: тільки скопіювати · Delete: видалити · Esc: назад'
                : '↑↓: вибір · Enter: дії · Esc: закрити';
        };
        const fill = () => {
            list.destroy_all_children();
            found = C.filterClips(this.items, entry.text);
            chosen = 0;
            menu = false;
            rows = found.map((item, i) => {
                const label = new St.Label({text: C.clipPreview(item.text, 70), x_expand: true});
                const app = new St.Label({text: item.app ?? '', style_class: 'pw-hint'});
                const box = new St.BoxLayout({style_class: 'pw-search-box', x_expand: true});
                box.add_child(label);
                box.add_child(app);
                const row = new St.Button({child: box, style_class: 'pw-search-row', x_expand: true});
                row.connect('clicked', () => {
                    chosen = i;
                    menu = true;
                    mark();
                    entry.grab_key_focus();
                });
                list.add_child(row);
                return row;
            });
            if (!found.length) list.add_child(new St.Label({text: this.items.length ? 'Нічого не знайдено' : 'Історія порожня', style_class: 'pw-hint'}));
            mark();
        };
        const paste = () => {
            const item = found[chosen];
            dialog.close();
            if (item) this._paste(item, target);
        };

        entry.clutter_text.connect('text-changed', fill);
        entry.clutter_text.connect('key-press-event', (_a, event) => {
            const key = event.get_key_symbol();
            const ch = String.fromCharCode(Clutter.keysym_to_unicode(key)).toLowerCase();
            const enter = key === Clutter.KEY_Return || key === Clutter.KEY_KP_Enter;
            if (key === Clutter.KEY_Escape) {
                if (menu) {
                    menu = false;
                    mark();
                } else {
                    dialog.close();
                }
            } else if (key === Clutter.KEY_Down || key === Clutter.KEY_Up) {
                const step = key === Clutter.KEY_Down ? 1 : -1;
                chosen = Math.max(0, Math.min(found.length - 1, chosen + step));
                menu = false;
                mark();
            } else if (!menu && enter) {
                menu = found.length > 0;
                mark();
            } else if (menu && (enter || ch === 'o' || ch === 'щ')) {
                paste();
            } else if (menu && (ch === 'c' || ch === 'с')) {
                this.copy(found[chosen]);
                dialog.close();
            } else if (menu && key === Clutter.KEY_Delete) {
                this.remove(found[chosen]);
                fill();
            } else {
                return menu ? Clutter.EVENT_STOP : Clutter.EVENT_PROPAGATE;
            }
            return Clutter.EVENT_STOP;
        });

        fill();
        dialog.setInitialKeyFocus(entry.clutter_text);
    }

    destroy() {
        if (this._ownerId) this._selection.disconnect(this._ownerId);
        this._ownerId = 0;
        this._settings.disconnect(this._settingId);
        if (this._pasteTimer) GLib.source_remove(this._pasteTimer);
        this._dialog?.destroy();
        this._keyboard = null;
        this.onChange = () => {};
    }
}

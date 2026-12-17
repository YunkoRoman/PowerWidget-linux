// Popup content. Built on the first open and then reused.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';
import * as C from './core.js';
import {HISTORY_SPAN} from './store.js';

export const COLORS = {
    charging: '#1a9e52', notEnough: '#e84529', holding: '#3584e4', battery: '#f5c211', unknown: '#9a9996',
};
const AMBER = [1.0, 0.62, 0.04], TEAL = [0.12, 0.65, 0.76], EMBER = [0.91, 0.27, 0.16], GREEN = [0.10, 0.62, 0.32];

const vbox = (params = {}) => new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, ...params});
const hbox = (params = {}) => new St.BoxLayout(params);

function label(text, style_class = '', params = {}) {
    const l = new St.Label({text, style_class, ...params});
    l.clutter_text.line_wrap = true;
    return l;
}

function add(parent, ...children) {
    for (const child of children) parent.add_child(child);
    return parent;
}

function button(text, style_class, onClick, params = {}) {
    const b = new St.Button({label: text, style_class, can_focus: true, ...params});
    b.connect('clicked', onClick);
    return b;
}

/** Text colour of the theme, so drawings work on dark and light popups. */
function ink(area, cr, alpha) {
    const c = area.get_theme_node().get_foreground_color();
    cr.setSourceRGBA(c.red / 255, c.green / 255, c.blue / 255, alpha);
}

// Widgets that change every second are created once and updated in place: creating and destroying
// them on every sample fragmented the shell's memory (+11 MB after heavy use).

class Ring {
    constructor(name) {
        this._percent = null;
        const area = new St.DrawingArea({style_class: 'pw-ring'});
        area.connect('repaint', () => this._draw(area));
        const stack = new St.Widget({layout_manager: new Clutter.BinLayout(), x_align: Clutter.ActorAlign.CENTER});
        add(stack, area, new St.Label({text: name, style_class: 'pw-ring-name', x_expand: true, y_expand: true,
            x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER}));
        this._area = area;
        this._value = new St.Label({style_class: 'pw-ring-value', x_align: Clutter.ActorAlign.CENTER});
        this._detail = new St.Label({style_class: 'pw-hint', x_align: Clutter.ActorAlign.CENTER});
        this.actor = add(vbox({x_expand: true}), stack, this._value, this._detail);
    }

    set(percent, detail = '') {
        this._detail.text = detail;
        this._percent = percent;
        this._value.text = percent === null ? '—' : `${Math.round(percent)}%`;
        this._area.queue_repaint();
    }

    _draw(area) {
        const percent = this._percent;
        const f = Math.min(Math.max((percent ?? 0) / 100, 0), 1);
        const color = f >= 0.9 ? EMBER : f >= 0.7 ? AMBER : GREEN;
        const cr = area.get_context();
        const [w, h] = area.get_surface_size();
        const line = w * 0.1, r = (Math.min(w, h) - line) / 2;
        cr.setLineWidth(line);
        cr.setLineCap(1);   // round
        ink(area, cr, 0.12);
        cr.arc(w / 2, h / 2, r, 0, 2 * Math.PI);
        cr.stroke();
        if (percent !== null) {
            cr.setSourceRGBA(...color, 1);
            cr.arc(w / 2, h / 2, r, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * Math.max(f, 0.015));
            cr.stroke();
        }
        cr.$dispose();
    }
}

class Chart {
    constructor() {
        this._history = [];
        this._now = 0;
        this._yMax = 6;
        this._area = new St.DrawingArea({style_class: 'pw-chart', x_expand: true});
        this._area.connect('repaint', () => this._draw(this._area));
        this._top = new St.Label();
        this._middle = new St.Label();
        const axis = add(vbox({style_class: 'pw-axis'}), this._top, new St.Widget({y_expand: true}),
            this._middle, new St.Widget({y_expand: true}), new St.Label({text: '0'}));
        this.actor = add(hbox(), axis, this._area);
    }

    set(history, now) {
        this._history = history;
        this._now = now;
        const peak = history.reduce((m, s) => Math.max(m, Math.abs(s.batMW) / 1000), 0);
        this._yMax = Math.ceil(Math.max(peak, 6) * 1.1 / 6) * 6;
        this._top.text = `${this._yMax}`;
        this._middle.text = `${this._yMax / 2}`;
        this._area.queue_repaint();
    }

    _draw(area) {
        const history = this._history;
        const cr = area.get_context();
        const [w, h] = area.get_surface_size();
        cr.setLineWidth(1);
        for (const f of [0, 0.5, 1]) {
            ink(area, cr, f === 1 ? 0.25 : 0.1);
            cr.moveTo(0, Math.round(h * f * 0.98) + 0.5);
            cr.lineTo(w, Math.round(h * f * 0.98) + 0.5);
            cr.stroke();
        }
        const x = s => (s.time - (this._now - HISTORY_SPAN)) / HISTORY_SPAN * w;
        const y = s => h * 0.98 * (1 - Math.abs(s.batMW) / 1000 / this._yMax);
        cr.setLineWidth(2);
        // a gap longer than 30 s (suspend) or a plug/unplug breaks the line
        for (let i = 1; i < history.length; i++) {
            const a = history[i - 1], b = history[i];
            if (b.time - a.time > 30 || a.external !== b.external) continue;
            cr.setSourceRGBA(...(!b.external ? TEAL : b.batMW < 0 ? EMBER : GREEN), 1);
            cr.moveTo(x(a), y(a));
            cr.lineTo(x(b), y(b));
            cr.stroke();
        }
        cr.$dispose();
    }
}

class Tile {
    constructor(title) {
        this._value = label('', 'pw-tile-value');
        this._sub = label('', 'pw-hint');
        this.actor = add(vbox({style_class: 'pw-tile', x_expand: true}), label(title, 'pw-hint'), this._value, this._sub);
    }

    set(value, sub = '') {
        this._value.text = value;
        this._sub.text = sub;
        this._sub.visible = sub !== '';
    }
}

/** Value and note of every battery tile that has data. */
function tileData(t) {
    const out = [];
    if (t.health !== null) out.push(['Здоров’я', `${t.health}%`, t.designMAh ? `заводська ${t.designMAh} мАг` : '']);
    if (t.cycles !== null) out.push(['Цикли', `${t.cycles}`]);
    if (t.tempC !== null) out.push(['Температура', `${t.tempC.toFixed(1)} °C`]);
    if (t.voltageMV !== null) out.push(['Напруга', `${(t.voltageMV / 1000).toFixed(2)} В`]);
    if (t.currentMA !== null) out.push(['Струм', `${(t.currentMA / 1000).toFixed(2)} А`]);
    return out;
}

class PowerPage {
    constructor() {
        this._empty = label('', 'pw-hint');
        this._big = new St.Label({style_class: 'pw-big'});
        this._caption = new St.Label({style_class: 'pw-caption', y_align: Clutter.ActorAlign.END});
        this._dot = new St.Widget({style_class: 'pw-chip-dot', y_align: Clutter.ActorAlign.CENTER});
        this._chip = new St.Label();
        this._acNote = label('Від мережі Linux на цьому ноутбуці не знає, скільки споживає система: видно лише потік батареї.', 'pw-hint');
        this._forecastTitle = label('', 'pw-hint');
        this._forecastTime = label('', 'pw-forecast-time');
        this._forecastNote = label('', 'pw-hint');
        this._forecast = add(vbox(), this._forecastTitle, this._forecastTime, this._forecastNote);
        this._capacity = new St.Label({style_class: 'pw-hint'});
        this._tiles = vbox({style_class: 'pw-section'});
        this._tileKeys = '';
        this._tileList = [];
        this._chart = new Chart();
        this._body = add(vbox({style_class: 'pw-section'}),
            add(hbox({style_class: 'pw-big-row'}), this._big, this._caption),
            add(hbox({style_class: 'pw-chip', x_align: Clutter.ActorAlign.START}), this._dot, this._chip),
            this._acNote,
            this._forecast,
            add(hbox(), label('Батарея', 'pw-hint', {x_expand: true}), this._capacity),
            this._tiles,
            label('Останні 15 хвилин: потужність батареї, Вт', 'pw-hint'),
            this._chart.actor);
        this.actor = add(vbox(), this._empty, this._body);
    }

    update(store) {
        const t = store.t;
        const ok = !!t && t.batMW !== null;
        this._empty.visible = !ok;
        this._body.visible = ok;
        if (!ok) {
            this._empty.text = t ? 'Батарея не повідомляє потужність.' : 'Батарею не знайдено, показувати нічого.';
            return;
        }

        const state = store.state, w = C.fmtW(t.batMW);
        let caption, chip;
        if (!t.external) {
            caption = 'Вт споживає ноутбук';
            chip = 'Від батареї';
        } else if (state === 'charging') {
            caption = 'Вт іде в батарею';
            chip = `Заряджається, у батарею ${w} Вт`;
        } else if (state === 'discharging') {
            caption = 'Вт додає батарея';
            chip = `Батарея додає ${w} Вт: зарядці не вистачає`;
        } else {
            caption = 'Вт через батарею';
            chip = 'Батарея утримує заряд';
        }
        this._big.text = w;
        this._caption.text = caption;
        this._chip.text = chip;
        const color = `background-color: ${COLORS[store.kind]};`;
        if (this._dot.style !== color) this._dot.style = color;
        this._acNote.visible = t.external;

        const f = store.forecast;
        this._forecast.visible = !!f;
        if (f) {
            const empty = f.kind === 'toEmpty';
            const style = `pw-forecast ${empty ? 'pw-empty' : 'pw-full'}`;
            if (this._forecast.style_class !== style) this._forecast.style_class = style;
            this._forecastTitle.text = empty ? 'Розрядиться через' : 'Зарядиться через';
            this._forecastTime.text = `≈ ${C.fmtDuration(f.minutes)}`;
            this._forecastNote.text = empty ? `при ${f.watts.toFixed(1)} Вт з батареї`
                : `при +${f.watts.toFixed(1)} Вт, біля 100% буде повільніше`;
        }

        this._capacity.text = t.nowMAh && t.maxMAh ? `${t.nowMAh} з ${t.maxMAh} мАг` : '';
        const data = tileData(t);
        const keys = data.map(d => d[0]).join();
        if (keys !== this._tileKeys) {
            this._tileKeys = keys;
            this._tiles.destroy_all_children();
            this._tileList = data.map(d => new Tile(d[0]));
            for (let i = 0; i < this._tileList.length; i += 2) {
                const row = hbox({style_class: 'pw-tiles'});
                row.layout_manager.homogeneous = true;
                add(row, ...this._tileList.slice(i, i + 2).map(tile => tile.actor));
                this._tiles.add_child(row);
            }
        }
        data.forEach(([, value, sub], i) => this._tileList[i].set(value, sub));
        this._chart.set(store.history, store.now);
    }
}

function switchRow(title, hint, on, onToggle) {
    const text = vbox({x_expand: true});
    add(text, label(title), label(hint, 'pw-hint'));
    const toggle = button(on ? 'Увімк.' : 'Вимк.', `pw-switch${on ? ' pw-on' : ''}`, onToggle,
        {y_align: Clutter.ActorAlign.START, accessible_name: title});
    return add(hbox({style_class: 'pw-row'}), text, toggle);
}

export class View {
    /** deps: store, usage, fan, clips, sleep, monitor, lockKeyboard, openPreferences, close */
    constructor(deps) {
        this._d = deps;
        this._tab = 0;
        this.message = '';
        this.actor = vbox({style_class: 'pw-popup'});
        this._rings = [new Ring('CPU'), new Ring('MEM'), new Ring('DISK')];
        const rings = add(hbox(), ...this._rings.map(r => r.actor));
        const tabs = hbox({style_class: 'pw-tabs'});
        this._tabButtons = ['Живлення', 'Інструменти', 'Буфер'].map((name, i) => button(name, 'pw-tab', () => {
            this._tab = i;
            this.refreshPage();
            if (i === 1) deps.monitor.refresh();
        }, {x_expand: true}));
        add(tabs, ...this._tabButtons);
        this._page = vbox({style_class: 'pw-page'});
        this._power = new PowerPage();
        this._other = vbox();
        add(this._page, this._power.actor, this._other);
        const scroll = new St.ScrollView({child: this._page, style_class: 'pw-scroll', hscrollbar_policy: St.PolicyType.NEVER});
        this._scroll = scroll;
        const footer = hbox({style_class: 'pw-footer'});
        this._footerText = new St.Label({x_expand: true, y_align: Clutter.ActorAlign.CENTER, style_class: 'pw-hint'});
        add(footer, this._footerText, button('Налаштування', 'pw-button', () => {
            deps.close();
            deps.openPreferences();
        }));
        add(this.actor, rings, tabs, scroll, footer);
    }

    /** Called every time the popup opens. */
    opened() {
        // as tall as the screen allows, rings and footer stay visible
        const {scaleFactor} = St.ThemeContext.get_for_stage(global.stage);
        const room = Main.layoutManager.getWorkAreaForMonitor(Main.layoutManager.primaryIndex).height / scaleFactor;
        this._scroll.style = `max-height: ${Math.max(200, Math.round(room - 260))}px;`;
        this.tick();
        this.refreshPage();
        if (this._tab === 1) this._d.monitor.refresh();
    }

    /** The lists with buttons are not kept while the popup is closed. */
    closed() {
        this._other.destroy_all_children();
        this._fanLabel = null;
    }

    /** Called on every sample while the popup is open. */
    tick() {
        const u = this._d.usage.read();
        const [cpu, mem, disk] = this._rings;
        const temp = this._d.fan.cpuTemp();
        cpu.set(u.cpu, temp === null ? '' : `${Math.round(temp)} °C`);
        mem.set(u.mem, C.formatSpace(u.memSpace, 1024));
        disk.set(u.disk, C.formatSpace(u.diskSpace, 1000));
        const {store} = this._d, t = store.t;
        let text = '—';
        if (t && t.batMW !== null) {
            const w = C.fmtW(t.batMW);
            const what = !t.external ? `розряджається ${w} Вт`
                : store.state === 'charging' ? `заряджається +${w} Вт`
                    : store.state === 'discharging' ? `розряджається ${w} Вт` : 'утримує заряд';
            text = `${t.percent}% · ${what}`;
        }
        this._footerText.text = text;
        if (this._tab === 0) this._power.update(store);
        this._updateFan();
    }

    _updateFan() {
        if (!this._fanLabel) return;
        const f = this._d.fan.state();
        if (f) this._fanLabel.text = `${f.rpm} об/хв (${f.percent}%) · ${f.auto ? 'автоматично' : 'вручну'}`;
    }

    refreshPage() {
        this._tabButtons.forEach((b, i) => (i === this._tab ? b.add_style_pseudo_class('checked') : b.remove_style_pseudo_class('checked')));
        this._other.destroy_all_children();
        this._power.actor.visible = this._tab === 0;
        if (this._tab === 0) this._power.update(this._d.store);
        else this._other.add_child(this._tab === 1 ? this._toolsPage() : this._clipboardPage());
    }

    _toolsPage() {
        const {sleep, lockKeyboard} = this._d;
        const page = vbox({style_class: 'pw-section'});
        add(page,
            switchRow('Заборона сну', 'Екран і ноутбук не засинатимуть, поки ввімкнено. Вимикається при блокуванні екрана.',
                sleep.isOn, () => sleep.set(!sleep.isOn)),
            switchRow('Очищення клавіатури', 'Вимикає клавіші на 2 хвилини, щоб їх протерти. Екран закривається, мишею можна повернути клавіатуру.',
                false, () => lockKeyboard()));
        if (this.message) page.add_child(label(this.message, 'pw-error'));
        this._addFan(page);
        this._addMonitor(page);
        return page;
    }

    /** Shown only on a laptop whose fan the kernel exposes (Dell). */
    _addFan(page) {
        const {fan} = this._d;
        if (!fan.available) return;
        this._fanLabel = new St.Label({style_class: 'pw-hint'});
        add(page, add(hbox(), label('Вентилятор', '', {x_expand: true}), this._fanLabel));
        this._updateFan();
        if (!fan.canControl) {
            page.add_child(label('Щоб керувати вентилятором, встановіть помічник: sudo ./install-fan.sh', 'pw-hint'));
            return;
        }
        const f = fan.state();
        const value = new St.Label({text: f ? `${f.percent}%` : '', style_class: 'pw-hint'});
        const slider = new Slider(f ? f.percent / 100 : 0);
        slider.x_expand = true;
        slider.accessible_name = 'Швидкість вентилятора';
        // one command when the finger is lifted: every command is a privileged helper run
        let timer = 0;
        slider.connect('notify::value', () => {
            value.text = `${Math.round(slider.value * 100)}%`;
            if (timer) GLib.source_remove(timer);
            timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
                timer = 0;
                fan.set(slider.value * 100);
                return GLib.SOURCE_REMOVE;
            });
        });
        slider.connect('destroy', () => timer && GLib.source_remove(timer));
        add(page, add(hbox(), label('Потужність', '', {x_expand: true}), value), slider,
            button('Автоматично (BIOS)', 'pw-button', () => fan.set('auto'), {x_align: Clutter.ActorAlign.START}),
            label('Dell має лише кілька ступенів вентилятора, тому швидкість змінюється ступінчасто. На гарячому процесорі (від 75 °C) повільний режим відхиляється.', 'pw-hint'));
        if (fan.error) page.add_child(label(fan.error, 'pw-error'));
    }

    /** Shown only if an external monitor answers DDC. */
    _addMonitor(page) {
        const {monitor, close} = this._d;
        if (!monitor.info) return;
        if (monitor.brightness !== null) {
            const value = new St.Label({text: `${monitor.brightness}%`, style_class: 'pw-hint'});
            const slider = new Slider(monitor.brightness / 100);
            slider.x_expand = true;
            slider.accessible_name = 'Яскравість зовнішнього монітора';
            slider.connect('notify::value', () => {
                value.text = `${Math.round(slider.value * 100)}%`;
                monitor.setBrightness(slider.value * 100);
            });
            add(page, add(hbox(), label('Яскравість монітора', '', {x_expand: true}), value), slider);
        }
        const targets = monitor.targets;
        if (targets.length) {
            add(page, label('Віддати монітор на вхід:'),
                add(hbox({style: 'spacing: 6px;'}), ...targets.map(({code, name}) => button(name, 'pw-button', async () => {
                    close();
                    if (!await monitor.switchInput(code)) Main.notify('PowerWidget', 'Монітор не прийняв команду перемикання.');
                }))),
                label('Лише в один бік: назад монітор перемикається його джойстиком або з пристрою на іншому вході.', 'pw-hint'));
        }
    }

    _clipboardPage() {
        const {clips, close} = this._d;
        const page = vbox({style_class: 'pw-section'});
        page.add_child(switchRow('Історія буфера обміну',
            'До 20 текстів. Зберігається у ~/.local/share/powerwidget (доступ лише для вас, без шифрування). Копії з менеджерів паролів, які це позначають, пропускаються.',
            clips.enabled, () => clips.setEnabled(!clips.enabled)));
        if (clips.enabled) {
            if (!clips.items.length) page.add_child(label('Поки порожньо. Скопіюйте щось, і воно з’явиться тут.', 'pw-hint'));
            for (const item of clips.items) {
                const time = new Date(item.time * 1000).toLocaleTimeString('uk', {hour: '2-digit', minute: '2-digit'});
                const text = vbox({x_expand: true, x_align: Clutter.ActorAlign.START});
                add(text, label(C.clipPreview(item.text)), label(item.app ? `${time} · ${item.app}` : time, 'pw-hint'));
                const copy = new St.Button({child: text, style_class: 'pw-clip', can_focus: true, x_expand: true});
                copy.connect('clicked', () => {
                    clips.copy(item);
                    close();
                });
                page.add_child(add(hbox(), copy,
                    button('✕', 'pw-button', () => clips.remove(item), {accessible_name: 'Видалити запис'})));
            }
        }
        if (clips.hasStored)
            page.add_child(button(clips.enabled ? 'Очистити історію' : 'Видалити збережену історію', 'pw-button',
                () => clips.clear(), {x_align: Clutter.ActorAlign.START}));
        return page;
    }

    /** Rebuild the interactive page after a state change (the power page rebuilds itself on ticks). */
    changed(tab) {
        if (this._tab === tab) this.refreshPage();
    }
}

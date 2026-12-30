// Keeps one broken feature from taking the widget down, and tells the user to update. No shell imports (tested).

/** Newest GNOME Shell the widget was really tested on. Raise it after testing a new one. */
export const TESTED = 50;

export const F = {
    all: 'Віджет', view: 'Вікно віджета', power: 'Живлення', rings: 'CPU, пам’ять, диск', clipboard: 'Буфер обміну',
    sleep: 'Заборона сну', keyboard: 'Очищення клавіатури', monitor: 'Зовнішній монітор', shortcuts: 'Скорочення клавіш',
};

export class Health {
    /**
     * version: PACKAGE_VERSION of the shell; warned: keys already shown to the user;
     * notify(title, body), log(error, text), save(warned) are supplied by the extension.
     */
    constructor({version, warned = [], notify, log, save}) {
        this.major = parseInt(version);
        this.broken = new Set();
        this._notify = notify;
        this._log = log;
        this._save = save;
        // records of other shell versions are dropped: a new version warns again
        this._warned = warned.filter(k => k.split(':')[0] === `${this.major}`);
    }

    get untested() {
        return this.major > TESTED;
    }

    get _advice() {
        return this.untested ? `Потрібно оновити PowerWidget для GNOME ${this.major}.` : 'Перевірте, чи є оновлення PowerWidget.';
    }

    /** Each message is shown once per shell version: the extension restarts on every screen unlock. */
    _once(key, title, body) {
        if (this._warned.includes(key)) return;
        this._warned.push(key);
        try {
            this._save(this._warned);
            this._notify(title, body);
        } catch (e) {
            this._log(e, 'PowerWidget: cannot show a notification');
        }
    }

    warnUntested() {
        if (this.untested) this._once(`${this.major}`, 'PowerWidget: потрібне оновлення', this.banner);
    }

    fail(feature, error) {
        if (this.broken.has(feature)) return;
        this.broken.add(feature);
        this._log(error, `PowerWidget: ${feature}`);
        this._once(`${this.major}:${feature}`, `PowerWidget: не працює «${feature}»`, this._advice);
    }

    /** Result of fn, or null if it threw. A rejected promise is reported too. */
    run(feature, fn) {
        try {
            const result = fn();
            if (result instanceof Promise) result.catch(e => this.fail(feature, e));
            return result;
        } catch (e) {
            this.fail(feature, e);
            return null;
        }
    }

    /** Text for the top of the popup, empty if all is well. */
    get banner() {
        if (this.broken.size) return `Не працює: ${[...this.broken].join(', ')}. ${this._advice}`;
        if (this.untested) return `PowerWidget ще не перевірено на GNOME ${this.major}, частина функцій може не працювати. ${this._advice}`;
        return '';
    }
}

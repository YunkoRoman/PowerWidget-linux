// Loads the widget. Kept tiny, so that it can still warn when a new GNOME Shell breaks everything else.
import * as Config from 'resource:///org/gnome/shell/misc/config.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {F, Health} from './lib/health.js';

let App = null, loadError = null;
try {
    ({App} = await import('./lib/app.js'));
} catch (e) {
    loadError = e;
}

export default class PowerWidgetExtension extends Extension {
    enable() {
        const settings = this.getSettings();
        const health = new Health({
            version: Config.PACKAGE_VERSION,
            warned: settings.get_strv('warned'),
            notify: (title, body) => Main.notify(title, body),
            log: logError,
            save: warned => settings.set_strv('warned', warned),
        });
        health.warnUntested();
        try {
            if (!App) throw loadError;
            this._app = new App(this, settings, health);
            this._app.enable();
        } catch (e) {
            health.fail(F.all, e);
            this.disable();
            throw e;   // the shell marks the extension as failed
        }
    }

    disable() {
        this._app?.disable();
        this._app = null;
    }
}

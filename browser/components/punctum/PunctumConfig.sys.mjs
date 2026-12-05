/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { DEFAULT_CONFIG, MAX_CONFIG_BYTES, clone, validateConfig } from "resource:///modules/punctum/ConfigModel.sys.mjs";

// One service per application process: serial writes and all-window updates.
export const PunctumConfig = {
  topic: "punctum-config-changed",
  windowTopic: "punctum-window-config-changed",
  _windowConfigs: new WeakMap(),
  _current: null,
  _loading: null,
  _writes: Promise.resolve(),
  error: null,
  get path() { return PathUtils.join(PathUtils.profileDir, "punctum.json"); },
  async load() {
    this._loading ??= this._read();
    await this._loading;
    return clone(this._current);
  },
  forWindow(window) {
    return clone(this._windowConfigs.get(window) ?? this._current ?? DEFAULT_CONFIG);
  },
  setForWindow(window, config) {
    this._windowConfigs.set(window, clone(config));
    Services.obs.notifyObservers(window, this.windowTopic);
  },
  forgetWindow(window) {
    this._windowConfigs.delete(window);
  },
  async _read() {
    try {
      if (await IOUtils.exists(this.path)) {
        if ((await IOUtils.stat(this.path)).size > MAX_CONFIG_BYTES) {
          throw new Error("Конфиг слишком большой (максимум 128 КБ)");
        }
        this._current = validateConfig(await IOUtils.readJSON(this.path));
      } else {
        this._current = clone(DEFAULT_CONFIG);
        await IOUtils.writeJSON(this.path, this._current, { tmpPath: `${this.path}.tmp`, permissions: 0o600 });
      }
      this.error = null;
    } catch (error) {
      // Keep invalid user files intact. The UI offers editing and explicit reset.
      this.error = error.message;
      this._current ??= clone(DEFAULT_CONFIG);
      console.error("Punctum configuration:", error);
    }
  },
  async reload() {
    await this._writes.catch(() => {});
    await this._read();
    Services.obs.notifyObservers(null, this.topic);
    return clone(this._current);
  },
  save(input) {
    const next = validateConfig(input);
    return this._commit(() => next);
  },
  addBookmark(input) {
    const bookmark = clone(input);
    return this._updateBookmarks(bookmarks => bookmarks.push(bookmark));
  },
  removeBookmark({ title, url }) {
    return this._updateBookmarks(bookmarks => {
      const index = bookmarks.findIndex(bookmark => bookmark.title === title && bookmark.url === url);
      if (index >= 0) { bookmarks.splice(index, 1); }
    });
  },
  _updateBookmarks(change) {
    return this.update(config => { change(config.bookmarks); });
  },
  update(change) {
    return this._commit(config => {
      if (this.error) { throw new Error("Сначала исправьте ошибку в JSON-конфиге через конструктор"); }
      change(config);
      return config;
    });
  },
  _commit(change) {
    const operation = this._writes.catch(() => {}).then(async () => {
      await this.load();
      const next = validateConfig(change(clone(this._current)));
      await IOUtils.writeJSON(this.path, next, { tmpPath: `${this.path}.tmp`, permissions: 0o600 });
      this._current = next;
      this.error = null;
      Services.obs.notifyObservers(null, this.topic);
      return clone(next);
    });
    this._writes = operation;
    return operation;
  },
};

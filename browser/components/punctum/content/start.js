/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
"use strict";
const { PunctumConfig } = ChromeUtils.importESModule("resource:///modules/punctum/PunctumConfig.sys.mjs");
const { PunctumShell } = ChromeUtils.importESModule("resource:///modules/punctum/PunctumShell.sys.mjs");
const { applyTheme } = ChromeUtils.importESModule("resource:///modules/punctum/Theme.sys.mjs");
const { findCities, getWeather } = ChromeUtils.importESModule("resource:///modules/punctum/Weather.sys.mjs");
const { PrivateBrowsingUtils } = ChromeUtils.importESModule("resource://gre/modules/PrivateBrowsingUtils.sys.mjs");
const { SearchService } = ChromeUtils.importESModule("moz-src:///toolkit/components/search/SearchService.sys.mjs");

class StartPage {
  constructor(window) {
    this.window = window;
    this.document = window.document;
    this.browserWindow = window.browsingContext.topChromeWindow;
    this.requests = new Set();
    this.destroyed = false;
    this.weatherGeneration = 0;
    this.cityGeneration = 0;
    this.engineGeneration = 0;
    this.window.addEventListener("unload", () => this.destroy(), { once: true });
  }
  get(id) { return this.document.getElementById(id); }
  element(tag, attributes = {}, text = null) {
    const node = this.document.createElementNS("http://www.w3.org/1999/xhtml", tag);
    for (const [key, value] of Object.entries(attributes)) { node.setAttribute(key, value); }
    if (text !== null) { node.textContent = text; }
    return node;
  }
  button(text, title, action, className = "") {
    const node = this.element("button", { type: "button", title, "aria-label": title, class: className }, text);
    node.addEventListener("click", action);
    return node;
  }
  async init() {
    if (this.document.readyState === "loading") {
      await new Promise(resolve => this.document.addEventListener("DOMContentLoaded", resolve, { once: true }));
    }
    if (this.destroyed) { return; }
    await PunctumConfig.load();
    if (this.destroyed) { return; }
    if (!this.browserWindow?.gBrowser) { throw new Error("Не удалось подключить настройки браузера"); }
    this.observer = { observe: (subject, topic) => {
      if (topic === PunctumConfig.windowTopic && subject === this.browserWindow) { this.render(); }
      if (topic === "browser-search-engine-modified") { void this.refreshEngine(); }
    } };
    Services.obs.addObserver(this.observer, PunctumConfig.windowTopic);
    Services.obs.addObserver(this.observer, "browser-search-engine-modified");
    this.get("search").addEventListener("submit", event => {
      event.preventDefault();
      const value = this.get("search-input").value.trim();
      if (!value) { return; }
      const urlbar = this.browserWindow.gURLBar;
      urlbar.view.close();
      urlbar.searchMode = null;
      urlbar.setValue(value, { valueIsTyped: true });
      urlbar.setPageProxyState("invalid");
      urlbar.handleCommand();
    });
    this.get("customize").addEventListener("click", () => {
      const shell = PunctumShell.forWindow(this.browserWindow);
      if (shell?.saved) { shell.openEditor("start"); }
      else { this.get("status").textContent = "Настройки ещё загружаются. Попробуйте снова."; }
    });
    this.get("bookmark-cancel").addEventListener("click", () => this.get("bookmark-dialog").close());
    this.get("bookmark-form").addEventListener("submit", event => { event.preventDefault(); void this.addBookmark(); });
    this.get("weather-edit").addEventListener("click", () => this.openCityDialog());
    this.get("city-cancel").addEventListener("click", () => this.get("city-dialog").close());
    this.get("city-dialog").addEventListener("close", () => { this.cityGeneration++; });
    this.get("city-form").addEventListener("submit", event => { event.preventDefault(); void this.searchCities(); });
    this.get("search-icon").addEventListener("error", () => { this.get("search-icon").hidden = true; this.get("search-symbol").hidden = false; });
    this.render();
    void this.refreshEngine();
  }
  render() {
    if (this.destroyed) { return; }
    this.config = PunctumConfig.forWindow(this.browserWindow);
    applyTheme(this.document.documentElement, this.config.theme);
    this.get("search").hidden = !this.config.newTab.search;
    this.get("shortcuts").hidden = !this.config.newTab.bookmarks;
    this.renderBookmarks();
    void this.renderWeather();
  }
  async refreshEngine() {
    const generation = ++this.engineGeneration;
    try {
      const engine = await (PrivateBrowsingUtils.isWindowPrivate(this.browserWindow) ? SearchService.getDefaultPrivate() : SearchService.getDefault());
      const icon = await engine?.getIconURL(32);
      if (this.destroyed || generation !== this.engineGeneration) { return; }
      this.get("search-input").placeholder = engine ? `Поиск в ${engine.name} или адрес` : "Поиск или адрес";
      const safeIcon = icon && /^(?:data:image\/|chrome:|resource:|moz-extension:)/i.test(icon);
      this.get("search-icon").hidden = !safeIcon;
      this.get("search-symbol").hidden = !!safeIcon;
      if (safeIcon) { this.get("search-icon").src = icon; }
    } catch (error) { console.error("Punctum search engine:", error); }
  }
  renderBookmarks() {
    const list = this.get("shortcuts");
    const focusIndex = [...list.querySelectorAll("a")].indexOf(this.document.activeElement);
    list.replaceChildren();
    for (const bookmark of this.config.bookmarks) {
      const tile = this.element("div", { class: "shortcut" });
      const link = this.element("a", { href: bookmark.url, title: bookmark.title });
      const icon = this.element("span", { class: "shortcut-icon", "aria-hidden": "true" });
      const image = this.element("img", { src: `page-icon:${bookmark.url}`, alt: "" });
      image.addEventListener("error", () => { icon.textContent = Array.from(bookmark.title)[0]; }, { once: true });
      icon.append(image);
      link.append(icon, this.element("span", { class: "shortcut-name" }, bookmark.title));
      const remove = this.button("×", `Удалить закладку «${bookmark.title}»`, async () => {
        remove.disabled = true;
        try { await PunctumConfig.removeBookmark(bookmark); this.get("status").textContent = ""; }
        catch (error) { this.get("status").textContent = error.message; remove.disabled = false; }
      }, "shortcut-remove");
      tile.append(link, remove);
      list.append(tile);
    }
    const add = this.button("", "Добавить закладку", () => {
      this.get("bookmark-form").reset();
      this.get("bookmark-error").textContent = "";
      this.get("bookmark-dialog").showModal();
      this.get("bookmark-name").focus();
    }, "shortcut-add");
    add.append(this.element("span", { "aria-hidden": "true" }, "+"));
    list.append(add);
    if (focusIndex >= 0) { (list.querySelectorAll("a")[focusIndex] ?? add).focus(); }
  }
  async addBookmark() {
    if (this.savingBookmark) { return; }
    const title = this.get("bookmark-name").value.trim();
    const url = this.get("bookmark-url").value.trim();
    if (!title) { this.get("bookmark-error").textContent = "Введите название закладки"; return; }
    if (!/^https?:\/\//i.test(url)) { this.get("bookmark-error").textContent = "Укажите адрес с http:// или https://"; return; }
    this.savingBookmark = true;
    const controls = [...this.get("bookmark-form").querySelectorAll("input, button")];
    for (const control of controls) { control.disabled = true; }
    try {
      await PunctumConfig.addBookmark({ title, url });
      if (!this.destroyed) { this.get("bookmark-dialog").close(); this.get("shortcuts").querySelector(".shortcut-add")?.focus(); }
    } catch (error) { if (!this.destroyed) { this.get("bookmark-error").textContent = error.message; } }
    finally { this.savingBookmark = false; for (const control of controls) { control.disabled = false; } }
  }
  async fetch(url, options) {
    const controller = new AbortController();
    this.requests.add(controller);
    const timeout = this.window.setTimeout(() => controller.abort(), 8000);
    try {
      const response = await this.window.fetch(url, { ...options, signal: controller.signal });
      const data = await response.json();
      return { ok: response.ok, json: async () => data };
    }
    finally { this.window.clearTimeout(timeout); this.requests.delete(controller); }
  }
  weatherIcon(symbol) {
    const node = this.element("span", { class: "weather-icon", "aria-hidden": "true" });
    const paths = {
      "☀": "M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5",
      "☾": "M20 14A8 8 0 0 1 10 4 8.5 8.5 0 1 0 20 14Z",
      "☁": "M6 18a4 4 0 0 1-1-8 6 6 0 0 1 12-1 4.5 4.5 0 0 1 1 9Z",
      "☂": "M6 15a4 4 0 0 1-1-8 6 6 0 0 1 12-1 4.5 4.5 0 0 1 1 9M8 18l-1 3m6-3-1 3m6-3-1 3",
      "❄": "M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7M9 4l3 3 3-3M9 20l3-3 3 3",
      "≋": "M4 7h16M2 12h20M4 17h16",
      "ϟ": "M6 15a4 4 0 0 1-1-8 6 6 0 0 1 12-1 4.5 4.5 0 0 1 1 9M13 13l-4 5h4l-2 4",
    };
    const svg = this.document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    const path = this.document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", paths[symbol] ?? paths["☁"]);
    svg.append(path); node.append(svg);
    return node;
  }
  async renderWeather() {
    const settings = this.config.newTab;
    this.get("weather").hidden = !settings.weather;
    const location = settings.weatherLocation;
    const key = settings.weather ? JSON.stringify(location) : "hidden";
    if (this.weatherKey === key) { return; }
    this.weatherKey = key;
    const generation = ++this.weatherGeneration;
    if (!settings.weather) { return; }
    const summary = this.get("weather-summary");
    const city = this.get("weather-city");
    city.textContent = location?.name.split(",")[0] ?? "Погода";
    city.title = location?.name ?? "Погода";
    this.get("weather-credit").hidden = !location;
    if (!location) {
      summary.replaceChildren(this.weatherIcon("☁"), this.button("Выбрать город", "Выбрать город для погоды", () => this.openCityDialog()));
      return;
    }
    summary.textContent = "Загрузка…";
    try {
      const forecast = await getWeather(location, (url, options) => this.fetch(url, options));
      if (this.destroyed || generation !== this.weatherGeneration) { return; }
      const temperatures = this.element("div");
      temperatures.append(this.element("span", { class: "weather-temperature" }, `${forecast.temperature}°C`), this.element("span", { class: "weather-range" }, `↑ ${forecast.high}°   ↓ ${forecast.low}°`));
      summary.replaceChildren(this.weatherIcon(forecast.icon), temperatures);
    } catch (error) {
      if (this.destroyed || generation !== this.weatherGeneration) { return; }
      summary.replaceChildren(this.button("Повторить загрузку", "Не удалось загрузить погоду. Повторить", () => { this.weatherKey = null; void this.renderWeather(); }));
      console.error("Punctum weather:", error);
    }
  }
  openCityDialog() {
    this.get("city-status").textContent = "";
    this.get("city-results").replaceChildren();
    this.get("city-dialog").showModal();
    this.get("city-name").focus();
  }
  async searchCities() {
    const name = this.get("city-name").value.trim();
    if (name.length < 2) { return; }
    const generation = ++this.cityGeneration;
    this.get("city-status").textContent = "Поиск…";
    this.get("city-results").replaceChildren();
    try {
      const cities = await findCities(name, (url, options) => this.fetch(url, options));
      if (this.destroyed || generation !== this.cityGeneration) { return; }
      this.get("city-status").textContent = cities.length ? "Выберите город" : "Город не найден";
      for (const city of cities) {
        const select = this.button(city.name, city.name, async () => {
          if (this.savingCity) { return; }
          this.savingCity = true;
          select.disabled = true;
          try {
            await PunctumConfig.update(config => { config.newTab.weatherLocation = city; });
            if (!this.destroyed) { this.get("city-dialog").close(); }
          } catch (error) { if (!this.destroyed) { this.get("city-status").textContent = error.message; } }
          finally { this.savingCity = false; select.disabled = false; }
        });
        this.get("city-results").append(select);
      }
    } catch (error) {
      if (!this.destroyed && generation === this.cityGeneration) { this.get("city-status").textContent = "Не удалось найти город. Проверьте подключение и повторите."; }
    }
  }
  destroy() {
    this.destroyed = true;
    if (this.observer) {
      Services.obs.removeObserver(this.observer, PunctumConfig.windowTopic);
      Services.obs.removeObserver(this.observer, "browser-search-engine-modified");
    }
    for (const controller of this.requests) { controller.abort(); }
    this.requests.clear();
  }
}
const page = new StartPage(window);
const ready = page.init();
ready.catch(error => {
  console.error("Punctum start page:", error);
  const status = page.get("status");
  if (status) { status.textContent = "Не удалось загрузить настройки новой вкладки"; }
});

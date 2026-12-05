/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { DEFAULT_CONFIG, MAX_CONFIG_BYTES, MODULE_TYPES, PRESETS, ZONES, clone, isFontFamily, moveModule, validateConfig } from "resource:///modules/punctum/ConfigModel.sys.mjs";
import { PunctumConfig } from "resource:///modules/punctum/PunctumConfig.sys.mjs";
import { applyTheme } from "resource:///modules/punctum/Theme.sys.mjs";

const HTML = "http://www.w3.org/1999/xhtml";
const START_URL = "chrome://punctum/content/start.xhtml";
const ZONE_LABELS = { top: "Сверху", left: "Слева", right: "Справа", bottom: "Снизу" };
const instances = new WeakMap();

export const PunctumShell = {
  async init(window) {
    if (instances.has(window) || !window.toolbar.visible) {
      return;
    }
    const shell = new Shell(window);
    instances.set(window, shell);
    try { await shell.init(); } catch (error) {
      console.error("Punctum frontend failed; native browser UI remains available", error);
      shell.destroy();
      instances.delete(window);
    }
  },
  forWindow(window) { return instances.get(window); },
};

class Shell {
  constructor(window) {
    this.window = window;
    this.document = window.document;
    this.zones = {};
    this.tabLists = [];
    this.cleanups = [];
    this.editor = null;
    this.destroyed = false;
    this.transparentBrowsers = new Map();
  }
  element(tag, attributes = {}, text = null) {
    const node = this.document.createElementNS(HTML, tag);
    for (const [key, value] of Object.entries(attributes)) {
      node.setAttribute(key, value);
    }
    if (text !== null) { node.textContent = text; }
    return node;
  }
  button(text, title, action, className = "") {
    const node = this.element("button", { type: "button", title, "aria-label": title, class: className }, text);
    node.addEventListener("click", action);
    return node;
  }
  listen(target, event, callback, options) {
    target.addEventListener(event, callback, options);
    this.cleanups.push(() => target.removeEventListener(event, callback, options));
  }
  async init() {
    const doc = this.document;
    this.style = this.element("link", { rel: "stylesheet", href: "chrome://punctum/content/shell.css" });
    doc.documentElement.append(this.style);
    this.navigation = doc.getElementById("nav-bar");
    this.navigationMarker = doc.createComment("Punctum native navigation home");
    this.navigation.before(this.navigationMarker);
    const toolbox = doc.getElementById("navigator-toolbox");
    const browser = doc.getElementById("browser");
    for (const zone of ZONES) {
      const node = this.element("div", { id: `punctum-${zone}`, class: "punctum-ui punctum-zone", "data-zone": zone });
      this.zones[zone] = node;
      if (zone === "top") { toolbox.append(node); }
      else if (zone === "bottom") { browser.after(node); }
      else if (zone === "left") { browser.prepend(node); }
      else { browser.append(node); }
    }
    this.recovery = this.button("◈", "Конструктор Punctum (Ctrl+Shift+,)", () => this.openEditor(), "punctum-recovery punctum-ui");
    this.navigation.append(this.recovery);
    for (const event of ["TabOpen", "TabClose", "TabSelect", "TabAttrModified", "TabMove", "TabPinned", "TabUnpinned", "TabShow", "TabHide"]) {
      this.listen(this.window.gBrowser.tabContainer, event, () => this.scheduleTabs());
    }
    this.listen(this.window, "keydown", event => {
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.code === "Comma") {
        event.preventDefault();
        this.openEditor();
      }
    }, true);
    this.listen(this.window, "unload", () => this.destroy(), { once: true });
    this.progressListener = { onLocationChange: () => this.updateStartTransparency() };
    this.window.gBrowser.addTabsProgressListener(this.progressListener);
    this.cleanups.push(() => this.window.gBrowser.removeTabsProgressListener(this.progressListener));
    this.observer = { observe: async () => {
      const next = await PunctumConfig.load();
      if (this.destroyed) { return; }
      this.saved = next;
      if (!this.editor) { this.apply(next); }
    } };
    Services.obs.addObserver(this.observer, PunctumConfig.topic);
    this.cleanups.push(() => Services.obs.removeObserver(this.observer, PunctumConfig.topic));
    this.saved = await PunctumConfig.load();
    if (this.destroyed) { return; }
    this.apply(this.saved);
    this.clockTimer = this.window.setInterval(() => this.updateClocks(), 1000);
    if (PunctumConfig.error) { this.openEditor(); }
  }
  apply(config) {
    config = validateConfig(config);
    const root = this.document.documentElement;
    applyTheme(root, config.theme);
    this.navigationMarker.after(this.navigation);
    this.tabLists = [];
    for (const node of Object.values(this.zones)) { node.replaceChildren(); }
    for (const mod of config.modules.filter(item => item.enabled)) {
      const parent = this.zones[mod.zone];
      if (mod.type === "navigation") {
        parent.append(this.navigation);
      } else {
        const node = this.element("section", { class: `punctum-module punctum-module-${mod.type}`, "data-module-id": mod.id });
        this.buildModule(mod.type, node, config);
        parent.append(node);
      }
    }
    for (const zone of ZONES) { this.zones[zone].hidden = !this.zones[zone].childElementCount; }
    root.setAttribute("punctum-active", "true");
    this.renderTabs();
    this.updateClocks();
    this.updateStartTransparency();
    PunctumConfig.setForWindow(this.window, config);
  }
  updateStartTransparency() {
    const browsers = this.window.gBrowser.browsers;
    for (const browser of browsers) {
      const start = browser.currentURI?.spec === START_URL;
      if (start) {
        if (!this.transparentBrowsers.has(browser)) { this.transparentBrowsers.set(browser, browser.getAttribute("transparent")); }
        browser.setAttribute("transparent", "true");
        browser.setAttribute("punctum-startpage-browser", "true");
      } else if (this.transparentBrowsers.has(browser)) {
        this.restoreBrowserTransparency(browser);
      }
    }
    for (const browser of this.transparentBrowsers.keys()) {
      if (!browsers.includes(browser)) { this.restoreBrowserTransparency(browser); }
    }
    this.document.documentElement.toggleAttribute("punctum-startpage", this.window.gBrowser.selectedBrowser.currentURI?.spec === START_URL);
  }
  restoreBrowserTransparency(browser) {
    const original = this.transparentBrowsers.get(browser);
    if (original === null) { browser.removeAttribute("transparent"); }
    else { browser.setAttribute("transparent", original); }
    browser.removeAttribute("punctum-startpage-browser");
    this.transparentBrowsers.delete(browser);
  }
  buildModule(type, node, config) {
    if (type === "brand") {
      const brand = this.button("punctum", "Открыть конструктор", () => this.openEditor(), "punctum-brand");
      brand.prepend(this.element("span", { class: "punctum-mark", "aria-hidden": "true" }, "p·"));
      node.append(brand);
    } else if (type === "tabs") {
      const heading = this.element("div", { class: "punctum-section-heading" });
      heading.append(this.element("span", {}, "Вкладки"), this.button("+", "Новая вкладка", () => this.newTab(), "punctum-icon-button"));
      const list = this.element("div", { class: "punctum-tab-list", "aria-label": "Открытые вкладки" });
      this.tabLists.push(list);
      node.append(heading, list);
    } else if (type === "bookmarks") {
      this.buildBookmarks(node, config);
    } else if (type === "tools") {
      node.append(
        this.button("↓  Загрузки", "Открыть загрузки", () => this.window.openTrustedLinkIn("about:downloads", "tab")),
        this.button("⊞  Расширения", "Управление расширениями Firefox", () => this.window.openTrustedLinkIn("about:addons", "tab")),
        this.button("⚙  Настройки", "Настройки браузера", () => this.window.openTrustedLinkIn("about:preferences", "tab")),
        this.button("◈  Конструктор", "Настроить Punctum", () => this.openEditor())
      );
    } else if (type === "clock") {
      node.append(this.element("span", { class: "punctum-clock" }), this.element("span", { class: "punctum-clock-caption" }, "местное время"));
    }
  }
  buildBookmarks(node, config) {
    const heading = this.element("div", { class: "punctum-section-heading" });
    const form = this.element("form", { class: "punctum-bookmark-form", "aria-label": "Добавить закладку", hidden: "" });
    const title = this.element("input", { type: "text", name: "title", required: "", maxlength: "80", autocomplete: "off" });
    const url = this.element("input", { type: "url", name: "url", required: "", maxlength: "2048", placeholder: "https://example.com/", autocomplete: "off" });
    const message = this.element("p", { class: "punctum-bookmark-message", role: "alert" });
    let pending = false;
    const commit = async action => {
      if (pending) { return; }
      pending = true;
      message.textContent = "";
      const controls = [...node.querySelectorAll("button, input")];
      for (const control of controls) { control.disabled = true; }
      try {
        await action();
        this.window.requestAnimationFrame(() => {
          if (!this.destroyed && !this.editor) {
            this.document.querySelector(`[data-module-id="${node.dataset.moduleId}"] .punctum-bookmark-add`)?.focus();
          }
        });
      } catch (error) {
        message.textContent = error.message;
      } finally {
        pending = false;
        for (const control of controls) { control.disabled = false; }
      }
    };
    const add = this.button("+", "Добавить закладку", () => {
      const currentURL = this.window.gBrowser.selectedBrowser.currentURI.spec;
      url.value = /^https?:\/\//i.test(currentURL) ? currentURL : "";
      title.value = url.value ? this.window.gBrowser.selectedTab.label.slice(0, 80) : "";
      message.textContent = "";
      form.hidden = false;
      add.setAttribute("aria-expanded", "true");
      title.focus();
    }, "punctum-icon-button punctum-bookmark-add");
    add.setAttribute("aria-expanded", "false");
    const cancel = () => {
      if (pending) { return; }
      form.hidden = true;
      add.setAttribute("aria-expanded", "false");
      message.textContent = "";
      add.focus();
    };
    for (const [caption, input] of [["Название", title], ["Адрес", url]]) {
      const label = this.element("label");
      label.append(this.element("span", {}, caption), input);
      form.append(label);
    }
    const actions = this.element("div", { class: "punctum-bookmark-actions" });
    actions.append(this.element("button", { type: "submit", class: "punctum-primary" }, "Добавить"), this.button("Отмена", "Отменить добавление", cancel));
    form.append(actions);
    form.addEventListener("submit", event => {
      event.preventDefault();
      void commit(() => PunctumConfig.addBookmark({ title: title.value.trim(), url: url.value.trim() }));
    });
    form.addEventListener("keydown", event => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); cancel(); }
    });
    heading.append(this.element("span", {}, "Закладки"), add);
    const list = this.element("div", { class: "punctum-bookmark-list", "aria-label": "Закладки" });
    for (const bookmark of config.bookmarks) {
      const row = this.element("div", { class: "punctum-bookmark-row" });
      const open = this.button(bookmark.title, bookmark.url, () => this.window.openTrustedLinkIn(bookmark.url, "tab"), "punctum-bookmark");
      open.prepend(this.element("span", { class: "punctum-site-icon", "aria-hidden": "true" }, bookmark.title[0]));
      const remove = this.button("×", `Удалить закладку «${bookmark.title}»`, () => { void commit(() => PunctumConfig.removeBookmark(bookmark)); }, "punctum-bookmark-remove");
      row.append(open, remove);
      list.append(row);
    }
    if (!config.bookmarks.length) { list.append(this.element("p", { class: "punctum-muted" }, "Закладок пока нет")); }
    node.append(heading, list, form, message);
  }
  newTab() {
    this.window.BrowserCommands.openTab();
  }
  scheduleTabs() {
    if (this.tabFrame) { return; }
    this.tabFrame = this.window.requestAnimationFrame(() => { this.tabFrame = null; this.renderTabs(); this.updateStartTransparency(); });
  }
  renderTabs() {
    const browser = this.window.gBrowser;
    for (const list of this.tabLists) {
      const focused = this.document.activeElement?.dataset?.tabId;
      list.replaceChildren();
      for (const tab of browser.visibleTabs) {
        const row = this.element("div", { class: "punctum-tab", "data-selected": tab === browser.selectedTab, draggable: "true" });
        const id = tab.linkedPanel;
        const title = `${tab.pinned ? "◆ " : ""}${tab.label || "Новая вкладка"}`;
        const select = this.button(title, title, () => { browser.selectedTab = tab; }, "punctum-tab-select");
        select.dataset.tabId = id;
        select.setAttribute("aria-current", tab === browser.selectedTab ? "page" : "false");
        select.addEventListener("dblclick", () => tab.pinned ? browser.unpinTab(tab) : browser.pinTab(tab));
        row.append(select, this.button("×", `Закрыть ${tab.label}`, () => browser.removeTab(tab), "punctum-tab-close"));
        row.addEventListener("auxclick", event => { if (event.button === 1) { event.preventDefault(); browser.removeTab(tab); } });
        row.addEventListener("dragstart", event => {
          event.dataTransfer.setData("application/x-punctum-tab", id);
          event.dataTransfer.effectAllowed = "move";
        });
        row.addEventListener("dragover", event => { if (event.dataTransfer.types.includes("application/x-punctum-tab")) { event.preventDefault(); } });
        row.addEventListener("drop", event => {
          event.preventDefault();
          const source = [...browser.tabs].find(item => item.linkedPanel === event.dataTransfer.getData("application/x-punctum-tab"));
          if (source && source !== tab && source.pinned === tab.pinned) { browser.moveTabsBefore([source], tab); }
        });
        list.append(row);
        if (focused && focused === id) { select.focus(); }
      }
    }
  }
  updateClocks() {
    const time = new Intl.DateTimeFormat("ru", { hour: "2-digit", minute: "2-digit" }).format(new Date());
    for (const node of this.document.querySelectorAll(".punctum-clock")) { node.textContent = time; }
  }
  openEditor(page = "modules") {
    if (this.editor) {
      if (this.activePage === "json" && !this.readJSON()) { return; }
      this.activePage = page;
      this.renderEditor();
      this.editor.querySelector("button")?.focus();
      return;
    }
    this.previousFocus = this.document.activeElement;
    this.draft = clone(this.saved);
    this.activePage = page;
    this.backdrop = this.element("div", { class: "punctum-editor-backdrop", "aria-hidden": "true" });
    this.editor = this.element("div", { id: "punctum-editor", class: "punctum-ui", role: "dialog", "aria-modal": "true", "aria-labelledby": "punctum-editor-title" });
    this.editor.addEventListener("keydown", event => {
      if (event.key === "Escape") { event.preventDefault(); this.closeEditor(); }
      if (event.key === "Tab") {
        const nodes = [...this.editor.querySelectorAll("button, input, select, textarea, [tabindex='0']")].filter(node => !node.disabled && node.getClientRects().length);
        const first = nodes[0], last = nodes.at(-1);
        if (event.shiftKey && this.document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && this.document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    });
    this.document.documentElement.append(this.backdrop, this.editor);
    this.renderEditor();
    this.editor.querySelector("button")?.focus();
  }
  renderEditor() {
    const e = this.editor;
    e.replaceChildren();
    const header = this.element("header", { class: "punctum-editor-header" });
    const title = this.element("div");
    title.append(this.element("h1", { id: "punctum-editor-title" }, "Настройки Punctum"));
    header.append(title, this.button("×", "Закрыть без сохранения", () => this.closeEditor(), "punctum-icon-button"));
    const tabs = this.element("nav", { class: "punctum-editor-tabs", "aria-label": "Разделы конструктора" });
    for (const [id, label] of [["modules", "Модули"], ["theme", "Внешний вид"], ["start", "Новая вкладка"], ["json", "JSON"]]) {
      const button = this.button(label, label, () => {
        if (this.activePage === "json" && !this.readJSON()) { return; }
        this.activePage = id;
        this.renderEditor();
      });
      button.setAttribute("aria-current", this.activePage === id ? "page" : "false");
      tabs.append(button);
    }
    const content = this.element("div", { class: "punctum-editor-content" });
    if (this.activePage === "modules") { this.renderModulesEditor(content); }
    else if (this.activePage === "theme") { this.renderThemeEditor(content); }
    else if (this.activePage === "start") { this.renderStartEditor(content); }
    else { this.renderJSONEditor(content); }
    this.message = this.element("div", { class: "punctum-message", role: "status", "aria-live": "polite" }, PunctumConfig.error ? `Не удалось прочитать конфиг: ${PunctumConfig.error}. Исходный файл сохранён.` : "");
    const footer = this.element("footer", { class: "punctum-editor-footer" });
    footer.append(this.element("span", {}, "JSON ↔ GUI · без перезапуска"), this.button("Отмена", "Отменить изменения", () => this.closeEditor()), this.button("Сохранить изменения", "Сохранить конфигурацию", () => this.saveEditor(), "punctum-primary"));
    e.append(header, tabs, content, this.message, footer);
  }
  preview() {
    try { this.apply(this.draft); this.setMessage(""); return true; }
    catch (error) { this.setMessage(error.message); return false; }
  }
  setMessage(message) { if (this.message) { this.message.textContent = message; } }
  renderModulesEditor(parent) {
    parent.append(this.element("h2", {}, "У каждого модуля своё место"), this.element("p", { class: "punctum-muted" }, "Перетаскивайте карточки между панелями или используйте список позиции и стрелки."));
    const board = this.element("div", { class: "punctum-layout-board" });
    for (const zone of ZONES) {
      const area = this.element("section", { class: "punctum-builder-zone", "data-zone": zone, "aria-label": `Панель ${ZONE_LABELS[zone]}` });
      area.append(this.element("h3", {}, ZONE_LABELS[zone]));
      area.addEventListener("dragover", event => { if (event.dataTransfer.types.includes("application/x-punctum-module")) { event.preventDefault(); area.dataset.dragover = "true"; } });
      area.addEventListener("dragleave", event => { if (!area.contains(event.relatedTarget)) { delete area.dataset.dragover; } });
      area.addEventListener("drop", event => {
        event.preventDefault(); event.stopPropagation();
        const id = event.dataTransfer.getData("application/x-punctum-module");
        const before = event.target.closest(".punctum-module-card")?.dataset.id;
        this.relocate(id, zone, before);
      });
      for (const mod of this.draft.modules.filter(item => item.zone === zone)) {
        const def = MODULE_TYPES[mod.type];
        const card = this.element("div", { class: "punctum-module-card", "data-id": mod.id, "data-disabled": !mod.enabled, draggable: "true" });
        card.addEventListener("dragstart", event => { event.dataTransfer.setData("application/x-punctum-module", mod.id); event.dataTransfer.effectAllowed = "move"; });
        const heading = this.element("div", { class: "punctum-card-heading" });
        heading.append(this.element("span", { class: "punctum-grip", "aria-hidden": "true" }, "⠿"), this.element("strong", {}, def.title));
        if (!def.required) {
          const enabled = this.element("input", { type: "checkbox", "aria-label": `Включить ${def.title}` });
          enabled.checked = mod.enabled;
          enabled.addEventListener("change", () => { mod.enabled = enabled.checked; this.preview(); card.dataset.disabled = !mod.enabled; });
          heading.append(enabled);
        }
        const controls = this.element("div", { class: "punctum-card-controls" });
        const select = this.element("select", { "aria-label": `Позиция: ${def.title}` });
        for (const target of def.zones) { select.append(this.element("option", { value: target }, ZONE_LABELS[target])); }
        select.value = zone;
        select.addEventListener("change", () => this.relocate(mod.id, select.value));
        const siblings = this.draft.modules.filter(item => item.zone === zone);
        const index = siblings.findIndex(item => item.id === mod.id);
        const up = this.button("↑", `Поднять ${def.title}`, () => this.relocate(mod.id, zone, siblings[index - 1].id));
        up.disabled = index === 0;
        const down = this.button("↓", `Опустить ${def.title}`, () => this.relocate(siblings[index + 1].id, zone, mod.id));
        down.disabled = index === siblings.length - 1;
        controls.append(select, up, down);
        if (!def.required) { controls.append(this.button("×", `Удалить ${def.title}`, () => { this.draft.modules = this.draft.modules.filter(item => item.id !== mod.id); this.preview(); this.renderEditor(); })); }
        card.append(heading, this.element("p", {}, def.description), controls);
        area.append(card);
      }
      if (area.childElementCount === 1) { area.append(this.element("p", { class: "punctum-empty-zone" }, "Перетащите модуль сюда")); }
      board.append(area);
    }
    const add = this.element("div", { class: "punctum-add-module" });
    const typeSelect = this.element("select", { "aria-label": "Тип нового модуля" });
    for (const [type, def] of Object.entries(MODULE_TYPES)) { if (!def.required) { typeSelect.append(this.element("option", { value: type }, def.title)); } }
    add.append(typeSelect, this.button("+ Добавить модуль", "Добавить выбранный модуль", () => {
      if (this.draft.modules.length >= 32) { this.setMessage("Максимум 32 модуля"); return; }
      const type = typeSelect.value;
      this.draft.modules.push({ id: `${type}-${Date.now().toString(36)}`, type, zone: "right", enabled: true });
      this.preview(); this.renderEditor();
    }));
    parent.append(board, add);
  }
  relocate(id, zone, beforeId) {
    try { this.draft = moveModule(this.draft, id, zone, beforeId); this.preview(); this.renderEditor(); }
    catch (error) { this.setMessage(error.message); }
  }
  renderThemeEditor(parent) {
    parent.append(this.element("h2", {}, "Тема и шрифты"));
    const presets = this.element("div", { class: "punctum-presets" });
    for (const [id, label] of [["forest", "Лес"], ["graphite", "Графит"], ["paper", "Бумага"]]) {
      const button = this.button(label, `Применить тему ${label}`, () => {
        const { fontFamily, fontSize } = this.draft.theme;
        this.draft.theme = { ...clone(PRESETS[id]), fontFamily, fontSize };
        this.preview(); this.renderEditor();
      }, `punctum-preset punctum-preset-${id}`);
      presets.append(button);
    }
    parent.append(presets);
    const fields = this.element("div", { class: "punctum-theme-fields" });
    const fontLabel = this.element("label", { class: "punctum-field punctum-font-field" });
    const fonts = this.element("select", { "data-theme-key": "fontFamily" });
    const genericFonts = [["system-ui", "Системный"], ["sans-serif", "Без засечек"], ["serif", "С засечками"], ["monospace", "Моноширинный"]];
    try { this.fontFamilies ??= Cc["@mozilla.org/gfx/fontenumerator;1"].getService(Ci.nsIFontEnumerator).EnumerateAllFonts().filter(isFontFamily); }
    catch { this.fontFamilies = ["Noto Sans", "DejaVu Sans", "Liberation Sans"]; }
    const fontOptions = new Map([...genericFonts, ...this.fontFamilies.map(name => [name, name])]);
    if (!fontOptions.has(this.draft.theme.fontFamily)) { fontOptions.set(this.draft.theme.fontFamily, this.draft.theme.fontFamily); }
    for (const [value, text] of fontOptions) { fonts.append(this.element("option", { value }, text)); }
    fonts.value = this.draft.theme.fontFamily;
    fonts.addEventListener("change", () => { this.draft.theme.fontFamily = fonts.value; this.preview(); });
    fontLabel.append(this.element("span", {}, "Шрифт интерфейса и новой вкладки"), fonts);
    fields.append(fontLabel);
    for (const [key, title] of [["accent", "Акцент"], ["background", "Фон окна"], ["surface", "Панели"], ["text", "Текст"]]) {
      const label = this.element("label", { class: "punctum-field" });
      const input = this.element("input", { type: "color", value: this.draft.theme[key], "data-theme-key": key });
      const value = this.element("span", { class: "punctum-color-value" }, this.draft.theme[key]);
      input.addEventListener("input", () => { this.draft.theme[key] = input.value; value.textContent = input.value; this.preview(); });
      label.append(this.element("span", {}, title), input, value);
      fields.append(label);
    }
    for (const [key, title, min, max, step, unit] of [["fontSize", "Размер шрифта", 10, 24, 1, "px"], ["opacity", "Непрозрачность фона новой вкладки", 0, 1, 0.01, "%"], ["radius", "Скругление", 0, 28, 1, "px"], ["sidebarWidth", "Ширина боковых панелей", 180, 400, 4, "px"]]) {
      const label = this.element("label", { class: "punctum-field punctum-range-field" });
      const input = this.element("input", { type: "range", min, max, step, value: this.draft.theme[key], "data-theme-key": key });
      const format = () => unit === "%" ? `${Math.round(this.draft.theme[key] * 100)}%` : `${this.draft.theme[key]} px`;
      const output = this.element("output", {}, format());
      input.addEventListener("input", () => { this.draft.theme[key] = Number(input.value); output.textContent = format(); this.preview(); });
      label.append(this.element("span", {}, title), input, output);
      fields.append(label);
    }
    for (const [key, title, options] of [["mode", "Цветовая схема", [["dark", "Тёмная"], ["light", "Светлая"]]], ["density", "Плотность", [["comfortable", "Комфортная"], ["compact", "Компактная"]]]]) {
      const label = this.element("label", { class: "punctum-field" });
      const input = this.element("select", { "data-theme-key": key });
      for (const [value, text] of options) { input.append(this.element("option", { value }, text)); }
      input.value = this.draft.theme[key];
      input.addEventListener("change", () => { this.draft.theme[key] = input.value; this.preview(); });
      label.append(this.element("span", {}, title), input); fields.append(label);
    }
    parent.append(fields, this.element("p", { class: "punctum-muted" }, "Непрозрачность меняет только фон новой вкладки. Логотип, текст, поле поиска и панели остаются чёткими. Размытие за прозрачным фоном создаёт композитор рабочего стола."));
  }
  renderStartEditor(parent) {
    parent.append(this.element("h2", {}, "Новая вкладка"));
    const fields = this.element("div", { class: "punctum-start-fields" });
    for (const [key, title] of [["search", "Поиск и адресная строка"], ["bookmarks", "Плитки закладок"], ["weather", "Погода"]]) {
      const label = this.element("label", { class: "punctum-field" });
      const input = this.element("input", { type: "checkbox", "data-start-key": key });
      input.checked = this.draft.newTab[key];
      input.addEventListener("change", () => { this.draft.newTab[key] = input.checked; this.preview(); });
      label.append(this.element("span", {}, title), input);
      fields.append(label);
    }
    const location = this.draft.newTab.weatherLocation;
    const city = this.element("div", { class: "punctum-field" });
    city.append(this.element("span", {}, location ? `Город: ${location.name}` : "Город выбирается в погодном виджете"));
    if (location) { city.append(this.button("Сбросить", "Сбросить город погоды", () => { this.draft.newTab.weatherLocation = null; this.preview(); this.renderEditor(); })); }
    fields.append(city);
    parent.append(fields, this.element("p", { class: "punctum-muted" }, "Цвета и шрифт новой вкладки меняются в разделе «Внешний вид». Плитки используют ваши закладки."));
  }
  renderJSONEditor(parent) {
    parent.append(this.element("h2", {}, "Один конфиг. Весь интерфейс."), this.element("p", { class: "punctum-muted" }, PunctumConfig.path));
    this.jsonInput = this.element("textarea", { class: "punctum-json", spellcheck: "false", "aria-label": "JSON конфигурация" });
    this.jsonInput.value = JSON.stringify(this.draft, null, 2);
    const actions = this.element("div", { class: "punctum-json-actions" });
    const file = this.element("input", { type: "file", accept: ".json,application/json", "aria-label": "Импортировать JSON" });
    file.addEventListener("change", async () => {
      try {
        if (!file.files[0]) { return; }
        if (file.files[0].size > MAX_CONFIG_BYTES) { throw new Error("Конфиг слишком большой (максимум 128 КБ)"); }
        const next = validateConfig(JSON.parse(await file.files[0].text()));
        this.draft = next; this.jsonInput.value = JSON.stringify(next, null, 2); this.preview();
      } catch (error) { this.setMessage(error.message); }
    });
    actions.append(this.button("Проверить и показать", "Проверить JSON и показать изменения", () => { if (this.readJSON()) { this.preview(); this.setMessage("Конфигурация корректна. Нажмите «Сохранить изменения», чтобы записать её на диск."); } }), this.button("Скопировать", "Скопировать JSON", () => {
      Cc["@mozilla.org/widget/clipboardhelper;1"].getService(Ci.nsIClipboardHelper).copyString(this.jsonInput.value);
      this.setMessage("JSON скопирован");
    }), file, this.button("Перечитать с диска", "Загрузить конфиг с диска", async () => {
      this.draft = await PunctumConfig.reload(); this.preview(); this.renderEditor();
    }), this.button("Сбросить", "Вернуть стандартную конфигурацию в предпросмотр", () => { this.draft = clone(DEFAULT_CONFIG); this.preview(); this.renderEditor(); }));
    parent.append(this.jsonInput, actions);
  }
  readJSON() {
    try {
      if (this.jsonInput?.value.length > MAX_CONFIG_BYTES) { throw new Error("Конфиг слишком большой (максимум 128 КБ)"); }
      this.draft = validateConfig(JSON.parse(this.jsonInput.value));
      return true;
    } catch (error) { this.setMessage(error.message); return false; }
  }
  async saveEditor() {
    if (this.saving || (this.activePage === "json" && !this.readJSON())) { return; }
    this.saving = true;
    try { this.saved = await PunctumConfig.save(this.draft); this.closeEditor(); }
    catch (error) { this.setMessage(`Не удалось сохранить: ${error.message}`); }
    finally { this.saving = false; }
  }
  closeEditor() {
    this.backdrop?.remove();
    this.editor?.remove(); this.editor = null; this.jsonInput = null;
    this.apply(this.saved);
    if (this.previousFocus?.isConnected) { this.previousFocus.focus(); }
  }
  destroy() {
    this.destroyed = true;
    for (const browser of this.transparentBrowsers.keys()) { this.restoreBrowserTransparency(browser); }
    this.document.documentElement.removeAttribute("punctum-startpage");
    PunctumConfig.forgetWindow(this.window);
    for (const cleanup of this.cleanups.splice(0)) { cleanup(); }
    this.window.clearInterval(this.clockTimer);
    if (this.tabFrame) { this.window.cancelAnimationFrame(this.tabFrame); }
    this.editor?.remove();
    this.backdrop?.remove();
    this.recovery?.remove();
    this.navigationMarker?.after(this.navigation);
    for (const node of Object.values(this.zones)) { node.remove(); }
    this.navigationMarker?.remove();
    this.style?.remove();
    this.document.documentElement.removeAttribute("punctum-active");
  }
}

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

export const ZONES = Object.freeze(["top", "left", "right", "bottom"]);
export const MAX_CONFIG_BYTES = 128 * 1024;
export const MODULE_TYPES = Object.freeze({
  brand: { title: "Punctum", description: "Логотип и конструктор", zones: ZONES },
  navigation: { title: "Адресная строка", description: "Навигация, защита сайта и кнопки расширений", zones: ["top", "bottom"], required: true },
  tabs: { title: "Вкладки", description: "Открытые страницы, новые и закреплённые вкладки", zones: ZONES, required: true },
  bookmarks: { title: "Закладки", description: "Сохранённые сайты: добавление и удаление ссылок", zones: ZONES },
  tools: { title: "Инструменты", description: "Загрузки, расширения и настройки браузера", zones: ZONES },
  clock: { title: "Часы", description: "Локальное время", zones: ZONES },
  spacer: { title: "Свободное место", description: "Разделитель между модулями", zones: ZONES },
});

export const DEFAULT_CONFIG = {
  version: 1,
  theme: {
    mode: "dark", accent: "#b8c5a0", background: "#171b18",
    surface: "#222823", text: "#edf1e9", opacity: 0.96,
    radius: 12, sidebarWidth: 240, density: "comfortable",
    fontFamily: "system-ui", fontSize: 13,
  },
  modules: [
    { id: "identity", type: "brand", zone: "left", enabled: true },
    { id: "address", type: "navigation", zone: "top", enabled: true },
    { id: "quicklinks", type: "bookmarks", zone: "left", enabled: true },
    { id: "open-tabs", type: "tabs", zone: "left", enabled: true },
    { id: "space", type: "spacer", zone: "left", enabled: true },
    { id: "utilities", type: "tools", zone: "left", enabled: true },
    { id: "time", type: "clock", zone: "bottom", enabled: true },
  ],
  bookmarks: [
    { title: "MDN", url: "https://developer.mozilla.org/" },
    { title: "GitHub", url: "https://github.com/" },
    { title: "Wikipedia", url: "https://www.wikipedia.org/" },
  ],
  newTab: { search: true, bookmarks: true, weather: true, weatherLocation: null },
};

export const PRESETS = {
  forest: { ...DEFAULT_CONFIG.theme },
  graphite: { ...DEFAULT_CONFIG.theme, accent: "#b9b8f5", background: "#19191e", surface: "#25252e", text: "#eeeef4" },
  paper: { ...DEFAULT_CONFIG.theme, mode: "light", accent: "#4e664a", background: "#e9ebe3", surface: "#f6f7f1", text: "#253023", opacity: 1 },
};

export function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

export function isFontFamily(value) {
  return typeof value === "string" && value.length <= 120 && !!value.trim() && /^[\p{L}\p{M}\p{N} ._'-]+$/u.test(value);
}

function fail(path, message) {
  throw new Error(`${path}: ${message}`);
}

function record(value, path, keys) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    fail(path, "ожидался объект");
  }
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) {
      fail(`${path}.${key}`, "неизвестное поле");
    }
  }
}

export function validateConfig(input) {
  record(input, "config", ["version", "theme", "modules", "bookmarks", "newTab"]);
  if (input.version !== 1) {
    fail("version", "поддерживается версия 1");
  }
  record(input.theme, "theme", Object.keys(DEFAULT_CONFIG.theme));
  const theme = { fontFamily: DEFAULT_CONFIG.theme.fontFamily, fontSize: DEFAULT_CONFIG.theme.fontSize, ...input.theme };
  input = { ...input, theme };
  if (!["dark", "light"].includes(theme.mode)) {
    fail("theme.mode", "dark или light");
  }
  for (const key of ["accent", "background", "surface", "text"]) {
    if (typeof theme[key] !== "string" || !/^#[0-9a-f]{6}$/i.test(theme[key])) {
      fail(`theme.${key}`, "цвет в формате #RRGGBB");
    }
  }
  for (const [key, min, max] of [["opacity", 0, 1], ["radius", 0, 28], ["sidebarWidth", 180, 400]]) {
    if (typeof theme[key] !== "number" || !Number.isFinite(theme[key]) || theme[key] < min || theme[key] > max) {
      fail(`theme.${key}`, `число от ${min} до ${max}`);
    }
  }
  if (!["comfortable", "compact"].includes(theme.density)) {
    fail("theme.density", "comfortable или compact");
  }
  if (!isFontFamily(theme.fontFamily)) {
    fail("theme.fontFamily", "название шрифта до 120 символов, без CSS-кода");
  }
  if (!Number.isInteger(theme.fontSize) || theme.fontSize < 10 || theme.fontSize > 24) {
    fail("theme.fontSize", "целое число от 10 до 24");
  }
  if (Object.hasOwn(input, "newTab")) { record(input.newTab, "newTab", Object.keys(DEFAULT_CONFIG.newTab)); }
  input.newTab = { ...DEFAULT_CONFIG.newTab, ...input.newTab };
  for (const key of ["search", "bookmarks", "weather"]) {
    if (typeof input.newTab[key] !== "boolean") { fail(`newTab.${key}`, "ожидалось true или false"); }
  }
  const location = input.newTab.weatherLocation;
  if (location !== null) {
    record(location, "newTab.weatherLocation", ["name", "latitude", "longitude"]);
    if (typeof location.name !== "string" || !location.name.trim() || location.name.length > 120) { fail("newTab.weatherLocation.name", "название города до 120 символов"); }
    for (const [key, limit] of [["latitude", 90], ["longitude", 180]]) {
      if (typeof location[key] !== "number" || !Number.isFinite(location[key]) || Math.abs(location[key]) > limit) { fail(`newTab.weatherLocation.${key}`, `число от -${limit} до ${limit}`); }
    }
  }
  if (!Array.isArray(input.modules) || input.modules.length > 32) {
    fail("modules", "массив, максимум 32 модуля");
  }
  const ids = new Set();
  const singletons = new Set();
  for (const [i, mod] of input.modules.entries()) {
    const path = `modules[${i}]`;
    record(mod, path, ["id", "type", "zone", "enabled"]);
    if (typeof mod.id !== "string" || !/^[a-z][a-z0-9-]{0,47}$/.test(mod.id) || ids.has(mod.id)) {
      fail(`${path}.id`, "уникальный идентификатор: a-z, 0-9 и дефис, до 48 символов");
    }
    ids.add(mod.id);
    if (!Object.hasOwn(MODULE_TYPES, mod.type)) {
      fail(`${path}.type`, "неизвестный тип модуля");
    }
    const definition = MODULE_TYPES[mod.type];
    if (!definition.zones.includes(mod.zone)) {
      fail(`${path}.zone`, `допустимо: ${definition.zones.join(", ")}`);
    }
    if (typeof mod.enabled !== "boolean") {
      fail(`${path}.enabled`, "ожидалось true или false");
    }
    if (definition.required) {
      if (singletons.has(mod.type) || !mod.enabled) {
        fail(path, "вкладки и адресная строка должны быть включены в единственном экземпляре");
      }
      singletons.add(mod.type);
    }
  }
  for (const [type, def] of Object.entries(MODULE_TYPES)) {
    if (def.required && !singletons.has(type)) {
      fail("modules", `обязательный модуль: ${type}`);
    }
  }
  if (!Array.isArray(input.bookmarks) || input.bookmarks.length > 32) {
    fail("bookmarks", "массив, максимум 32 ссылки");
  }
  for (const [i, link] of input.bookmarks.entries()) {
    record(link, `bookmarks[${i}]`, ["title", "url"]);
    if (typeof link.title !== "string" || !link.title.trim() || link.title.length > 80) {
      fail(`bookmarks[${i}].title`, "название от 1 до 80 символов");
    }
    let url;
    if (typeof link.url !== "string" || link.url.length > 2048) {
      fail(`bookmarks[${i}].url`, "URL должен быть строкой не длиннее 2048 символов");
    }
    try { url = new URL(link.url); } catch { fail(`bookmarks[${i}].url`, "неверный URL"); }
    if (!["https:", "http:"].includes(url.protocol)) {
      fail(`bookmarks[${i}].url`, "разрешены только https и http");
    }
  }
  const serialized = JSON.stringify(input, null, 2);
  if (new TextEncoder().encode(serialized).byteLength > MAX_CONFIG_BYTES) {
    fail("config", "максимальный размер — 128 КБ в UTF-8");
  }
  return JSON.parse(serialized);
}

export function moveModule(config, id, zone, beforeId = null) {
  const draft = clone(config);
  const index = draft.modules.findIndex(mod => mod.id === id);
  if (index < 0) {
    fail("module", "модуль не найден");
  }
  if (id === beforeId) {
    return validateConfig(draft);
  }
  const [mod] = draft.modules.splice(index, 1);
  mod.zone = zone;
  let target = beforeId ? draft.modules.findIndex(item => item.id === beforeId && item.zone === zone) : -1;
  if (target < 0) {
    target = draft.modules.length;
  }
  draft.modules.splice(target, 0, mod);
  return validateConfig(draft);
}

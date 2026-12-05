/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

export function fontStack(family) {
  return ["system-ui", "sans-serif", "serif", "monospace"].includes(family)
    ? family : `${JSON.stringify(family)}, system-ui, sans-serif`;
}

export function applyTheme(root, theme) {
  for (const key of ["accent", "background", "surface", "text", "opacity"]) {
    root.style.setProperty(`--punctum-${key}`, theme[key]);
  }
  root.style.setProperty("--punctum-radius", `${theme.radius}px`);
  root.style.setProperty("--punctum-sidebar-width", `${theme.sidebarWidth}px`);
  root.style.setProperty("--punctum-font-family", fontStack(theme.fontFamily));
  root.style.setProperty("--punctum-font-size", `${theme.fontSize}px`);
  root.setAttribute("punctum-mode", theme.mode);
  root.setAttribute("punctum-density", theme.density);
  root.style.colorScheme = theme.mode;
}

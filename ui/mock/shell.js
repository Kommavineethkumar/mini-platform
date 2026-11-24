/* Mini — minimal UI mock: the shell, and the small kit every app view is built from.
   Classic script (no modules, no build) so index.html opens straight from the file system.
   Everything an app needs is on `window.Mini`. An app is one file that calls `Mini.app({...})`. */
(() => {
"use strict";

/* Real icon set, copied by script from ui/kit/src/icons.ts (16px grid, 1.4 stroke, currentColor). */
const ICONS = /*ICONS*/{"globe":"<circle cx=\"8\" cy=\"8\" r=\"6.2\"></circle><path d=\"M1.8 8h12.4M8 1.8c1.9 1.8 2.8 3.9 2.8 6.2S9.9 12.4 8 14.2C6.1 12.4 5.2 10.3 5.2 8S6.1 3.6 8 1.8z\"></path>","agent":"<path d=\"M8 1.8l1.5 4.2 4.3 1.6-4.3 1.6L8 13.4l-1.5-4.2L2.2 7.6l4.3-1.6z\"></path>","term":"<rect x=\"1.8\" y=\"2.8\" width=\"12.4\" height=\"10.4\" rx=\"2\"></rect><path d=\"M4.6 6.3l2 1.7-2 1.7M8.2 10.2h3.2\"></path>","code":"<path d=\"M5.6 4.6L2.4 8l3.2 3.4M10.4 4.6L13.6 8l-3.2 3.4M9 3.4l-2 9.2\"></path>","mic":"<rect x=\"5.8\" y=\"1.8\" width=\"4.4\" height=\"7.6\" rx=\"2.2\"></rect><path d=\"M3.4 7.6a4.6 4.6 0 0 0 9.2 0M8 12.2v2\"></path>","grid":"<rect x=\"2.2\" y=\"2.2\" width=\"4.6\" height=\"4.6\" rx=\"1.2\"></rect><rect x=\"9.2\" y=\"2.2\" width=\"4.6\" height=\"4.6\" rx=\"1.2\"></rect><rect x=\"2.2\" y=\"9.2\" width=\"4.6\" height=\"4.6\" rx=\"1.2\"></rect><rect x=\"9.2\" y=\"9.2\" width=\"4.6\" height=\"4.6\" rx=\"1.2\"></rect>","gear":"<circle cx=\"8\" cy=\"8\" r=\"2.2\"></circle><path d=\"M6.8 1.6h2.4l.4 1.5c.4.1.8.3 1.1.5l1.4-.7 1.7 1.7-.7 1.4c.2.3.4.7.5 1.1l1.5.4v2.4l-1.5.4c-.1.4-.3.8-.5 1.1l.7 1.4-1.7 1.7-1.4-.7c-.3.2-.7.4-1.1.5l-.4 1.5H6.8l-.4-1.5c-.4-.1-.8-.3-1.1-.5l-1.4.7-1.7-1.7.7-1.4c-.2-.3-.4-.7-.5-1.1L.9 9.2V6.8l1.5-.4c.1-.4.3-.8.5-1.1l-.7-1.4 1.7-1.7 1.4.7c.3-.2.7-.4 1.1-.5z\"></path>","plus":"<path d=\"M8 3v10M3 8h10\"></path>","minus":"<path d=\"M3 8h10\"></path>","x":"<path d=\"M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6\"></path>","left":"<path d=\"M9.8 3.4L5.2 8l4.6 4.6\"></path>","right":"<path d=\"M6.2 3.4L10.8 8l-4.6 4.6\"></path>","down":"<path d=\"M3.8 6l4.2 4.2L12.2 6\"></path>","up":"<path d=\"M3.8 10.2L8 6l4.2 4.2\"></path>","sidebar":"<rect x=\"1.8\" y=\"2.8\" width=\"12.4\" height=\"10.4\" rx=\"2\"></rect><path d=\"M6 2.8v10.4\"></path>","popout":"<path d=\"M9.2 2.4h4.4v4.4M13.6 2.4L8 8M11.8 9.6v3a1 1 0 0 1-1 1H3.4a1 1 0 0 1-1-1V5.2a1 1 0 0 1 1-1h3\"></path>","more":"<circle cx=\"3.6\" cy=\"8\" r=\".9\"></circle><circle cx=\"8\" cy=\"8\" r=\".9\"></circle><circle cx=\"12.4\" cy=\"8\" r=\".9\"></circle>","doc":"<path d=\"M4 1.8h5.2L12.4 5v8.2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V2.8a1 1 0 0 1 1-1z\"></path><path d=\"M9 1.8V5.2h3.4M5.4 8.4h5.2M5.4 11h3.6\"></path>","search":"<circle cx=\"7\" cy=\"7\" r=\"4.6\"></circle><path d=\"M10.4 10.4l3.6 3.6\"></path>","check":"<path d=\"M3.2 8.4l3 3 6.6-6.8\"></path>","lay1":"<rect x=\"2\" y=\"3\" width=\"12\" height=\"10\" rx=\"1.6\"></rect>","lay2":"<rect x=\"2\" y=\"3\" width=\"12\" height=\"10\" rx=\"1.6\"></rect><path d=\"M8.6 3v10\"></path>","lay3":"<rect x=\"2\" y=\"3\" width=\"12\" height=\"10\" rx=\"1.6\"></rect><path d=\"M9.4 3v6.2M2 9.2h12\"></path>","lay4":"<rect x=\"2\" y=\"3\" width=\"12\" height=\"10\" rx=\"1.6\"></rect><path d=\"M8 3v10M2 8h12\"></path>","send":"<path d=\"M8 13V3.4M4 7.2L8 3.2l4 4\"></path>","lock":"<rect x=\"3.4\" y=\"7\" width=\"9.2\" height=\"6.8\" rx=\"1.6\"></rect><path d=\"M5.4 7V5.2a2.6 2.6 0 0 1 5.2 0V7\"></path>","shield":"<path d=\"M8 1.8l5.2 2v4c0 3-2.2 5.4-5.2 6.4C5 13.2 2.8 10.8 2.8 7.8v-4z\"></path>","book":"<path d=\"M3 2.6h4.2a1.6 1.6 0 0 1 1.6 1.6v9.4a1.4 1.4 0 0 0-1.4-1.4H3zM13 2.6H8.8\"></path><path d=\"M13 2.6v9.6H9.2a1.4 1.4 0 0 0-1.4 1.4\"></path>","pin":"<path d=\"M6 2h4l-.6 4 2.4 2.4H4.2L6.6 6zM8 8.4v5.4\"></path>","clock":"<circle cx=\"8\" cy=\"8\" r=\"6\"></circle><path d=\"M8 4.6V8l2.2 1.4\"></path>","bookmark":"<path d=\"M4.4 2.4h7.2v11.2L8 10.8l-3.6 2.8z\"></path>","window":"<rect x=\"1.8\" y=\"2.8\" width=\"12.4\" height=\"10.4\" rx=\"2\"></rect><path d=\"M1.8 5.6h12.4\"></path>","cursor":"<path d=\"M3.4 2.6l9 4.2-3.8 1.2-1.6 3.8z\"></path>","link":"<path d=\"M6.6 9.4l2.8-2.8M5.4 7.4L4 8.8a2.6 2.6 0 0 0 3.7 3.7l1.4-1.4M10.6 8.6L12 7.2a2.6 2.6 0 0 0-3.7-3.7L6.9 4.9\"></path>","pause":"<path d=\"M5.6 3.6v8.8M10.4 3.6v8.8\"></path>","stop":"<rect x=\"3.8\" y=\"3.8\" width=\"8.4\" height=\"8.4\" rx=\"1.4\"></rect>","play":"<path d=\"M5 3.2l7.4 4.8L5 12.8z\"></path>","user":"<circle cx=\"8\" cy=\"5.6\" r=\"2.6\"></circle><path d=\"M2.8 13.6c.8-2.4 2.8-3.6 5.2-3.6s4.4 1.2 5.2 3.6\"></path>","users":"<circle cx=\"6\" cy=\"5.8\" r=\"2.3\"></circle><path d=\"M1.8 13.4c.6-2.1 2.2-3.2 4.2-3.2s3.6 1.1 4.2 3.2\"></path><path d=\"M10.4 3.6a2.3 2.3 0 0 1 0 4.4M11.6 10.4c1.3.4 2.2 1.4 2.6 3\"></path>","org":"<rect x=\"2.6\" y=\"2.6\" width=\"6.4\" height=\"10.8\" rx=\"1\"></rect><path d=\"M9 6.4h3.4a1 1 0 0 1 1 1v6H9M4.8 5h2M4.8 7.6h2M4.8 10.2h2\"></path>","note":"<path d=\"M3 2.8h10v7.4L10 13.2H3z\"></path><path d=\"M10 13.2v-3h3\"></path>","box":"<path d=\"M8 1.8l5.6 3v6.4L8 14.2 2.4 11.2V4.8z\"></path><path d=\"M2.4 4.8L8 7.8l5.6-3M8 7.8v6.4\"></path>","download":"<path d=\"M8 2.4v8M4.6 7.4L8 10.8l3.4-3.4M2.8 13.4h10.4\"></path>","upload":"<path d=\"M8 10.8v-8M4.6 5.8L8 2.4l3.4 3.4M2.8 13.4h10.4\"></path>","history":"<path d=\"M2.6 8a5.4 5.4 0 1 0 1.6-3.8M2.4 2.6v2.6H5\"></path><path d=\"M8 5v3.2l2 1.2\"></path>","puzzle":"<path d=\"M3 5.4h2.4a1.4 1.4 0 1 1 2.8 0H11v2.4a1.4 1.4 0 1 1 0 2.8V13H3z\"></path>","eye":"<path d=\"M1.6 8s2.4-4.4 6.4-4.4S14.4 8 14.4 8 12 12.4 8 12.4 1.6 8 1.6 8z\"></path><circle cx=\"8\" cy=\"8\" r=\"1.9\"></circle>","key":"<circle cx=\"5.2\" cy=\"10.8\" r=\"2.6\"></circle><path d=\"M7.1 9l5.5-5.5M10.8 5.2l1.6 1.6M9.4 6.6l1.2 1.2\"></path>","star":"<path d=\"M8 2.2l1.8 3.7 4 .6-2.9 2.8.7 4L8 11.4l-3.6 1.9.7-4-2.9-2.8 4-.6z\"></path>","folder":"<path d=\"M2 4.2a1 1 0 0 1 1-1h3.2l1.4 1.6H13a1 1 0 0 1 1 1v6.8a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z\"></path>","file":"<path d=\"M4 1.8h5.2L12.4 5v8.2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V2.8a1 1 0 0 1 1-1z\"></path><path d=\"M9 1.8V5.2h3.4\"></path>","branch":"<circle cx=\"4.4\" cy=\"3.6\" r=\"1.5\"></circle><circle cx=\"4.4\" cy=\"12.4\" r=\"1.5\"></circle><circle cx=\"11.6\" cy=\"5.6\" r=\"1.5\"></circle><path d=\"M4.4 5.1v5.8M11.6 7.1c0 2.4-2 3-4.4 3.6-1.4.3-2.4.9-2.8 1.7\"></path>","bell":"<path d=\"M4 11V7.4a4 4 0 0 1 8 0V11l1.2 1.4H2.8z\"></path><path d=\"M6.6 13.6a1.5 1.5 0 0 0 2.8 0\"></path>","filter":"<path d=\"M2.4 3.2h11.2L9.2 8.6v4.2l-2.4 1V8.6z\"></path>","update":"<circle cx=\"8\" cy=\"8\" r=\"5.8\"></circle><path d=\"M8 11.2V5.2M5.4 7.8L8 5.2l2.6 2.6\"></path>","refresh":"<path d=\"M13 4.6V2.4M13 4.6h-2.2M13 4.6A5.4 5.4 0 1 0 13.4 9\"></path>","sync":"<path d=\"M2.8 6.4A5.4 5.4 0 0 1 12.6 5M13.2 9.6A5.4 5.4 0 0 1 3.4 11M12.8 2.6V5h-2.4M3.2 13.4V11h2.4\"></path>","trash":"<path d=\"M2.8 4.4h10.4M6.2 4.4V2.8h3.6v1.6M4 4.4l.7 9h6.6l.7-9\"></path>","edit":"<path d=\"M10.6 2.6l2.8 2.8-7.8 7.8H2.8v-2.8z\"></path>","copy":"<rect x=\"5\" y=\"5\" width=\"8.6\" height=\"8.6\" rx=\"1.6\"></rect><path d=\"M11 5V3.4a1 1 0 0 0-1-1H3.4a1 1 0 0 0-1 1V10a1 1 0 0 0 1 1H5\"></path>","warn":"<path d=\"M8 2l6.4 11.2H1.6z\"></path><path d=\"M8 6.4v3M8 11.2v.2\"></path>","info":"<circle cx=\"8\" cy=\"8\" r=\"6\"></circle><path d=\"M8 7.2v4M8 5v.2\"></path>","server":"<rect x=\"2.2\" y=\"2.4\" width=\"11.6\" height=\"4.6\" rx=\"1.2\"></rect><rect x=\"2.2\" y=\"9\" width=\"11.6\" height=\"4.6\" rx=\"1.2\"></rect><path d=\"M4.6 4.7h.2M4.6 11.3h.2\"></path>","laptop":"<rect x=\"3\" y=\"3\" width=\"10\" height=\"7.4\" rx=\"1.2\"></rect><path d=\"M1.4 12.8h13.2\"></path>","cloud":"<path d=\"M4.6 12.4a3 3 0 0 1-.4-6A4 4 0 0 1 12 6.6a2.9 2.9 0 0 1-.4 5.8z\"></path>","chart":"<path d=\"M2.4 13.4h11.2M4.4 11V7.6M7.2 11V4.4M10 11V8.6M12.8 11V6\"></path>","mail":"<rect x=\"2\" y=\"3.4\" width=\"12\" height=\"9.2\" rx=\"1.6\"></rect><path d=\"M2.4 4.2L8 8.6l5.6-4.4\"></path>","cal":"<rect x=\"2.2\" y=\"3\" width=\"11.6\" height=\"10.6\" rx=\"1.6\"></rect><path d=\"M2.2 6.4h11.6M5.4 1.8v2.4M10.6 1.8v2.4\"></path>","speaker":"<path d=\"M2.4 6h2.4L8.4 3v10L4.8 10H2.4z\"></path><path d=\"M10.6 5.6a3.4 3.4 0 0 1 0 4.8M12.4 3.8a6 6 0 0 1 0 8.4\"></path>","reader":"<rect x=\"2.6\" y=\"2\" width=\"10.8\" height=\"12\" rx=\"1.6\"></rect><path d=\"M5 5h6M5 7.6h6M5 10.2h4\"></path>","pip":"<rect x=\"1.8\" y=\"2.8\" width=\"12.4\" height=\"10.4\" rx=\"2\"></rect><rect x=\"8\" y=\"7.8\" width=\"4.4\" height=\"3.6\" rx=\".8\"></rect>","split":"<rect x=\"1.8\" y=\"2.8\" width=\"12.4\" height=\"10.4\" rx=\"2\"></rect><path d=\"M8 2.8v10.4\"></path>","tag":"<path d=\"M2.4 2.4h5.4l5.8 5.8-5.4 5.4-5.8-5.8z\"></path><circle cx=\"5.2\" cy=\"5.2\" r=\".9\"></circle>","db":"<ellipse cx=\"8\" cy=\"3.8\" rx=\"5\" ry=\"1.8\"></ellipse><path d=\"M3 3.8v8.4c0 1 2.2 1.8 5 1.8s5-.8 5-1.8V3.8M3 8c0 1 2.2 1.8 5 1.8S13 9 13 8\"></path>","cpu":"<rect x=\"4\" y=\"4\" width=\"8\" height=\"8\" rx=\"1.4\"></rect><path d=\"M6.4 1.8V4M9.6 1.8V4M6.4 12v2.2M9.6 12v2.2M1.8 6.4H4M1.8 9.6H4M12 6.4h2.2M12 9.6h2.2\"></path>","map":"<path d=\"M1.8 3.8l4-1.6 4.4 1.6 4-1.6v10l-4 1.6-4.4-1.6-4 1.6z\"></path><path d=\"M5.8 2.2v10M10.2 3.8v10\"></path>","flag":"<path d=\"M3.4 14V2.6M3.4 2.8h8.4l-1.6 3 1.6 3H3.4\"></path>","zap":"<path d=\"M8.8 1.8L3.4 9h4l-.8 5.2L12 7H8z\"></path>","layers":"<path d=\"M8 2l6 3.2-6 3.2-6-3.2z\"></path><path d=\"M2 8.4l6 3.2 6-3.2\"></path>","move":"<path d=\"M8 2v12M2 8h12M5.8 4.2L8 2l2.2 2.2M5.8 11.8L8 14l2.2-2.2M4.2 5.8L2 8l2.2 2.2M11.8 5.8L14 8l-2.2 2.2\"></path>","columns":"<rect x=\"2\" y=\"2.6\" width=\"12\" height=\"10.8\" rx=\"1.6\"></rect><path d=\"M6 2.6v10.8M10 2.6v10.8\"></path>","list":"<path d=\"M5.4 4h8.2M5.4 8h8.2M5.4 12h8.2M2.6 4h.2M2.6 8h.2M2.6 12h.2\"></path>","kanban":"<rect x=\"2\" y=\"2.6\" width=\"3.4\" height=\"10.8\" rx=\"1\"></rect><rect x=\"6.3\" y=\"2.6\" width=\"3.4\" height=\"7\" rx=\"1\"></rect><rect x=\"10.6\" y=\"2.6\" width=\"3.4\" height=\"9\" rx=\"1\"></rect>","logout":"<path d=\"M9.6 2.6H12a1 1 0 0 1 1 1v8.8a1 1 0 0 1-1 1H9.6M6.6 5L3.6 8l3 3M3.6 8h7\"></path>","qr":"<rect x=\"2.4\" y=\"2.4\" width=\"4.2\" height=\"4.2\" rx=\".6\"></rect><rect x=\"9.4\" y=\"2.4\" width=\"4.2\" height=\"4.2\" rx=\".6\"></rect><rect x=\"2.4\" y=\"9.4\" width=\"4.2\" height=\"4.2\" rx=\".6\"></rect><path d=\"M9.4 9.4h1.6v1.6M13.6 9.4v4.2H9.4\"></path>","wand":"<path d=\"M2.6 13.4l8-8M9.4 4.2l2.4 2.4M12 1.8v1.6M14.2 4h-1.6M13.6 6.8l-1-1\"></path>","eyeoff":"<path d=\"M2 2l12 12M6.4 3.8A6.7 6.7 0 0 1 8 3.6c4 0 6.4 4.4 6.4 4.4a11 11 0 0 1-1.8 2.4M4.2 5.2A10.7 10.7 0 0 0 1.6 8S4 12.4 8 12.4a6.4 6.4 0 0 0 2.8-.6\"></path>","hand":"<path d=\"M5.6 8V3.6a1.1 1.1 0 0 1 2.2 0V7.4M7.8 3a1.1 1.1 0 0 1 2.2 0v4.4M10 4a1.1 1.1 0 0 1 2.2 0V9.6c0 2.4-1.6 4.4-4.2 4.4-2 0-3-1-4.2-2.6L2.6 9.8a1.1 1.1 0 0 1 1.8-1.2l1.2 1.2\"></path>","keyboard":"<rect x=\"1.6\" y=\"3.8\" width=\"12.8\" height=\"8.4\" rx=\"1.8\"></rect><path d=\"M4.2 6.6h.01M6.8 6.6h.01M9.4 6.6h.01M11.8 6.6h.01M4.8 9.4h6.4\"></path>","dock":"<rect x=\"2\" y=\"3\" width=\"12\" height=\"10\" rx=\"1.6\"></rect><path d=\"M2 9.4h12\"></path>","sidepanel":"<rect x=\"2\" y=\"3\" width=\"12\" height=\"10\" rx=\"1.6\"></rect><path d=\"M6 3v10\"></path>","beside":"<rect x=\"2\" y=\"3\" width=\"12\" height=\"10\" rx=\"1.6\"></rect><path d=\"M8 3v10M10.4 8h2\"></path>","cloudoff":"<path d=\"M4.6 12.4a3 3 0 0 1-.4-6A4 4 0 0 1 12 6.6a2.9 2.9 0 0 1-.4 5.8z\"></path><path d=\"M2.4 2.2l11.2 11.6\"></path>","usercopy":"<circle cx=\"8\" cy=\"4.4\" r=\"2.1\"></circle><path d=\"M4.6 9.8c.6-1.6 1.8-2.4 3.4-2.4s2.8.8 3.4 2.4\"></path><circle cx=\"3.8\" cy=\"11.2\" r=\"1.2\"></circle><circle cx=\"12.2\" cy=\"11.2\" r=\"1.2\"></circle><path d=\"M1.6 14.4c.4-.8 1.1-1.2 2.2-1.2M14.4 14.4c-.4-.8-1.1-1.2-2.2-1.2\"></path>"};
const isMac = /Mac|iP(hone|ad)/.test(navigator.platform);
const $ = (s, r = document) => r.querySelector(s);
const root = document.documentElement;

/* ───────────── dom ───────────── */
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
    else if (k === "data") Object.assign(el.dataset, v);
    else if (k === "tip") { el.dataset.tip = v; if (!el.getAttribute("aria-label")) el.setAttribute("aria-label", v); }
    else if (k === "kbd") el.dataset.kbd = v;
    else if (k === "html") el.innerHTML = v;
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k in el && typeof v !== "string") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  return add(el, kids);
}
function add(el, ...kids) {
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) el.append(k.nodeType ? k : document.createTextNode(String(k)));
  return el;
}
function icon(name, size = 16) {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const a = { width: size, height: size, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", "stroke-width": 1.4, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", class: "ic" };
  for (const k in a) s.setAttribute(k, a[k]);
  s.innerHTML = ICONS[name] || ICONS.box || "";
  return s;
}
/** An icon-only button. `quiet` shows it only while the bar (or a `.hover-host`) is hovered or focused. */
function iconBtn({ icon: name, tip, kbd, onclick, quiet, pressed, cls = "", size = 16, disabled }) {
  return h("button", { class: `icon-btn ${quiet ? "quiet " : ""}${cls}`, type: "button", tip, kbd, onclick, disabled, "aria-pressed": pressed == null ? null : String(!!pressed) }, icon(name, size));
}
function btn(label, { kind = "", onclick, icon: name, tip, kbd, disabled } = {}) {
  return h("button", { class: `btn ${kind}`, type: "button", onclick, tip, kbd, disabled }, name ? icon(name, 14) : null, label);
}
function toggle(value, onChange, label) {
  const b = h("button", { class: "switch", type: "button", role: "switch", "aria-checked": String(!!value), "aria-label": label, onclick: () => { const v = b.getAttribute("aria-checked") !== "true"; b.setAttribute("aria-checked", String(v)); onChange && onChange(v); } });
  return b;
}
function seg(options, value, onChange, label) {
  const el = h("div", { class: "seg", role: "group", "aria-label": label });
  const draw = v => el.replaceChildren(...options.map(o => { const [val, text] = Array.isArray(o) ? o : [o, o]; return h("button", { type: "button", "aria-pressed": String(val === v), onclick: () => { draw(val); onChange && onChange(val); } }, text); }));
  draw(value); return el;
}
function select(options, value, onChange, label) {
  const el = h("select", { class: "input", "aria-label": label, style: { width: "auto", minWidth: "120px" }, onchange: () => onChange && onChange(el.value) },
    options.map(o => { const [val, text] = Array.isArray(o) ? o : [o, o]; return h("option", { value: String(val), selected: String(val) === String(value) }, text); }));
  return el;
}
function setRow(label, note, control) {
  return h("div", { class: "set-row", data: { find: `${label} ${note || ""}`.toLowerCase() } }, h("div", { class: "grow" }, label, note ? h("small", null, note) : null), control);
}
function empty(iconName, title, text, ...actions) {
  return h("div", { class: "empty" }, h("div", { class: "glyph" }, icon(iconName, 24)), h("h2", null, title), text ? h("p", null, text) : null, actions.length ? h("div", { class: "row" }, actions) : null);
}

/* ───────────── state helpers ───────────── */
function store(init) {
  let s = init; const subs = new Set();
  return { get: () => s, set(p) { s = typeof p === "function" ? p(s) : { ...s, ...p }; for (const f of [...subs]) f(s); }, sub(f) { subs.add(f); return () => subs.delete(f); } };
}
/** A store that survives reloads (localStorage), so the mock remembers what you did. */
function persisted(key, init) {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem("mini-mock:" + key)); } catch { /* private mode or bad JSON: start fresh */ }
  const st = store(saved && typeof saved === "object" && !Array.isArray(saved) ? { ...init, ...saved } : init);
  st.sub(v => { try { localStorage.setItem("mini-mock:" + key, JSON.stringify(v)); } catch { /* storage full or blocked */ } });
  return st;
}
const bus = new Map();
const on = (type, fn) => { if (!bus.has(type)) bus.set(type, new Set()); bus.get(type).add(fn); return () => bus.get(type).delete(fn); };
const emit = (type, data) => { for (const f of [...(bus.get(type) || [])]) f(data); };

/* ───────────── keys ───────────── */
const CODE = { BracketLeft: "[", BracketRight: "]", Backslash: "\\", Slash: "/", Comma: ",", Period: ".", Equal: "=", Minus: "-", Enter: "enter", Escape: "esc", ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", Tab: "tab", Space: "space", Backspace: "backspace", Delete: "delete" };
const KEYNAME = { enter: "↵", esc: "Esc", up: "↑", down: "↓", left: "←", right: "→", tab: "⇥", space: "Space", backspace: "⌫", delete: "Del" };
function comboOf(e) {
  const c = e.code || "";
  const key = c.startsWith("Key") ? c.slice(3).toLowerCase() : c.startsWith("Digit") ? c.slice(5) : CODE[c] || (/^F\d+$/.test(c) ? c.toLowerCase() : "");
  // The mock runs inside a browser that keeps some ⌘ keys (⌘T, ⌘W, ⌘N…) for itself, so Ctrl counts as ⌘ here.
  return key ? [(e.metaKey || e.ctrlKey) && "mod", e.altKey && "alt", e.shiftKey && "shift", key].filter(Boolean).join("+") : "";
}
function norm(combo) {
  const p = combo.toLowerCase().split("+"), key = p.pop();
  return [(p.includes("mod") || p.includes("ctrl")) && "mod", p.includes("alt") && "alt", p.includes("shift") && "shift", key].filter(Boolean).join("+");
}
function kbdLabel(combo) {
  if (!combo) return "";
  const p = combo.toLowerCase().split("+"), key = p.pop();
  const sym = isMac ? { ctrl: "⌃", alt: "⌥", shift: "⇧", mod: "⌘" } : { ctrl: "Ctrl+", alt: "Alt+", shift: "Shift+", mod: "Ctrl+" };
  return ["ctrl", "alt", "shift", "mod"].filter(m => p.includes(m)).map(m => sym[m]).join("") + (KEYNAME[key] || key.toUpperCase());
}
const editable = el => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

/* ───────────── commands: one registry feeds the palette, the shortcut keys and the shortcuts sheet ───────────── */
const cmds = new Map(), providers = [];
const commands = {
  /** scope is an app id, or "shell". Each: { id, title, group?, kbd? (string|string[]), icon?, run, when?, hidden? } */
  add(scope, list) {
    if (!cmds.has(scope)) cmds.set(scope, []);
    for (const c of list) cmds.get(scope).push({ ...c, keys: [].concat(c.kbd || []).map(norm), kbd0: [].concat(c.kbd || [])[0] });
  },
  /** fn(query) → [{ icon, title, hint, run }] — live things to jump to (tabs, chats…), shown whatever app has focus. */
  provider(fn) { providers.push(fn); },
  run(scope, id) { const c = (cmds.get(scope) || []).find(x => x.id === id); if (c) c.run(); },
};

/* ───────────── layers: menu · popover · dialog · sheet ───────────── */
const stack = [];
function pushLayer(el, { onClose } = {}) {
  const restore = document.activeElement;
  $("#layers").append(el);
  const entry = { el, close };
  function close() {
    const i = stack.indexOf(entry); if (i < 0) return;
    while (stack.length > i + 1) stack[stack.length - 1].close();
    stack.pop(); el.remove();
    if (restore && restore.isConnected && restore !== document.body) restore.focus({ preventScroll: true });
    if (onClose) onClose();
    unpeekSoon();
  }
  stack.push(entry);
  return close;
}
const FOCUSABLE = 'button:not([disabled]):not([tabindex="-1"]), [href], input:not([disabled]), select, textarea, [tabindex="0"]';
function trap(layer) {
  layer.addEventListener("keydown", e => {
    if (e.key !== "Tab") return;
    const f = [...layer.querySelectorAll(FOCUSABLE)].filter(x => x.offsetParent !== null); if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
}
function focusFirst(box) {
  const t = box.querySelector("[autofocus]") || box.querySelector(".body input, .body textarea, .body select") || box.querySelector(".btn.primary") || box.querySelector(FOCUSABLE) || box;
  t.focus({ preventScroll: true }); if (t.select && t.tagName === "INPUT") t.select();
}
function place(el, anchor, o = {}) {
  const r = anchor && anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y, width: 0 };
  const w = el.offsetWidth, ht = el.offsetHeight, vw = innerWidth, vh = innerHeight, gap = o.gap ?? 4;
  let x, y;
  if (o.side === "right") { x = r.right + gap; y = r.top - 4; if (x + w > vw - 8) x = r.left - w - gap; }
  else {
    x = o.align === "end" ? r.right - w : o.align === "center" ? r.left + r.width / 2 - w / 2 : r.left;
    y = r.bottom + gap; if (y + ht > vh - 8 && r.top - ht - gap > 8) y = r.top - ht - gap;
  }
  el.style.left = Math.max(8, Math.min(x, vw - w - 8)) + "px";
  el.style.top = Math.max(8, Math.min(y, vh - ht - 8)) + "px";
}
function anchored(anchor, onClose) {
  const layer = h("div", { class: "layer" }), isEl = anchor && anchor.nodeType;
  if (isEl) anchor.setAttribute("aria-expanded", "true");
  const close = pushLayer(layer, { onClose() { if (isEl) anchor.removeAttribute("aria-expanded"); if (onClose) onClose(); } });
  layer.addEventListener("mousedown", e => { if (e.target === layer) { e.preventDefault(); close(); } });
  layer.addEventListener("contextmenu", e => { e.preventDefault(); if (e.target === layer) close(); });
  return { layer, close };
}
/** items: array or () => array of { label, icon?, kbd?, hint?, checked?, danger?, disabled?, keep?, run?, items? } | "-" | { heading } | { el } */
function menu(anchor, items, o = {}) {
  const { layer, close } = anchored(anchor, o.onClose);
  const panel = menuPanel(items, close);
  layer.append(panel); place(panel, anchor, o); panel.focus({ preventScroll: true });
  return { close };
}
function menuPanel(items, closeAll, parent) {
  const panel = h("div", { class: "menu", role: "menu", tabIndex: -1 });
  let sub = null, timer = 0;
  const closeSub = () => { clearTimeout(timer); if (sub) { sub._closeSub(); sub.remove(); sub = null; } };
  const hot = el => { for (const x of panel.querySelectorAll(":scope > .mi.hot")) x.classList.remove("hot"); if (el) { el.classList.add("hot"); el.scrollIntoView({ block: "nearest" }); } };
  const rows = () => [...panel.querySelectorAll(':scope > .mi:not([aria-disabled="true"])')];
  const openSub = (row, it, viaKeys) => {
    closeSub(); sub = menuPanel(it.items, closeAll, panel); sub._row = row;
    sub.addEventListener("mouseenter", () => { clearTimeout(timer); hot(row); });
    panel.parentNode.append(sub); place(sub, row, { side: "right" });
    if (viaKeys) { sub.focus({ preventScroll: true }); sub._first(); }
  };
  const render = () => {
    closeSub(); panel.replaceChildren();
    for (const it of (typeof items === "function" ? items() : items).filter(Boolean)) {
      if (it === "-") { if (panel.lastChild && panel.lastChild.tagName !== "HR") panel.append(h("hr")); continue; }
      if (it.heading) { panel.append(h("div", { class: "mh" }, it.heading)); continue; }
      if (it.el) { panel.append(it.el); continue; }
      const row = h("button", { class: `mi${it.danger ? " danger" : ""}`, type: "button", role: it.checked == null ? "menuitem" : "menuitemcheckbox", "aria-checked": it.checked == null ? null : String(!!it.checked), tabIndex: -1, "aria-disabled": it.disabled ? "true" : null },
        it.checked == null ? (it.icon ? icon(it.icon) : null) : h("span", { class: "check" }, it.checked ? icon("check", 14) : null),
        h("span", { class: "lbl" }, it.label), it.hint ? h("span", { class: "hint" }, it.hint) : null,
        it.kbd ? h("span", { class: "kbd" }, kbdLabel(it.kbd)) : null, it.items ? icon("right", 12) : null);
      row._it = it;
      row.addEventListener("mouseenter", () => { hot(row); clearTimeout(timer); timer = setTimeout(() => (it.items ? openSub(row, it) : closeSub()), it.items ? 130 : 220); });
      row.addEventListener("click", () => {
        if (it.items) return openSub(row, it, true);
        if (it.keep) { if (it.run) it.run(); render(); panel.focus({ preventScroll: true }); } else { closeAll(); if (it.run) it.run(); }
      });
      panel.append(row);
    }
    if (panel.lastChild && panel.lastChild.tagName === "HR") panel.lastChild.remove();
  };
  panel.addEventListener("keydown", e => {
    const r = rows(), i = r.indexOf(panel.querySelector(":scope > .mi.hot")), k = e.key;
    if (k === "ArrowDown") hot(r[(i + 1) % r.length]);
    else if (k === "ArrowUp") hot(r[(i - 1 + r.length) % r.length]);
    else if (k === "Home") hot(r[0]);
    else if (k === "End") hot(r[r.length - 1]);
    else if ((k === "Enter" || k === " ") && r[i]) r[i].click();
    else if (k === "ArrowRight" && r[i] && r[i]._it.items) r[i].click();
    else if (k === "ArrowLeft" && parent) { parent._closeSub(); parent.focus({ preventScroll: true }); }
    else return;
    e.preventDefault(); e.stopPropagation();
  });
  panel._first = () => hot(rows()[0]);
  panel._closeSub = closeSub;
  render();
  return panel;
}
function contextMenu(e, items) { e.preventDefault(); e.stopPropagation(); return menu({ x: e.clientX, y: e.clientY }, items); }
function popover(anchor, content, o = {}) {
  const { layer, close } = anchored(anchor, o.onClose);
  const el = h("div", { class: `pop ${o.cls || ""}`, role: "dialog", "aria-label": o.label, tabIndex: -1, style: o.width ? { width: `min(${o.width}px, calc(100vw - 16px))` } : null }, content);
  layer.append(el); place(el, anchor, o); trap(layer); focusFirst(el);
  return { close, el, reposition: () => place(el, anchor, o) };
}
/** actions: [{ label, kind?: "primary"|"danger"|"ghost", run? }] — a run() that returns false keeps the dialog open. */
function dialog({ title, body, actions = [], width, cls = "", onClose }) {
  const layer = h("div", { class: `layer scrim ${cls}` });
  const close = pushLayer(layer, { onClose });
  const box = h("div", { class: "dialog", role: "dialog", "aria-modal": "true", "aria-label": title, style: width ? { width: `min(${width}px, calc(100vw - 32px))` } : null },
    title ? h("header", null, h("h2", null, title)) : null,
    h("div", { class: "body scroll" }, body),
    actions.length ? h("footer", null, actions.map(a => h("button", { class: `btn ${a.kind || ""}`, type: "button", onclick: () => { if (a.run && a.run() === false) return; close(); } }, a.label))) : null);
  layer.append(box);
  layer.addEventListener("mousedown", e => { if (e.target === layer) close(); });
  trap(layer); focusFirst(box);
  return { close, el: box };
}
function confirm({ title, text, confirmLabel = "OK", danger, extra }) {
  return new Promise(res => {
    let ok = false;
    dialog({ title, body: [text ? h("p", null, text) : null, extra], onClose: () => res(ok), actions: [{ label: "Cancel", kind: "ghost" }, { label: confirmLabel, kind: danger ? "danger" : "primary", run: () => { ok = true; } }] });
  });
}
function prompt({ title, label, value = "", placeholder = "", confirmLabel = "Save", multiline }) {
  return new Promise(res => {
    let out = null;
    const input = h(multiline ? "textarea" : "input", { class: "input", placeholder, "aria-label": label || title });
    input.value = value;
    const d = dialog({ title, body: h("label", { class: "f" }, label, input), onClose: () => res(out), actions: [{ label: "Cancel", kind: "ghost" }, { label: confirmLabel, kind: "primary", run: () => { out = input.value; } }] });
    if (!multiline) input.addEventListener("keydown", e => { if (e.key === "Enter") { out = input.value; d.close(); } });
  });
}
function sheet({ title, body, actions, width, onClose }) {
  const layer = h("div", { class: "layer scrim right" });
  const close = pushLayer(layer, { onClose });
  const bodyEl = h("div", { class: "body scroll" }, body);
  const box = h("div", { class: "sheet", role: "dialog", "aria-modal": "true", "aria-label": title, style: width ? { width: `min(${width}px, 100vw)` } : null },
    h("header", null, h("h2", null, title), actions, iconBtn({ icon: "x", tip: "Close", kbd: "esc", onclick: () => close() })), bodyEl);
  layer.append(box);
  layer.addEventListener("mousedown", e => { if (e.target === layer) close(); });
  trap(layer); focusFirst(bodyEl);
  return { close, el: box, body: bodyEl };
}
function toast(text, { action, ms = 4200 } = {}) {
  const t = h("div", { class: "toast" }, h("span", null, text), action ? h("button", { type: "button", onclick: () => { t.remove(); action.run(); } }, action.label) : null);
  $("#toasts").append(t);
  setTimeout(() => t.remove(), ms);
  return t;
}
const soon = what => toast(`${what} isn’t in this mock yet. It comes with the next phase.`);

/* tooltips: any element with data-tip (and optional data-kbd) */
let tipEl = null, tipTimer = 0;
function hideTip() { clearTimeout(tipTimer); if (tipEl) { tipEl.remove(); tipEl = null; } }
function showTip(t) {
  hideTip();
  if (!t.isConnected || t.getAttribute("aria-expanded") === "true") return;
  tipEl = h("div", { class: "tip", role: "tooltip" }, t.dataset.tip, t.dataset.kbd ? h("span", { class: "kbd" }, kbdLabel(t.dataset.kbd)) : null);
  document.body.append(tipEl); place(tipEl, t, { align: "center", gap: 6 });
}
document.addEventListener("mouseover", e => { const t = e.target.closest && e.target.closest("[data-tip]"); if (!t) return hideTip(); if (tipEl && tipEl._for === t) return; clearTimeout(tipTimer); tipTimer = setTimeout(() => { showTip(t); if (tipEl) tipEl._for = t; }, 420); });
document.addEventListener("focusin", e => { const t = e.target.closest && e.target.closest("[data-tip]"); if (t && t.matches(":focus-visible")) showTip(t); });
for (const ev of ["mousedown", "keydown", "focusout", "wheel"]) document.addEventListener(ev, hideTip, true);

/* ───────────── shell state ───────────── */
const prefs = persisted("prefs", { theme: "auto", tint: "lilac", scale: 1, material: "classic", side: "full", zen: false, motion: true, dnd: false, presenting: false, workspace: "Personal", sideLayout: "Browser", pinned: ["browser", "agent", "notes", "files", "terminal", "editor"], recent: [], flags: {} });
/* The look changed (a tinted window, white cards): a visit saved under the earlier look starts with the sidebar showing. */
if (prefs.get().look !== 2) prefs.set(s => ({ ...s, look: 2, side: "full", material: "classic" }));
const WORKSPACES = ["Personal", "Local"];
const SIDE_LAYOUTS = ["Browser", "Day", "Stacks", "Tab Zero", "Sites"];
const apps = new Map();
const panes = [];
let focusIdx = 0, paneSeq = 0;
const focused = () => panes[focusIdx] || null;
const inbox = store({ items: [
  { id: 1, app: "agent", title: "Agent finished “Tidy the release notes”", when: "2 min ago", unread: true },
  { id: 2, app: "portal", title: "Priya mentioned you in Design review", when: "18 min ago", unread: true },
  { id: 3, app: "notes", title: "Update ready: Notes 1.4 (no new permissions)", when: "Yesterday", unread: false },
] });
const activities = new Map();
const settingsSections = [];

const STUBS = [
  ["agent", "Agent", "agent", "The built-in agent. Chat, runs, bots and memory."],
  ["browser", "Browser", "globe", "Tabs, private tabs, reader and profiles."],
  ["notes", "Notes", "note", "Markdown notes with tags and links."],
  ["files", "Files", "folder", "Browse, search and preview workspace files; checkpoints and rewind."],
  ["terminal", "Terminal", "term", "Real shells with tabs, split panes, profiles and snippets."],
  ["editor", "Editor", "code", "A small code editor."],
  ["dashboard", "Dashboard", "grid", "Start page with the agent, what needs you, and widgets."],
  ["portal", "Portal", "org", "Organisation hub: messages, people, workspaces, requests, admin."],
  ["teamboard", "Team board", "kanban", "Shared tasks."],
  ["builder", "Builder", "puzzle", "A studio for making Mini apps."],
  ["canvas", "Canvas", "cursor", "A shared sketch board."],
  ["reader", "Reader", "reader", "PDFs with reading modes."],
  ["schedule", "Schedule", "cal", "A shared week of events."],
  ["vault", "Vault", "key", "Vault items, passwords and 2FA codes."],
  ["voice", "Voice", "mic", "Talk to Mini."],
  ["recipes", "Recipes", "zap", "Reusable routines across apps."],
  ["moldable", "Moldable", "eye", "Inspect live objects with custom views."],
  ["remote", "Remote", "laptop", "A Touch-Bar-style control deck for your phone."],
  ["sysmon", "System Monitor", "cpu", "Mini’s own memory, processor and disk use."],
  ["focus", "Focus", "clock", "A calm focus timer."],
  ["checkin", "Check-ins", "flag", "Project check-ins and release readiness."],
  ["capital", "Capital", "chart", "Private hours planning."],
  ["creative", "Creative", "wand", "Live sessions with a voting board."],
  ["island", "Island", "pip", "The activity strip: runs, timers, downloads, calls."],
  ["browser-chromium", "Chromium preview", "globe", "Developer preview of the Chrome for Testing engine."],
  ["voice-island", "Voice Island", "mic", "Replaced by Voice and Island."],
];

/** Register an app: { id, name, icon, about?, mount(ctx) }. Registering an id again replaces the placeholder. */
function app(def) { apps.set(def.id, { ...apps.get(def.id), ...def, stub: false }); }

/* ───────────── panes ───────────── */
function makePane() {
  const p = { id: ++paneSeq, appId: null, cleanup: [], onArgs: [], menuFn: null, grow: 1, title: "" };
  p.lead = h("button", { class: "lead", type: "button", tip: "Switch app", kbd: "mod+shift+a", onclick: () => switcher(p) });
  p.nav = h("div", { class: "bar-nav" }); p.field = h("div", { class: "bar-field" });
  p.chips = h("div", { class: "bar-chips" }); p.shell = h("div", { class: "bar-chips" }); p.actions = h("div", { class: "bar-actions" });
  p.more = iconBtn({ icon: "more", tip: "More", onclick: () => menu(p.more, () => paneMenu(p), { align: "end" }) });
  /* The strip above the card. The sidebar's handle is only in the first one, and only while the sidebar is tucked away. */
  p.grip = h("button", { class: "icon-btn bar-grip", type: "button", tip: "Show the sidebar", kbd: "mod+\\", onclick: toggleSide }, icon("sidebar"));
  p.bar = h("header", { class: "bar" }, p.grip, h("div", { class: "bar-cap" }, h("div", { class: "bar-l" }, p.lead, p.nav), h("span", { class: "bar-sep", "aria-hidden": "true" }), p.field, h("div", { class: "bar-r" }, p.chips, p.shell, p.actions, p.more)));
  p.body = h("div", { class: "pane-body" });
  p.side = h("div", { class: "side-app" });
  p.el = h("section", { class: "pane", "aria-label": "View" }, h("div", { class: "bar-hot" }), p.bar, p.body);
  p.el.addEventListener("mousedown", () => focusPane(p), true);
  p.el.addEventListener("focusin", () => focusPane(p));
  return p;
}
function mount(p, appId, args) {
  for (const f of p.cleanup.splice(0)) { try { f(); } catch (err) { console.error(err); } }
  for (const el of [p.nav, p.field, p.chips, p.actions, p.body, p.side]) el.replaceChildren();
  Object.assign(p, { menuFn: null, onArgs: [], appId, title: "" });
  const def = apps.get(appId);
  p.lead.replaceChildren(icon(def ? def.icon : "plus", 18), h("span", { class: "lbl" }, def ? def.name : "Open"), h("span", { class: "chev" }, icon("down", 12)));
  /* At rest the lead is the app's icon alone, so its name has to be in the tooltip and the accessible name. */
  p.lead.dataset.tip = def ? `${def.name} · switch app` : "Open an app";
  p.lead.setAttribute("aria-label", p.lead.dataset.tip);
  p.el.dataset.app = appId || "";
  if (!def) {
    p.body.append(empty("plus", "Open something here", "Pick an app for this view.", prefs.get().pinned.map(id => apps.get(id)).filter(Boolean).map(a => btn(a.name, { icon: a.icon, onclick: () => open(a.id, { pane: p }) })), btn("All apps", { kind: "ghost", onclick: () => switcher(p) })));
  } else {
    const ctx = {
      pane: p, body: p.body, nav: p.nav, field: p.field, chips: p.chips, actions: p.actions, side: p.side, args: args || {},
      /** Text for the window title and the palette. */
      setTitle(t) { p.title = t; if (focused() === p) document.title = t ? `${t} · Mini` : "Mini"; },
      /** fn() → menu items shown first in this view's ⋯ menu. */
      setMenu(fn) { p.menuFn = fn; },
      /** Called when the app is opened again with new args while already showing (e.g. “Ask the agent about…”). */
      onArgs(fn) { p.onArgs.push(fn); },
      onCleanup(fn) { p.cleanup.push(fn); },
      isFocused: () => focused() === p,
    };
    try { def.mount(ctx); } catch (err) { console.error(err); p.body.replaceChildren(empty("warn", "This view could not start", String(err && err.message || err))); }
    prefs.set(s => ({ ...s, recent: [appId, ...s.recent.filter(x => x !== appId)].slice(0, 6) }));
  }
  if (focused() === p) { document.title = p.title ? `${p.title} · Mini` : def ? `${def.name} · Mini` : "Mini"; renderSide(); }
}
function focusPane(p) {
  const i = panes.indexOf(p); if (i < 0 || i === focusIdx && p.el.classList.contains("focused")) return;
  focusIdx = i;
  panes.forEach(x => x.el.classList.toggle("focused", x === p));
  const def = apps.get(p.appId);
  document.title = p.title ? `${p.title} · Mini` : def ? `${def.name} · Mini` : "Mini";
  renderSide();
}
function grip(i) {
  const a = panes[i - 1], b = panes[i];
  const apply = () => { a.el.style.flexGrow = a.grow; b.el.style.flexGrow = b.grow; };
  const shift = frac => { const total = a.grow + b.grow, na = Math.max(.18, Math.min(.82, frac)) * total; a.grow = na; b.grow = total - na; apply(); };
  const g = h("div", { class: "grip", role: "separator", "aria-orientation": "vertical", "aria-label": "Resize views", tabIndex: 0, tip: "Drag to resize · double-click to reset" });
  g.addEventListener("mousedown", e => {
    e.preventDefault(); hideTip(); g.classList.add("drag");
    const x0 = e.clientX, wa = a.el.offsetWidth, wb = b.el.offsetWidth;
    const move = ev => shift((wa + ev.clientX - x0) / (wa + wb));
    const up = () => { g.classList.remove("drag"); removeEventListener("mousemove", move); removeEventListener("mouseup", up); };
    addEventListener("mousemove", move); addEventListener("mouseup", up);
  });
  g.addEventListener("dblclick", () => { for (const p of panes) { p.grow = 1; p.el.style.flexGrow = 1; } });
  g.addEventListener("keydown", e => { if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return; e.preventDefault(); shift(a.grow / (a.grow + b.grow) + (e.key === "ArrowLeft" ? -.04 : .04)); });
  return g;
}
function renderStage() {
  const stage = $("#stage");
  stage.dataset.panes = panes.length;
  const want = panes.flatMap((p, i) => (i ? [grip(i), p.el] : [p.el]));
  for (const g of stage.querySelectorAll(":scope > .grip")) g.remove();
  want.forEach((el, i) => { if (stage.children[i] !== el) stage.insertBefore(el, stage.children[i] || null); });
  focusIdx = Math.min(focusIdx, panes.length - 1);
  panes.forEach((p, i) => { p.el.classList.toggle("focused", i === focusIdx); p.el.style.flexGrow = p.grow; });
  renderShellChips(); renderSide();
}
function setPanes(n) {
  n = Math.max(1, Math.min(3, n));
  while (panes.length < n) { const p = makePane(); panes.push(p); mount(p, null); }
  while (panes.length > n) removePane(panes[panes.length - 1], true);
  renderStage();
}
function removePane(p, silent) {
  if (panes.length === 1) return toast("This is the only view. Use Switch app to change what it shows.");
  for (const f of p.cleanup.splice(0)) { try { f(); } catch (err) { console.error(err); } }
  panes.splice(panes.indexOf(p), 1); p.el.remove();
  if (!silent) renderStage();
}
/** Open an app. { beside: open next to the current view · pane: put it in that view · args: passed to the app } */
function open(appId, o = {}) {
  if (!apps.has(appId)) { toast(`There is no app called “${appId}”.`); return null; }
  if (o.pane) { mount(o.pane, appId, o.args); focusPane(o.pane); return o.pane; }
  const showing = panes.find(p => p.appId === appId);
  if (showing) { focusPane(showing); if (o.args) for (const f of showing.onArgs) f(o.args); return showing; }
  let p = focused();
  if (o.beside) {
    const blank = panes.find(x => !x.appId);
    if (blank) p = blank;
    else if (panes.length < 3) { p = makePane(); panes.splice(focusIdx + 1, 0, p); }
    else p = panes[(focusIdx + 1) % panes.length];
  }
  mount(p, appId, o.args); renderStage(); focusPane(p);
  return p;
}
function movePane(p, d) { const i = panes.indexOf(p), j = i + d; if (j < 0 || j >= panes.length) return; panes.splice(i, 1); panes.splice(j, 0, p); focusIdx = j; renderStage(); }

/* ───────────── the ⋯ menu: the view's own items first, then the view, then Mini ───────────── */
function paneMenu(p) {
  const many = panes.length > 1, i = panes.indexOf(p);
  return [
    ...(p.menuFn ? p.menuFn() : []), "-",
    { label: "Open beside…", icon: "beside", run: () => switcher(p, { beside: true }) },
    many && { label: "Move view left", icon: "left", disabled: i === 0, run: () => movePane(p, -1) },
    many && { label: "Move view right", icon: "right", disabled: i === panes.length - 1, run: () => movePane(p, 1) },
    many && { label: "Close view", icon: "x", kbd: "mod+w", run: () => removePane(p) },
    "-",
    { label: "Mini", icon: "grid", items: shellMenu },
  ];
}
const setPref = patch => prefs.set(patch);
const radio = (key, values) => values.map(v => { const [val, text] = Array.isArray(v) ? v : [v, v]; return { label: text, checked: prefs.get()[key] === val, keep: true, run: () => setPref({ [key]: val }) }; });
function workspaceItems() {
  return [...radio("workspace", WORKSPACES), "-",
    { label: "New local workspace…", icon: "plus", run: async () => { const n = await prompt({ title: "New local workspace", label: "Name", placeholder: "Side project", confirmLabel: "Create" }); if (n) { WORKSPACES.push(n); setPref({ workspace: n }); toast(`Switched to ${n}`); } } },
    { label: "Join an organisation…", icon: "org", run: () => soon("Joining an organisation") },
    { label: "Map of all workspaces", icon: "map", run: () => soon("The Map") }];
}
function shellMenu() {
  const pr = prefs.get();
  return [
    { label: "Search, open or ask", icon: "search", kbd: "mod+k", run: () => palette() },
    { label: "All apps", icon: "grid", kbd: "mod+shift+a", run: () => switcher() },
    { label: "Inbox", icon: "bell", hint: unread() ? String(unread()) : "", run: () => openInbox() },
    { label: "Requests", icon: "shield", run: () => soon("Requests") },
    "-",
    { label: "Workspace", icon: "layers", hint: pr.workspace, items: workspaceItems },
    { label: "Sidebar", icon: "sidebar", items: () => [
      ...radio("side", [["hidden", "Hidden (peeks from the left edge)"], ["rail", "Rail"], ["full", "Full"]]), "-",
      { heading: "Sidebar layout" }, ...radio("sideLayout", SIDE_LAYOUTS), "-",
      { label: "Add a widget…", icon: "plus", run: () => soon("Sidebar widgets") },
      { label: "Pinned layouts", icon: "pin", run: () => soon("Pinned layouts") }] },
    { label: "Views", icon: "columns", items: () => [
      { label: "One view", icon: "lay1", kbd: "mod+1", checked: panes.length === 1, run: () => setPanes(1) },
      { label: "Two views", icon: "lay2", kbd: "mod+2", checked: panes.length === 2, run: () => setPanes(2) },
      { label: "Three views", icon: "lay3", kbd: "mod+3", checked: panes.length === 3, run: () => setPanes(3) }, "-",
      { label: "Focus mode", kbd: "mod+shift+\\", checked: pr.zen, run: () => setPref({ zen: !pr.zen }) },
      { label: "Edit layout", kbd: "mod+shift+e", run: () => soon("The layout editor") },
      { label: "Save this layout…", run: () => soon("Saved layouts") },
      { label: "Share layout…", run: () => soon("Sharing a layout") },
      { label: "Windows and runtimes", icon: "window", kbd: "mod+shift+m", run: () => soon("Windows and runtimes") }] },
    "-",
    { label: "Presenting", icon: "eyeoff", checked: pr.presenting, keep: true, run: () => setPref({ presenting: !prefs.get().presenting }) },
    { label: "Do Not Disturb", icon: "bell", checked: pr.dnd, keep: true, run: () => setPref({ dnd: !prefs.get().dnd }) },
    { label: "Mini Relay", icon: "cloud", hint: "Connected", run: () => openSettings("System") },
    "-",
    { label: "Library", icon: "box", run: () => soon("The Library") },
    { label: "Appearance…", icon: "wand", kbd: "mod+shift+l", run: () => openSettings("Appearance") },
    { label: "Settings…", icon: "gear", kbd: "mod+,", run: () => openSettings() },
    { label: "Keyboard shortcuts", icon: "keyboard", kbd: "mod+/", run: () => shortcuts() },
    { label: "Lock Mini", icon: "lock", run: () => soon("The lock screen") },
  ];
}

/* ───────────── sidebar ───────────── */
let overSide = false, peekTimer = 0;
const win = () => $("#win");
function peek(on) { clearTimeout(peekTimer); win().classList.toggle("peek", !!on && prefs.get().side === "hidden"); }
function toggleSide() { setPref({ side: prefs.get().side === "hidden" ? "full" : "hidden" }); }
function unpeekSoon() { clearTimeout(peekTimer); peekTimer = setTimeout(() => { if (!overSide && !stack.length) peek(false); }, 300); }
function renderSide() {
  const side = $("#side"); if (!side) return;
  const f = focused(), pr = prefs.get();
  const appRow = a => {
    const row = h("button", { class: "item", type: "button", "aria-current": f && f.appId === a.id ? "true" : null, tip: a.name, onclick: e => open(a.id, { beside: e.altKey }) }, icon(a.icon), h("span", { class: "lbl" }, a.name));
    row.addEventListener("contextmenu", e => contextMenu(e, appItems(a)));
    return row;
  };
  side.replaceChildren(
    h("div", { class: "side-top" }, iconBtn({ icon: "sidebar", tip: "Hide sidebar", kbd: "mod+\\", onclick: () => setPref({ side: "hidden" }) })),
    h("button", { class: "item", type: "button", tip: pr.side === "rail" ? `Workspace: ${pr.workspace}` : null, onclick: e => menu(e.currentTarget, workspaceItems) }, icon("layers"), h("span", { class: "lbl" }, pr.workspace), h("span", { class: "lbl", style: { flex: "none" } }, icon("down", 12))),
    h("button", { class: "item search-pill", type: "button", tip: pr.side === "rail" ? "Search, open or ask" : null, kbd: "mod+k", onclick: () => palette() }, icon("search"), h("span", { class: "lbl" }, "Search, open or ask"), h("span", { class: "kbd" }, kbdLabel("mod+k"))),
    h("div", { class: "side-slot" }, f ? f.side : null),
    h("div", { class: "side-apps" }, pr.pinned.map(id => apps.get(id)).filter(Boolean).map(appRow),
      h("button", { class: "item", type: "button", tip: pr.side === "rail" ? "All apps" : null, kbd: "mod+shift+a", onclick: () => switcher() }, icon("grid"), h("span", { class: "lbl" }, "All apps"))),
    h("div", { class: "side-foot" },
      h("button", { class: "item", type: "button", style: { flex: "1" }, tip: "Account and organisation", onclick: e => menu(e.currentTarget, [{ heading: "Vinny · Personal" }, { label: "Accounts and organisations…", icon: "users", run: () => openSettings("Privacy and security") }, { label: "Lock Mini", icon: "lock", run: () => soon("The lock screen") }]) }, icon("user"), h("span", { class: "lbl" }, "Vinny")),
      iconBtn({ icon: "bell", tip: "Inbox", onclick: () => openInbox() }),
      iconBtn({ icon: "gear", tip: "Settings", kbd: "mod+,", onclick: () => openSettings() })));
}
function appItems(a) {
  const pinned = prefs.get().pinned.includes(a.id);
  return [{ label: `Open ${a.name}`, icon: a.icon, run: () => open(a.id) }, { label: "Open beside", icon: "beside", run: () => open(a.id, { beside: true }) }, "-",
    { label: pinned ? "Unpin from sidebar" : "Pin to sidebar", icon: "pin", run: () => setPref({ pinned: pinned ? prefs.get().pinned.filter(x => x !== a.id) : [...prefs.get().pinned, a.id] }) }];
}

/* ───────────── shell chips: shown in the bar only while they apply ───────────── */
const unread = () => inbox.get().items.filter(x => x.unread).length;
function renderShellChips() {
  const last = panes[panes.length - 1]; if (!last) return;
  for (const p of panes) p.shell.replaceChildren();
  const pr = prefs.get(), acts = [...activities.values()], n = unread(), out = [];
  if (acts.length) {
    const a = acts[acts.length - 1];
    out.push(h("button", { class: `chip ${a.tone || "agent"}`, type: "button", tip: "What Mini is doing", onclick: e => menu(e.currentTarget, acts.map(x => ({ label: x.label, icon: x.icon || "zap", hint: (apps.get(x.app) || {}).name, run: x.run || (() => open(x.app)) })), { align: "end" }) },
      h("span", { class: "pulse" }), h("span", { class: "ell", style: { maxWidth: "160px" } }, a.label), acts.length > 1 ? `+${acts.length - 1}` : null));
  }
  if (pr.presenting) out.push(h("button", { class: "chip accent", type: "button", tip: "Presenting: notifications and private details are hidden. Click to stop.", onclick: () => setPref({ presenting: false }) }, icon("eyeoff", 12), "Presenting"));
  if (pr.dnd) out.push(h("button", { class: "chip", type: "button", tip: "Do Not Disturb is on. Click to turn it off.", onclick: () => setPref({ dnd: false }) }, icon("bell", 12), "Quiet"));
  if (n && !pr.presenting) out.push(h("button", { class: "icon-btn", type: "button", tip: `Inbox: ${n} unread`, onclick: () => openInbox() }, icon("bell"), h("span", { class: "dot" })));
  add(last.shell, out);
}
/** Show (info) or clear (null) something Mini is doing: { label, app, icon?, tone?, run? }. */
function activity(id, info) { if (info) activities.set(id, info); else activities.delete(id); renderShellChips(); }
function notify({ title, app: appId }) {
  inbox.set(s => ({ items: [{ id: Date.now(), app: appId, title, when: "Just now", unread: true }, ...s.items] }));
  if (!prefs.get().dnd && !prefs.get().presenting) toast(title, { action: appId ? { label: "Open", run: () => open(appId) } : null });
}
function openInbox() {
  const list = h("div", { class: "col", style: { gap: "2px" } });
  const draw = () => list.replaceChildren(...inbox.get().items.map(n => h("button", { class: "item", type: "button", style: { height: "auto", padding: "8px", alignItems: "flex-start" }, onclick: () => { inbox.set(s => ({ items: s.items.map(x => (x.id === n.id ? { ...x, unread: false } : x)) })); s.close(); open(n.app); } },
    icon((apps.get(n.app) || {}).icon || "bell"), h("span", { class: "grow", style: { whiteSpace: "normal" } }, h("span", { style: { fontWeight: n.unread ? 600 : 400 } }, n.title), h("span", { class: "faint sm", style: { display: "block" } }, `${(apps.get(n.app) || {}).name || "Mini"} · ${n.when}`)), n.unread ? h("span", { class: "pulse", style: { color: "var(--accent)", animation: "none", marginTop: "6px" } }) : null)),
    ...(inbox.get().items.length ? [] : [empty("bell", "Nothing new", "Things that finish or need you show up here.")]));
  const s = sheet({ title: "Inbox", body: list, width: 380, actions: btn("Mark all read", { kind: "ghost sm", onclick: () => inbox.set(st => ({ items: st.items.map(x => ({ ...x, unread: false })) })) }) });
  const off = inbox.sub(draw); draw();
  const stop = setInterval(() => { if (!s.el.isConnected) { off(); clearInterval(stop); } }, 500);
}

/* ───────────── search, open or ask (⌘K) and the app switcher ───────────── */
function score(text, q) {
  const t = text.toLowerCase(); if (!q) return 1;
  const i = t.indexOf(q); if (i >= 0) return 100 - i - (t.length - q.length) * .01;
  let j = 0; for (const ch of t) if (ch === q[j]) j++;
  return j === q.length ? 10 : 0;
}
function listNav(input, getRows, onPick, cols = () => 1) {
  let idx = 0;
  const hot = i => { const r = getRows(); if (!r.length) return; idx = (i + r.length) % r.length; r.forEach((x, k) => x.classList.toggle("hot", k === idx)); r[idx].scrollIntoView({ block: "nearest" }); };
  input.addEventListener("keydown", e => {
    const c = cols();
    if (e.key === "ArrowDown") hot(idx + c); else if (e.key === "ArrowUp") hot(idx - c);
    else if (c > 1 && e.key === "ArrowRight" && input.selectionStart === input.value.length) hot(idx + 1);
    else if (c > 1 && e.key === "ArrowLeft" && input.selectionStart === 0) hot(idx - 1);
    else if (e.key === "Enter") { const r = getRows()[idx]; onPick(r, e); }
    else return;
    e.preventDefault();
  });
  return { reset: () => hot(0), hot };
}
function paletteLayer(inner) {
  const layer = h("div", { class: "layer scrim top" });
  const close = pushLayer(layer);
  layer.append(inner); layer.addEventListener("mousedown", e => { if (e.target === layer) close(); });
  trap(layer);
  return close;
}
function palette(initial = "") {
  const input = h("input", { placeholder: "Search, open or ask", "aria-label": "Search, open or ask", spellcheck: "false", autocomplete: "off" });
  input.value = initial;
  const list = h("div", { class: "list", role: "listbox" });
  const scopes = h("div", { class: "scopes", role: "tablist", "aria-label": "Look in" });
  let items = [], scope = "all";
  const gather = q => {
    const f = focused(), out = [];
    for (const from of [f && f.appId, "shell"]) for (const c of cmds.get(from) || []) {
      if (c.hidden || (c.when && !c.when())) continue;
      out.push({ icon: c.icon || (from === "shell" ? "zap" : apps.get(from).icon), title: c.title, hint: c.group || (from === "shell" ? "Mini" : apps.get(from).name), kbd: c.kbd0, run: c.run, rank: from === "shell" ? 0 : .5 });
    }
    for (const a of apps.values()) out.push({ icon: a.icon, title: `Open ${a.name}`, hint: "App", run: () => open(a.id), alt: () => open(a.id, { beside: true }), rank: -.2 });
    for (const w of WORKSPACES) if (w !== prefs.get().workspace) out.push({ icon: "layers", title: `Switch to ${w}`, hint: "Workspace", run: () => setPref({ workspace: w }), rank: -.3 });
    for (const [name] of [...SECTIONS, ...settingsSections]) out.push({ icon: "gear", title: `${name} settings`, hint: "Settings", run: () => openSettings(name), rank: -.35 });
    for (const [id, name] of TINTS) if (id !== prefs.get().tint) out.push({ icon: "wand", title: `Tint the window ${name.toLowerCase()}`, hint: "Settings", run: () => setPref({ tint: id }), rank: -.4 });
    for (const fn of providers) out.push(...(fn(q) || []).map(x => ({ rank: .2, ...x })));
    return out.map(x => ({ ...x, scope: x.scope || PALETTE_SCOPE_OF[x.hint] || "commands", s: score(`${x.title} ${x.hint || ""}`, q) })).filter(x => x.s > 0).sort((a, b) => (b.s + b.rank) - (a.s + a.rank));
  };
  const setScope = id => { scope = id; draw(); input.focus(); };
  const draw = () => {
    const q = input.value.trim().toLowerCase();
    const all = gather(q), count = id => id === "all" ? all.length : all.filter(x => x.scope === id).length;
    if (scope !== "all" && !count(scope) && all.length) scope = "all";
    items = (scope === "all" ? all : all.filter(x => x.scope === scope)).slice(0, 60);
    scopes.replaceChildren(...PALETTE_SCOPES.map(([id, label]) => h("button", { class: "scope", type: "button", role: "tab", tabIndex: -1, "aria-selected": String(id === scope), disabled: id !== "all" && !count(id), onclick: () => setScope(id) }, label, h("b", null, String(count(id))))));
    list.replaceChildren(...items.map((x, i) => h("button", { class: "item", type: "button", role: "option", tabIndex: -1, onclick: e => pick(i, e), onmousemove: () => nav.hot(i) }, h("span", { class: "glyph" }, icon(x.icon || "zap", 15)), h("span", { class: "lbl" }, x.title), h("span", { class: "hint" }, x.hint || ""), x.kbd ? h("span", { class: "kbd" }, kbdLabel(x.kbd)) : null)),
      ...(items.length ? [] : [h("div", { class: "empty" }, h("p", null, `Nothing matches “${input.value.trim()}”. Press ${kbdLabel("mod+enter")} to ask the agent instead.`))]));
    nav.reset();
  };
  /* Tab walks the scopes (the ones that have something in them), Shift+Tab walks back. */
  input.addEventListener("keydown", e => {
    if (e.key !== "Tab" || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault(); e.stopPropagation();
    const live = [...scopes.querySelectorAll(".scope:not(:disabled)")].map(b => PALETTE_SCOPES[[...scopes.children].indexOf(b)][0]);
    if (live.length > 1) setScope(live[(live.indexOf(scope) + (e.shiftKey ? live.length - 1 : 1)) % live.length]);
  });
  const ask = () => { const q = input.value.trim(); close(); open("agent", { beside: !!(focused() && focused().appId && focused().appId !== "agent"), args: q ? { prompt: q } : undefined }); };
  const pick = (i, e) => { if (e && (e.metaKey || e.ctrlKey)) return ask(); const x = items[i]; if (!x) return ask(); close(); (e && e.altKey && x.alt ? x.alt : x.run)(); };
  const nav = listNav(input, () => [...list.querySelectorAll(".item")], (row, e) => pick([...list.querySelectorAll(".item")].indexOf(row), e));
  input.addEventListener("input", draw);
  const key = (k, label) => h("span", null, h("span", { class: "kbd" }, k), label);
  const close = paletteLayer(h("div", { class: "palette", role: "dialog", "aria-label": "Search, open or ask" }, h("div", { class: "q" }, icon("search", 18), input, h("span", { class: "kbd" }, kbdLabel("mod+k"))), scopes, list,
    h("footer", null, key("↑↓", "Select"), key("↵", "Open"), key(kbdLabel("mod+enter"), "Ask the agent"), key("⌥↵", "Open beside"), key("⇥", "Look in"), h("span", { class: "grow" }), key("esc", "Close"))));
  draw(); input.focus();
}
const PALETTE_SCOPES = [["all", "All"], ["tabs", "Tabs"], ["chats", "Chats"], ["apps", "Apps"], ["commands", "Commands"], ["settings", "Settings"]];
/* What an item says it is decides where it is filed; anything else is a command. An item can also name its own `scope`. */
const PALETTE_SCOPE_OF = { "Open tab": "tabs", "Snoozed tab": "tabs", Bookmark: "tabs", History: "tabs", Go: "tabs", "Search the web": "tabs", "Agent chat": "chats", "Archived chat": "chats", Template: "chats", App: "apps", Settings: "settings" };
const TINTS = [["lilac", "Lilac"], ["peach", "Peach"], ["mint", "Mint"], ["sky", "Sky"], ["graphite", "Graphite"]];
function switcher(p, o = {}) {
  const input = h("input", { placeholder: o.beside ? "Open beside…" : "Open an app", "aria-label": "Open an app", spellcheck: "false", autocomplete: "off" });
  const list = h("div", { class: "list scroll" });
  const go = (id, e) => { close(); open(id, e && (e.metaKey || e.ctrlKey || e.altKey) || o.beside ? { beside: true } : p ? { pane: p } : {}); };
  const tile = a => { const t = h("button", { class: "tile", type: "button", tabIndex: -1, tip: a.about, data: { id: a.id }, onclick: e => go(a.id, e) }, h("span", { class: "glyph" }, icon(a.icon, 18)), h("span", { class: "ell", style: { maxWidth: "100%" } }, a.name)); t.addEventListener("contextmenu", e => contextMenu(e, appItems(a))); return t; };
  const section = (title, arr) => (arr.length ? [h("div", { class: "side-h" }, title), h("div", { class: "tiles" }, arr.map(tile))] : []);
  const draw = () => {
    const q = input.value.trim().toLowerCase(), all = [...apps.values()], pr = prefs.get();
    const byId = ids => ids.map(id => apps.get(id)).filter(Boolean);
    list.replaceChildren(...(q
      ? section("Results", all.map(a => ({ a, s: score(`${a.name} ${a.about || ""}`, q) })).filter(x => x.s > 0).sort((x, y) => y.s - x.s).map(x => x.a))
      : [...section("Pinned", byId(pr.pinned)), ...section("Recent", byId(pr.recent).filter(a => !pr.pinned.includes(a.id))), ...section("All apps", all.filter(a => !pr.pinned.includes(a.id)).sort((x, y) => x.name.localeCompare(y.name)))]));
    if (!list.children.length) list.append(h("div", { class: "empty", style: { padding: "22px" } }, h("p", null, "No app by that name.")));
    nav.reset();
  };
  const tilesOf = () => [...list.querySelectorAll(".tile")];
  const nav = listNav(input, tilesOf, (t, e) => t && go(t.dataset.id, e), () => Math.max(1, Math.floor((list.clientWidth - 8) / 86)));
  input.addEventListener("input", draw);
  const close = paletteLayer(h("div", { class: "palette", role: "dialog", "aria-label": "All apps" }, h("div", { class: "q" }, icon("grid"), input), list,
    h("footer", null, h("span", null, "↵ open"), h("span", null, `${kbdLabel("mod+enter")} open beside`), h("span", null, "right-click to pin"), h("span", { style: { marginLeft: "auto" } }, `${prefs.get().workspace} workspace`))));
  draw(); input.focus();
}

/* ───────────── settings and shortcuts ───────────── */
const flag = (key, def) => (key in prefs.get().flags ? prefs.get().flags[key] : def);
const setFlag = (key, v) => prefs.set(s => ({ ...s, flags: { ...s.flags, [key]: v } }));
const simple = rows => () => rows.map(([label, def, note]) => setRow(label, note, typeof def === "boolean" ? toggle(flag(label, def), v => setFlag(label, v), label) : Array.isArray(def) ? select(def, flag(label, def[0]), v => setFlag(label, v), label) : h("span", { class: "muted" }, def)));
const SECTIONS = [
  ["Appearance", () => { const p = prefs.get(); return [
    setRow("Theme", "Auto follows your system.", seg([["auto", "Auto"], ["light", "Light"], ["dark", "Dark"]], p.theme, v => setPref({ theme: v }), "Theme")),
    setRow("Tint", "The colour of the window, and of what is in front.", h("div", { class: "swatches", role: "group", "aria-label": "Tint" }, TINTS.map(([id, name]) => h("button", { class: "swatch", type: "button", tip: name, "aria-pressed": String(id === (p.tint || "lilac")), data: { tint: id }, onclick: e => { setPref({ tint: id }); for (const b of e.currentTarget.parentNode.children) b.setAttribute("aria-pressed", String(b === e.currentTarget)); } })))),
    setRow("Text size", null, seg([[.9, "Small"], [1, "Default"], [1.15, "Large"], [1.3, "Larger"]], p.scale, v => setPref({ scale: v }), "Text size")),
    setRow("Material", "Liquid Glass floats the views over the desktop.", seg([["classic", "Classic"], ["liquid", "Liquid Glass"]], p.material, v => setPref({ material: v }), "Material")),
    setRow("Sidebar", "Hidden peeks out when you touch the left edge.", seg([["hidden", "Hidden"], ["rail", "Rail"], ["full", "Full"]], p.side, v => setPref({ side: v }), "Sidebar")),
    setRow("Sidebar layout", null, select(SIDE_LAYOUTS, p.sideLayout, v => setPref({ sideLayout: v }), "Sidebar layout")),
    setRow("Focus mode", "Hide the bar until you touch the top edge.", toggle(p.zen, v => setPref({ zen: v }), "Focus mode")),
    setRow("Motion", "Turn off to reduce animation.", toggle(p.motion, v => setPref({ motion: v }), "Motion")),
  ]; }],
  ["General", simple([["Reopen the last session at start", true], ["Ask before closing a window with running work", true], ["Layout mode", ["Workspace", "Browser", "Agent", "Editor", "Terminal"]], ["Customize top-bar actions", "Per app, from its ⋯ menu"]])],
  ["Notifications", simple([["Show notifications", true], ["Play a sound", false], ["Top-bar alerts", true, "The bell appears in the bar only when something is unread."], ["Do Not Disturb schedule", ["Off", "Evenings", "Custom…"]]])],
  ["Voice", simple([["Input device", ["System default", "MacBook microphone"]], ["Speaking rate", ["Normal", "Slower", "Faster"]], ["Show the island while listening", true]])],
  ["Workspace", simple([["Workspaces", "Personal, Local"], ["Browser engine", ["Built-in (WebKit)", "Chromium", "WebKit (downloaded)"]], ["Recipes and team kits", "Manage in the Library"]])],
  ["Privacy and security", simple([["Vault", "Unlocked"], ["Accounts and organisations", "1 account"], ["Lock Mini after", ["Never", "5 minutes", "1 hour"]], ["Hide private details while presenting", true]])],
  ["System", simple([["Mini Relay", "Connected"], ["Running", "3 apps, 1 run"], ["Diagnostics", "Copy report from System Monitor"], ["Check for updates automatically", true], ["Developer mode", false, "Shows the Layout and Runtime Lab command."], ["About", "Mini · minimal UI mock"]])],
];
const settings = {
  /** Add an app's own section: rows() → array of Mini.ui.setRow(...) */
  add(name, rows) { settingsSections.push([name, rows]); },
  open: name => openSettings(name),
};
function openSettings(name = "Appearance") {
  const all = () => [...SECTIONS, ...settingsSections];
  let cur = all().some(s => s[0] === name) ? name : "Appearance";
  const nav = h("div", { class: "col", style: { gap: "1px", width: "190px", flex: "none" } }), panel = h("div", { class: "grow scroll", style: { minHeight: "380px", maxHeight: "60vh", paddingRight: "4px" } });
  const find = h("input", { placeholder: "Search settings", "aria-label": "Search settings" });
  const draw = () => {
    const q = find.value.trim().toLowerCase();
    nav.replaceChildren(h("div", { class: "field", style: { marginBottom: "6px" } }, icon("search", 14), find), ...all().map(([n]) => h("button", { class: "item", type: "button", "aria-current": !q && n === cur ? "true" : null, onclick: () => { cur = n; find.value = ""; draw(); } }, h("span", { class: "lbl" }, n))));
    if (!q) panel.replaceChildren(h("h3", { style: { marginBottom: "6px" } }, cur), ...all().find(s => s[0] === cur)[1]());
    else {
      const hits = all().flatMap(([n, rows]) => rows().filter(r => (r.dataset.find || "").includes(q)).map((r, i) => (i ? [r] : [h("div", { class: "side-h", style: { padding: "8px 0 0" } }, n), r]))).flat();
      panel.replaceChildren(...(hits.length ? hits : [empty("search", "No setting matches", `Nothing for “${find.value.trim()}”.`)]));
    }
  };
  find.addEventListener("input", () => { const pos = find.selectionStart; draw(); find.focus(); find.setSelectionRange(pos, pos); });
  dialog({ title: "Settings", width: 720, body: h("div", { class: "row", style: { alignItems: "flex-start", gap: "18px" } }, nav, panel), actions: [{ label: "Done", kind: "primary" }] });
  draw();
}
function shortcuts() {
  const f = focused(), body = [];
  for (const scope of [f && f.appId, "shell"]) {
    const list = (cmds.get(scope) || []).filter(c => c.kbd0); if (!list.length) continue;
    body.push(h("h3", null, scope === "shell" ? "Mini" : apps.get(scope).name), h("div", null, list.map(c => h("div", { class: "set-row", style: { minHeight: "30px" } }, h("span", { class: "grow" }, c.title), h("span", { class: "kbd" }, [].concat(c.kbd).map(kbdLabel).join("  ·  "))))));
  }
  body.push(h("p", { class: "faint sm" }, `This mock runs inside a web browser, which keeps a few keys for itself (${kbdLabel("mod+t")}, ${kbdLabel("mod+w")}, ${kbdLabel("mod+n")}). Hold Ctrl in place of ⌘ for those.`));
  sheet({ title: "Keyboard shortcuts", body, width: 400 });
}

/* ───────────── boot ───────────── */
const mq = matchMedia("(prefers-color-scheme: dark)");
function applyPrefs() {
  const p = prefs.get(), w = win();
  root.classList.toggle("dark", p.theme === "dark" || (p.theme === "auto" && mq.matches));
  root.dataset.tint = p.tint || "lilac";
  root.style.setProperty("--text-scale", p.scale);
  root.dataset.motion = p.motion ? "full" : "reduce";
  if (!w) return;
  w.dataset.material = p.material; w.dataset.side = p.side; w.classList.toggle("zen", !!p.zen);
  if (p.side !== "hidden") w.classList.remove("peek");
}
for (const [id, name, ic, about] of STUBS) {
  apps.set(id, { id, name, icon: ic, about, stub: true, mount(ctx) { ctx.body.append(empty(ic, name, `${about} This app keeps its place in the minimal layout, but its screens are not drawn in this phase of the mock.`, btn("Open Browser", { onclick: () => open("browser", { pane: ctx.pane }) }), btn("Open Agent", { onclick: () => open("agent", { pane: ctx.pane }) }))); } });
}
commands.add("shell", [
  { id: "palette", title: "Search, open or ask", kbd: "mod+k", icon: "search", run: () => palette() },
  { id: "apps", title: "All apps", kbd: "mod+shift+a", icon: "grid", run: () => switcher() },
  { id: "settings", title: "Settings", kbd: "mod+,", icon: "gear", run: () => openSettings() },
  { id: "appearance", title: "Appearance and layout", kbd: "mod+shift+l", icon: "wand", run: () => openSettings("Appearance") },
  { id: "shortcuts", title: "Keyboard shortcuts", kbd: "mod+/", icon: "keyboard", run: () => shortcuts() },
  { id: "side", title: "Show or hide the sidebar", kbd: "mod+\\", icon: "sidebar", group: "Layout", run: toggleSide },
  { id: "rail", title: "Sidebar as a rail", icon: "sidebar", group: "Layout", run: () => setPref({ side: "rail" }) },
  { id: "peek", title: "Peek at the sidebar", kbd: "mod+alt+\\", icon: "sidebar", group: "Layout", run: () => { if (prefs.get().side === "hidden") peek(!win().classList.contains("peek")); } },
  { id: "zen", title: "Focus mode", kbd: "mod+shift+\\", icon: "eye", group: "Layout", run: () => setPref({ zen: !prefs.get().zen }) },
  { id: "p1", title: "One view", kbd: "mod+1", icon: "lay1", group: "Layout", run: () => setPanes(1) },
  { id: "p2", title: "Two views", kbd: "mod+2", icon: "lay2", group: "Layout", run: () => setPanes(2) },
  { id: "p3", title: "Three views", kbd: "mod+3", icon: "lay3", group: "Layout", run: () => setPanes(3) },
  { id: "close", title: "Close view", kbd: "mod+w", icon: "x", group: "Layout", when: () => panes.length > 1, run: () => removePane(focused()) },
  { id: "edit-layout", title: "Edit layout", kbd: "mod+shift+e", group: "Layout", run: () => soon("The layout editor") },
  { id: "windows", title: "Windows and runtimes", kbd: "mod+shift+m", icon: "window", run: () => soon("Windows and runtimes") },
  { id: "close-window", title: "Close window", kbd: "mod+shift+w", icon: "window", run: () => soon("Closing the window") },
  { id: "ws-next", title: "Next workspace", kbd: ["ctrl+shift+]", "alt+shift+right"], icon: "layers", group: "Workspace", run: () => cycleWs(1) },
  { id: "ws-prev", title: "Previous workspace", kbd: ["ctrl+shift+[", "alt+shift+left"], icon: "layers", group: "Workspace", run: () => cycleWs(-1) },
  { id: "inbox", title: "Inbox", icon: "bell", run: () => openInbox() },
  { id: "dnd", title: "Do Not Disturb", icon: "bell", run: () => setPref({ dnd: !prefs.get().dnd }) },
  { id: "presenting", title: "Presenting", icon: "eyeoff", run: () => setPref({ presenting: !prefs.get().presenting }) },
  { id: "theme", title: "Switch between light and dark", icon: "wand", run: () => setPref({ theme: root.classList.contains("dark") ? "light" : "dark" }) },
  { id: "glass", title: "Liquid Glass on or off", icon: "layers", run: () => setPref({ material: prefs.get().material === "liquid" ? "classic" : "liquid" }) },
  { id: "library", title: "Library", icon: "box", run: () => soon("The Library") },
  { id: "requests", title: "Requests", icon: "shield", run: () => soon("Requests") },
  { id: "lock", title: "Lock Mini", icon: "lock", run: () => soon("The lock screen") },
]);
function cycleWs(d) { const i = WORKSPACES.indexOf(prefs.get().workspace); const w = WORKSPACES[(i + d + WORKSPACES.length) % WORKSPACES.length]; setPref({ workspace: w }); toast(`${w} workspace`); }

window.addEventListener("keydown", e => {
  if (e.key === "Escape") {
    if (stack.length) { e.preventDefault(); e.stopPropagation(); stack[stack.length - 1].close(); }
    else if (win().classList.contains("peek")) peek(false);
    return;
  }
  if (stack.length) return;                      // an open menu or dialog owns the keyboard
  const combo = comboOf(e); if (!combo) return;
  const bare = !/^(mod|alt)\+|\+(mod|alt)\+/.test(combo) && !combo.startsWith("mod+") && !combo.startsWith("alt+");
  if (bare && !/^f\d+$/.test(combo) && editable(e.target)) return;
  const f = focused();
  for (const scope of [f && f.appId, "shell"]) for (const c of cmds.get(scope) || []) {
    if (!c.keys.includes(combo) || (c.when && !c.when())) continue;
    e.preventDefault(); e.stopPropagation(); hideTip(); c.run(e);
    return;
  }
}, true);

function boot() {
  applyPrefs();
  mq.addEventListener("change", applyPrefs);
  prefs.sub(() => { applyPrefs(); renderSide(); renderShellChips(); });
  inbox.sub(renderShellChips);
  const side = $("#side");
  $("#edge").addEventListener("mouseenter", () => peek(true));
  side.addEventListener("mouseenter", () => { overSide = true; clearTimeout(peekTimer); });
  side.addEventListener("mouseleave", () => { overSide = false; unpeekSoon(); });
  $("#stage").addEventListener("mousedown", () => peek(false));
  panes.push(makePane());
  renderStage();
  mount(panes[0], "browser");
  focusPane(panes[0]);
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();

window.Mini = {
  h, add, icon, iconBtn, btn, isMac, kbdLabel,
  ui: { toggle, seg, select, setRow, empty },
  store, persisted, on, emit,
  menu, contextMenu, popover, dialog, confirm, prompt, sheet, toast, soon,
  app, open, focused, commands, settings, activity, notify, palette, prefs,
  views: { count: () => panes.length, set: setPanes },
};
})();

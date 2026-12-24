// The page side of "Change the words on your page" (Labs, `labsPageWords`): one classic script, run in a page on this computer through
// `host.webview` eval. While it is on, a press on words lets the person type into them, where they stand. What was typed waits here for
// ../live to take it, which has the code changed; when that did not work the page shows its old words again.
//
// It draws in a layer of its own, and what it does to an element for the typing is undone when the typing ends. Presses, and keys while
// typing, do not reach the page. Fields and areas the page itself lets people write in are left alone and never read.
//
// `ask.do`: "start" ({ x, y } begins with the words there; { color }), "take", "undo" ({ n }: the old words back), "stop", and
// "say" ({ n, text, act }: what became of a change, with one button; a press on it is told as `acts: [n]`).
//
// Loaded as text (`?raw`) and evaluated: one expression, a function of the ask.
((ask) => {
  const KEY = "__miniWords";
  if (ask.do !== "start") return window[KEY] ? window[KEY](ask) : null;
  // On already: only the words to begin with are new.
  const there = window[KEY]?.({ ...ask, do: "at" });
  if (there?.live) return there;

  const MAX = 2000, color = ask.color || "Highlight", calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const flat = (s) => String(s).replace(/[\s\u00a0]+/g, " ").trim();
  const host = document.createElement("mini-words"), root = host.attachShadow({ mode: "closed" });
  host.style.cssText = "all:initial;position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none";
  const box = document.createElement("div"), pill = document.createElement("div"), say = document.createElement("span"), act = document.createElement("button"), done = document.createElement("button");
  const FONT = "font:500 13px/1.35 system-ui,sans-serif";
  box.style.cssText = `position:fixed;box-sizing:border-box;display:none;border-radius:6px;border:2px solid ${color}`;
  pill.style.cssText = `position:fixed;left:50%;bottom:16px;transform:translateX(-50%);display:flex;align-items:center;gap:8px;width:max-content;max-width:calc(100vw - 24px);box-sizing:border-box;padding:6px 6px 6px 14px;border-radius:999px;background:#1f1f22;color:#fff;${FONT};box-shadow:0 6px 24px rgba(0,0,0,.28);pointer-events:auto`;
  act.type = done.type = "button";
  done.textContent = "Done";
  act.style.cssText = done.style.cssText = `all:initial;flex:none;cursor:pointer;padding:5px 12px;border-radius:999px;background:rgba(255,255,255,.16);color:#fff;${FONT}`;
  pill.setAttribute("role", "status");
  say.style.marginRight = "4px";
  pill.append(say, act, done);
  root.append(box, pill);
  let edit = null, n = 0, off = false;
  const NOTE_MS = 8000;
  let note = null, wait = 0;
  const tell = () => {
    say.textContent = edit ? "Enter keeps it · Esc puts it back" : note ? note.text : "Press any words to change them";
    act.textContent = (!edit && note?.act) || "";
    act.style.display = act.textContent ? "" : "none";
    done.style.display = off ? "none" : "";
  };
  const forget = () => { clearTimeout(wait); note = null; if (off) host.remove(); else tell(); };

  /** Changes to take, and all that were taken, for the way back. */
  const queue = [], acts = [], made = new Map();

  const CLOSED = "script,style,noscript,textarea,input,select,option,iframe,object,svg,canvas,mini-words";
  /** The piece of text at a point: the words themselves, not the room beside them. */
  const textAt = (x, y) => {
    let on = document.elementFromPoint(x, y);
    while (on?.shadowRoot) { const inner = on.shadowRoot.elementFromPoint(x, y); if (!inner || inner === on) break; on = inner; }
    if (!on || on === host || on.closest(CLOSED) || on.closest("[contenteditable]:not([contenteditable=false])")) return null;
    for (const node of on.childNodes) {
      if (node.nodeType !== 3 || !flat(node.data) || node.data.length > MAX) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) if (x >= r.left - 3 && x <= r.right + 3 && y >= r.top - 3 && y <= r.bottom + 3) return node;
    }
    return null;
  };
  const rectOf = (what) => { const range = document.createRange(); range.selectNodeContents(what); return range.getBoundingClientRect(); };
  const mark = (r, solid) => {
    if (!r?.width) { box.style.display = "none"; return; }
    box.style.cssText = `position:fixed;box-sizing:border-box;border-radius:6px;left:${r.left - 5}px;top:${r.top - 4}px;width:${r.width + 10}px;height:${r.height + 8}px;border:2px ${solid ? "solid" : "dashed"} ${color}${solid ? `;box-shadow:0 0 0 4px color-mix(in srgb, ${color} 20%, transparent)` : ""}`;
  };
  const redraw = () => { if (edit) mark(rectOf(edit.at), true); else box.style.display = "none"; };

  /** Put the element back as it was, with the page's own text node, and say what stands in it now. */
  const close = () => {
    const { node, at, wrapped, style, editable } = edit, now = flat(at.innerText);
    edit = null;
    if (wrapped) at.replaceWith(node);
    else {
      at.replaceChildren(node);
      if (style === null) at.removeAttribute("style"); else at.setAttribute("style", style);
      if (editable === null) at.removeAttribute("contenteditable"); else at.setAttribute("contenteditable", editable);
    }
    getSelection()?.removeAllRanges();
    // A button that was typed in is not one that was gone to.
    document.activeElement?.blur?.();
    tell();
    redraw();
    return now;
  };
  const cancel = () => { const { node, raw } = edit; close(); node.data = raw; };
  const keep = () => {
    if (!edit) return;
    // Drawn anew under the person's hands: what they typed went with it.
    if (!edit.at.isConnected) { edit = null; tell(); redraw(); return; }
    const { node, raw } = edit, r = rectOf(edit.at), was = flat(raw), now = close();
    if (!now || now === was || now.length > MAX) { node.data = raw; return; }
    const lead = /^[\s\u00a0]*/.exec(raw)[0], tail = /[\s\u00a0]*$/.exec(raw)[0];
    node.data = lead + now + tail;
    made.set(++n, { node, raw, mine: node.data });
    queue.push({ n, was, now, x: r.left + Math.min(6, r.width / 2), y: r.top + Math.min(r.height / 2, 12) });
  };
  const begin = (node, x, y) => {
    const parent = node.parentElement, raw = node.data, wrapped = parent.childNodes.length > 1;
    let at = parent;
    if (wrapped) { at = document.createElement("span"); node.replaceWith(at); at.append(node); }
    edit = { node, raw, at, wrapped, style: at.getAttribute("style"), editable: at.getAttribute("contenteditable") };
    at.setAttribute("contenteditable", "plaintext-only");
    if (at.contentEditable !== "plaintext-only") at.setAttribute("contenteditable", "true");
    for (const [k, v] of [["outline", "none"], ["user-select", "text"], ["-webkit-user-select", "text"], ["cursor", "text"], ["caret-color", "auto"]]) at.style.setProperty(k, v, "important");
    at.focus({ preventScroll: true });
    const sel = getSelection(), spot = document.caretRangeFromPoint?.(x, y);
    if (spot && at.contains(spot.startContainer)) { sel.removeAllRanges(); sel.addRange(spot); } else sel?.selectAllChildren(at);
    forget();
    redraw();
  };

  const start = (a) => { const t = typeof a.x === "number" ? textAt(a.x, a.y) : null; if (t) { keep(); if (t.isConnected) begin(t, a.x, a.y); } };

  const inEdit = (e) => !!edit && e.composedPath().includes(edit.at);
  const ours = (e) => e.composedPath().includes(host);
  const on = {
    mousemove: (e) => { if (edit) return; const t = ours(e) ? null : textAt(e.clientX, e.clientY); mark(t && rectOf(t), false); },
    mousedown: (e) => {
      if (ours(e)) return;
      e.stopImmediatePropagation();
      if (inEdit(e)) return;
      e.preventDefault();
      if (e.button !== 0) return;
      // Looked for first: ending the one before may move what is under the pointer.
      const t = textAt(e.clientX, e.clientY);
      keep();
      if (t?.isConnected) begin(t, e.clientX, e.clientY);
    },
    click: (e) => { if (ours(e)) return; e.stopImmediatePropagation(); e.preventDefault(); },
    keydown: (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); if (edit) cancel(); else stop(); return; }
      if (!edit) return;
      e.stopImmediatePropagation();
      if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); keep(); return; }
      // A button takes the space bar for a press.
      if (e.key === " " && !e.isComposing && edit.at.closest("button,summary,[role=button]")) { e.preventDefault(); document.execCommand("insertText", false, " "); }
    },
    input: (e) => { if (edit) { e.stopImmediatePropagation(); redraw(); } },
    scroll: redraw,
    resize: redraw,
  };
  for (const quiet of ["pointerdown", "pointerup", "mouseup", "dblclick", "auxclick", "touchstart", "touchend"]) on[quiet] = (e) => { if (!ours(e)) e.stopImmediatePropagation(); };
  for (const quiet of ["keyup", "keypress", "beforeinput", "paste", "cut", "copy", "focusin", "focusout"]) on[quiet] = (e) => { if (edit) e.stopImmediatePropagation(); };
  for (const k of Object.keys(on)) window.addEventListener(k, on[k], true);

  const stop = () => {
    if (off) return;
    keep();
    off = true;
    for (const k of Object.keys(on)) window.removeEventListener(k, on[k], true);
    box.style.display = "none";
    if (note) tell(); else host.remove();
  };
  done.addEventListener("click", stop);
  act.addEventListener("click", () => { if (note) acts.push(note.n); forget(); });
  window[KEY] = (a) => {
    if (a.do === "stop") stop();
    if (a.do === "at") { if (off) { forget(); return null; } start(a); }
    if (a.do === "undo") { const m = made.get(a.n); made.delete(a.n); if (m && m.node.data === m.mine) m.node.data = m.raw; }
    if (a.do === "say") {
      clearTimeout(wait);
      note = { n: a.n, text: String(a.text), act: a.act ? String(a.act) : "" };
      wait = setTimeout(forget, NOTE_MS);
      // Also when it is over: the last change is told in the same place.
      if (!host.isConnected) document.documentElement.append(host);
      tell();
    }
    // Asked for after the end too: the last words typed are still to be taken, and to be put back when they could not be kept.
    const takes = a.do === "take" || a.do === "stop";
    return { on: !off || !!note, live: !off, editing: !!edit, changes: takes ? queue.splice(0) : [], acts: takes ? acts.splice(0) : [] };
  };
  tell();
  document.documentElement.append(host);
  if (!calm) pill.animate([{ opacity: 0, transform: "translateX(-50%) translateY(8px)" }, { opacity: 1, transform: "translateX(-50%)" }], { duration: 180, easing: "ease-out" });
  start(ask);
  return { on: true, live: true, editing: !!edit, changes: [], acts: [] };
})

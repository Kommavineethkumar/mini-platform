// The page side of "Change the words on your page" (Labs, `labsEditWords`): one classic script, run in a page on this computer through
// `host.webview` eval. While it is on, a press on words lets the person type into them, where they stand. What was typed waits here for
// ../live to take it, which has the code changed; when that did not work the page shows its old words again.
//
// What it does to an element for the typing is undone when the typing ends. Presses, and keys while typing, do not reach the page.
// Fields and areas the page itself lets people write in are left alone and never read.
//
// `ask.do`: "start" ({ x, y } begins with the words there; { color }), "take", "undo" ({ n }: the old words back), "stop", and
// "say" ({ n, text, act }: what became of a change, with one button; a press on it is told as `acts: [n]`).
//
// Loaded as text (`?raw`) and evaluated: one expression, a function of the ask and of ../../onpage/stage.js.
((ask, stage) => {
  const KEY = "__miniWords";
  if (ask.do !== "start") return window[KEY] ? window[KEY](ask) : null;
  // On already: only the words to begin with are new.
  const there = window[KEY]?.({ ...ask, do: "at" });
  if (there?.live) return there;

  const MAX = 2000, flat = (s) => String(s).replace(/[\s\u00a0]+/g, " ").trim();
  /** Changes to take, and all that were taken, for the way back. */
  const queue = [], acts = [], made = new Map();
  let edit = null, n = 0, off = false;
  const layer = stage(ask.color || "Highlight", { idle: "Press any words to change them", done: () => stop(), act: (k) => { acts.push(k); } });

  const CLOSED = "script,style,noscript,textarea,input,select,option,iframe,object,svg,canvas,mini-words";
  /** The piece of text at a point: the words themselves, not the room beside them. */
  const textAt = (x, y) => {
    let on = document.elementFromPoint(x, y);
    while (on?.shadowRoot) { const inner = on.shadowRoot.elementFromPoint(x, y); if (!inner || inner === on) break; on = inner; }
    if (!on || on === layer.host || on.closest(CLOSED) || on.closest("[contenteditable]:not([contenteditable=false])")) return null;
    for (const node of on.childNodes) {
      if (node.nodeType !== 3 || !flat(node.data) || node.data.length > MAX) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) if (x >= r.left - 3 && x <= r.right + 3 && y >= r.top - 3 && y <= r.bottom + 3) return node;
    }
    return null;
  };
  const rectOf = (what) => { const range = document.createRange(); range.selectNodeContents(what); return range.getBoundingClientRect(); };
  const redraw = () => layer.mark(edit && rectOf(edit.el), true);
  const over = () => { edit = null; layer.busy(""); redraw(); };

  /** Put the element back as it was, with the page's own text node, and answer what stood in it. */
  const close = () => {
    const { node, el, wrapped, style, editable } = edit, now = flat([...el.childNodes].map((c) => (c.nodeType === 3 ? c.data : ` ${c.textContent} `)).join(""));
    if (wrapped) el.replaceWith(node);
    else {
      el.replaceChildren(node);
      if (style === null) el.removeAttribute("style"); else el.setAttribute("style", style);
      if (editable === null) el.removeAttribute("contenteditable"); else el.setAttribute("contenteditable", editable);
    }
    getSelection()?.removeAllRanges();
    // A button that was typed in is not one that was gone to.
    document.activeElement?.blur?.();
    over();
    return now;
  };
  const cancel = () => { const { node, raw } = edit; close(); node.data = raw; };
  const keep = () => {
    if (!edit) return;
    // Drawn anew under the person's hands: what they typed went with it.
    if (!edit.el.isConnected) { over(); return; }
    const { node, raw } = edit, r = rectOf(edit.el), was = flat(raw), now = close();
    if (!now || now === was || now.length > MAX) { node.data = raw; return; }
    const lead = /^[\s\u00a0]*/.exec(raw)[0], tail = /[\s\u00a0]*$/.exec(raw)[0];
    node.data = lead + now + tail;
    made.set(++n, { node, raw, mine: node.data });
    queue.push({ n, was, now, x: r.left + Math.min(6, r.width / 2), y: r.top + Math.min(r.height / 2, 12) });
  };
  const begin = (node, x, y) => {
    const parent = node.parentElement, raw = node.data, wrapped = parent.childNodes.length > 1;
    let el = parent;
    if (wrapped) { el = document.createElement("span"); node.replaceWith(el); el.append(node); }
    edit = { node, raw, el, wrapped, style: el.getAttribute("style"), editable: el.getAttribute("contenteditable") };
    el.setAttribute("contenteditable", "plaintext-only");
    if (el.contentEditable !== "plaintext-only") el.setAttribute("contenteditable", "true");
    for (const [k, v] of [["outline", "none"], ["user-select", "text"], ["-webkit-user-select", "text"], ["cursor", "text"], ["caret-color", "auto"]]) el.style.setProperty(k, v, "important");
    el.focus({ preventScroll: true });
    const sel = getSelection(), spot = document.caretRangeFromPoint?.(x, y);
    if (spot && el.contains(spot.startContainer)) { sel.removeAllRanges(); sel.addRange(spot); } else sel?.selectAllChildren(el);
    layer.busy("Enter keeps it · Esc puts it back");
    redraw();
  };
  /** Go on with the words at a point. Looked for first: ending the one before may move what is there. */
  const go = (x, y) => { const t = textAt(x, y); keep(); if (t?.isConnected) begin(t, x, y); };

  const inEdit = (e) => !!edit && e.composedPath().includes(edit.el);
  const ours = (e) => e.composedPath().includes(layer.host);
  const on = {
    mousemove: (e) => { if (edit) return; const t = ours(e) ? null : textAt(e.clientX, e.clientY); layer.mark(t && rectOf(t), false); },
    mousedown: (e) => {
      if (ours(e)) return;
      e.stopImmediatePropagation();
      if (inEdit(e)) return;
      e.preventDefault();
      if (e.button === 0) go(e.clientX, e.clientY);
    },
    click: (e) => { if (ours(e)) return; e.stopImmediatePropagation(); e.preventDefault(); },
    keydown: (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); if (edit) cancel(); else stop(); return; }
      if (!edit) return;
      e.stopImmediatePropagation();
      if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); keep(); return; }
      // A button takes the space bar for a press.
      if (e.key === " " && !e.isComposing && edit.el.closest("button,summary,[role=button]")) { e.preventDefault(); document.execCommand("insertText", false, " "); }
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
    layer.end();
  };
  window[KEY] = (a) => {
    if (a.do === "stop") stop();
    if (a.do === "at") { if (off) { layer.forget(); return null; } if (typeof a.x === "number") go(a.x, a.y); }
    if (a.do === "undo") { const m = made.get(a.n); made.delete(a.n); if (m && m.node.data === m.mine) m.node.data = m.raw; }
    if (a.do === "say") layer.note(a.n, a.text, a.act);
    // Asked for after the end too: the last words typed are still to be taken, and to be put back when they could not be kept.
    const takes = a.do === "take" || a.do === "stop";
    return { on: !off || layer.noted(), live: !off, editing: !!edit, changes: takes ? queue.splice(0) : [], acts: takes ? acts.splice(0) : [] };
  };
  if (typeof ask.x === "number") go(ask.x, ask.y);
  return { on: true, live: true, editing: !!edit, changes: [], acts: [] };
})

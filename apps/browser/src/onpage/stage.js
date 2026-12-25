// What the scripts that let a person change a page they are building (../pagewords, ../pagelook) draw over it: a frame round a
// part, and one line at the foot of the page that says what to do, or what became of a change, with a button for it and Done. In a layer
// of its own; the page's own things are not touched.
//
// Loaded as text (`?raw`) and handed to those scripts: one expression, a function of the frame's color and of { idle, done, act }.
((color, on) => {
  const NOTE_MS = 8000, FONT = "font:500 13px/1.35 system-ui,sans-serif";
  const host = document.createElement("mini-words"), root = host.attachShadow({ mode: "closed" });
  host.style.cssText = "all:initial;position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none";
  const make = (tag) => document.createElement(tag), box = make("div"), pill = make("div"), say = make("span"), act = make("button"), done = make("button");
  box.style.display = "none";
  pill.style.cssText = `position:fixed;left:50%;bottom:16px;transform:translateX(-50%);display:flex;align-items:center;gap:8px;width:max-content;max-width:calc(100vw - 24px);box-sizing:border-box;padding:6px 6px 6px 14px;border-radius:999px;background:#1f1f22;color:#fff;${FONT};box-shadow:0 6px 24px rgba(0,0,0,.28);pointer-events:auto`;
  act.type = done.type = "button";
  done.textContent = "Done";
  act.style.cssText = done.style.cssText = `all:initial;flex:none;cursor:pointer;padding:5px 12px;border-radius:999px;background:rgba(255,255,255,.16);color:#fff;${FONT}`;
  pill.setAttribute("role", "status");
  say.style.marginRight = "4px";
  pill.append(say, act, done);
  root.append(box, pill);
  let note = null, wait = 0, busy = "", off = false;
  const draw = () => {
    say.textContent = busy || (note ? note.text : on.idle);
    act.textContent = (!busy && note?.act) || "";
    act.style.display = act.textContent ? "" : "none";
    done.style.display = off ? "none" : "";
  };
  const forget = () => { clearTimeout(wait); note = null; if (off) host.remove(); else draw(); };
  done.addEventListener("click", () => on.done());
  act.addEventListener("click", () => { if (note) on.act(note.n); forget(); });
  draw();
  document.documentElement.append(host);
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) pill.animate([{ opacity: 0, transform: "translateX(-50%) translateY(8px)" }, { opacity: 1, transform: "translateX(-50%)" }], { duration: 180, easing: "ease-out" });
  return {
    host, root,
    /** A frame round it, or none. */
    mark: (r, solid) => {
      if (!r?.width) { box.style.display = "none"; return; }
      box.style.cssText = `position:fixed;box-sizing:border-box;border-radius:6px;left:${r.left - 5}px;top:${r.top - 4}px;width:${r.width + 10}px;height:${r.height + 8}px;border:2px ${solid ? "solid" : "dashed"} ${color}${solid ? `;box-shadow:0 0 0 4px color-mix(in srgb, ${color} 20%, transparent)` : ""}`;
    },
    /** What to do while a part is being changed; "" once it is over. */
    busy: (words) => { busy = words; if (words) forget(); else draw(); },
    /** What became of a change. Also when it is over: the last one is told in the same place. */
    note: (n, text, button) => {
      clearTimeout(wait);
      note = { n, text: String(text), act: button ? String(button) : "" };
      wait = setTimeout(forget, NOTE_MS);
      if (!host.isConnected) document.documentElement.append(host);
      draw();
    },
    noted: () => !!note,
    forget,
    end: () => { off = true; box.style.display = "none"; if (note) draw(); else host.remove(); },
  };
})

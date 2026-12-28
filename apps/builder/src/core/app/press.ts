// What a press on a part does when it was given by hand (core/hand.ts, docs/design/builder-click-to-edit.md): open one of the app's
// screens, open a website, show or hide another part, and ask first. The page only says which, in attributes on the part's tag; this one
// fixed handler does it, in the preview and in the installed app alike, and only an app that has such a part gets it. Nothing in the
// attributes is ever run: a screen is opened by pressing the app's own tab of that name, and a website goes through `mini.open`
// (links.ts), so Mini still asks and shows the whole address.
// Pure: no DOM at module level. `bootPress` is serialised with `toString()`, so it references nothing outside its body.

const MARKUP = /<script\b[\s\S]*?<\/script\s*>|<style\b[\s\S]*?<\/style\s*>|<!--[\s\S]*?-->/gi;
const HAS = /\sdata-hand-(?:press|ask)\s*=/;
const LINK = /\sdata-hand-press\s*=\s*["']?link\b/;

/** Whether a press on some part of the page was given by hand, and whether one opens a website. */
export const hasPress = (html: string): boolean => HAS.test(html) && HAS.test(html.replace(MARKUP, ""));
export const opensLink = (html: string): boolean => LINK.test(html) && LINK.test(html.replace(MARKUP, ""));

/** The source the page runs after the runtime; "" for an app with no such part. */
export const pressBootSource = (html: string): string => (hasPress(html) ? `\n(${bootPress.toString()})(window);` : "");

function bootPress(win: Window & { __mb?: unknown }) {
  const doc = win.document;
  type Mini = { open?: (url: string) => Promise<string> };
  let mini: () => Mini = () => ({});
  const mb = win.__mb as { plug?: (plug: (host: unknown, local: unknown, fail: unknown, mini: () => Mini) => Record<string, unknown>) => void } | undefined;
  mb?.plug?.((_host, _local, _fail, given) => { mini = given; return {}; });

  const PARTS = "[data-hand-press],[data-hand-ask]";
  const OWN = "button,a[href],input,select,textarea,label,summary,[role=button],[role=tab],[role=menuitem]";
  const squash = (s: string | null) => (s || "").replace(/\s+/g, " ").trim();
  const partOf = (el: Element): HTMLElement | null => {
    const to = el.getAttribute("data-hand-to") || "";
    if (el.getAttribute("data-hand-press") !== "toggle" || !to) return null;
    if (to[0] === "#") return doc.getElementById(to.slice(1));
    return Array.from(doc.querySelectorAll<HTMLElement>("[data-hand]")).find((x) => x.getAttribute("data-hand") === to) || null;
  };
  const shown = (part: HTMLElement) => part.style.getPropertyValue("display") !== "none" && !part.hidden;
  const show = (part: HTMLElement, on: boolean) => {
    if (on) { part.style.removeProperty("display"); part.hidden = false; } else part.style.setProperty("display", "none", "important");
    for (const el of Array.from(doc.querySelectorAll<HTMLElement>('[data-hand-press="toggle"]'))) if (partOf(el) === part) el.setAttribute("aria-expanded", String(on));
  };
  const say = (text: string) => {
    if (!text) return;
    const note = doc.createElement("div");
    note.setAttribute("role", "status");
    note.textContent = text;
    note.style.cssText = "position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:2147483000;max-width:min(420px,calc(100vw - 32px));padding:10px 16px;border-radius:12px;background:var(--text,#18181b);color:var(--card,#fff);font:500 calc(13px*var(--text-scale,1))/1.4 system-ui,sans-serif;box-shadow:0 8px 28px rgba(0,0,0,.25)"; // style-ok: drawn inside the generated app, with its own colours
    doc.body.append(note);
    win.setTimeout(() => note.remove(), 4000);
  };
  const act = (el: HTMLElement) => {
    const to = el.getAttribute("data-hand-to") || "";
    const does = el.getAttribute("data-hand-press");
    if (does === "screen") {
      const tab = Array.from(doc.querySelectorAll<HTMLElement>('[role="tab"]')).find((t) => squash(t.textContent).toLowerCase() === squash(to).toLowerCase());
      if (tab) tab.click(); else say(`This app has no “${to}” screen any more.`);
    } else if (does === "toggle") {
      const part = partOf(el);
      if (part) show(part, !shown(part)); else say("The part this shows is not in the app any more.");
    } else if (does === "link") {
      const open = mini().open;
      if (open) void open(to).then(say, () => say("The website could not be opened."));
    }
  };
  /** The parts whose question was just answered with yes: the press goes on to what it does. */
  const yes = new WeakSet<Element>();
  const ask = (el: HTMLElement) => {
    const box = doc.createElement("dialog");
    box.setAttribute("aria-label", "Are you sure?");
    box.style.cssText = "width:min(360px,calc(100vw - 32px));box-sizing:border-box;padding:22px;border:1px solid var(--border,#ddd);border-radius:16px;background:var(--card,#fff);color:var(--text,#18181b);font:400 calc(15px*var(--text-scale,1))/1.5 system-ui,sans-serif;box-shadow:0 16px 48px rgba(0,0,0,.28)"; // style-ok: drawn inside the generated app, with its own colours
    const words = doc.createElement("p");
    words.textContent = el.getAttribute("data-hand-ask");
    words.style.cssText = "margin:0 0 18px;font-weight:600;overflow-wrap:anywhere"; // style-ok: drawn inside the app, which has none of the kit's spacing
    const row = doc.createElement("div");
    row.style.cssText = "display:flex;justify-content:flex-end;gap:8px"; // style-ok: as above
    const button = (text: string, main: boolean, go: () => void) => {
      const b = doc.createElement("button");
      b.type = "button";
      b.textContent = text;
      b.style.cssText = `min-height:36px;padding:0 16px;border-radius:10px;font:600 calc(14px*var(--text-scale,1)) system-ui,sans-serif;cursor:pointer;border:1px solid ${main ? "var(--accent,#2459d6)" : "var(--border,#ddd)"};background:${main ? "var(--accent,#2459d6)" : "var(--card,#fff)"};color:${main ? "var(--on-accent,#fff)" : "var(--text,#18181b)"}`; // style-ok: drawn inside the generated app, with its own colours
      b.addEventListener("click", (e) => { e.stopPropagation(); box.close(); go(); });
      row.append(b);
      return b;
    };
    button("Cancel", false, () => {});
    const go = button("Go on", true, () => { yes.add(el); el.click(); });
    box.append(words, row);
    box.addEventListener("close", () => { box.remove(); if (el.isConnected) el.focus({ preventScroll: true }); });
    doc.body.append(box);
    if (typeof box.showModal === "function") box.showModal(); else box.setAttribute("open", "");
    go.focus();
  };
  // First to hear a press, so the app's own handler for the part runs only when the part still does what the app has for it.
  win.addEventListener("click", (e) => {
    const from = e.target instanceof Element ? e.target : null;
    const el = from?.closest<HTMLElement>(PARTS);
    if (!from || !el || (el as HTMLButtonElement).disabled) return;
    // A button inside a part that does something keeps its own press.
    const own = from.closest(OWN);
    if (own && own !== el && el.contains(own)) return;
    const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (el.getAttribute("data-hand-ask") && !yes.delete(el)) { stop(); ask(el); return; }
    if (!el.getAttribute("data-hand-press")) return;
    stop();
    act(el);
  }, true);
  win.addEventListener("keydown", (e) => {
    const el = e.target as HTMLElement | null;
    if ((e.key !== "Enter" && e.key !== " ") || !el?.matches?.(PARTS) || el.matches(OWN.replace("[role=button],", ""))) return;
    e.preventDefault();
    el.click();
  });
  const start = () => {
    for (const el of Array.from(doc.querySelectorAll<HTMLElement>(PARTS))) {
      if (!el.matches(OWN) && el.hasAttribute("data-hand-press")) { el.setAttribute("role", "button"); if (el.tabIndex < 0) el.tabIndex = 0; el.style.cursor = "pointer"; }
      const part = partOf(el);
      if (part) show(part, !el.hasAttribute("data-hand-closed") && shown(part));
    }
  };
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", start); else start();
}

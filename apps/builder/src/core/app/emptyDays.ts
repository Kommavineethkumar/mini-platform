// An empty day or time in the apps people make, on the Mac, iPhone and Linux (WebKit).
//
// WebKit fills an empty date field with today's date, in grey, so a form that asks for a day reads as answered. Mini's own fields say
// "Day" instead (ui/kit/src/controls.css); this does the same for a made app's, made at any time. The parts are there again as soon
// as the keyboard or a press is in the field. Chromium shows mm/dd/yyyy and is left alone.
// Pure: no DOM, no Preact. `bootEmptyDays` is serialised into the page, before anything of its own, and uses nothing from outside itself.

const KINDS = 'input:is([type="date"],[type="datetime-local"],[type="time"],[type="month"])';
const EMPTY = `${KINDS}[data-mini-empty]:is(:valid,[required]):not(:focus)`;
/** Half a date typed is not empty: the field is not valid then, and shows its parts. A part with no box could not take the keyboard. */
export const EMPTY_DAYS_CSS = `${EMPTY}::-webkit-datetime-edit{position:absolute;opacity:0}${EMPTY}::before{content:attr(data-mini-empty);color:var(--muted,GrayText)}`;

/** Serialised into a made app's page. A field is known to be empty from the page's own writes to it, so one that is filled never reads as empty. */
export function bootEmptyDays(win: Window & typeof globalThis, css: string): void {
  if (!win.CSS?.supports?.("-webkit-nbsp-mode", "space") || typeof MutationObserver !== "function") return;
  const doc = win.document, proto = win.HTMLInputElement.prototype;
  let day = "";
  // "Day" in the page's language, from the system's own words.
  const word = (type: string) => {
    if (!day) {
      try { day = new Intl.DisplayNames(doc.documentElement.lang || undefined, { type: "dateTimeField" }).of("day") || ""; } catch { /* an older system has no such words */ }
      day = day ? day.charAt(0).toLocaleUpperCase() + day.slice(1) : "–";
    }
    return type === "date" ? day : type === "datetime-local" ? `${day}, --:--` : type === "time" ? "--:--" : "–";
  };
  const mark = (el: Element) => {
    const input = el as HTMLInputElement;
    if (input.nodeName !== "INPUT") return;
    if (!/^(date|datetime-local|time|month)$/.test(input.type) || input.value) { if (input.hasAttribute("data-mini-empty")) input.removeAttribute("data-mini-empty"); return; }
    const says = word(input.type);
    if (input.getAttribute("data-mini-empty") !== says) input.setAttribute("data-mini-empty", says);
  };
  for (const name of ["value", "valueAsDate", "valueAsNumber"] as const) {
    const had = Object.getOwnPropertyDescriptor(proto, name);
    if (had?.set) Object.defineProperty(proto, name, { ...had, set(this: HTMLInputElement, v: never) { had.set?.call(this, v); mark(this); } });
  }
  for (const type of ["input", "change", "blur"]) doc.addEventListener(type, (e) => { if (e.target instanceof win.Element) mark(e.target); }, true);
  doc.addEventListener("reset", (e) => win.setTimeout(() => { for (const el of Array.from((e.target as HTMLFormElement).elements ?? [])) mark(el); }), true);
  new MutationObserver((all) => {
    for (const m of all) {
      if (m.type === "attributes") mark(m.target as Element);
      for (const n of Array.from(m.addedNodes)) if (n instanceof win.Element) { mark(n); for (const el of Array.from(n.querySelectorAll("input"))) mark(el); }
    }
  }).observe(doc, { childList: true, subtree: true, attributes: true, attributeFilter: ["type", "value"] });
  const style = doc.createElement("style");
  style.id = "mini-empty-days";
  style.textContent = css;
  (doc.head || doc.documentElement).append(style);
}

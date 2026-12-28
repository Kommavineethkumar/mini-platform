// The steps that come before a record of a made app is finished, as people see them (docs/design/builder-app-records.md, "Steps before a
// record is finished"): who did which, when, and what is still to do. Drawn in three places: in the window of a record (openRecord.ts), in
// a place the app gives it (`data-mini-steps`), and in a small window of its own when finishing is refused because of them.
// The rules are in sdk/types/recordSteps.ts, `mini.steps` in records.ts. Serialised into the page: nothing here may reference anything
// outside its own body.
import type { recordWords } from "./openRecord";
import type { StepsHere, TableSpec } from "./records";

export const STEPS_BUILD_TEXT = `- What has to be done before one is finished: "steps": ["Photos taken", "Client told"] in its table. Mini shows who did each and stops the finish until all are. On a record's page put an empty <div data-mini-steps="leads" data-mini-record="ID"></div>: write no checklist for it.`;

type Api = {
  steps?(table: string, id: string): StepsHere | null;
  table(name: string): { update(id: string, patch: unknown, opened?: unknown): unknown; get(id: string): Record<string, unknown> | null; onChange(fn: () => void): () => void };
};

/** `soft` is a day as the app writes it: with `{ day, month }` alone, and the year only when it is another one. */
export function stepsView(doc: Document, tables: readonly TableSpec[], words: ReturnType<typeof recordWords>, mini: () => Api) {
  const { say } = words;
  const CSS = [
    ".steps{display:grid;gap:var(--sp-2,8px)}",
    ".steps .top{display:flex;align-items:baseline;justify-content:space-between;gap:var(--sp-3,12px);flex-wrap:wrap}",
    ".steps h3{margin:0;font-size:var(--fs-sm,calc(12px*var(--text-scale,1)));font-weight:500;color:var(--muted)}",
    ".steps .count,.steps .who{font-size:var(--fs-sm,calc(12px*var(--text-scale,1)));color:var(--muted);font-variant-numeric:tabular-nums}",
    ".steps .bar{height:.375rem;border-radius:999px;background:var(--accent-soft,var(--border,var(--hair)));overflow:hidden}",
    ".steps .bar i{display:block;height:100%;border-radius:inherit;background:var(--accent);transition:width .2s ease-out}",
    ".steps ul{list-style:none;margin:0;padding:0;border:1px solid var(--border,var(--hair));border-radius:var(--r-xl,12px);overflow:hidden}",
    ".steps li{display:flex;align-items:center;gap:var(--sp-2,8px);padding-inline-end:var(--sp-2,8px)}",
    ".steps li+li{border-top:1px solid var(--border,var(--hair))}",
    ".steps label{flex:1;min-width:0;display:flex;align-items:center;gap:var(--sp-3,12px);min-height:2.75rem;padding:var(--sp-1,4px) 0 var(--sp-1,4px) var(--sp-3,12px);padding-inline:var(--sp-3,12px) 0;box-sizing:border-box;color:inherit;font-size:inherit;cursor:pointer}",
    ".steps label.still{cursor:default}",
    ".steps .text{flex:1;min-width:0;display:grid;overflow-wrap:anywhere}",
    ".steps input[type=checkbox]{flex:none;width:1.125rem;height:1.125rem;margin:0;accent-color:var(--accent);cursor:inherit}",
    ".steps button.off{flex:none;display:grid;place-items:center;width:2.25rem;min-height:2.25rem;padding:0;border:0;border-radius:var(--r-md,8px);background:none;color:var(--muted);cursor:pointer;font:inherit}",
    ".steps button.off:hover{color:inherit;background:var(--accent-soft,transparent)}",
    ".steps button.plus{justify-self:start;min-height:2.25rem;padding:0;border:0;background:none;color:var(--accent);font:inherit;font-weight:500;cursor:pointer}",
    ".steps button.plus:hover{text-decoration:underline}",
    ".steps form{display:flex;gap:var(--sp-2,8px)}",
    ".steps form input{flex:1;min-width:0;box-sizing:border-box;min-height:2.25rem;padding:var(--sp-1,4px) var(--sp-3,12px);border:1px solid var(--border,var(--hair));border-radius:var(--r-lg,10px);background:var(--page,transparent);color:inherit;font:inherit}",
    ".steps form button{font:inherit;font-weight:500;color:inherit;cursor:pointer;min-height:2.25rem;padding:0 var(--sp-3,12px);border:1px solid var(--border,var(--hair));border-radius:var(--r-lg,10px);background:transparent}",
    ".steps :is(button,input):focus-visible{outline:2px solid var(--accent,Highlight);outline-offset:2px}",
    ".steps [hidden]{display:none!important}",
    "@media (pointer:coarse){.steps :is(button.off,button.plus,form input,form button){min-height:2.75rem}}",
    "@media (prefers-reduced-motion:reduce){.steps .bar i{transition:none}}",
  ].join("\n");
  const el = (tag: string, text = "", cls = ""): HTMLElement => {
    const e = doc.createElement(tag);
    if (text) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  };
  /** What is being written as a new step of a record: a redraw because of somebody else's change does not take it away. */
  const typing = new Map<string, string>();
  const day = (at: number) => {
    const d = new Date(at), two = (n: number) => String(n).padStart(2, "0");
    return words.day(`${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`, d.getFullYear() === new Date().getFullYear());
  };

  /** The steps of one record, or null when it has none and this person can add none. `again` draws the place it is in once more. */
  const box = (table: string, id: string, again: () => void): HTMLElement | null => {
    const now = mini().steps?.(table, id), key = `${table}/${id}`;
    if (!now) return null;
    const own = now.list.filter((s) => s.added).length, adds = now.can && !now.finished && own < 20;
    if (!now.list.length && !adds) return null;
    const root = el("section", "", "steps"), done = now.list.length - now.left;
    if (now.list.length) {
      const top = el("div", "", "top"), bar = el("div", "", "bar"), full = doc.createElement("i"), list = el("ul");
      const head = el("h3", say("Before it is finished"));
      const count = el("span", say("{0} of {1} done", done, now.list.length), "count");
      count.setAttribute("role", "status");
      top.append(head, count);
      full.style.width = `${Math.round((100 * done) / now.list.length)}%`;
      bar.setAttribute("aria-hidden", "true");
      bar.append(full);
      for (const s of now.list) {
        const row = el("li"), label = el("label"), tick = doc.createElement("input"), text = el("span", "", "text");
        tick.type = "checkbox";
        tick.checked = s.at !== null;
        tick.dataset.step = s.id;
        // What a finished record was finished with stays; one that was left open can still be done.
        tick.disabled = !now.can || (now.finished && tick.checked);
        if (tick.disabled) label.className = "still";
        tick.addEventListener("change", () => now.set(s.id, tick.checked));
        text.append(el("span", s.text));
        if (s.at !== null) text.append(el("span", [s.by, day(s.at)].filter(Boolean).join(", "), "who"));
        label.append(tick, text);
        row.append(label);
        if (s.added && now.can && !now.finished) {
          const off = el("button", "×", "off");
          off.setAttribute("type", "button");
          off.setAttribute("aria-label", say("Remove the {0}", s.text));
          off.title = say("Remove");
          off.addEventListener("click", () => now.drop(s.id));
          row.append(off);
        }
        list.append(row);
      }
      root.append(top, bar, list);
    }
    if (adds) {
      const typed = typing.get(key);
      if (typed === undefined) {
        const plus = el("button", say("Add a step"), "plus");
        plus.setAttribute("type", "button");
        plus.dataset.step = "+";
        plus.addEventListener("click", () => {
          typing.set(key, "");
          again();
        });
        root.append(plus);
      } else {
        const form = doc.createElement("form"), input = doc.createElement("input"), add = el("button", say("Add"));
        input.type = "text";
        input.maxLength = 100;
        input.value = typed;
        input.placeholder = say("What has to be done first");
        input.setAttribute("aria-label", say("Add a step"));
        input.dataset.step = "+";
        input.addEventListener("input", () => typing.set(key, input.value));
        input.addEventListener("keydown", (e) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          typing.delete(key);
          again();
        });
        add.setAttribute("type", "submit");
        form.addEventListener("submit", (e) => {
          e.preventDefault();
          const said = input.value.trim();
          if (!said) return void input.focus();
          // Ready for the next one: a list is written in one go.
          typing.set(key, "");
          now.add(said);
        });
        form.append(input, add);
        root.append(form);
      }
    }
    return root;
  };
  /** Draws with `draw` and leaves the keyboard on the step it was on. `opened`: the line for a new one gets it. */
  const kept = (root: DocumentFragment | ShadowRoot, draw: () => void) => {
    const at = (root as ShadowRoot).activeElement as HTMLElement | null, on = at?.dataset?.step, from = (at as HTMLInputElement | null)?.selectionStart;
    draw();
    if (!on) return;
    const next = Array.from(root.querySelectorAll<HTMLInputElement>("[data-step]")).find((e) => e.dataset.step === on);
    next?.focus();
    if (on === "+" && typeof from === "number") next?.setSelectionRange?.(from, from);
  };

  // ---- the place an app gives it
  const PLACE = "data-mini-steps", RECORD = "data-mini-record";
  const places = new WeakMap<Element, { root: ShadowRoot; is: string }>();
  let heard = false;
  const fill = (el0: Element, force: boolean) => {
    const table = el0.getAttribute(PLACE)?.toLowerCase() ?? "", id = el0.getAttribute(RECORD) ?? "", is = `${table}/${id}`;
    let place = places.get(el0);
    if (place && place.is === is && !force) return;
    if (!place) {
      const root = el0.attachShadow({ mode: "closed" });
      places.set(el0, (place = { root, is }));
      for (const type of ["keydown", "keyup", "keypress", "input", "change", "submit"]) root.addEventListener(type, (e) => e.stopPropagation());
    }
    const { root } = place;
    place.is = is;
    kept(root, () => {
      const style = doc.createElement("style"), t = tables.find((o) => o.name === table), body = t && id ? box(table, id, () => fill(el0, true)) : null;
      style.textContent = `:host{display:block;font:inherit;color:inherit}:host([hidden]){display:none}\n${CSS}`;
      root.replaceChildren(style, ...(body ? [body] : []));
      el0.toggleAttribute("data-mini-none", !body);
    });
  };
  const look = (force: boolean) => {
    const all = doc.querySelectorAll(`[${PLACE}]`);
    if (all.length && !heard) {
      heard = true;
      for (const t of tables) mini().table(t.name).onChange(() => look(true));
    }
    for (const e of Array.from(all)) fill(e, force);
  };
  const start = () => {
    if (typeof MutationObserver === "undefined" || !doc.documentElement) return;
    new MutationObserver(() => look(false)).observe(doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: [PLACE, RECORD] });
    look(false);
  };

  // ---- finishing is refused because of them
  let shut: (() => void) | null = null;
  /** The steps come up over the app, and once they are done the record is finished from here as it was asked. False: there is nothing to show. */
  const first = (table: string, id: string, patch: unknown, opened: unknown): boolean => {
    const t = tables.find((o) => o.name === table), body = doc.body;
    if (!t || !body || !mini().steps?.(table, id)?.can) return false;
    shut?.();
    const holder = doc.createElement("mini-steps"), root = holder.attachShadow({ mode: "closed" }), style = doc.createElement("style"), dialog = doc.createElement("dialog");
    const came = doc.activeElement as HTMLElement | null;
    style.textContent = [
      ":host{all:initial}",
      "dialog{box-sizing:border-box;width:min(25rem,calc(100vw - 2rem));max-height:calc(100vh - 4rem);overflow:auto;padding:var(--sp-5,20px);border:1px solid var(--border,var(--hair));border-radius:var(--r-2xl,14px);background:var(--card,var(--pop,Canvas));color:var(--text,var(--ink,CanvasText));box-shadow:var(--pop-shadow,none);font-family:var(--font,system-ui,sans-serif);font-size:var(--fs-md,calc(14px*var(--text-scale,1)));line-height:1.45}",
      "dialog::backdrop{background:var(--scrim-modal,transparent)}",
      "h2{margin:0 0 var(--sp-4,16px);font-size:var(--fs-lg,calc(16px*var(--text-scale,1)));font-weight:600;line-height:1.35;overflow-wrap:anywhere;outline:none}",
      "footer{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:var(--sp-2,8px);margin-top:var(--sp-5,20px)}",
      "footer button{font:inherit;font-weight:500;color:inherit;cursor:pointer;min-height:2.25rem;padding:0 var(--sp-4,16px);border:1px solid var(--border,var(--hair));border-radius:var(--r-lg,10px);background:transparent}",
      "footer button.main{border-color:transparent;background:var(--accent);color:var(--on-accent,Canvas)}",
      "footer button:disabled{opacity:.45;cursor:default}",
      "footer button:focus-visible{outline:2px solid var(--accent,Highlight);outline-offset:2px}",
      ".error{margin:var(--sp-3,12px) 0 0;color:var(--danger)}",
      "@media (pointer:coarse){footer button{min-height:2.75rem}}",
      CSS,
    ].join("\n");
    dialog.setAttribute("aria-labelledby", "title");
    root.append(style, dialog);
    let error = "";
    const stop = mini().table(table).onChange(() => draw());
    const close = () => {
      stop();
      shut = null;
      if (dialog.open) dialog.close();
      holder.remove();
      came?.focus?.();
    };
    shut = close;
    function draw() {
      const now = mini().steps?.(table, id), r = now && mini().table(table).get(id);
      // Gone, or a teammate finished it meanwhile.
      if (!now || !r || now.finished) return close();
      kept(root, () => {
        const head = el("h2", say("Still to do first: {0}", words.title(t as TableSpec, r as never) || words.cap(t?.one ?? ""))), foot = el("footer");
        head.id = "title";
        head.tabIndex = -1;
        const later = el("button", say("Close")), go = el("button", say("Finish"), "main") as HTMLButtonElement;
        for (const b of [later, go]) b.setAttribute("type", "button");
        later.addEventListener("click", close);
        go.disabled = now.left > 0;
        go.dataset.step = "finish";
        go.addEventListener("click", () => {
          try {
            mini().table(table).update(id, patch, opened);
            close();
          } catch (err) {
            error = err instanceof Error ? err.message : String(err);
            draw();
          }
        });
        foot.append(later, go);
        const steps = box(table, id, draw), why = el("p", error, "error");
        why.setAttribute("role", "alert");
        dialog.replaceChildren(head, ...(steps ? [steps] : []), ...(error ? [why] : []), foot);
      });
    }
    for (const type of ["keydown", "keyup", "keypress", "input", "change", "submit", "click", "pointerdown", "mousedown", "paste"]) dialog.addEventListener(type, (e) => e.stopPropagation());
    dialog.addEventListener("cancel", (e) => {
      e.preventDefault();
      close();
    });
    draw();
    body.append(holder);
    dialog.showModal();
    root.querySelector<HTMLElement>("input:not(:disabled):not(:checked)")?.focus();
    return true;
  };
  return { css: CSS, box, kept, start, first };
}

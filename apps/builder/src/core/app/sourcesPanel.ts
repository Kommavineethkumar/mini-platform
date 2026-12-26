// "From your other apps": the panel at the foot of an installed app that reads from other apps (docs/design/builder-app-sources.md).
// One row for each app it reads from, and in it the person says how much of that app it gets. sources.ts keeps to what they
// chose; here it is chosen. It looks like the "Runs by itself" panel (jobs.ts) and sits under it when an app has both.
//
// It reads from another app only when a row is opened, and only with actions the app's manifest names already: a name to pick from
// that would need another action is typed instead, or that choice is not offered.
//
// `bootSources` is serialised with `toString()`: it references nothing outside its body.
import type { PageSaving } from "./runtime";
import type { SourceApp, SourceChoice, SourceConfig, SourceGate } from "./sources";

export function bootSources(win: Window & { __mb?: unknown }, cfg: SourceConfig, gate: SourceGate) {
  type Row = Record<string, unknown>;
  type Host = { cap(capability: string, op: string, args: Record<string, unknown>): Promise<unknown>; dump?: unknown };
  type Plug = (host: Host | null) => Record<string, unknown>;
  const mb = win.__mb as { plug?: (plug: Plug) => void; gate?: (use: SourceGate["use"]) => void; flush: () => Promise<void>; saving: PageSaving } | undefined;
  if (!mb || typeof mb.plug !== "function") return;
  mb.gate?.(gate.use);
  const doc = win.document;

  mb.plug((host) => {
    if (!host || typeof host.dump === "function") return {};
    const ask = async (action: string, input: Row): Promise<Row> => (((await host.cap("actions.invoke", "invoke", { action, input })) as { output?: Row } | null)?.output ?? {}) as Row;
    const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter((x): x is Row => !!x && typeof x === "object") : []);
    const errorText = (err: unknown) => (err instanceof Error && err.message) || "It did not work.";
    let choices = new Map<string, SourceChoice>();
    let unread = false;
    let panel: HTMLElement | null = null;
    /** The app whose choices are open, and why its last one was not kept. */
    let editing = "";
    let problem = "";
    let done = "";
    let busy = false;
    let count = 0;

    const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] => {
      const el = doc.createElement(tag);
      if (cls) el.className = cls;
      if (text !== undefined) el.textContent = text;
      return el;
    };
    /** A press by the person: one the app's own script makes changes nothing here. */
    const press = (text: string, name: string, fn: () => void, quiet = false) => {
      const b = make("button", quiet ? "button quiet" : "button", text);
      b.type = "button";
      if (name) b.setAttribute("aria-label", `${text}: ${name}`);
      b.addEventListener("click", (e) => {
        if (e.isTrusted) fn();
      });
      return b;
    };
    const line = (text: string) => {
      const el = make("div", "sub", text);
      el.style.color = "var(--danger)";
      el.setAttribute("role", "alert");
      return el;
    };

    // ---- the words
    type Way = { how: string; label: string };
    const every: Record<string, string> = { notes: "All your notes", teamboard: "Every task", files: "The workspace folder", schedule: "Your events" };
    const ways: Record<string, Way[]> = {
      notes: [{ how: "pinned", label: "Pinned notes only" }, { how: "word", label: "Notes with a word or #tag" }, { how: "picked", label: "Only the notes you pick" }],
      teamboard: [{ how: "mine", label: "Only your tasks" }, { how: "column", label: "One column" }, { how: "label", label: "One label" }],
      files: [{ how: "folder", label: "One folder" }],
      schedule: [{ how: "titles", label: "Times and titles only" }, { how: "busy", label: "Only when you are busy" }],
    };
    const says = (app: SourceApp, c: SourceChoice | undefined): string => {
      if (unread) return "Mini could not read your choice, so nothing is read from it now.";
      if (!c || c.how === "all") return every[app.ns] ? `${every[app.ns]}.` : `${app.titles.join(", ")}.`;
      if (c.how === "off") return "Off. This app reads nothing from it.";
      if (c.how === "word") return `Notes with ${c.word?.startsWith("#") ? c.word : `“${c.word}”`}.`;
      if (c.how === "picked") return c.ids?.length === 1 ? "1 note you picked." : `${c.ids?.length ?? 0} notes you picked.`;
      if (c.how === "column") return `Tasks in the column “${c.name}”.`;
      if (c.how === "label") return `Tasks with the label “${c.name}”.`;
      if (c.how === "folder") return `The folder “${c.path}”.`;
      const way = ways[app.ns]?.find((w) => w.how === c.how);
      return way ? `${way.label}.` : "Mini could not read your choice, so nothing is read from it now.";
    };
    /** What the app cannot do with a choice, in the other app's own words for it. */
    const lost = (app: SourceApp, how: string): string => {
      const ids = gate.without(app, how);
      return ids.length ? `This app then goes without: ${ids.map((id) => app.titles[app.ids.indexOf(id)] ?? id).join(", ")}.` : "";
    };
    /** The choices that leave the app something to read, and that can be made with what its manifest names. */
    const offered = (app: SourceApp): Way[] => (ways[app.ns] ?? []).filter((w) => gate.without(app, w.how).length < app.ids.length && (w.how !== "picked" || app.ids.includes("notes.list.v1")));

    // ---- keeping a choice
    const keep = async (app: SourceApp, c: SourceChoice) => {
      if (busy) return;
      busy = true;
      problem = "";
      try {
        await host.cap("storage.kv", "setMany", { entries: { [cfg.prefix + app.ns]: { ...c, at: Date.now() } } });
      } catch (err) {
        busy = false;
        problem = `That was not kept. ${errorText(err)}`;
        editing = app.ns;
        draw();
        return;
      }
      choices.set(app.ns, c);
      busy = false;
      editing = "";
      draw(app.ns);
      // The app is loaded again, so that it shows what it may read now: after what it has not saved yet is stored.
      await mb.flush();
      if (mb.saving.queue.state().unsaved === 0) win.location.reload();
      else {
        done = "Kept. Something in this app is not saved yet, so open the app again to see the change.";
        draw();
      }
    };

    // ---- choosing
    /** What stands under the chosen way: it fills `box` and gives a function that reads the choice from it, or says what is missing. */
    type Read = () => SourceChoice | string;
    const simple = (how: string): Read => () => ({ how });
    const field = (box: HTMLElement, name: string, value: string) => {
      const input = make("input", "field");
      input.type = "text";
      input.value = value;
      input.setAttribute("aria-label", name);
      box.append(input);
      return input;
    };
    /** Runs `load` and then `fill`; a wait and a failure are said in the box. */
    const loading = async (box: HTMLElement, load: () => Promise<Row>, fill: (answer: Row) => void) => {
      box.replaceChildren(make("div", "sub", "Loading…"));
      try {
        const answer = await load();
        box.replaceChildren();
        fill(answer);
      } catch (err) {
        box.replaceChildren(line(`That could not be read. ${errorText(err)}`));
      }
    };
    const nameOf = (app: SourceApp, how: "column" | "label", c: SourceChoice | undefined, box: HTMLElement): Read => {
      const now = c?.how === how ? c : undefined;
      const tasks = app.ids.includes("teamboard.tasks.list.v1");
      const missing = how === "column" ? "Choose a column first." : "Choose a label first.";
      if (!tasks && !(how === "column" && app.ids.includes("teamboard.fields.list.v1"))) {
        const input = field(box, how === "column" ? "Name of the column" : "Name of the label", now?.name ?? "");
        return () => (input.value.trim() ? { how, name: input.value.trim() } : missing);
      }
      let picked: SourceChoice | null = now ?? null;
      void loading(box, () => (tasks ? ask("teamboard.tasks.list.v1", { limit: 500 }) : ask("teamboard.fields.list.v1", {})), (answer) => {
        const board = (answer.board ?? answer) as Row;
        const labels = new Map(rows(answer.tasks).flatMap((t) => (Array.isArray(t.labels) ? t.labels : [])).map((l) => [String(l).toLowerCase(), String(l)] as const));
        const options: SourceChoice[] = how === "column" ? rows(board.columns).map((x) => ({ how, id: String(x.id), name: String(x.name) })) : Array.from(labels.values()).sort((a, b) => a.localeCompare(b)).map((name) => ({ how, name }));
        if (options.length === 0) {
          box.append(make("div", "sub", how === "column" ? "The board has no columns." : "No task has a label yet."));
          return;
        }
        const select = make("select", "field");
        select.setAttribute("aria-label", how === "column" ? "Column" : "Label");
        select.append(...options.map((o) => make("option", "", o.name)));
        const at = options.findIndex((o) => (o.id && now?.id ? o.id === now.id : o.name === now?.name));
        select.selectedIndex = Math.max(0, at);
        picked = options[select.selectedIndex] ?? null;
        select.addEventListener("change", () => {
          picked = options[select.selectedIndex] ?? null;
        });
        box.append(select);
      });
      return () => picked ?? missing;
    };
    const notesOf = (c: SourceChoice | undefined, box: HTMLElement): Read => {
      const picked = new Set(c?.how === "picked" ? c.ids : []);
      const most = 50;
      void loading(box, () => ask("notes.list.v1", { limit: 2000 }), (answer) => {
        const notes = rows(answer.notes);
        if (notes.length === 0) {
          box.append(make("div", "sub", "You have no notes yet."));
          return;
        }
        const search = field(box, "Find a note", "");
        search.type = "search";
        search.placeholder = "Find a note";
        const list = make("div", "");
        list.setAttribute("role", "group");
        list.setAttribute("aria-label", "Notes");
        list.style.cssText = "max-height:240px;overflow:auto;margin-top:var(--sp-2)";
        const more = make("div", "sub");
        more.setAttribute("aria-live", "polite");
        const show = () => {
          const words = search.value.trim().toLowerCase();
          // The picked ones first, as they were when the list was drawn.
          const found = notes.filter((n) => String(n.title).toLowerCase().includes(words));
          const some = [...found.filter((n) => picked.has(String(n.id))), ...found.filter((n) => !picked.has(String(n.id)))].slice(0, most);
          list.replaceChildren(...some.map((n) => {
            const box2 = make("input", "");
            box2.type = "checkbox";
            box2.checked = picked.has(String(n.id));
            box2.addEventListener("change", () => {
              if (box2.checked) picked.add(String(n.id));
              else picked.delete(String(n.id));
            });
            return option(box2, String(n.title || "Untitled note"));
          }));
          more.textContent = found.length === 0 ? "No note has that in its title." : found.length > some.length ? `The first ${some.length} of ${found.length}. Type to find more.` : "";
        };
        search.addEventListener("input", show);
        box.append(list, more);
        show();
      });
      return () => (picked.size ? { how: "picked", ids: Array.from(picked) } : "Pick at least one note first.");
    };
    const folderOf = (app: SourceApp, c: SourceChoice | undefined, box: HTMLElement): Read => {
      let path = c?.how === "folder" ? (c.path ?? "") : "";
      if (!app.ids.includes("files.list.v1")) {
        const input = field(box, "Folder, from the workspace folder", path);
        input.placeholder = "Trip/Photos";
        return () => {
          const parts = input.value.trim().replace(/\\/g, "/").split("/").filter((p) => p && p !== ".");
          if (/^(?:\/|~|[a-z]:)/i.test(input.value.trim()) || parts.includes("..")) return "Type a folder inside the workspace folder, like Trip/Photos.";
          return parts.length ? { how: "folder", path: parts.join("/") } : "Type a folder first, like Trip/Photos.";
        };
      }
      const go = (to: string, moved: boolean) => {
        // A folder that is not there any more: from the workspace folder, so that another can be found.
        const look = () => ask("files.list.v1", { path: to });
        void loading(box, () => look().catch((err) => {
          if (!to) throw err;
          to = "";
          return look();
        }), (answer) => {
          path = to;
          const here = make("div", "", path ? path.split("/").join(" / ") : "Open a folder to choose it.");
          here.tabIndex = -1;
          here.style.overflowWrap = "anywhere";
          box.append(here);
          const list = make("div", "");
          list.style.cssText = "max-height:240px;overflow:auto";
          if (path) list.append(press("Up one folder", "", () => go(path.split("/").slice(0, -1).join("/"), true), true));
          const folders = rows(answer.entries).filter((e) => e.kind === "dir" && e.blocked !== true);
          for (const f of folders) {
            const b = press(String(f.name), "", () => go(String(f.path), true), true);
            b.style.cssText = "display:flex;justify-content:start;width:100%;white-space:normal;overflow-wrap:anywhere;text-align:start";
            list.append(b);
          }
          if (folders.length === 0) list.append(make("div", "sub", "No folders in here."));
          box.append(list);
          // The button that was pressed is gone: the reader is told where it is now.
          if (moved) here.focus();
        });
      };
      go(path, false);
      return () => (path ? { how: "folder", path } : "Open the folder you want first.");
    };
    const option = (input: HTMLInputElement, text: string) => {
      const label = make("label", "");
      label.style.cssText = "display:flex;align-items:center;gap:var(--sp-2);min-height:36px;cursor:pointer;overflow-wrap:anywhere";
      input.style.flex = "none";
      label.append(input, make("span", "", text));
      return label;
    };
    const editor = (app: SourceApp): HTMLElement => {
      const c = choices.get(app.ns);
      const group = `mb-reads-${++count}`;
      const set = make("fieldset", "");
      set.style.cssText = "flex:1 0 100%;min-width:0;margin:0;padding:0;border:0";
      const legend = make("legend", "sub", `What this app reads from ${app.name}`);
      legend.style.padding = "0";
      set.append(legend);
      const all: Way[] = [{ how: "all", label: every[app.ns] ?? "All of it" }, ...offered(app), { how: "off", label: `Don't use ${app.name}` }];
      let how = all.some((w) => w.how === c?.how) ? (c?.how ?? "all") : "all";
      let read: Read = simple(how);
      const under = make("div", "");
      under.style.cssText = "margin-inline-start:var(--sp-6)";
      const less = make("div", "sub");
      const wrong = make("div", "");
      const pick = (to: string, after: HTMLElement) => {
        how = to;
        wrong.replaceChildren();
        // A new box each time, so an answer that comes late for the way before goes nowhere.
        const box = make("div", "");
        read = simple(how);
        if (how === "word") {
          const input = field(box, "Word or #tag", c?.how === "word" ? (c.word ?? "") : "");
          read = () => (input.value.trim().replace(/^#/, "") ? { how: "word", word: input.value.trim() } : "Type a word or a #tag first.");
        }
        if (how === "picked") read = notesOf(c, box);
        if (how === "column" || how === "label") read = nameOf(app, how, c, box);
        if (how === "folder") read = folderOf(app, c, box);
        less.textContent = how === "all" || how === "off" ? "" : lost(app, how);
        under.replaceChildren(box, less);
        after.after(under);
      };
      for (const way of all) {
        const input = make("input", "");
        input.type = "radio";
        input.name = group;
        input.checked = way.how === how;
        const label = option(input, way.label);
        input.addEventListener("change", () => {
          if (input.checked) pick(way.how, label);
        });
        set.append(label);
        if (input.checked) pick(way.how, label);
        // On a board of the person's own every task is theirs, and seldom says so: the choice would leave none.
        else if (way.how === "mine" && app.ids.includes("teamboard.tasks.list.v1"))
          void ask("teamboard.tasks.list.v1", { limit: 1 }).then((a) => {
            if ((a.board as Row | undefined)?.workspace === null) label.remove();
          }, () => undefined);
      }
      const save = press("Save", "", () => {
        const next = read();
        if (typeof next === "string") {
          wrong.replaceChildren(line(next));
          return;
        }
        // Off remembers what there was, so that turning it on again shows no more than before.
        void keep(app, next.how === "off" && c && c.how !== "off" ? { how: "off", was: c } : next);
      });
      const bar = make("div", "toolbar");
      bar.style.marginTop = "var(--sp-2)";
      const close = () => {
        editing = "";
        problem = "";
        draw(app.ns);
      };
      bar.append(save, press("Cancel", "", close, true));
      set.append(wrong, bar);
      set.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          close();
        }
      });
      return set;
    };

    // ---- the panel
    /** `focus`: the app whose button gets the focus, because what had it is gone. */
    function draw(focus = "") {
      if (!panel) return;
      const open = panel.querySelector("details")?.open ?? false;
      const box = make("details", "panel");
      box.open = open || !!editing || !!focus;
      const head = make("summary", "");
      head.style.cursor = "pointer";
      head.append(make("strong", "", "From your other apps"), " ", make("span", "sub", cfg.apps.map((a) => `${a.name}${choices.get(a.ns)?.how === "off" ? " (off)" : ""}`).join(", ")));
      const list = make("ul", "list");
      list.style.marginTop = "var(--sp-2)";
      const buttons = new Map<string, HTMLButtonElement>();
      for (const app of cfg.apps) {
        const c = choices.get(app.ns);
        const row = make("li", "item");
        row.style.flexWrap = "wrap";
        const about = make("div", "grow");
        const state = make("div", "sub", says(app, c));
        state.style.overflowWrap = "anywhere";
        about.append(make("div", "", app.name), state);
        const less = c && c.how !== "all" && c.how !== "off" && !unread ? lost(app, c.how) : "";
        if (less) about.append(make("div", "sub", less));
        if (problem && editing === app.ns) about.append(line(problem));
        row.append(about);
        const off = c?.how === "off";
        if (editing === app.ns && !off && offered(app).length > 0) row.append(editor(app));
        else {
          const b = off
            ? press("Turn on", app.name, () => void keep(app, c?.was ?? { how: "all" }))
            : offered(app).length > 0
              ? press("Change", app.name, () => {
                  editing = app.ns;
                  problem = "";
                  draw();
                  panel?.querySelector<HTMLInputElement>("input:checked")?.focus();
                })
              : press("Turn off", app.name, () => void keep(app, { how: "off" }));
          buttons.set(app.ns, b);
          row.append(b);
        }
        list.append(row);
      }
      box.append(head, list);
      const told = make("p", "sub", done || "Mini keeps your choice for this app. The app loads again when you change it.");
      told.setAttribute("role", "status");
      box.append(told);
      panel.replaceChildren(box);
      buttons.get(focus)?.focus();
    }
    const place = () => {
      if (!panel || panel.isConnected || !doc.body) return;
      const jobs = doc.querySelector<HTMLElement>("[data-mini-jobs]");
      if (jobs) {
        jobs.style.paddingBottom = "var(--sp-3)";
        jobs.after(panel);
      } else doc.body.append(panel);
    };
    const mount = async () => {
      try {
        choices = await gate.load(host);
      } catch {
        unread = true;
      }
      if (panel || !doc.body || (!cfg.offer && !unread && !cfg.apps.some((a) => (choices.get(a.ns)?.how ?? "all") !== "all"))) return;
      panel = make("section", "page");
      panel.setAttribute("aria-label", "From your other apps");
      panel.setAttribute("data-mini-sources", "");
      panel.style.cssText = "width:100%;min-height:0;padding-top:0";
      place();
      // Loaded again because of a choice made a moment ago: the person finds the panel as they left it.
      const fresh = cfg.apps.find((a) => Date.now() - (choices.get(a.ns)?.at ?? 0) < 10_000);
      if (fresh) done = "Kept. The app now reads what you chose.";
      draw(fresh?.ns);
      // An app that draws its whole page anew takes the panel with it.
      const Observer = (win as unknown as { MutationObserver?: typeof MutationObserver }).MutationObserver;
      if (typeof Observer === "function") new Observer(place).observe(doc.body, { childList: true });
    };
    if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", () => void mount(), { once: true });
    else setTimeout(() => void mount(), 0);
    return {};
  });
}

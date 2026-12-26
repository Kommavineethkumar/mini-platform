// @vitest-environment happy-dom
// "Choose what it shows…" on a tile (docs/CONTRACT.md § 3.7): only where the widget has options; the choice is the tile's `input`, with
// Undo; the title says it, or is it for an option with `title`; nothing chosen yet and a chosen thing that is gone have their button.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { WidgetOption } from "@mini/types";
import { parseDecl } from "../src/client";
import type { Instance, WidgetData } from "../src/core/types";
import { modal } from "../src/ui/ctx";
import "../src/ui/ChoicesDialog";
import { audience } from "../src/ui/Redacted";
import { button, decl, key, labHost, mountLab, press, settle } from "./labKit";

const NOTE: WidgetOption = { id: "note", label: "Note", kind: "choice", choices: [{ value: "", label: "None yet" }], from: "notes.widget.notes.v1", title: true };
const BOARD: WidgetOption = { id: "project", label: "Board", kind: "choice", choices: [{ value: "", label: "This board" }], from: "teamboard.widget.boards.v1" };
const one: Instance = { id: "one", ref: { t: "app", app: "dev.mini.notes", widget: "one" }, size: "m" };
const due: Instance = { id: "due", ref: { t: "app", app: "dev.mini.teamboard", widget: "due-soon" }, size: "m" };
const root = document.createElement("div");
beforeEach(() => { document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); modal.value = null; audience.value = {}; });

/** Each widget answers for the settings it is asked with, as an app does. */
function host(over: Partial<Record<"notes" | "board", (i: Record<string, unknown>) => WidgetData>> = {}) {
  const h = labHost([decl("dev.mini.notes", "one", { title: "One note", action: "one", options: [NOTE] }), decl("dev.mini.teamboard", "due-soon", { title: "Due soon", action: "due", options: [BOARD] }), decl("dev.mini.focus", "today", { title: "Today", action: "today" })], {
    async widgetRead(app, _w, input) {
      const i = input ?? {};
      const note = over.notes ?? ((x) => (x.note === "goa" ? { kind: "list", title: "One note", chosen: { text: "Packing for Goa" }, items: [{ title: "Sun cream" }] } : { kind: "empty", title: "One note", empty: { text: "Choose a note, and it stays in view here." }, chosen: { ask: "note" } }));
      const board = over.board ?? ((x) => ({ kind: "list", title: "Due soon", items: [{ title: "Send it" }], ...(x.project ? { chosen: { text: "Website" } } : {}) }));
      return { status: "ok", updatedAt: Date.now(), data: app === "dev.mini.notes" ? note(i) : app === "dev.mini.teamboard" ? board(i) : { kind: "metric", title: "Today", value: 3 } };
    },
  });
  h.answers["notes.widget.notes.v1"] = { choices: [{ value: "goa", label: "Packing for Goa" }] };
  h.answers["teamboard.widget.boards.v1"] = { choices: [{ value: "web", label: "Website", hint: "3 open" }] };
  return h;
}
const heads = () => [...root.querySelectorAll('[role="listitem"]')].map((e) => e.getAttribute("aria-label")?.split(",")[0]);
const pick = async (label: string) => {
  await act(async () => { document.querySelector<HTMLElement>("button.mini-listbox")?.click(); });
  await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.querySelector(".t")?.textContent === label)?.click(); });
  await settle();
};

describe("a tile of a widget with options", () => {
  it("offers it in its menu, changes at once, says it in the title and takes it back", async () => {
    const { store } = await mountLab(root, { host: host(), items: [due, { id: "today", ref: { t: "app", app: "dev.mini.focus", widget: "today" }, size: "s" }] });
    // A widget with nothing to choose has a menu too (to share a spot), but not this row.
    await press("More for Today");
    expect(button("Choose what it shows…")).toBeUndefined();
    await key(document.activeElement ?? document.body, "Escape");
    await settle();
    await press("More for Due soon");
    await press("Choose what it shows…");
    await settle();
    await pick("Website");
    expect(store.doc.value?.items[0]?.input).toEqual({ project: "web" });
    expect(heads()).toEqual(["Due soon · Website", "Today"]);
    expect(store.toastText.value).toBe("Changed what Due soon shows.");
    await press("Done");
    await press("Undo");
    await settle();
    expect(store.doc.value?.items[0]?.input).toBeUndefined();
    expect(heads()[0]).toBe("Due soon");
  });

  it("with nothing chosen yet has the button, and what is chosen is its title", async () => {
    const { store } = await mountLab(root, { host: host(), items: [one] });
    await press("Choose a note");
    await settle();
    await pick("Packing for Goa");
    await press("Done");
    expect([heads(), store.doc.value?.items[0]?.input, button("Choose a note")]).toEqual([["Packing for Goa"], { note: "goa" }, undefined]);
  });

  it("a name the person gave the tile stays, and a choice that is gone is said", async () => {
    await mountLab(root, { host: host({ board: () => ({ kind: "list", title: "Due soon", items: [{ title: "Send it" }], chosen: { gone: "project" } }) }), items: [{ ...one, title: "Trip", input: { note: "goa" } }, { ...due, input: { project: "old" } }] });
    expect(heads()).toEqual(["Trip", "Due soon"]);
    expect(root.textContent).toContain("That board is not here. Showing: This board.");
    expect(button("Choose")).toBeTruthy();
  });

  it("shows no choice and offers no sheet while Presenting", async () => {
    await mountLab(root, { host: host(), items: [{ ...one, input: { note: "goa" } }] });
    expect(heads()).toEqual(["Packing for Goa"]);
    await act(async () => { modal.value = { t: "choices", id: "one" }; });
    await settle();
    expect(document.querySelector("[data-widget-option]")).not.toBeNull();
    const { mini } = await import("@mini/sdk");
    const was = mini.redactWidget;
    mini.redactWidget = ((d: unknown, p: string, s: string) => ({ ...was.call(mini, d, p as never, s as never), level: "redacted", interactive: false, data: { kind: "list", items: [] } })) as never;
    try {
      await act(async () => { audience.value = { presenting: true }; });
      await settle();
      expect([root.innerHTML.includes("Packing for Goa"), modal.value, button(/^More for/)]).toEqual([false, null, undefined]);
    } finally { mini.redactWidget = was; }
  });
});

describe("the options in the list of widgets", () => {
  const w = { appId: "a.b", appName: "B", id: "x", title: "X", action: "x.v1", sizes: ["m"] };
  it("are kept when they are as the contract says, and else not offered", () => {
    expect(parseDecl({ ...w, options: [NOTE] })?.options).toEqual([NOTE]);
    expect([parseDecl(w)?.options, parseDecl({ ...w, options: [] })?.options, parseDecl({ ...w, options: [{ id: "n", label: "N", kind: "date" }] })?.options]).toEqual([undefined, undefined, undefined]);
  });
});

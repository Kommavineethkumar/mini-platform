// @vitest-environment happy-dom
// Tide (command.html#tide): "source is colour plus a word". With the lab on, a notice an app raised says "From <app>" with a
// dot in the app's hue (the hue Glide gives its cards); Mini's own notices say nothing more; a notice cut down for someone
// else's eyes carries no mark; an app whose name reads as Mini is named by its id. With the lab off toasts are as before.
// The mark only shows: the toast's actions, timing and the tray's rows are otherwise unchanged.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render, type VNode } from "preact";
import { act } from "preact/test-utils";

const stack = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));
vi.mock("@mini/kit", async (importOriginal) => {
  const kit = await importOriginal<typeof import("@mini/kit")>();
  return { ...kit, ToastStack: (p: Record<string, unknown>) => { stack.props.push(p); return null; } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

import { labGlance, labTide, labTideLine } from "../state/labSignals";
import { apps, clearTide, toast, toastTimedOut, toasts } from "../state/store";
import { setGlanceAudience } from "../state/glanceSafeStore";
import { appHue } from "../state/glide";
import { Toasts } from "./Overlays";
import { TideLine } from "./TideLine";
import { noticeSourceMark, sourceSub } from "./tideSource";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

interface Item { id: string | number; text: string; sub?: VNode; duration?: number; actions?: { label: string }[] }
let root: HTMLElement;
let out: HTMLElement;
const items = () => must(stack.props.at(-1), "toast stack props").items as Item[];
const item = (id: number) => must(items().find((t) => t.id === id), `toast ${id}`);
const draw = () => act(() => { render(h(Toasts, {}), root); });
const shown = (v: VNode): HTMLElement => { act(() => { render(v, out); }); return out; };
const nameOf = (names: Record<string, string>) => (id: string) => names[id];

const setApps = (list: { id: string; name: string }[]) => {
  apps.value = list.map((a) => ({ id: a.id, manifest: { name: a.name, views: [] } })) as unknown as typeof apps.value;
};

beforeEach(() => {
  stack.props = [];
  toasts.value = [];
  setApps([{ id: "dev.mini.notes", name: "Notes" }, { id: "com.example.mini", name: "Mini" }]);
  root = document.createElement("div");
  out = document.createElement("div");
  document.body.append(root, out);
});
afterEach(() => {
  act(() => { render(null, root); render(null, out); });
  root.remove(); out.remove();
  labTide.value = false;
  labTideLine.value = false;
  setGlanceAudience("you");
  labGlance.value = false;
  toasts.value = [];
  clearTide();
  apps.value = [];
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("the mark", () => {
  it("names the app that raised a notice, by the name it gave or its installed name, in that app's hue", () => {
    expect(noticeSourceMark({ from: "Notes", source: { app: "dev.mini.notes" } }, nameOf({}))).toEqual({ name: "Notes", hue: appHue("dev.mini.notes") });
    expect(noticeSourceMark({ source: { app: "dev.mini.notes" } }, nameOf({ "dev.mini.notes": "Notes" }))).toEqual({ name: "Notes", hue: appHue("dev.mini.notes") });
    // An app not installed any more is named by its id.
    expect(noticeSourceMark({ source: { app: "dev.mini.gone" } }, nameOf({}))?.name).toBe("dev.mini.gone");
  });

  it("is none for Mini's own notices", () => {
    expect(noticeSourceMark({}, nameOf({}))).toBeUndefined();
    expect(noticeSourceMark({ source: { app: "core" } }, nameOf({}))).toBeUndefined();
  });

  it("names an app whose name reads as Mini by its id, so its notice can't pass for Mini's own", () => {
    for (const name of ["Mini", " MINI ", "Mini.", "m-i-n-i"]) {
      expect(noticeSourceMark({ from: name, source: { app: "com.example.mini" } }, nameOf({}))?.name).toBe("com.example.mini");
    }
    expect(noticeSourceMark({ from: "Mini Notes", source: { app: "com.example.mini" } }, nameOf({}))?.name).toBe("Mini Notes");
  });

  it("is the same element for the same notice while its mark is the same, so the stack doesn't measure again", () => {
    const n = {};
    const a = sourceSub(n, { name: "Notes", hue: 10 });
    expect(sourceSub(n, { name: "Notes", hue: 10 })).toBe(a);
    expect(sourceSub(n, { name: "Notes 2", hue: 10 })).not.toBe(a);
    expect(sourceSub(n, undefined)).toBeUndefined();
  });
});

describe("in the toast, under Tide", () => {
  it("an app's notice says where it came from, with a dot in its hue that a screen reader skips", () => {
    labTide.value = true;
    const id = toast("Note moved to Trash", { from: "Notes", source: { app: "dev.mini.notes", item: "p1" }, action: "Undo", onAction: () => undefined });
    draw();
    const el = shown(must(item(id).sub, "sub"));
    const mark = must(el.querySelector<HTMLElement>("[data-tide-src]"), "mark");
    expect(mark.textContent).toBe("From Notes");
    expect(mark.style.getPropertyValue("--src-hue")).toBe(String(appHue("dev.mini.notes")));
    expect(must(mark.querySelector(".tide-src-dot"), "dot").getAttribute("aria-hidden")).toBe("true");
    // Nothing else about the toast changes.
    expect(item(id).text).toBe("Note moved to Trash");
    expect(item(id).actions?.map((a) => a.label)).toEqual(["Undo"]);
    expect(item(id).duration).toBe(7000);
  });

  it("a notice the host raised for an app (no name given) takes the installed app's name", () => {
    labTide.value = true;
    const id = toast("Exported 3 notes", { source: { app: "dev.mini.notes" } });
    draw();
    expect(shown(must(item(id).sub, "sub")).textContent).toBe("From Notes");
  });

  it("Mini's own notices carry no mark", () => {
    labTide.value = true;
    const id = toast("Saved");
    draw();
    expect(item(id).sub).toBeUndefined();
  });

  it("keeps the same element across draws", () => {
    labTide.value = true;
    const id = toast("Done", { source: { app: "dev.mini.notes" } });
    draw();
    const first = item(id).sub;
    draw();
    expect(item(id).sub).toBe(first);
  });

  it("carries no mark while someone else may be looking: the notice already names only the app", () => {
    labTide.value = true;
    labGlance.value = true;
    setGlanceAudience("beside");
    const id = toast("Draft for Sam: we can't make Friday", { from: "Notes", source: { app: "dev.mini.notes" } });
    draw();
    expect(item(id).text).toBe("Notes sent a notice");
    expect(item(id).sub).toBeUndefined();
  });

  it("with Tide off, toasts are as before", () => {
    labTide.value = false;
    const id = toast("Note moved to Trash", { from: "Notes", source: { app: "dev.mini.notes" } });
    draw();
    expect(item(id).sub).toBeUndefined();
  });
});

describe("in the missed notices tray", () => {
  it("the row's line keeps its words and adds the app's dot beside From", () => {
    vi.useFakeTimers();
    labTide.value = true;
    labTideLine.value = true;
    let focused = true;
    vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
    act(() => { focused = false; window.dispatchEvent(new Event("blur")); });
    const a = toast("Note moved to Trash", { from: "Notes", source: { app: "dev.mini.notes" } });
    act(() => { toastTimedOut(a); });
    const b = toast("Saved");
    act(() => { toastTimedOut(b); });
    act(() => { render(h(TideLine, {}), root); });
    act(() => { must(root.querySelector<HTMLButtonElement>("button.tide-count"), "count").click(); });
    const rows = [...root.querySelectorAll<HTMLElement>(".tide-item")];
    const app = must(rows.find((r) => r.querySelector(".tide-text")?.textContent === "Note moved to Trash"), "app row");
    const own = must(rows.find((r) => r.querySelector(".tide-text")?.textContent === "Saved"), "own row");
    const when = must(app.querySelector<HTMLElement>(".tide-when"), "when");
    expect(when.textContent).toMatch(/ · From Notes$/);
    const dot = must(when.querySelector<HTMLElement>(".tide-src-dot"), "dot");
    expect(dot.style.getPropertyValue("--src-hue")).toBe(String(appHue("dev.mini.notes")));
    expect(dot.getAttribute("aria-hidden")).toBe("true");
    expect(own.querySelector(".tide-src-dot")).toBeNull();
    expect(own.querySelector(".tide-when")?.textContent).not.toMatch(/From/);
  });
});

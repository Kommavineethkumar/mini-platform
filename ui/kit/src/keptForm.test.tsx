// @vitest-environment happy-dom
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type FormHost, formIn, KEEP_FORM_MS, keptLines, LeftForm, TypedBack, useKeptForm } from "./keptForm";

let saved: Map<string, unknown>, root: HTMLElement;
const host: FormHost = { context: { workspace: "w1" }, kv: {
  get: async (k) => structuredClone(saved.get(k)), set: async (k, v, ws) => { expect(ws).toBe("w1"); saved.set(k, structuredClone(v)); }, delete: async (k) => { saved.delete(k); }, list: async (p) => [...saved.keys()].filter((k) => k.startsWith(p)),
} };
function Form({ form = "add", start = "", place: had = "Attic" }: { form?: string; start?: string; place?: string }) {
  const [name, setName] = useState(start), [place, setPlace] = useState(had);
  const kept = useKeptForm(host, form, name, { name, place }, (v) => { setName(v.name); setPlace(v.place); }, { name: "" });
  return <form><TypedBack kept={kept} /><input value={name} onInput={(e) => setName(e.currentTarget.value)} /><output>{place}</output></form>;
}
const settle = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const show = async (what: Parameters<typeof render>[0]) => { await act(async () => { render(what, root); }); await settle(); };
const input = () => root.querySelector("input") as HTMLInputElement;
const type = async (v: string) => { await act(async () => { input().value = v; input().dispatchEvent(new Event("input", { bubbles: true })); }); };
/** Mini is gone at once: nothing on the page gets to tidy up. */
const crash = () => { root = document.body.appendChild(document.createElement("div")); };
const press = async (name: string) => { await act(async () => { [...root.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name)?.click(); }); await settle(); };

beforeEach(() => { vi.useFakeTimers(); saved = new Map(); root = document.body.appendChild(document.createElement("div")); });
afterEach(() => { vi.useRealTimers(); document.body.replaceChildren(); });

describe("useKeptForm", () => {
  it("has the words back in the same form after a sudden close, and only what was changed", async () => {
    await show(<Form />); await type("Clean the oven"); await settle(KEEP_FORM_MS);
    crash(); await show(<Form form="edit:1" />);
    expect(input().value).toBe("");
    crash(); await show(<Form place="Cellar" />);
    expect(input().value).toBe("Clean the oven");
    expect(root.textContent).toContain("What you typed is back.");
    expect(root.querySelector("output")?.textContent).toBe("Cellar"); // changed elsewhere since, and never touched here
    await press("Start over");
    expect(input().value).toBe("");
    expect(saved.size).toBe(0);
  });
  it("keeps nothing once the form was closed by choice, also while a write waits", async () => {
    await show(<Form />); await type("Clean"); await settle(KEEP_FORM_MS); await type("Clean the oven");
    await show(null); await settle(KEEP_FORM_MS);
    expect(saved.size).toBe(0);
  });
  it("keeps a day that was filled in beside the words, but never on its own", async () => {
    const Dated = ({ today }: { today: string }) => {
      const [name, setName] = useState(""), [since, setSince] = useState(today);
      useKeptForm(host, "lend:1", name, { name, since }, (v) => { setName(v.name); setSince(v.since); }, {}, ["since"]);
      return <form><input value={name} onInput={(e) => setName(e.currentTarget.value)} /><output>{since}</output></form>;
    };
    await show(<Dated today="2026-12-25" />); await settle(KEEP_FORM_MS);
    expect(saved.size).toBe(0);
    await type("Ravi"); await settle(KEEP_FORM_MS);
    crash(); await show(<Dated today="2027-01-08" />);
    expect([input().value, root.querySelector("output")?.textContent]).toEqual(["Ravi", "2026-12-25"]);
  });
  it("leaves a form alone that was opened with other words in it", async () => {
    await show(<Form />); await type("Old words"); await settle(KEEP_FORM_MS);
    crash(); await show(<Form start="New words" />);
    expect(input().value).toBe("New words");
    expect(root.textContent).not.toContain("is back");
  });
});

describe("LeftForm", () => {
  const Line = ({ on = () => {}, busy = false }: { on?: (id?: string) => void; busy?: boolean }) => <LeftForm host={host} what="a chore" busy={busy} nameOf={(id) => (id === "1" ? "Oven" : undefined)} onGoOn={on} />;
  it("says what was being added, and is quiet from then on after Not now", async () => {
    await show(<Form />); await type("Clean the oven"); await settle(KEEP_FORM_MS);
    const on = vi.fn();
    crash(); await show(<Line on={on} />);
    expect(root.textContent).toContain("You were adding “Clean the oven”");
    await press("Go on");
    expect(on).toHaveBeenCalledOnce();
    expect(root.textContent).toBe("");
    crash(); await show(<Line />); await press("Not now");
    expect(root.textContent).toBe("");
    crash(); await show(<Line />);
    expect(root.textContent).toBe("");
    crash(); await show(<Form />);
    expect(input().value).toBe("Clean the oven");
  });
  it("names what was being changed, and forgets a form about something that is gone", async () => {
    await show(<Form form="edit:2" />); await type("Gone"); await settle(KEEP_FORM_MS);
    crash(); await show(<Form form="edit:1" />); await type("Oven door"); await settle(KEEP_FORM_MS);
    crash(); await show(<Line />);
    expect(root.textContent).toContain("You were changing “Oven”");
    expect([...saved.keys()]).toEqual(["typed.form.edit:1"]);
  });
  it("tells a shared list's forms from the person's own", async () => {
    await show(<Form form={formIn("add", "p1")} />); await type("Wash the van"); await settle(KEEP_FORM_MS);
    crash(); await show(<Line />);
    expect(root.textContent).toBe("");
    crash(); await show(<LeftForm host={host} what="a chore" list="p2" busy={false} nameOf={() => undefined} onGoOn={() => {}} />);
    expect(root.textContent).toBe("");
    crash(); await show(<LeftForm host={host} what="a chore" list="p1" busy={false} nameOf={() => undefined} onGoOn={() => {}} />);
    expect(root.textContent).toContain("You were adding “Wash the van”");
  });
  it("brings up other forms in the app's own words, and leaves alone what it does not know", async () => {
    const lines = keptLines(host);
    lines.keep("note 7", "Likes rye"); lines.keep("note 8", "Moved"); lines.keep("odd", "x"); await settle(KEEP_FORM_MS);
    const on = vi.fn();
    await show(<LeftForm host={host} what="someone" busy={false} nameOf={() => undefined} onGoOn={() => {}} other={(f) => (f === "note 7" ? { title: "You were writing about Maya", goOn: on } : f === "note 8" ? "gone" : null)} />);
    expect(root.textContent).toContain("You were writing about Maya");
    await press("Go on");
    expect(on).toHaveBeenCalledOnce();
    expect([...(await lines.read((f) => f !== "odd"))]).toEqual([["note 7", "Likes rye"]]);
    lines.keep("note 7", ""); await settle();
    expect([...saved.keys()]).toEqual(["typed.form.odd"]);
  });
});

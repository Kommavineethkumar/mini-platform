// @vitest-environment node
// Removing a record of a made app that others hang on (core/app/removeRecord.ts): what Mini says before it goes, what a yes does, and the
// way back. The page runs as it is installed, with the `editor` block and with the parts a ready-made app gives.
import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { blocksFor } from "../src/core/app/kit";
import { readTables } from "../src/core/app/records";
import { appBootSource } from "../src/core/app/runtime";
import { surfacesOf } from "../src/core/app/surfaces";

const TABLES = {
  clients: { one: "client", title: "name", fields: { name: "text!", sentBy: "link: clients" }, labels: { sentBy: "sent by" } },
  jobs: { one: "job", title: "what", fields: { what: "text!", client: "link: clients" } },
  visits: { one: "visit", title: "day", fields: { day: "text!", client: "link!: clients" } },
  photos: { one: "photo", title: "name", fields: { name: "text!", visit: "link!: visits" } },
  notes: { one: "note", title: "text", fields: { text: "text!", client: "link!: clients" }, partOf: "client" },
};
const SCRIPT = `for (const t of ${JSON.stringify(Object.keys(TABLES))}) mini.table(t);`;
const page = (lang = "en") => `<!doctype html><html lang="${lang}"><head><title>Clients</title></head><body><main></main><script type="application/json" data-mini-tables>${JSON.stringify(TABLES)}</script><script>${SCRIPT}</script></body></html>`;
const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));
let clock = 1;
const rec = (id: string, fields: object) => ({ id, createdAt: clock, updatedAt: clock++, ...fields });
const SEED = {
  "tb:clients:c1": rec("c1", { name: "Birch Dental" }),
  "tb:clients:c2": rec("c2", { name: "Alder Cycles", sentBy: "c1" }),
  "tb:clients:c3": rec("c3", { name: "Quiet Cove" }),
  "tb:jobs:j1": rec("j1", { what: "New sign", client: "c1" }),
  "tb:jobs:j2": rec("j2", { what: "Menu board", client: "c1" }),
  "tb:jobs:j3": rec("j3", { what: "Window", client: "c2" }),
};
const HELD = { ...SEED, "tb:visits:v1": rec("v1", { day: "Monday", client: "c1" }), "tb:photos:p1": rec("p1", { name: "Front", visit: "v1" }) };
const PARTS = [["visits", "client"], ["photos", "visit"]];

async function open(seed: Record<string, unknown>, host: Record<string, unknown> = {}, html = page()) {
  const win = new Window() as any;
  Object.defineProperty(win, "parent", { value: { postMessage: () => undefined } });
  let root: any = null;
  const attach = win.Element.prototype.attachShadow;
  win.Element.prototype.attachShadow = function (this: unknown, init: any) { root = attach.call(this, init); return root; };
  win.document.body.innerHTML = `<script type="application/json" data-mini-tables>${JSON.stringify(TABLES)}</script>`;
  new Function("window", "document", appBootSource(surfacesOf(html), html))(win, win.document);
  const kv = new Map(Object.entries(seed));
  const watchers: Array<(keys: string[] | null) => void> = [];
  win.__mb.kv({
    watch: (fn: any) => void watchers.push(fn),
    cap: async (_c: string, op: string, args: any) => {
      if (op === "getPrefix") return { entries: [...kv].filter(([k]) => k.startsWith(args.prefix)).map(([key, value]) => ({ key, value })) };
      if (op === "getMany") return { values: Object.fromEntries(args.keys.map((k: string) => [k, kv.get(k)])) };
      if (op === "setMany") for (const [k, v] of Object.entries(args.entries)) kv.set(k, v);
      return { ok: true };
    },
    ...host,
  });
  const box: any = {};
  await win.__mb.start(new Function("box", "document", "localStorage", "sessionStorage", "mini", `${blocksFor("editor();")}\n${SCRIPT}\nbox.mini = mini; box.editor = editor;`).bind(null, box, win.document) as never);
  await settle();
  const mini = box.mini;
  const asked = () => (win.document.querySelector("mini-record") ? root.querySelector("dialog") : null);
  const press = (name: string, from: any = asked()) => {
    const b = [...from.querySelectorAll("button")].find((x: any) => x.textContent === name || x.getAttribute("aria-label") === name) as any;
    if (!b) throw new Error(`no button ${name} in ${from.textContent}`);
    b.click();
  };
  const names = (t: string) => mini.table(t).all().map((r: any) => r.name ?? r.what ?? r.day).sort();
  let undo: (() => void) | null = null;
  return {
    win, mini, kv, asked, press, names, editor: box.editor,
    says: () => String(asked()?.textContent ?? ""),
    remove: (t: string, id: string, parts?: unknown) => mini.removeRecord(t, id, (back: () => void) => { undo = back; }, parts),
    gone: () => undo !== null,
    undo: () => { undo?.(); undo = null; },
    write: (key: string, value: unknown) => { kv.set(key, value); for (const w of watchers) w([key]); },
  };
}

describe("removing a record", () => {
  it("is done at once when nothing hangs on it", async () => {
    const p = await open(SEED);
    p.remove("clients", "c3");
    expect(p.asked()).toBeNull();
    expect(p.names("clients")).toEqual(["Alder Cycles", "Birch Dental"]);
    p.undo();
    expect(p.names("clients")).toContain("Quiet Cove");
  });

  it("says what stays without it, keeps everything on a no, and empties the links on a yes", async () => {
    const p = await open(SEED);
    p.remove("clients", "c1");
    expect(p.says()).toContain("Remove Birch Dental?");
    expect(p.says()).toContain("2 jobsStay, with “Client” empty.");
    expect(p.says()).toContain("1 clientStay, with “Sent by” empty.");
    expect(p.says()).toContain("Menu board");
    expect(p.says()).not.toContain("Window");
    p.press("Keep it");
    expect(p.asked()).toBeNull();
    expect(p.gone()).toBe(false);
    expect(p.mini.table("jobs").get("j1").client).toBe("c1");

    p.remove("clients", "c1");
    p.press("Remove");
    expect(p.asked()).toBeNull();
    expect(p.mini.table("clients").get("c1")).toBeNull();
    expect([p.mini.table("jobs").get("j1").client, p.mini.table("jobs").get("j3").client, p.mini.table("clients").get("c2").sentBy]).toEqual([null, "c2", null]);
    p.undo();
    expect(p.mini.table("clients").get("c1").name).toBe("Birch Dental");
    expect([p.mini.table("jobs").get("j1").client, p.mini.table("clients").get("c2").sentBy]).toEqual(["c1", "c1"]);
  });

  it("leaves alone on Undo what somebody changed since", async () => {
    const p = await open(SEED);
    p.remove("clients", "c1");
    p.press("Remove");
    p.mini.table("jobs").update("j1", { client: "c3" });
    p.undo();
    expect([p.mini.table("jobs").get("j1").client, p.mini.table("jobs").get("j2").client]).toEqual(["c3", "c1"]);
  });

  it("cannot be done while another record must have it, and leads there and back", async () => {
    const p = await open(HELD);
    p.remove("clients", "c1");
    expect(p.says()).toContain("Birch Dental can’t be removed yet");
    expect(p.says()).toContain("1 visitThey need it. Move or remove them first.");
    expect(() => p.press("Remove")).toThrow();
    p.press("Monday");
    expect(p.says()).toContain("Visit");
    p.press("Back");
    expect(p.says()).toContain("can’t be removed yet");
    // Moved meanwhile: now it is asked.
    p.mini.table("visits").update("v1", { client: "c2" });
    await settle();
    expect(p.says()).toContain("Remove Birch Dental?");
    p.press("Remove");
    expect(p.mini.table("clients").get("c1")).toBeNull();
  });

  it("cannot be done while an archived one must have it", async () => {
    const p = await open(HELD);
    p.mini.table("visits").archive("v1");
    p.remove("clients", "c1");
    expect(p.says()).toContain("Birch Dental can’t be removed yet");
  });

  it("takes along what the app says belongs to it, and what belongs to that", async () => {
    const p = await open(HELD);
    p.remove("clients", "c1", PARTS);
    expect(p.says()).toContain("1 visitRemoved with it.");
    expect(p.says()).toContain("1 photoRemoved with it.");
    expect(p.says()).toContain("2 jobsStay");
    p.press("Remove all 3");
    expect([p.names("visits"), p.names("photos"), p.names("jobs").length]).toEqual([[], [], 3]);
    p.undo();
    expect([p.names("visits"), p.names("photos"), p.mini.table("jobs").get("j2").client]).toEqual([["Monday"], ["Front"], "c1"]);
  });

  it("says first what a teammate added while the question was open", async () => {
    const p = await open(SEED);
    p.remove("clients", "c1");
    p.write("tb:visits:v9", rec("v9", { day: "Friday", client: "c1" }));
    await settle();
    expect(p.says()).toContain("can’t be removed yet");
    expect(p.gone()).toBe(false);
  });

  it("goes away when somebody else removed it", async () => {
    const p = await open(SEED);
    p.remove("clients", "c1");
    p.mini.table("clients").remove("c1");
    await settle();
    expect(p.asked()).toBeNull();
    expect(p.gone()).toBe(false);
  });

  it("leaves what this person may not change, and says so", async () => {
    const p = await open(SEED, { share: async (own: object) => ({ ...own, may: (_what: string, t: string, id?: string) => !(t === "jobs" && id === "j2") }) });
    p.remove("clients", "c1");
    expect(p.says()).toContain("1 jobStay as they are, and still name it.");
    p.press("Remove");
    expect([p.mini.table("jobs").get("j1").client, p.mini.table("jobs").get("j2").client]).toEqual([null, "c1"]);
  });

  it("asks nothing of a person who may not remove it: the shared records refuse it and say why", async () => {
    const p = await open(SEED, { share: async (own: object) => ({ ...own, may: () => false }) });
    p.remove("clients", "c1");
    expect(p.asked()).toBeNull();
    expect(p.gone()).toBe(false);
    expect(p.mini.table("jobs").get("j1").client).toBe("c1");
  });

  it("says that its comments go out of sight and its task on the Board stays", async () => {
    const p = await open(SEED, { share: async (own: object) => ({ ...own, comments: () => ({ count: 3, open: () => undefined }), links: () => ({ task: { id: "t", column: "Doing" }, approval: null }) }) });
    p.remove("clients", "c3");
    expect(p.says()).toContain("Its 3 comments go out of sight with it.");
    expect(p.says()).toContain("Its task on the Board stays.");
    p.press("Remove");
    expect(p.names("clients")).not.toContain("Quiet Cove");
  });

  it("asks in the app's language", async () => {
    const p = await open(SEED, {}, page("de"));
    p.remove("clients", "c1");
    expect(p.says()).toContain("Birch Dental entfernen?");
    expect(p.says()).toContain("Du kannst es gleich danach rückgängig machen.");
  });

  it("keeps the form of the editor open until it is answered", async () => {
    const p = await open(HELD);
    p.editor("clients", { id: "c1" });
    const form = () => p.win.document.querySelector("dialog[data-mini-editor]");
    p.press("Remove", form());
    expect(p.says()).toContain("can’t be removed yet");
    p.press("Close", p.asked().querySelector("footer"));
    expect(form().open).toBe(true);
    p.mini.table("visits").remove("v1");
    p.press("Remove", form());
    p.press("Remove");
    expect(p.mini.table("clients").get("c1")).toBeNull();
    expect(form()?.open ?? false).toBe(false);
  });

  it("asks over the page in a wide window, and leaves the form that stands beside it", async () => {
    const p = await open(HELD);
    p.win.happyDOM.setViewport({ width: 1600, height: 900 });
    p.editor("clients", { id: "c2" });
    const form = () => p.win.document.querySelector("dialog[data-mini-editor]");
    expect(form().hasAttribute("data-mini-beside")).toBe(true);
    p.press("Remove", form());
    expect(p.says()).toContain("Remove Alder Cycles?");
    expect(p.asked().hasAttribute("data-mini-beside")).toBe(false);
    expect(form().open && form().hasAttribute("data-mini-beside")).toBe(true);
    p.press("Keep it");
    expect(form().open).toBe(true);
    p.press("Remove", form());
    p.press("Remove");
    expect(p.mini.table("clients").get("c2")).toBeNull();
    expect(form()?.open ?? false).toBe(false);
  });

  it("takes along what its table calls a part, and brings it back", async () => {
    const p = await open({ ...SEED, "tb:notes:n1": rec("n1", { text: "Called", client: "c3" }) });
    p.remove("clients", "c3");
    expect(p.says()).toContain("Removed with it.");
    p.press("Remove all 2");
    expect([p.mini.table("clients").get("c3"), p.mini.table("notes").all()]).toEqual([null, []]);
    p.undo();
    expect(p.mini.table("notes").get("n1")).toMatchObject({ text: "Called", client: "c3" });
  });

  it("asks for a link when a table says what it is part of", () => {
    const html = page().replace('"partOf":"client"', '"partOf":"owner"');
    expect(readTables(html).problems.join()).toContain('"partOf" of the table "notes"');
    expect(readTables(page()).tables.find((t) => t.name === "notes")?.partOf).toBe("client");
  });
});

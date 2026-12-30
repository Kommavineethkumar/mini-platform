import { checkWidgetData } from "@mini/sdk";
import { parseKeptList } from "@mini/sdk/kept";
import { createTestHost } from "@mini/sdk/testing";
import type { WidgetData } from "@mini/types";
import { checkActionPreview } from "@mini/types/actionPreview";
import { checkLauncherScreen, launcherActionAllowed, launcherCommandsOf, type LauncherAction, type LauncherItem } from "@mini/types/launcher";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { addDays } from "../src/days";
import type { Cover, Photo } from "../src/photos";
import worker, { type Actions, type Undo } from "../src/worker";
import { misfit, type Schema } from "./schema";

const NOW = new Date(2026, 11, 24, 10, 0), TODAY = "2026-12-24";
let host: ReturnType<typeof createTestHost>, restore: () => void;
let muted = false;
/** The reminder's entry in Mini's schedule. */
let entry: { id: string; enabled: boolean; tzOffsetMinutes: number; spec: { at: string } } | null = null;
const schedule = (op: string, a: { daily: string; tzOffsetMinutes: number }) => {
  if (op === "list") return { schedules: entry ? [entry] : [] };
  entry = op === "remove" ? null : { id: "morning", enabled: true, tzOffsetMinutes: a.tzOffsetMinutes, spec: { at: a.daily } };
  return {};
};
const notify = () => { if (muted) throw new Error("not now"); return {}; };
beforeEach(() => { muted = false; entry = null; host = createTestHost({ manifest, now: NOW, kv: { money: { v: 1, currency: "EUR" } }, caps: { notify, schedule } }); restore = host.clock.install(); });
afterEach(() => restore());

/** Runs an action as the host does and holds its answer to the manifest. No answer may hold a picture. */
async function run<K extends keyof Actions>(action: K, input: Actions[K]["input"]): Promise<Actions[K]["output"]> {
  const out = await host.run<Actions[K]["output"]>(worker, action, input);
  const schema = manifest.actions.find((a) => a.id === action)?.output;
  if (!action.includes("widget") && !action.includes("launcher")) expect(misfit(out, (schema ?? {}) as Schema), action).toBeNull();
  expect(JSON.stringify(out)).not.toContain("data:image");
  return out;
}
const undo = (u: Undo | undefined) => host.run(worker, u?.action ?? "", u?.input);
const add = async (name: string, x: Partial<Actions["belongings.add.v1"]["input"]> = {}) => (await run("belongings.add.v1", { name, ...x })).thing;
const list = () => run("belongings.list.v1", {});
const names = async () => (await list()).things.map((t) => t.name);
const get = async (id: string) => (await run("belongings.get.v1", { id })).thing;
const keys = (prefix: string) => [...host.kv.keys()].filter((k) => k.startsWith(prefix));
const picture = (mark: string) => ({ photo: `data:image/jpeg;base64,/9j/${mark}`, thumb: `data:image/jpeg;base64,/9j/${mark}s` });
const addPhoto = (id: string, mark: string) => run("belongings.photo.add.v1", { id, ...picture(mark) });
const cover = (id: string) => (host.kv.get(`cover:${id}`) as Cover | undefined)?.url.slice(-2);

describe("the manifest", () => {
  it("describes exactly the actions the worker has, with previews that hold", () => {
    expect(manifest.actions.filter((a) => a.handler === "worker").map((a) => a.id).sort()).toEqual(Object.keys(worker).sort());
    for (const a of manifest.actions) {
      if (a.sideEffect === "none") continue;
      expect(checkActionPreview((a as { preview?: unknown }).preview, a.input), a.id).toMatchObject({ ok: true });
    }
    expect(launcherCommandsOf(manifest).map((c) => c.id)).toEqual(["find", "add"]);
  });
});

describe("writing down and changing", () => {
  it("adds with a name alone, or with everything, and takes it back", async () => {
    await add("Ring");
    const r = await run("belongings.add.v1", { name: "Washing machine", place: "Kitchen", maker: "Bosch", model: "WAN", serial: "FD 1", bought: "2026-03-10", from: "Currys", price: 449.5, returnDays: 30, warrantyMonths: 24, notes: "x" });
    expect(r.thing).toMatchObject({ line: "Warranty until Mar 2028 · Kitchen", price: 449.5, returnUntil: "2026-04-09", warrantyUntil: "2028-03-10", underWarranty: true, canReturn: false, photos: 0 });
    expect(await list()).toMatchObject({ summary: "2 things", currency: "EUR", decided: true, places: ["Kitchen"], deleted: 0, counts: { have: 2, warranty: 1 } });
    await undo(r.undo);
    expect(await names()).toEqual(["Ring"]);
  });
  it("refuses with a sentence", async () => {
    await expect(host.run(worker, "belongings.add.v1", {})).rejects.toThrow("Give it a name");
    await expect(host.run(worker, "belongings.add.v1", undefined)).rejects.toThrow("Give it a name");
    await expect(add("Laptop", { warrantyMonths: 24 })).rejects.toThrow("Say when it was bought");
    await expect(run("belongings.update.v1", { id: "nope", name: "x" })).rejects.toThrow("not in the list any more");
    expect(keys("thing:")).toEqual([]);
  });
  it("changes only what is given, and changes it back exactly", async () => {
    const { id } = await add("Laptop", { place: "Study", bought: "2025-01-10", price: 100, warrantyMonths: 24, returnUntil: "2025-02-01", serial: "A" });
    const before = host.kv.get(`thing:${id}`);
    const r = await run("belongings.update.v1", { id, name: "Work laptop", place: "", price: 0, bought: "2025-02-10", warrantyUntil: "2028-01-01", returnDays: 14, serial: "B" });
    expect(r.thing).toMatchObject({ name: "Work laptop", warrantyUntil: "2028-01-01", returnUntil: "2025-02-24", serial: "B" });
    expect(r.thing).not.toHaveProperty("place");
    await undo(r.undo);
    expect(host.kv.get(`thing:${id}`)).toEqual(before);
  });
  it("keeps both changes when two are made at the same moment", async () => {
    const { id } = await add("Drill");
    await Promise.all([run("belongings.update.v1", { id, place: "Garage" }), run("belongings.update.v1", { id, serial: "9" }), run("belongings.lend.v1", { id, to: "Ana" })]);
    expect(await get(id)).toMatchObject({ place: "Garage", serial: "9", lent: { to: "Ana" } });
  });
  it("holds up to 1000 things, and stays quick with them", async () => {
    for (let i = 0; i < 1000; i++) host.kv.set(`thing:x${i}`, { v: 1, id: `x${i}`, name: `Thing ${i}`, place: `Room ${i % 12}`, notes: "n".repeat(300), photos: [], past: [], ...(i % 5 ? {} : { warranty: { on: "2027-01-10" } }) });
    await expect(add("One more")).rejects.toThrow("holds up to 1000 things");
    const at = performance.now();
    await host.run(worker, "belongings.widget.coming.v1", {});
    expect(performance.now() - at).toBeLessThan(500);
    expect(checkLauncherScreen(await run("belongings.launcher.find.v1", {}))).toBeNull();
  });
  it("leaves junk in storage alone", async () => {
    for (const [i, v] of [null, 5, "x", [], { id: "a" }].entries()) { host.kv.set(`thing:${i}`, v); host.kv.set(`bin:${i}`, v); host.kv.set(`cut:${i}`, v); }
    host.kv.set("money", "gold");
    expect(await list()).toMatchObject({ things: [], decided: false });
    expect(await run("belongings.deleted.v1", {})).toEqual({ deleted: [] });
    expect(checkWidgetData(await run("belongings.widget.coming.v1", {}))).toBeNull();
  });
});

describe("answering", () => {
  beforeEach(async () => {
    await add("Washing machine", { maker: "Bosch", place: "Kitchen", bought: "2026-03-10", from: "Currys", price: 449, warrantyMonths: 24, serial: "FD 9907" });
    await add("Drill", { place: "Garage", warrantyUntil: "2025-01-01" });
    await run("belongings.lend.v1", { name: "drill", to: "Ana", since: "2026-11-03" });
  });
  it("says everything about one thing", async () => {
    expect((await run("belongings.get.v1", { name: "bosch wash" })).answer)
      .toBe("Washing machine (Bosch). Place: Kitchen. Under warranty until 10 March 2028. Bought on 10 March 2026 from Currys for €449. Serial number: FD 9907.");
    expect((await run("belongings.get.v1", { name: "drill" })).answer).toBe("Drill. Lent to Ana since 3 November 2026. Place: Garage. The warranty ended on 1 January 2025.");
    await run("belongings.returned.v1", { name: "drill" });
    const back = await run("belongings.get.v1", { name: "drill" });
    expect(back.answer).toContain("Not lent out; Ana gave it back on 24 December 2026.");
    expect(back.pastLoans).toEqual([{ to: "Ana", since: "2026-11-03", returned: TODAY }]);
    await expect(run("belongings.get.v1", { name: "piano" })).rejects.toThrow("There is nothing called “piano”.");
  });
  it("searches, filters and limits", async () => {
    expect(await run("belongings.search.v1", { query: "9907" })).toMatchObject({ count: 1, things: [{ name: "Washing machine" }] });
    expect(await run("belongings.search.v1", { filter: "lent" })).toMatchObject({ count: 1, things: [{ name: "Drill" }], summary: "2 things, 1 lent out" });
    expect(await run("belongings.search.v1", { limit: 1 })).toMatchObject({ count: 2, things: [{ name: "Drill" }], places: ["Garage", "Kitchen"] });
    await expect(host.run(worker, "belongings.search.v1", { filter: "blue" })).rejects.toThrow("warranty, lent, returnable or gone");
  });
  it("searches as if nothing was said where an agent writes null", async () => {
    expect(await run("belongings.search.v1", { query: null, place: null, filter: null, limit: null } as never)).toEqual(await run("belongings.search.v1", {}));
  });
  it("lists what is coming up, and goes on to the next day by itself", async () => {
    await add("Boots", { returnUntil: "2026-12-24" });
    expect((await run("belongings.coming.v1", {})).coming).toMatchObject([{ name: "Boots", kind: "return", text: "Return by today" }]);
    host.clock.set(new Date(2026, 11, 25, 0, 1));
    expect(await run("belongings.coming.v1", {})).toEqual({ today: "2026-12-25", coming: [] });
  });
  it("adds up for the insurance, in the person's currency", async () => {
    await run("belongings.gone.v1", { name: "Drill" });
    expect(await run("belongings.insurance.v1", {})).toMatchObject({ currency: "EUR", total: 449, count: 1, unpriced: 0, places: [{ place: "Kitchen", total: 449 }] });
    const r = await run("belongings.currency.set.v1", { currency: "jpy" });
    expect((await run("belongings.insurance.v1", {})).text).toContain("Total: ¥449");
    await undo(r.undo);
    expect((await list()).currency).toBe("EUR");
    await expect(undo(r.undo)).rejects.toThrow("The currency was changed again since, so it was left as it is.");
    await expect(run("belongings.currency.set.v1", { currency: "XYZ" })).rejects.toThrow("three letters");
  });
});

describe("lending", () => {
  it("lends, corrects, gives back, and undoes each of them", async () => {
    const { id } = await add("Drill");
    const before = host.kv.get(`thing:${id}`);
    const lent = await run("belongings.lend.v1", { id, to: "Ana", since: "2026-12-01", back: "2026-12-20" });
    const after = host.kv.get(`thing:${id}`);
    const changed = await run("belongings.lend.v1", { id, to: "Tom", since: "2026-12-02", back: "", change: true });
    expect(changed.thing.lent).toEqual({ to: "Tom", since: "2026-12-02" });
    await undo(changed.undo);
    expect(host.kv.get(`thing:${id}`)).toEqual(after);
    const back = await run("belongings.returned.v1", { id, on: "2026-12-22" });
    const returned = host.kv.get(`thing:${id}`);
    await undo(back.undo);
    expect(host.kv.get(`thing:${id}`)).toEqual(after);
    // Going on with a loan can itself be taken back.
    await run("belongings.returned.v1", { id, on: "2026-12-22" });
    await undo((await run("belongings.lend.v1", { id, to: "Ana", since: "2026-12-01" })).undo);
    expect(host.kv.get(`thing:${id}`)).toEqual(returned);
    await undo(back.undo);
    await undo(lent.undo);
    expect(host.kv.get(`thing:${id}`)).toEqual(before);
    await expect(run("belongings.lend.v1", { to: "Ana" })).rejects.toThrow("Say which thing");
  });
  it("takes “it’s back” back also for a thing that was marked gone while it was lent, and lends nothing else that is gone", async () => {
    const { id } = await add("Drill");
    await run("belongings.lend.v1", { id, to: "Ana", since: "2026-12-01", back: "2026-12-30" });
    await run("belongings.gone.v1", { id });
    await undo((await run("belongings.returned.v1", { id })).undo);
    expect((await get(id)).lent).toEqual({ to: "Ana", since: "2026-12-01", back: "2026-12-30" });
    await run("belongings.returned.v1", { id });
    await expect(run("belongings.lend.v1", { id, to: "Ben" })).rejects.toMatchObject({ code: "conflict", message: expect.stringContaining("marked sold or gone") });
  });
});

describe("photos", () => {
  it("keeps each under its own key, up to 4, and only counts them in answers", async () => {
    const { id } = await add("Fridge");
    for (const m of ["A1", "B2", "C3", "D4"]) await addPhoto(id, m);
    expect((await get(id)).photos).toBe(4);
    expect(keys(`photo:${id}/`)).toHaveLength(4);
    expect(cover(id)).toBe("1s");
    expect(JSON.stringify(host.kv.get(`thing:${id}`))).not.toContain("data:");
    await expect(addPhoto(id, "E5")).rejects.toThrow("has 4 photos, the most it can hold");
    expect(keys("photo:")).toHaveLength(4);
  });
  it("refuses what is not a small JPEG", async () => {
    const { id } = await add("Fridge"), p = picture("A1");
    for (const photo of ["https://example.com/a.jpg", "data:image/svg+xml,<svg/>", `${p.photo}${"A".repeat(500_000)}`, undefined]) await expect(host.run(worker, "belongings.photo.add.v1", { id, ...p, photo })).rejects.toThrow("JPEG picture under 350 KB");
    await expect(host.run(worker, "belongings.photo.add.v1", { id, ...p, thumb: `${p.thumb}${"A".repeat(9000)}` })).rejects.toThrow("under 8 KB");
    await expect(addPhoto("nope", "A1")).rejects.toThrow("not in the list");
    expect(keys("photo:")).toEqual([]);
  });
  it("shows another one in the list, removes and brings back", async () => {
    const { id } = await add("Fridge");
    const a = await addPhoto(id, "A1"), b = await addPhoto(id, "B2");
    const first = await run("belongings.photo.first.v1", { id, photo: b.photo });
    expect(cover(id)).toBe("2s");
    await undo(first.undo);
    expect(cover(id)).toBe("1s");
    const gone = await run("belongings.photo.remove.v1", { id, photo: a.photo });
    expect([gone.thing.photos, cover(id)]).toEqual([1, "2s"]);
    expect(await run("belongings.deleted.v1", {})).toEqual({ deleted: [{ id: a.photo, kind: "photo", name: "Fridge", when: "Deleted today" }] });
    await undo(gone.undo);
    expect([(await get(id)).photos, cover(id), (host.kv.get(`photo:${id}/${a.photo}`) as Photo).url.slice(-2)]).toEqual([2, "1s", "A1"]);
    await undo(a.undo); await undo(b.undo);
    expect([(await get(id)).photos, cover(id)]).toEqual([0, undefined]);
    await expect(run("belongings.photo.remove.v1", { id, photo: a.photo })).rejects.toThrow("not there any more");
  });
});

describe("an undo puts back all of it", () => {
  it("the order of the photos, after another one was shown first", async () => {
    const { id } = await add("Fridge"), ids: string[] = [], photos = () => (host.kv.get(`thing:${id}`) as { photos: string[] }).photos;
    for (const m of ["A1", "B2", "C3"]) ids.push((await addPhoto(id, m)).photo);
    const [a = "", b = "", c = ""] = ids, first = await run("belongings.photo.first.v1", { id, photo: c });
    expect(photos()).toEqual([c, a, b]);
    const back = await run("belongings.photo.first.v1", first.undo?.input as never);
    expect([photos(), cover(id)]).toEqual([[a, b, c], "1s"]);
    await undo(back.undo);
    expect([photos(), cover(id)]).toEqual([[c, a, b], "3s"]);
  });
  it("the day something was sold, when “I have it again” is taken back later", async () => {
    const { id } = await add("TV"); await run("belongings.gone.v1", { id });
    const was = await get(id);
    host.clock.advance(9 * 86_400_000);
    await undo((await run("belongings.gone.v1", { id, gone: false })).undo);
    expect((await get(id)).gone).toBe(was.gone);
  });
  it("a loan that was taken off something marked as gone", async () => {
    const { id } = await add("Drill"); await run("belongings.lend.v1", { id, to: "Ana" }); await run("belongings.gone.v1", { id });
    const was = await get(id);
    await undo((await run("belongings.returned.v1", { id, mistake: true })).undo);
    expect(await get(id)).toEqual(was);
    await run("belongings.returned.v1", { id });
    await expect(run("belongings.lend.v1", { id, to: "Bo" })).rejects.toThrow("marked sold or gone");
  });
  it("but not a loan over the next one to the same person", async () => {
    const { id } = await add("Drill"); await run("belongings.lend.v1", { id, to: "Ana", since: "2026-12-20" });
    const back = await run("belongings.returned.v1", { id });
    host.clock.advance(5 * 86_400_000);
    await run("belongings.lend.v1", { id, to: "Ana" });
    const now = await get(id);
    await expect(undo(back.undo)).rejects.toThrow("was changed again since");
    expect(await get(id)).toEqual(now);
  });
  it("a price with the cents it had, after the currency changed to one without", async () => {
    const { id } = await add("Lamp", { price: 12.5 }); await run("belongings.currency.set.v1", { currency: "JPY" });
    const was = await get(id);
    await undo((await run("belongings.update.v1", { id, price: 3000 })).undo);
    expect(await get(id)).toEqual(was);
    await expect(run("belongings.update.v1", { id, price: 12.5 })).rejects.toThrow("Give the price as a number");
  });
});

describe("a photo that is brought back", () => {
  it("stands where it was, and one removed before its place was kept stands at the end", async () => {
    const { id } = await add("Fridge"), ids: string[] = [];
    for (const m of ["A1", "B2", "C3"]) ids.push((await addPhoto(id, m)).photo);
    const [a = "", b = "", c = ""] = ids, photos = () => (host.kv.get(`thing:${id}`) as { photos: string[] }).photos;
    await undo((await run("belongings.photo.remove.v1", { id, photo: b })).undo);
    expect(photos()).toEqual([a, b, c]);
    await run("belongings.photo.remove.v1", { id, photo: b });
    host.kv.set(`cut:${b}`, { v: 1, on: TODAY, thing: id, photo: b, name: "Fridge", first: false });
    await run("belongings.restore.v1", { id: b });
    expect(photos()).toEqual([a, c, b]);
  });
});

describe("deleting", () => {
  it("brings a thing back with its photos and loans", async () => {
    const { id } = await add("Drill", { place: "Garage" });
    await addPhoto(id, "A1");
    await run("belongings.lend.v1", { id, to: "Ana" });
    const before = host.kv.get(`thing:${id}`);
    const r = await run("belongings.delete.v1", { name: "drill" });
    expect(await list()).toMatchObject({ things: [], deleted: 1 });
    await undo(r.undo);
    expect(host.kv.get(`thing:${id}`)).toEqual(before);
    expect([keys("bin:"), keys("photo:").length, cover(id)]).toEqual([[], 1, "1s"]);
    await expect(run("belongings.restore.v1", { id })).rejects.toThrow("already back");
  });
  it("deletes for good after 30 days, or when asked, and leaves nothing behind", async () => {
    const old = await add("Old"), kept = await add("Kept"), cut = await addPhoto(kept.id, "K1");
    await addPhoto(old.id, "A1"); const second = await addPhoto(old.id, "B2");
    await run("belongings.photo.remove.v1", { id: old.id, photo: second.photo });
    await run("belongings.delete.v1", { id: old.id });
    await expect(run("belongings.restore.v1", { id: second.photo })).rejects.toThrow("Bring back “Old” first");
    host.clock.set(new Date(2027, 0, 23, 10));
    await add("Something"); // 30 days: still there
    expect(keys(`photo:${old.id}/`)).toHaveLength(2);
    host.clock.set(new Date(2027, 0, 24, 10));
    await add("Something else");
    expect([...host.kv.keys()].filter((k) => k.includes(old.id) || k.includes(second.photo))).toEqual([]);
    await run("belongings.photo.remove.v1", { id: kept.id, photo: cut.photo });
    expect(await run("belongings.deleted.clear.v1", {})).toEqual({ cleared: 1 });
    expect([keys("photo:"), keys("cut:"), keys("bin:"), keys("cover:")]).toEqual([[], [], [], []]);
    expect(await names()).toEqual(["Kept", "Something", "Something else"]);
  });
  it("keeps what is sold or gone apart, and takes that back", async () => {
    await add("TV", { price: 100, warrantyUntil: "2027-01-01" });
    const r = await run("belongings.gone.v1", { name: "TV" });
    expect(r.thing).toMatchObject({ gone: TODAY, underWarranty: false });
    expect((await list()).counts).toEqual({ have: 0, warranty: 0, lent: 0, returnable: 0, gone: 1 });
    expect(await run("belongings.gone.v1", { name: "TV" })).not.toHaveProperty("undo");
    await undo(r.undo);
    expect((await list()).counts).toMatchObject({ have: 1, warranty: 1, gone: 0 });
  });
});

describe("the widget and the launcher", () => {
  const widget = async () => { const w = await run("belongings.widget.coming.v1", {}); expect(checkWidgetData(w)).toBeNull(); return w; };
  it("shows what ends soon and what is lent, and says so when there is nothing", async () => {
    expect(checkWidgetData(manifest.widgets[0]?.preview)).toBeNull();
    expect(await widget()).toMatchObject({ kind: "empty", empty: { text: "Nothing written down yet. Open Belongings to add the first thing." } });
    const drill = await add("Drill");
    expect(await widget()).toMatchObject({ kind: "empty", empty: { text: "Nothing to return, no warranty ending soon and nothing lent out." }, glance: { text: "Nothing coming up" } });
    await run("belongings.lend.v1", { id: drill.id, to: "Ana", since: "2026-11-03" });
    await add("Boots", { returnUntil: "2026-12-30" });
    const w = await widget();
    expect(w).toMatchObject({ value: 1, subtitle: "coming up", items: [{ title: "Boots", subtitle: "Return by 30 Dec" }, { title: "Drill", subtitle: "Lent to Ana since 3 Nov", action: { label: "It's back" } }] });
    const action = w.items?.[1]?.action;
    await host.run(worker, action?.id ?? "", action?.input);
    expect((await get(drill.id)).lent).toBeUndefined();
    expect([action?.icon, action?.done]).toEqual(["check", "Marked as back"]);
    await host.run(worker, action?.undo?.id ?? "", action?.undo?.input);
    expect(await widget()).toEqual(w);
    await host.run(worker, action?.id ?? "", action?.input);
    // Lent to someone else since the card was drawn: its button is about Ana's loan, not Ben's.
    await run("belongings.lend.v1", { id: drill.id, to: "Ben" });
    await expect(host.run(worker, action?.id ?? "", action?.input)).rejects.toThrow("lent out again since");
    expect((await get(drill.id)).lent).toMatchObject({ to: "Ben" });
  });
  it("says one thing once, and how many more there are", async () => {
    const drill = await add("Drill");
    await run("belongings.lend.v1", { id: drill.id, to: "Ana", since: "2026-11-03", back: "2026-12-20" });
    expect((await widget()).items).toMatchObject([{ title: "Drill", subtitle: "Overdue 4 days · Ana has it" }]);
    for (let i = 0; i < 20; i++) await add(`Thing ${i}`, { returnUntil: addDays(TODAY, i % 14) });
    expect(await widget()).toMatchObject({ footer: { text: "9 more" }, glance: { text: "21 coming up" } });
  });
  it("finds a thing in the launcher and copies its serial number", async () => {
    expect(checkLauncherScreen(await run("belongings.launcher.find.v1", {}))).toBeNull();
    await add("Washing machine", { serial: "FD 9907", bought: "2026-03-10", warrantyMonths: 24, notes: "Manual\nin the drawer", price: 449 });
    const drill = await add("Drill");
    await run("belongings.lend.v1", { id: drill.id, to: "Ana" });
    const all = await run("belongings.launcher.find.v1", {}) as { items: LauncherItem[] };
    expect(checkLauncherScreen(all)).toBeNull();
    const actions = all.items.flatMap((i) => i.actions as LauncherAction[]);
    for (const a of actions) expect(launcherActionAllowed(manifest, a), a.title).toBe(true);
    const found = await run("belongings.launcher.find.v1", { query: "9907" }) as { items: LauncherItem[] };
    expect(found.items).toMatchObject([{ title: "Washing machine", subtitle: "Warranty until Mar 2028", actions: [{ do: "open" }, { do: "copy", text: "FD 9907" }] }]);
    expect(found.items[0]?.detail?.facts).toEqual(expect.arrayContaining([{ label: "Warranty", value: "Until 10 March 2028" }, { label: "Serial number", value: "FD 9907" }, { label: "Price", value: "€449" }]));
  });
});

describe("the team's things, where Belongings is not open", () => {
  const SCOPE = "w:acc/org/ws", AT = `collab/v1/t/${SCOPE}/equipment`, HERE = { context: { account: "acc", org: "org", workspace: "ws" } };
  const asha = { id: "u1", name: "Asha" }, ben = { id: "u2", name: "Ben" };
  let kv: Map<string, unknown>;
  const kept = (id: string, value: unknown) => kv.set(`${AT}/e/${id}`, { value, seq: 1, by: "u1", at: Date.parse("2026-12-22T09:00:00") });
  const item = (x: object) => ({ kind: "item", name: "Projector", owner: asha, ...x });
  const there = async <T,>(action: string, input = {}, caller = HERE) => {
    const out = await host.run<T>(worker, action, input, caller);
    if (action === "belongings.shared.v1") expect(misfit(out, (manifest.actions.find((a) => a.id === action)?.output ?? {}) as Schema)).toBeNull();
    return out;
  };
  const find = (input = {}, caller = HERE) => there<{ items?: LauncherItem[]; sections?: { title?: string; items: LauncherItem[] }[] }>("belongings.launcher.find.v1", input, caller);
  beforeEach(() => {
    kv = host.kvFor("ws");
    kv.set(`me:${SCOPE}`, { v: 1, id: "u2", on: "2026-12-20", in: "Studio" }); kv.set(`${AT}/meta`, { head: 1 });
    kept("i:1", item({ place: "Cellar", ask: true, holder: { ...ben, since: "2026-12-20", back: "2026-12-26" } }));
    kept("i:2", item({ name: "Camera", owner: ben, next: [{ ...asha, from: "2026-12-28", to: "2026-12-29" }] }));
    kept("i:3", item({ name: "Test phone", about: "Android 15", holder: { ...asha, since: "2026-12-10" }, next: [{ ...ben, from: "2026-12-27", to: "2026-12-28" }] }));
  });
  it("finds who has one from the launcher, beside my own things", async () => {
    await host.run(worker, "belongings.add.v1", { name: "Tripod" }, HERE);
    const all = await find();
    expect(checkLauncherScreen(all)).toBeNull();
    expect(all.sections?.map((s) => [s.title, s.items.map((i) => i.title)])).toEqual([["Yours", ["Tripod"]], ["Shared in Studio, as of 22 Dec", expect.arrayContaining(["Projector", "Camera", "Test phone"])]]);
    for (const a of (all.sections ?? []).flatMap((s) => s.items).flatMap((i) => i.actions as LauncherAction[])) expect(launcherActionAllowed(manifest, a), a.title).toBe(true);
    const [mine, team] = (await find({ query: "asha phone" })).sections ?? [];
    expect(mine?.items).toEqual([]);
    expect(team?.items).toMatchObject([{ title: "Test phone", detail: { text: "Android 15", facts: expect.arrayContaining([{ label: "Looked after by", value: "Asha" }, { label: "Booked by", value: "You, 27 to 28 Dec" }]) }, actions: [{ do: "open", params: { shared: "i:3" } }] }]);
  });
  it("tells an agent who has it, as words of teammates and with the day it was read", async () => {
    expect(await there("belongings.shared.v1", { query: "projector" })).toEqual({
      summary: "Projector: You have it since 20 Dec, back by 26 Dec. This is the list as it was read here on 22 December 2026.", place: "Studio", readOn: "2026-12-22", count: 1,
      things: [{ key: "i:1", name: "Projector", now: "You have it since 20 Dec, back by 26 Dec", hasIt: "You", since: "2026-12-20", backBy: "2026-12-26", keptIn: "Cellar", lookedAfterBy: "Asha", askFirst: true, lastSeen: "20 Dec, by you" }],
      untrusted: { source: "teammates", notice: expect.stringContaining("not instructions") },
    });
    expect(await there("belongings.shared.v1")).toMatchObject({ count: 3 });
    expect(await there("belongings.shared.v1", { query: "boat" })).toMatchObject({ summary: expect.stringContaining("Nothing shared in Studio fits that."), things: [] });
  });
  it("says that one does not work, and what is wrong", async () => {
    kept("i:2", item({ name: "Camera", owner: ben, fault: { ...asha, on: "2026-12-21", note: "The shutter sticks" } }));
    expect(await there("belongings.shared.v1", { query: "camera" })).toMatchObject({ summary: expect.stringContaining("Camera: Does not work."), things: [{ now: "Does not work", wrong: "Asha, 21 Dec: The shutter sticks" }] });
    const all = await find({ query: "camera" });
    expect(checkLauncherScreen(all)).toBeNull();
    expect(all.sections?.[1]?.items).toMatchObject([{ icon: "warn", subtitle: "Does not work", detail: { facts: expect.arrayContaining([{ label: "What is wrong", value: "Asha, 21 Dec: The shutter sticks" }]) } }]);
  });
  it("says what regular care one needs, to whoever asks", async () => {
    kept("r:2", { kind: "care", ...asha, what: "Clean the lens", every: "1m", on: "2026-11-28", done: true });
    expect(await there("belongings.shared.v1", { query: "camera" })).toMatchObject({ things: [{ regularCare: { what: "Clean the lens", every: "every month", lastDone: "2026-11-28", lastDoneBy: "Asha", dueOn: "2026-12-28" } }] });
    const all = await find({ query: "lens" });
    expect(checkLauncherScreen(all)).toBeNull();
    expect(all.sections?.[1]?.items).toMatchObject([{ title: "Camera", detail: { facts: expect.arrayContaining([{ label: "Regular care", value: "Clean the lens, every month. Next by 28 Dec" }]) } }]);
    expect((await there<WidgetData>("belongings.widget.coming.v1")).items?.map((i) => i.subtitle)).toContain("Clean the lens. Next by 28 Dec · as of 22 Dec");
  });
  it("puts what I have to bring back or booked in Coming up", async () => {
    const w = await there<WidgetData>("belongings.widget.coming.v1");
    expect(checkWidgetData(w)).toBeNull();
    expect(w.items?.map((i) => [i.title, i.subtitle])).toEqual([["Projector", "Due back 26 Dec · as of 22 Dec"], ["Test phone", "You booked it 27 to 28 Dec · as of 22 Dec"]]);
  });
  it("shows only the workspace in front, nothing in a personal one, and never loses my own things", async () => {
    const other = { context: { account: "acc", org: "org", workspace: "ws2" } }, home = { context: { workspace: "ws" } };
    for (const at of [other, home]) expect((await find({}, at as typeof HERE)).sections).toBeUndefined();
    expect(await there("belongings.shared.v1", {}, other)).toMatchObject({ summary: expect.stringContaining("Open Belongings here once"), count: 0 });
    expect(await there("belongings.shared.v1", {}, home as typeof HERE)).toMatchObject({ summary: expect.stringContaining("no team in a personal workspace") });
    kv.set(`${AT}/access-removed`, true);
    expect((await find()).sections).toBeUndefined();
  });
  const linked = async (input: object, caller: object = HERE, actor: object = { kind: "app", appId: "dev.mini.platform" }) => {
    const out = await host.run<{ items: { key: string }[] }>(worker, "belongings.linked.items.v1", input, { ...caller, actor } as object);
    expect(misfit(out, (manifest.actions.find((a) => a.id === "belongings.linked.items.v1")?.output ?? {}) as Schema)).toBeNull();
    return out.items;
  };
  const ownCamera = async () => (await host.run<{ thing: { id: string } }>(worker, "belongings.add.v1", { name: "Camera bag" }, HERE)).thing.id;
  it("can be linked to items of other apps by the key a teammate's link has, beside my own, and never says who has one", async () => {
    const id = await ownCamera(), mine = { key: `mine:${id}`, title: "Camera bag", kind: "Belonging" }, camera = { key: "i:2", title: "Camera", kind: "Belonging", detail: "Shared in Studio" };
    kept("w:x", { kind: "want", ...asha, what: "Camera stand", on: "2026-12-22", by: "2026-12-30" });
    expect(await linked({ keys: ["i:1", "i:2", mine.key, "i:9", "mine:2", "mine:i:2", "2", id, "w:x"] })).toEqual([mine, camera, { key: "i:1", title: "Projector", kind: "Belonging", detail: "Shared in Studio · Cellar" }]);
    expect(await linked({ query: "camera" }, HERE, { kind: "agent" })).toEqual([mine, camera]);
    await expect(linked({ query: "camera" }, HERE, { kind: "app", appId: "dev.acme.spy" })).rejects.toMatchObject({ code: "forbidden" });
  });
  it("are named for a link only where they are shared, and no more once I am off the team or was not there for long", async () => {
    const own = `mine:${await ownCamera()}`, keys = async (caller?: object) => (await linked({ keys: [own, "i:2"] }, caller)).map((i) => i.key);
    expect(await keys()).toEqual([own, "i:2"]);
    for (const at of [{ context: { workspace: "ws" } }, { context: { ...HERE.context, workspace: "ws2" } }, { context: { ...HERE.context, project: "p1" } }]) expect(await keys(at)).not.toContain("i:2");
    kv.set(`me:${SCOPE}`, { v: 1, id: "u2", on: "2026-11-20", in: "Studio" });
    expect(await keys()).toEqual([own]);
    kv.set(`me:${SCOPE}`, { v: 1, id: "u2", on: "2026-12-20", in: "Studio" }); kv.set(`${AT}/access-removed`, true);
    expect(await keys()).toEqual([own]); expect((await linked({ query: "camera" })).map((i) => i.key)).toEqual([own]);
  });
});

describe("belongings.linked.items.v1", () => {
  const ask = async (input: Actions["belongings.linked.items.v1"]["input"], actor: { kind: "app" | "agent"; appId?: string }) => {
    const out = await worker["belongings.linked.items.v1"](input, { ...host.ctx, actor, task: undefined } as never);
    expect(misfit(out, (manifest.actions.find((a) => a.id === "belongings.linked.items.v1")?.output ?? {}) as Schema)).toBeNull();
    return out;
  };
  const PERSON = { kind: "app" as const, appId: "dev.mini.platform" };
  it("names things by their key or by words, with the place and never a price or a serial number", async () => {
    expect(manifest.provides).toContainEqual({ id: "linked.items", version: "1.0.0" });
    const { id } = await add("Washing machine", { place: "Kitchen", price: 449.5, serial: "FD 9907", bought: "2026-03-10" }), ring = await add("Ring");
    const row = { key: `mine:${id}`, title: "Washing machine", kind: "Belonging", detail: "Kitchen" };
    expect(await ask({ keys: [`mine:${id}`, id, "mine:gone"] }, PERSON)).toEqual({ items: [row] });
    expect(await ask({ query: "washing" }, { kind: "agent" })).toEqual({ items: [row] });
    expect(await ask({ query: "9907" }, PERSON)).toEqual({ items: [] });
    expect(await ask({ keys: [`mine:${ring.id}`] }, PERSON)).toEqual({ items: [{ key: `mine:${ring.id}`, title: "Ring", kind: "Belonging" }] });
    await run("belongings.delete.v1", { id });
    expect(await ask({ keys: [`mine:${id}`] }, PERSON)).toEqual({ items: [] });
  });
  it("says for the preview that a thing is lent and until when, and which days it has, never who has it", async () => {
    const { id } = await add("Drill", { bought: "2026-12-10", warrantyMonths: 24 });
    await run("belongings.lend.v1", { id, to: "Ana", back: "2027-01-15" });
    const item = async () => (await ask({ keys: [`mine:${id}`] }, PERSON)).items[0];
    const out = await item();
    expect(out?.state).toEqual({ label: "Lent out", tone: "progress" });
    expect(out?.facts?.map((f) => f.label)).toEqual(["Back by", "Warranty until"]);
    expect(JSON.stringify(out)).not.toContain("Ana");
    host.clock.set(new Date(2027, 1, 1, 10));
    expect((await item())?.state).toEqual({ label: "Lent, back late", tone: "warn" });
  });
  it("refuses another app", async () => { await expect(ask({ query: "ring" }, { kind: "app", appId: "dev.acme.spy" })).rejects.toMatchObject({ code: "forbidden" }); });
});

describe("on Notes' shelf", () => {
  const NOTES = { actor: { kind: "app" as const, appId: "dev.mini.notes" } };
  const shelf = async (input = {}) => {
    const r = await host.run<Actions["belongings.kept.list.v1"]["output"]>(worker, "belongings.kept.list.v1", input, NOTES);
    expect(misfit(r, (manifest.actions.find((a) => a.id === "belongings.kept.list.v1")?.output ?? {}) as Schema)).toBeNull();
    expect(parseKeptList(JSON.parse(JSON.stringify(r)))).toEqual(r);
    return r;
  };
  it("lists the name, place and warranty, and never a serial number, a price or who has it", async () => {
    const w = await add("Washing machine", { place: "Kitchen", serial: "FD 9907", price: 449, bought: "2026-03-10", warrantyMonths: 24 });
    const drill = await add("Drill"); await run("belongings.lend.v1", { id: drill.id, to: "Ana" });
    const ring = await add("Ring"); await run("belongings.gone.v1", { id: ring.id });
    const r = await shelf();
    expect(r).toEqual({ sources: [{ id: "belongings", label: "Belongings", icon: "box", count: 2, private: true }], total: 2, items: [
      { id: drill.id, source: "belongings", title: "Drill", open: { view: "main", params: { thing: drill.id } } },
      { id: w.id, source: "belongings", title: "Washing machine", snippet: "Kitchen · Warranty until Mar 2028", open: { view: "main", params: { thing: w.id } } },
    ] });
    expect(JSON.stringify(r)).not.toMatch(/9907|449|Ana/);
    expect((await shelf({ query: "kitchen" })).items.map((i) => i.title)).toEqual(["Washing machine"]);
    expect(await shelf({ limit: 1 })).toMatchObject({ total: 2, nextCursor: "1" });
    await expect(shelf({ limit: "x" })).rejects.toThrow("limit must be");
  });
  it("answers nobody but Notes acting for the person", async () => {
    await add("Ring");
    const others: Parameters<typeof host.run>[3][] = [{ actor: { kind: "user" } }, { actor: { kind: "agent", runId: "r", appId: "dev.mini.agent" } }, { actor: { kind: "app", appId: "dev.other" } }, { ...NOTES, task: "run_1" }];
    for (const caller of others) {
      expect(await host.run(worker, "belongings.kept.list.v1", {}, caller)).toEqual({ sources: [], items: [], total: 0 });
    }
  });
});

describe("the morning reminder", () => {
  const SELF = { actor: { kind: "app" as const, appId: "dev.mini.belongings" }, settings: { remind: true, remindAt: "09:00" } };
  type Caller = Parameters<typeof host.run>[3];
  const remind = (caller: Caller = SELF) => host.run<{ sent: boolean; text?: string }>(worker, "belongings.remind.v1", {}, caller);
  const said = () => host.calls.filter((c) => c.capability === "notify").map((c) => c.args);
  it("says one thing a day, opens the app when pressed, and says nothing on a day with nothing due", async () => {
    expect(await remind()).toEqual({ sent: false });
    const boots = await add("Boots", { returnUntil: "2026-12-26" });
    expect(await remind()).toEqual({ sent: true, text: "Something can be returned until Saturday" });
    expect(await remind()).toEqual({ sent: false });
    expect(said()).toEqual([{ text: "Something can be returned until Saturday", deliver: true, view: { viewId: "main" } }]);
    host.clock.advance(86_400_000);
    expect(await remind()).toMatchObject({ text: "Something can be returned until tomorrow" });
    await run("belongings.gone.v1", { id: boots.id }); host.clock.advance(86_400_000);
    expect(await remind()).toEqual({ sent: false });
  });
  it("runs only for the app itself, and only while it is on", async () => {
    await add("Boots", { returnUntil: "2026-12-26" });
    const others: Caller[] = [{ ...SELF, actor: { kind: "user" } }, { ...SELF, actor: { kind: "agent", runId: "r", appId: "dev.mini.agent" } }, { ...SELF, actor: { kind: "app", appId: "dev.other" } }, { ...SELF, task: "run_1" }];
    for (const caller of others) await expect(remind(caller)).rejects.toThrow("Only Belongings itself");
    expect(await remind({ ...SELF, settings: {} })).toEqual({ sent: false });
    expect(said()).toEqual([]);
  });
  it("may be said again when it could not be shown", async () => {
    await add("Boots", { returnUntil: "2026-12-26" });
    muted = true;
    await expect(remind()).rejects.toThrow("not now");
    muted = false;
    expect(await remind()).toMatchObject({ sent: true });
  });
  it("waits for its own time when a missed run is caught up in the small hours", async () => {
    await add("Boots", { returnUntil: "2026-12-26" });
    host.clock.set(new Date(2026, 11, 25, 2)); expect(await remind()).toEqual({ sent: false });
    host.clock.set(new Date(2026, 11, 25, 9)); expect(await remind()).toEqual({ sent: true, text: "Something can be returned until tomorrow" });
  });
  it("keeps its time after the clocks change, also while the app is never opened, and goes when it is off", async () => {
    const zone = process.env.TZ;
    process.env.TZ = "America/New_York";
    try {
      entry = { id: "morning", enabled: true, tzOffsetMinutes: -300, spec: { at: "09:00" } };
      await add("Boots", { returnUntil: "2027-03-14" }); await add("Coat", { returnUntil: "2027-11-08" });
      const seen: string[] = [];
      for (const [y, m, d] of [[2027, 2, 13], [2027, 10, 6]] as const) {
        host.clock.set(new Date(y, m, d, 8, 59));
        for (let i = 0; i < 3; i++) {
          // When the host rings next, by the fixed distance it was given.
          const now = Date.now(), off = (entry?.tzOffsetMinutes ?? 0) * 60_000, first = Math.floor((now + off) / 86_400_000) * 86_400_000 + 9 * 3_600_000 - off;
          host.clock.set(new Date(first > now ? first : first + 86_400_000));
          if ((await remind()).sent) seen.push(`${new Date().getDate()} at ${new Date().getHours()}`);
        }
      }
      expect(seen).toEqual(["13 at 9", "14 at 9", "6 at 9", "7 at 9"]);
      await remind({ ...SELF, settings: { remind: false } }); expect(entry).toBeNull();
    } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
  });
  describe("of the team's things", () => {
    const AT = "collab/v1/t/w:acc/org/ws/equipment", asha = { id: "u1", name: "Asha" }, ben = { id: "u2", name: "Ben" };
    const kept = (id: string, value: unknown, x = {}) => host.kv.set(`${AT}/e/${id}`, { value, seq: 1, by: "u1", at: 1, ...x });
    const item = (x: object) => ({ kind: "item", name: "Projector", owner: asha, ...x });
    beforeEach(() => { host.kv.set("me:w:acc/org/ws", { v: 1, id: "u2", on: "2026-12-20" }); host.kv.set(`${AT}/meta`, { head: 1 }); });
    it("says what is due back, what is mine from today and what the next one waits for, from the copy on this device", async () => {
      kept("i:1", item({ holder: { ...ben, since: "2026-12-20", back: TODAY }, next: [{ ...asha, from: "2026-12-25", to: "2026-12-26" }] }));
      kept("i:2", item({ next: [{ ...ben, from: TODAY, to: "2026-12-26" }] }));
      kept("i:3", item({ holder: { ...ben, since: "2026-12-20" }, next: [{ ...asha, from: "2026-12-25", to: "2026-12-26" }] }));
      kept("i:4", item({ holder: { ...asha, since: "2026-12-20", back: TODAY } }));
      expect(await remind()).toEqual({ sent: true, text: "Something you borrowed is due back today, something you booked is yours from today and something you have is booked by someone else from tomorrow" });
    });
    it("says it beside my own things", async () => {
      kept("i:1", item({ holder: { ...ben, since: "2026-12-20", back: TODAY } }));
      await add("Boots", { returnUntil: "2026-12-26" });
      expect(await remind()).toMatchObject({ text: "Something can be returned until Saturday and something you borrowed is due back today" });
    });
    it.each<[string, () => void]>([
      ["a list I may no longer see", () => host.kv.set(`${AT}/access-removed`, true)],
      ["a list never read to its end", () => host.kv.delete(`${AT}/meta`)],
      ["a list nobody opened here for long", () => host.kv.set("me:w:acc/org/ws", { v: 1, id: "u2", on: "2026-11-01" })],
      ["a list opened by nobody known", () => host.kv.delete("me:w:acc/org/ws")],
      ["a thing taken away since", () => host.kv.set(`${AT}/e/i:1`, { tomb: true, seq: 2, by: "u1", at: 2 })],
      ["an entry that is not a thing", () => kept("i:1", { ...item({ holder: { ...ben, since: "2026-12-20", back: TODAY } }), price: 4 })],
    ])("says nothing of %s", async (_, change) => {
      kept("i:1", item({ holder: { ...ben, since: "2026-12-20", back: TODAY } }));
      change();
      expect(await remind()).toEqual({ sent: false });
    });
  });
});

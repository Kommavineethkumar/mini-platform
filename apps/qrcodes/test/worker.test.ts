import { checkWidgetData } from "@mini/sdk";
import { createTestHost } from "@mini/sdk/testing";
import { checkActionPreview } from "@mini/types/actionPreview";
import { checkLauncherScreen, launcherActionAllowed, launcherCommandsOf, type LauncherAction, type LauncherItem } from "@mini/types/launcher";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { type Kind, type Fields, MAX_BYTES } from "../src/core";
import worker, { type Actions } from "../src/worker";
import { misfit, type Schema } from "./schema";
import { scan } from "./scan";

let host: ReturnType<typeof createTestHost>, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); });
afterEach(() => restore());
async function run<K extends keyof Actions>(action: K, input: Actions[K]["input"]): Promise<Actions[K]["output"]> {
  const out = await host.run<Actions[K]["output"]>(worker, action, input);
  if (!/widget|launcher/.test(action)) expect(misfit(out, (manifest.actions.find((a) => a.id === action)?.output ?? {}) as Schema), action).toBeNull();
  return out;
}
const wifi = { kind: "wifi", network: "Home", password: "correct horse" } as const;
const kept = () => [...host.kv.keys()];

describe("making", () => {
  const cases: [Kind, Fields, string][] = [
    ["text", { text: "https://example.com/menu" }, "https://example.com/menu"],
    ["text", { text: "Grüße, नमस्ते 😀" }, "Grüße, नमस्ते 😀"],
    ["text", { text: "z".repeat(MAX_BYTES) }, "z".repeat(MAX_BYTES)],
    ["text", { text: "y".repeat(200) }, "y".repeat(200)],
    ["wifi", { network: "Home;1", password: "correct horse" }, "WIFI:T:WPA;S:Home\\;1;P:correct horse;;"],
    ["upi", { upi: "asha@okbank", payee: "Asha", amount: "250" }, "upi://pay?pa=asha@okbank&pn=Asha&am=250.00&cu=INR"],
  ];
  it("draws codes that read back as what was put in, and keeps nothing", async () => {
    for (const [kind, fields, text] of cases) {
      const out = await run("qrcodes.make.v1", { kind, ...fields });
      expect(out.text).toBe(text);
      expect(scan(out.svg)).toBe(text);
    }
    expect(kept()).toEqual([]);
  });
  it("is dark on white, and does not write the password in the picture's title", async () => {
    const { svg } = await run("qrcodes.make.v1", wifi);
    expect(svg).toContain('fill="#fff"'); expect(svg).toContain('fill="#000"'); expect(svg).not.toContain("horse");
  });
  it("throws real errors: Mini writes out anything else as code, and takes it for a fault of the app", async () => {
    const code = (n: number) => host.kv.set(`code:c${n}`, { v: 1, id: `c${n}`, name: `Table ${n}`, kind: "text", fields: { text: "a" }, made: n });
    for (let n = 0; n < 500; n++) code(n);
    const wrong: [() => Promise<unknown>, string, string][] = [
      [() => run("qrcodes.make.v1", {}), "invalid_input", "Enter a link or some text."], [() => run("qrcodes.make.v1", { id: "gone" }), "not_found", "That code is not saved any more."],
      [() => run("qrcodes.delete.v1", { name: "table 1" }), "", ""], [() => run("qrcodes.delete.v1", { name: "table 4" }), "", ""],
      [() => run("qrcodes.delete.v1", { name: "able" }), "conflict", "Several fit"], [() => { code(500); code(501); return run("qrcodes.save.v1", { text: "a" }); }, "conflict", "There is room for 500"],
    ];
    for (const [call, is, says] of wrong) {
      const e = await call().then(() => null, (x: unknown) => x);
      if (!is) { expect(e).toBeNull(); continue; }
      expect(e).toBeInstanceOf(Error); expect(e).toMatchObject({ code: is, message: expect.stringContaining(says) });
    }
  });
  it("says what is wrong", async () => {
    await expect(run("qrcodes.make.v1", {})).rejects.toMatchObject({ message: "Enter a link or some text." });
    await expect(run("qrcodes.make.v1", { kind: "fax" as Kind })).rejects.toMatchObject({ message: expect.stringContaining("Choose one of these kinds: text, wifi") });
    await expect(run("qrcodes.make.v1", { ...wifi, security: "wpa9" as "wpa" })).rejects.toMatchObject({ message: "Choose wpa, wep or none as the Wi-Fi security." });
    await expect(run("qrcodes.make.v1", { text: "a".repeat(5000) })).rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("saving", () => {
  it("saves, lists newest first, draws again, and shows no password in a list", async () => {
    const { code } = await run("qrcodes.save.v1", { name: " Guest Wi-Fi ", ...wifi });
    host.clock.advance(1000);
    await run("qrcodes.save.v1", { text: "https://example.com" });
    const list = await run("qrcodes.list.v1", {});
    expect(list).toMatchObject({ summary: "2 saved codes", codes: [{ name: "example.com" }, { name: "Guest Wi-Fi", detail: "Wi-Fi · Home" }] });
    expect(JSON.stringify(list)).not.toContain("horse");
    for (const which of [{ id: code.id }, { name: "guest" }]) expect(await run("qrcodes.make.v1", which)).toMatchObject({ name: "Guest Wi-Fi", text: "WIFI:T:WPA;S:Home;P:correct horse;;" });
    expect((await run("qrcodes.list.v1", { query: "wifi home" })).codes).toHaveLength(0);
    expect((await run("qrcodes.list.v1", { query: "home" })).codes).toHaveLength(1);
  });
  it("saves nothing that can not be drawn", async () => {
    await expect(run("qrcodes.save.v1", { kind: "wifi", network: "Home" })).rejects.toMatchObject({ message: expect.stringContaining("password") });
    await expect(run("qrcodes.save.v1", { text: "a", name: "n".repeat(81) })).rejects.toMatchObject({ message: "Use a name of at most 80 characters." });
    expect(kept()).toEqual([]);
  });
  it("deletes, brings back, and undoes a save", async () => {
    const { code, undo } = await run("qrcodes.save.v1", { name: "Menu", text: "https://example.com" });
    await host.run(worker, undo?.action ?? "none", undo?.input);
    expect((await run("qrcodes.list.v1", {})).codes).toEqual([]);
    expect(await run("qrcodes.restore.v1", { id: code.id })).toEqual({ code });
    const gone = await run("qrcodes.delete.v1", { name: "menu" });
    expect(gone).toMatchObject({ name: "Menu", undo: { action: "qrcodes.restore.v1", input: { id: code.id } } });
    await expect(run("qrcodes.delete.v1", { id: code.id })).rejects.toMatchObject({ code: "not_found" });
    await host.run(worker, gone.undo.action, gone.undo.input);
    expect((await run("qrcodes.list.v1", {})).codes).toEqual([code]);
    await expect(run("qrcodes.restore.v1", { id: code.id })).rejects.toMatchObject({ message: "That was deleted for good, or is already back." });
  });
  it("changes what is given, keeps the rest and the place in the list, and can be put back", async () => {
    const { code } = await run("qrcodes.save.v1", { name: "Guest", ...wifi });
    host.clock.advance(1000);
    await run("qrcodes.save.v1", { text: "https://example.com" });
    const out = await run("qrcodes.change.v1", { id: code.id, password: "battery staple" });
    expect(out.code).toEqual(code); expect(JSON.stringify(out)).not.toContain("horse");
    expect(await run("qrcodes.make.v1", { id: code.id })).toMatchObject({ name: "Guest", text: "WIFI:T:WPA;S:Home;P:battery staple;;", kind: "wifi", fields: { network: "Home", password: "battery staple", security: "wpa" } });
    expect((await run("qrcodes.list.v1", {})).codes.map((c) => c.name)).toEqual(["example.com", "Guest"]);
    await host.run(worker, out.undo.action, out.undo.input);
    expect(await run("qrcodes.make.v1", { id: code.id })).toMatchObject({ text: "WIFI:T:WPA;S:Home;P:correct horse;;" });
  });
  it("takes away a field left empty, begins again for another kind, and changes nothing it can not draw", async () => {
    const { code } = await run("qrcodes.save.v1", { kind: "upi", upi: "asha@okbank", payee: "Asha", amount: "250" });
    expect((await run("qrcodes.change.v1", { id: code.id, amount: "", name: "Rent" })).code).toMatchObject({ name: "Rent", detail: "UPI payment · asha@okbank" });
    await expect(run("qrcodes.change.v1", { id: code.id, upi: "asha" })).rejects.toMatchObject({ message: "Enter a full UPI ID, like asha@okbank." });
    await expect(run("qrcodes.change.v1", { id: code.id, kind: "text" })).rejects.toMatchObject({ message: "Enter a link or some text." });
    expect((await run("qrcodes.list.v1", {})).codes).toMatchObject([{ name: "Rent", kind: "upi" }]);
    await expect(run("qrcodes.change.v1", { id: "none", name: "x" })).rejects.toMatchObject({ code: "not_found" });
  });
  it("forgets a deleted code, password and all, after a day", async () => {
    const { code } = await run("qrcodes.save.v1", wifi);
    await run("qrcodes.change.v1", { id: code.id, password: "battery staple" });
    await run("qrcodes.delete.v1", { id: code.id });
    host.clock.advance(25 * 60 * 60 * 1000);
    await run("qrcodes.list.v1", {});
    expect(kept()).toEqual([]);
  });
  it("takes several changes back, the last one first, and each one once", async () => {
    const { code } = await run("qrcodes.save.v1", { name: "Guest", ...wifi }), text = async () => (await run("qrcodes.make.v1", { id: code.id })).text;
    const a = await run("qrcodes.change.v1", { id: code.id, password: "first one" }), b = await run("qrcodes.change.v1", { id: code.id, password: "second one" }), gone = await run("qrcodes.delete.v1", { id: code.id });
    const back = (u: { action: string; input: Record<string, unknown> }) => host.run(worker, u.action, u.input);
    await expect(back(b.undo)).rejects.toMatchObject({ message: "This code was changed again since. Take that back first." });
    await back(gone.undo);
    expect(await text()).toContain("second one");
    await back(b.undo);
    expect(await text()).toContain("first one");
    const c = await run("qrcodes.change.v1", { id: code.id, password: "third one" });
    await expect(back(b.undo)).rejects.toMatchObject({ code: "not_found" });
    await back(c.undo);
    await back(a.undo);
    expect(await text()).toContain("correct horse");
    expect(kept()).toEqual([`code:${code.id}`]);
  });
  it("saves the same once when an assistant asks twice, and twice when a person does", async () => {
    const input = { text: "https://example.com" }, ask = () => host.run(worker, "qrcodes.save.v1", input, { actor: { kind: "agent", runId: "r1", appId: "dev.mini.agent" }, task: "r1" } as never);
    expect(await ask()).not.toHaveProperty("already");
    expect(await ask()).toMatchObject({ code: { name: "example.com" }, already: true, undo: null });
    await run("qrcodes.save.v1", input);
    expect((await run("qrcodes.list.v1", {})).codes).toHaveLength(2);
  });
  it("leaves junk in storage alone", async () => {
    for (const [i, v] of [null, 5, "x", { id: "a" }].entries()) host.kv.set(`code:${i}`, v);
    expect(await run("qrcodes.list.v1", {})).toEqual({ summary: "0 saved codes", codes: [] });
    expect(checkWidgetData(await run("qrcodes.widget.saved.v1", {}))).toBeNull();
  });
});

describe("the rest of Mini", () => {
  it("has action previews and commands Mini takes", () => {
    for (const a of manifest.actions) if ("preview" in a) expect(checkActionPreview(a.preview, a.input), a.id).toMatchObject({ ok: true });
    expect(launcherCommandsOf(manifest).map((c) => c.id)).toEqual(["make", "find"]);
    expect(checkWidgetData(manifest.widgets[0]?.preview)).toBeNull();
  });
  it("shows saved codes in the widget and the launcher, without a password", async () => {
    expect(await run("qrcodes.widget.saved.v1", {})).toMatchObject({ kind: "empty" });
    expect(checkLauncherScreen(await run("qrcodes.launcher.find.v1", {}))).toBeNull();
    const { code } = await run("qrcodes.save.v1", { name: "Guest", ...wifi });
    const widget = await run("qrcodes.widget.saved.v1", {}), found = await run("qrcodes.launcher.find.v1", { query: "gue" }) as { items: LauncherItem[] };
    expect(checkWidgetData(widget)).toBeNull(); expect(checkLauncherScreen(found)).toBeNull();
    expect(widget).toMatchObject({ subtitle: "saved code", items: [{ title: "Guest", open: { params: { code: code.id } } }] });
    expect(found.items).toMatchObject([{ title: "Guest", subtitle: "Wi-Fi · Home" }]);
    for (const a of found.items.flatMap((i) => i.actions as LauncherAction[])) expect(launcherActionAllowed(manifest, a)).toBe(true);
    expect(JSON.stringify([widget, found])).not.toContain("horse");
  });
});

it("a deleted code whose day cannot be read is not thrown away early", async () => {
  const { code } = await run("qrcodes.save.v1", { name: "Wi-Fi", ...wifi });
  await run("qrcodes.delete.v1", { id: code.id });
  host.kv.set(`bin:${code.id}`, { ...(host.kv.get(`bin:${code.id}`) as object), at: null });
  const other = (await run("qrcodes.save.v1", { name: "Menu", kind: "text", text: "Soup" })).code;
  await run("qrcodes.delete.v1", { id: other.id });
  expect(kept()).toContain(`bin:${code.id}`);
  await run("qrcodes.restore.v1", { id: code.id });
  expect((await run("qrcodes.list.v1", {})).codes.map((c) => c.name)).toContain("Wi-Fi");
});

describe("a look of its own", () => {
  const look = { ink: "#1e40af", shape: "dots", sign: "heart", words: "Scan me" } as const;
  it("is drawn, kept with the code, changed, taken away and brought back", async () => {
    const { code } = await run("qrcodes.save.v1", { name: "Menu", text: "https://example.com", design: look });
    const made = await run("qrcodes.make.v1", { id: code.id });
    expect(made).toMatchObject({ text: "https://example.com", design: look }); expect(made.svg).toContain("Scan me"); expect(made.svg).toContain("#1e40af"); expect(made).not.toHaveProperty("warning");
    await run("qrcodes.change.v1", { id: code.id, text: "https://example.com/new" });
    expect(await run("qrcodes.make.v1", { id: code.id })).toMatchObject({ text: "https://example.com/new", design: look });
    const { undo } = await run("qrcodes.change.v1", { id: code.id, design: {} });
    const plain = await run("qrcodes.make.v1", { id: code.id });
    expect(plain).not.toHaveProperty("design"); expect(scan(plain.svg)).toBe("https://example.com/new");
    await host.run(worker, undo.action, undo.input);
    expect(await run("qrcodes.make.v1", { id: code.id })).toMatchObject({ design: look });
  });
  it("warns when a phone may not read it, and refuses what is wrong or does not fit", async () => {
    expect(await run("qrcodes.make.v1", { text: "a", design: { ink: "#dddddd" } })).toMatchObject({ warning: expect.stringContaining("too close") });
    await expect(run("qrcodes.save.v1", { text: "a", design: { ink: "blue" } })).rejects.toMatchObject({ code: "invalid_input", message: expect.stringContaining("#1d4ed8") });
    await expect(run("qrcodes.save.v1", { text: "a".repeat(200), design: { sign: "star" } })).rejects.toMatchObject({ code: "invalid_input" });
    expect(kept()).toEqual([]);
  });
  it("lets go of a stored look it does not know, and keeps the code", async () => {
    const { code } = await run("qrcodes.save.v1", { name: "Menu", text: "https://example.com" }), key = `code:${code.id}`;
    host.kv.set(key, { ...(host.kv.get(key) as object), design: { shape: "stars" } });
    const made = await run("qrcodes.make.v1", { id: code.id });
    expect(made.text).toBe("https://example.com"); expect(made).not.toHaveProperty("design");
  });
});

describe("qrcodes.linked.items.v1", () => {
  const ask = (input: Actions["qrcodes.linked.items.v1"]["input"], appId = "dev.mini.platform") => host.run<Actions["qrcodes.linked.items.v1"]["output"]>(worker, "qrcodes.linked.items.v1", input, { actor: { kind: "app", appId } as never });
  it("names a saved code and its kind, never what is in it, and answers no other app", async () => {
    const { code } = await run("qrcodes.save.v1", { name: "Guest", ...wifi });
    expect(await ask({ query: "guest" })).toEqual({ items: [{ key: `mine:${code.id}`, title: "Guest", kind: "QR code", detail: "Wi-Fi" }] });
    expect((await ask({ query: "correct" })).items).toEqual([]);
    await expect(ask({ query: "guest" }, "dev.acme.spy")).rejects.toBeTruthy();
  });
});

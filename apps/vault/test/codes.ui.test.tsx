// @vitest-environment happy-dom
// All 2FA codes on one screen, and a setup link or key put on a login.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/main";
import { AWAY_MS, readCodes, turn } from "../src/Codes";
import { fitting, grouped, readSetup, setupLine } from "../src/otpauth";
import type { Item } from "../src/core";
import { code, exported } from "./exported";
import { readQr, type ReadPicture } from "../src/qr";

type Row = { id: string; name: string; [k: string]: unknown };
const KEY = "JBSWY3DPEHPK3PXP";
const mock = vi.hoisted(() => ({ items: [] as Row[], calls: [] as unknown[][], fail: "", left: 25, round: 0, locked: false, on: {} as Record<string, (v: unknown) => void> }));
vi.mock("@mini/sdk", () => ({ mini: {
  ready: () => Promise.resolve(), on: (name: string, fn: (v: unknown) => void) => { mock.on[name] = fn; return () => {}; }, ui: { setTitle: () => {}, openView: () => {} }, cap: async () => ({}), kv: { get: async () => null, set: async () => {} },
  vault: {
    listStatus: async () => ({ locked: mock.locked, items: mock.locked ? [] : mock.items }), health: async () => ({ locked: false, logins: [], reused: [] }), status: async () => ({ locked: false }), create: async () => ({}), delete: async () => ({}),
    totpCodes: async () => { mock.calls.push(["codes"]); const n = mock.round++; return { codes: mock.items.filter(i => i.hasTotp).map((i, at) => i.id === "bad" ? { id: i.id, error: "unreadable" } : { id: i.id, code: `${n}${at}3456`, next: `${n + 1}${at}3456`, digits: 6, period: 30, secondsRemaining: n ? 30 : mock.left }) }; },
    setTotp: async (id: string, secret: string, opts: unknown) => { mock.calls.push(["set", id, secret, opts]); if (mock.fail) throw Object.assign(new Error("no"), { code: mock.fail }); mock.items = mock.items.map(i => i.id === id ? { ...i, hasTotp: true } : i); return mock.items.find(i => i.id === id); },
  },
} }));
const pictures = vi.hoisted(() => ({ answer: null as unknown }));
vi.mock("../src/qr", async original => ({ ...await original<typeof import("../src/qr")>(), readQr: vi.fn(async () => pictures.answer) }));
const must = <T,>(v: T | null | undefined, what = "that"): T => { if (v == null) throw new Error(`${what} is not on the page`); return v; };
const host = document.createElement("div"); document.body.append(host);
const written: string[] = [];
const flush = async () => { for (let n = 0; n < 3; n++) await act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); }); };
const find = (name: string) => [...document.querySelectorAll<HTMLElement>("button,[role=menuitem]")].find(b => b.getAttribute("aria-label") === name || b.textContent?.trim() === name);
const press = async (name: string) => { await act(async () => must(find(name), name).click()); await flush(); };
const digits = () => [...host.querySelectorAll(".code-digits")].map(d => d.textContent);
const typeKey = async (text: string) => { await act(async () => { const el = must(host.querySelector<HTMLInputElement>(".code-form .input-action input"), "key"); el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };
const send = async () => { await act(async () => { must(host.querySelector(".code-form"), "form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await flush(); };
const start = async () => { await act(async () => render(<App />, host)); await flush(); await press("More"); await press("2FA codes"); };
const later = async (ms: number) => { await act(async () => { vi.advanceTimersByTime(ms); }); await flush(); };

beforeEach(() => {
  vi.useFakeTimers({ now: 1_800_000_000_000, toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  localStorage.clear(); mock.calls = []; mock.fail = ""; mock.locked = false; mock.left = 25; mock.round = 0; written.length = 0;
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { written.push(t); } } });
  mock.items = [["m", "Mail", "ava", true], ["s", "Shop", "ava@shop.example", true], ["f", "Forum", "ava", false]].map(([id, name, username, hasTotp]) => ({ id, kind: "login", name, site: `https://${String(name).toLowerCase()}.example`, username, hasTotp }) as Row);
});
afterEach(() => { render(null, host); vi.useRealTimers(); });

it("reads a setup link or key and says why one cannot be used", () => {
  const read = readSetup(`otpauth://totp/Harbor%20Bank:ava@mail.example?secret=${KEY}&digits=8&period=60&algorithm=SHA-256&issuer=Harbor`);
  expect(read).toEqual({ ok: true, setup: { secret: `otpauth://totp/Harbor%20Bank:ava@mail.example?secret=${KEY}&digits=8&period=60&algorithm=SHA256&issuer=Harbor`, issuer: "Harbor", account: "ava@mail.example", digits: 8, period: 60, algorithm: "SHA256" } });
  expect(read.ok && setupLine(read.setup)).toBe("8 digits, a new code every 60 seconds, SHA256");
  expect(readSetup("jbsw y3dp-ehpk 3pxp")).toMatchObject({ ok: true, setup: { secret: KEY, digits: 6, period: 30 } });
  const why = (text: string) => { const r = readSetup(text); return r.ok ? "" : r.why; };
  expect(why("123 456")).toContain("looks like a code");
  expect(why(`otpauth://hotp/a?secret=${KEY}&counter=1`)).toContain("count up");
  expect(why(`otpauth://totp/a?secret=${KEY}&digits=7`)).toContain("codes of 7 digits");
  expect(why(`otpauth://totp/a?secret=${KEY}&algorithm=MD5`)).toContain("MD5");
  expect(why(`otpauth://totp/a?secret=${KEY}&secret=${KEY}`)).toContain("twice");
  expect(why("otpauth-migration://offline?data=x")).toContain("export of several codes");
  for (const text of ["hello world 1", "otpauth://totp/a?issuer=x", "https://a.example"]) expect(why(text)).not.toBe("");
  expect([grouped("123456"), grouped("12345678")]).toEqual(["123 456", "1234 5678"]);
});

it("offers the login that a setup fits, the likeliest first", () => {
  const login = (id: string, name: string, site: string, username: string, hasTotp = false) => ({ id, kind: "login", name, site, username, hasTotp }) as Item;
  const all = [login("a", "Mail", "https://mail.example", "ava"), login("b", "Harbor", "https://www.harborbank.example", "bo"), login("c", "Harbor", "https://harborbank.example", "ava", true), login("d", "Shop", "https://shop.example", "x")];
  expect(fitting({ issuer: "Harbor Bank", account: "ava" }, all).map(i => i.id)).toEqual(["c", "b", "a"]);
  expect(fitting({ issuer: "", account: "" }, all)).toEqual([]);
});

it("gives way to the next code when the time is over", () => {
  const codes = readCodes({ codes: [{ id: "a", code: "111111", next: "222222", period: 30, secondsRemaining: 5 }, { id: "b", error: "unreadable" }, null as never] }, 0);
  expect(turn(codes, 4_999)).toBeNull();
  expect(turn(codes, 5_000)?.get("a")).toMatchObject({ code: "222222", next: null, until: 35_000 });
  expect(turn(codes, 40_000)?.has("a")).toBe(false);
  expect(codes.get("b")).toBeNull();
});

it("shows every code from one call, copies one with a press, and moves with the arrows", async () => {
  await start();
  expect([digits(), mock.calls]).toEqual([["003 456", "013 456"], [["codes"]]]);
  await press("Copy the 2FA code for Shop, ava@shop.example");
  expect(written).toEqual(["013456"]);
  expect(host.querySelector(".code-list")?.textContent).toContain("Copied");
  const first = must(host.querySelector<HTMLElement>(".code-card")); first.focus();
  await act(async () => { first.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })); });
  expect(document.activeElement?.getAttribute("aria-label")).toContain("Shop");
  expect(host.querySelector(".code-next")).toBeNull();
  await later(16_000);
  expect(host.querySelector(".code-next")?.textContent).toBe("next 103 456");
  await later(9_500);
  expect(digits()).toEqual(["103 456", "113 456"]);
  expect(mock.calls.length).toBe(2);
});

it("tells a screen reader the digits of each code, one by one, and the new ones when they change", async () => {
  await start();
  const said = () => [...host.querySelectorAll(".code-card")].map(c => document.getElementById(c.getAttribute("aria-describedby") ?? "")?.textContent);
  expect(said()).toEqual(["0 0 3 4 5 6", "0 1 3 4 5 6"]);
  await later(25_500);
  expect(said()).toEqual(["1 0 3 4 5 6", "1 1 3 4 5 6"]);
  await act(async () => { window.dispatchEvent(new Event("blur")); }); await later(AWAY_MS);
  expect(host.querySelector(".code-card")?.hasAttribute("aria-describedby")).toBe(false);
});

it("covers the codes when the window was left for a while, and makes them again on the way back", async () => {
  await start();
  await act(async () => { window.dispatchEvent(new Event("blur")); }); await later(AWAY_MS - 1000);
  expect(digits()[0]).not.toContain("•");
  await later(1000);
  expect([digits(), host.textContent?.includes("Hidden while you are away")]).toEqual([["••• •••", "••• •••"], true]);
  await act(async () => { window.dispatchEvent(new Event("focus")); }); await flush();
  expect(digits()[0]).toContain("3 456");
});

it("puts a key on the login it fits, and asks for the replace in words", async () => {
  await start(); await press("Add code");
  await typeKey("not a key!"); await send();
  expect(host.querySelector(".code-form [role=alert]")?.textContent).toContain("not a setup key");
  // Back in the field, a screen reader says again what is wrong with it, and no more once it is put right.
  const field = must(host.querySelector(".code-form .input-action input")), wrong = () => document.getElementById(field.getAttribute("aria-describedby") ?? "")?.textContent;
  expect([field.getAttribute("aria-invalid"), wrong()]).toEqual(["true", expect.stringContaining("not a setup key")]);
  const link = `otpauth://totp/Forum:ava?secret=${KEY}&issuer=Forum`;
  await typeKey(link);
  expect(host.querySelector(".code-read")?.textContent).toContain("Forum · ava");
  await press("Add to Forum");
  expect(mock.calls.filter(c => c[0] === "set")).toEqual([["set", "f", link, { replace: false }]]);
  expect(host.querySelector(".code-fresh")?.textContent).toContain("Type this code on the site");
  expect(host.innerHTML).not.toContain(KEY);
  await press("Add code"); await typeKey(`otpauth://totp/Mail:ava?secret=${KEY}`);
  expect(host.textContent).toContain("Mail has 2FA codes already");
  mock.fail = "invalid_input"; await press("Replace its key");
  expect(mock.calls.at(-1)).toMatchObject(["set", "m", expect.any(String), { replace: true }]);
  expect(host.querySelector(".code-form [role=alert]")?.textContent).toContain("Mini cannot use this key");
});

it("starts a new login with the key when none fits", async () => {
  await start(); await press("Add code"); await typeKey(`otpauth://totp/Trains:eva?secret=${KEY}&issuer=Trains`);
  await act(async () => { must(host.querySelector<HTMLInputElement>('input[value="new"]')).click(); }); await flush();
  await press("Go on to the new login");
  expect(host.querySelector("#create-title")?.textContent).toBe("New item");
  expect(host.querySelector<HTMLInputElement>('[autocomplete="username"]')?.value).toBe("eva");
  expect(mock.calls.some(c => c[0] === "set")).toBe(false);
});

it("says so when a saved key cannot be read, and shows the others", async () => {
  mock.items.push({ id: "bad", kind: "login", name: "Old", site: "https://old.example", username: "", hasTotp: true });
  await start();
  expect(host.querySelector(".code-card.broken")?.textContent).toContain("cannot be read");
  expect(digits().length).toBe(2);
});

it("reads a chosen or pasted picture of the QR code, and says why one cannot be used", async () => {
  await start(); await press("Add code");
  const png = new File(["x"], "code.png", { type: "image/png" }), answer = (a: ReadPicture) => { pictures.answer = a; };
  const choose = async (file: File) => { const input = must(host.querySelector<HTMLInputElement>('.code-form input[type="file"]')); Object.defineProperty(input, "files", { configurable: true, value: [file] }); await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); }); await flush(); };
  answer({ ok: false, why: "Vault found no QR code in this picture." }); await choose(png);
  expect(host.querySelector(".code-form [role=alert]")?.textContent).toContain("found no QR code");
  answer({ ok: true, text: "https://shop.example" }); await choose(png);
  expect(host.querySelector(".code-form [role=alert]")?.textContent).toContain("not for setting up 2FA");
  answer({ ok: true, text: `otpauth://totp/Forum:ava?secret=${KEY}` });
  const paste = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { files: [png] } });
  await act(async () => { must(host.querySelector(".code-form")).dispatchEvent(paste); }); await flush();
  expect(vi.mocked(readQr).mock.calls.length).toBe(3);
  expect(host.querySelector(".code-read")?.textContent).toContain("Forum · ava");
  await press("Add to Forum");
  expect(mock.calls.filter(c => c[0] === "set").length).toBe(1);
  expect((await vi.importActual<typeof import("../src/qr")>("../src/qr")).PICTURE_TYPES).toContain("image/png");
});

it("adds several from an export after one press, leaves a login that has 2FA alone, and says what was skipped", async () => {
  mock.items.push({ id: "t", kind: "login", name: "Trains", site: "https://trains.example", username: "bo", hasTotp: false });
  await start(); await press("Add code");
  const names = ["Mail:ava", "Forum:ava", "Nowhere:ava"].map((name, i) => code({ name, key: [i + 1, 2, 3, 4, 5] }));
  await typeKey(exported([...names, code({ name: "Bank:ava", type: 1 })], { size: 2, index: 0 }));
  expect(host.textContent).toContain("4 codes in this export. 1 more picture belongs to it");
  pictures.answer = { ok: true, text: exported([code({ name: "Trains:bo", key: [7, 7, 7, 7, 7] })], { size: 2, index: 1 }) };
  const input = must(host.querySelector<HTMLInputElement>('.code-form input[type="file"]')); Object.defineProperty(input, "files", { configurable: true, value: [new File(["x"], "2.png", { type: "image/png" })] });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); }); await flush();
  const ticks = () => [...host.querySelectorAll<HTMLInputElement>(".code-tick input")].map(t => t.checked);
  expect(ticks()).toEqual([false, true, false, true]);
  expect(host.querySelector(".code-row")?.textContent).toContain("has 2FA already, so it is left alone");
  // Two for one login cannot be added.
  const select = must(host.querySelectorAll<HTMLSelectElement>(".code-row select")[2]);
  await act(async () => { select.value = "f"; select.dispatchEvent(new Event("change", { bubbles: true })); }); await flush();
  expect([host.textContent?.includes("Two codes are for this login"), must(host.querySelector<HTMLButtonElement>(".code-many .btn.primary")).disabled]).toEqual([true, true]);
  await act(async () => { select.value = ""; select.dispatchEvent(new Event("change", { bubbles: true })); }); await flush();
  expect(mock.calls.some(c => c[0] === "set")).toBe(false);
  await press("Add 2 codes");
  expect(mock.calls.filter(c => c[0] === "set").map(c => [c[1], c[3]])).toEqual([["f", { replace: false }], ["t", { replace: false }]]);
  const said = must(host.querySelector(".code-many")).textContent ?? "";
  for (const line of ["2 codes added", "3 codes not added", "Mail · ava: Mail has 2FA already.", "Nowhere · ava: no login was chosen.", "Bank · ava: its codes count up"]) expect(said).toContain(line);
  expect(host.querySelector('.code-form input[type="file"]')).toBeNull();
  await press("Close adding a code");
  expect(digits().length).toBe(4);
});

it("covers a setup key while Vault is hidden or locked, and has it back as it was typed", async () => {
  const away = async () => { await act(async () => mock.on.visibility?.(false)); await flush(); }, back = async () => { await act(async () => mock.on.visibility?.(true)); await flush(); };
  const field = () => host.querySelector<HTMLInputElement>(".code-form .input-action input");
  await start(); await press("Add code"); await typeKey(KEY);
  await act(async () => must(host.querySelector<HTMLInputElement>('.code-option input[value="new"]')).click()); await press("Show the key");
  await away();
  expect(field()).toBeNull();
  await back();
  expect([field()?.value, field()?.type, host.querySelector<HTMLInputElement>('.code-option input[value="new"]')?.checked]).toEqual([KEY, "password", true]);
  mock.locked = true; await away(); await back();
  expect(field()).toBeNull();
  expect(host.innerHTML).not.toContain(KEY);
  expect(host.textContent).toContain("The 2FA code you were adding is still here once you unlock it.");
  mock.locked = false; await press("Refresh");
  expect(field()?.value).toBe(KEY);
  // Closed by the person, it is gone.
  await press("Close adding a code"); await press("Add code");
  expect(field()?.value).toBe("");
});

it("keeps the keyboard on the card when adding the first code is given up, so Escape closes it next", async () => {
  mock.items = mock.items.map(i => ({ ...i, hasTotp: false }));
  await start(); await press("Add code");
  const pressEscape = async () => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await flush(); };
  await pressEscape();
  expect([host.querySelector("#codes-title")?.textContent, document.activeElement?.textContent]).toEqual(["2FA codes", "Add code"]);
  await pressEscape();
  expect(host.querySelector("#codes-title")).toBeNull();
});

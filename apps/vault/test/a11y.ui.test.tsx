// @vitest-environment happy-dom
// What a screen reader is told in Vault: which item is open, what a save, delete or search did, and whether a secret is hidden.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { App } from "../src/main";

const mock = vi.hoisted(() => ({ items: [] as { id: string; kind: string; name: string; site?: string; hasTotp: boolean }[], create: vi.fn(), totp: vi.fn() }));
vi.mock("@mini/sdk", () => ({ mini: {
  ready: () => Promise.resolve(), on: () => () => {}, ui: { setTitle: () => {} },
  vault: { listStatus: async () => ({ locked: false, items: mock.items }), create: (...a: unknown[]) => mock.create(...a), delete: async () => ({}), totpCode: (...a: unknown[]) => mock.totp(...a) },
} }));

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not on the page"); return v; };
const host = document.createElement("div"); document.body.append(host);
const flush = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
const button = (name: string) => must([...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === name));
const press = async (el: HTMLElement) => { await act(async () => el.click()); await flush(); };
const said = () => host.querySelector('main > .sr-only[role="status"]')?.textContent;
const rows = () => [...host.querySelectorAll<HTMLButtonElement>(".item")];
const start = async () => { await act(async () => render(<App />, host)); await flush(); };

beforeEach(() => {
  localStorage.clear();
  mock.items = [
    { id: "v1", name: "Work", kind: "login", site: "example.com", hasTotp: true },
    { id: "v2", name: "Work", kind: "api_key", site: "example.com", hasTotp: false },
  ];
});
afterEach(() => { render(null, host); vi.useRealTimers(); mock.create.mockReset(); mock.totp.mockReset(); });

it("lists the items with their kind, the open one marked and announced", async () => {
  await start();
  expect(host.querySelector("h1")?.textContent).toBe("Vault");
  expect(host.querySelectorAll('ul[role="list"][aria-label="Items"] > li')).toHaveLength(2);
  expect(rows().map((r) => r.textContent)).toEqual([expect.stringMatching(/^Work, Login, example/), expect.stringMatching(/^Work, API key, example/)]);
  await press(must(rows()[1]));
  expect(rows().map((r) => r.getAttribute("aria-current"))).toEqual([null, "true"]);
  expect(said()).toBe("Showing details of Work.");
  expect(host.querySelector(".detail")?.getAttribute("aria-label")).toBe("Item details: Work");
});

it("asks before a delete and says when it is done", async () => {
  await start();
  await press(must(rows()[0]));
  await press(button("Delete"));
  expect(said()).toBe("Delete Work permanently? Choose Confirm delete or Cancel.");
  await press(button("Confirm delete"));
  expect(said()).toBe("Work is about to be deleted. Choose Undo to keep it.");
  await press(button("Delete now"));
  expect(said()).toBe("Work deleted.");
});

it("says how many items a search found once the typing rests", async () => {
  vi.useFakeTimers();
  await start();
  const box = must(host.querySelector<HTMLInputElement>('input[type="search"]'));
  const type = (v: string) => act(async () => { box.value = v; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await type("wor");
  expect(said()).toBe("");
  await act(async () => { vi.advanceTimersByTime(700); });
  expect(said()).toBe("2 of 2 items shown.");
  await type("zzz");
  await act(async () => { vi.advanceTimersByTime(700); });
  expect(said()).toBe("No items match.");
});

it("reads a 2FA code out digit by digit and not its countdown", async () => {
  vi.useFakeTimers();
  mock.totp.mockResolvedValue({ code: "123456", period: 30, secondsRemaining: 20 });
  await start();
  await press(must(rows()[0]));
  const line = () => host.querySelector('.totp-card [role="status"]')?.textContent;
  expect(line()).toBe("");
  await press(button("Show 2FA code"));
  expect(line()).toBe("2FA code 1 2 3 4 5 6. 20 seconds left.");
  await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
  expect(line()).toBe("2FA code 1 2 3 4 5 6. 20 seconds left.");
  expect(host.querySelector(".totp-code")?.hasAttribute("aria-live")).toBe(false);
});

it("says a generated secret is hidden, and that a new one was made", async () => {
  vi.useFakeTimers();
  localStorage.setItem("vault.generator.open", "1");
  await start();
  const secret = must(host.querySelector<HTMLInputElement>('[aria-label="Generated secret"]'));
  const hint = () => document.getElementById(secret.getAttribute("aria-describedby") ?? "")?.textContent;
  expect(hint()).toMatch(/^Hidden\./);
  expect(host.querySelector(".strength")?.textContent).toBe("Strength: Excellent");
  await press(button("Generate again"));
  await act(async () => { vi.advanceTimersByTime(60); });
  expect(said()).toBe("New password made. Strength: Excellent.");
  await press(must(host.querySelector<HTMLElement>('[aria-label="Reveal generated secret"]')));
  expect(hint()).toBeUndefined();
});

it("says an import once per step, not once per login", async () => {
  mock.items = [];
  let finish: () => void = () => {};
  mock.create.mockImplementationOnce(async () => ({ id: "a" })).mockImplementationOnce(() => new Promise((ok) => { finish = () => ok({ id: "b" }); }));
  await start();
  await press(button("Bring in passwords from a browser"));
  const line = () => host.querySelector('.transfer-card > .sr-only[role="status"]')?.textContent;
  expect(line()).toBe("");
  const input = must(host.querySelector<HTMLInputElement>('input[type="file"]'));
  const file = new File(["name,url,username,password\nA,https://a.example,x,pw1\nB,https://b.example,y,pw2\n"], "passwords.csv", { type: "text/csv" });
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  await vi.waitFor(() => expect(line()).toBe("2 logins ready to import."));
  await press(button("Import 2 logins"));
  expect(host.querySelector(".transfer-card")?.textContent).toContain("Adding 2 of 2");
  expect(line()).toBe("Adding 2 logins…");
  expect(host.querySelectorAll('.transfer-card [role="status"]')).toHaveLength(1);
  finish();
  await vi.waitFor(() => expect(line()).toBe("Import finished. Added 2 of 2 rows."));
});

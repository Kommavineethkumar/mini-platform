// @vitest-environment happy-dom
// What moves in Vault (src/motion.ts): what comes in settles and makes room, and nothing that can hold a secret stays for a fade.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/main";

const mock = vi.hoisted(() => ({ items: [] as { id: string; kind: string; name: string; site?: string; hasTotp?: boolean }[] }));
vi.mock("@mini/sdk", () => ({ mini: {
  ready: () => Promise.resolve(), on: () => () => {}, ui: { setTitle: () => {} }, intents: { send: async () => ({ ok: true }) },
  vault: { listStatus: async () => ({ items: mock.items, locked: false }), create: async () => ({}), delete: async (id: string) => ({ ok: true, id }), totpCode: async () => ({ code: "123456", digits: 6, period: 30, secondsRemaining: 20 }) },
} }));

const host = document.body.appendChild(document.createElement("div"));
let played: string[] = [];
const animate = HTMLElement.prototype.animate, rect = HTMLElement.prototype.getBoundingClientRect;
beforeEach(() => {
  played = [];
  HTMLElement.prototype.animate = function (this: HTMLElement, frames: unknown) { played.push(`${this.className}${JSON.stringify(frames).includes("translate(0px, ") ? " slides" : ""}`); return { cancel() {}, finish() {}, effect: null, onfinish: null, oncancel: null } as unknown as Animation; };
  // Everything stands 4 px under what comes before it in the document.
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const y = [...document.querySelectorAll("*")].indexOf(this) * 4;
    return { x: 0, y, left: 0, top: y, right: 100, bottom: y + 4, width: 100, height: 4 } as DOMRect;
  };
  document.documentElement.removeAttribute("data-motion"); document.documentElement.removeAttribute("data-motion-off");
});
afterEach(async () => { await act(async () => render(null, host)); HTMLElement.prototype.animate = animate; HTMLElement.prototype.getBoundingClientRect = rect; });
const settle = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 1)); });
const start = async () => {
  mock.items = ["Bank", "Library", "Mail"].map((name, i) => ({ id: `v${i}`, kind: "login", name, site: `https://${name.toLowerCase()}.example`, hasTotp: i === 0 }));
  await act(async () => render(<App />, host)); await settle();
  played = [];
};
const press = async (name: string) => {
  const all = [...document.querySelectorAll<HTMLElement>("button")].filter((b) => !b.closest("[inert]"));
  const hit = all.find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name) ?? all.find((b) => b.classList.contains("item") && b.textContent?.includes(name));
  if (!hit) throw new Error(`no ${name}`);
  await act(async () => hit.click()); await settle();
};
const copies = () => [...document.querySelectorAll("[data-exit]")];

it("settles the details of an item, and of the next one, and closes them without a picture of what they showed", async () => {
  await start();
  await press("Bank");
  expect(played).toEqual(["detail"]);
  await press("Show 2FA code");
  expect(host.querySelector(".totp-code")?.textContent).toBe("123 456");
  played = [];
  await press("Library");
  expect(played).toEqual(["detail"]);
  expect(document.body.textContent).not.toContain("123 456");
  await press("Close item details");
  expect(copies()).toEqual([]);
});

it("drops the form in and the list makes room, and what was typed is gone with the form", async () => {
  await start();
  await press("New item");
  expect(played).toEqual(expect.arrayContaining(["create-card", "browse slides"]));
  played = [];
  await press("API key");
  expect(played).toHaveLength(1);
  const key = host.querySelector<HTMLInputElement>(".create-card input[type=password]");
  await act(async () => { if (key) { key.value = "made-up"; key.dispatchEvent(new Event("input", { bubbles: true })); } });
  await press("Close new item form");
  await press("Discard it");
  expect(host.querySelector(".create-card")).toBeNull();
  expect(copies()).toEqual([]);
  expect(played).toContain("browse slides");
});

it("lets a deleted item fade while the rest close up, and Undo brings it back among them", async () => {
  await start();
  await press("Library"); await press("Delete");
  played = [];
  await press("Confirm delete");
  expect(played).toEqual(expect.arrayContaining(["held-delete", "item-row slides"]));
  // The picture of the row says a name and a site, as the list did.
  expect(copies().map((c) => c.textContent)).toEqual(["Library, Login, library.example"]);
  played = [];
  await press("Undo");
  expect(played).toEqual(expect.arrayContaining(["item-row selected", "detail"]));
});

it("moves nothing with motion off", async () => {
  document.documentElement.setAttribute("data-motion", "reduced"); document.documentElement.setAttribute("data-motion-off", "");
  await start();
  await press("Bank"); await press("Delete"); await press("Confirm delete"); await press("New item");
  expect(played).toEqual([]);
  expect(copies()).toEqual([]);
});

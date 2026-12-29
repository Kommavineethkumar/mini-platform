// @vitest-environment happy-dom
// The notice over an open app that someone made in Builder: a newer version to take, or one that waits for what is being typed.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ShellApp } from "../api/client";

const start = vi.fn(async () => undefined);
vi.mock("../state/updates", async (real) => ({ ...await real<object>(), startUpdate: start, wireUpdates: () => undefined }));
const { FrameUpdate } = await import("./FrameUpdate");
const { updateOffers, updatingApps } = await import("../state/updates");
const { heldUpdates, openNow, setHeldUpdate } = await import("../state/updateHold");

const app = (id = "com.acme.crm-ab12cd", version = "1.0.1", source = "portal:p1") => ({ id, version, enabled: true, source, manifest: { id, name: "Leads", version, publisher: { id: "acme" } } }) as unknown as ShellApp;
const offer = (to: string, over: object = {}) => ({ appId: "com.acme.crm-ab12cd", from: "1.0.1", to, added: [], removed: [], source: "portal:p1", ...over });
let root: HTMLDivElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); start.mockClear(); });
afterEach(() => { act(() => render(null, root)); root.remove(); updateOffers.value = {}; updatingApps.value = new Set(); setHeldUpdate("i1", false); });
const show = (a = app()) => act(() => { render(h(FrameUpdate, { id: "i1", app: a }), root); });
const offers = (to: string, over: object = {}, id = "com.acme.crm-ab12cd") => act(() => { updateOffers.value = { [id]: offer(to, over) as never }; });
const said = () => root.textContent ?? "";
const press = (label: string) => act(() => { const b = [...root.querySelectorAll("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent) === label); if (!b) throw new Error(`no ${label} in ${said()}`); b.click(); });

it("says a newer version is here, what is new in it, and that everything stays; Update takes it", () => {
  show();
  expect(said()).toBe("");
  offers("1.0.2", { whatsNew: "Due dates.\nExport to a sheet.\nThird thing." });
  expect(said()).toContain("A newer version of Leads is here");
  expect(said()).toContain("Due dates.");
  expect(said()).toContain("Export to a sheet.");
  expect(said()).not.toContain("Third");
  expect(said()).toContain("What everyone put in stays.");
  press("Update");
  expect(start).toHaveBeenCalledWith("com.acme.crm-ab12cd", expect.objectContaining({ to: "1.0.2" }));
});

it("says what the app was called, when its next version has another name", () => {
  show({ ...app(), nameBefore: "Contacts" } as ShellApp); offers("1.0.9");
  expect(said()).toContain("A newer version of Leads is here");
  expect(said()).toContain("It was called Contacts until now.");
});

it("asks to look first when the new version wants more", () => {
  show(); offers("1.0.3", { added: ["net.fetch"] });
  expect(said()).toContain("It asks for more access");
  press("Review");
  expect(start).toHaveBeenCalledOnce();
});

it("stays away after Later, until a newer one comes", () => {
  show(); offers("1.0.4");
  press("Later");
  expect(said()).toBe("");
  offers("1.0.5");
  expect(said()).toContain("A newer version");
});

it("says nothing over other apps, which offer an update beside their name", () => {
  show(app("dev.mini.notes")); offers("2.0.0", {}, "dev.mini.notes");
  expect(said()).toBe("");
});

it("says that a version waits for what is being typed, and opens it now when asked to", () => {
  act(() => setHeldUpdate("i1", true));
  show(app("dev.mini.notes"));
  expect(said()).toContain("It opens when you finish what you are writing.");
  press("Open it now");
  expect(openNow.value.has("i1")).toBe(true);
  expect(heldUpdates.value.has("i1")).toBe(true);
  expect(said()).toBe("");
});

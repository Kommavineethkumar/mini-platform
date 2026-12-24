// @vitest-environment happy-dom
// The Share window with the keyboard alone. It opens outside every page (from Builder), so no page looks after its focus: buttons that
// go with their own press, or are off while the Portal answers, must not leave the keyboard on the page behind.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { apps } from "../../state/store";
import { ShareApp } from "./ShareApp";

const ID = "com.asha.lunch";
const pkg = { appId: ID, name: "Team lunch", version: "1.0.2", base64: "UEsDBA==" };
const tree = { local: [], accounts: [{ id: "acc", portalUrl: "https://p.example", user: { id: "me", name: "Asha", email: "a@x" }, orgs: [{ id: "org_1", name: "Acme", role: "member", workspaces: [{ id: "acc/ws_1", name: "Sales", role: "member", projects: [] }] }] }], active: { account: "acc", org: "org_1", workspace: "acc/ws_1" } } as never;
const waiting = { id: "l2", version: "1.0.2", status: "pending", scopeKind: "workspace", scopeId: "ws_1", requestedBy: { id: "me" }, requestedAt: 1 };

let root: HTMLElement, versions: object[], fails: number, removing: () => Promise<object>;
beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  versions = []; fails = 0; apps.value = [];
  removing = async () => { versions = []; return {}; };
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  vi.spyOn(api, "portal").mockImplementation((async (_a: string, method: string, path: string) => {
    if (method !== "GET") return removing();
    if (fails > 0) { fails--; throw new Error("No answer."); }
    if (path.endsWith("/members")) return { members: [{ userId: "me", name: "Asha" }, { userId: "u_r", name: "Ravi", email: "r@x" }] };
    if (path === "health") return { features: ["listing.people"] };
    return { versions };
  }) as never);
});
afterEach(() => { act(() => render(null, root)); root.remove(); document.body.replaceChildren(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const settle = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); });
const open = async () => { act(() => render(h(ShareApp, { pkg, tree, onClose: () => {}, toast: () => {} }), root)); await settle(); };
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === label);
const press = async (label: string) => { const b = button(label); if (!b) throw new Error(`no "${label}"`); b.focus(); act(() => b.click()); };
const at = () => document.activeElement as HTMLElement;
/** A browser takes the keyboard off a button that is turned off; the test page leaves it there. */
const dropOff = () => { const b = at() as HTMLButtonElement; b.disabled = false; b.blur(); b.disabled = true; expect(at()).toBe(document.body); };

it("Take it back goes on to the first choice of the form, inside the window", async () => {
  versions = [{ version: "1.0.2", sha256: "x", listings: [waiting] }];
  await open();
  await press("Take it back");
  await settle();
  expect(button("Take it back")).toBeUndefined();
  expect(at().closest('[role="dialog"]')).not.toBeNull();
  expect(at().tagName).toBe("INPUT");
});

it("a Take it back that did not work keeps the keyboard", async () => {
  versions = [{ version: "1.0.2", sha256: "x", listings: [waiting] }];
  let fail = (_e: Error) => {};
  removing = () => new Promise((_, no) => { fail = no; });
  await open();
  await press("Take it back");
  expect(button("Take it back")?.disabled).toBe(true);
  dropOff();
  fail(new Error("No answer."));
  await settle();
  expect(at()).toBe(button("Take it back"));
});

it("Try again keeps the keyboard in the window, and then starts at the form", async () => {
  fails = 9;
  await open();
  expect(button("Try again")).toBeDefined();
  fails = 0;
  await press("Try again");
  await act(async () => { await Promise.resolve(); });
  expect(at().closest('[role="dialog"]')).not.toBeNull();
  await settle();
  expect(button("Try again")).toBeUndefined();
  expect(at().tagName).toBe("INPUT");
});

// @vitest-environment happy-dom
// A form on an admin's page is read again whenever something in the organisation changes. What the person typed and has not saved
// stays through that, also when a teammate saved the same form meanwhile, and then they are told.
import { render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({ answer: {} as Record<string, unknown>, saved: [] as unknown[][], refuse: undefined as unknown }));
const read = (name: string) => async () => structuredClone(world.answer[name]);
const write = (name: string) => async (...a: unknown[]) => { world.saved.push([name, ...a]); if (world.refuse) { const e = world.refuse; world.refuse = undefined; throw e; } return structuredClone(world.answer[name]); };
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  policies: read("policies"), saveDraftPolicy: write("saveDraft"), publishPolicy: write("publish"),
  sso: read("sso"), putSso: write("putSso"), workspaces: async () => [{ id: "ws1", name: "Studio" }],
  idpMappings: read("mappings"), putIdpMappings: write("putMappings"),
  orgFederation: read("federation"), putOrgFederation: write("putFederation"), snapshotStorage: read("storage"),
}));
vi.mock("./host", async (orig) => ({
  ...(await orig<typeof import("./host")>()),
  mini: { context: { workspace: "w1" }, on: () => () => {}, kv: { get: async () => undefined, set: async () => {}, list: async () => [], delete: async () => {} } },
}));
vi.mock("./sections/PolicyRead", () => ({ usePolicyReadSwitch: () => false, PolicyReadsAs: () => null }));
vi.mock("./session", () => ({ useSession: () => session, useLive: () => {} }));
const session = { account: "acct", role: "admin", me: { user: { id: "u1", name: "Uma" } }, people: [], badges: { members: 4 }, org: { id: "acme", name: "Acme", workspaces: [] }, nav: { section: "policies", params: {} } };

const { Policies } = await import("./sections/Policies");
const { SsoSection } = await import("./sections/Governance");
const { IdentityGroupsSection } = await import("./sections/IdentityGroups");
const { FederationSettings } = await import("./sections/FederationSettings");

const { ToastHost } = await import("./kitx");

const root = document.body.appendChild(document.createElement("div"));
beforeEach(() => { world.saved = []; });
afterEach(() => { act(() => render(null, root)); });
const settle = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); });
const open = async (page: ComponentChildren) => { await act(async () => { render(page, root); }); await settle(); };
/** Somebody in the organisation changed something. */
const changed = async () => { await act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["tasks", "policy"] } })); }); await settle(); };
const box = <T extends HTMLElement = HTMLInputElement>(label: string): T => {
  const at = [...root.querySelectorAll<HTMLElement>("input, textarea")].find((e) => e.getAttribute("aria-label") === label || (e as HTMLInputElement).labels?.[0]?.textContent?.startsWith(label));
  if (!at) throw new Error(`no ${label}`);
  return at as T;
};
const type = async (label: string, value: string) => { await act(async () => { const el = box(label); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const button = (label: string) => { const b = [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim() === label); if (!b) throw new Error(`no ${label}`); return b; };
const press = async (label: string) => { await act(async () => { button(label).click(); }); await settle(); };

const row = (title: string) => [...root.querySelectorAll<HTMLElement>("[data-policy-row]")].find((r) => r.textContent?.startsWith(title));
const flip = async (title: string) => { await act(async () => { row(title)?.querySelector<HTMLElement>('[role="switch"]')?.click(); }); };
const published = (version: number, json: object, publishedAt = version) => ({ area: "agent", version, isDraft: false, json, publishedAt });

it("a policy keeps an unsaved change while the rest of the organisation goes on", async () => {
  world.answer.policies = [published(2, { allowFull: true })];
  await open(<Policies />);
  await flip("Make changes in Mini");
  await changed();
  expect(row("Make changes in Mini")?.textContent).toContain("Will change: off, was on");
});

it("a policy that a teammate published meanwhile does not take an unsaved change away, and saving is made from what was read", async () => {
  world.answer.policies = [published(2, { allowFull: true })];
  await open(<Policies />);
  await flip("Make changes in Mini");
  world.answer.policies = [published(3, { allowFull: true, allowAuto: false }, 30)];
  await changed();
  expect(row("Make changes in Mini")?.textContent).toContain("Will change: off, was on");
  // Made from version 2, so that the portal says that version 3 came first.
  await press("Save draft");
  expect(world.saved).toEqual([["saveDraft", "acme", "agent", expect.objectContaining({ allowFull: false }), 2]]);
});

it("a policy that nobody is changing here shows a teammate's, and a saved draft is what the form goes on from", async () => {
  world.answer.policies = [published(2, { allowFull: true })];
  await open(<Policies />);
  world.answer.policies = [published(3, { allowFull: true, allowAuto: false }, 30)];
  await changed();
  expect(root.textContent).toContain("Published v3");
  await flip("Make changes in Mini");
  const draft = { area: "agent", version: 4, isDraft: true, json: { allowFull: false, allowAuto: false }, publishedAt: 40 };
  world.answer.saveDraft = { policy: draft };
  world.answer.policies = [published(3, { allowFull: true, allowAuto: false }, 30), draft];
  await press("Save draft");
  expect(root.textContent).toContain("Draft: 1 change");
  expect(root.textContent).not.toContain("Unsaved edits");
  await flip("Make changes in Mini");
  await press("Save draft");
  expect(world.saved.at(-1)?.at(-1)).toBe(40);
});

it("an unsaved change in one policy area is still there after a look at another", async () => {
  world.answer.policies = [published(2, { allowFull: true })];
  await open(<Policies />);
  await flip("Make changes in Mini");
  const area = (id: string) => act(async () => { root.querySelector<HTMLElement>(`button[data-area="${id}"]`)?.click(); });
  await area("devices");
  expect(root.textContent).not.toContain("Unsaved edits");
  await area("agent");
  expect(row("Make changes in Mini")?.textContent).toContain("Will change: off, was on");
  expect(root.textContent).toContain("Unsaved edits");
});

const sso = (o: object = {}) => ({ enabled: false, issuer: "https://login.acme.test", authorizationEndpoint: "", tokenEndpoint: "", clientId: "mini", clientSecretSet: true, defaultRole: "member", jitProvisioning: true, ...o });
it("single sign-on keeps what was typed, and takes a teammate's change of what was not touched", async () => {
  world.answer.sso = sso();
  await open(<SsoSection editable />);
  await type("Client ID", "mini-two");
  await type("Client secret", "hush");
  world.answer.sso = sso({ issuer: "https://new.acme.test" });
  await changed();
  expect([box("Client ID").value, box("Client secret").value, box("Issuer URL").value]).toEqual(["mini-two", "hush", "https://new.acme.test"]);
  expect(root.textContent).not.toContain("A teammate changed this");
  world.answer.sso = sso({ issuer: "https://new.acme.test", clientId: "mini-three" });
  await changed();
  expect(box("Client ID").value).toBe("mini-two");
  expect(root.textContent).toContain("Client ID: mini-three");
  world.answer.putSso = sso({ issuer: "https://new.acme.test", clientId: "mini-two" });
  await press("Save single sign-on");
  // A secret that was sent does not stay in the page.
  expect([box("Client ID").value, box("Client secret").value]).toEqual(["mini-two", ""]);
});

it("group mappings keep a row that is being written, and say when a teammate changed them meanwhile", async () => {
  world.answer.mappings = [{ group: "eng", workspaceId: "ws1", role: "member" }];
  await open(<IdentityGroupsSection editable />);
  await type("Provider group", "engineering");
  await changed();
  expect(box("Provider group").value).toBe("engineering");
  expect(root.textContent).not.toContain("teammate");
  world.answer.mappings = [{ group: "eng", workspaceId: "ws1", role: "viewer" }];
  await changed();
  expect(box("Provider group").value).toBe("engineering");
  expect(root.textContent).toContain("A teammate changed the saved mappings");
});

/** What the portal answers when a teammate saved first (docs/PORTAL_API.md § Two people in one form). */
const first = (conflicts: object) => ({ code: "conflict", status: 409, message: "A teammate changed it.", detail: { reason: "field_conflict", field: Object.keys(conflicts)[0], conflicts } });
it("single sign-on that a teammate saved first is not written over: it is shown, and what was typed is still here", async () => {
  world.answer.sso = sso();
  await open(<><SsoSection editable /><ToastHost /></>);
  await type("Client ID", "mini-two");
  world.answer.sso = sso({ clientId: "mini-three", issuer: "https://new.acme.test" });
  world.refuse = first({ clientId: "mini-three" });
  await press("Save single sign-on");
  expect(world.saved[0]).toEqual(["putSso", "acme", expect.objectContaining({ clientId: "mini-two" }), expect.objectContaining({ clientId: "mini", issuer: "https://login.acme.test" })]);
  expect(document.body.textContent).toContain("Not saved: a teammate saved a change first.");
  expect(root.textContent).toContain("Client ID: mini-three");
  expect([box("Client ID").value, box("Issuer URL").value]).toEqual(["mini-two", "https://new.acme.test"]);
  // Seen: the next one is made from theirs.
  world.answer.putSso = sso({ clientId: "mini-two", issuer: "https://new.acme.test" });
  await press("Save single sign-on");
  expect(world.saved[1]![3]).toEqual(expect.objectContaining({ clientId: "mini-three", issuer: "https://new.acme.test" }));
});

it("a new client secret is not written over one that a teammate saved first, and says so", async () => {
  world.answer.sso = sso({ updatedAt: 1 });
  await open(<><SsoSection editable /><ToastHost /></>);
  await type("Client secret", "hush");
  world.answer.sso = sso({ updatedAt: 2 });
  world.refuse = first({ updatedAt: 2 });
  await press("Save single sign-on");
  expect(world.saved[0]).toEqual(["putSso", "acme", expect.objectContaining({ clientSecret: "hush" }), expect.objectContaining({ updatedAt: 1 })]);
  expect(root.textContent).toContain("Client secret: it may be a new one");
  expect(box("Client secret").value).toBe("hush");
  world.answer.putSso = sso({ updatedAt: 3 });
  await press("Save single sign-on");
  expect(world.saved[1]![3]).toEqual(expect.objectContaining({ updatedAt: 2 }));
  expect([box("Client secret").value, root.textContent?.includes("it may be a new one")]).toEqual(["", false]);
  // Also when the page heard of it before anybody pressed Save.
  await type("Client secret", "hush");
  world.answer.sso = sso({ updatedAt: 4 });
  await changed();
  expect(root.textContent).toContain("Client secret: it may be a new one");
});

it("group mappings that a teammate saved first are not written over, and what was typed is still here", async () => {
  const mapped = (role: string) => [{ group: "eng", workspaceId: "ws1", role }];
  world.answer.mappings = mapped("member");
  await open(<IdentityGroupsSection editable />);
  await type("Provider group", "engineering");
  world.answer.mappings = mapped("viewer");
  world.refuse = first({ mappings: mapped("viewer") });
  await press("Save mappings");
  expect(world.saved[0]).toEqual(["putMappings", "acme", [{ group: "engineering", workspaceId: "ws1", role: "member" }], "acct", mapped("member")]);
  expect(box("Provider group").value).toBe("engineering");
  expect(root.textContent).toContain("A teammate changed the saved mappings");
  await press("Save mappings");
  expect(world.saved[1]!.at(-1)).toEqual(mapped("viewer"));
});

const federation = (allow: string[], updatedAt: number, deny: string[] = []) => ({ portal: { enabled: true, host: "acme.test" }, policy: { enabled: true, allow, deny, updatedAt }, canEdit: true });
it("whom the organisation exchanges mail with keeps what was typed, and shows a teammate's where both changed it", async () => {
  world.answer.federation = federation(["one.test"], 1);
  await open(<FederationSettings />);
  await type("Allow", "one.test\ntwo.test");
  await changed();
  expect(box("Allow").value).toBe("one.test\ntwo.test");
  world.answer.federation = federation(["one.test"], 2, ["bad.test"]);
  await changed();
  expect([box("Allow").value, box("Deny (wins over allow)").value]).toEqual(["one.test\ntwo.test", "bad.test"]);
  expect(root.textContent).not.toContain("A teammate changed this");
  world.answer.federation = federation(["three.test"], 3, ["bad.test"]);
  await changed();
  expect(box("Allow").value).toBe("one.test\ntwo.test");
  expect(root.textContent).toContain("A teammate changed this while you had it open.");
  expect(root.textContent).toContain("Allow: three.test");
  await press("Save federation settings");
  expect(world.saved.at(-1)).toEqual(["putFederation", "acme", { enabled: true, allow: ["one.test", "two.test"], deny: ["bad.test"] }, 3]);
});

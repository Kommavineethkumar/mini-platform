// @vitest-environment happy-dom
// The Invited tab: a link made here can be copied again, an older one is made anew, and either can be taken back.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Members } from "./sections/Members";
import { ConfirmHost, ToastHost } from "./kitx";
import { clearPortalGetCache, setAccount } from "./portal";

const fx = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], sent: [] as string[], noUrl: false, refuse: null as null | { status: number; code: string; message: string } }));
const invite = (id: string, over: Record<string, unknown> = {}) => ({ id, orgId: "org", email: `${id}@acme.test`, role: "member", workspaceIds: [], projectIds: [], status: "pending", createdAt: 1, createdBy: { id: "me", name: "Me" }, ...over });
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<typeof import("@mini/sdk")>()), mini: {
  on: () => () => {}, ui: {}, visible: true, onActive: () => () => {}, activeInterval: () => () => {}, context: { account: "acct", org: "org", workspace: "acct/ws" },
  kv: { get: async () => undefined, compareExchange: async () => true },
  request: async (method: string, path: string, body?: unknown) => reply(method, `/${path.split("/").slice(5).join("/")}`, body),
  portal: { request: async (_: string, method: string, path: string, body?: unknown) => reply(method, path, body) },
} }));
const reply = (method: string, path: string, body?: unknown) => {
  if (method !== "GET") fx.sent.push(`${method} ${path}`);
  if (method === "GET" && path.endsWith("/invites")) return { invites: fx.rows };
  if (method === "POST" && path.endsWith("/replacement")) {
    if (fx.refuse) throw fx.refuse;
    const old = path.split("/").at(-2) ?? "";
    const made = invite(`${old}-2`, { email: `${old}@acme.test` });
    fx.rows = [made, ...fx.rows.map((r) => (r.id === old ? { ...r, status: "revoked", revokedAt: 5 } : r))];
    return { invite: made, token: "t", url: `https://p.test/i/${old}-2` };
  }
  if (method === "POST" && path.endsWith("/invites")) {
    const made = invite("fresh", { email: (body as { email: string }).email });
    fx.rows = [made, ...fx.rows];
    return { invite: made, token: "code-1", ...(fx.noUrl ? {} : { url: "https://p.test/i/fresh" }) };
  }
  if (path === "/me") return { user: { id: "me" }, orgs: [{ id: "org", role: "owner" }] };
  return {};
};
vi.mock("./session", () => ({ useSession: () => ({ account: "acct", me: { user: { id: "me" } }, org: { id: "org", name: "Team", workspaces: [] }, role: "owner", isAdmin: true, isOperator: false,
  people: [], nameOf: (x: string) => x, nav: { section: "members", params: { tab: "invited" } }, go: () => {}, refreshBadges: async () => {}, reloadPeople: async () => {} }) }));

const root = document.createElement("div");
const buttons = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent?.trim() === label);
const press = async (label: string) => { await vi.waitFor(() => expect(buttons(label), label).toHaveLength(1)); await act(async () => buttons(label)[0]?.click()); };
const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
let copied: string[] = [];
beforeEach(async () => {
  fx.rows = []; fx.sent = []; fx.refuse = null; fx.noUrl = false; copied = [];
  setAccount("acct"); clearPortalGetCache();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => { copied.push(t); } } });
  document.body.append(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); setAccount("");
  if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard); else Reflect.deleteProperty(navigator, "clipboard");
});
const show = () => act(async () => render(<><ConfirmHost /><ToastHost /><Members /></>, root));

it("makes a new link after saying the old one stops, copies it, and then offers Copy link", async () => {
  fx.rows = [invite("ada")];
  await show();
  await press("Make a new link");
  await vi.waitFor(() => expect(document.body.textContent).toContain("The link you sent before stops working."));
  expect(fx.sent).toEqual([]);
  const confirm = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button, [role="alertdialog"] button')].find((b) => b.textContent === "Make a new link");
  await act(async () => confirm?.click());
  await vi.waitFor(() => expect(copied).toEqual(["https://p.test/i/ada-2"]));
  expect(fx.sent).toEqual(["POST /orgs/org/invites/ada/replacement"]);
  await press("Copy link");
  expect(copied).toEqual(["https://p.test/i/ada-2", "https://p.test/i/ada-2"]);
  // The link itself is never written on the page, and the old invitation is with the ended ones.
  expect(root.textContent).not.toContain("https://");
  expect(root.querySelector("details")?.textContent).toContain("Taken back");
});

it("offers no new link for someone else's invitation, and says who sent it", async () => {
  fx.rows = [invite("bo", { createdBy: { id: "ada", name: "Ada" } })];
  await show();
  await vi.waitFor(() => expect(root.textContent).toContain("Invited by Ada"));
  expect(buttons("Make a new link")).toHaveLength(0);
  expect(buttons("Take back")).toHaveLength(1);
});

it("says what to do when the portal cannot make the link again", async () => {
  fx.rows = [invite("old")];
  fx.refuse = { status: 404, code: "not_found", message: "Recoverable invitation not found." };
  await show();
  await press("Make a new link");
  await vi.waitFor(() => expect(buttons("Make a new link")).toHaveLength(2));
  await act(async () => buttons("Make a new link").find((b) => b.closest('[role="dialog"], [role="alertdialog"]'))?.click());
  await vi.waitFor(() => expect(document.body.textContent).toContain("Take it back and invite them again."));
  expect(copied).toEqual([]);
});

it.each([[false, "Copy link", "https://p.test/i/fresh"], [true, "Copy code", "code-1"]])("keeps what an invitation just made gave for the tab under the dialog (no public address: %s)", async (noUrl, label, value) => {
  fx.noUrl = noUrl;
  await show();
  await press("Invite");
  const input = await vi.waitFor(() => { const el = document.querySelector<HTMLInputElement>("#invite-emails"); expect(el).not.toBeNull(); return el as HTMLInputElement; });
  await act(async () => { input.value = "new@acme.test"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await press("Create invite");
  await press("Done");
  await press(label);
  expect(copied).toEqual([value]);
});

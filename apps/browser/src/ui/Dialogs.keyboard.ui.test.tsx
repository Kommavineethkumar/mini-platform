// Dialogs that turn their buttons off while the work runs: a browser takes the keyboard off a button that is off, so when the work
// did not come through, it has to go back to the button that was pressed.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";

const later = vi.hoisted(() => ({ end: (_ok: boolean) => {}, wait: vi.fn() }));
const { said, thrown } = vi.hoisted(() => ({
  /** Work that answers with what went wrong, and work that throws it. */
  said: () => new Promise<string | null>((done) => { later.end = () => done("No answer."); }),
  thrown: () => new Promise<never>((_, no) => { later.end = () => no(new Error("No answer.")); }),
}));
const offer = { url: "https://a.example/", title: "A page", cut: false, code: false, nearby: false };
vi.mock("../tabActions", () => ({ useOcclusion: () => {} }));
vi.mock("../live", () => ({ quietToast: vi.fn(), askedFromOf: vi.fn(), grantFor: vi.fn(), prompts: { value: [] }, rememberAnswer: vi.fn(), settlePrompt: vi.fn() }));
vi.mock("../mini", async (real) => ({ ...(await real<object>()), mini: { context: {}, on: () => () => {}, ui: { toastError: vi.fn() }, cap: thrown, vault: { list: async () => [{ id: "l", title: "My login" }] } } }));
vi.mock("../core/loginOffer", async (real) => ({ ...(await real<object>()), vaultGlance: async () => "listable" }));
vi.mock("../core/practice", async (real) => ({ ...(await real<object>()), practiceProblem: () => null }));
vi.mock("../practice", () => ({ practiceCopy: signal({ url: "https://a.example/", title: "A page", parts: [] }), practiceOn: signal(true), closePractice: vi.fn(), savePractice: thrown }));
vi.mock("../state", async (real) => ({ ...(await real<object>()), tabs: signal({ tabs: [], groups: [{ id: "g", name: "Trip" }] }) }));
vi.mock("../core/teamGroups", async (real) => ({ ...(await real<object>()), unshared: () => ({ offers: [offer], left: 0 }) }));
vi.mock("../teamPages", () => ({ teamPages: signal([]), teamGroups: signal([]), teamPlace: signal({ name: "Studio" }), teamAsk: signal({ offer }), addTeamPage: said, changeTeamPage: said, removeTeamPage: said, discussTeamPage: vi.fn() }));
vi.mock("../teamPassages", () => ({ teamPassageAsk: signal({ offer, quote: "Words", cut: false }), addTeamPassage: said }));
vi.mock("../teamGroups", () => ({ teamGroupAsk: signal({ groupId: "g" }), shareTeamGroup: said }));
vi.mock("../profiles", () => ({ clearProfile: thrown, ensureProfile: thrown, openIn: thrown, chooseNewTabIdentity: vi.fn() }));
vi.mock("../profileState", () => ({ profiles: signal([{ key: "p", projectId: "p", name: "Launch" }]), newTabIdentity: signal({ kind: "personal" }), projectsSupported: signal(true) }));

const { TeamPageDialog } = await import("./TeamPageDialog");
const { TeamPassageDialog } = await import("./TeamPassageDialog");
const { TeamGroupDialog } = await import("./TeamGroupDialog");
const { BookmarkDialog } = await import("./BookmarkDialog");
const { PracticeDialog } = await import("./PracticeDialog");
const { AuthDialog } = await import("./Prompts");
const { ClearProfileDialog, LinkAskDialog } = await import("./Identity");

let root: HTMLElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(() => { render(null, root); root.remove(); });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const button = (name: string) => { const b = [...document.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent === name); if (!b) throw new Error(`no ${name}`); return b; };

const close = () => {};
const DIALOGS: [name: string, press: string, dialog: () => ComponentChildren][] = [
  ["Add to team reading list", "Add", () => h(TeamPageDialog, {})],
  ["Point this out to the team", "Point out", () => h(TeamPassageDialog, {})],
  ["Share group with the team", "Share 1 page", () => h(TeamGroupDialog, {})],
  ["Add bookmark", "Save", () => h(BookmarkDialog, { title: "A page", site: "a.example", folders: [], folder: null, onSave: thrown, onClose: close } as never)],
  ["Practice copy", "Save as recipe", () => h(PracticeDialog, {})],
  ["Sign in with a saved login", "My login", () => h(AuthDialog, { prompt: { requestId: "r", tabId: "a", wvId: "w", host: "a.example" } } as never)],
  ["Clear a project profile", "Clear profile", () => h(ClearProfileDialog, { profileKey: "p", onClose: close })],
  ["Open a link for a project", "Open in Personal", () => h(LinkAskDialog, { ask: { projectId: "q", projectName: "Launch", reason: "no_profile" }, url: "https://a.example/", onClose: close })],
];

it.each(DIALOGS)("%s: %s keeps the keyboard when it did not work", async (_name, name, dialog) => {
  await act(async () => { render(dialog(), root); });
  await settle();
  const b = button(name);
  await act(async () => { b.focus(); b.click(); });
  expect(b.disabled).toBe(true);
  // What a browser does with a focused button that is turned off, which the test page leaves out.
  b.disabled = false; b.blur(); b.disabled = true;
  expect(document.activeElement).toBe(document.body);
  await act(async () => { later.end(false); });
  await settle();
  expect(document.activeElement).toBe(button(name));
});

it("lets the keyboard scroll words and an address longer than their box, and stops at neither when they fit", async () => {
  await act(async () => { render(h(TeamPassageDialog, {}), root); });
  const parts = () => [".tp-quote", ".tp-url"].map((q) => document.querySelector<HTMLElement>(q)?.getAttribute("tabindex"));
  expect(parts()).toEqual([null, null]);
  render(null, root);
  const tall = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(900);
  await act(async () => { render(h(TeamPassageDialog, {}), root); });
  await settle();
  tall.mockRestore();
  expect(parts()).toEqual(["0", "0"]);
  expect(document.querySelector(".tp-url")?.getAttribute("aria-label")).toBe("Address");
});

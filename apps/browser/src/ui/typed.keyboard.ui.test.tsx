// Every form in a window over the page: Escape closes it while nothing was typed, and asks first once something was.
import { signal } from "@preact/signals";
import { h, render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const offer = { url: "https://a.example/", title: "A page", cut: false, code: false, nearby: false };
const by = { id: "u", name: "Ben" };
const said = vi.hoisted(() => async () => "No answer.");
/** A dialog's ask, held as the app holds it, and put back before each test. */
const { ask, fresh } = vi.hoisted(() => {
  const held: { box: { value: unknown }; first: unknown }[] = [];
  return { ask: <T extends { value: unknown }>(box: T): T => { held.push({ box, first: box.value }); return box; }, fresh: () => { for (const x of held) x.box.value = x.first; } };
});
vi.mock("../tabActions", () => ({ useOcclusion: () => {} }));
vi.mock("../teamPages", async (real) => { const none = () => signal([]); return {
  ...(await real<object>()), teamPages: none(), teamGroups: none(), teamLinks: none(), teamReplies: none(), teamSites: none(), teamTakes: none(), teamPlace: signal({ name: "Studio" }),
  teamAsk: ask(signal({ offer })), addTeamPage: said, changeTeamPage: said, removeTeamPage: said,
}; });
vi.mock("../state", async (real) => ({ ...(await real<object>()), tabs: signal({ tabs: [], groups: [{ id: "g", name: "Trip" }] }) }));
vi.mock("../core/teamGroups", async (real) => ({ ...(await real<object>()), unshared: () => ({ offers: [offer], left: 0 }) }));
vi.mock("../teamGroups", () => ({ teamGroupAsk: ask(signal({ groupId: "g" })), shareTeamGroup: said }));
vi.mock("../teamPassages", () => ({ teamPassageAsk: ask(signal({ offer, quote: "Words", cut: false })), addTeamPassage: said }));
vi.mock("../teamReplies", () => ({ teamReplyAsk: ask(signal({ passage: { id: "p", quote: "Words", by, url: offer.url } })), sendReply: said }));
vi.mock("../teamTakes", () => ({ teamTakeAsk: ask(signal({ page: { id: "t", url: offer.url, title: "A page", by } })), myTake: () => undefined, saveTake: said, removeTake: said }));
vi.mock("../teamLinks", () => ({ teamLinkAsk: ask(signal({ offer })), saveTeamLink: said, removeTeamLink: said }));
vi.mock("../teamSites", () => ({ teamSiteAsk: ask(signal({ site: "https://a.example", nearby: false })), saveSiteNote: said, removeSiteNote: said }));
vi.mock("../teamOld", () => ({ teamOldAsk: ask(signal({ offer })), newerOffers: () => [], newerTyped: () => undefined, saveOldPage: said, removeOldPage: said }));
vi.mock("../teamWants", () => ({ teamWantAsk: ask(signal({ words: "" })), teamFindAsk: ask(signal({ want: { id: "w", want: "A map", by } })), tabsFor: () => [], typedOffer: () => "Paste the page’s address first.", giveFind: said, saveWant: said, removeWant: said }));
vi.mock("../teamWatches", async (real) => ({ ...(await real<object>()), teamWatchAsk: ask(signal({ offer })), boardTakesTasks: async () => false, tryTeamWatch: async () => ({ ok: true, means: "" }), saveTeamWatch: said }));

const { TeamPageDialog } = await import("./TeamPageDialog");
const { TeamGroupDialog } = await import("./TeamGroupDialog");
const { TeamPassageDialog } = await import("./TeamPassageDialog");
const { TeamReplyDialog } = await import("./TeamReplyDialog");
const { TeamTakeDialog } = await import("./TeamTakeDialog");
const { TeamLinkDialog } = await import("./TeamLinkDialog");
const { TeamSiteDialog } = await import("./TeamSiteDialog");
const { TeamOldDialog } = await import("./TeamOldDialog");
const { TeamWantDialog, TeamFindDialog } = await import("./TeamWantDialog");
const { TeamWatchDialog } = await import("./TeamWatchDialog");
const { BookmarkDialog } = await import("./BookmarkDialog");
const { PageAnswerDialog } = await import("./PageAnswerDialog");
const { answerPanel } = await import("../pageAnswer/ask");

let root: HTMLElement;
beforeEach(() => { fresh(); root = document.body.appendChild(document.createElement("div")); vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList); });
afterEach(() => { act(() => render(null, root)); root.remove(); document.querySelector("#mini-overlay-root")?.replaceChildren(); vi.restoreAllMocks(); });

const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 5)); }); };
const dialogs = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')];
const pressEscape = async () => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); }); await settle(); };
const press = async (name: string) => { await act(async () => { [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === name)?.click(); }); await settle(); };
const question = () => dialogs().some((d) => d.textContent?.includes("Leave without saving?"));

const closed = vi.fn();
const FORMS: [name: string, form: () => ComponentChildren][] = [
  ["Add to team reading list", () => h(TeamPageDialog, {})],
  ["Share group with the team", () => h(TeamGroupDialog, {})],
  ["Point this out to the team", () => h(TeamPassageDialog, {})],
  ["Reply to a teammate", () => h(TeamReplyDialog, {})],
  ["What did you take from it?", () => h(TeamTakeDialog, {})],
  ["Short link for this page", () => h(TeamLinkDialog, {})],
  ["Note about this site", () => h(TeamSiteDialog, {})],
  ["This page is out of date", () => h(TeamOldDialog, {})],
  ["Ask for a page", () => h(TeamWantDialog, {})],
  ["Share a page", () => h(TeamFindDialog, {})],
  ["Watch with the team", () => h(TeamWatchDialog, {})],
  ["Add bookmark", () => h(BookmarkDialog, { title: "A page", site: "a.example", folders: [], folder: null, onSave: said, onClose: closed } as never)],
  ["Get one thing from a page", () => { answerPanel.value ??= {} as never; return h(PageAnswerDialog, {}); }],
];

it.each(FORMS)("%s: Escape closes it untouched, and asks once words were typed in any box", async (name, form) => {
  closed.mockClear();
  const show = async () => { act(() => render(null, root)); fresh(); await act(async () => { render(form(), root); }); await settle(); };
  const gone = () => (name === "Add bookmark" ? closed.mock.calls.length > 0 : dialogs().length === 0);
  await show();
  expect(dialogs()).toHaveLength(1);
  await pressEscape();
  expect(question()).toBe(false);
  expect(gone()).toBe(true);
  await show();
  const boxes = () => dialogs()[0].querySelectorAll<HTMLInputElement>('input:not([type="checkbox"],[type="radio"],[type="date"],[type="time"]), textarea');
  const count = boxes().length;
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i++) {
    closed.mockClear();
    await show();
    const box = boxes()[i];
    await act(async () => { box.focus(); box.value = `${box.value} and more`; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await settle();
    await pressEscape();
    expect(question()).toBe(true);
    expect(gone()).toBe(false);
    await press("Keep editing");
    expect(boxes()[i].value).toContain("and more");
  }
});

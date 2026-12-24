// @vitest-environment happy-dom
// Say no to cookie notices, where a person meets it: the hand by the address, the band's item, and Site information.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render, type ComponentChild } from "preact";
import { act } from "preact/test-utils";
import manifest from "../../manifest.json";
import { NOTICE_ITEM, toolbarItems, type ToolbarInput } from "../core/toolbar";
import { DEFAULT_SETTINGS } from "../core/types";

const again = vi.fn(), set = vi.fn(), here = vi.fn();
vi.mock("../notices", async () => { const { signal } = await import("@preact/signals"); return { noticeStore: signal({ answered: 0, off: [], told: true }), noticesHere: (...a: unknown[]) => here(...a), setNoticesHere: (...a: unknown[]) => set(...a), showNotice: (...a: unknown[]) => again(...a) }; });
const { readSettings, settings } = await import("../state");
const { noticeResults } = await import("../noticesLab");
const { noticeStore } = await import("../notices");
const { NoticeSection } = await import("./NoticeSection");
const { NoticeMark } = await import("./NoticeMark");

const root = document.body.appendChild(document.createElement("div"));
const tab = { id: "t1", url: "https://news.example/", private: false };
const draw = (n: ComponentChild) => act(async () => { render(n, root); });
const press = (name: string) => act(async () => { const b = [...root.querySelectorAll("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent) === name); if (!b) throw new Error(`no ${name}`); b.click(); });
const result = (said: "no" | "left", why?: "nochoice" | "yours") => { noticeResults.value = { t1: { site: "news.example", load: "x", at: 1, said, why, mark: said === "no" } }; };
beforeEach(() => { again.mockReset().mockResolvedValue(undefined); set.mockReset().mockResolvedValue(true); here.mockReset().mockReturnValue(true); noticeStore.value = { answered: 0, off: [], told: true }; settings.value = { ...settings.value, labsNotices: true }; });
afterEach(async () => { await draw(null); noticeResults.value = {}; settings.value = { ...settings.value, labsNotices: false }; });

it("is off by default, in the code and in the manifest, and follows a stored choice", () => {
  const field = (manifest as { settings?: { key: string }[] }).settings?.find((s) => s.key === "labsNotices");
  expect(field).toMatchObject({ type: "boolean", default: false });
  expect([DEFAULT_SETTINGS.labsNotices, readSettings({ labsNotices: true }).labsNotices, readSettings({ labsNotices: "yes" }).labsNotices]).toEqual([false, true, false]);
});
it("adds no action an agent or another app could call", () => {
  expect((manifest as { actions: { id: string }[] }).actions.filter((a) => /notice|consent|cookie/i.test(a.id))).toEqual([]);
});
it("the hand says what it means and opens Site information; without an answer, or with the switch off, there is none", async () => {
  const open = vi.fn();
  await draw(<NoticeMark tabId="t1" onOpen={open} />); expect(root.querySelector("button")).toBeNull();
  await act(async () => result("no"));
  await press("Mini said no to cookies here. Site information"); expect(open).toHaveBeenCalledOnce();
  await act(async () => { settings.value = { ...settings.value, labsNotices: false }; }); expect(root.querySelector("button")).toBeNull();
});
it("the top band gets one item, only after an answer", () => {
  const items = (saidNo?: boolean) => toolbarItems({ url: "https://news.example/", web: true, zoom: 1, engineName: "", saidNo } as unknown as ToolbarInput).filter((i) => i.id === NOTICE_ITEM);
  expect(items()).toEqual([]);
  expect(items(true)).toEqual([{ id: NOTICE_ITEM, name: "Cookie notices", title: "Mini said no to cookies here", icon: "hand", default: "band" }]);
});
it("before anything happened there is only the switch for this site", async () => {
  await draw(<NoticeSection tab={tab} />);
  expect(root.querySelectorAll("button")).toHaveLength(1);
  await press("Say no to cookie notices on news.example");
  expect(set).toHaveBeenCalledWith("t1", false);
});
it("brings the notice back, or says the site can't and what clears its answer", async () => {
  result("no"); noticeStore.value = { answered: 42, off: [], told: true };
  await draw(<NoticeSection tab={tab} />);
  expect(root.textContent).toContain("Mini has answered 42 notices so far.");
  again.mockResolvedValueOnce("This site has no way to bring its notice back.");
  await press("Show the notice again");
  expect(root.querySelector("[role=status]")?.textContent).toContain("Forget this site");
  await press("Show the notice again");
  expect(root.querySelector("[role=status]")?.textContent).toContain("are open on the page");
});
it("in a private tab it counts nothing aloud and never points to Forget this site, which isn't there", async () => {
  result("no"); noticeStore.value = { answered: 42, off: [], told: true }; again.mockResolvedValue("No way back.");
  await draw(<NoticeSection tab={{ ...tab, private: true }} />);
  await press("Show the notice again");
  expect(root.textContent).not.toContain("42"); expect(root.textContent).not.toContain("Forget this site");
});
it("says why a notice was left, and that a choice couldn't be kept", async () => {
  result("left", "nochoice"); set.mockResolvedValue(false);
  await draw(<NoticeSection tab={tab} />);
  expect(root.textContent).toContain("no plain way to say no");
  await press("Say no to cookie notices on news.example");
  expect(root.textContent).toContain("Couldn’t keep that");
});

// @vitest-environment happy-dom
// What a screen reader is told in the Portal's tables and filters: every menu has a name, every column a heading, every table a title.
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { useDecline } from "./approvalKeys";
import { SaysFound, SaidWith } from "./kitx";
import { List, Rows } from "./moves";
import { FieldRow } from "./sections/Policies";

const host = document.body.appendChild(document.createElement("div"));
afterEach(() => { render(null, host); });
const dir = resolve(__dirname, "sections");
const sources = readdirSync(dir).filter((f) => f.endsWith(".tsx") && !f.includes(".test.")).map((f) => ({ f, text: readFileSync(resolve(dir, f), "utf8") }));
const found = (re: RegExp, ok: (tag: string) => boolean) => sources.flatMap(({ f, text }) => [...text.matchAll(re)].filter((m) => !ok(m[0])).map((m) => `${f}: ${m[0].slice(0, 80)}`));

it("names every control and column of the high-risk rules table", async () => {
  const rule = { action: "terminal.run", appliesTo: "everyone", decision: "admin", routeTo: "owner", slaMinutes: 30 };
  await act(() => render(<FieldRow area={"agents" as never} f={{ kind: "rules", key: "rules", title: "High-risk actions", sub: "" } as never} first value={[rule] as never} onChange={() => {}} disabled={false} />, host));
  expect([...host.querySelectorAll("select, input")].map((s) => s.getAttribute("aria-label"))).toEqual(["Action, rule 1", "Applies to, rule 1", "Decision, rule 1", "Goes to, rule 1", "Answer within, in minutes, rule 1"]);
  expect([...host.querySelectorAll("th")].map((h) => h.textContent)).toEqual(["Action", "Applies to", "Decision", "Goes to", "Answer within (min)", "Remove"]);
});

it("names every filter and choice menu", () => {
  expect(found(/<Select(?:<[^>]*>)?\s[^\n]*?label=""[^\n]*/g, (tag) => tag.includes("ariaLabel="))).toEqual([]);
});

it("gives every table a name and every column a heading", () => {
  expect(found(/\{ key: "\w+", title: "",/g, () => false)).toEqual([]);
  expect(found(/<Table [^\n]*/g, (tag) => /\blabel=/.test(tag))).toEqual([]);
});

it("says a value is picked from choices, and a view is opened from tabs", () => {
  // A new `Segmented` belongs in one of the two: a radio group for a value or a filter, tabs for another view or list.
  const uses = sources.flatMap(({ text }) => [...text.matchAll(/<Segmented(?:<(?:[^<>]|<[^<>]*>)*>)?\s[^\n]*?label=(?:"([^"]+)"|\{`([^`]+)`\})/g)].map((m) => ({ label: m[1] ?? "(each app)", choice: m[0].includes('kind="choice"') })));
  const labels = (choice: boolean) => uses.filter((u) => u.choice === choice).map((u) => u.label).sort();
  expect(labels(true)).toEqual(expect.arrayContaining(["(each app)", "Filter", "How it acts by default", "How to pick the file", "Kind", "Level to edit", "Show", "Sign-in", "Skills for"]));
  expect(labels(false)).toEqual(expect.arrayContaining(["Handoff direction", "Kind", "Level", "Members, invitations, removed people or access reviews", "Queue", "Shared views", "Show as", "Show as", "View"]));
});

it("never turns a button into a list item, which is not said to be a button", () => {
  expect(found(/<button [^\n]*?role="listitem"/g, () => false)).toEqual([]);
});

it("says a list drawn without bullets is a list", async () => {
  await act(() => render(<><List><li>a</li></List><Rows keys={["a"]}><li>a</li></Rows><Rows as="div" keys={[]} /></>, host));
  expect([...host.children].map((el) => el.getAttribute("role"))).toEqual(["list", "list", null]);
});

it("has a control described by words elsewhere on the page only while they are there", async () => {
  const draw = (ids: string) => act(() => render(<SaidWith ids={ids}><button type="button">Allow</button></SaidWith>, host));
  await draw("e1");
  expect(host.querySelector("button")?.getAttribute("aria-describedby")).toBe("e1");
  await draw("");
  expect(host.querySelector("button")?.hasAttribute("aria-describedby")).toBe(false);
});

it("says how many a search found once the typing pauses, in a line that was there before", async () => {
  vi.useFakeTimers();
  try {
    const draw = (text: string) => act(() => render(<SaysFound text={text} />, host));
    const line = () => host.querySelector('[role="status"]')?.textContent;
    await draw("");
    expect(line()).toBe("");
    await draw("9 events found");
    await draw("2 events found");
    expect(line()).toBe("");
    await act(() => { vi.advanceTimersByTime(700); });
    expect(line()).toBe("2 events found");
  } finally { vi.useRealTimers(); }
});

it("has the reason say what Enter does by the time D takes the focus to it", async () => {
  let hint = "";
  function Decline() {
    const d = useDecline();
    return <><button type="button" onClick={d.start}>D</button><div ref={d.reason}><input aria-describedby="h" onFocus={() => { hint = host.querySelector("#h")?.textContent ?? ""; }} /><span id="h">{d.declining ? "Press Enter to send it" : "Optional"}</span></div></>;
  }
  await act(() => render(<Decline />, host));
  await act(() => { host.querySelector("button")?.click(); });
  expect(document.activeElement).toBe(host.querySelector("input"));
  expect(hint).toBe("Press Enter to send it");
});

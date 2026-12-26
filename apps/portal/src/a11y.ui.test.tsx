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

it("says each high-risk rule as a sentence, and names every control of its dialog", async () => {
  const rule = { action: "email.send", appliesTo: "Everyone", decision: "admin", routeTo: "approvers", slaMinutes: 240 };
  const changed = vi.fn();
  await act(() => render(<FieldRow area={"agents" as never} f={{ kind: "rules", key: "rules", title: "High-risk actions", sub: "" } as never} first value={[rule] as never} onChange={changed} disabled={false} />, host));
  expect(host.querySelector("table")).toBeNull();
  expect(host.querySelector('[aria-label="High-risk action rules"] li')?.textContent).toBe("Sending mail needs an approver, answer within 4 hours.");
  await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="Edit rule email.send"]')?.click(); });
  const dialog = document.querySelector('[role="dialog"]');
  expect([...(dialog?.querySelectorAll("label") ?? [])].map((l) => l.textContent)).toEqual(["What the agent does", "Action", "Applies to", "Decision", "Goes to", "Answer within (minutes)"]);
  const press = (label: string) => act(async () => { [...(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'))].find((b) => b.textContent === label)?.click(); });
  const type = (at: number, value: string) => act(async () => { const el = document.querySelectorAll<HTMLInputElement>('[role="dialog"] input')[at]; if (!el) throw new Error("no field"); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
  // Nothing is kept while the action is missing.
  await type(0, " ");
  await press("Keep changes");
  expect(changed).not.toHaveBeenCalled();
  expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain("name the action");
  await type(0, "notes.delete");
  expect(document.querySelector(".portal-rule-says")?.textContent).toBe("Deleting notes needs an approver, answer within 4 hours.");
  await press("Keep changes");
  expect(changed).toHaveBeenCalledExactlyOnceWith([{ ...rule, action: "notes.delete" }]);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it("says out loud what is wrong with the high-risk rules, which have no field of their own to say it", async () => {
  await act(() => render(<FieldRow area={"agents" as never} f={{ kind: "rules", key: "rules", title: "High-risk actions", sub: "" } as never} first value={[] as never} onChange={() => {}} error="Name each action once." disabled={false} />, host));
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("Name each action once.");
});

it("says that a rule for a word that is no role applies to nobody, and lets a role be chosen instead", async () => {
  const rule = { action: "email.send", appliesTo: "Engineering", decision: "blocked", routeTo: "approvers", slaMinutes: 30 };
  const changed = vi.fn();
  await act(() => render(<FieldRow area={"agents" as never} f={{ kind: "rules", key: "rules", title: "High-risk actions", sub: "" } as never} first value={[rule] as never} onChange={changed} disabled={false} />, host));
  expect(host.querySelector(".portal-rule-nobody")?.textContent).toBe("This rule applies to nobody: “Engineering” is not a role.");
  await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="Edit rule email.send"]')?.click(); });
  const whom = [...document.querySelectorAll<HTMLSelectElement>('[role="dialog"] select')].find((el) => [...el.options].some((o) => o.value === "Guests"));
  if (!whom) throw new Error("no list of roles");
  expect(whom.value).toBe("Engineering");
  await act(async () => { whom.value = "Developers"; whom.dispatchEvent(new Event("change", { bubbles: true })); });
  await act(async () => { [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent === "Keep changes")?.click(); });
  expect(changed).toHaveBeenCalledExactlyOnceWith([{ ...rule, appliesTo: "Developers" }]);
});

it("names every filter and choice menu", () => {
  expect(found(/<Select(?:<[^>]*>)?\s[^\n]*?label=""[^\n]*/g, (tag) => tag.includes("ariaLabel="))).toEqual([]);
});

it("gives every table a name and every column a heading", () => {
  expect(found(/\{ key: "\w+", title: "",/g, () => false)).toEqual([]);
  expect(found(/<(?:Fit)?Table [^\n]*/g, (tag) => /\blabel=/.test(tag))).toEqual([]);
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

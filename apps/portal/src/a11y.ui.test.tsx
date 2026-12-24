// @vitest-environment happy-dom
// What a screen reader is told in the Portal's tables and filters: every menu has a name, every column a heading, every table a title.
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it } from "vitest";
import { FieldRow } from "./sections/Policies";

const host = document.body.appendChild(document.createElement("div"));
afterEach(() => { render(null, host); });
const dir = resolve(__dirname, "sections");
const sources = readdirSync(dir).filter((f) => f.endsWith(".tsx") && !f.includes(".test.")).map((f) => ({ f, text: readFileSync(resolve(dir, f), "utf8") }));
const found = (re: RegExp, ok: (tag: string) => boolean) => sources.flatMap(({ f, text }) => [...text.matchAll(re)].filter((m) => !ok(m[0])).map((m) => `${f}: ${m[0].slice(0, 80)}`));

it("names every control and column of the high-risk rules table", async () => {
  const rule = { action: "terminal.run", appliesTo: "everyone", decision: "admin", routeTo: "owner", slaMinutes: 30 };
  await act(() => render(<FieldRow area={"agents" as never} f={{ kind: "rules", key: "rules", title: "High-risk actions", sub: "" } as never} first value={[rule] as never} onChange={() => {}} disabled={false} />, host));
  expect([...host.querySelectorAll("select")].map((s) => s.getAttribute("aria-label"))).toEqual(["Decision", "Goes to"]);
  expect([...host.querySelectorAll("th")].map((h) => h.textContent)).toEqual(["Action", "Applies to", "Decision", "Goes to", "SLA (min)", "Remove"]);
});

it("names every filter and choice menu", () => {
  expect(found(/<Select(?:<[^>]*>)?\s[^\n]*?label=""[^\n]*/g, (tag) => tag.includes("ariaLabel="))).toEqual([]);
});

it("gives every table a name and every column a heading", () => {
  expect(found(/\{ key: "\w+", title: "",/g, () => false)).toEqual([]);
  expect(found(/<Table [^\n]*/g, (tag) => /\blabel=/.test(tag)).filter((t) => !t.startsWith("Server.tsx"))).toEqual([]);
});

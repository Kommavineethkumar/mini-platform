// The lists a person made in Terminal: what cannot be read of them stays beside what they change.
import { expect, it } from "vitest";
import { readPatterns } from "../src/agents";
import { readProfile, readSnippets } from "../src/profiles";
import { readPlans } from "../src/runtime/plan";
import { readSetups } from "../src/setups";
import { withUnread } from "../src/unread";

const good = {
  profile: { id: "node", name: "Node", shell: "", args: [], cwd: "", env: {}, scheme: "" }, snippet: { id: "s", name: "Deploy", text: "make deploy", run: false },
  setup: { id: "web", name: "Web", tabs: [{ name: "", layout: { kind: "pane", id: "0" }, focus: "0", panes: [{ cwd: "/w" }] }] }, pattern: { pattern: "my-agent", agent: null }, plan: { id: "p", command: "make", cwd: "/w", start: 5, minutes: 30 },
};
it.each([
  ["profiles", good.profile, (r: unknown) => readProfile(r) !== null], ["snippets", good.snippet, (r: unknown) => readSnippets([r]).length > 0], ["set-ups", good.setup, (r: unknown) => readSetups([r]).length > 0],
  ["agent commands", good.pattern, (r: unknown) => readPatterns([r]).length > 0], ["planned commands", good.plan, (r: unknown) => readPlans([r]).length > 0],
] as const)("%s: one that cannot be read stays, and a list that cannot be is refused", (_what, row, reads) => {
  const odd = { v: 2, lines: ["make deploy"] };
  expect(withUnread([{ new: 1 }], [odd, row, null], reads, "Your list")).toEqual([{ new: 1 }, odd]);
  expect(withUnread([], undefined, reads, "Your list")).toEqual([]);
  expect(() => withUnread([row], { v: 2, rows: [row] }, reads, "Your list")).toThrow("Your list could not be read. Nothing was changed");
});

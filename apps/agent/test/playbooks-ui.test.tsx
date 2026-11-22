// @vitest-environment happy-dom
// Prompt 42 screens: the author saves a finished run as a playbook (inputs, review point, preview, publish); a teammate
// picks it, fills fresh briefs, checks it against their own access and starts it; the three failure cases (missing
// input, an old tool contract, a teammate with fewer permissions) stop the run before it starts; a run on an older
// revision shows what changed. The screens drive the real `PlaybookActions` over an in-memory project store.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import type { ActionInfo, CollabRole } from "@mini/types";
import { capturePlaybook, playbookRef, publishPlaybook, type PreparedPlaybookRun } from "../src/core/playbooks";
import { MemoryKv, type AgentStore } from "../src/core/store";
import type { Mode, Run } from "../src/core/types";
import { PlaybookActions } from "../src/ui/controllerPlaybooks";
import { CapturePlaybook, PlaybookRunPanel, PlaybooksPage, problemWords, type PlaybookUi } from "../src/ui/Playbooks";
import {
  AUTHOR_BRIEF_A, AUTHOR_BRIEF_B, AUTHOR_SECRET_TRANSCRIPT, AUTHOR_TOKEN, CATALOG, PROJECT, TEAM_BRIEF_A, TEAM_BRIEF_B,
  authorRun, captureOptions, notesCreate,
} from "./playbookFixtures";

let root: HTMLElement | undefined;
afterEach(() => {
  if (root) { render(null, root); root.remove(); root = undefined; }
});

function host(o: { role: CollabRole; kv: MemoryKv; catalog?: readonly ActionInfo[]; mode?: Mode; runs?: Run[] }) {
  const mini = {
    context: {},
    collab: {
      scope: () => ({
        kind: "project", key: "j:a/o1/w/p", account: "a", orgId: "o1", workspaceId: "w", projectId: PROJECT,
        label: { workspace: "Fixture workspace", project: "Fixture project" }, role: o.role, capabilities: {},
        self: { id: `member_${o.role}`, name: o.role },
      }),
    },
  };
  const store = { getRun: async (id: string) => o.runs?.find((r) => r.id === id) };
  const started: PreparedPlaybookRun[] = [];
  const playbooks = new PlaybookActions({
    mini: mini as unknown as Mini, store: store as unknown as AgentStore, kv: o.kv,
    catalog: () => o.catalog ?? CATALOG, mode: () => o.mode ?? "ask",
  });
  const c: PlaybookUi = { playbooks, startPlaybook: async (p) => { started.push(p); return "conv_started"; } };
  return { c, started };
}

async function seeded() {
  const kv = new MemoryKv({ sortKeys: true });
  const rev = await publishPlaybook(kv, capturePlaybook(authorRun(), captureOptions()), { projectId: PROJECT, role: "member" });
  return { kv, rev };
}

async function mount(vnode: preact.ComponentChild) {
  root = document.createElement("div");
  document.body.appendChild(root);
  await act(async () => { render(vnode, root!); });
  await flush();
  return root;
}

async function flush() {
  for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
}

const el = <T extends Element = HTMLElement>(r: Element, label: string) => {
  const found = r.querySelector<T & Element>(`[aria-label="${label}"]`);
  if (!found) throw new Error(`no element labelled "${label}"`);
  return found;
};
const button = (r: Element, text: string) => [...r.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);

async function typeInto(r: Element, label: string, value: string) {
  const input = el<HTMLInputElement | HTMLTextAreaElement>(r, label);
  await act(async () => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
}
/** A brief input on the run form: the fieldset whose legend is the input's label, with its title and body fields. */
async function fillBrief(r: Element, legend: string, brief: { title: string; body: string }) {
  const set = [...r.querySelectorAll("fieldset")].find((f) => f.querySelector("legend")?.textContent?.trim() === legend);
  if (!set) throw new Error(`no brief "${legend}"`);
  const title = set.querySelector("input")!;
  const body = set.querySelector("textarea")!;
  await act(async () => {
    title.value = brief.title; title.dispatchEvent(new Event("input", { bubbles: true }));
    body.value = brief.body; body.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function choose(r: Element, label: string, value: string) {
  const select = el<HTMLSelectElement>(r, label);
  await act(async () => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
}
async function click(r: Element, text: string) {
  const b = button(r, text);
  if (!b) throw new Error(`no button "${text}"`);
  await act(async () => { b.click(); });
  await flush();
}

describe("Prompt 42 screens: the author captures and publishes", () => {
  it("saves a finished run as a playbook with brief inputs and a review point, and publishes revision 1", async () => {
    const kv = new MemoryKv({ sortKeys: true });
    const run = authorRun();
    const { c } = host({ role: "member", kv, runs: [run] });
    const onDone = vi.fn();
    const r = await mount(<CapturePlaybook c={c} run={run} onDone={onDone} />);

    await click(r, "Add input");
    for (const [i, name, label, brief] of [[1, "brief_a", "First brief", AUTHOR_BRIEF_A], [2, "brief_b", "Second brief", AUTHOR_BRIEF_B]] as const) {
      await typeInto(r, `Input ${i} name`, name);
      await choose(r, `Input ${i} type`, "brief");
      await typeInto(r, `Input ${i} label`, label);
      await typeInto(r, `Input ${i} value title`, brief.title);
      await typeInto(r, `Input ${i} value body`, brief.body);
    }
    await click(r, "Add review point");
    await typeInto(r, "Review point 1 name", "Review the decision note");
    await choose(r, "Review point 1 step", "draft");
    // A new review point holds sends and deletes by default; this one is only about sending, so untick deletes.
    const holds = [...r.querySelectorAll("label")].filter((l) => l.textContent?.startsWith("Hold: "));
    const ticked = (word: string) => holds.find((l) => l.textContent?.includes(word))!.querySelector("input")!;
    expect(ticked("Sends or publishes").checked).toBe(true);
    expect(ticked("Deletes or overwrites").checked).toBe(true);
    await act(async () => { ticked("Deletes or overwrites").click(); });

    await click(r, "Preview");
    const shown = r.querySelector('[data-pb="draft-steps"]')?.textContent ?? "";
    expect(shown).toContain("{{brief_a}}");
    expect(shown).toContain("{{brief_b}}");
    expect(r.textContent).not.toContain(AUTHOR_SECRET_TRANSCRIPT);
    expect(r.textContent).not.toContain(AUTHOR_TOKEN);

    await click(r, "Publish");
    expect(r.querySelector('[data-pb="published"]')?.textContent).toContain("revision 1");
    expect(onDone).toHaveBeenCalledTimes(1);
    const rev = onDone.mock.calls[0]![0];
    expect(rev.reviewPoints).toEqual([{ id: "rp1", name: "Review the decision note", afterStep: "draft", holds: ["external"] }]);
    expect(JSON.stringify([...kv.data.values()])).not.toContain(AUTHOR_SECRET_TRANSCRIPT);
  });

  it("offers Save as playbook on a finished run only to people who may publish", async () => {
    const kv = new MemoryKv();
    const run = authorRun();
    const member = await mount(<PlaybookRunPanel c={host({ role: "member", kv, runs: [run] }).c} run={run} />);
    expect(button(member, "Save as playbook")).toBeTruthy();
    render(null, member); member.remove(); root = undefined;
    const viewer = await mount(<PlaybookRunPanel c={host({ role: "viewer", kv, runs: [run] }).c} run={run} />);
    expect(button(viewer, "Save as playbook")).toBeUndefined();
  });
});

describe("Prompt 42 screens: a teammate runs the playbook", () => {
  it("picks the playbook, fills fresh briefs, sees the pinned revision and holds, and starts it", async () => {
    const { kv } = await seeded();
    const { c, started } = host({ role: "member", kv });
    const onOpenChat = vi.fn();
    const r = await mount(<PlaybooksPage c={c} onOpenChat={onOpenChat} />);

    expect(r.textContent).toContain("Compare two project briefs");
    await click(r, "Use");
    expect(r.querySelector('[data-pb="pinned"]')?.textContent).toContain("Revision 1");
    await fillBrief(r, "First brief", TEAM_BRIEF_A);
    await fillBrief(r, "Second brief", TEAM_BRIEF_B);
    await click(r, "Check");
    expect(r.querySelector('[data-pb="problems"]')).toBeNull();
    expect(r.querySelector('[data-pb="holds"]')?.textContent).toContain("Review the decision note");

    await click(r, "Start run");
    expect(started).toHaveLength(1);
    expect(started[0]!.prompt).toContain(TEAM_BRIEF_A.title);
    expect(started[0]!.prompt).not.toContain(AUTHOR_BRIEF_A.title);
    expect(started[0]!.prompt).not.toContain(AUTHOR_SECRET_TRANSCRIPT);
    expect(started[0]!.grantsUsed).toEqual([]);
    expect(onOpenChat).toHaveBeenCalledWith("conv_started");
  });

  async function checkWith(o: { role?: CollabRole; mode?: Mode; catalog?: readonly ActionInfo[]; fill: "both" | "first" }) {
    const { kv, rev } = await seeded();
    const { c, started } = host({ role: o.role ?? "member", kv, ...(o.mode ? { mode: o.mode } : {}), ...(o.catalog ? { catalog: o.catalog } : {}) });
    const r = await mount(<PlaybooksPage c={c} onOpenChat={() => {}} />);
    await click(r, "Use");
    await fillBrief(r, "First brief", TEAM_BRIEF_A);
    if (o.fill === "both") await fillBrief(r, "Second brief", TEAM_BRIEF_B);
    await click(r, "Check");
    const res = c.playbooks.prepare(rev, {
      brief_a: TEAM_BRIEF_A, ...(o.fill === "both" ? { brief_b: TEAM_BRIEF_B } : {}), audience: "team",
    });
    expect(res.ok).toBe(false);
    const problems = r.querySelector('[data-pb="problems"]')?.textContent ?? "";
    if (!res.ok) for (const p of res.problems) expect(problems).toContain(problemWords(p));
    expect(button(r, "Start run")?.disabled ?? true).toBe(true);
    expect(started).toHaveLength(0);
    return { problems, res };
  }

  it("failure: a missing input is named and the run does not start", async () => {
    const { problems } = await checkWith({ fill: "first" });
    expect(problems).toContain('"Second brief" is needed.');
  });

  it("failure: an old tool contract is reported and the run does not start", async () => {
    const changed = { ...notesCreate, input: { type: "object", properties: { heading: { type: "string" } } } } as ActionInfo;
    const { res } = await checkWith({ fill: "both", catalog: CATALOG.map((a) => (a.id === notesCreate.id ? changed : a)) });
    if (!res.ok) expect(res.problems.map((p) => p.kind)).toEqual(["old_contract"]);
  });

  it("failure: a teammate with fewer permissions gets their own limits, not the author's", async () => {
    const readOnly = await checkWith({ fill: "both", mode: "read" });
    if (!readOnly.res.ok) expect(readOnly.res.problems.map((p) => p.kind)).toContain("blocked_tool");
    render(null, root!); root!.remove(); root = undefined;
    const viewer = await checkWith({ fill: "both", role: "viewer" });
    if (!viewer.res.ok) expect(viewer.res.problems.map((p) => p.kind)).toContain("no_access");
  });
});

describe("Prompt 42 screens: version used and upgrade", () => {
  it("shows the pinned revision on a playbook run and what changed in a newer revision", async () => {
    const { kv, rev } = await seeded();
    const next = capturePlaybook(authorRun(), { ...captureOptions(), outcome: "Leave the note as a draft and list open questions." });
    const rev2 = await publishPlaybook(kv, next, { projectId: PROJECT, role: "member", id: rev.id, note: "list open questions" });
    expect(rev2.revision).toBe(2);
    const run: Run = { ...authorRun(), id: "run_teammate", playbook: playbookRef(rev) };
    const r = await mount(<PlaybookRunPanel c={host({ role: "member", kv }).c} run={run} />);
    const panel = r.querySelector('[data-pb="run-panel"]')?.textContent ?? "";
    expect(panel).toContain("Revision 1");
    const upgrade = r.querySelector('[data-pb="upgrade"]')?.textContent ?? "";
    expect(upgrade).toContain("Revision 2");
    expect(upgrade.toLowerCase()).toContain("outcome");
  });
});

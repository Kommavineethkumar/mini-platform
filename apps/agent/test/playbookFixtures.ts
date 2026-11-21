// Shared Prompt 42 fixtures: two pairs of synthetic project briefs, a three-tool catalog (read, local draft, external
// publish), the author's finished run and the options the author captures it with. Synthetic data only.
import type { ActionInfo } from "@mini/types";
import type { CaptureOptions, PlaybookRunner } from "../src/core/playbooks";
import type { PermissionRule, Run, Step } from "../src/core/types";

export const PROJECT = "proj_fixture";
export const T0 = 1_800_000_000_000;

// ---- fixture briefs (synthetic) -------------------------------------------------------------------------------------
export const AUTHOR_BRIEF_A = { title: "Harbor kiosk refresh", body: "Replace six kiosks at the harbor visitor centre. Budget 40k. Owner: Fixture Team A." };
export const AUTHOR_BRIEF_B = { title: "Library wayfinding pilot", body: "Pilot digital wayfinding on two library floors. Budget 25k. Owner: Fixture Team B." };
export const TEAM_BRIEF_A = { title: "Depot solar canopy", body: "Solar canopy over the bus depot car park. Budget 90k. Owner: Fixture Team C." };
export const TEAM_BRIEF_B = { title: "Clinic queue display", body: "Queue displays for three clinic waiting rooms. Budget 18k. Owner: Fixture Team D." };
export const AUTHOR_SECRET_TRANSCRIPT = "author-private: my manager prefers the harbor option, don't tell anyone";
export const AUTHOR_TOKEN = "sk-live-AAAAAAAAAAAAAAAAAAAAAAAAAAAA";

// ---- tool catalog (mock apps) ---------------------------------------------------------------------------------------
export const docsRead: ActionInfo = { id: "docs.read.v1", appId: "dev.mini.docs", appName: "Docs", title: "Read a doc", sideEffect: "none", handler: "worker", input: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } };
export const notesCreate: ActionInfo = { id: "notes.create.v1", appId: "dev.mini.notes", appName: "Notes", title: "Create a note", sideEffect: "local", handler: "worker", input: { type: "object", properties: { title: { type: "string" }, body: { type: "string" } }, required: ["title", "body"] } };
export const notesPublish: ActionInfo = { id: "notes.publish.v1", appId: "dev.mini.notes", appName: "Notes", title: "Publish a note", sideEffect: "external", handler: "worker", input: { type: "object", properties: { id: { type: "string" } } } };
export const CATALOG: readonly ActionInfo[] = [docsRead, notesCreate, notesPublish];

export function toolStep(id: string, action: string, input: unknown, output: unknown, status: Step["status"] = "ok"): Step {
  return { id, kind: "tool", action, title: action, input, output, status } as Step;
}

/** The author's finished run: plan approved, both briefs read, decision note drafted, nothing published. */
export function authorRun(over: Partial<Run> = {}): Run {
  return {
    id: "run_author_1",
    conversationId: "conv_author_private",
    title: "Compare two briefs",
    prompt: `Compare "${AUTHOR_BRIEF_A.title}" with "${AUTHOR_BRIEF_B.title}". ${AUTHOR_SECRET_TRANSCRIPT}`,
    status: "done",
    startedAt: T0,
    endedAt: T0 + 60_000,
    mode: "ask",
    research: false,
    maxSteps: 30,
    grantsUsed: ["grant_author_docs_folder", "grant_author_notes"],
    sources: [],
    steps: [
      toolStep("s1", "docs.read.v1", { id: "brief-a" }, AUTHOR_BRIEF_A.body),
      toolStep("s2", "docs.read.v1", { id: "brief-b" }, AUTHOR_BRIEF_B.body),
      { id: "m1", kind: "model", action: "mock-model", title: "think", output: AUTHOR_SECRET_TRANSCRIPT, status: "ok" } as Step,
      toolStep("s3", "notes.create.v1", { title: "Decision: harbor vs library", body: "..." }, { id: "note_author_1", token: AUTHOR_TOKEN }),
      toolStep("s4", "notes.publish.v1", { id: "note_author_1" }, undefined, "denied"),
    ],
    files: [{ action: "notes.create.v1", app: "dev.mini.notes", id: "note_author_1", title: "Decision: harbor vs library", existed: false, at: T0 + 50_000 }],
    plan: {
      id: "plan_author_1",
      title: "Compare two project briefs and draft a decision note",
      summary: `Weigh ${AUTHOR_BRIEF_A.title} against ${AUTHOR_BRIEF_B.title} and draft a note.`,
      status: "completed",
      createdAt: T0,
      approvedAt: T0 + 1_000,
      steps: [
        { id: "read", text: `Read both briefs: ${AUTHOR_BRIEF_A.title} and ${AUTHOR_BRIEF_B.title}.`, status: "done" },
        { id: "compare", text: "Compare cost, owner, risk and timeline side by side.", status: "done", verification: "Every criterion has a value for both briefs." },
        { id: "draft", text: "Draft a decision note with a recommendation in Notes. Do not publish it.", status: "done" },
      ],
    },
    ...over,
  } as Run;
}

export function captureOptions(): CaptureOptions {
  return {
    author: "member_author",
    catalog: CATALOG,
    params: [
      { name: "brief_a", type: "brief", label: "First brief", required: true, value: AUTHOR_BRIEF_A },
      { name: "brief_b", type: "brief", label: "Second brief", required: true, value: AUTHOR_BRIEF_B },
      { name: "audience", type: "choice", label: "Audience", required: false, options: ["team", "leadership"], default: "team" },
    ],
    reviewPoints: [{ id: "review_note", name: "Review the decision note", afterStep: "draft", holds: ["external", "destructive"] }],
  };
}

export const rule = (actionPattern: string, decision: PermissionRule["decision"]): PermissionRule => ({ id: `r_${actionPattern}`, actionPattern, decision, scope: "workspace", createdAt: T0 } as PermissionRule);
export const teammate = (over: Partial<PlaybookRunner> = {}): PlaybookRunner => ({ id: "member_teammate", role: "member", mode: "ask", rules: [], catalog: CATALOG, ...over });

// `builder.app.check.v1` and `builder.app.fix.v1`: the vibe check of an app that the person makes in Builder, and putting right what
// it finds, for Mini's Agent (docs/design/builder-styles.md). Fixing makes one new version of the app in Builder, which Undo there
// takes back, and checks that. It never adds the app to Mini, shares it or publishes it (DECISIONS D31), and it lets the app reach
// nothing new: a change that would is not kept. Runs headless in the worker, so nothing here tries the new version out, and the answer
// says so. Pure apart from the storage and the model it is given.
import { inOrder, type VibeResult, type VibeVerdict } from "@mini/types/vibe";
import { afterTurn } from "../afterTurn";
import { findApp } from "../appChange";
import { commit, versionNow, withApp } from "../app/history";
import { packDraft } from "../app/pack";
import type { HostModel } from "../app/model";
import { readStyle } from "../app/look";
import type { KvAll } from "../carry";
import { DEFAULT_BLUEPRINT } from "../blueprints";
import { revive } from "../edit";
import { askModel, modelRefusal } from "../modelAsk";
import { withRow } from "../persist";
import type { AppDraft, Draft } from "../types";
import { projectKey, PROJECTS_KEY } from "../../widgets";
import { vibeCheck } from "./check";
import { canFix, fixOf, lookTurn } from "./fix";
import { type PlaceHost, readHere } from "./place";
import { chosenOf, type HouseStyle, type Place } from "./styles";

export const APP_CHECK = "builder.app.check.v1";
export const APP_FIX = "builder.app.fix.v1";

export interface MadeVibe {
  draftId: string;
  name: string;
  /** The version in Builder that was looked at, 1 for the first. */
  version: number;
  verdict: VibeVerdict;
  /** The style it was held against. */
  style: string;
  /** What is not kept, or not sure. */
  found: { rule: string; why?: string }[];
  /** Why it was not checked. */
  reason?: string;
  /** Only an app that passes can be shared where the person is. */
  mustPass?: true;
  /** What comes next, for the person. */
  next: string;
}
export interface MadeFix extends MadeVibe { changed: boolean; /** What was found before. */ before: { rule: string; why?: string }[] }

const failed = (code: string, message: string) => Object.assign(new Error(message), { code });
const listed = (r: VibeResult) => inOrder(r.items).filter((i) => i.state !== "ok").map((i) => ({ rule: i.rule, ...(i.why ? { why: i.why } : {}) }));

interface Made { draft: Draft & { app: AppDraft; projectId: string }; place: Place; style: HouseStyle }

async function made(kv: KvAll, host: PlaceHost, input: { app?: unknown } | null | undefined): Promise<Made> {
  const wanted = typeof input?.app === "string" ? input.app.trim().slice(0, 100) : "";
  if (!wanted) throw failed("invalid_input", "Say which app.");
  const { row } = await findApp(kv, wanted), draft = revive(await kv.get(projectKey(row.id)), DEFAULT_BLUEPRINT);
  if (!draft.app) throw failed("invalid_input", `"${row.name}" is not made yet, so there is nothing to check.`);
  const now = await readHere(host);
  // Held against the wrong style, a check says nothing.
  if (now.stale) throw failed("unavailable", "The styles of this workspace can't be read now. Try again when its Portal can be reached.");
  return { draft: { ...draft, app: draft.app, projectId: row.id }, place: now.place, style: chosenOf(now.place, readStyle(draft.app.html)?.of ?? draft.style) };
}

async function look(model: HostModel, m: Pick<Made, "draft" | "style">): Promise<VibeResult> {
  const no = await modelRefusal(model), ask = (system: string, user: string, maxTokens: number) => askModel(model, system, user, { maxTokens, temperature: 0 });
  const got = await vibeCheck({ name: m.draft.name, html: m.draft.app.html }, m.style, no ? null : ask);
  return no && got.verdict === "unchecked" ? { ...got, reason: `${no} The rules were not checked.` } : got;
}

const said = ({ draft, place, style }: Made, r: VibeResult, next: string): MadeVibe => ({
  draftId: draft.projectId, name: draft.name, version: versionNow(draft.app), verdict: r.verdict, style: style.name, found: listed(r), ...(r.reason ? { reason: r.reason } : {}),
  ...(place.check.mustPass ? { mustPass: true as const } : {}), next,
});

export async function checkMade(kv: KvAll, host: PlaceHost, model: HostModel, input: { app?: unknown } | null | undefined): Promise<MadeVibe> {
  const m = await made(kv, host, input), r = await look(model, m);
  return said(m, r, r.verdict === "clear" ? "It keeps to its style." : canFix(r) ? `${APP_FIX} has Builder put this right, when the person wants that.` : "Nothing was changed.");
}

/** Writes the change. The engine that Builder's own window uses (app/engine.ts `runTurn`), without what needs a window. */
export type Change = (draft: Draft, ask: string, style: HouseStyle) => Promise<{ draft: Draft; kept: boolean }>;

export async function fixMade(kv: KvAll, host: PlaceHost, model: HostModel, change: Change, input: { app?: unknown } | null | undefined, now = Date.now): Promise<MadeFix> {
  const m = await made(kv, host, input), first = await look(model, m), before = listed(first);
  const as = (r: VibeResult, changed: boolean, next: string, at = m): MadeFix => ({ ...said(at, r, next), changed, before });
  if (!canFix(first)) return as(first, false, first.verdict === "clear" ? "It keeps to its style already, so nothing was changed." : "Nothing was changed.");
  const fix = fixOf(m.draft.app.html, m.style, first);
  let next: Draft = m.draft;
  if (fix.html !== m.draft.app.html) next = withApp(next, await commit(m.draft.app, { ...lookTurn(m.style), html: fix.html }));
  if (fix.ask) {
    const done = await change(next, fix.ask, m.style);
    if (done.kept) next = done.draft;
  }
  if (!next.app || next === m.draft) return as(first, false, "Builder could not make this change by itself. The person can open the app in Builder and press Fix it under Vibe check, or say what to change.");
  const app = next.app, draft = { ...next, app, projectId: m.draft.projectId }, after = await look(model, { draft, style: m.style });
  // Somebody went on with the app meanwhile: theirs stays.
  const kept = revive(await kv.get(projectKey(m.draft.projectId)), DEFAULT_BLUEPRINT), was = m.draft.app.turns[m.draft.app.head]?.id;
  if (kept.app?.turns[kept.app.head]?.id !== was) throw failed("conflict", `${m.draft.name} was changed in Builder just now, so this fix was not kept. Try again.`);
  // A name or a note given meanwhile stays too.
  const keep = { ...(afterTurn(m.draft, draft, { ...kept, projectId: draft.projectId }) ?? draft), projectId: draft.projectId };
  await kv.setAll({ [projectKey(draft.projectId)]: packDraft(keep), [PROJECTS_KEY]: withRow(await kv.get(PROJECTS_KEY), keep, now()) });
  return as(after, true, `This is a new version in Builder, which nobody has tried out yet. The person opens "${draft.name}" there, looks it over, and shares or publishes it themselves. Undo there brings the version before it back.${after.verdict === "look" ? " Some of it is still found: run this again, or say what to change." : ""}`, { ...m, draft });
}

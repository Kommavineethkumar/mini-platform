// Standalone Playbook export, import, and fork (`.mini-playbook.json`).
//
// Export reuses `projectPlaybookMethod` so only the reviewed method leaves this device: never the
// author id, project id, source run/plan id, revision note, credentials, or tool grants.
//
// Import enforces a 256 KiB byte cap, strips unseen control/direction characters, validates the method
// through `decodePublishedMethod`, verifies the `methodHash` when present, and checks every text field
// with `looksLikeCredential`.
//
// Fork lets anyone with publish access customise a local or Portal-shared playbook into a new editable
// copy in their project without altering the original or inheriting any grants. Pure: no DOM, no host calls.
import {
  decodePublishedMethod,
  looksLikeCredential,
  methodHash,
  PLAYBOOK_LIMITS,
  PlaybookError,
  projectPlaybookMethod,
  schemaHash,
  type PlaybookDraft,
  type PlaybookRevision,
  type PlaybookStep,
  type PlaybookToolContract,
} from "./playbooks";
import type { ActionInfo } from "./types";

export const PLAYBOOK_FILE_FORMAT = "mini.playbook";
export const PLAYBOOK_FILE_VERSION = 1;
export const PLAYBOOK_FILE_ENDING = ".mini-playbook.json";
export const PLAYBOOK_FILE_MAX_BYTES = 256 * 1024;

const PLACEHOLDER = /\{\{([a-z][a-z0-9_]{0,39})\}\}/g;
// biome-ignore lint/suspicious/noMisleadingCharacterClass: each invisible range is stripped intentionally
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180f\u2800\u3164\uffa0\ufe00-\ufe0f]|[\u{e0100}-\u{e01ef}]/gu;
const DRAWN_WS = /^[\n\r\t]$/;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const cleanVisible = (s: string): string => s.replace(UNSEEN, (c) => (DRAWN_WS.test(c) ? c : "")).replace(/\r(?!\n)/g, "\n");

function cleanStrings(value: unknown, depth = 0): unknown {
  if (depth > 12) return undefined;
  if (typeof value === "string") return cleanVisible(value);
  if (Array.isArray(value)) return value.map((v) => cleanStrings(v, depth + 1));
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = cleanStrings(v, depth + 1);
    return out;
  }
  return value;
}

/** "Weekly digest: Ops/Eng" -> "Weekly digest Ops Eng.mini-playbook.json" */
export function playbookFileName(title: string): string {
  const base = cleanVisible(title)
    .replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s.]+|[\s.]+$/g, "");
  return `${Array.from(base).slice(0, 60).join("").trim() || "Playbook"}${PLAYBOOK_FILE_ENDING}`;
}

export type ExportPlaybookResult =
  | { ok: true; name: string; text: string; methodHash: string }
  | { ok: false; message: string };

/** Export a Playbook revision as a standalone `.mini-playbook.json` file (method only, zero private metadata). */
export function makePlaybookFile(rev: PlaybookRevision): ExportPlaybookResult {
  try {
    const projected = projectPlaybookMethod(rev);
    const payload = {
      format: PLAYBOOK_FILE_FORMAT,
      version: PLAYBOOK_FILE_VERSION,
      methodHash: projected.methodHash,
      playbook: projected.method,
    };
    const text = `${JSON.stringify(payload, null, 2)}\n`;
    if (new TextEncoder().encode(text).length > PLAYBOOK_FILE_MAX_BYTES) {
      return { ok: false, message: "This playbook is too large to export as a file." };
    }
    return { ok: true, name: playbookFileName(projected.method.title), text, methodHash: projected.methodHash };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Could not export this playbook." };
  }
}

export type ParsePlaybookResult =
  | { ok: true; draft: PlaybookDraft; methodHash: string; warnings: string[] }
  | { ok: false; message: string };

/** Validate and parse a standalone `.mini-playbook.json` file into a reviewable PlaybookDraft. */
export function parsePlaybookFile(text: string): ParsePlaybookResult {
  if (typeof text !== "string" || !text.trim()) return { ok: false, message: "This file is empty." };
  if (new TextEncoder().encode(text).length > PLAYBOOK_FILE_MAX_BYTES) {
    return { ok: false, message: `This file is larger than ${PLAYBOOK_FILE_MAX_BYTES / 1024} KB.` };
  }
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { ok: false, message: "This file is not valid JSON." }; }
  const cleaned = cleanStrings(raw);
  if (!isRecord(cleaned)) return { ok: false, message: "This file does not contain a playbook." };
  if (cleaned.format !== PLAYBOOK_FILE_FORMAT) return { ok: false, message: "This file is not a Mini playbook file." };
  if (cleaned.version !== PLAYBOOK_FILE_VERSION) {
    return { ok: false, message: `This playbook file uses version ${String(cleaned.version)}, which this Mini cannot read.` };
  }

  let method: ReturnType<typeof decodePublishedMethod>;
  try {
    method = decodePublishedMethod(cleaned.playbook);
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "This playbook file is invalid." };
  }

  const computedHash = methodHash(method);
  if (cleaned.methodHash !== undefined) {
    if (typeof cleaned.methodHash !== "string" || cleaned.methodHash !== computedHash) {
      return { ok: false, message: "This playbook file’s contents do not match its fingerprint." };
    }
  }

  const allText = [
    method.title,
    method.summary,
    method.outcome,
    ...method.steps.flatMap((s) => [s.text, s.verification ?? ""]),
    ...method.params.flatMap((p) => [p.label, p.default ?? "", ...(p.options ?? [])]),
    ...method.reviewPoints.map((r) => r.name),
  ];
  if (allText.some(looksLikeCredential)) {
    return { ok: false, message: "This playbook looks like it contains a credential and was not imported." };
  }

  const warnings: string[] = [];
  if (method.sharedAction) {
    warnings.push("This playbook references a shared action that will be removed when saved as a standalone copy.");
  }

  const { sharedAction: _shared, ...standalone } = method;
  return {
    ok: true,
    draft: { ...standalone, source: { author: "imported", runId: "", planId: "" } },
    methodHash: computedHash,
    warnings,
  };
}

/** Re-pin tool contracts to the recipient's current tool catalog (never adds permissions or new actions). */
export function repinPlaybookTools(tools: readonly PlaybookToolContract[], catalog: readonly ActionInfo[]): PlaybookToolContract[] {
  const byId = new Map(catalog.map((a) => [a.id, a]));
  return tools.map((pin) => {
    const live = byId.get(pin.action);
    return live ? { action: pin.action, sideEffect: live.sideEffect, schemaHash: schemaHash(live.input) } : { ...pin };
  });
}

export interface ForkPlaybookOptions {
  author: string;
  title?: string;
  summary?: string;
  steps?: PlaybookStep[];
  outcome?: string;
  catalog?: readonly ActionInfo[];
  repinTools?: boolean;
  dropSharedAction?: boolean;
}

/**
 * Create an editable fork of a local or Portal-shared PlaybookRevision.
 * Never carries over source run/plan ids or grants, validates placeholders and credentials,
 * and optionally refreshes pinned tool contracts against the forker's installed apps.
 */
export function forkPlaybookDraft(rev: PlaybookRevision, opts: ForkPlaybookOptions): PlaybookDraft {
  const rawTitle = opts.title !== undefined ? opts.title : `${rev.title} (copy)`;
  const title = cleanVisible(rawTitle).replace(/\s+/g, " ").trim().slice(0, 120);
  if (!title) throw new PlaybookError("bad_param", "Give the forked playbook a title.");

  const summary = cleanVisible(opts.summary !== undefined ? opts.summary : rev.summary).trim().slice(0, PLAYBOOK_LIMITS.stepChars);
  const outcome = cleanVisible(opts.outcome !== undefined ? opts.outcome : rev.outcome).trim().slice(0, PLAYBOOK_LIMITS.stepChars);
  if (!outcome) throw new PlaybookError("bad_param", "Say what outcome the playbook should produce.");

  const rawSteps = opts.steps ?? rev.steps;
  if (rawSteps.length === 0 || rawSteps.length > PLAYBOOK_LIMITS.steps) {
    throw new PlaybookError("plan_not_approved", `A playbook needs 1–${PLAYBOOK_LIMITS.steps} steps.`);
  }
  const steps: PlaybookStep[] = rawSteps.map((s, i) => {
    const id = (s.id || `s${i + 1}`).trim();
    const text = cleanVisible(s.text).trim().slice(0, PLAYBOOK_LIMITS.stepChars);
    const verification = s.verification ? cleanVisible(s.verification).trim().slice(0, PLAYBOOK_LIMITS.stepChars) : undefined;
    if (!text) throw new PlaybookError("plan_not_approved", `Step ${i + 1} cannot be empty.`);
    return { id, text, ...(verification ? { verification } : {}) };
  });
  const stepIds = new Set(steps.map((s) => s.id));
  if (stepIds.size !== steps.length) throw new PlaybookError("plan_not_approved", "Each step must have a unique id.");

  const paramNames = new Set(rev.params.map((p) => p.name));
  for (const t of [summary, ...steps.flatMap((s) => [s.text, s.verification ?? ""])]) {
    for (const [, name] of t.matchAll(PLACEHOLDER)) {
      if (!paramNames.has(name)) {
        throw new PlaybookError("bad_param", `Placeholder {{${name}}} is not one of this playbook’s inputs.`);
      }
    }
  }

  const allText = [
    title,
    summary,
    outcome,
    ...steps.flatMap((s) => [s.text, s.verification ?? ""]),
    ...rev.params.flatMap((p) => [p.label, p.default ?? "", ...(p.options ?? [])]),
    ...rev.reviewPoints.map((r) => r.name),
  ];
  if (allText.some(looksLikeCredential)) {
    throw new PlaybookError("credential", "This playbook looks like it contains a credential. Remove it before saving.");
  }

  const reviewPoints = rev.reviewPoints
    .filter((r) => stepIds.has(r.afterStep))
    .map((r) => ({ id: r.id, name: r.name, afterStep: r.afterStep, holds: [...r.holds] }));

  const tools = opts.repinTools && opts.catalog ? repinPlaybookTools(rev.tools, opts.catalog) : rev.tools.map((t) => ({ ...t }));

  return {
    title,
    summary,
    steps,
    params: rev.params.map((p) => ({ ...p, ...(p.options ? { options: [...p.options] } : {}) })),
    tools,
    ...(opts.dropSharedAction === false && rev.sharedAction ? { sharedAction: { ...rev.sharedAction } } : {}),
    reviewPoints,
    outcome,
    source: { author: opts.author, runId: "", planId: "" },
  };
}

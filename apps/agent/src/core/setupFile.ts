// Standalone Agent Setup file format (`.mini-setup.json`): export and import an Agent setup on its own,
// without needing to bundle it inside a Builder `.minipkg` app.
//
// Writing uses an explicit allowlist: personal ids, local model choices, app bindings (`work.app`), built-in
// markers (`work.own`), chat history and learned lessons never leave this device. Credentials or safeguard
// overrides in the method are refused.
//
// Reading trusts nothing in the file: enforces a 128 KiB byte cap, strips unseen/control characters,
// validates `WorkSpec` and optional `BoardKit` strictly, ignores any `model` field, refuses non-empty `apps`
// that filter to empty, and downgrades `mode: "full"` to `"ask"` so an imported file can never silently
// widen permissions. Pure: no DOM, no host calls.
import { isRecord, readOffer, readSpec } from "@mini/types/agentSetup";
import { BOT_LIMITS, isBotScope } from "./bot-limits";
import { specOf } from "./harness/builtin";
import { readSetupKit } from "./harness/picture";
import { wordsRefused } from "./harness/spec";
import type { SetupWork } from "./harness/types";
import { looksLikeCredential } from "./playbooks";
import { SETUP_LIMITS, setupName, type Setup, type SetupEffort } from "./setups";
import type { InteractionMode, Mode } from "./types";

export const SETUP_FILE_FORMAT = "mini.agent.setup";
export const SETUP_FILE_VERSION = 1;
export const SETUP_FILE_ENDING = ".mini-setup.json";
export const SETUP_FILE_MAX_BYTES = 128 * 1024;

const EFFORTS: readonly SetupEffort[] = ["low", "medium", "high", "max"];
const INTERACTIONS: readonly InteractionMode[] = ["act", "plan", "review"];
const MODES: readonly Mode[] = ["ask", "full", "read"];
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | undefined => list.find((x) => x === v);

// Strip invisible control/direction/zero-width characters that can hide text during review.
// biome-ignore lint/suspicious/noMisleadingCharacterClass: each range is stripped intentionally
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180f\u2800\u3164\uffa0\ufe00-\ufe0f]|[\u{e0100}-\u{e01ef}]/gu;
const DRAWN_WS = /^[\n\r\t]$/;

function cleanVisible(text: string): string {
  return text.replace(UNSEEN, (c) => (DRAWN_WS.test(c) ? c : "")).replace(/\r(?!\n)/g, "\n");
}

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

/** "Release check: v2/api" -> "Release check v2 api.mini-setup.json" */
export function setupFileName(name: string): string {
  const base = cleanVisible(name)
    .replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s.]+|[\s.]+$/g, "");
  return `${Array.from(base).slice(0, 60).join("").trim() || "Agent setup"}${SETUP_FILE_ENDING}`;
}

export type ExportSetupResult =
  | { ok: true; name: string; text: string; left: string[] }
  | { ok: false; message: string };

/** Build a sanitised, standalone `.mini-setup.json` file from a saved or built-in Setup. */
export function makeSetupFile(setup: Setup): ExportSetupResult {
  const name = setupName(setup.name);
  if (!name) return { ok: false, message: "Give the setup a name before exporting it." };
  if (looksLikeCredential(name)) return { ok: false, message: "The setup name looks like it contains a secret. Rename it before exporting." };

  const left: string[] = [];
  if (setup.model) left.push("Your chosen model (recipients use their own model).");
  if (setup.work?.app) left.push(`The link to ${setup.work.app.name} (recipients get a standalone editable setup).`);

  let workOut: { spec: ReturnType<typeof specOf>; kit?: SetupWork["kit"] } | undefined;
  if (setup.work) {
    const spec = specOf(setup.work);
    const bad = wordsRefused(spec);
    if (bad) return { ok: false, message: `This setup cannot be exported because part of it looks like a secret or unsafe order: “${bad}”.` };
    if (looksLikeCredential(spec.about) || looksLikeCredential(spec.method)) {
      return { ok: false, message: "This setup looks like it contains a credential. Remove it before exporting." };
    }
    workOut = { spec, ...(setup.work.kit ? { kit: setup.work.kit } : {}) };
  }

  const apps = Array.isArray(setup.apps) ? [...new Set(setup.apps.filter(isBotScope))].slice(0, BOT_LIMITS.scopes) : undefined;
  const payload = {
    format: SETUP_FILE_FORMAT,
    version: SETUP_FILE_VERSION,
    setup: {
      name,
      ...(setup.effort ? { effort: setup.effort } : {}),
      ...(setup.interactionMode ? { interactionMode: setup.interactionMode } : {}),
      ...(setup.mode ? { mode: setup.mode } : {}),
      ...(typeof setup.research === "boolean" ? { research: setup.research } : {}),
      ...(typeof setup.maxSteps === "number" ? { maxSteps: setup.maxSteps } : {}),
      ...(typeof setup.costBudgetUsd === "number" ? { costBudgetUsd: setup.costBudgetUsd } : {}),
      ...(apps?.length ? { apps } : {}),
      ...(workOut ? { work: workOut } : {}),
    },
  };

  const text = `${JSON.stringify(payload, null, 2)}\n`;
  if (new TextEncoder().encode(text).length > SETUP_FILE_MAX_BYTES) {
    return { ok: false, message: "This setup is too large to export as a file." };
  }
  return { ok: true, name: setupFileName(name), text, left };
}

export type ParseSetupResult =
  | { ok: true; setup: Omit<Setup, "id">; notes: string[] }
  | { ok: false; message: string };

/** Parse and validate an imported `.mini-setup.json` file (or raw Builder setup block JSON). */
export function parseSetupFile(text: string): ParseSetupResult {
  if (typeof text !== "string" || !text.trim()) return { ok: false, message: "This file is empty." };
  if (new TextEncoder().encode(text).length > SETUP_FILE_MAX_BYTES) {
    return { ok: false, message: `This file is larger than ${SETUP_FILE_MAX_BYTES / 1024} KB.` };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, message: "This file is not valid JSON." };
  }
  const cleaned = cleanStrings(parsed);
  if (!isRecord(cleaned)) return { ok: false, message: "This file does not contain an Agent setup." };

  // Support standard `.mini-setup.json` envelope AND raw `AgentSetupOffer` JSON (e.g. from Builder's data-mini-setup block).
  let rawSetup: Record<string, unknown>;
  const notes: string[] = [];

  if (cleaned.format !== undefined) {
    if (cleaned.format !== SETUP_FILE_FORMAT) {
      return { ok: false, message: "This file is not a Mini Agent setup file." };
    }
    if (cleaned.version !== SETUP_FILE_VERSION) {
      return { ok: false, message: `This setup file uses version ${String(cleaned.version)}, which this Mini cannot read.` };
    }
    if (!isRecord(cleaned.setup)) {
      return { ok: false, message: "This setup file is missing its setup data." };
    }
    rawSetup = cleaned.setup;
  } else {
    const offer = readOffer(cleaned);
    if ("error" in offer) return { ok: false, message: `This file is not a valid Agent setup: ${offer.error}` };
    const bad = wordsRefused(offer.spec);
    if (bad) return { ok: false, message: `This setup says something a setup may not say: “${bad}”.` };
    let kit: SetupWork["kit"] | undefined;
    if (offer.kit) {
      const k = readSetupKit(offer.kit, offer.name);
      if ("error" in k) return { ok: false, message: `Its board kit cannot be used. ${k.error}` };
      kit = k.kit;
    }
    return {
      ok: true,
      setup: { name: offer.name, work: { spec: offer.spec, ...(kit ? { kit } : {}) } },
      notes,
    };
  }

  const name = setupName(rawSetup.name);
  if (!name) return { ok: false, message: "This setup has no name." };
  if (looksLikeCredential(name)) return { ok: false, message: "This setup name looks like it contains a credential." };

  if (typeof rawSetup.model === "string" && rawSetup.model.trim()) {
    notes.push("The file’s model choice was left out so this setup uses your own model.");
  }

  const effort = oneOf(EFFORTS, rawSetup.effort);
  const interactionMode = oneOf(INTERACTIONS, rawSetup.interactionMode);
  let mode = oneOf(MODES, rawSetup.mode);
  if (mode === "full") {
    mode = "ask";
    notes.push("Its permission mode was set to Ask first so it never makes changes without asking.");
  }

  const apps = Array.isArray(rawSetup.apps)
    ? [...new Set(rawSetup.apps.filter(isBotScope))].slice(0, BOT_LIMITS.scopes)
    : undefined;
  if (Array.isArray(rawSetup.apps) && rawSetup.apps.length && !apps?.length) {
    return { ok: false, message: "This setup’s list of allowed apps could not be read." };
  }

  let work: SetupWork | undefined;
  if (rawSetup.work !== undefined) {
    if (!isRecord(rawSetup.work)) return { ok: false, message: "This setup’s way of working could not be read." };
    const spec = readSpec(rawSetup.work.spec);
    if ("error" in spec) return { ok: false, message: `This setup’s way of working is invalid: ${spec.error}` };
    const bad = wordsRefused(spec);
    if (bad) return { ok: false, message: `This setup says something a setup may not say: “${bad}”.` };
    if (looksLikeCredential(spec.about) || looksLikeCredential(spec.method)) {
      return { ok: false, message: "This setup looks like it contains a credential and was not imported." };
    }
    let kit: SetupWork["kit"] | undefined;
    if (rawSetup.work.kit !== undefined) {
      const k = readSetupKit(rawSetup.work.kit, name);
      if ("error" in k) return { ok: false, message: `Its board kit cannot be used. ${k.error}` };
      kit = k.kit;
    }
    work = { spec, ...(kit ? { kit } : {}) };
  }

  const setup: Omit<Setup, "id"> = {
    name,
    ...(effort ? { effort } : {}),
    ...(interactionMode ? { interactionMode } : {}),
    ...(mode ? { mode } : {}),
    ...(typeof rawSetup.research === "boolean" ? { research: rawSetup.research } : {}),
    ...(typeof rawSetup.maxSteps === "number" && Number.isInteger(rawSetup.maxSteps) && rawSetup.maxSteps >= 1 && rawSetup.maxSteps <= SETUP_LIMITS.steps ? { maxSteps: rawSetup.maxSteps } : {}),
    ...(typeof rawSetup.costBudgetUsd === "number" && Number.isFinite(rawSetup.costBudgetUsd) && rawSetup.costBudgetUsd > 0 && rawSetup.costBudgetUsd <= SETUP_LIMITS.cost ? { costBudgetUsd: rawSetup.costBudgetUsd } : {}),
    ...(apps?.length ? { apps } : {}),
    ...(work ? { work } : {}),
  };

  return { ok: true, setup, notes };
}

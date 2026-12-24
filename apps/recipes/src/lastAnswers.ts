// "Use last answers": the inputs of the last run by hand that worked, offered the next time that recipe is opened. Kept in
// Recipes' own storage on this device, in this workspace, under `last-answers:<recipe>`, by the view that ran it.
//
// No action reads it: an agent or another app that lists recipes, runs or activity never sees it. The worker only takes it
// away, with the recipe or when its inputs change. A value that looks like a secret, or whose input is named like one, is
// never written.
//
// Pure: no storage and no DOM.
import { definitionDigest } from "@mini/sdk/runs";
import { OWN_THINGS, type Recipe, type RecipeInput } from "./core";
import { maskSecrets, secretKey } from "./readable";

export interface LastAnswers {
  v: 1;
  /** The inputs they belong to (`inputsShape`): another shape and they are not used. */
  shape: string;
  values: Record<string, string>;
}

/** A longer answer is not remembered: cutting it would bring back something the person never typed. */
export const MAX_ANSWER = 1000;
/** All of a recipe's answers together. */
export const MAX_ANSWERS = 4000;

/** What the answers depend on. When it was made is in it, so a recipe made again under the same id starts with none. */
export function inputsShape(recipe: Recipe): string {
  return definitionDigest(JSON.stringify([
    recipe.builtin ? 0 : recipe.createdAt ?? 0,
    recipe.inputs.map((i) => [i.name, i.label, i.type, i.required === true, i.default ?? "", i.options ?? []]),
  ]));
}

/** Words for a secret in a label that `secretKey` (names of fields, in English) does not know. */
const SECRET_LABEL = /passwor[td]|kennwort|contrase[nñ]a|\bsenha\b|mot de passe|\bparola\b|парол|密[码碼]|パスワード|비밀번호|\b(?:card|account|routing|passport|social security|national id|tax)\s*(?:number|no\b|nr\b|#)|\biban\b|security (?:question|answer)|\b(?:access|door|gate|entry|alarm)\s*code|licen[cs]e key|\b(?:login|sign[- ]?in|one[- ]time|2fa|mfa|verification)\s*code/i;

/** Does what the recipe calls this input say its value is a secret? */
export function secretInput(i: Pick<RecipeInput, "name" | "label" | "placeholder">): boolean {
  return [i.name, i.label, i.placeholder ?? ""].some((t) => secretKey(t) || SECRET_LABEL.test(t));
}

/** Addresses that let anyone who has them post or sign in. */
const SECRET_ADDRESS = /^https?:\/\/(?:hooks\.slack\.com\/|(?:\w+\.)?discord(?:app)?\.com\/api\/webhooks\/|[^/]*webhook\.office\.com\/|api\.telegram\.org\/bot)|[?&#][^=&#\s]{0,60}(?:token|key|secret|sig|signature|password|passwd|auth|session|code|ticket)=[^&\s]/i;
/** 13 to 19 digits, in groups or not: a payment card. */
const CARD = /(?:^|\D)\d(?:[ -]?\d){12,18}(?:\D|$)/;

/** An unbroken word that mixes letters and digits the way a key does, and a name or a path does not. */
const looksLikeKey = (word: string): boolean => word.split(/[-_./\\@:]/).some((w) => w.length >= 16 && /\d/.test(w) && /[a-z]/i.test(w))
  || (word.length >= 32 && !/[.:\\]/.test(word) && /\d/.test(word) && /[a-z]/.test(word) && /[A-Z]/.test(word));

/** Does this look like something to keep to oneself? Better one plain answer forgotten than one key written down. */
export function secretValue(v: string): boolean {
  if (v.includes("\n")) return v.split("\n").some(secretValue); // several addresses, each looked at as one
  if (maskSecrets(v) !== v || SECRET_ADDRESS.test(v)) return true;
  // A plain address often holds a long id (a shared document, say): only its named parts above count.
  if (/^https?:\/\/\S+$/i.test(v)) return false;
  return CARD.test(v) || v.split(/[\s"'=,;]+/).some(looksLikeKey);
}

/** The answers of a run worth offering again, or null when there is nothing to keep. Blank and default answers need no memory. */
export function answersToKeep(recipe: Recipe, given: Record<string, string>): LastAnswers | null {
  const values: Record<string, string> = {};
  let size = 0;
  for (const i of recipe.inputs) {
    const v = (given[i.name] ?? "").trim();
    if (!v || v === i.default || v.length > (i.multiline ? MAX_ANSWERS : MAX_ANSWER) || size + v.length > MAX_ANSWERS || secretInput(i) || secretValue(v)) continue;
    size += v.length;
    values[i.name] = v;
  }
  return Object.keys(values).length ? { v: 1, shape: inputsShape(recipe), values } : null;
}

/** What was stored, checked: only this recipe's inputs, as they are now, under the same rules as when it was written. */
export function readAnswers(raw: unknown, recipe: Recipe): Record<string, string> | null {
  const r = raw as Partial<LastAnswers> | null | undefined;
  if (typeof r !== "object" || r === null || r.v !== 1 || r.shape !== inputsShape(recipe) || typeof r.values !== "object" || r.values === null) return null;
  const stored = r.values as Record<string, unknown>;
  const given = Object.fromEntries(recipe.inputs.flatMap((i) => {
    const v = Object.hasOwn(stored, i.name) ? stored[i.name] : undefined;
    return typeof v === "string" && (i.type !== "choice" || i.options?.includes(v)) ? [[i.name, v] as const] : [];
  }));
  return answersToKeep(recipe, given)?.values ?? null;
}

/** The answers in one line, in the order of the inputs. */
export const answersLine = (recipe: Recipe, values: Record<string, string>): string =>
  recipe.inputs.map((i) => (values[i.name] && OWN_THINGS.has(i.type) ? `the same ${i.type}` : values[i.name] ?? "").replace(/\s+/g, " ")).filter(Boolean).join(" · ");

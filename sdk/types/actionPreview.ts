// An action's preview hint (CONTRACT § 3, "Action previews"; LABS-BUILT.md "The bar knows the pane", app previews).
//
// An action may declare `preview: { kind: "text", template }`: one plain sentence that says what the action would do,
// with `{key}` placeholders for keys of its own input schema. The shell fills it from what the person has typed for
// that action (the palette's form, or the text typed in the bar) and draws it in the selected row's detail and, with
// the bar anchored to the app's pane, as a ghost line over that pane. Nothing is run, asked or sent to the app to draw
// it: no dry run, no worker call, no frame message. So a preview is a hint the app wrote, never a promise; the approval
// card and the action's own result stay what counts.
//
// The rules here are the whole contract, shared with any host that keeps the field
// (cases: sdk/js/contract/action-preview.cases.json).

/** The one kind today: a static sentence with placeholders. Other kinds may come later; a reader skips kinds it does not know. */
export interface ActionPreviewText {
  kind: "text";
  /** At most `PREVIEW_TEMPLATE_MAX` characters, one line. `{key}` is filled from the input; `{{` and `}}` are literal braces. */
  template: string;
}
export type ActionPreview = ActionPreviewText;

export const PREVIEW_TEMPLATE_MAX = 160;
/** Most placeholders one template may hold. */
export const PREVIEW_MAX_KEYS = 4;
/** A filled value is cut to this many characters (then "…"). */
export const PREVIEW_VALUE_MAX = 60;

export type ActionPreviewCheck = { ok: true; preview: ActionPreview; keys: string[] } | { ok: false; error: string };

/** One piece of a filled preview: plain template text, or a placeholder with its value (null while nothing is typed). */
export type PreviewPart = { text: string } | { key: string; value: string | null };
export interface FilledPreview {
  parts: PreviewPart[];
  /** The sentence as one string; an unfilled placeholder reads `‹key›`. */
  text: string;
  /** Every placeholder has a value. */
  complete: boolean;
}

const KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;
// C0 and C1 controls, DEL, and the bidirectional controls that can make a line read other than it is.
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const UNSAFE = /[\u0000-\u001f\u007f-\u009f؜‎‏‪-‮⁦-⁩]/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const UNSAFE_ALL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f؜‎‏‪-‮⁦-⁩]/g;

type Token = { text: string } | { key: string };

/** Split a template into text and `{key}` tokens; null when a brace is unmatched or a key is not a plain name. */
function tokenize(t: string): Token[] | null {
  const out: Token[] = [];
  let buf = "";
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === "{" && t[i + 1] === "{") { buf += "{"; i++; continue; }
    if (c === "}" && t[i + 1] === "}") { buf += "}"; i++; continue; }
    if (c === "}") return null;
    if (c === "{") {
      const end = t.indexOf("}", i + 1);
      if (end < 0) return null;
      const key = t.slice(i + 1, end);
      if (!KEY.test(key)) return null;
      if (buf) { out.push({ text: buf }); buf = ""; }
      out.push({ key });
      i = end;
      continue;
    }
    buf += c;
  }
  if (buf) out.push({ text: buf });
  return out;
}

/** The input schema's property names, or null when it declares none. */
function inputKeys(input: unknown): Set<string> | null {
  const props = input && typeof input === "object" ? (input as { properties?: unknown }).properties : undefined;
  if (!props || typeof props !== "object" || Array.isArray(props)) return null;
  return new Set(Object.keys(props));
}

/**
 * Check an action's `preview` against its input schema. A missing preview is not an error for the action: callers
 * skip the field when this answers `ok: false`. Errors: not an object, an unknown kind, an empty, multi-line or too
 * long template, unsafe characters, a malformed placeholder, too many placeholders, or a placeholder that is not a key
 * of the input schema.
 */
export function checkActionPreview(preview: unknown, input?: unknown): ActionPreviewCheck {
  if (!preview || typeof preview !== "object" || Array.isArray(preview)) return { ok: false, error: "preview is not an object" };
  const p = preview as { kind?: unknown; template?: unknown };
  if (p.kind !== "text") return { ok: false, error: `preview kind ${JSON.stringify(p.kind)} is not known` };
  if (typeof p.template !== "string") return { ok: false, error: "preview template is not a string" };
  const template = p.template;
  if (!template.trim()) return { ok: false, error: "preview template is empty" };
  if ([...template].length > PREVIEW_TEMPLATE_MAX) return { ok: false, error: `preview template is longer than ${PREVIEW_TEMPLATE_MAX} characters` };
  if (UNSAFE.test(template)) return { ok: false, error: "preview template has a line break or a control character" };
  const tokens = tokenize(template);
  if (!tokens) return { ok: false, error: "preview template has an unmatched brace or a placeholder that is not a plain name" };
  const keys = [...new Set(tokens.flatMap((t) => ("key" in t ? [t.key] : [])))];
  if (keys.length > PREVIEW_MAX_KEYS) return { ok: false, error: `preview template has more than ${PREVIEW_MAX_KEYS} placeholders` };
  const known = inputKeys(input);
  const stray = keys.find((k) => !known?.has(k));
  if (stray) return { ok: false, error: `preview placeholder {${stray}} is not a key of the action's input` };
  return { ok: true, preview: { kind: "text", template }, keys };
}

/**
 * The text a typed value contributes: strings as their first line, trimmed, spaces collapsed, unsafe characters
 * removed and cut to `PREVIEW_VALUE_MAX`; finite numbers and booleans as written; anything else (empty, objects,
 * arrays) is not filled, so a preview never prints structured data.
 */
export function previewValue(v: unknown): string | null {
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : null;
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v !== "string") return null;
  const line = (v.replace(/\r\n?/g, "\n").split("\n").find((l) => l.trim()) ?? "").replace(/\s+/g, " ").replace(UNSAFE_ALL, "").trim();
  if (!line) return null;
  const chars = [...line];
  return chars.length > PREVIEW_VALUE_MAX ? `${chars.slice(0, PREVIEW_VALUE_MAX - 1).join("").trimEnd()}…` : line;
}

/** Fill a checked preview from the typed values (keyed by input key). Pure; reads nothing else. */
export function fillPreview(preview: ActionPreview, values: Readonly<Record<string, unknown>>): FilledPreview {
  const tokens = tokenize(preview.template) ?? [{ text: preview.template }];
  const parts: PreviewPart[] = tokens.map((t) => ("key" in t ? { key: t.key, value: previewValue(Object.hasOwn(values, t.key) ? values[t.key] : undefined) } : { text: t.text }));
  const text = parts.map((p) => ("text" in p ? p.text : p.value ?? `‹${p.key}›`)).join("");
  return { parts, text, complete: parts.every((p) => "text" in p || p.value !== null) };
}

/** The checked preview of an action from the catalog (`ActionDef`/`ActionInfo`), or null when it has none or it is invalid. */
export function actionPreviewOf(action: { preview?: unknown; input?: unknown } | null | undefined): ActionPreview | null {
  if (!action || action.preview === undefined) return null;
  const c = checkActionPreview(action.preview, action.input);
  return c.ok ? c.preview : null;
}

// First look (Labs, off by default): a short note an app shows once to each person the first time they open a new version. The author
// writes it here; the manifest carries it as `intro` (crates/mini-contract `IntroBlock`, the same limits); the shell draws it as plain
// text over the app's pane. Pure: the editor in ui/FirstLook.tsx and the checks in validate.ts use these.
import type { Draft, IntroDraft, IntroNoteDraft } from "./types";

/** The host's limits (crates/mini-contract INTRO_*): notes per intro, and characters per field. */
export const INTRO_LIMITS = { notes: 3, title: 60, body: 200, badge: 12 } as const;
/** What a new note's badge says until the author changes it. */
export const DEFAULT_BADGE = "New";

/** Characters as the host counts them (Unicode scalar values), not UTF-16 units. */
export const chars = (s: string): number => [...s].length;
/** A control character (Unicode Cc, as Rust's `char::is_control`): the host refuses one in any field. */
export const hasControl = (s: string): boolean => /[\u0000-\u001f\u007f-\u009f]/.test(s);

const blank = (n: IntroNoteDraft) => !n.title.trim() && !n.body.trim();

/**
 * The manifest's `intro` for a draft, or undefined when it has no note with a title and a body. Blank rows are left out; a half
 * filled note stays in, so the check (validate.ts) names it rather than it vanishing from what members see.
 */
export function introOf(d: Pick<Draft, "intro">): { badge?: string; notes: { title: string; body: string; view?: string }[] } | undefined {
  const i = d.intro;
  if (!i) return undefined;
  const notes = i.notes.filter((n) => !blank(n));
  if (!notes.some((n) => n.title.trim() && n.body.trim())) return undefined;
  const badge = i.badge?.trim();
  return {
    ...(badge ? { badge } : {}),
    notes: notes.map((n) => ({ title: n.title.trim(), body: n.body.trim(), ...(n.view ? { view: n.view } : {}) })),
  };
}

// ---- edits (each returns a new draft)

/** Start an intro with one empty note and the default badge. */
export const startIntro = (d: Draft): Draft => (d.intro ? d : { ...d, intro: { badge: DEFAULT_BADGE, notes: [{ title: "", body: "" }] } });
export const clearIntro = (d: Draft): Draft => { const { intro: _gone, ...rest } = d; return rest; };
export const setBadge = (d: Draft, badge: string): Draft => ({ ...d, intro: { ...(d.intro ?? { notes: [] }), badge } });
export function addNote(d: Draft): Draft {
  const i = d.intro ?? { badge: DEFAULT_BADGE, notes: [] };
  if (i.notes.length >= INTRO_LIMITS.notes) return d;
  return { ...d, intro: { ...i, notes: [...i.notes, { title: "", body: "" }] } };
}
export function removeNote(d: Draft, index: number): Draft {
  const i = d.intro;
  if (!i) return d;
  const notes = i.notes.filter((_, k) => k !== index);
  return notes.length ? { ...d, intro: { ...i, notes } } : clearIntro(d);
}
export function patchNote(d: Draft, index: number, patch: Partial<IntroNoteDraft>): Draft {
  const i = d.intro;
  if (!i || !i.notes[index]) return d;
  return {
    ...d,
    intro: {
      ...i,
      notes: i.notes.map((n, k) => {
        if (k !== index) return n;
        const next = { ...n, ...patch };
        if (!next.view) delete next.view;
        return next;
      }),
    },
  };
}

// ---- checks

export interface IntroProblem { code: string; message: string; path: string }

/** The same rules as the host (crates/mini-contract `validate_intro`), on the draft, in plain words. `views`: the manifest's view ids. */
export function introProblems(d: Pick<Draft, "intro">, views: readonly string[]): IntroProblem[] {
  const i = d.intro;
  if (!i) return [];
  const out: IntroProblem[] = [];
  const notes = i.notes.map((n, k) => ({ n, k })).filter(({ n }) => !blank(n));
  if (!notes.length) return out; // nothing written yet: no intro goes into the manifest
  if (notes.length > INTRO_LIMITS.notes) out.push({ code: "intro.notes", message: `First look has room for ${INTRO_LIMITS.notes} notes. Remove one.`, path: "intro.notes" });
  const badge = i.badge ?? "";
  if (badge.trim() && (chars(badge.trim()) > INTRO_LIMITS.badge || hasControl(badge))) out.push({ code: "intro.badge", message: `Keep the badge to ${INTRO_LIMITS.badge} characters on one line, like “New”.`, path: "intro.badge" });
  for (const { n, k } of notes) {
    const at = `intro.notes[${k}]`;
    const label = notes.length > 1 ? `Note ${k + 1}` : "The note";
    if (!n.title.trim()) out.push({ code: "intro.title", message: `${label} needs a title.`, path: `${at}.title` });
    else if (chars(n.title.trim()) > INTRO_LIMITS.title || hasControl(n.title)) out.push({ code: "intro.title", message: `${label}'s title must be one line of at most ${INTRO_LIMITS.title} characters.`, path: `${at}.title` });
    if (!n.body.trim()) out.push({ code: "intro.body", message: `${label} needs a line of text under its title.`, path: `${at}.body` });
    else if (chars(n.body.trim()) > INTRO_LIMITS.body || hasControl(n.body)) out.push({ code: "intro.body", message: `${label}'s text must be one paragraph of at most ${INTRO_LIMITS.body} characters, without line breaks.`, path: `${at}.body` });
    if (n.view && !views.includes(n.view)) out.push({ code: "intro.view", message: `${label} is set to show on the view “${n.view}”, which this app does not have. Choose another view, or any view.`, path: `${at}.view` });
  }
  return out;
}

// ---- storage

/** An intro from storage that may be old or damaged: unusable parts are dropped, and an intro without notes is no intro. */
export function reviveIntro(raw: unknown): IntroDraft | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as { badge?: unknown; notes?: unknown };
  const notes = Array.isArray(r.notes)
    ? r.notes.flatMap((n): IntroNoteDraft[] => {
        if (!n || typeof n !== "object") return [];
        const o = n as { title?: unknown; body?: unknown; view?: unknown };
        if (typeof o.title !== "string" || typeof o.body !== "string") return [];
        return [{ title: o.title, body: o.body, ...(typeof o.view === "string" && o.view ? { view: o.view } : {}) }];
      }).slice(0, INTRO_LIMITS.notes)
    : [];
  if (!notes.length) return undefined;
  return { ...(typeof r.badge === "string" ? { badge: r.badge } : {}), notes };
}

// Small pure helpers (unit-tested).

import { isTeamWorkspace } from "@mini/types/workspace";
/** Strip the account prefix a host adds to ids ("acct_1/ws_2" -> "ws_2"). */
export function bare(id: string | undefined | null): string {
  if (!id) return "";
  const i = id.lastIndexOf("/");
  return i >= 0 ? id.slice(i + 1) : id;
}

/** Names as a person counts: "Sprint 2" comes before "Sprint 10". */
export const byWords: (a: string, b: string) => number = new Intl.Collator(undefined, { numeric: true }).compare;

type WorkspaceLabelInput = { id: string; name: string; slug?: string | undefined };

/** Use the same complete-group rule as the Mine list, and only existing, valid workspace short names. */
export function workspaceDisplayNames(workspaces: readonly WorkspaceLabelInput[]): Map<string, string> {
  const ids = new Set(workspaces.flatMap((w) => typeof w.id === "string" ? [w.id.toLowerCase(), bare(w.id).toLowerCase()] : []));
  const groups = new Map<string, WorkspaceLabelInput[]>();
  const seen = new Set<string>();
  for (const w of workspaces) {
    const id = bare(w.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    if (typeof w.name !== "string" || !w.name.trim()) continue;
    const same = groups.get(w.name) ?? [];
    same.push(w);
    groups.set(w.name, same);
  }
  const labels = new Map<string, string>();
  for (const [name, group] of groups) {
    if (group.length < 2) continue;
    const slugs = group.map((w) => typeof w.slug === "string" ? w.slug.trim() : "");
    // Workspace slug grammar: 1–48 lowercase letters, digits and internal dashes.
    if (slugs.some((slug) => !/^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/.test(slug) || ids.has(slug))
      || new Set(slugs.map((slug) => slug.toLowerCase())).size !== group.length) continue;
    for (const [i, w] of group.entries()) labels.set(w.id, `${name} (${slugs[i]})`);
  }
  return labels;
}

export function isLocalContext(ctx: { account?: string; workspace?: string } | undefined | null): boolean {
  return !isTeamWorkspace(ctx);
}

const EMAIL = /^[^\s@,;<>()]+@[^\s@,;<>()]+\.[^\s@,;<>()]{2,}$/;
export const isEmail = (s: string) => EMAIL.test(s.trim());

/** Split pasted text ("a@x.com, b@x.com\nc@x.com") into unique, lower-cased valid emails and the rejects. */
export function parseEmails(text: string, existing: string[] = []): { emails: string[]; invalid: string[] } {
  const seen = new Set(existing.map((e) => e.toLowerCase()));
  const emails: string[] = [];
  const invalid: string[] = [];
  // "Ana Reyes <ana@x.com>", as mail programs copy it: the name before the brackets is not a wrong address. A word with an @ or
  // a dot inside is one, so it is still looked at.
  const plain = text.replace(/([^<>;\n]*)<([^<>]*)>/g, (_, before: string, inside: string) => `${before.split(/[\s,]+/).filter((w) => /@|\w\.\w/.test(w)).join(" ")} ${inside} `);
  for (const raw of plain.split(/[\s,;]+/)) {
    const t = raw.replace(/^(?:[<("']|mailto:)+|[>)"'.]+$/gi, "").trim();
    if (!t) continue;
    if (!isEmail(t)) { invalid.push(t); continue; }
    const k = t.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    emails.push(k);
  }
  return { emails, invalid };
}

/** What is wrong with one address, in words that say how to mend it. */
const emailProblem = (t: string): string => {
  const [name, domain, ...more] = t.split("@");
  if (domain === undefined) return `“${t}” has no @.`;
  if (more.length) return `“${t}” has more than one @.`;
  if (!name) return `“${t}” has nothing before the @.`;
  if (!/\.[^.]{2,}$/.test(domain)) return `“${t}” needs an ending, like .com.`;
  return `“${t}” is not an email address.`;
};
/** The addresses that cannot be used, up to three by name. */
export function badEmails(list: string[]): string {
  return [...list.slice(0, 3).map(emailProblem), ...(list.length > 3 ? [`${list.length - 3} more cannot be used either.`] : [])].join(" ");
}

export function slugify(s: string): string {
  return s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
}

export function plural(n: number, one: string, many = one + "s"): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function greeting(now = new Date()): string {
  const h = now.getHours();
  return h < 5 ? "Hello" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

export function firstName(name: string | undefined, email?: string): string {
  const n = (name ?? "").trim();
  if (n) return n.split(/\s+/)[0];
  return (email ?? "").split("@")[0] ?? "";
}

export function hostOf(url: string | undefined): string {
  if (!url) return "";
  try { return new URL(url).host; } catch { return url.replace(/^https?:\/\//, "").replace(/\/.*$/, ""); }
}

/** Counts per day for the last `weeks` weeks (oldest first, `weeks*7` entries, today last). Accepts number[], {day|date,count}[] or a date->count map. */
export function activityDays(raw: unknown, weeks = 20, now = Date.now()): number[] {
  const total = weeks * 7;
  const out = new Array<number>(total).fill(0);
  const dayMs = 86_400_000;
  const today = Math.floor(now / dayMs);
  const put = (dayIndex: number, n: number) => {
    const i = total - 1 - (today - dayIndex);
    if (i >= 0 && i < total) out[i] += n;
  };
  if (Array.isArray(raw)) {
    if (raw.every((x) => typeof x === "number")) {
      const nums = raw as number[];
      const off = total - nums.length;
      nums.forEach((n, i) => { const j = off + i; if (j >= 0 && j < total) out[j] = n; });
      return out;
    }
    for (const e of raw as any[]) {
      const d = e?.day ?? e?.date ?? e?.at;
      const n = Number(e?.count ?? e?.n ?? e?.total ?? 0);
      const t = typeof d === "number" ? (d > 1e11 ? d : d * dayMs) : Date.parse(String(d));
      if (Number.isFinite(t)) put(Math.floor(t / dayMs), n);
    }
  } else if (raw && typeof raw === "object") {
    for (const [d, n] of Object.entries(raw as Record<string, unknown>)) {
      const t = /^\d+$/.test(d) ? Number(d) : Date.parse(d);
      if (Number.isFinite(t)) put(Math.floor((t > 1e11 ? t : t * dayMs) / dayMs), Number(n) || 0);
    }
  }
  return out;
}

/** Events per hour for the last 24 hours (oldest first), by the hours of the clock here: in India they begin at half past one of UTC. */
export function hourlyBuckets(times: number[], now = Date.now()): number[] {
  const out = new Array<number>(24).fill(0);
  const hour = 3_600_000;
  const off = new Date(now).getTimezoneOffset() * 60_000, hourOf = (t: number) => Math.floor((t - off) / hour);
  const end = hourOf(now);
  for (const t of times) {
    const i = 23 - (end - hourOf(t));
    if (i >= 0 && i < 24) out[i]++;
  }
  return out;
}

export function fmtTime(ms: number | undefined | null): string {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 946_684_800_000) return "";
  return new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}
export function fmtDate(ms: number | undefined | null): string {
  // Anything before 2000 is a missing or zeroed timestamp (or seconds written as milliseconds), never a real date for this product: show nothing rather than 1970.
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 946_684_800_000) return "";
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export interface WhenOption { value: string; label: string; at?: number }
/** When an offboarding can run: now, in an hour, tomorrow at 18:00, next Friday at 18:00 (local time). `at` is unix ms; "custom" has none. */
export function whenOptions(now: number = Date.now()): WhenOption[] {
  const d = new Date(now);
  const at18 = (base: Date, addDays: number) => { const x = new Date(base); x.setDate(x.getDate() + addDays); x.setHours(18, 0, 0, 0); return x.getTime(); };
  const tomorrow = at18(d, 1);
  const toFri = (5 - d.getDay() + 7) % 7;
  let friday = at18(d, toFri);
  if (friday <= now + 3_600_000) friday = at18(d, toFri + 7);
  // The clock alone: cutting it out of a longer string left only "PM" where the time is written with one.
  const clock = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const out: WhenOption[] = [
    { value: "now", label: "Now", at: now },
    { value: "1h", label: "In 1 hour", at: now + 3_600_000 },
    { value: "tomorrow", label: `Tomorrow, ${clock(tomorrow)}`, at: tomorrow },
  ];
  if (Math.abs(friday - tomorrow) > 3_600_000) out.push({ value: "friday", label: `Friday, ${clock(friday)}`, at: friday });
  out.push({ value: "custom", label: "Pick a date and time" });
  return out;
}

export const MAX_LOGO = 20_000;

/** Returns a message when the SVG is unusable or unsafe to show, otherwise "". Empty input is fine (no logo). */
export function logoProblem(svg: string): string {
  const t = svg.trim();
  if (!t) return "";
  if (t.length > MAX_LOGO) return "The logo is too large. Keep it under 20 KB.";
  if (!/^<svg[\s>]/i.test(t) || !/<\/svg>\s*$/i.test(t)) return "Paste the full SVG markup, starting with <svg and ending with </svg>.";
  if (/<script|<foreignObject|\son[a-z]+\s*=|javascript:/i.test(t)) return "The logo cannot contain scripts or event handlers.";
  return "";
}


/** Someone the organisation no longer has: the portal knows the id and no person behind it. */
export const FORMER = "A former member";
/** A name in the middle of a sentence. */
export const midName = (name: string): string => (name === FORMER ? "a former member" : name);

/** The date line under an invitation, worded for its state. An expired invitation with no usable date reads just "Expired"; other states say nothing without a date. */
export function inviteWhen(i: { state?: string; expiresAt?: number | null; acceptedAt?: number | null; revokedAt?: number | null }): string {
  const say = (word: string, at: number | null | undefined, alone = false) => { const d = fmtDate(at); return d ? `${word} ${d}` : alone ? word : ""; };
  switch (i.state ?? "pending") {
    case "pending": return say("Expires", i.expiresAt);
    case "expired": return say("Expired", i.expiresAt, true);
    case "accepted": return say("Accepted", i.acceptedAt);
    case "revoked": return say("Revoked", i.revokedAt);
    default: return "";
  }
}

/** Refused because their role is no longer the one the change was made from (docs/PORTAL_API.md, Changing access from a list); nothing for any other failure. */
export function accessChangedFirst(e: unknown, name: string, label: (role: string) => string = (r) => r): string | undefined {
  const d = (e as { detail?: { code?: unknown; role?: unknown } | null } | null | undefined)?.detail;
  if (d?.code !== "access_changed") return undefined;
  const now = typeof d.role === "string" ? label(d.role).toLowerCase() : "";
  return `Not done: a teammate changed this first. ${name} is ${now ? `${/^[aeiou]/.test(now) ? "an" : "a"} ${now} now` : "not here any more"}.`;
}

/** Why a scheduled removal could not be called off, in one plain sentence, or undefined for any other failure. */
export function keepRefusal(e: unknown): string | undefined {
  const x = e as { status?: unknown; message?: unknown; detail?: { code?: unknown } | null } | null | undefined;
  if (x?.detail?.code === "already_removed") return "They were already removed. Restore them from Removed people on Members.";
  if (x?.status === 403) return /owner/i.test(String(x.message ?? "")) ? "Only an owner can keep an owner." : "Only owners and admins can keep people.";
  // An older Portal has no such call. There, joining again with an invitation does the same.
  if (x?.status === 405 || /no such endpoint/i.test(String(x?.message ?? ""))) return "This portal needs an update to do that. Until then, invite them again: they stay once they accept.";
  return undefined;
}

/** One plain sentence for why a restore was refused, or undefined when the failure is something else (the caller then shows the usual message). Reads the portal's code, status or wording; never shows a code. */
export function restoreRefusal(e: unknown): string | undefined {
  const x = e as { code?: unknown; status?: unknown; message?: unknown; detail?: { code?: unknown } | null } | null | undefined;
  const code = String(x?.code ?? ""), detail = String(x?.detail?.code ?? ""), msg = String(x?.message ?? "");
  if (detail === "restore_window_passed" || /more than \d+ days ago/i.test(msg)) return "They were removed more than 30 days ago, so they cannot be restored. Invite them again instead.";
  if (code === "forbidden" || x?.status === 403) return /owner/i.test(msg) ? "Only an owner can restore an owner." : "Only owners and admins can restore people.";
  if (detail === "not_removed" || /still being offboarded/i.test(msg)) return "They are still being offboarded, so there is nothing to restore yet.";
  if (code === "not_found" || x?.status === 404) return "This person is no longer in the removed list, so nothing was restored.";
  if (code === "conflict" || x?.status === 409) return "Someone else changed this person first, so nothing was restored. The list now shows the current state.";
  return undefined;
}

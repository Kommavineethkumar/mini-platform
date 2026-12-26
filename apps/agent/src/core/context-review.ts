/**
 * Per-run context review (Prompt 35).
 *
 * Before a run, the person sees every item it will read (attachments, pinned items, project instruction files, memory
 * notes, bot skills), each with why it is included, a revision (a hash of its body) and where it is going. They may
 * remove items, then launch with the reviewed set. At launch the run collects its context again through the SAME
 * routine (`contextItems`) and gates it against the review (`gateContext`):
 *
 * - An item's id embeds the run's workspace/project scope, so an item from another project never matches a reviewed one:
 *   a lookalike is never substituted.
 * - A reviewed item that changed, disappeared or became unreadable blocks the run by default; with `onProblem: "omit"`
 *   it is left out and the record says why.
 * - An item that appeared after the review is left out ("not_reviewed"), never silently added.
 * - Text going to the provider on a reviewed run has secrets replaced with `[redacted]` (`redactSecrets`).
 *
 * The run keeps a `ConsumedContext` record of what was sent, what was left out and why, or why it was blocked.
 */
import { estimateTokens } from "./compact";
import { attachmentDisplayName } from "./launch";
import type { MemoryConfig } from "./memory/config";
import type { MemoryEngine } from "./memory/engine";
import { coreBlock, retrievedBlock, NONE, type Injected } from "./memory/inject";
import { pageBlock, pageValid, type ScopedPage } from "./memory/onepager";
import { redactSecrets } from "./memory/safety";
import type { MemoryContext, MemoryItem, Page } from "./memory/types";
import { joinProjectInstructions, projectInstructionBodies } from "./project-context";
import { matchesRunSkillRead } from "./skillUse";
import { GUIDE_NAME } from "./team/guide";
import { imageAttachment } from "./vision";
import type { AgentPlatform, ContentBlock, ContextAttachment, PinnedContextItem, ProjectContextInfo, RunContext, SkillBody, SkillInfo } from "./types";

export type ContextItemKind = "attachment" | "pinned" | "instruction" | "memory" | "skill";

/** The workspace and project a run reads in. Part of every item id. */
export interface ContextScope {
  workspace?: string;
  project?: string;
}

/** Where the context is going: the model and provider the run will call (and the model it falls back to). */
export interface ContextDestination {
  provider?: string;
  model?: string;
  fallbackModel?: string;
}

export interface ContextItem {
  /** `kind:workspace/project:local-id`. Stable across preview and launch while the item is the same item. */
  id: string;
  kind: ContextItemKind;
  label: string;
  /** Why the run reads it, in plain words. */
  reason: string;
  /** A hash of the body as read; a different revision means the content changed since the review. */
  revision: string;
  scope: ContextScope;
  bytes: number;
  /** Secrets that will be replaced with `[redacted]` before the body is sent. */
  redactions: number;
  /**
   * About how many tokens the item adds to the request, by the same estimate the context meter uses (`estimateTokens`).
   * An estimate, never the provider's count; absent on a review saved before sizes were kept.
   */
  tokens?: number;
}

/** An item the run would read but cannot, because the host refused access. */
export interface DeniedContextItem {
  id: string;
  kind: ContextItemKind;
  label: string;
}

export interface ContextPreview {
  scope: ContextScope;
  destination: ContextDestination;
  items: ContextItem[];
  denied: DeniedContextItem[];
  createdAt: number;
}

/** What the person approved: the items they kept (at the revision they saw) and the ones they took out. */
export interface ContextReview {
  scope: ContextScope;
  destination: ContextDestination;
  items: { id: string; revision: string }[];
  removed?: string[];
  /** What to do when a reviewed item changed, is missing or was denied. Default "block". */
  onProblem?: "block" | "omit";
}

export type ContextProblem = "changed" | "missing" | "denied" | "scope_changed" | "destination_changed";
export type LeftOutReason = "removed" | "not_reviewed" | ContextProblem;

/** What a reviewed run actually sent, what it left out and why, or why it did not start. */
export interface ConsumedContext {
  scope: ContextScope;
  destination: ContextDestination;
  sent: { id: string; kind: ContextItemKind; label: string; revision: string; redactions: number; tokens?: number }[];
  leftOut: { id: string; label?: string; reason: LeftOutReason }[];
  blocked?: { problems: { id: string; label?: string; reason: ContextProblem }[] };
  at: number;
}

/** The raw material a run reads, as loaded for this run. Preview and launch build it the same way. */
export interface RunSources {
  scope: ContextScope;
  attachments?: readonly ContextAttachment[];
  pinned?: readonly PinnedContextItem[];
  project?: ProjectContextInfo;
  /** Memory notes always shown (pinned, preference, procedure). */
  memoryCore?: readonly MemoryItem[];
  /** Memory notes recalled for this message. */
  memoryRecalled?: readonly MemoryItem[];
  /** Memory notes the one-pager lists one by one (facts and the latest finished tasks). */
  memoryProfile?: readonly MemoryItem[];
  /** One-pagers the daily tidy wrote, shown as written. */
  memoryPages?: readonly ScopedPage[];
  skills?: readonly { name: string; body: string }[];
  unverifiedSkills?: readonly string[];
  /** The person's own rules (person-rules.ts). Taking one out keeps its words from the model; what Mini checks by itself still holds. */
  rules?: readonly { id: string; text: string }[];
}

const encoder = new TextEncoder();

export function contextItemId(kind: ContextItemKind, scope: ContextScope, local: string): string {
  return `${kind}:${scope.workspace ?? ""}/${scope.project ?? ""}:${local}`;
}

/** A written one-pager's local id (one per scope, so it can never collide with a note's id). */
export const pageLocalId = (p: Pick<ScopedPage, "scope">) => `page.${p.scope}`;

/** An attachment's local id: its position and label in the message (attachments travel with the message itself). */
export function attachmentKey(a: Pick<ContextAttachment, "label">, index: number): string {
  return `${index}:${a.label}`;
}

function attachmentBody(a: ContextAttachment): string {
  return [a.kind, a.label, a.text, a.data ?? "", a.url ?? "", a.excerpt ?? "", ...(a.from ? [JSON.stringify(a.from)] : [])].join("\u0000");
}

/** sha-256 of the text (hex, first 32 characters). */
export async function revisionOf(text: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error("Context review needs Web Crypto to fingerprint items.");
  const digest = new Uint8Array(await subtle.digest("SHA-256", encoder.encode(text)));
  return Array.from(digest.slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Let the local review UI confirm the text it displays from a draft is the exact reviewed capture. */
export function attachmentRevision(attachment: ContextAttachment): Promise<string> {
  return revisionOf(attachmentBody(attachment));
}

/** Every item the run will read, in the order they reach the model. */
export async function contextItems(src: RunSources): Promise<ContextItem[]> {
  const { scope } = src;
  const raw: { kind: ContextItemKind; local: string; label: string; reason: string; body: string; sent: string; size?: ContentBlock[] }[] = [];
  const attachments = src.attachments ?? [];
  attachments.forEach((a, i) => { raw.push({ kind: "attachment", local: attachmentKey(a, i), label: attachmentDisplayName(attachments, i), reason: "Attached to this message", body: attachmentBody(a), sent: `${a.text}\n${a.excerpt ?? ""}`, size: attachmentSize(a) }); });
  for (const x of src.pinned ?? []) raw.push({ kind: "pinned", local: x.id, label: x.label, reason: "Pinned to this chat", body: x.content, sent: x.content });
  for (const f of projectInstructionBodies(src.project)) raw.push({ kind: "instruction", local: f.path, label: f.path, reason: f.path === GUIDE_NAME ? "Guidelines your team wrote and you turned on" : "Instruction file of this project", body: f.body, sent: f.body });
  for (const r of src.rules ?? []) raw.push({ kind: "instruction", local: `your-rule/${r.id}`, label: r.text.slice(0, 80), reason: "Your rule, for every chat", body: r.text, sent: r.text });
  for (const m of src.memoryCore ?? []) raw.push({ kind: "memory", local: m.id, label: m.text.slice(0, 80), reason: "Saved note always shown in this scope", body: m.text, sent: m.text });
  for (const m of src.memoryRecalled ?? []) raw.push({ kind: "memory", local: m.id, label: m.text.slice(0, 80), reason: "Saved note recalled as relevant to this message", body: m.text, sent: m.text });
  for (const m of src.memoryProfile ?? []) raw.push({ kind: "memory", local: m.id, label: m.text.slice(0, 80), reason: "Saved note in the memory summary", body: m.text, sent: m.text });
  for (const x of src.memoryPages ?? []) raw.push({ kind: "memory", local: pageLocalId(x), label: `Memory summary (${x.scope})`, reason: "Summary the daily tidy wrote from saved notes", body: x.page.text, sent: x.page.text });
  for (const s of src.skills ?? []) raw.push({ kind: "skill", local: s.name, label: s.name, reason: "Skill this bot always works with", body: s.body, sent: s.body });
  return Promise.all(raw.map(async (r) => {
    const sent = redactSecrets(r.sent);
    return {
      id: contextItemId(r.kind, scope, r.local),
      kind: r.kind,
      label: r.label,
      reason: r.reason,
      revision: await revisionOf(r.body),
      scope: { ...scope },
      bytes: encoder.encode(r.body).byteLength,
      redactions: sent.count,
      tokens: r.size ? sizeTokens(r.size) : estimateTokens([], sent.text),
    };
  }));
}

/** Longest attachment text a message carries (as `userContent` cuts it). */
const ATTACHMENT_TEXT_CHARS = 40_000;
const SKILL_TEXT_CHARS = 60_000;

function sizeTokens(size: ContentBlock[]): number {
  return estimateTokens([{ role: "user", content: size }]);
}

/**
 * About how many tokens an attachment adds to the message: the same estimate the run's context review gives it
 * (`contextItems`), so the composer's "N attached · about X tokens" line and the review agree.
 */
export function attachmentTokens(a: ContextAttachment): number {
  return sizeTokens(attachmentSize(a));
}

/** What an attachment puts in the message, for its size: its text as cut and, for a picture, the picture itself. */
function attachmentSize(a: ContextAttachment): ContentBlock[] {
  const image = imageAttachment(a);
  const text = redactSecrets(a.text.slice(0, a.kind === "skill" ? SKILL_TEXT_CHARS : ATTACHMENT_TEXT_CHARS)).text;
  return [...(image ? [image] : []), ...(text ? [{ type: "text" as const, text }] : [])];
}

/** Instruction files the host refused, as items the person can see are missing. */
export function deniedItems(src: Pick<RunSources, "scope" | "project" | "unverifiedSkills">): DeniedContextItem[] {
  return [
    ...(src.project?.denied ?? []).map(path => ({ id: contextItemId("instruction", src.scope, path), kind: "instruction" as const, label: path })),
    ...(src.unverifiedSkills ?? []).map(name => ({ id: contextItemId("skill", src.scope, name), kind: "skill" as const, label: name })),
  ];
}

const sameScope = (a: ContextScope, b: ContextScope) => (a.workspace ?? "") === (b.workspace ?? "") && (a.project ?? "") === (b.project ?? "");
const sameDestination = (a: ContextDestination, b: ContextDestination) =>
  (a.provider ?? "") === (b.provider ?? "") && (a.model ?? "") === (b.model ?? "") && (a.fallbackModel ?? "") === (b.fallbackModel ?? "");

/**
 * Compare the context collected at launch with what the person reviewed. Returns the ids the run may send and the record
 * to keep. A changed scope or destination always blocks: there is nothing meaningful to "leave out" when the whole run
 * goes elsewhere.
 */
export function gateContext(
  review: ContextReview,
  current: readonly ContextItem[],
  at: { scope: ContextScope; destination: ContextDestination; denied?: readonly DeniedContextItem[]; now: number },
): { allowed: Set<string>; consumed: ConsumedContext } {
  const byId = new Map(current.map((x) => [x.id, x]));
  const denied = new Map((at.denied ?? []).map((d) => [d.id, d.label]));
  const reviewed = new Set(review.items.map((x) => x.id));
  const removed = new Set(review.removed ?? []);
  const problems: { id: string; label?: string; reason: ContextProblem }[] = [];
  const hard: typeof problems = [];
  if (!sameScope(review.scope, at.scope)) hard.push({ id: "*", reason: "scope_changed" });
  if (!sameDestination(review.destination, at.destination)) hard.push({ id: "*", reason: "destination_changed" });
  const allowed = new Set<string>();
  for (const r of review.items) {
    const cur = byId.get(r.id);
    if (!cur) problems.push(denied.has(r.id) ? { id: r.id, label: denied.get(r.id), reason: "denied" } : { id: r.id, reason: "missing" });
    else if (cur.revision !== r.revision) problems.push({ id: r.id, label: cur.label, reason: "changed" });
    else allowed.add(r.id);
  }
  const leftOut: ConsumedContext["leftOut"] = [];
  for (const x of current) if (!reviewed.has(x.id)) leftOut.push({ id: x.id, label: x.label, reason: removed.has(x.id) ? "removed" : "not_reviewed" });
  for (const id of removed) if (!byId.has(id)) leftOut.push({ id, reason: "removed" });
  const base = { scope: { ...at.scope }, destination: { ...at.destination }, at: at.now };
  const block = hard.length > 0 || (problems.length > 0 && (review.onProblem ?? "block") === "block");
  if (block) return { allowed: new Set(), consumed: { ...base, sent: [], leftOut, blocked: { problems: [...hard, ...problems] } } };
  leftOut.push(...problems);
  const sent = current.filter((x) => allowed.has(x.id)).map((x) => ({ id: x.id, kind: x.kind, label: x.label, revision: x.revision, redactions: x.redactions, ...(x.tokens === undefined ? {} : { tokens: x.tokens }) }));
  return { allowed, consumed: { ...base, sent, leftOut } };
}

/** A person-readable reason a run did not start. */
export function blockedMessage(consumed: ConsumedContext): string {
  const p = consumed.blocked?.problems ?? [];
  const what = (r: ContextProblem) => ({ changed: "changed", missing: "is no longer available", denied: "can no longer be read", scope_changed: "", destination_changed: "" })[r];
  if (p.some((x) => x.reason === "scope_changed")) return "The chat moved to another workspace or project after the context was reviewed. Review it again before running.";
  if (p.some((x) => x.reason === "destination_changed")) return "The model or AI service changed after the context was reviewed. Review it again before running.";
  const lines = p.map((x) => `${x.label ?? x.id.split(":").slice(2).join(":")} ${what(x.reason)}`);
  return `Context changed since it was reviewed, so the run did not start: ${lines.join("; ")}. Review it again, or remove those items.`;
}

// ---- applying a gate decision to what the run sends

/** Attachments the person kept, with secrets redacted. */
export function sendableAttachments(list: readonly ContextAttachment[] | undefined, scope: ContextScope, allowed: ReadonlySet<string>): ContextAttachment[] {
  return (list ?? []).flatMap((a, i) => allowed.has(contextItemId("attachment", scope, attachmentKey(a, i)))
    ? [{ ...a, text: redactSecrets(a.text).text, ...(a.excerpt ? { excerpt: redactSecrets(a.excerpt).text } : {}) }]
    : []);
}

export function sendablePinned(list: readonly PinnedContextItem[] | undefined, scope: ContextScope, allowed: ReadonlySet<string>): PinnedContextItem[] {
  return (list ?? []).filter((x) => allowed.has(contextItemId("pinned", scope, x.id))).map((x) => ({ ...x, content: redactSecrets(x.content).text }));
}

export function sendableRules<R extends { id: string; text: string }>(list: readonly R[], scope: ContextScope, allowed: ReadonlySet<string>): R[] {
  return list.filter((r) => allowed.has(contextItemId("instruction", scope, `your-rule/${r.id}`))).map((r) => ({ ...r, text: redactSecrets(r.text).text }));
}

/** The instruction files the person kept, as a fresh info object (the chat's cached copy is left as it is). */
export function sendableProject(info: ProjectContextInfo | undefined, scope: ContextScope, allowed: ReadonlySet<string>): ProjectContextInfo | undefined {
  if (!info) return undefined;
  const kept = projectInstructionBodies(info).filter((f) => allowed.has(contextItemId("instruction", scope, f.path))).map((f) => ({ path: f.path, body: redactSecrets(f.body).text }));
  return {
    ...info,
    files: kept.map((f) => ({ ...info.files.find((x) => x.path === f.path)!, bytes: encoder.encode(f.body).byteLength })),
    text: joinProjectInstructions(kept),
  };
}

export function sendableSkills<T extends { name: string; body: string }>(list: readonly T[], scope: ContextScope, allowed: ReadonlySet<string>): T[] {
  return list.filter((s) => allowed.has(contextItemId("skill", scope, s.name))).map((s) => ({ ...s, body: redactSecrets(s.body).text }));
}

// ---- loading, shared by the run loop and the preview so both read the same way

/** Skills a bot loads into its turn, and characters of each and of all. */
export const MAX_BOT_SKILLS = 5;
export const MAX_BOT_SKILL_CHARS = 8_000;
export const MAX_BOT_SKILLS_TOTAL = 20_000;

/** Skills a bot always works with, read in full (bounded). */
export async function readBotSkills(p: Pick<AgentPlatform, "readSkill" | "listSkills">, names: readonly string[] | undefined, listed?: SkillInfo[], scope?: RunContext): Promise<{ skills: BotSkill[]; unverified: string[]; waiting: string[]; off: string[] }> {
  const skills: BotSkill[] = [];
  const unverified: string[] = [];
  /** Named for the bot, but someone else's words that the person has not read (core/skillChoices.ts). */
  const waiting: string[] = [];
  const off: string[] = [];
  if (!names?.length) return { skills, unverified, waiting, off };
  // An empty catalog captured by the run is still a snapshot; do not replace it with a later list.
  const known = listed ?? await p.listSkills?.(scope).catch(() => []) ?? [];
  let total = 0;
  for (const raw of names.slice(0, MAX_BOT_SKILLS)) {
    const name = raw.replace(/^\/+/, "").trim();
    if (!name) continue;
    const info = known.find(x => x.id === name) ?? known.find(x => !x.shadowed && x.name === name) ?? known.find(x => x.name === name && x.state !== undefined && x.state !== "on");
    if (info?.state && info.state !== "on") {
      (info.state === "off" ? off : waiting).push(info.name);
      continue;
    }
    const body = await p.readSkill?.(info?.id ?? name, scope).catch(() => undefined);
    if (!matchesRunSkillRead({ name: info?.id ?? name }, body, known)) {
      unverified.push(info?.name ?? name);
      continue;
    }
    const text = body?.body?.trim().slice(0, Math.min(MAX_BOT_SKILL_CHARS, MAX_BOT_SKILLS_TOTAL - total)) ?? "";
    if (!text) continue;
    total += text.length;
    skills.push({ name: body?.name || name, body: text, skill: body! });
    if (total >= MAX_BOT_SKILLS_TOTAL) break;
  }
  return { skills, unverified, waiting, off };
}

/** A bot skill read into the system prompt; `skill` is the host's record of it (id, version), for the run's skill use. */
export interface BotSkill { name: string; body: string; skill?: SkillBody }

/** The memory blocks for a run, and the notes each one shows (so they can be reviewed one by one). */
export interface MemorySelection {
  /** The core block followed by the one-pager. `ids` are the core block's notes only: the one-pager's are in `profileItems`. */
  core: Injected;
  recalled: Injected;
  coreItems: MemoryItem[];
  recalledItems: MemoryItem[];
  /** The notes the one-pager lists one by one, and the written pages it shows. */
  profileItems: MemoryItem[];
  profilePages: ScopedPage[];
  /**
   * The notes a finished run counts as used (which keeps them from fading): the core block's, the recalled ones, and
   * the one-pager's that matched the message. A note is not reinforced merely for being listed in the one-pager, or the
   * notes at the top of it would stay there for good.
   */
  usedIds: string[];
  /** Everything the selection was made from, so a reviewed run can rebuild the blocks from the kept notes only. */
  items: MemoryItem[];
  hits: { item: MemoryItem; score: number }[];
  pages: ScopedPage[];
  /** Minutes east of UTC where the person is, for the days the blocks show. */
  tz?: number;
}

export const NO_MEMORY: MemorySelection = { core: NONE, recalled: NONE, coreItems: [], recalledItems: [], profileItems: [], profilePages: [], usedIds: [], items: [], hits: [], pages: [] };

export async function selectMemory(memory: Pick<MemoryEngine, "select"> & { tz?: number }, ctx: MemoryContext, text: string, cfg: MemoryConfig, canWrite: boolean): Promise<MemorySelection> {
  // One read of the notes for the list, the recall and the one-pagers: each shard is a round trip to the host.
  const { items, hits, pages } = await memory.select(text, ctx, { limit: cfg.retrievalK * 3, pages: cfg.onePagerTokens > 0 });
  return memoryBlocks(items, hits, cfg, canWrite, pages, undefined, memory.tz);
}

/** The memory blocks rebuilt from the notes a review kept (redacted), so no note the person did not see can slip in. */
export function reviewedMemory(sel: MemorySelection, scope: ContextScope, allowed: ReadonlySet<string>, cfg: MemoryConfig, canWrite: boolean): MemorySelection {
  const keep = (m: MemoryItem) => allowed.has(contextItemId("memory", scope, m.id));
  const clean = (m: MemoryItem): MemoryItem => ({ ...m, text: redactSecrets(m.text).text });
  // A written page stays only if the person kept it, it still holds against the notes as loaded, and no note it was
  // written from was one they left out: a note that was denied must not come back inside a summary of it.
  const offered = [...sel.coreItems, ...sel.recalledItems, ...sel.profileItems];
  const leftOut = new Set(offered.filter((m) => !keep(m)).map((m) => m.id));
  const pages = sel.profilePages
    .filter((x) => allowed.has(contextItemId("memory", scope, pageLocalId(x))) && pageValid(x.page, sel.items) && !Object.keys(x.page.basis).some((id) => leftOut.has(id)))
    .map((x) => ({ ...x, page: { ...x.page, text: redactSecrets(x.page.text).text } }));
  return memoryBlocks(sel.items.filter(keep).map(clean), sel.hits.filter((h) => keep(h.item)).map((h) => ({ ...h, item: clean(h.item) })), cfg, canWrite, pages, () => true, sel.tz);
}

/**
 * Build the memory blocks from the given notes (all of them, or only the ones a review kept). The one-pager follows the
 * core block in the same text, so it sits in the stable part of the prompt; a note it lists is not recalled a second time.
 * `pageOk` is for a reviewed run, whose pages were already checked against the full set of notes.
 */
export function memoryBlocks(items: MemoryItem[], hits: { item: MemoryItem; score: number }[], cfg: MemoryConfig, canWrite: boolean, pages: ScopedPage[] = [], pageOk?: (p: Page) => boolean, tz?: number): MemorySelection {
  const list = coreBlock(items, cfg, canWrite);
  const profile = pageBlock(pages, items, cfg, new Set(list.ids), pageOk, tz);
  const core: Injected = profile.text ? { ...list, text: [list.text, profile.text].filter(Boolean).join("\n\n"), tokens: list.tokens + profile.tokens, omitted: list.omitted + profile.omitted } : list;
  const recalled = retrievedBlock(hits, cfg, new Set([...list.ids, ...profile.ids]), tz);
  const pick = (ids: string[], from: MemoryItem[]) => ids.map((id) => from.find((x) => x.id === id)).filter((x): x is MemoryItem => !!x);
  const listed = new Set(profile.ids);
  const matched = hits.slice(0, cfg.retrievalK).map((h) => h.item.id).filter((id) => listed.has(id));
  return {
    core, recalled, coreItems: pick(list.ids, items), recalledItems: pick(recalled.ids, hits.map((h) => h.item)),
    profileItems: pick(profile.ids, items), profilePages: profile.pages, usedIds: [...new Set([...list.ids, ...recalled.ids, ...matched])], items, hits, pages,
  };
}

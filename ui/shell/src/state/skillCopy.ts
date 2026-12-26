// Shell-mediated copy of a team skill into the person's personal `<profile>/skills` folder.
// By design (`crates/mini-host/src/skills_write_tests.rs`), `skills.write` is refused (`403 org_context`)
// from org contexts so org apps and runs can never silently write into Personal. Instead, first-party
// Agent or Portal frames request a copy, and the shell opens an explicit review dialog before calling
// the shell-only local endpoint `POST /api/v1/skills/personal`.
import { signal } from "@preact/signals";
import * as MINI from "@mini/types/appIds";
import { appById, layout } from "./store";

export const SKILL_COPY_MESSAGE = "mini.skill.copyToPersonal";
export const SKILL_COPY_RESULT = "mini.skill.copyToPersonal.result";
export const SKILL_MAX_NAME = 64;
export const SKILL_MAX_DESCRIPTION = 300;
export const SKILL_MAX_BODY_BYTES = 64 * 1024;
export const SKILL_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export interface CopySkillPayload {
  name: string;
  description: string;
  body: string;
  from?: string;
}

export interface CopySkillRequest extends CopySkillPayload {
  source?: MessageEventSource | null;
}

export const copySkillRequest = signal<CopySkillRequest | null>(null);

const ALLOWED_SENDERS: ReadonlySet<string> = new Set([MINI.agent, MINI.portal]);
const CONTROL = /\p{Cc}/gu;
const BAD_START = /^[\s"'[{&*!|>@%\-?,`#]+/;
const QUOTE_END = /["'\s]+$/;

/** Turn any proposed name into a valid lowercase skill name (`[a-z0-9][a-z0-9_-]*`, max 64). */
export function sanitizeSkillName(raw: string): string {
  const cleaned = String(raw ?? "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .replace(/-+/g, "-")
    .slice(0, SKILL_MAX_NAME)
    .replace(/-+$/, "");
  return SKILL_NAME_RE.test(cleaned) ? cleaned : "team-skill";
}

/** Mirror `skills.rs`'s `plain_description`: single line, plain text, <= 300 chars, no YAML quoting hazards. */
export function sanitizeSkillDescription(raw: string): string {
  let d = String(raw ?? "");
  for (let i = 0; i < 4; i++) {
    const next = Array.from(
      d
        .replace(CONTROL, " ")
        .replace(/["“”]/g, "")
        .replace(/:(?=\s)/g, " -")
        .replace(/\s#+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .replace(BAD_START, "")
        .replace(QUOTE_END, ""),
    )
      .slice(0, SKILL_MAX_DESCRIPTION)
      .join("")
      .trim();
    if (next === d) break;
    d = next;
  }
  return d;
}

/** Validate a `mini.skill.copyToPersonal` iframe message. Returns null when malformed or oversized. */
export function readCopySkillMessage(value: unknown): CopySkillPayload | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const r = value as Record<string, unknown>;
  if (r.type !== SKILL_COPY_MESSAGE) return null;
  if (typeof r.name !== "string" || typeof r.body !== "string") return null;
  if (r.description !== undefined && typeof r.description !== "string") return null;
  if (r.from !== undefined && typeof r.from !== "string") return null;
  const body = r.body.trim();
  if (!body || new TextEncoder().encode(body).length > SKILL_MAX_BODY_BYTES) return null;
  const name = sanitizeSkillName(r.name);
  const description = sanitizeSkillDescription(typeof r.description === "string" ? r.description : "") || "Copied from a team skill";
  const from = typeof r.from === "string" ? r.from.replace(CONTROL, " ").replace(/\s+/g, " ").trim().slice(0, 120) : "";
  return { name, description, body, ...(from ? { from } : {}) };
}

/** True only when `source` is an active iframe for an installed, enabled first-party Agent or Portal pane. */
export function fromSkillCopyFrame(source: MessageEventSource | null): boolean {
  if (!source || typeof document === "undefined") return false;
  const frame = [...document.querySelectorAll<HTMLIFrameElement>("iframe[data-item]")].find((f) => f.contentWindow === source);
  if (!frame) return false;
  const item = layout.peek().items.find((it) => it.id === frame.dataset.item);
  if (!item || !ALLOWED_SENDERS.has(item.appId)) return false;
  const app = appById.peek().get(item.appId);
  return app?.enabled === true;
}

export function openCopySkillToPersonal(req: CopySkillRequest): void {
  copySkillRequest.value = req;
}

export function replyCopySkillResult(
  source: MessageEventSource | null | undefined,
  result: { ok: true; id: string; name: string; hash?: string } | { ok: false; error?: string },
): void {
  if (!source) return;
  try {
    (source as Window).postMessage({ type: SKILL_COPY_RESULT, ...result }, "*");
  } catch {
    /* frame gone */
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("message", (event: MessageEvent) => {
    const value: unknown = event.data;
    if (!value || typeof value !== "object" || !("type" in value) || value.type !== SKILL_COPY_MESSAGE) return;
    if (!fromSkillCopyFrame(event.source)) return;
    const payload = readCopySkillMessage(value);
    if (payload) openCopySkillToPersonal({ ...payload, source: event.source });
  });
}

/**
 * What a run's requests cost, worked out from the requests themselves: no network and no provider.
 *
 * It lays a request out the way `anthropic_body_with` (crates/mini-caps/src/model/wire.rs) does (tools, system, messages,
 * then `tail`, with cache marks after the tools, the system prompt, all but the newest four messages, and the last block
 * of the conversation) and applies the provider's published rules: an entry is written only at a mark, a read looks back over at most 20 positions from each
 * mark for an entry an earlier request wrote, and a run of tool calls or of tool results counts as one position.
 * https://platform.claude.com/docs/en/build-with-claude/prompt-caching (read 2026-12-24)
 *
 * Tokens are the agent's own estimate (3.5 characters each), so the figures compare two versions of the agent with each
 * other. They are not a bill.
 */
import type { CompleteRequest, ContentBlock, ToolSpec } from "../../src/core/types";

const CHARS_PER_TOKEN = 3.5;
const LOOKBACK = 20;
/** The newest messages, behind the mark on what is settled (`RECENT_MESSAGES` in wire.rs). */
const RECENT = 4;
/** Prices as a multiple of a fresh input token: the standard five-minute write and the standard read. */
export const WRITE = 1.25;
export const READ = 0.1;

interface Block { text: string; kind: string; mark?: boolean }

function layout(req: CompleteRequest): Block[] {
  // A tool that a result loaded is read where that result stands (`laterTools`), not at the front.
  const later = new Map((req.laterTools ?? []).map((t) => [t.name, t]));
  const loadedBy = (b: ContentBlock) => (b.type === "tool_result" && !b.isError ? (b.tools ?? []).flatMap((n) => later.get(n) ?? []) : []);
  const loaded = new Set(req.messages.flatMap((m) => (typeof m.content === "string" ? [] : m.content.flatMap((b) => loadedBy(b).map((t) => t.name)))));
  const tools: Block[] = (req.tools ?? []).filter((t) => !loaded.has(t.name)).map((t: ToolSpec) => ({ text: JSON.stringify([t.name, t.description, t.inputSchema]), kind: "tool" }));
  if (tools.length) tools[tools.length - 1].mark = true;
  const system: Block[] = req.system ? [{ text: req.system, kind: "system", mark: true }] : [];
  const talk: Block[] = [];
  let settled = -1;
  for (const [i, m] of req.messages.entries()) {
    const blocks: ContentBlock[] = typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content;
    for (const b of blocks) if (b.type !== "text" || b.text) talk.push({ text: `${m.role}${JSON.stringify(b)}${loadedBy(b).map((t) => JSON.stringify([t.name, t.description, t.inputSchema])).join("")}`, kind: b.type });
    if (i === req.messages.length - 1 - RECENT) settled = talk.length;
  }
  for (const part of [talk.slice(0, Math.max(0, settled)), talk]) {
    const last = part.filter((b) => b.kind !== "thinking" && b.kind !== "redacted_thinking").pop();
    if (last) last.mark = true;
  }
  return [...tools, ...system, ...talk, ...(req.tail ? [{ text: req.tail, kind: "tail" }] : [])];
}

const tokens = (chars: number) => Math.ceil(chars / CHARS_PER_TOKEN);

export interface Cost {
  requests: number;
  /** Every input token sent. */
  sent: number;
  read: number;
  written: number;
  fresh: number;
  /** All of it in fresh-token prices. */
  weighted: number;
}

/**
 * `times`: when each request went out and when its first word came back. What a request wrote can be read only from then on
 * (the provider's rule), so requests that go out together each write their own. Without it each waits for the one before.
 */
export function costOf(requests: readonly CompleteRequest[], times?: readonly { sent: number; first: number }[]): Cost {
  const written = new Map<string, number>();
  const total: Cost = { requests: requests.length, sent: 0, read: 0, written: 0, fresh: 0, weighted: 0 };
  for (const [n, req] of requests.entries()) {
    const { sent, first } = times?.[n] ?? { sent: 0, first: 0 };
    const blocks = layout(req);
    let prefix = "";
    let chars = 0;
    // A cumulative key per block: the text itself, so equal keys mean byte-equal prefixes.
    const at = blocks.map((b) => {
      prefix += `\u0000${b.text}`;
      chars += b.text.length;
      return { key: prefix, chars, kind: b.kind, mark: !!b.mark };
    });
    const marks = at.flatMap((b, i) => (b.mark ? [i] : []));
    let hit = 0;
    for (const mark of marks) {
      let positions = 0;
      for (let i = mark; i >= 0 && positions < LOOKBACK; i--) {
        if ((written.get(at[i].key) ?? Infinity) <= sent) { hit = Math.max(hit, at[i].chars); break; }
        const run = i > 0 && at[i].kind === at[i - 1].kind && (at[i].kind === "tool_use" || at[i].kind === "tool_result");
        if (!run) positions++;
      }
    }
    const end = marks.length ? at[marks[marks.length - 1]].chars : 0;
    for (const m of marks) written.set(at[m].key, Math.min(first, written.get(at[m].key) ?? Infinity));
    total.sent += tokens(chars);
    total.read += tokens(hit);
    total.written += tokens(Math.max(0, end - hit));
    total.fresh += tokens(chars - Math.max(end, hit));
  }
  total.weighted = Math.round(total.read * READ + total.written * WRITE + total.fresh);
  return total;
}

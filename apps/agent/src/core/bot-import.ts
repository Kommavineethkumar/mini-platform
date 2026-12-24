// Writing a planned pack import to storage: every bot of the pack, or none. Storage has no write that spans several
// records, so a bot that cannot be written undoes the ones written before it. Bot Studio and the worker's
// `agent.bot.import.v1` both write through here, each with its own way to reach a bot's record.

import { BOT_IMPORT_FIELDS, applyImportedBot, type BotImportResult } from "./bot-pack";
import { deepCopy } from "./copy";
import type { Conversation } from "./types";

/** How one caller reaches the bots' records. Each write may throw; `update` runs under whatever claim that caller uses. */
export interface BotImportWriter {
  /** Save a bot the pack adds. */
  create(conv: Conversation): Promise<unknown>;
  /** Edit a bot's record as it is stored now (`fn` returns false to leave it). Resolves with nothing when the bot is not here or was left. */
  update(id: string, fn: (cur: Conversation) => boolean): Promise<Conversation | undefined>;
  /** Remove a bot this import made a moment ago. */
  remove(id: string): Promise<unknown>;
}

/** A pack import that did not go through. `left` names the bots that stayed imported because the undo failed too. */
export class BotImportError extends Error {
  /** A code of the contract (`ErrorCode`), so the worker's action reports it as it is. */
  readonly code = "conflict";
  readonly detail: { reason: "import_failed"; failed: string; left: readonly string[] };
  constructor(message: string, readonly failed: string, readonly left: readonly string[]) {
    super(message);
    this.name = "BotImportError";
    this.detail = { reason: "import_failed", failed, left };
  }
}

/** What an import writes on a bot that is already here; an undo puts back exactly these and nothing a run wrote since. */
const WRITTEN = [...BOT_IMPORT_FIELDS, "title", "updatedAt"] as const satisfies readonly (keyof Conversation)[];

export type Snapshot = Partial<Record<(typeof WRITTEN)[number], unknown>>;

export function snapshot(cur: Conversation): Snapshot {
  const from = cur as unknown as Record<string, unknown>;
  // a copy: the import replaces these values on the same object right after
  return deepCopy(Object.fromEntries(WRITTEN.filter((k) => from[k] !== undefined).map((k) => [k, from[k]])));
}

function restore(cur: Conversation, before: Snapshot): void {
  const target = cur as unknown as Record<string, unknown>;
  for (const k of WRITTEN) {
    if (before[k] === undefined) delete target[k];
    else target[k] = before[k];
  }
}

const reason = (e: unknown): string => (e instanceof Error ? e.message : String(e)).replace(/[.\s]+$/, "");

/**
 * Writes the import: new bots are saved, bots already here take the pack's settings (`applyImportedBot`). When a bot
 * cannot be written, the ones before it are undone in reverse (a new bot removed, a changed bot given back what the
 * import replaced) and a `BotImportError` says which bot stopped it, and which bots could not be put back.
 */
export async function writeBotImport(w: BotImportWriter, result: Extract<BotImportResult, { ok: true }>, now = Date.now()): Promise<{ created: string[]; updated: string[] }> {
  const done: { conv: Conversation; before?: Snapshot }[] = [];
  for (const [i, conv] of result.conversations.entries()) {
    const entry = result.plan[i];
    try {
      if (!entry) throw new Error("the pack's plan does not list it");
      if (entry.action === "create") {
        await w.create(conv);
        done.push({ conv });
        continue;
      }
      let before: Snapshot | undefined;
      const stored = await w.update(conv.id, (cur) => {
        if (!cur.bot) return false;
        before = snapshot(cur);
        applyImportedBot(cur, conv, entry, now);
        return true;
      });
      if (!stored || !before) throw new Error("it is no longer here. Preview the pack again");
      done.push({ conv, before });
    } catch (e) {
      const left: string[] = [];
      for (const d of done.reverse()) {
        const before = d.before;
        const undone = before ? w.update(d.conv.id, (cur) => { restore(cur, before); return true; }) : w.remove(d.conv.id);
        await undone.catch(() => left.push(d.conv.title));
      }
      left.reverse();
      const why = `${conv.title} could not be written: ${reason(e)}.`;
      throw new BotImportError(
        left.length ? `The import stopped. ${why} These bots were already imported and could not be put back: ${left.join(", ")}.` : `Nothing was imported. ${why}`,
        conv.title,
        left,
      );
    }
  }
  return {
    created: done.filter((d) => !d.before).map((d) => d.conv.id),
    updated: done.filter((d) => d.before).map((d) => d.conv.id),
  };
}

import { mini } from "./host";

export type PendingPartnerResult = { v: 1; nonce: string; resultDigest: string };
export type PendingPartnerChanges = { v: 2; nonce: string; resultDigest: string; noteDigest: string };
type Pending = PendingPartnerResult | PendingPartnerChanges;

const digestPattern = /^[a-f0-9]{64}$/;
async function sha256(t: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t));
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
}
export const partnerChangeNoteDigest = (note: string, nonce: string) => sha256(JSON.stringify(["mini.partner-result-change-note.v1", nonce, note]));
export const validPartnerChangeNote = (note: unknown): note is string => typeof note === "string" &&
  note.length > 0 && note.trim() === note && [...note].length <= 500 &&
  ![...note].some(ch => ch !== "\n" && /\p{Cc}/u.test(ch));

/** App-private receipt for this recipient and message in the current Mini workspace. No artifact or terms. */
export function partnerResultReceipt(
  account: string, org: string, recipient: string, conversation: string, message: string,
  revision: number, digest: string, workspace?: string,
) {
  async function key() {
    if (!workspace || !account || !org || !recipient || !conversation || !message || !digestPattern.test(digest) ||
        !Number.isSafeInteger(revision) || revision < 1) throw new Error("No exact private approval scope");
    return `partner-result-approval:${await sha256(JSON.stringify([account, org, recipient, conversation, message, revision, digest]))}`;
  }
  async function change(before: Pending | undefined, after: Pending | undefined) {
    const swapped = await mini.kv.compareExchange?.(await key(), before, after, workspace);
    if (typeof swapped !== "boolean") throw new Error("Private approval storage unavailable");
    return swapped;
  }
  return {
    async read(): Promise<Pending | undefined> {
      const row = await mini.kv.get<Pending>(await key(), workspace);
      if (row === undefined) return undefined;
      if (!row || typeof row.nonce !== "string" || !/^[a-f0-9-]{36}$/.test(row.nonce) ||
          typeof row.resultDigest !== "string" || !digestPattern.test(row.resultDigest) ||
          !(row.v === 1 && Object.keys(row).length === 3 || row.v === 2 && typeof row.noteDigest === "string" &&
            digestPattern.test(row.noteDigest) && Object.keys(row).length === 4)) throw new Error("Invalid private result receipt");
      return row;
    },
    async reserve(resultDigest: string) {
      if (!digestPattern.test(resultDigest)) throw new Error("No exact result");
      const row: PendingPartnerResult = { v: 1, nonce: crypto.randomUUID(), resultDigest };
      return await change(undefined, row) ? row : undefined;
    },
    async reserveChanges(resultDigest: string, note: string) {
      if (!digestPattern.test(resultDigest) || !validPartnerChangeNote(note)) throw new Error("No exact change request");
      const nonce = crypto.randomUUID();
      const row: PendingPartnerChanges = { v: 2, nonce, resultDigest, noteDigest: await partnerChangeNoteDigest(note, nonce) };
      return await change(undefined, row) ? row : undefined;
    },
    clear: (row: Pending) => change(row, undefined),
  };
}

export type PendingRevisionApproval = { version: 2; nonce: string; resultDigest: string; publishedAt: number };

/** Separate from version 1 approval/feedback so each check retains its own receipt. */
export function partnerRevisionApprovalReceipt(
  account: string, org: string, recipient: string, conversation: string, message: string,
  revision: number, digest: string, workspace?: string,
) {
  async function key() {
    if (!workspace || !account || !org || !recipient || !conversation || !message || !digestPattern.test(digest) ||
        !Number.isSafeInteger(revision) || revision < 1) throw new Error("No exact private revision approval scope");
    return `partner-revision-approval:${await sha256(JSON.stringify([account, org, recipient, conversation, message, revision, digest, 2]))}`;
  }
  function valid(row: PendingRevisionApproval) {
    return row && row.version === 2 && typeof row.nonce === "string" && /^[a-f0-9-]{36}$/.test(row.nonce) &&
      typeof row.resultDigest === "string" && digestPattern.test(row.resultDigest) &&
      Number.isSafeInteger(row.publishedAt) && row.publishedAt > 0 && Object.keys(row).length === 4;
  }
  async function change(before: PendingRevisionApproval | undefined, after: PendingRevisionApproval | undefined) {
    const swapped = await mini.kv.compareExchange?.(await key(), before, after, workspace);
    if (typeof swapped !== "boolean") throw new Error("Private revised approval storage unavailable");
    return swapped;
  }
  return {
    async read() {
      const row = await mini.kv.get<PendingRevisionApproval>(await key(), workspace);
      if (row !== undefined && !valid(row)) throw new Error("Invalid private revision approval receipt");
      return row;
    },
    async reserve(resultDigest: string, publishedAt: number) {
      const row: PendingRevisionApproval = { version: 2, nonce: crypto.randomUUID(), resultDigest, publishedAt };
      if (!valid(row)) throw new Error("No exact revision");
      return await change(undefined, row) ? row : undefined;
    },
    clear: (row: PendingRevisionApproval) => change(row, undefined),
  };
}

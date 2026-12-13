import type { Mini } from "@mini/sdk";
import type { GraphProgressObservation, HandoffScope } from "../core/task-graph";
import type { KvStore } from "../core/types";

type Attempt = { requestKey: string; witness: string };
type Observed = GraphProgressObservation & { toUserId: string };
type Reply = { checkpoint?: Partial<Observed> & { id?: string; projectId?: string; expiresAt?: number } };
type TerminalReceipt = Partial<Attempt> & { projectId?: string; state?: "revoked" | "expired" };

const hex = (bytes: Uint8Array) => [...bytes].map(b => b.toString(16).padStart(2, "0")).join("");
const digest = async (input: unknown) => hex(new Uint8Array(
  await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(input))),
));
const witness = (key: string, item: Partial<Observed>) =>
  digest([key, item.toUserId, item.status, item.observedAt]);

export function progressSendJournal(
  mini: Pick<Mini, "cap" | "context">, store: KvStore, scope: HandoffScope, current: () => boolean,
) {
  const expectedContext = { ...mini.context };
  const name = () => digest([scope.account, scope.org, scope.workspace, scope.project]).then(key =>
    `agent.progress.pending.v1:${key}`);
  const ensure = () => { if (!current()) throw new Error("Return to the original project to check the saved status."); };
  const read = async (key: string): Promise<Attempt | undefined> => {
    ensure();
    const attempt = await store.get<Attempt>(key);
    ensure();
    if (attempt === undefined || attempt === null) return;
    if (typeof attempt.requestKey !== "string" || !/^[a-f0-9]{32}$/.test(attempt.requestKey) ||
      typeof attempt.witness !== "string" || !/^[a-f0-9]{64}$/.test(attempt.witness))
      throw new Error("Mini could not verify the local send check.");
    return attempt;
  };
  const clear = async (key: string, attempt: Attempt) => {
    ensure();
    let removed = false;
    try { removed = await store.compareExchange?.(key, attempt, undefined) === true; }
    catch { /* The local deletion may have landed before its reply was lost. */ }
    // The outcome is already verified, or this caller knows its attempt never dispatched. An empty journal
    // confirms cleanup without retrying it; a replacement or unreadable journal does not.
    if (!removed && await read(key) !== undefined)
      throw new Error("The saved check changed. No status was sent again.");
    ensure();
  };
  const settle = async (key: string, attempt: Attempt, reply: Reply): Promise<string> => {
    const row = reply?.checkpoint;
    if (!row || typeof row.id !== "string" || !/^agp_[a-f0-9]{32}$/.test(row.id) ||
      row.projectId !== scope.project || !Number.isSafeInteger(row.expiresAt) || (row.expiresAt ?? 0) <= Date.now() ||
      await witness(attempt.requestKey, row) !== attempt.witness)
      throw new Error("Portal did not confirm the exact saved status.");
    await clear(key, attempt);
    return row.id;
  };
  return {
    async pending() { return !!await read(await name()); },
    async submit(item: Observed, recheck: () => Promise<void>) {
      const key = await name();
      const requestKey = hex(crypto.getRandomValues(new Uint8Array(16)));
      const attempt = { requestKey, witness: await witness(requestKey, item) };
      ensure();
      let reserved: boolean | undefined;
      try { reserved = await store.compareExchange?.(key, undefined, attempt); }
      catch {
        // Only this still-running caller knows its attempt never reached dispatch.
        // If our reservation was written before the reply was lost, clear only that exact marker in this scope.
        const saved = await read(key).catch(() => undefined);
        if (saved?.requestKey === attempt.requestKey && saved.witness === attempt.witness) await clear(key, attempt);
        throw new Error("Mini could not confirm its local send reservation. Nothing was sent.");
      }
      if (reserved !== true) throw new Error("Check the previous send first. Nothing new was sent.");
      try { await recheck(); ensure(); }
      catch (error) {
        if (current()) await store.compareExchange?.(key, attempt, undefined);
        throw error;
      }
      // Once dispatch begins, uncertainty retains the original marker. No retry.
      const reply = await mini.cap<Reply>("portal.api", "shareAgentProgress", {
        expectedContext, share: { requestKey, ...item },
      });
      return settle(key, attempt, reply);
    },
    async checkTerminal() {
      const key = await name();
      const attempt = await read(key);
      if (!attempt) throw new Error("There is no pending progress check in this project.");
      ensure();
      const reply = await mini.cap<TerminalReceipt>("portal.api", "checkAgentProgressTerminal", {
        expectedContext, requestKey: attempt.requestKey, witness: attempt.witness,
      });
      if (reply?.projectId !== scope.project || reply.requestKey !== attempt.requestKey ||
        reply.witness !== attempt.witness || (reply.state !== "revoked" && reply.state !== "expired"))
        throw new Error("Portal did not confirm this exact share ended. Nothing was sent again.");
      await clear(key, attempt);
      return reply.state;
    },
    async check() {
      const key = await name();
      const attempt = await read(key);
      if (!attempt) throw new Error("There is no pending progress check in this project.");
      ensure();
      const reply = await mini.cap<Reply>("portal.api", "checkAgentProgressSend", {
        expectedContext, requestKey: attempt.requestKey,
      });
      return settle(key, attempt, reply);
    },
  };
}

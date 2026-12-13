import { answerShareSupport, newAnswerShareAttempt, postReviewedAnswer, readAnswerShareReceipt,
  type AnswerShareAttempt, type AnswerSharePortal, type AnswerShareReceipt, type AnswerShareTarget } from "./answer-share";
import { sha256Hex } from "./store";
import type { KvStore } from "./types";

type Review = { runId: string; title: string; content: string };
type Entry = { attempt: AnswerShareAttempt; receipt?: AnswerShareReceipt };
export type AnswerShareOutcome =
  | { state: "shared" | "unavailable"; receipt: AnswerShareReceipt }
  | { state: "not-started" | "unconfirmed" | "stale" | "different-answer" };

const marker = (target: AnswerShareTarget, runId: string) =>
  "answer-share/v1/" + sha256Hex(JSON.stringify([target.account, target.org, target.workspace, target.project, target.author, runId]));
const sameTarget = (attempt: AnswerShareAttempt, target: AnswerShareTarget) =>
  attempt.account === target.account && attempt.org === target.org && attempt.workspace === target.workspace &&
  attempt.project === target.project && attempt.author === target.author;
const unconfirmed = (): AnswerShareOutcome => ({ state: "unconfirmed" });
const stale = (): AnswerShareOutcome => ({ state: "stale" });
const confirmed = (receipt: AnswerShareReceipt): AnswerShareOutcome => ({ state: receipt.state, receipt });

/** Bind this to one open review. current() must confirm the same view, project and run revision right before dispatch. */
export function answerShareJournal(portal: AnswerSharePortal, kv: KvStore, reviewedTarget: AnswerShareTarget, current: () => boolean) {
  const target = { ...reviewedTarget };
  async function stillEligible() {
    if (!current()) return false;
    const support = await answerShareSupport(portal, target);
    return current() && support.state === "supported" &&
      support.target.author === target.author && support.target.projectName === target.projectName &&
      support.target.orgName === target.orgName && support.target.authorName === target.authorName;
  }
  async function settle(key: string, entry: Entry, receipt: AnswerShareReceipt | undefined): Promise<AnswerShareOutcome> {
    if (!current()) return stale();
    if (!receipt) return unconfirmed();
    try { await kv.compareExchange?.(key, entry, { attempt: entry.attempt, receipt }); }
    catch { /* the validated receipt is still real; an explicit check can read it again */ }
    return current() ? confirmed(receipt) : stale();
  }

  return {
    async hasAttempt(runId: string) {
      return current() && !!(await kv.get(marker(target, runId))) && current();
    },

    async submit({ runId, title, content }: Review, verify: () => Promise<boolean> = async () => true): Promise<AnswerShareOutcome> {
      if (!kv.compareExchange) throw new Error("This Mini cannot save the share safely. Nothing was sent.");
      if (!runId || !content.trim() || !title.trim() || !(await stillEligible())) return stale();
      const key = marker(target, runId);
      const entry: Entry = { attempt: newAnswerShareAttempt(target, content) };
      let reserved: boolean;
      try { reserved = await kv.compareExchange(key, undefined, entry); }
      catch (error) {
        // The local write may have landed before its reply was lost. Only this
        // review's newly generated reservation can authorize the pending send.
        const saved = await kv.get<Entry>(key).catch(() => undefined);
        if (!saved?.attempt || saved.receipt || !sameTarget(saved.attempt, target) ||
            saved.attempt.key !== entry.attempt.key || saved.attempt.contentSha256 !== entry.attempt.contentSha256) throw error;
        reserved = true;
      }
      if (!reserved) return unconfirmed();
      if (!current() || !(await verify().catch(() => false)) || !current()) {
        await kv.compareExchange(key, entry, undefined);
        return stale();
      }
      let receipt: AnswerShareReceipt | undefined;
      try { receipt = await postReviewedAnswer(portal, entry.attempt, title, content); }
      catch { return current() ? unconfirmed() : stale(); }
      return settle(key, entry, receipt);
    },

    async check({ runId, content }: Pick<Review, "runId" | "content">): Promise<AnswerShareOutcome> {
      if (!current()) return stale();
      const key = marker(target, runId);
      const entry = await kv.get<Entry>(key);
      if (!current()) return stale();
      if (!entry) return { state: "not-started" };
      if (!sameTarget(entry.attempt, target)) return stale();
      // A durable attempt is indexed by run, not by the text currently shown for that run.
      if (entry.attempt.contentSha256 !== sha256Hex(content)) return { state: "different-answer" };
      const support = await answerShareSupport(portal, target);
      if (!current()) return stale();
      if (support.state === "unconfirmed") return unconfirmed();
      // Recovery only reads this saved attempt. Labels can change, but account, project and author cannot.
      if (support.state !== "supported" || !sameTarget(entry.attempt, support.target)) return stale();
      try { return await settle(key, entry, await readAnswerShareReceipt(portal, entry.attempt)); }
      catch { return current() ? unconfirmed() : stale(); }
    },
  };
}

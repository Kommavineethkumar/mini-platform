// Page prompts and the agent: nothing a page asks may stall or silently derail an agent run.
//
//   1. Every agent action runs inside `withPrompts`. The result lists the prompts pending on its tab (`prompts`).
//   2. A JavaScript dialog pauses the page on every engine (WebKitGTK `script-dialog`, CDP `Page.javascriptDialogOpening`), so an
//      action issued while one is open would hang until the host's script limit (20 s) or the 60 s backstop. It returns at once
//      instead with `{ok: false, error: {code: "blocked_by_dialog"}, dialog, prompts}`.
//   3. An action that opens a dialog races its op against the `dialog` event and returns `{dialogOpened}` within moments.
//   4. `browser.prompt.answer.v1` (external: the dispatcher's mode applies) and `browser.prompt.dismiss.v1` (safe answers and
//      hand-offs, no approval) answer or hand over a prompt by the rules in core/agentPrompts.ts.
//
// The words of a prompt came from the page: they leave here marked untrusted and scanned for text aimed at an AI.
import { MiniApiError } from "@mini/sdk";
import { runKey } from "./core/access";
import { pageWords, promptView, decideAnswer, decideDismiss, type Decision, type Login, type PromptView } from "./core/agentPrompts";
import { scanAll, untrustedEnvelope, type InjectionResult } from "./core/injection";
import { isBlocking, type Prompt } from "./core/prompts";
import { authHost, hostOf } from "./core/url";
import { vaultGlance, type VaultStatusReader } from "./core/loginOffer";
import { agentRefusal } from "./askAgentNo";
import { assertMayChange } from "./agentReadPages";
import { assertNotStopped, BlockedByDialog, CALL, mustBeDriving, pickTab, type Call } from "./agentGuard";
import { holdForPerson, onPromptQueued, promptsOf, settlePrompt } from "./live";
import { PENDING_NOTE } from "./automation";
import { mini } from "./mini";
import { tabs } from "./state";
import { wv } from "./webview";

/** After an action that can open a dialog returns, how long to wait for the dialog event that follows it (it arrives moments after a native click returns). */
export const promptTuning = { dialogGraceMs: 150 };
const ACTS_ON_PAGE = /^browser\.(navigate|click|type|fill|press|select|prompt\.(answer|dismiss))\.v1$/;

const tabOf = (id: string | undefined) => (id ? tabs.value.tabs.find((t) => t.id === id) : undefined);

async function readLogins(host: string): Promise<Login[]> {
  const vault = (mini as { vault?: VaultStatusReader & { list?: (a: { site: string }) => Promise<any[]> } }).vault;
  if (!vault?.list) return [];
  // Vault asks the person before each list and can wait up to 120 s (CR SEC2). Its status is never asked: an empty or locked
  // vault is not listed, so nobody is asked for nothing.
  if (await vaultGlance(vault) !== "listable") return [];
  try { return (await vault.list({ site: host.replace(/:\d+$/, "") })).slice(0, 8).map((i) => ({ id: String(i.id), title: String(i.title ?? host), ...(i.username ? { username: String(i.username) } : {}) })); } catch { return []; }
}

/**
 * The saved logins offered with one sign-in prompt, read once per prompt: every agent action on the tab reports its prompts, and
 * each list would otherwise ask the person again. A declined or unanswered list is kept as none, so it is not asked again either.
 */
const loginsByPrompt = new Map<string, Promise<Login[]>>();
function loginsFor(p: { wvId: string; requestId: string; host: string }): Promise<Login[]> {
  const key = `${p.wvId} ${p.requestId} ${p.host}`;
  let read = loginsByPrompt.get(key);
  if (!read) {
    read = readLogins(p.host);
    loginsByPrompt.set(key, read);
    for (const old of loginsByPrompt.keys()) { if (loginsByPrompt.size <= 16) break; loginsByPrompt.delete(old); }
  }
  return read;
}

/** The tab's pending prompts as the agent sees them. */
export async function viewsOf(tabId: string): Promise<PromptView[]> {
  const mine = !!tabOf(tabId)?.agent;
  const out: PromptView[] = [];
  for (const p of promptsOf(tabId)) {
    const v = promptView(p, p.kind === "auth" ? await loginsFor(p) : undefined);
    out.push(mine ? v : { ...v, howTo: "This is the person's own tab, so its prompt is theirs to answer. Ask them with ask_user (waitFor this tab) and carry on when they say they are done." });
  }
  return out;
}

/** Put `prompts` on a result, with what the page chose scanned and marked untrusted. */
async function decorate<T>(out: T, tabId: string | undefined, extra: Record<string, unknown> = {}): Promise<T> {
  if (!tabId || !out || typeof out !== "object" || Array.isArray(out)) return out;
  const views = await viewsOf(tabId);
  const o = out as Record<string, any>;
  const withExtra = { ...o, ...extra, prompts: views };
  const words = pageWords([...views, ...(extra.dialogOpened ? [extra.dialogOpened as PromptView] : []), ...(extra.dialog ? [extra.dialog as PromptView] : [])]);
  if (!words.length) return withExtra as T;
  const found = scanAll(words);
  const prior = o.injection as InjectionResult | undefined;
  const injection: InjectionResult = { flagged: !!prior?.flagged || found.flagged, reasons: [...(prior?.reasons ?? []), ...found.reasons].slice(0, 5) };
  const source = hostOf(tabOf(tabId)?.url ?? "") || "the page";
  const fields = [...new Set([...(o.untrusted?.fields ?? []), "prompts", ...Object.keys(extra)])];
  return { ...withExtra, injection, untrusted: untrustedEnvelope(o.untrusted?.source || source, fields, injection) } as T;
}

const identity = (tabId: string) => { const t = tabOf(tabId); return { tabId, url: t?.url ?? "", title: t?.title ?? "" }; };

async function blocked(tabId: string) {
  const views = await viewsOf(tabId);
  const dialog = views.find((v) => v.blocking) ?? views[0];
  return decorate({
    ok: false,
    error: { code: "blocked_by_dialog", message: "Nothing was done: the page is showing a dialog and cannot do anything until it is answered. Answer it with the tools named in dialog.howTo, then try again. Do not retry this action first." },
    ...identity(tabId),
  }, tabId, { dialog });
}

/** Wait for `ms` for a blocking dialog on `tabId` to be queued (resolves with it), or for nothing. */
function dialogWithin(tabId: string, ms: number): Promise<Prompt | undefined> {
  const have = promptsOf(tabId).find(isBlocking);
  if (have || ms <= 0) return Promise.resolve(have);
  return new Promise((resolve) => {
    const off = onPromptQueued((p) => { if (p.tabId === tabId && isBlocking(p)) { clearTimeout(t); off(); resolve(p); } });
    const t = setTimeout(() => { off(); resolve(undefined); }, ms);
  });
}

export function withPrompts(name: string, fn: (input: any) => Promise<unknown>): (input: any) => Promise<unknown> {
  return async (input) => {
    const call: Call = { done: false };
    const scoped = { ...(input ?? {}), [CALL]: call };
    let off = () => {};
    const opened = new Promise<{ dialog: Prompt }>((resolve) => {
      off = onPromptQueued((p) => { if (isBlocking(p) && call.tabId && p.tabId === call.tabId) resolve({ dialog: p }); });
    });
    const run = Promise.resolve().then(() => fn(scoped)).then((value) => ({ value }), (error) => ({ error }));
    try {
      const first = await Promise.race([run, opened]);
      if ("dialog" in first) {
        // The page paused on a dialog before the op finished. The op may be stuck behind it; it is left to end by itself.
        const tabId = call.tabId!;
        // Same pending-outcome contract as an engine `settled: false` (see PENDING_NOTE in automation.ts).
        return await decorate({ ok: true, settled: false, outcome: "unknown", pending: PENDING_NOTE, ...identity(tabId) }, tabId, {
          dialogOpened: (await viewsOf(tabId)).find((v) => v.id === first.dialog.requestId),
          note: "The page paused on a dialog while this ran, so the action may not have finished. Answer the dialog (see dialogOpened.howTo), then check the page with browser.snapshot.v1.",
        });
      }
      if ("error" in first) {
        if (first.error instanceof BlockedByDialog) return await blocked(first.error.tabId);
        throw first.error;
      }
      let extra: Record<string, unknown> = {};
      if (call.tabId && ACTS_ON_PAGE.test(name)) {
        const before = new Set(promptsOf(call.tabId).filter(isBlocking).map((p) => p.requestId));
        const late = before.size ? undefined : await dialogWithin(call.tabId, promptTuning.dialogGraceMs);
        const unknown = (first.value as { settled?: unknown } | null)?.settled === false;
        if (late) extra = {
          dialogOpened: (await viewsOf(call.tabId)).find((v) => v.id === late.requestId),
          note: unknown
            ? "The page opened a dialog before this action finished, so whether it took effect is unknown. Answer the dialog (see dialogOpened.howTo), then check the page with browser.snapshot.v1. Do not retry the action first."
            : "The page paused on a dialog right after this. Answer it (see dialogOpened.howTo) before the next action.",
        };
      }
      return await decorate(first.value, call.tabId ?? (first.value as { tabId?: string } | null)?.tabId, extra);
    } finally {
      call.done = true;
      off();
    }
  };
}

// ---------------------------------------------------------------- browser.prompt.answer.v1 and browser.prompt.dismiss.v1

interface PromptInput {
  tabId?: string; promptId?: string; runId?: string; runName?: string; dialogText?: string;
  accept?: boolean; text?: string; allow?: boolean; cancel?: boolean; vaultItemId?: string; handOff?: boolean;
}

const gone = () => new MiniApiError("not_found", "That prompt is not waiting any more: it was answered, or the page gave up on it after its time limit. Take a browser.snapshot.v1 to see the page now.");

async function resolvePrompt(input: PromptInput, mode: "answer" | "dismiss") {
  await assertNotStopped(input);
  if (typeof input?.tabId !== "string" || !input.tabId || typeof input.promptId !== "string" || !input.promptId) throw new MiniApiError("invalid_input", "tabId and promptId are required: use them from `prompts` in the last result.");
  const tab = tabOf(input.tabId);
  if (!tab) throw new MiniApiError("not_found", `There is no tab ${input.tabId}.`);
  if (!tab.agent) throw new MiniApiError("forbidden", "That is one of the person's own tabs, so its prompts are theirs to answer. Ask them with ask_user (waitFor this tab).");
  await pickTab(input);
  mustBeDriving(tab);
  // Closing a dialog leaves the page as it was; answering one (OK, a value, a sign-in) can change what is behind it.
  if (mode === "answer" && input.accept !== false && input.cancel !== true) await assertMayChange(tab);
  const p = promptsOf(tab.id).find((x) => x.requestId === input.promptId);
  if (!p) throw gone();
  // The approval card shows the dialog text it was given; if the dialog is not the one that text came from, nothing is done.
  if (typeof input.dialogText === "string" && p.kind === "dialog" && input.dialogText.slice(0, 300) !== p.message.slice(0, 300)) {
    throw new MiniApiError("conflict", "That dialog is not the one the approval was about. Read the prompts in the last result and ask again.");
  }
  const d: Decision = mode === "answer" ? decideAnswer(p, input) : decideDismiss(p, input);
  return act(tab.id, p, d, input);
}

const engineGone = (e: unknown) => ((e as { code?: string })?.code === "not_found" ? gone() : new MiniApiError("internal", `The page didn't take the answer${(e as Error)?.message ? `: ${(e as Error).message}` : "."}`));

async function act(tabId: string, p: Prompt, d: Decision, input: PromptInput) {
  const t = tabOf(tabId)!;
  const done = (what: string) => { settlePrompt(p.requestId); return { ok: true, promptId: p.requestId, kind: p.kind === "dialog" ? p.dialog : p.kind, result: what, tabId, url: t.url, title: t.title }; };
  switch (d.do) {
    case "refuse": throw new MiniApiError(d.code, d.message);
    case "dialog":
      await wv.answerDialog(p.wvId, p.requestId, d.accept, d.text).catch((e) => { settlePrompt(p.requestId); throw engineGone(e); });
      return done(d.accept ? "accepted" : "dismissed");
    case "permission": {
      // Labs, Ask from where it asked: the agent's no is left behind for the person, with where it asked from (askAgentNo.ts).
      const leave = p.kind === "permission" ? agentRefusal(p, t, input.runName) : () => {};
      await wv.answerPermission(p.wvId, p.requestId, false).catch((e) => { settlePrompt(p.requestId); throw engineGone(e); });
      leave();
      return done("blocked");
    }
    case "auth-cancel":
      await wv.answerAuth(p.wvId, p.requestId, { cancel: true }).catch((e) => { settlePrompt(p.requestId); throw engineGone(e); });
      return done("cancelled");
    case "file-cancel":
      await wv.answerFileChooser(p.wvId, p.requestId, { cancel: true }).catch((e) => { settlePrompt(p.requestId); throw engineGone(e); });
      return done("cancelled");
    case "auth-vault":
      // The vault answers the challenge itself and asks the person to approve this use; the password never reaches the Browser.
      try { await mini.cap("vault", "fill", { webviewId: p.wvId, itemId: d.itemId, requestId: p.requestId, host: p.kind === "auth" ? authHost(p.host) : "" }); }
      catch (e) { throw new MiniApiError((e as { code?: string })?.code === "request_denied" ? "request_denied" : "upstream_error", `The vault could not sign in here${(e as Error)?.message ? ` (${(e as Error).message})` : ""}. Cancel the prompt, or hand it to the person.`); }
      return done("signed in from the vault");
    case "handoff": {
      const label = (typeof input.runName === "string" && input.runName.trim() ? input.runName.trim() : "The agent").slice(0, 60);
      holdForPerson(p.requestId, { run: runKey(input.runId), label });
      void mini.cap("notify", "toast", { text: `${label} needs you to answer a question the page asked in the Browser.` }).catch(() => {});
      const next = `Now call ask_user with waitFor {kind: "other", tabId: "${tabId}"} so the person can answer it in the tab, then take a browser.snapshot.v1.`;
      if (d.refused) throw new MiniApiError("forbidden", `${d.refused} It is now shown to the person with this task's name. ${next}`);
      return { ok: true, handedOff: true, promptId: p.requestId, tabId, note: `Left for the person; the page keeps waiting. ${next}` };
    }
  }
}

export const PROMPT_ACTIONS: Record<string, (input: any) => Promise<unknown>> = {
  "browser.prompt.answer.v1": withPrompts("browser.prompt.answer.v1", (i) => resolvePrompt(i, "answer")),
  "browser.prompt.dismiss.v1": withPrompts("browser.prompt.dismiss.v1", (i) => resolvePrompt(i, "dismiss")),
};

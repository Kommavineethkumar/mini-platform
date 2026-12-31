// "Go back to before this message": the one window for undoing what the agent did from a point in the chat on. It opens from
// a message's ⋯ menu, from the list in the header's More (Checkpoints.tsx) and from the command bar, and it only looks until
// the person presses Go back. It says, in this order: what will change (each with a box, ticked), what was changed again
// later and so stays unless they tick it, what stays for another reason, and what can't be undone at all. Going back can
// itself be undone until the next message is sent (`GoBackNote` in Replay.tsx, and the list).
import { Button, Checkbox, Dialog, Icon, LinkButton } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { STAY_WORDS } from "../core/going-back";
import { LEASH_BEFORE } from "../core/replay-leash";
import type { AppTakeBack } from "../core/replay-to-step-apps";
import type { RewindPlanStep } from "../core/types";
import { toast, toastError } from "./common";
import type { Controller } from "./controller";
import { shownMasked } from "./numbersShown";
import type { ReplayPreview, RewindOutcome } from "./replayModel";
import type { UiState } from "./uiState";

/** Rows of a list shown before "Show all". */
const ROWS = 8;
/** Things named in one line before the rest are counted. */
const NAMED = 4;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const clip = (t: string, n: number) => {
  const one = t.replace(/\s+/g, " ").trim();
  return one.length > n ? `${one.slice(0, n - 1).trimEnd()}…` : one;
};
/** A few names, then how many more. */
export const named = (names: readonly string[], most = NAMED): string => {
  const shown = names.slice(0, most).map(shownMasked);
  return names.length > most ? `${shown.join(", ")} and ${names.length - most} more` : shown.join(", ");
};

/** What a person calls a planned change: the file's path, or the note's title. */
export const planName = (s: Pick<RewindPlanStep, "path" | "title">): string => (s.title ? `“${s.title}”` : /^notes\//.test(s.path) ? "A note" : s.path);

/** What happens to it, in a few words. */
export function planWords(s: Pick<RewindPlanStep, "op" | "action" | "between" | "reason">): string {
  const what = s.op === "restore" ? "Goes back to how it was" : /^(notes\.delete|files\.trash)\./.test(s.action) ? "Made after this message, so it goes to Trash" : "Made after this message, so it is removed";
  return s.between && s.reason ? `${what}. ${s.reason}` : what;
}

/** A step its app takes back: the app's own words for what its undo does, and where. */
export const appWords = (a: AppTakeBack) => ({
  name: a.scope.hint.line ?? `Undo “${a.title}”`,
  sub: `In ${a.scope.appName}${a.scope.hint.line ? `, undoing “${a.title}”` : ""}`,
});

export function Rows({ label, children }: { label: string; children: ComponentChildren[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? children : children.slice(0, ROWS);
  return (
    <>
      <ul class="ag-back-list" aria-label={label}>{shown}</ul>
      {children.length > shown.length && <LinkButton onClick={() => setAll(true)}>{`Show all ${children.length}`}</LinkButton>}
    </>
  );
}

export interface GoBackDialogProps {
  c: Controller;
  itemId: string;
  /** What the person wrote, quoted under the title. */
  text?: string;
  /** The saved point it was picked from, when it was. */
  label?: string;
  /** A run is going or waiting. */
  locked: boolean;
  onClose: (r?: RewindOutcome) => void;
}

export function GoBackDialog({ c, itemId, text, label, locked, onClose }: GoBackDialogProps) {
  const [check, showCheck] = useState<{ result?: ReplayPreview; failed?: string }>({});
  const latest = useRef<object>();
  const working = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // What the press acts on is read from here, not from the last drawing: a box ticked just before Go back counts.
  const keepNow = useRef(new Set<string>()), leaveNow = useRef(new Set<string>()), overNow = useRef(new Set<string>());
  const [, draw] = useState(0);
  const flip = (set: typeof keepNow, id: string, on: boolean) => {
    if (working.current) return;
    if (on) set.current.add(id); else set.current.delete(id);
    draw((n) => n + 1);
  };
  const look = async () => {
    const mine = {};
    latest.current = mine;
    showCheck({});
    const say = (next: { result?: ReplayPreview; failed?: string }) => { if (latest.current === mine) showCheck(next); };
    try {
      const result = await c.previewRewind(itemId);
      say(result.error ? { failed: result.error } : { result });
    } catch (e) {
      say({ failed: (e instanceof Error ? e.message : String(e)) || "Mini could not check what would change." });
    }
  };
  useLayoutEffect(() => {
    void look();
    return () => { latest.current = undefined; };
  }, [c, itemId]);

  const p = check.result;
  const scope = p?.scope;
  const plan = p?.plan?.plan ?? [];
  const going = plan.filter((s) => s.op !== "skip");
  const reviewed = p?.plan?.reviewedFiles ?? [];
  const review = (s: RewindPlanStep) => reviewed.find((r) => r.path === s.path && r.action === s.action);
  const later = plan.filter((s) => s.op === "skip" && !s.already && review(s));
  const others = plan.filter((s) => s.op === "skip" && !s.already && !review(s));
  const apps = p?.apps?.ready ?? [];
  const refused = p?.apps?.refused ?? [];
  const stays = p?.stays ?? [];
  const lost = p?.lost ?? [];
  const left = others.length + refused.length + lost.length + (scope?.untracked ? 1 : 0);

  const go = async () => {
    if (working.current || !latest.current || !scope || locked) return;
    working.current = true;
    setBusy(true);
    setError("");
    const over = later.map(review).filter((r): r is NonNullable<typeof r> => !!r && overNow.current.has(r.path));
    const r = await c.goBack(itemId, {
      keep: going.filter((s) => keepNow.current.has(s.path)).map((s) => s.path),
      apps: apps.filter((a) => !leaveNow.current.has(a.id)).map((a) => a.id),
      ...(over.length ? { over } : {}),
    }).catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }));
    if (!r.ok) { working.current = false; setBusy(false); setError(r.error); return; }
    // The note under the chat says what went back. What did not go as asked is said here, once.
    if (r.files.errors.length) toastError(c, shownMasked(`Some things stayed as they are. ${r.files.errors.join(" ")}`));
    onClose(r);
  };
  // Closed is closed: a press that was already on its way to Go back does nothing.
  const cancel = () => { if (working.current) return; latest.current = undefined; onClose(); };

  return (
    <Dialog class="ag-back" width={520} onClose={cancel}
      title={label ? `Go back to “${label}”` : "Go back to before this message"}
      sub={text ? `“${shownMasked(clip(text, 100))}”` : undefined}
      footer={<>
        <span style={{ flex: 1 }} />
        <Button disabled={busy} onClick={cancel}>Cancel</Button>
        <Button kind="primary" icon="history" disabled={!scope || busy || locked} onClick={() => void go()}>{busy ? "Going back…" : "Go back"}</Button>
      </>}>
      {check.failed ? (
        <div role="alert" class="ag-back-alert">
          <span>{shownMasked(check.failed)}</span>
          <Button size="sm" onClick={() => void look()}>Check again</Button>
        </div>
      ) : !scope ? <div class="muted" role="status">Checking what would change…</div> : (
        <>
          <p>
            {scope.laterMessages ? `This message and the ${scope.laterMessages === 1 ? "one" : scope.laterMessages} after it leave the chat, with their replies.` : "This message and its reply leave the chat."}{" "}
            You can undo this until you send a new message.
          </p>
          {going.length + apps.length > 0 ? (
            <section>
              <h3>What changes</h3>
              <Rows label="What changes">
                {[
                  ...going.map((s) => (
                    <li key={s.path}><Checkbox checked={!keepNow.current.has(s.path)} disabled={busy} onChange={(on) => flip(keepNow, s.path, !on)}
                      label={<span class="ag-back-name">{shownMasked(planName(s))}</span>} sub={keepNow.current.has(s.path) ? "Stays as it is now" : planWords(s)} /></li>
                  )),
                  ...apps.map((a) => {
                    const w = appWords(a);
                    return (
                      <li key={a.id}><Checkbox checked={!leaveNow.current.has(a.id)} disabled={busy} onChange={(on) => flip(leaveNow, a.id, !on)}
                        label={<span class="ag-back-name">{shownMasked(w.name)}</span>} sub={shownMasked(leaveNow.current.has(a.id) ? "Stays as it is now" : w.sub)} /></li>
                    );
                  }),
                ]}
              </Rows>
            </section>
          ) : <p class="muted">Nothing outside the chat changes.</p>}
          {later.length > 0 && (
            <section>
              <h3>Changed again later, so {later.length === 1 ? "it stays" : "they stay"}</h3>
              <Rows label="Changed again later">
                {later.map((s) => {
                  const on = overNow.current.has(s.path), gone = review(s)?.sha256 === null;
                  return (
                    <li key={s.path}><Checkbox checked={on} disabled={busy} onChange={(v) => flip(overNow, s.path, v)}
                      label={<span class="ag-back-name">{shownMasked(planName(s))}</span>}
                      sub={gone ? (on ? "Comes back as it was" : "It was removed later. Tick to bring it back as it was") : on ? "The later version is replaced. Undo brings it back" : "Tick to replace the later version too"} /></li>
                  );
                })}
              </Rows>
            </section>
          )}
          {left > 0 && (
            <section>
              <h3>What stays as it is</h3>
              <Rows label="What stays as it is">
                {[
                  ...others.map((s) => <li key={s.path}><span class="ag-back-name">{shownMasked(planName(s))}</span> <span class="muted">{shownMasked(s.reason)}</span></li>),
                  ...refused.map((a) => <li key={a.id}><span class="ag-back-name">{shownMasked(a.title)}</span> <span class="muted">{shownMasked(a.reason)}</span></li>),
                  ...(lost.length ? [<li key="lost"><span class="ag-back-name">{named(lost)}</span> <span class="muted">So much changed in one reply that no copy was kept.</span></li>] : []),
                  ...(scope.untracked ? [<li key="old"><span class="muted">Files changed in {plural(scope.untracked, "older reply", "older replies")}: no copy is kept any more.</span></li>] : []),
                ]}
              </Rows>
            </section>
          )}
          {stays.length > 0 && (
            <section class="ag-back-stays" role="note">
              <h3><Icon name="warn" size={14} />This can't be undone</h3>
              <ul class="ag-back-list" aria-label="What can't be undone">
                {stays.map((g) => <li key={g.kind}><span>{STAY_WORDS[g.kind]}:</span> <span class="ag-back-name">{named(g.titles)}</span></li>)}
              </ul>
            </section>
          )}
          {c.replayEnabled() && going.length + apps.length > 0 && <p class="muted" data-leash-before>{LEASH_BEFORE}</p>}
        </>
      )}
      {error && <p role="alert" class="ag-back-error">{shownMasked(error)}</p>}
      {locked && <p class="muted" role="status">Wait for the agent to finish first.</p>}
    </Dialog>
  );
}

/** The window for the message `UiState.goBack` names, while it is still in the open chat. */
export function GoBack({ c, s, locked }: { c: Controller; s: UiState; locked: boolean }) {
  const ask = s.goBack;
  const item = ask && s.conv?.id === ask.convId ? s.conv.items.find((i) => i.id === ask.itemId) : undefined;
  if (!ask || item?.kind !== "user") return null;
  return <GoBackDialog key={ask.itemId} c={c} itemId={ask.itemId} {...(ask.label ? { label: ask.label } : { text: item.text })} locked={locked}
    onClose={(r) => { c.askGoBack(); if (r?.ok) c.toggleCheckpoints(false); }} />;
}

/** Undo the last going back from anywhere, and say how it went (the command bar). */
export async function undoGoBackAloud(c: Controller, say: (r: Awaited<ReturnType<Controller["undoGoBack"]>>) => string): Promise<void> {
  const r = await c.undoGoBack();
  (r.ok ? toast : toastError)(c, shownMasked(say(r)));
}

// "Change password" on a login: three steps in place of its details. Open the site's own page, copy a new password, and
// save it here once the site has taken it. What happens to the new password is in changeFlow.ts; this draws it.
import { Button } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { siteLabel, type Item } from "./core";
import { changedSince, passwordPageUrl, type SaveTarget } from "./changeCore";
import { LOCK_CHECK_MS, type Change, type Step } from "./changeFlow";
import { focusFell, useFocusBack } from "./focus";

/** The generator publishes the password it holds here, so the card's one Copy button can take it. */
export interface GeneratedStore { secret: string; rating: string; listeners: Set<() => void>; /** Make another one, hidden: the one on offer now protects a saved login, and a second login must not get it too. */ renew?: () => void }
export const generatedStore = (): GeneratedStore => ({ secret: "", rating: "", listeners: new Set() });

const SHOWN_MS = 15_000;
const order: Step[] = ["open", "copy", "save", "done"];

function StepBlock({ n, title, at, children }: { n: 1 | 2 | 3; title: string; at: Step; children: ComponentChildren }) {
  const here = order.indexOf(at) + 1;
  const state = n < here ? "done" : n === here ? "now" : "later";
  return <li class={`change-step ${state}`} aria-current={state === "now" ? "step" : undefined}>
    <span class="change-n" aria-hidden="true">{n}</span>
    <div class="change-body">
      <h4>{title}{state === "done" && <span class="sr-only">, done</span>}</h4>
      {children}
    </div>
  </li>;
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
const quoted = (items: { name: string }[]) => items.map(item => `“${item.name}”`).join(" and ");

export function ChangePassword({ change, target, earlier, asideFirst, generator, openPage, openSettings, removeEarlier, onClose }: {
  change: Change;
  /** Whether the save can only reach this login. */
  target: SaveTarget;
  /** Copies an earlier change of this login left in the vault. */
  earlier: Item[];
  /** Opening the site from here first moves Vault to the side panel. */
  asideFirst: boolean;
  generator: (store: GeneratedStore) => ComponentChildren;
  /** Null: only move to the side, the page is open already. */
  openPage: (url: string | null) => void;
  openSettings: () => void;
  /** Answers a sentence when some are still there. */
  removeEarlier: (items: Item[]) => Promise<string | null>;
  onClose: () => void;
}) {
  const { login, step, password, kept, busy, asking, problem } = change;
  const site = login.site ? siteLabel(login.site) : "the site";
  const page = passwordPageUrl(login.site);
  const [shown, setShown] = useState(false);
  const [old, setOld] = useState({ busy: false, problem: "" });
  const store = useRef(generatedStore()).current;
  const [, bump] = useState(0);
  const card = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const changed = () => bump(n => n + 1);
    store.listeners.add(changed);
    const stop = change.listen(changed);
    changed(); // the generator below has already made one
    return () => { store.listeners.delete(changed); store.secret = ""; stop(); };
  }, [store, change]);

  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(() => setShown(false), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [shown]);

  // Mini tells no app when the vault locks, so the card asks for as long as a new password is in it.
  useEffect(() => {
    const timer = setInterval(() => void change.check(), LOCK_CHECK_MS);
    return () => clearInterval(timer);
  }, [change]);

  // Each press takes away the button it was on: focus goes to the next one, and never into the generator's options.
  const at = `${step}|${asking}|${!!store.secret}|${change.copied}|${change.unchecked}`;
  const was = useRef("");
  useLayoutEffect(() => {
    if (was.current === at) return;
    was.current = at;
    if (!asking && !focusFell()) return;
    const next = card.current?.querySelector<HTMLElement>(asking ? ".change-ask .btn" : ".change-main");
    next?.focus({ preventScroll: true });
    (asking ? next?.closest(".change-ask") : next)?.scrollIntoView?.({ block: "nearest" });
  }, [at]);

  // A save that did not go through, or a copy that is deleted, had its own button turned off or taken away.
  useFocusBack(!!busy || old.busy, () => card.current?.querySelector<HTMLElement>(asking ? ".change-ask .btn" : ".change-main"));

  const goTo = (next: Step) => { setShown(false); change.set({ step: next, problem: "", bare: false }); };
  function go(url: string) { openPage(url); if (!asideFirst) goTo("copy"); }

  /** Step 3 in Settings needs Vault beside it as the site does; saved here, Vault can stay where it is (the site may be on a phone). */
  function goOn() { if (asideFirst && !target.ok) openPage(null); else goTo("copy"); }

  function close() { if (!change.hold()) { change.end(); onClose(); } }
  const closing = (work: Promise<boolean>) => void work.then(gone => { if (gone) onClose(); });

  async function clearEarlier() {
    if (old.busy) return;
    setOld({ busy: true, problem: "" });
    setOld({ busy: false, problem: (await removeEarlier(earlier)) ?? "" });
  }

  if (step === "done") return <div ref={card} class="change-card">
    <h4 class="change-title">Password changed</h4>
    <p class="transfer-text">{target.ok ? `Vault now holds the new password for ${login.name}.` : `${login.name} was changed in Settings.`}</p>
    {kept && (busy === "remove" ? <p class="transfer-text" role="status">Deleting the extra copy…</p> : <>
      <p class="transfer-text" role="alert">The extra copy is still in Vault: “{kept.name}”. {problem} You can also delete it in the list here, or in Settings › Privacy and security › Vault, under Notes.</p>
      <div class="change-actions"><Button size="sm" onClick={() => void change.removeKept()}>Delete the extra copy</Button></div>
    </>)}
    {earlier.length > 0 && <>
      <p class="transfer-text">Vault also has {plural(earlier.length, "a new password", `${earlier.length} new passwords`)} from an earlier try: {quoted(earlier)}. If you can sign in at {site} with the one you just saved, you do not need {plural(earlier.length, "it", "them")}.</p>
      <div class="change-actions"><Button size="sm" busy={old.busy} onClick={() => void clearEarlier()}>{plural(earlier.length, "Delete the earlier one", "Delete the earlier ones")}</Button></div>
      {old.problem && <p class="error" role="alert">{old.problem}</p>}
    </>}
    <div class="change-actions"><Button kind="primary" class="change-main" onClick={() => { change.end(); onClose(); }}>Done</Button></div>
  </div>;

  const saving = busy === "save";
  const told = problem && <p class="error" role="alert">{problem}</p>;
  // biome-ignore lint/a11y/noStaticElementInteractions: Escape inside the card, whichever control has focus
  return <div ref={card} class="change-card" onKeyDown={e => { if (e.key === "Escape" && !e.isComposing) { e.stopPropagation(); if (asking) change.set({ asking: false }); else close(); } }}>
    <h4 class="change-title">Change password</h4>
    <p class="transfer-note">{change.returned && password ? `Not finished yet: the new password is not saved on ${login.name}. ` : ""}Vault keeps the old password until you save the new one {target.ok ? "here" : "in Settings"}.</p>
    <ol class="change-steps">
      <StepBlock n={1} title={`Go to ${site}`} at={step}>
        {step === "open" ? <>
          <p>{page ? <>Opens the page where {site} lets you change your password.{asideFirst && " Vault moves to the side, so you see both."}</>
            : "Open the place where you use this login and find where it changes your password."}</p>
          <div class="change-actions">
            {page && <Button kind="primary" size="sm" class="change-main" onClick={() => go(page)}>Open password page</Button>}
            <Button kind={page ? "ghost" : "primary"} size="sm" class={page ? undefined : "change-main"} onClick={goOn}>{page ? "It is already open" : "Continue"}</Button>
          </div>
        </> : page && !asideFirst && <p>No such page there? Open the site and look for the password setting, often under Account or Security. <button type="button" class="change-link" onClick={() => openPage(new URL("/", page).href)}>Open the site</button></p>}
      </StepBlock>

      <StepBlock n={2} title="Copy a new password" at={step}>
        {step === "copy" && <>
          {generator(store)}
          {asideFirst && !password && <p>Is the site open in Mini? The clipboard is cleared when another app takes Vault’s place. <button type="button" class="change-link" disabled={!!busy} onClick={() => openPage(null)}>Move Vault to the side</button></p>}
          <p>Vault first keeps a copy as a secure note, so you can get it back if you leave before you save it.</p>
          <div class="change-actions"><Button kind="primary" size="sm" icon="copy" class="change-main" disabled={!store.secret} busy={busy === "keep"} onClick={() => void change.take(store.secret)}>{busy === "keep" ? "Keeping a copy…" : "Copy new password"}</Button>
            {password && <Button size="sm" kind="ghost" onClick={() => goTo("save")}>Keep the last one</Button>}</div>
          {told}
          {change.bare && <>
            <p>You can go on without a copy. If the vault locks or Mini closes before you save, the new password is then gone.</p>
            <div class="change-actions"><Button size="sm" onClick={() => void change.take(store.secret, true)}>Copy it anyway</Button></div>
          </>}
        </>}
        {step === "save" && <>
          <div class="secret-box">
            <input aria-label="New password" readOnly value={shown ? password : "••••••••••••"} aria-describedby={shown ? undefined : "vault-change-hidden"} />
            <span id="vault-change-hidden" hidden>Hidden. Show it to read it, or copy it without showing it.</span>
            <div class="secret-inline-actions">
              <button type="button" class="inline-btn" aria-label={shown ? "Hide new password" : "Show new password"} onClick={() => setShown(!shown)}>{shown ? "Hide" : "Show"}</button>
              {change.copied && <button type="button" class="inline-btn" onClick={() => void change.copyAgain()}>Copy again</button>}
            </div>
          </div>
          {!change.copied && <div class="change-actions"><Button kind="primary" size="sm" icon="copy" class="change-main" onClick={() => void change.copyAgain()}>Copy new password</Button></div>}
          <p>Paste it on the site. It leaves the clipboard after a minute, or when Vault is hidden. <button type="button" class="change-link" disabled={!!busy} onClick={() => goTo("copy")}>Make another</button></p>
          <p>{kept ? <>Until you save it, a copy is in Vault: “{kept.name}”.</>
            : <>There is no copy in Vault. If the vault locks or Mini closes before you save, this password is gone. <button type="button" class="change-link" disabled={!!busy} onClick={() => void change.keepNow()}>{busy === "keep" ? "Keeping a copy…" : "Keep a copy in Vault"}</button></>}</p>
        </>}
      </StepBlock>

      <StepBlock n={3} title={target.ok ? "Save it here" : "Save it in Settings"} at={step}>
        {target.ok ? <>
          <p>Once {site} has accepted the new password. Mini asks you to allow it.</p>
          {step === "save" && <div class="change-actions"><Button kind={change.copied ? "primary" : ""} size="sm" class={change.copied ? "change-main" : undefined} disabled={saving} busy={saving} onClick={() => void change.store()}>{saving ? "Saving…" : "Save new password"}</Button></div>}
        </> : <>
          <p>{target.why} Once {site} has accepted the new password, paste it in Settings › Privacy and security › Vault: choose {login.name}, then Edit.</p>
          {step === "save" && <div class="change-actions">
            <Button kind={change.copied ? "primary" : ""} size="sm" class={change.copied ? "change-main" : undefined} onClick={openSettings}>Open Vault settings</Button>
            <Button size="sm" kind="ghost" busy={busy === "check"} onClick={() => void change.storedElsewhere()}>I saved it there</Button>
          </div>}
        </>}
      </StepBlock>
    </ol>
    {step !== "copy" && told}
    {asking ? <div class="change-ask">
      <p id="vault-change-ask">{!kept ? target.ok ? `Close without saving? Vault keeps the old password and drops the new one. If ${site} already accepted the new one, save it first.`
        : `Close? Vault drops its copy of the new password. If ${site} already accepted it, save it in Settings first.`
        : change.unchecked ? "Vault could not check that its copy is still there. Close anyway?"
        : `Close without saving? ${login.name} keeps the old password. The new one stays in Vault as “${kept.name}”. Delete the copy only if you did not use it at ${site}.`}</p>
      <div class="change-actions">
        <Button size="sm" describedBy="vault-change-ask" onClick={() => change.set({ asking: false })}>Keep it open</Button>
        {kept ? <>
          <Button size="sm" busy={busy === "check"} onClick={() => closing(change.leaveCopy())}>{change.unchecked ? "Close anyway" : "Close, keep the copy"}</Button>
          <Button size="sm" kind="ghost" busy={busy === "remove"} onClick={() => closing(change.drop())}>Delete the copy and close</Button>
        </> : <Button size="sm" kind="ghost" onClick={() => closing(change.drop())}>{target.ok ? "Close without saving" : "Close"}</Button>}
      </div>
    </div> : <div class="change-foot"><Button size="sm" kind="ghost" disabled={!!busy} onClick={close}>Cancel</Button></div>}
  </div>;
}

/** On a login whose change was left half way: its new password is in the vault, and only a person can take it out. */
export function KeptNote({ login, copies, openSettings, showCopy }: { login: Item; copies: Item[]; openSettings: () => void; showCopy: (copy: Item) => void }) {
  const newest = copies.reduce((a, b) => ((b.updatedAt ?? 0) > (a.updatedAt ?? 0) ? b : a));
  const site = login.site ? siteLabel(login.site) : "the site";
  return <section class="change-ask kept-note" aria-label="New password not saved on this login">
    <p>{changedSince(login, newest) ? `Vault still has a new password from a change of this login: “${newest.name}”. ${login.name} was changed after that. If you can sign in at ${site} with the password it has now, delete the copy.`
      : `A new password for this login was made and not saved on it. Vault has it as “${newest.name}”.`}</p>
    {!changedSince(login, newest) && <p>If {site} already has it: in Settings › Privacy and security › Vault, find that note under Notes, press Show and copy it. Then choose {login.name}, Edit, and paste it as the password.</p>}
    {copies.length > 1 && <p>There {plural(copies.length - 1, "is 1 more", `are ${copies.length - 1} more`)} from earlier tries.</p>}
    <div class="change-actions">
      <Button size="sm" onClick={openSettings}>Open Vault settings</Button>
      <Button size="sm" kind="ghost" onClick={() => showCopy(newest)}>Go to the copy</Button>
    </div>
  </section>;
}

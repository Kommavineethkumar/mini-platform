// "Change password" on a login: three steps in place of its details. Open the site's own page, copy a new password, and
// save it here once the site has taken it. The rules are in changeCore.ts.
//
// The new password is in this component's memory from the press on Copy until it is saved or the card goes away (closed,
// Vault hidden, the vault locked). It is never stored, put in a message or handed to another view.
import { Button } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { siteLabel, type Item } from "./core";
import { passwordPageUrl, type SaveTarget } from "./changeCore";
import { focusFell } from "./focus";

/** The generator publishes the password it holds here, so the card's one Copy button can take it. */
export interface GeneratedStore { secret: string; rating: string; listeners: Set<() => void>; /** Make another one, hidden: the one on offer now protects a saved login, and a second login must not get it too. */ renew?: () => void }
export const generatedStore = (): GeneratedStore => ({ secret: "", rating: "", listeners: new Set() });

const SHOWN_MS = 15_000;
const LOCK_CHECK_MS = 5_000;
type Step = "open" | "copy" | "save" | "done";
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

export function ChangePassword({ item, target, opened, asideFirst, hold, generator, openPage, openSettings, copy, save, isLocked, onLocked, onSaid, onClose, onDropped }: {
  item: Item;
  /** Whether the save can only reach this login. */
  target: SaveTarget;
  /** Step 1 was already pressed, in the view that opened this one. */
  opened: boolean;
  /** Opening the site from here first moves Vault to the side panel. */
  asideFirst: boolean;
  /** Filled in with a check to make before the card goes away: true means it stays and asks first. */
  hold: { current: (() => boolean) | null };
  generator: (store: GeneratedStore) => ComponentChildren;
  /** Null: only move to the side, the page is open already. */
  openPage: (url: string | null) => void;
  openSettings: () => void;
  copy: (text: string) => Promise<boolean>;
  /** Stores the password on this login. Answers a sentence to show when it did not. */
  save: (password: string) => Promise<string | null>;
  isLocked: () => Promise<boolean>;
  onLocked: () => void;
  onSaid: (text: string) => void;
  onClose: () => void;
  /** The card went away on its own while it held a password that was copied and not saved. */
  onDropped: (inSettings: boolean) => void;
}) {
  const site = item.site ? siteLabel(item.site) : "the site";
  const page = passwordPageUrl(item.site);
  const [step, setStep] = useState<Step>(opened ? "copy" : "open");
  const [chosen, paintChosen] = useState("");
  const held = useRef("");
  const setChosen = (password: string) => { held.current = password; paintChosen(password); };
  const [shown, setShown] = useState(false);
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState("");
  const [asking, setAsking] = useState(false);
  const store = useRef(generatedStore()).current;
  const [, bump] = useState(0);
  const card = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const changed = () => bump(n => n + 1);
    store.listeners.add(changed);
    changed(); // the generator below has already made one
    return () => { store.listeners.delete(changed); };
  }, [store]);

  const dropped = useRef(onDropped);
  dropped.current = onDropped;
  const targetOk = useRef(target.ok);
  targetOk.current = target.ok;
  const wipe = () => { held.current = ""; store.secret = ""; };
  useEffect(() => () => {
    if (held.current && !pending.current) dropped.current(!targetOk.current);
    wipe();
  }, []);

  hold.current = () => {
    if (pending.current) return true;
    if (!held.current) return false;
    setAsking(true);
    return true;
  };
  useEffect(() => () => { hold.current = null; }, [hold]);

  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(() => setShown(false), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [shown]);

  // Mini tells no app when the vault locks, so the card asks for as long as a new password is in it.
  const holding = step === "copy" || step === "save";
  const locked = useRef({ isLocked, onLocked });
  locked.current = { isLocked, onLocked };
  useEffect(() => {
    if (!holding) return;
    let active = true;
    const timer = setInterval(() => {
      void locked.current.isLocked().then(yes => { if (active && yes) locked.current.onLocked(); }).catch(() => { /* asked again shortly; a save checks for itself */ });
    }, LOCK_CHECK_MS);
    return () => { active = false; clearInterval(timer); };
  }, [holding]);

  // Each press takes away the button it was on: focus goes to the next one, and never into the generator's options.
  const at = `${step}|${asking}|${!!store.secret}`;
  const was = useRef("");
  useLayoutEffect(() => {
    if (was.current === at) return;
    was.current = at;
    if (!asking && !focusFell()) return;
    const next = card.current?.querySelector<HTMLElement>(asking ? ".change-ask .btn" : ".change-main");
    next?.focus({ preventScroll: true });
    (asking ? next?.closest(".change-ask") : next)?.scrollIntoView?.({ block: "nearest" });
  }, [at]);

  function go(url: string) { openPage(url); if (!asideFirst) setStep("copy"); }

  /** Step 3 in Settings needs Vault beside it as the site does; saved here, Vault can stay where it is. */
  function goOn() { if (asideFirst && !target.ok) openPage(null); else setStep("copy"); }

  async function take() {
    const password = store.secret;
    if (!password) return;
    setChosen(password); setShown(false); setError(""); setStep("save");
    onSaid((await copy(password)) ? "New password copied." : "The new password could not be copied. Show it and type it on the site.");
  }

  // The one already copied stays until another is copied: the site may have it.
  function another() { setShown(false); setError(""); setStep("copy"); }

  async function storeIt() {
    if (pending.current || !held.current) return;
    pending.current = true;
    setSaving(true); setError(""); setAsking(false);
    let problem: string | null;
    try { problem = await save(held.current); } finally { pending.current = false; setSaving(false); }
    if (problem) { setError(problem); return; }
    wipe(); paintChosen(""); setShown(false); setStep("done");
  }

  function close() { if (!hold.current?.()) onClose(); }
  function closeAnyway() { wipe(); onClose(); }

  if (step === "done") return <div ref={card} class="change-card">
    <h4 class="change-title">Password changed</h4>
    <p class="transfer-text">Vault now holds the new password for {item.name}.</p>
    <div class="change-actions"><Button kind="primary" class="change-main" onClick={onClose}>Done</Button></div>
  </div>;

  // biome-ignore lint/a11y/noStaticElementInteractions: Escape inside the card, whichever control has focus
  return <div ref={card} class="change-card" onKeyDown={e => { if (e.key === "Escape" && !e.isComposing) { e.stopPropagation(); if (asking) setAsking(false); else close(); } }}>
    <h4 class="change-title">Change password</h4>
    <p class="transfer-note">Vault keeps the old password until you save the new one {target.ok ? "here" : "in Settings"}.</p>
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
          <div class="change-actions"><Button kind="primary" size="sm" icon="copy" class="change-main" disabled={!store.secret} onClick={() => void take()}>Copy new password</Button>
            {chosen && <Button size="sm" kind="ghost" onClick={() => setStep("save")}>Keep the last one</Button>}</div>
        </>}
        {step === "save" && <>
          <div class="secret-box">
            <input aria-label="New password" readOnly value={shown ? chosen : "••••••••••••"} aria-describedby={shown ? undefined : "vault-change-hidden"} />
            <span id="vault-change-hidden" hidden>Hidden. Show it to read it, or copy it without showing it.</span>
            <div class="secret-inline-actions">
              <button type="button" class="inline-btn" aria-label={shown ? "Hide new password" : "Show new password"} onClick={() => setShown(!shown)}>{shown ? "Hide" : "Show"}</button>
              <button type="button" class="inline-btn" onClick={() => void copy(chosen).then(ok => onSaid(ok ? "New password copied." : ""))}>Copy again</button>
            </div>
          </div>
          <p>Paste it on the site. It leaves the clipboard after a minute. Keep Vault in view until you save: when Vault is hidden, it drops the new password. <button type="button" class="change-link" disabled={saving} onClick={another}>Make another</button></p>
        </>}
      </StepBlock>

      <StepBlock n={3} title={target.ok ? "Save it here" : "Save it in Settings"} at={step}>
        {target.ok ? <>
          <p>Once {site} has accepted the new password. Mini asks you to allow it.</p>
          {step === "save" && <div class="change-actions"><Button kind="primary" size="sm" class="change-main" disabled={saving} busy={saving} onClick={() => void storeIt()}>{saving ? "Saving…" : "Save new password"}</Button></div>}
        </> : <>
          <p>{target.why} Once {site} has accepted the new password, paste it in Settings, Vault: choose {item.name}, then Edit.</p>
          {step === "save" && <div class="change-actions"><Button kind="primary" size="sm" class="change-main" onClick={openSettings}>Open Settings, Vault</Button></div>}
        </>}
      </StepBlock>
    </ol>
    {error && <p class="error" role="alert">{error}</p>}
    {asking ? <div class="change-ask">
      <p id="vault-change-ask">{target.ok ? `Close without saving? Vault keeps the old password and drops the new one. If ${site} already accepted the new one, save it first.`
        : `Close? Vault drops its copy of the new password. If ${site} already accepted it, save it in Settings first.`}</p>
      <div class="change-actions">
        <Button size="sm" describedBy="vault-change-ask" onClick={() => setAsking(false)}>Keep it open</Button>
        <Button size="sm" kind="ghost" onClick={closeAnyway}>{target.ok ? "Close without saving" : "Close"}</Button>
      </div>
    </div> : <div class="change-foot"><Button size="sm" kind="ghost" disabled={saving} onClick={close}>Cancel</Button></div>}
  </div>;
}

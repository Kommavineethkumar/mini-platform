// Edit an item in place of its details. Names, sites and usernames start as they are saved. A saved password, key, note text or notes
// stay in the vault: Vault cannot read them, so one can be replaced here and never seen. Only what was changed is sent.
import { Button, formatShortcut, modPressed } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { kindLabel, loginName, sameLogin, typedSite, type Item } from "./core";
import { easyBecause } from "./easy";
import { focusFell } from "./focus";
import { NewPassword } from "./NewPassword";
import "./edit.css";

type Secret = "password" | "key" | "text" | "notes";
/** What is typed. A secret is `undefined` while the saved one stays. */
export interface Draft { name: string; site: string; username: string; secrets: Partial<Record<Secret, string>>; /** The saved notes go when this is saved. */ withoutNotes?: boolean }
export type Changes = Partial<Record<"name" | "site" | "username" | "provider" | Secret, string>>;
export const draftOf = (item: Item): Draft => ({ name: item.name, site: item.site ?? "", username: item.username ?? "", secrets: {} });

/** What differs from the item as it is saved: that, and nothing else, is sent. */
export function changesOf(item: Item, draft: Draft, items: Item[] = []): Changes {
  const out: Changes = {}, name = draft.name.trim();
  if (item.kind === "login") {
    const site = typedSite(draft.site) ?? draft.site.trim();
    if (site !== (item.site ?? "")) out.site = site;
    if (draft.username !== (item.username ?? "")) out.username = draft.username;
    // A login left without a name gets the one its site gives it, as a new one does.
    const next = name || loginName(site, draft.username, items.filter(i => i.id !== item.id));
    if (next && next !== item.name) out.name = next;
  } else {
    if (item.kind === "api_key" && draft.site.trim() !== (item.site ?? "")) out.provider = draft.site.trim();
    if (name !== item.name) out.name = name;
  }
  for (const [field, text] of Object.entries(draft.secrets) as [Secret, string][]) if (text.trim()) out[field] = text;
  if (draft.withoutNotes && item.hasNotes) out.notes = "";
  return out;
}

const LABEL: Record<Secret, string> = { password: "Password", key: "Key", text: "Text", notes: "Notes" };

export function EditItem({ item, items, draft, onDraft, asked, onAsked, hideSignal, fleeting, suggest, onCopy, onSave, onClose, openSettings }: {
  item: Item;
  items: Item[];
  draft: Draft;
  onDraft: (change: (draft: Draft) => Draft) => void;
  /** Something would close this while typed words are not saved: it asks. */
  asked: boolean;
  onAsked: (asked: boolean) => void;
  hideSignal: number;
  fleeting: boolean;
  suggest: (use: (secret: string) => void) => ComponentChildren;
  onCopy: (text: string) => Promise<boolean>;
  /** Answers a sentence when it did not work. */
  onSave: (changes: Changes) => Promise<string | null>;
  onClose: () => void;
  openSettings: () => void;
}) {
  const [problem, setProblem] = useState<{ field?: "name" | "site" | Secret; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const at = (field: string) => form.current?.querySelector<HTMLElement>(`[data-field="${field}"] :is(input,textarea)`);
  // It opens on the first thing that is missing, else on the name.
  useLayoutEffect(() => { (item.kind === "login" && !item.site ? at("site") : item.kind === "login" && !item.username ? at("username") : at("name"))?.focus({ preventScroll: true }); }, []);
  useLayoutEffect(() => { if (asked) form.current?.querySelector<HTMLElement>(".keep-writing")?.focus({ preventScroll: true }); else if (focusFell()) at("name")?.focus({ preventScroll: true }); }, [asked]);

  const login = item.kind === "login";
  const changes = changesOf(item, draft, items), dirty = Object.keys(changes).length > 0;
  const twin = login ? sameLogin(draft.site, draft.username, items.filter(i => i.id !== item.id)) : undefined;
  const easy = draft.secrets.password ? easyBecause(draft.secrets.password, { site: draft.site, username: draft.username, name: draft.name } as never) : null;
  const set = (change: Partial<Omit<Draft, "secrets">>) => { setProblem(null); onDraft(d => ({ ...d, ...change })); };
  const setSecret = (field: Secret, text: string | undefined) => { setProblem(null); onDraft(d => { const secrets = { ...d.secrets }; if (text === undefined) delete secrets[field]; else secrets[field] = text; return { ...d, secrets }; }); };
  const say = (field: "name" | "site" | Secret, text: string) => { setProblem({ field, text }); setTimeout(() => at(field)?.focus(), 0); };
  const replace = (field: Secret) => { setSecret(field, ""); setTimeout(() => at(field)?.focus({ preventScroll: true }), 0); };
  const keep = (field: Secret) => { setSecret(field, undefined); setTimeout(() => { if (focusFell()) form.current?.querySelector<HTMLElement>(`[data-field="${field}"] button`)?.focus({ preventScroll: true }); }, 0); };

  async function save(e: Event) {
    e.preventDefault();
    if (saving) return;
    if (login && !draft.site.trim() ? item.site : login && !typedSite(draft.site)) return say("site", "Give the site as a web address, such as example.com.");
    if (!login && !draft.name.trim()) return say("name", "Give it a name.");
    if (item.kind === "api_key" && !draft.site.trim() && item.site) return say("site", "Say whose key it is.");
    const empty = (["password", "key", "text", "notes"] as const).find(field => draft.secrets[field] !== undefined && !draft.secrets[field]?.trim() && (field !== "notes" || item.hasNotes));
    if (empty) return say(empty, `Type the new ${empty}, or keep the saved one.`);
    if (!dirty) { onClose(); return; }
    setSaving(true); setProblem(null); onAsked(false);
    const failed = await onSave(changes);
    if (!alive.current) return;
    setSaving(false);
    if (failed) setProblem({ text: failed });
  }
  const leave = () => { if (dirty) onAsked(true); else onClose(); };

  /** A secret that stays where it is until the person asks to replace it. `there`: one is saved. */
  const secret = (field: Exclude<Secret, "password">, there: boolean, box: (value: string, input: (text: string) => void) => ComponentChildren) => {
    const value = draft.secrets[field], label = LABEL[field], goes = field === "notes" && !!draft.withoutNotes;
    return <div class="edit-secret" data-field={field}>
      {value === undefined ? <><span class="edit-label">{label}</span><span class="edit-saved">{goes ? "Gone once you save" : there ? "Saved, and hidden" : "None"}</span>
        {goes ? <Button size="sm" kind="ghost" onClick={() => onDraft(d => ({ ...d, withoutNotes: false }))}>Keep them</Button>
          : <Button size="sm" kind="ghost" label={`${there ? "Replace" : "Add"} ${label.toLowerCase()}`} onClick={() => replace(field)}>{there ? "Replace" : "Add"}</Button>}
        {there && field === "notes" && !goes && <Button size="sm" kind="ghost" label="Remove notes" onClick={() => onDraft(d => ({ ...d, withoutNotes: true }))}>Remove</Button>}</>
        : <>{box(value, text => setSecret(field, text))}
          {there && <button type="button" class="change-link" onClick={() => keep(field)}>Keep the saved {label.toLowerCase()}</button>}
          {there && field !== "key" && <p class="edit-hint">{value ? "This takes the place of all that is saved there." : "To change only a part, open it in Settings, where it can be read."}</p>}</>}
    </div>;
  };

  return <form ref={form} class="edit-item" aria-label={`Edit ${item.name}`} noValidate onSubmit={e => void save(e)} onInput={() => { if (asked) onAsked(false); }}
    onKeyDown={e => {
      if (e.key === "Enter" && modPressed(e) && !e.isComposing) { e.preventDefault(); e.currentTarget.requestSubmit(); }
      if (e.key !== "Escape" || e.isComposing) return;
      e.preventDefault(); e.stopPropagation();
      if (asked) onAsked(false); else leave();
    }}>
    <label class="field" data-field="name">Name<input maxLength={500} value={draft.name} aria-invalid={problem?.field === "name"} placeholder={login ? loginName(typedSite(draft.site) ?? "", draft.username, items) || undefined : undefined} onInput={e => set({ name: e.currentTarget.value })} /></label>
    {login && <>
      <label class="field" data-field="site">Site<input inputMode="url" autoCapitalize="none" autoCorrect="off" spellcheck={false} value={draft.site} aria-invalid={problem?.field === "site"} placeholder="e.g. example.com" onInput={e => set({ site: e.currentTarget.value })} /></label>
      {/^http:\/\//i.test(draft.site.trim()) && <p class="edit-hint">Most sites have a safer address that starts with https. <button type="button" class="change-link" onClick={() => { set({ site: draft.site.trim().replace(/^http:/i, "https:") }); at("site")?.focus(); }}>Use https</button></p>}
      <label class="field" data-field="username">Username<input autoComplete="off" autoCapitalize="none" autoCorrect="off" spellcheck={false} value={draft.username} onInput={e => set({ username: e.currentTarget.value })} /></label>
      <p class="same-note" role="status">{twin && `${twin.name} has this site and username too.`}</p>
      <div class="edit-secret" data-field="password">{draft.secrets.password === undefined
        ? <><span class="edit-label">Password</span><span class="edit-saved">Saved, and hidden</span><Button size="sm" kind="ghost" label="Replace password" onClick={() => replace("password")}>Replace</Button></>
        : <><NewPassword value={draft.secrets.password} hideSignal={hideSignal} fleeting={fleeting} onCopy={onCopy} onLeave={() => {}} onInput={text => setSecret("password", text)} suggest={suggest(text => setSecret("password", text))} />
          {easy && <p class="easy-note" role="status">Easy to guess: {easy}. Suggest password makes a strong one.</p>}
          <button type="button" class="change-link" onClick={() => keep("password")}>Keep the saved password</button>
          <p class="edit-hint">This changes it in Vault only. Set the same one on the site.</p></>}</div>
      {secret("notes", !!item.hasNotes, (value, input) => <label class="field">Notes<textarea rows={3} value={value} onInput={e => input(e.currentTarget.value)} /></label>)}
    </>}
    {item.kind === "api_key" && <>
      <label class="field" data-field="site">Provider<input value={draft.site} aria-invalid={problem?.field === "site"} onInput={e => set({ site: e.currentTarget.value })} /></label>
      {secret("key", true, (value, input) => <label class="field">New key<input type="password" autoComplete="off" value={value} onInput={e => input(e.currentTarget.value)} /></label>)}
    </>}
    {item.kind === "note" && secret("text", true, (value, input) => <label class="field">New text<textarea rows={6} value={value} onInput={e => input(e.currentTarget.value)} /></label>)}
    <p class="edit-hint edit-where">What is saved stays hidden here. <button type="button" class="change-link" onClick={openSettings}>See it in Settings</button></p>
    {problem && <p class="error" role="alert">{problem.text}</p>}
    {asked ? <fieldset class="held-delete form-ask" aria-label="What you changed is not saved">
      <span class="held-text" role="status">What you changed is not saved.</span>
      <Button size="sm" kind="danger" onClick={onClose}>Discard it</Button>
      <Button size="sm" kind="ghost" class="keep-writing" onClick={() => onAsked(false)}>Keep writing</Button>
    </fieldset> : <div class="form-actions edit-actions">
      <span class="edit-state" role="status">{saving ? "" : dirty ? "Not saved yet" : ""}</span>
      <Button kind="ghost" onClick={leave}>Cancel</Button>
      <Button kind="primary" type="submit" busy={saving} title={formatShortcut("Mod+Enter")}>Save {kindLabel(item.kind) === "Secure note" ? "note" : kindLabel(item.kind) === "Login" ? "login" : "key"}</Button>
    </div>}
  </form>;
}

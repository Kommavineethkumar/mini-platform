// Vault (V1): status, items list, create / edit / delete, explicit reveal. Secrets stay hidden until Show.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Avatar, Button, Dialog, Empty, ErrorNote, Field, Icon, IconButton, Kbd, KV, Pill, Segmented, Select, TextArea, ago } from "@mini/kit";
import { api, type VaultItemMeta } from "../../api/client";
import { vaultLocked, vaultTick } from "../../state";
import { useAction, useLoad, useNow, useRowMotion, useSettlePicked, useWatch } from "../common/hooks";
import { ConfirmDialog, ErrorState, Loading } from "../common/ui";
import type { PageProps } from "../common/shell";
import { SectionHead, SettingGroup, settingEl } from "./SettingsUi";
import { stepRows } from "../common/rowKeys";
import "./settingsPages.css";
import { makePassword } from "./passwordMaker";
import { useSlashFind } from "./slashFind";
import { copyFromVault } from "./vaultCopy";
import { KINDS, SHOWN_MS, countedPlural, earlierPasswords, emptyItem, filterItems, foundLine, hidesIn, itemBody, kindOf, searchItems, mask, revealedFields, validateItem, type ItemForm, type VaultKind } from "./vaultLogic";

export function Vault(props: PageProps) {
  const status = useLoad(() => api.vaultStatus(), []);
  // Locked or unlocked elsewhere (the lock screen, auto-lock, another window): the page follows at once.
  useWatch(() => [vaultLocked.value, vaultTick.value], () => { void status.reload(); });
  const st = status.data;
  return (
    <>
      <SectionHead title="Vault" sub="Logins, keys and notes. Mini fills them in; the agent never sees them." />
      {status.error && !st ? <ErrorState error={status.error} cause={status.cause} onRetry={status.reload} title="Mini cannot reach the vault" safe="Nothing in the vault was changed." />
        : !st ? <Loading rows={3} />
        : st.problem ? <Closed problem={st.problem} reason={st.reason} navigate={props.navigate} onRetry={() => void status.reload()} />
        : !st.initialized || st.locked ? <Unlock initialized={st.initialized} onDone={() => { void status.reload(); }} />
        : <Items {...props} count={st.itemCount} onChanged={() => void status.reload()} />}
    </>
  );
}

/** The vault's file is gone, damaged or not for this Mini. Nothing is saved in a new one until the person says so. */
function Closed({ problem, reason, navigate, onRetry }: { problem: string; reason?: "vault_missing" | "vault_damaged" | null; navigate: PageProps["navigate"]; onRetry: () => void }) {
  const act = useAction();
  const startEmpty = async () => { if (await act.run(() => api.vaultStartEmpty()) !== undefined) onRetry(); };
  const missing = reason === "vault_missing";
  const empty = (kind?: "primary") => <Button kind={kind} onClick={() => void startEmpty()} disabled={act.busy}>Start with an empty vault</Button>;
  return (
    <SettingGroup id="vault-items">
      <Empty level={2} icon="warn"
        title={missing ? "Your saved passwords are missing" : reason ? "Your saved passwords cannot be read" : "Mini cannot open your vault"}
        sub={missing ? "The file that holds your passwords, keys and notes is gone from this computer. A backup can bring them back."
          : reason ? "The file that holds your passwords, keys and notes is damaged. Start with an empty vault, then bring them back from a backup. Mini keeps the damaged file."
          : problem}
        action={missing ? <div class="vault-ways"><Button kind="primary" onClick={() => navigate("settings", { section: "privacy", row: "backup-restore" })}>Restore from a backup</Button>{empty()}</div>
          : reason ? empty("primary")
          : <Button kind="primary" onClick={onRetry}>Try again</Button>} />
      <ErrorNote error={act.error} />
    </SettingGroup>
  );
}

function Unlock({ initialized, onDone }: { initialized: boolean; onDone: () => void }) {
  const [pass, setPass] = useState("");
  const act = useAction();
  const go = async () => { const ok = await act.run(() => api.vaultUnlock(pass || undefined)); setPass(""); if (ok !== undefined) onDone(); };
  return (
    <SettingGroup id="vault-items">
      <div class="vault-open" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)", maxWidth: 440, width: "100%", margin: "0 auto" }}>
        <Empty level={2} icon="lock" title={initialized ? "The vault is locked" : "Set up your vault"} sub={initialized ? "Enter your passphrase to see and use your items." : "Choose a passphrase, or leave it empty to use this computer's own key."} />
        <Field label="Passphrase" type="password" value={pass} onInput={setPass} onEnter={go} placeholder={initialized ? "Passphrase" : "Optional"} autoFocus />
        <ErrorNote error={act.error} />
        <Button kind="primary" onClick={go} disabled={act.busy}>{act.busy ? "Working…" : initialized ? "Unlock" : "Create vault"}</Button>
      </div>
    </SettingGroup>
  );
}

function Items(props: PageProps & { count: number; onChanged: () => void }) {
  const items = useLoad(() => api.vaultItems(), []);
  useWatch(() => vaultTick.value, () => { void items.reload(); });
  const [kind, setKind] = useState<VaultKind>("login");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string | undefined>();
  const [form, setForm] = useState<{ id?: string; init: ItemForm } | undefined>();
  const [del, setDel] = useState<VaultItemMeta | undefined>();
  const delAct = useAction();
  const findBox = useRef<HTMLDivElement>(null);
  useSlashFind(findBox, () => !!form || !!del);
  const all = items.data ?? [];
  const searching = q.trim() !== "";
  // A search looks through every kind, so the switch gives its place to what was found until the search is cleared.
  const shown = searching ? searchItems(all, q) : filterItems(all, kind, "");
  const current = (searching ? shown : all).find((i) => i.id === sel) ?? shown[0];
  const search = (v: string) => {
    setQ(v);
    // Cleared with an item picked: its own kind shows, so the item stays in the list it was picked from.
    const picked = v.trim() ? undefined : kindOf(all.find((i) => i.id === sel)?.kind ?? "");
    if (picked) setKind(picked.value);
  };
  const clear = () => { search(""); findBox.current?.querySelector("input")?.focus(); };
  // One Tab stop for the items, the one shown (else the first); a deleted item leaves the keyboard on the next one's row.
  const stopId = shown.some((i) => i.id === current?.id) ? current?.id : shown[0]?.id;
  const list = useRef<HTMLDivElement>(null);
  const deleted = useRef<string>();
  useLayoutEffect(() => {
    if (!deleted.current || all.some((i) => i.id === deleted.current)) return;
    deleted.current = undefined;
    (list.current?.querySelector<HTMLElement>('button.row[tabindex="0"]') ?? findBox.current?.querySelector("input") ?? settingEl("vault-items")?.querySelector("button"))?.focus();
  }, [items.data]);
  const changed = () => { void items.reload(); props.onChanged(); };
  // An item added or deleted moves its row; another kind settles the list as a whole; the detail settles when a press changed it.
  useRowMotion(list, items.data ? shown.map((i) => i.id) : undefined, { view: `${kind}|${q}` });
  const detail = useRef<HTMLDivElement>(null);
  useSettlePicked(detail, current?.id);

  const dialog = form && <ItemDialog id={form.id} init={form.init} toast={props.toast} onClose={() => setForm(undefined)} onSaved={(m) => { const made = kindOf(m?.kind ?? ""); setForm(undefined); setSel(m?.id); if (made) setKind(made.value); if (!form.id) setQ(""); props.toast(form.id ? "Item saved" : "Item added"); changed(); }} />;
  // Nothing in it at all: what it is for and the one thing to do. The search, the kinds and the detail come with the first item.
  if (items.data && all.length === 0) {
    return (
      <SettingGroup id="vault-items">
        <div style={{ padding: "var(--sp-5) 0" }}>
          <Empty level={2} icon="key" title="Keep your first login here" sub="Mini fills it in on its own site, so you do not have to remember it."
            action={<Button kind="primary" onClick={() => setForm({ init: emptyItem("login") })}>Add a login</Button>} />
        </div>
        {dialog}
      </SettingGroup>
    );
  }

  return (
    <SettingGroup id="vault-items" title="Your items" sub="Hidden until you ask to see them.">
    <div style={{ display: "flex", gap: "var(--sp-4)", alignItems: "flex-start", flexWrap: "wrap", padding: "var(--sp-25) 0 var(--sp-35)" }}>
      <div style={{ flex: "1 1 260px", minWidth: 0, display: "flex", flexDirection: "column", gap: "var(--sp-25)" }}>
        <div style={{ display: "flex", gap: "var(--sp-2)" }}>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: Escape in the field inside clears it, as in Settings search; the box itself is not a control */}
          <div ref={findBox} style={{ flex: 1, minWidth: 0 }}
            onKeyDown={(e) => { if (e.key === "Escape" && q && !e.isComposing && e.target instanceof HTMLInputElement) { e.preventDefault(); e.stopPropagation(); search(""); } }}>
            <Field value={q} onInput={search} icon="search" placeholder="Search vault" width="100%"
              trailing={q ? undefined : <span class="muted" title="Press / to search" aria-hidden="true" style={{ display: "inline-flex", pointerEvents: "none" }}><Kbd>/</Kbd></span>} />
          </div>
          <Button icon="plus" label="New item" onClick={() => setForm({ init: emptyItem(kind) })}>New</Button>
        </div>
        <div class="vault-switch">
          {!searching && <Segmented<VaultKind> label="Item kind" value={kind} onChange={(k) => { setKind(k); setSel(undefined); }}
            items={KINDS.map((k) => ({ value: k.value, label: <VaultTab name={k.plural} count={filterItems(all, k.value, "").length} /> }))} />}
          <div class="muted vault-found" role="status">{searching ? foundLine(shown) || <span class="sr-only">Nothing found.</span> : ""}</div>
        </div>
        {items.error && !items.data ? <ErrorState error={items.error} cause={items.cause} onRetry={items.reload} title="Mini cannot list the vault’s items" safe="Nothing in the vault was changed." />
          : items.loading && !items.data ? <Loading rows={3} />
          : shown.length === 0 ? (searching
            ? <Empty icon="search" title={`Nothing in the vault matches “${q.trim()}”`} sub="Try a shorter word. Search looks at names, sites and user names." action={<Button kind="ghost" onClick={clear}>Clear search</Button>} />
            : <Empty icon="key" title={`No ${countedPlural(kind)} yet`} sub="Add one and Mini keeps it encrypted on this computer." action={<Button onClick={() => setForm({ init: emptyItem(kind) })}>New item</Button>} />)
          // biome-ignore lint/a11y/noStaticElementInteractions: arrow keys between the items' own buttons
          : <div ref={list} style={{ display: "flex", flexDirection: "column", gap: "var(--sp-25)" }} onKeyDown={(e) => stepRows(e)}>{shown.map((i) => (
            <button type="button" class="row" key={i.id} data-flip-key={i.id} tabIndex={i.id === stopId ? 0 : -1} onClick={() => setSel(i.id)} aria-current={current?.id === i.id ? "true" : undefined}
              style={{ height: "auto", padding: "var(--sp-2) var(--sp-25)", border: 0, textAlign: "left", background: current?.id === i.id ? "var(--sel)" : "transparent", borderRadius: "var(--r-lg)", gap: "var(--sp-25)" }}>
              <Avatar name={i.title} size={30} />
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: "block", fontWeight: "var(--fw-semibold)", fontSize: "var(--fs-body)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{i.title}</span>
                <span class="muted" style={{ display: "block", fontSize: "var(--fs-sm)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{[searching ? kindOf(i.kind)?.label : undefined, i.username ?? i.site ?? i.provider].filter(Boolean).join(" · ")}</span>
              </span>
            </button>
          ))}</div>}
      </div>
      {/* With an empty list there is nothing to pick, and the list says what to do: a second empty beside it would only repeat it. */}
      <div ref={detail} class="vault-detail" style={{ flex: "3 1 320px", minWidth: 0, ...(!current && shown.length === 0 ? { display: "none" } : {}) }}>
        {current ? <Detail key={current.id} item={current} toast={props.toast} onEdit={() => setForm({ id: current.id, init: { kind: current.kind === "portal_token" ? "api_key" : current.kind, title: current.title, site: current.site ?? "", username: current.username ?? "", provider: current.provider ?? "", secret: "" } })} onDelete={() => { delAct.setError(undefined); setDel(current); }} />
          : <div style={{ padding: 28 }}><Empty icon="key" title="Nothing selected" sub="Pick an item to see its details." /></div>}
      </div>
      {dialog}
      {del && (
        <ConfirmDialog title={`Delete ${del.title}?`} sub="Vault keeps it in Recently deleted for 30 days, so you can bring it back there." confirm="Delete" danger busy={delAct.busy} error={delAct.error} onClose={() => setDel(undefined)}
          onConfirm={async () => { const ok = await delAct.run(() => api.vaultDelete(del.id)); if (ok !== undefined) { deleted.current = del.id; setDel(undefined); setSel(undefined); props.toast("Moved to Recently deleted in Vault"); changed(); } }}>
          <div style={{ fontSize: "var(--fs-body)" }}>Anything that uses it, like a model provider, stops working until you bring it back or add a new key.</div>
        </ConfirmDialog>
      )}
    </div>
    </SettingGroup>
  );
}

/** One kind on the switch, with how many there are of it. None says nothing: the empty list under it does. */
function VaultTab({ name, count }: { name: string; count: number }) {
  return <>{name}{count > 0 && <>{" "}<span class="num vault-n">{count}</span></>}</>;
}

async function copyAndSay(toast: PageProps["toast"], what: string, v: string): Promise<void> {
  if (await copyFromVault(v)) toast(`${what} copied. The clipboard is cleared after 60 seconds.`);
  else toast("Mini could not copy it. Your system did not allow it.", undefined, "error");
}

/** When the values on screen hide themselves: in general first, then counted down over the last seconds, and said aloud once. */
function HidesLine({ at }: { at: number }) {
  const left = hidesIn(at, useNow(1000));
  return (
    <span class="muted vault-hides">
      {left === undefined ? "Hides itself after 30 seconds." : <span class="num vault-hides-soon" aria-hidden="true">{`Hides itself in ${left} ${left === 1 ? "second" : "seconds"}.`}</span>}
      <span class="sr-only" role="status">{left === undefined ? "" : "The value hides itself in a few seconds."}</span>
      {" "}Copied values are cleared from the clipboard after 60 seconds.
    </span>
  );
}

function Detail({ item, onEdit, onDelete, toast }: { item: VaultItemMeta; onEdit: () => void; onDelete: () => void; toast: PageProps["toast"] }) {
  const [secrets, setSecrets] = useState<[string, string][] | undefined>();
  const act = useAction();
  const [hidesAt, setHidesAt] = useState(0);
  const hideTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(hideTimer.current), []);
  const reveal = async () => {
    const r = await act.run(() => api.vaultReveal(item.id));
    if (!r) return;
    setSecrets([...revealedFields(r), ...earlierPasswords(r)]);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setSecrets(undefined), SHOWN_MS);
    setHidesAt(Date.now() + SHOWN_MS);
  };
  const copy = (what: string, v: string) => copyAndSay(toast, what, v);
  // One button in one of two places: beside the dots it uncovers, then under the values once they are shown.
  const showHide = secrets ? <Button icon="eyeoff" size="sm" onClick={() => setSecrets(undefined)}>Hide</Button> : <Button icon="eye" size="sm" onClick={reveal} disabled={act.busy}>{act.busy ? "Checking…" : "Show"}</Button>;
  const kind = KINDS.find((k) => k.value === (item.kind === "portal_token" ? "api_key" : item.kind));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-35)" }}>
      <div class="vault-head">
        <Avatar name={item.title} size={40} />
        <div>
          <div style={{ fontSize: "var(--fs-lg)", fontWeight: "var(--fw-semibold)", overflowWrap: "anywhere" }}>{item.title}</div>
          <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>{kind?.label ?? item.kind} · updated {ago(item.updatedAt).replace("Just", "just").replace("Yesterday", "yesterday")}</div>
        </div>
        {item.kind === "portal_token" ? <Pill>Managed by Mini</Pill> : <><Button icon="edit" onClick={onEdit}>Edit</Button><Button kind="danger" onClick={onDelete}>Delete</Button></>}
      </div>
      <div class="vault-kv" style={{ padding: "var(--sp-1) 0", display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
        <KV keyWidth={96} rows={[
          ...(item.site ? [["Site", item.site] as [string, string]] : []),
          ...(item.username ? [["Username", <span style={{ display: "inline-flex", gap: "var(--sp-15)", alignItems: "center" }}>{item.username}<IconButton icon="copy" label="Copy username" size={14} onClick={() => void copy("Username", item.username!)} /></span>] as [string, any]] : []),
          ...(item.provider ? [["Provider", item.provider] as [string, string]] : []),
          ["Secret", secrets ? (
            <span style={{ display: "flex", flexDirection: "column", gap: "var(--sp-15)" }}>
              {secrets.length === 0 && <span class="muted">Nothing stored.</span>}
              {secrets.map(([k, v]) => <span style={{ display: "inline-flex", gap: "var(--sp-15)", alignItems: "center" }}><span class="muted" style={{ minWidth: 60 }}>{k}</span><span class="mono" style={{ fontSize: "var(--fs-sm)", overflowWrap: "anywhere", whiteSpace: "pre-wrap" }}>{v}</span><IconButton icon="copy" label={`Copy ${k}`} size={14} onClick={() => void copy(k, v)} /></span>)}
            </span>
          ) : <span class="vault-secret"><span class="mono" aria-label="Hidden">{mask()}</span>{showHide}</span>],
        ]} />
        {secrets && <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center" }}>
          {showHide}
          <HidesLine at={hidesAt} />
        </div>}
        <ErrorNote error={act.error} />
      </div>
      <div class="muted" style={{ fontSize: "var(--fs-sm)", display: "flex", gap: "var(--sp-15)", alignItems: "flex-start" }}><span class="vault-note-i"><Icon name="shield" size={13} /></span>Mini fills this in for the agent only when you or a rule allows it. The model never sees it.</div>
    </div>
  );
}

/**
 * The password or key of an item being written: hidden as it is typed, with an eye to look at it. A login also offers to make a
 * strong password, which is shown at once and can be copied, since the site it is for needs it too. Nothing is saved until Save.
 */
function SecretField({ kind, value, onInput, error, editing, toast }: { kind: "login" | "api_key"; value: string; onInput: (v: string) => void; error?: string; editing: boolean; toast: PageProps["toast"] }) {
  const what = kind === "login" ? "Password" : "Key";
  const [shown, setShown] = useState(false);
  const [made, setMade] = useState<string | undefined>();
  const [failed, setFailed] = useState(false);
  const isMade = made !== undefined && value === made;
  const make = () => {
    try { const p = makePassword(); setMade(p); setShown(true); setFailed(false); onInput(p); }
    catch { setFailed(true); }
  };
  return (
    <div class="vault-new-secret">
      <Field label={what} type={shown ? "text" : "password"} value={value} onInput={onInput} mono error={error}
        hint={editing ? value ? `Save puts this in place of the current ${what.toLowerCase()}.` : "Leave empty to keep the current value." : undefined}
        trailing={value ? <IconButton icon={shown ? "eyeoff" : "eye"} label={`${shown ? "Hide" : "Show"} ${what.toLowerCase()}`} onClick={() => setShown(!shown)} /> : undefined} />
      {kind === "login" && (
        <div class="vault-make">
          <Button size="sm" icon={isMade ? "refresh" : "wand"} onClick={make}>{isMade ? "Make another" : "Make a strong password"}</Button>
          {isMade && <Button size="sm" kind="ghost" icon="copy" onClick={() => void copyAndSay(toast, "Password", value)}>Copy</Button>}
          <span class="muted vault-make-said" role="status">{failed ? "Mini could not make one on this computer. Type your own." : isMade ? `${value.length} characters. Use it on the site too.` : ""}</span>
        </div>
      )}
    </div>
  );
}

function ItemDialog({ id, init, onClose, onSaved, toast }: { id?: string; init: ItemForm; onClose: () => void; onSaved: (m?: VaultItemMeta) => void; toast: PageProps["toast"] }) {
  const [f, setF] = useState<ItemForm>(init);
  const [errs, setErrs] = useState<ReturnType<typeof validateItem>>({});
  const act = useAction();
  const editing = Boolean(id);
  const save = async () => {
    const e = validateItem(f, editing);
    setErrs(e);
    if (Object.keys(e).length) return;
    const body = itemBody(f, editing);
    const r = await act.run(() => (id ? api.vaultUpdate(id, body) : api.vaultCreate(body)));
    // A save that failed keeps what was typed: emptied, the next Save of an edited item would quietly keep the old password.
    if (!r) return;
    setF((x) => ({ ...x, secret: "" }));
    onSaved(r);
  };
  return (
    <Dialog title={editing ? "Edit item" : "New item"} width={500} onClose={onClose} typed={{ ...f, secret: !!f.secret }}
      footer={<><Button onClick={onClose} disabled={act.busy}>Cancel</Button><Button kind="primary" onClick={save} disabled={act.busy}>{act.busy ? "Saving…" : "Save"}</Button></>}>
      {!editing && <Select label="Kind" value={f.kind} onChange={(v) => setF({ ...emptyItem(v), title: f.title })} options={KINDS.map((k) => ({ value: k.value, label: k.label }))} />}
      <Field label="Name" value={f.title} onInput={(v) => setF({ ...f, title: v })} error={errs.title} autoFocus placeholder={f.kind === "login" ? "github.com" : f.kind === "api_key" ? "Anthropic key" : "Recovery codes"} />
      {f.kind === "login" && <>
        <Field label="Site" value={f.site} onInput={(v) => setF({ ...f, site: v })} placeholder="github.com" error={errs.site} hint="Mini only fills this login on this site." />
        <Field label="Username" value={f.username} onInput={(v) => setF({ ...f, username: v })} />
      </>}
      {f.kind === "api_key" && <Field label="Provider" value={f.provider} onInput={(v) => setF({ ...f, provider: v })} placeholder="anthropic" />}
      {f.kind === "note"
        ? <TextArea label="Note" value={f.secret} onInput={(v) => setF({ ...f, secret: v })} rows={5} />
        : <SecretField key={f.kind} kind={f.kind} value={f.secret} onInput={(v) => setF((x) => ({ ...x, secret: v }))} error={errs.secret} editing={editing} toast={toast} />}
      <ErrorNote error={act.error} />
    </Dialog>
  );
}

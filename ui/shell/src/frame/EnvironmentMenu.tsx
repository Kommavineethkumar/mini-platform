// The Environment switcher (inside the account menu, behind its "Environment: <name>…" row) and the badge a window bound to a remote environment
// shows. Names, addresses and error messages come from another computer: they are only ever rendered as text nodes.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Field, IconButton, MenuItem, MenuSep, Popover } from "@mini/kit";
import { api, type EnvironmentView } from "../api/client";
import {
  current, currentLink, currentView, environments, environmentsAvailable, lastConnectedNote, linkLabel, refreshEnvironments, setEnvironmentMenuOpen, switchEnvironment,
} from "../state/environments";
import { askConfirm, toast } from "../state/store";

const NAME_MAX = 40;
const FORM_KEYS = new Set(["ArrowUp", "ArrowDown", "Home", "End"]);

// The menu's focus scope (kit, document capture) takes Home/End/arrows and the popup manager (kit, window capture) takes Escape, both before
// the form's own element sees the key. Listeners on one target run in the order they were added and the manager adds its own each time a
// menu opens, so this one is added once when the module loads: it runs first, keeps the caret keys for the form's inputs and turns Escape
// in the form into "back to the list" instead of "close the menu".
let leaveForm: (() => void) | null = null;
if (typeof window !== "undefined") {
  window.addEventListener("keydown", (ev: KeyboardEvent) => {
    if (ev.key === "Escape") {
      if (!leaveForm) return;
      ev.stopImmediatePropagation();
      // An Escape that ends an IME composition belongs to the input method: the form and the menu both stay.
      if (ev.isComposing) return;
      ev.preventDefault();
      leaveForm();
    } else if (FORM_KEYS.has(ev.key)) {
      const t = ev.target;
      if (t instanceof HTMLInputElement && t.closest(".env-form")) ev.stopImmediatePropagation();
    }
  }, true);
}
// Until the host lists itself, the menu names this device the way the host does (environments/manager.rs local_name).
const PLATFORM = typeof window === "undefined" ? undefined : (window as unknown as { __MINI__?: { platform?: string } }).__MINI__?.platform;
/** This device's name, as the host gives it: "This Mac", "This PC" or "This computer". */
export const THIS_DEVICE = PLATFORM === "macos" ? "This Mac" : PLATFORM === "windows" ? "This PC" : "This computer";
const THIS_MAC: EnvironmentView = { id: "local", name: THIS_DEVICE, kind: "local", link: { state: "connected" } };

const messageOf = (e: unknown, fallback: string): string => {
  const m = e instanceof Error ? e.message : (e as { message?: unknown } | null)?.message;
  return typeof m === "string" && m ? m : fallback;
};

function AddForm({ current, onDone, onCancel }: { current: () => boolean; onDone: () => void; onCancel: () => void }) {
  const [name, setName] = useState("");
  const [link, setLink] = useState("");
  const [nameError, setNameError] = useState("");
  const [linkError, setLinkError] = useState("");
  const [busy, setBusy] = useState(false);
  // A second submit in the same tick must not pass: state is only read after the next render, a ref at once.
  const submitting = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  // `autofocus` is not honoured for an element added later in every webview: put the cursor in Name ourselves.
  useEffect(() => { form.current?.querySelector("input")?.focus(); }, []);

  const submit = async () => {
    if (submitting.current || !current() || !form.current?.isConnected) return;
    const n = name.trim();
    const l = link.trim();
    const ne = !n ? "Enter a name." : n.length > NAME_MAX ? `Use at most ${NAME_MAX} characters.` : "";
    const le = l ? "" : "Enter the pairing link.";
    setNameError(ne);
    setLinkError(le);
    if (ne || le) return;
    submitting.current = true;
    setBusy(true);
    try {
      await api.addEnvironment(l, n);
    } catch (e) {
      setLinkError(messageOf(e, "Could not add the environment."));
      submitting.current = false;
      setBusy(false);
      return;
    }
    // The environment is added: a list that fails to refresh is the list's problem (it refreshes again), not the form's.
    try { await refreshEnvironments(); } catch { /* the list refreshes again on its own */ }
    submitting.current = false;
    setBusy(false);
    if (current() && form.current?.isConnected) onDone();
  };

  return (
    <form ref={form} class="env-form" aria-label="Add environment" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <Field label="Name" value={name} autoFocus disabled={busy} error={nameError} onInput={(v) => setName(v.slice(0, NAME_MAX))} onEnter={() => void submit()} />
      <Field label="Pairing link" value={link} mono disabled={busy} error={linkError} onInput={setLink} onEnter={() => void submit()} />
      <div class="env-actions">
        <Button type="submit" kind="primary" size="sm" disabled={busy}>Add</Button>
        <Button kind="ghost" size="sm" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

function EnvRow({ env, error, busy, onChoose, onRemove }: {
  env: EnvironmentView; error?: string; busy: boolean; onChoose: () => void; onRemove: (x: number, y: number) => void;
}) {
  const isCurrent = env.id === current.value.id;
  const remote = env.kind === "remote";
  const actionsAt = (el: Element) => { const r = el.getBoundingClientRect(); onRemove(r.left, r.bottom + 4); };
  // The arrow keys move between the menu's items and leave the row's Actions button out, so the item itself answers the menu key
  // and Shift+F10 with the same actions menu: Remove stays in reach from the keyboard.
  // The row itself is layout only (role none), so the menu owns its items directly; it just hears the key from the focused item.
  const onRowKey = (e: KeyboardEvent) => {
    if (!remote || !(e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey))) return;
    const row = e.currentTarget as HTMLElement;
    e.preventDefault();
    e.stopPropagation();
    actionsAt(row.querySelector('[aria-haspopup="menu"]') ?? row);
  };
  return (
    <div class="env-item">
      <div class="env-row" role="none" onKeyDown={onRowKey}>
        <MenuItem check={isCurrent} disabled={busy} sub={busy ? "switching…" : remote ? linkLabel(env.link) : undefined} onClick={onChoose}>{env.name}</MenuItem>
        {remote && (
          <IconButton icon="more" label={`Actions for ${env.name}`} haspopup="menu" size={14} onClick={(e) => actionsAt(e.currentTarget as HTMLElement)} />
        )}
      </div>
      {error && <div class="env-err" role="alert">{error}</div>}
    </div>
  );
}

/** `sep`: the separator under the group, for a menu that carries on below it (the account menu ends with Sign out or nothing). */
export function EnvironmentList({ onClose, sep = true }: { onClose: () => void; sep?: boolean }) {
  const available = environmentsAvailable.value;
  const [adding, setAdding] = useState<number | null>(null);
  const addRevision = useRef(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [rowMenu, setRowMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const group = useRef<HTMLFieldSetElement>(null);
  // Escape or Cancel leaves the form for the list: focus goes back to "+ Add environment…", not to `body`.
  const refocusAdd = useRef(false);
  const retireAdd = () => { addRevision.current++; setAdding(null); };
  const leave = () => { refocusAdd.current = true; retireAdd(); };

  useLayoutEffect(() => {
    if (!adding) {
      if (refocusAdd.current) {
        refocusAdd.current = false;
        const items = group.current?.querySelectorAll<HTMLElement>(':scope > [role="menuitem"]');
        items?.[items.length - 1]?.focus();
      }
      return;
    }
    leaveForm = leave;
    return () => { leaveForm = null; };
  }, [adding]);

  useEffect(() => {
    if (!available) return;
    setEnvironmentMenuOpen(true);
    void refreshEnvironments();
    return () => setEnvironmentMenuOpen(false);
  }, [available]);

  if (!available) return null;

  const list = environments.value;
  const rows = list.some((e) => e.kind === "local") ? list : [THIS_MAC, ...list];
  const setError = (id: string, message: string) => setErrors((prev) => ({ ...prev, [id]: message }));

  const choose = async (env: EnvironmentView) => {
    if (busyId) return;
    setBusyId(env.id);
    setErrors({});
    const r = await switchEnvironment(env.id);
    setBusyId((b) => (b === env.id ? null : b));
    if (r.ok) { onClose(); return; }
    if (r.code === "superseded") return;
    setError(env.id, r.message || "Could not switch.");
  };

  const askRemove = (env: EnvironmentView) => {
    setRowMenu(null);
    askConfirm({
      title: "Remove environment",
      body: `Remove ${env.name}? This Mini will need to be paired again to reconnect.`,
      confirm: "Remove",
      danger: true,
      run: async () => {
        // The confirmation takes focus from the menu, which closes it (the row would be gone with it): a failure is a toast.
        try { await api.removeEnvironment(env.id); } catch (e) { toast(messageOf(e, "Could not remove the environment."), { icon: "warn" }); return; }
        try { await refreshEnvironments(); } catch { /* the remove itself went through */ }
      },
    });
  };

  const menuEnv = rowMenu ? rows.find((e) => e.id === rowMenu.id) : undefined;

  return (
    <>
      <fieldset ref={group} aria-label="Environment" class="env-group">
        <div class="sb-mh">Environment</div>
        {adding !== null ? <AddForm key={adding} current={() => addRevision.current === adding} onDone={retireAdd} onCancel={leave} /> : (
          <>
            {rows.map((env) => (
              <EnvRow key={env.id} env={env} error={errors[env.id]} busy={busyId === env.id} onChoose={() => void choose(env)}
                onRemove={(x, y) => setRowMenu({ id: env.id, x, y })} />
            ))}
            <MenuItem onClick={() => setAdding(++addRevision.current)}>+ Add environment…</MenuItem>
          </>
        )}
      </fieldset>
      {sep && <MenuSep />}
      {menuEnv && rowMenu && (
        <Popover x={rowMenu.x} y={rowMenu.y} width={180} onClose={() => setRowMenu(null)} label="Environment actions">
          <MenuItem danger disabled={menuEnv.id === current.value.id} onClick={() => askRemove(menuEnv)}>Remove…</MenuItem>
        </Popover>
      )}
    </>
  );
}

export function EnvironmentBadge({ rail }: { rail?: boolean }) {
  const now = current.value;
  if (now.kind === "local") return null;
  const link = currentLink.value;
  const last = lastConnectedNote(link, currentView.value?.lastConnectedAt);
  if (rail) {
    // The 68px rail has room for a state dot only (docs/dev/SIMPLE_FIRST.md): the words ride in its name and tooltip, and the
    // account menu's Environment row says them in full. Red when the person has to act (pair again, update, free the port).
    const words = [now.name, linkLabel(link), link.state === "revoked" ? "Pair this Mini again to reconnect." : link.state === "mismatch" ? link.message : "", last ?? ""].filter(Boolean).join(" · ");
    const needs = link.state === "revoked" || link.state === "mismatch" || link.state === "port-in-use";
    return <span class="quiet-dot env-dot" data-state={link.state} data-tone={needs ? "needs" : undefined} role="status" data-testid="environment-badge" aria-label={`Environment: ${words}`} title={words} />;
  }
  return (
    <div class="sb-env" data-state={link.state} role="status" data-testid="environment-badge">
      <span class="sb-env-line"><span class="sb-env-name">{now.name}</span><span class="sb-env-state">{linkLabel(link)}</span></span>
      {link.state === "revoked" && <span class="sb-env-note">Pair this Mini again to reconnect.</span>}
      {link.state === "mismatch" && <span class="sb-env-note">{link.message}</span>}
      {last && <span class="sb-env-note" data-testid="environment-last-connected">{last}</span>}
    </div>
  );
}

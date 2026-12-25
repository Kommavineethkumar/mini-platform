// Manage profiles: what a new terminal runs, where it starts, extra environment and its colour scheme.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Disclosure, LinkButton, examplePath, useListMotion } from "@mini/kit";
import { DEFAULT_PROFILE, isSshHost, readProfile, sshArgs, sshHost, splitArgs, type Profile } from "./profiles";
import { SCHEME_IDS, SCHEME_NAMES } from "./theme";

const envText = (env: Record<string, string>) => Object.entries(env).map(([k, v]) => `${k}=${v}`).join("\n");
const parseEnv = (t: string) => Object.fromEntries(t.split(/\r?\n/).flatMap((line) => {
  const equals = line.indexOf("=");
  if (equals < 0 || line.trimStart().startsWith("#")) return [];
  return [[line.slice(0, equals).trim(), line.slice(equals + 1)]];
}));

interface Draft { id: string; name: string; shell: string; args: string; cwd: string; env: string; scheme: string; host: string | null }
const toDraft = (p: Profile): Draft => ({ id: p.id, name: p.name, shell: p.shell, args: p.args.map((a) => (!a || /[\s"'\\]/.test(a) ? `"${a.replace(/["\\]/g, "\\$&")}"` : a)).join(" "), cwd: p.cwd, env: envText(p.env), scheme: p.scheme, host: sshHost(p) });

export function ProfileDialog(props: { profiles: Profile[]; os?: string; onSave(next: Profile[]): void | Promise<void>; onClose(): void }) {
  const custom = props.profiles.filter((p) => p.id !== DEFAULT_PROFILE.id);
  const [list, showList] = useState<Profile[]>(custom);
  const rows = useRef<HTMLDivElement>(null);
  useListMotion(rows, list.map((p) => p.id));
  const currentList = useRef(list);
  const closed = useRef(false);
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const setList = (update: (previous: Profile[]) => Profile[]) => {
    if (closed.current || saving.current) return;
    currentList.current = update(currentList.current);
    showList(currentList.current);
  };
  const [edit, showEdit] = useState<Draft | null>(null);
  const draft = useRef<Draft | null>(null);
  /** The form as it opened: what was not changed is not lost. */
  const opened = useRef("");
  const composing = useRef(false);
  const setEdit = (next: Draft | null) => {
    if (next === null) composing.current = false;
    draft.current = next;
    showEdit(next);
  };
  const beginEdit = (id?: string) => {
    if (closed.current || saving.current || draft.current) return;
    const profile = id === undefined ? { ...DEFAULT_PROFILE, id: "", name: "" } : currentList.current.find(p => p.id === id);
    if (!profile) return;
    const next = toDraft(profile);
    opened.current = JSON.stringify(next);
    setEdit(next);
  };
  const remove = (id: string) => {
    if (draft.current) return;
    land.current = { row: currentList.current.findIndex(p => p.id === id) };
    setList(list => list.filter(p => p.id !== id));
  };
  // The form and the list take each other's place, and a deleted row takes its button with it: the keyboard goes along, into
  // the form's first field, back to the row that was edited, or on to the next row (New profile when none is left).
  const body = useRef<HTMLDivElement>(null);
  const land = useRef<{ row: number } | null>(null);
  const editing = edit !== null;
  const wasEditing = useRef(false);
  const editedRow = useRef(0);
  useEffect(() => {
    if (editing) editedRow.current = Math.max(0, currentList.current.findIndex((p) => p.id === draft.current?.id));
    if (editing && !wasEditing.current) body.current?.querySelector<HTMLElement>("input, select, textarea")?.focus();
    else if (!editing && wasEditing.current) land.current = { row: editedRow.current };
    wasEditing.current = editing;
    const to = land.current;
    land.current = null;
    if (!to || editing) return;
    const buttons = body.current?.querySelectorAll<HTMLElement>(".prow:not([data-exit]) button:first-of-type") ?? [];
    (buttons[Math.min(to.row, buttons.length - 1)] ?? body.current?.closest('[role="dialog"]')?.querySelector<HTMLElement>(".df button"))?.focus();
  }, [editing, list]);
  const patch = (key: keyof Draft, value: string) => {
    if (draft.current) setEdit({ ...draft.current, [key]: value });
  };
  // A new profile picks where it runs ("Runs on"); an existing one keeps its kind. An empty host shows the SSH form.
  const runsOn = (ssh: boolean) => {
    if (draft.current) setEdit({ ...draft.current, host: ssh ? (draft.current.host ?? "") : null });
  };

  const endComposition = (key: keyof Draft, value: string) => {
    if (!composing.current) return;
    composing.current = false;
    patch(key, value);
  };

  const finish = async (save: boolean) => {
    if (closed.current || saving.current || (save && draft.current)) return;
    if (save) {
      saving.current = true;
      setBusy(true); setSaveFailed(false);
      try { await props.onSave(currentList.current); }
      catch { setSaveFailed(true); return; }
      finally { saving.current = false; setBusy(false); }
    }
    closed.current = true;
    props.onClose();
  };
  const complete = (d: Draft) => !!d.name.trim() && (d.host === null || isSshHost(d.host.trim()));
  const commit = () => {
    const reviewed = draft.current;
    if (!reviewed || composing.current || !complete(reviewed)) return;
    const { host } = reviewed;
    const target = host === null ? { shell: reviewed.shell, args: splitArgs(reviewed.args), cwd: reviewed.cwd } : { shell: "ssh", args: sshArgs(host.trim(), props.os), cwd: "" };
    const p = readProfile({ ...reviewed, ...target, id: reviewed.id || `p${Date.now().toString(36)}`, env: parseEnv(reviewed.env) });
    if (!p) return;
    setList((l) => (l.some((x) => x.id === p.id) ? l.map((x) => (x.id === p.id ? p : x)) : [...l, p]));
    setEdit(null);
  };
  const field = (k: Exclude<keyof Draft, "host">, label: string, hint: string, multi = false) => (
    <label class="pfield"><span>{label}</span>
      {multi
        ? <textarea class="inp" rows={3} spellcheck={false} value={edit![k]} onInput={(e) => patch(k, e.currentTarget.value)}
          onCompositionEnd={(e) => endComposition(k, e.currentTarget.value)} placeholder={hint} />
        : <input class={k === "name" ? "inp words" : "inp"} spellcheck={false} value={edit![k]} onInput={(e) => patch(k, e.currentTarget.value)}
          onCompositionEnd={(e) => endComposition(k, e.currentTarget.value)} placeholder={hint} />}
    </label>
  );

  return (
    <Dialog title="Terminal profiles" sub="New tabs and splits can start from a profile; values stay on this computer, so don't put passwords in them." width={560}
      typed={[list, edit && JSON.stringify(edit) !== opened.current ? edit : null]} onClose={() => finish(false)}
      footer={edit
        ? <><span style={{ flex: 1 }} /><Button onClick={() => setEdit(null)}>Back</Button><Button kind="primary" onClick={commit} disabled={!complete(edit)}>Keep</Button></>
        : <><Button disabled={busy} onClick={() => beginEdit()}>New profile</Button><span style={{ flex: 1 }} /><Button disabled={busy} onClick={() => void finish(false)}>Cancel</Button><Button kind="primary" disabled={busy} onClick={() => void finish(true)}>{busy ? "Saving…" : "Save"}</Button></>}
    >
      {saveFailed && <p role="alert">Couldn’t save Terminal profiles. Your edits are still here. Try saving again.</p>}
      {edit ? (
        // biome-ignore lint/a11y/noStaticElementInteractions: it hears Enter on its way out of the one-line fields inside
        <div ref={body} class="pform" onCompositionStart={() => { composing.current = true; }}
          onKeyDown={(e) => { if (e.key !== "Enter" || !(e.target instanceof HTMLInputElement) || e.isComposing || e.keyCode === 229) return; e.preventDefault(); if (!e.repeat) commit(); }}>
          {field("name", "Name", edit.host === null ? "Node REPL" : "Build server")}
          {!edit.id && (
            <label class="pfield"><span>Runs on</span>
              <select class="inp" value={edit.host === null ? "local" : "ssh"} onChange={(e) => runsOn(e.currentTarget.value === "ssh")}>
                <option value="local">This computer</option>
                <option value="ssh">Another computer (SSH)</option>
              </select>
            </label>
          )}
          {edit.host === null ? (
            <>
              {field("shell", "Program", props.os === "win" ? "Empty for Command Prompt, or e.g. powershell.exe, node" : "Empty for your login shell, or e.g. fish, node")}
              {field("cwd", "Start in", `Empty for the workspace folder, or e.g. ${examplePath("~/projects/api", props.os === "win" ? "windows" : "")}`)}
            </>
          ) : (
            <label class="pfield"><span>Host</span>
              <input class="inp" spellcheck={false} value={edit.host} onInput={(e) => patch("host", e.currentTarget.value)}
                onCompositionEnd={(e) => endComposition("host", e.currentTarget.value)} placeholder="deploy@build.example.com" />
              {edit.host.trim() !== "" && !isSshHost(edit.host.trim()) && <span class="muted" role="alert">Use a host name or user@host, with no spaces and not starting with a dash.</span>}
              <span class="muted">A name from your SSH config works too. Tabs to the same host share one connection, so only the first asks you to sign in.</span>
            </label>
          )}
          <Disclosure title="More options" defaultOpen={!!(edit.args || edit.env || edit.scheme)}>
            {edit.host === null && field("args", "Arguments", props.os === "win" ? "-NoLogo" : "-l")}
            {field("env", "Environment", "NODE_ENV=development (one per line)", true)}
            <label class="pfield"><span>Colours</span>
              <select class="inp" value={edit.scheme} onChange={(e) => patch("scheme", e.currentTarget.value)}>
                <option value="">Use the Terminal setting</option>
                {SCHEME_IDS.map((s) => <option key={s} value={s}>{SCHEME_NAMES[s]}</option>)}
              </select>
            </label>
          </Disclosure>
        </div>
      ) : (
        <div ref={(el) => { rows.current = body.current = el; }} class="plist">
          <div class="prow"><b>{DEFAULT_PROFILE.name}</b><span class="muted">{props.os === "win" ? "Command Prompt" : "Your login shell"} in the workspace folder</span></div>
          {list.map((p) => (
            <div class="prow" key={p.id} data-flip-key={p.id}>
              <b title={p.name}>{p.name}</b><span class="muted pcmd">{[sshHost(p) ? "ssh" : p.shell || (props.os === "win" ? "Command Prompt" : "login shell"), sshHost(p) ?? p.args.join(" "), p.cwd && `in ${p.cwd}`, p.scheme && SCHEME_NAMES[p.scheme]].filter(Boolean).join(" · ")}</span>
              <span style={{ flex: 1 }} />
              <LinkButton label={`Edit ${p.name}`} disabled={busy} onClick={() => beginEdit(p.id)}>Edit</LinkButton>
              <LinkButton tone="danger" class="pdel" label={`Delete ${p.name}`} disabled={busy} onClick={() => remove(p.id)}>Delete</LinkButton>
            </div>
          ))}
          {!list.length && <p class="muted" style={{ fontSize: "var(--fs-sm)" }}>No custom profiles yet.</p>}
        </div>
      )}
    </Dialog>
  );
}

// Put a site's 2FA setup on a login: the link, the key or a picture of the QR code is read here, on this computer, shown in words, and offered to the login it fits.
import { Button, FilePicker, Icon, Select } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import { refusalMessage } from "./approval";
import { itemLine, type Item } from "./core";
import { AddMany } from "./AddMany";
import type { CodeDraft, NewWithCode } from "./codeDraft";
import { gather, isExport, readExport } from "./migration";
import { PICTURE_TYPES, readQr } from "./qr";
import { fitting, readSetup, setupLine } from "./otpauth";

const NEW = "new";

export function AddCode({ draft: { text, chosen, parts, finished }, onDraft, logins, waitingOn, onCreate, onSaved, onMany, onDone }: {
  draft: CodeDraft;
  onDraft: (change: (was: CodeDraft) => CodeDraft) => void;
  logins: readonly Item[];
  waitingOn: <T>(work: Promise<T>) => Promise<T>;
  onCreate: (start: NewWithCode) => void;
  onSaved: (id: string, name: string) => Promise<void>;
  /** Several from an export were put on their logins. */
  onMany: () => Promise<void>;
  onDone: () => void;
}) {
  const change = (to: Partial<CodeDraft>) => onDraft(was => ({ ...was, ...to }));
  const [shown, setShown] = useState(false);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  /** The picture being read. */
  const [picture, setPicture] = useState("");
  const reading = useRef(0), problemId = useId();
  const input = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; input.current?.focus({ preventScroll: true }); return () => { alive.current = false; }; }, []);
  // An export of an authenticator app: the pictures of it that were read. In memory only, like a typed key.
  const many = useMemo(() => gather(parts), [parts]);
  const addPart = (link: string): string => { const found = readExport(link); if (!found.ok) return found.why; onDraft(was => ({ ...was, text: "", parts: [...was.parts, found.part] })); return ""; };
  const read = useMemo(() => text.trim() ? readSetup(text) : null, [text]);
  const setup = read?.ok ? read.setup : null;
  const fits = useMemo(() => setup ? fitting(setup, logins).slice(0, 3) : [], [setup, logins]);
  const pick = chosen ?? fits[0]?.id ?? "";
  const login = logins.find(item => item.id === pick);
  const others = useMemo(() => logins.filter(item => !fits.some(f => f.id === item.id)).sort((a, b) => a.name.localeCompare(b.name)), [logins, fits]);
  const take = (value: string) => { change({ text: value, chosen: null }); setProblem(""); };
  // What was pasted says at once why it cannot be used; what is typed does so when it is sent.
  const say = () => { const now = readSetup(text); if (!now.ok) setProblem(now.why); return now.ok; };

  /** A picture that was chosen, dropped or pasted. The last one counts. */
  async function look(files: File[]) {
    if (!files.length) return;
    const id = ++reading.current;
    take("");
    // Several at once are the pictures of one export. Another kind among them is said, and the rest still counts.
    for (const file of files) {
      setPicture(file.name || "Pasted picture");
      const found = await readQr(file);
      if (!alive.current || id !== reading.current) return;
      const isPart = found.ok && isExport(found.text);
      const why = !found.ok ? found.why : isPart ? addPart(found.text) : files.length > 1 || parts.length ? "One of these pictures is not part of an export. Add it by itself afterwards." : "";
      if (why) { setPicture(""); setProblem(files.length > 1 ? `${file.name}: ${why}` : why); continue; }
      if (isPart || !found.ok) continue;
      single(found.text);
    }
  }
  function single(link: string) {
    if (!/^otpauth/i.test(link)) { setPicture(""); setProblem("This QR code is not for setting up 2FA. Use the one the site shows when you add an authenticator app."); return; }
    take(link);
    const now = readSetup(link);
    if (!now.ok) { setPicture(""); setProblem(now.why); }
  }

  async function save(e: Event) {
    e.preventDefault();
    if (busy || parts.length || !say() || !setup) return;
    if (pick === NEW) { onCreate({ name: setup.issuer, username: setup.account, totpSecret: setup.secret }); return; }
    if (!login) { setProblem("Choose the login that these codes are for."); return; }
    setBusy(true); setProblem("");
    try {
      await waitingOn(mini.vault.setTotp(login.id, setup.secret, { replace: login.hasTotp }));
      change({ text: "" });
      await onSaved(login.id, login.name);
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      if (alive.current) setProblem(refusalMessage(error, code === "invalid_input" ? "Mini cannot use this key. Copy it again from the site: a letter may be missing." : code === "conflict" ? "This login has 2FA codes already. Close this and open it again to replace its key." : "Could not save it. Check that the vault is unlocked and try again."));
    } finally { if (alive.current) setBusy(false); }
  }
  const option = (value: string, name: string, line: string, note = "") => <label key={value} class="code-option">
    <input type="radio" name="vault-code-for" value={value} checked={pick === value} onChange={() => { change({ chosen: value }); setProblem(""); }} />
    <span class="item-text"><strong>{name}</strong>{line && <small>{line}</small>}</span>{note && <span class="code-has">{note}</span>}</label>;

  return <form class="code-form" noValidate onSubmit={e => void save(e)}
    onPaste={e => { const files = [...(e.clipboardData?.files ?? [])].filter(f => f.type.startsWith("image/")); if (files.length && !finished) { e.preventDefault(); void look(files); } }}>
    {!parts.length && <label class="field">Setup link or key
      <div class="input-action"><input ref={input} type={shown ? "text" : "password"} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellcheck={false} placeholder="otpauth://… or a key" value={text} aria-invalid={!!problem && !setup} aria-describedby={problem && !setup ? problemId : undefined}
        onInput={e => { reading.current++; setPicture(""); const value = e.currentTarget.value; take(value); if (isExport(value)) setProblem(addPart(value)); }} onPaste={() => setTimeout(() => { const value = input.current?.value ?? ""; const now = readSetup(value); if (value.trim() && !isExport(value) && !now.ok) setProblem(now.why); }, 0)} />
      {text && <button type="button" class="inline-btn" aria-label={shown ? "Hide the key" : "Show the key"} onClick={() => setShown(!shown)}>{shown ? "Hide" : "Show"}</button>}</div>
      <small>On the site, choose an authenticator app and look for “Can’t scan it?” or “Enter the key by hand”.</small></label>}
    {!finished && <FilePicker multiple label={parts.length ? many.missing ? "The next picture of the export" : "Another picture" : "Or a picture of the QR code"} accept={PICTURE_TYPES} buttonLabel="Choose picture" emptyText="Drop or paste one here" fileNames={picture ? [picture] : []} hint={parts.length ? undefined : "The export of an authenticator app works too. Read on this computer only, and not kept."} onFiles={files => void look(files)} />}
    {parts.length > 0 && <AddMany codes={many.codes} missing={many.missing} logins={logins} waitingOn={waitingOn} onAdded={async some => { change({ finished: true }); if (some) await onMany(); }} onDone={onDone} />}
    {setup && !parts.length && <>
      <div class="code-read" role="status"><Icon name="check" size={14} /><span><strong>{[setup.issuer, setup.account].filter(Boolean).join(" · ") || "A setup key"}</strong><small>{setupLine(setup)}</small></span></div>
      <fieldset class="code-for"><legend>Which login is it for?</legend>
        {fits.map(item => option(item.id, item.name, item.username || itemLine(item), item.hasTotp ? "Has 2FA" : ""))}
        {others.length > 0 && <div class="code-other"><Select label={fits.length ? "Another login" : "Login"} value={others.some(item => item.id === pick) ? pick : ""} onChange={value => { change({ chosen: value || null }); setProblem(""); }}
          options={[{ value: "", label: "Choose…" }, ...others.map(item => ({ value: item.id, label: [item.name, item.username].filter(Boolean).join(" · ") }))]} /></div>}
        {option(NEW, "New login", setup.issuer ? `For ${setup.issuer}, with its site and password` : "With its site and password")}
      </fieldset>
      {login?.hasTotp && <p class="reuse-note"><Icon name="warn" size={13} /><span>{login.name} has 2FA codes already. Saving replaces its key, and the codes it makes now stop.</span></p>}
    </>}
    {problem && <p id={problemId} class="error" role="alert">{problem}</p>}
    {!parts.length && <div class="form-actions"><Button kind="primary" type="submit" busy={busy}>{pick === NEW ? "Go on to the new login" : login?.hasTotp ? "Replace its key" : login ? `Add to ${login.name}` : "Add code"}</Button></div>}
  </form>;
}

// The codes of an authenticator app's export, each beside the login it fits. Nothing is saved before one press, a login that has 2FA
// is left alone unless the person ticks it, and at the end every code that was not added is named with why.
import { Button, Icon, Select } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { refusalMessage } from "./approval";
import type { Item } from "./core";
import type { Exported } from "./migration";
import { sureFit } from "./otpauth";

const nameOf = (code: Exported) => [code.issuer, code.account].filter(Boolean).join(" · ") || "A code with no name";
const count = (n: number) => `${n} ${n === 1 ? "code" : "codes"}`;
interface Choice { on: boolean; login: string }
interface Skipped { name: string; why: string }

/** What each code starts with: the login it surely fits, ticked unless that one has 2FA. No login is offered twice. */
export function firstChoices(codes: readonly Exported[], logins: readonly Item[]): Choice[] {
  const taken = new Set<string>();
  return codes.map(code => {
    const login = code.setup ? sureFit(code.setup, logins.filter(item => !taken.has(item.id))) : undefined;
    if (login) taken.add(login.id);
    return { on: !!login && !login.hasTotp, login: login?.id ?? "" };
  });
}

export function AddMany({ codes, missing, logins, waitingOn, onAdded, onDone }: {
  codes: readonly Exported[];
  /** Pictures of this export that were not read yet. */
  missing: number;
  logins: readonly Item[];
  waitingOn: <T>(work: Promise<T>) => Promise<T>;
  /** The press is done: codes were added, or none could be. */
  onAdded: (some: boolean) => Promise<void>;
  onDone: () => void;
}) {
  const start = useMemo(() => firstChoices(codes, logins), [codes]);
  const [changed, setChanged] = useState<Map<string, Choice>>(new Map());
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ added: string[]; skipped: Skipped[] } | null>(null);
  const alive = useRef(true), end = useRef<HTMLDivElement>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { if (done) end.current?.querySelector<HTMLElement>(".btn")?.focus({ preventScroll: true }); }, [done]);
  // By the key, not by its place: another picture of the same export adds rows and keeps what was chosen.
  const keyOf = (code: Exported) => code.setup?.secret ?? "";
  const rows = codes.map((code, i) => ({ code, choice: (code.setup && changed.get(keyOf(code))) || start[i] || { on: false, login: "" } }));
  const usable = rows.filter(row => row.code.setup), unusable = rows.filter(row => !row.code.setup);
  const set = (code: Exported, choice: Choice) => setChanged(was => new Map(was).set(keyOf(code), choice));
  const ticked = usable.filter(row => row.choice.on && row.choice.login);
  const times = new Map<string, number>();
  for (const row of ticked) times.set(row.choice.login, (times.get(row.choice.login) ?? 0) + 1);
  const twice = ticked.some(row => (times.get(row.choice.login) ?? 0) > 1);
  const loginOf = (id: string) => logins.find(item => item.id === id);
  const options = useMemo(() => [{ value: "", label: "Choose a login…" }, ...[...logins].sort((a, b) => a.name.localeCompare(b.name)).map(item => ({ value: item.id, label: [item.name, item.username].filter(Boolean).join(" · ") }))], [logins]);

  async function add() {
    if (busy || twice || !ticked.length) return;
    setBusy(true);
    const added: string[] = [], skipped: Skipped[] = [];
    for (const row of rows) {
      const name = nameOf(row.code), setup = row.code.setup, login = loginOf(row.choice.login);
      if (!setup) { skipped.push({ name, why: row.code.why }); continue; }
      if (!row.choice.on || !login) { skipped.push({ name, why: login?.hasTotp ? `${login.name} has 2FA already` : login ? "you left it out" : "no login was chosen" }); continue; }
      // `replace` only where the row said so before the press: a key that came meanwhile is not lost.
      try { await waitingOn(mini.vault.setTotp(login.id, setup.secret, { replace: login.hasTotp })); added.push(login.id); } catch (error) {
        const code = (error as { code?: unknown } | null)?.code;
        skipped.push({ name, why: code === "conflict" ? `${login.name} has 2FA already` : code === "invalid_input" ? "Mini cannot use its key" : refusalMessage(error, "it could not be saved. Check that the vault is unlocked") });
      }
    }
    // Read again before the end is shown, so closing here in any way leaves a list that is right.
    await onAdded(added.length > 0);
    if (alive.current) { setBusy(false); setDone({ added, skipped }); }
  }

  if (done) return <div ref={end} class="code-many">
    <div class="code-read" role="status"><Icon name={done.added.length ? "check" : "warn"} size={14} /><span><strong>{done.added.length ? `${count(done.added.length)} added` : "No code was added"}</strong>
      {done.added.length > 0 && <small>Keep the authenticator app until each of them has worked on its site.</small>}</span></div>
    {done.skipped.length > 0 && <><p class="code-skip-title">{count(done.skipped.length)} not added</p>
      <ul class="code-skipped">{done.skipped.map((s, i) => <li key={i}><strong>{s.name}</strong>: {s.why}.</li>)}</ul></>}
    <div class="form-actions"><Button kind="primary" onClick={onDone}>Show 2FA codes</Button></div>
  </div>;

  return <div class="code-many">
    <p class="code-skip-title" role="status">{count(codes.length)} in this export{missing ? `. ${missing} more ${missing === 1 ? "picture belongs" : "pictures belong"} to it: add ${missing === 1 ? "it" : "them"} above.` : "."}</p>
    <ul class="code-rows">{usable.map(({ code, choice }) => {
      const login = loginOf(choice.login), clash = choice.on && (times.get(choice.login) ?? 0) > 1, name = nameOf(code);
      return <li key={keyOf(code)} class="code-row">
        <label class="code-tick"><input type="checkbox" checked={choice.on} disabled={busy || !login} onChange={e => set(code, { ...choice, on: e.currentTarget.checked })} /><span>{name}</span></label>
        <Select ariaLabel={`Login for ${name}`} value={choice.login} disabled={busy} options={options} onChange={id => { const next = loginOf(id); set(code, { login: id, on: !!next && !next.hasTotp }); }} />
        {clash ? <p class="error" role="alert">Two codes are for this login. Pick another for one of them.</p>
          : login?.hasTotp ? <p class="code-row-note" data-warn="">{choice.on ? "Its 2FA key is replaced, and the codes it makes now stop." : "It has 2FA already, so it is left alone. Tick it to replace the key."}</p>
            : !login && <p class="code-row-note">No login fits for sure. Choose one, or leave it out.</p>}
      </li>;
    })}</ul>
    {unusable.length > 0 && <><p class="code-skip-title">Vault cannot add {unusable.length === 1 ? "this one" : "these"}</p>
      <ul class="code-skipped">{unusable.map(({ code }, i) => <li key={i}><strong>{nameOf(code)}</strong>: {code.why}.</li>)}</ul></>}
    <div class="form-actions"><Button kind="primary" busy={busy} disabled={!ticked.length || twice} onClick={() => void add()}>{ticked.length ? `Add ${count(ticked.length)}` : "Add codes"}</Button></div>
  </div>;
}

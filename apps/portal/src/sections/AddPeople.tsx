// "Add several…" beside "Add" in a member list (Memberships.tsx): tick the people, or take over those of another project or workspace,
// see the role each will have, and add them in one press. What is ticked and what is added is worked out in ../addPeople.ts.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, ErrorNote, Field, Select } from "@mini/kit";
import { addAll, namesWords, nameOf, peopleWords, rowsOf, sourcesOf, takeOver, tookWords, type Picks } from "../addPeople";
import { isForbidden, toPortalError } from "../host";
import { toast } from "../kitx";
import * as api from "../portal";
import { PROJECT_ROLES, WS_ROLES } from "../perms";
import { useSession } from "../session";
import type { Member } from "../types";
import { ROLE_OPTIONS } from "./common";
import "./addPeople.css";

export function AddPeople({ kind, id, free: given, onClose, onChanged }: { kind: api.MemberScopeKind; id: string; /** Active people who are not here yet. */ free: readonly Member[]; onClose: () => void; onChanged: () => Promise<unknown> }) {
  const s = useSession();
  // As they were when it opened: a reload behind the dialog moves nobody. Those just added are taken out by hand.
  const [free, setFree] = useState(given);
  const [sources] = useState(() => sourcesOf(s.org?.workspaces ?? [], { kind, id }));
  const [source, setSource] = useState("");
  const [from, setFrom] = useState<string[]>([]);
  const [picks, setPicks] = useState<Picks>(new Map());
  const [find, setFind] = useState("");
  const [said, setSaid] = useState("");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [count, setCount] = useState(0);
  const running = useRef(false), live = useRef(true), wanted = useRef("");
  // What is ticked may change while a place's people are read: what comes in is put on top of it as it is then.
  const latest = useRef({ picks, from }); latest.current = { picks, from };
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const roles = ROLE_OPTIONS(kind === "workspace" ? WS_ROLES : PROJECT_ROLES);

  const set = (user: string, role: string | null) => setPicks((now) => { const next = new Map(now); if (role) next.set(user, role); else next.delete(user); return next; });
  const choose = async (key: string) => {
    if (running.current) return;
    const it = sources.find((x) => x.key === key), account = api.getAccount();
    wanted.current = key; setSource(key); setSaid(it ? `Reading who is in ${it.label}…` : "");
    const apply = (list: Parameters<typeof takeOver>[2]) => { const next = takeOver(latest.current.picks, latest.current.from, list, free, it?.kind ?? kind, kind); setPicks(next.picks); setFrom(next.from); return next; };
    if (!it) { apply([]); return; }
    try {
      const list = await api.scopeMembers(it.kind, it.id);
      // Another one was chosen, or the dialog closed, while this was on its way.
      if (!live.current || wanted.current !== key || running.current || api.getAccount() !== account) return;
      const next = apply(list);
      setFind(""); setSaid(tookWords(it.label, next.from.length, next.here));
    } catch (e) {
      if (live.current && wanted.current === key) setSaid(isForbidden(e) ? `You cannot see who is in ${it.label}.` : `Who is in ${it.label} could not be read. Choose it again to try once more.`);
    }
  };
  const reading = said.startsWith("Reading");

  const add = async () => {
    if (running.current || !picks.size || reading) return;
    const account = api.getAccount(), people = new Map(free.map((p) => [p.userId, nameOf(p)]));
    // Another account may come to the front while this runs: nobody is added there.
    const here = <T,>(call: () => Promise<T>): Promise<T> => (api.getAccount() === account ? call() : Promise.reject(toPortalError({ code: "forbidden", status: 403, message: "You switched to another account." })));
    running.current = true; setBusy(true); setProblem(""); setCount(0);
    const { added, left, why } = await addAll(picks, {
      add: (user, role) => here(() => api.addScopeMember(kind, id, user, role, null)),
      read: () => here(() => api.withFreshPortalReads(() => api.scopeMembers(kind, id))),
      put: (list) => here(() => api.putScopeMembers(kind, id, list)),
    }, () => { if (live.current) setCount((n) => n + 1); });
    if (added.length) {
      await onChanged().catch(() => {});
      const words = `Added ${namesWords(added.map((user) => people.get(user) ?? "somebody"))}`;
      toast(words, "ok", { label: "Undo", run: () => void undo(added.map((user) => [user, picks.get(user) ?? "member"]), account) });
    }
    running.current = false;
    if (!live.current) return;
    setBusy(false);
    if (!left.length) { onClose(); return; }
    // Who was added is out of the list, who was not stays ticked.
    setFree((now) => now.filter((p) => !added.includes(p.userId)));
    setPicks((now) => new Map([...now].filter(([user]) => left.includes(user))));
    setFrom((now) => now.filter((user) => left.includes(user)));
    setProblem(`${namesWords(left.map((user) => people.get(user) ?? "Somebody"))} could not be added. ${toPortalError(why).message || "Try again."}`);
  };
  const undo = async (users: [user: string, role: string][], account: string) => {
    const kept: string[] = [];
    for (const [user, role] of users) {
      try {
        if (api.getAccount() !== account) throw new Error("another account");
        if ((await api.removeScopeMember(kind, id, user, role)) === null) throw new Error("no route");
      } catch { kept.push(user); }
    }
    await onChanged().catch(() => {});
    if (kept.length) toast(`${peopleWords(kept.length)} could not be taken out again. Remove them in the list.`, "error");
    else toast(`${peopleWords(users.length)} taken out again`);
  };

  const rows = rowsOf(free, from, find);
  const hidden = [...picks.keys()].filter((user) => !rows.some((p) => p.userId === user)).length;
  return (
    <Dialog title="Add several people" width={480} onClose={() => { if (!running.current) onClose(); }}
      footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button>
        <Button kind="primary" disabled={!picks.size || busy || reading} busy={busy} title={picks.size ? undefined : "Tick somebody first"} onClick={() => void add()}>{busy ? `Adding… ${count} of ${picks.size}` : picks.size ? `Add ${peopleWords(picks.size)}` : "Add people"}</Button></>}>
      {sources.length > 0 && <div>
        <Select label="Same people as" value={source} options={[{ value: "", label: "No other place" }, ...sources.map((x) => ({ value: x.key, label: x.label }))]} onChange={(key) => void choose(key)} disabled={busy} />
        <div class="hint" role="status">{said}</div>
      </div>}
      {free.length > 8 && <Field label="Find" value={find} onInput={setFind} placeholder="A name, a title or an email" disabled={busy} />}
      <fieldset class="add-people" disabled={busy}>
        <legend class="sr-only">People</legend>
        {rows.map((p) => {
          const role = picks.get(p.userId);
          return (
            <div class="add-people-row" key={p.userId}>
              <Checkbox checked={!!role} disabled={busy} onChange={(on) => set(p.userId, on ? "member" : null)} label={nameOf(p)} sub={p.title || (p.name ? p.email : undefined)} />
              {role && <Select label="" ariaLabel={`${nameOf(p)}'s role`} width={130} value={role} options={roles} disabled={busy} onChange={(r) => set(p.userId, r)} />}
            </div>
          );
        })}
        {!rows.length && <p class="muted" style={{ margin: 0 }}>Nobody here matches “{find.trim()}”.</p>}
      </fieldset>
      {hidden > 0 && <div class="hint">{peopleWords(hidden)} you ticked {hidden === 1 ? "is" : "are"} not in what you are looking at.</div>}
      <ErrorNote error={problem} />
    </Dialog>
  );
}

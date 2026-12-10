// The door (Labs, `labs.door`): joining an organisation from an invite shows its door first. The organisation, who invited
// you, your role, and three equally prominent lists of what it will be able to manage, see and never see (state/door.ts).
// "Not now" goes back to the form with nothing joined; "Accept and step inside" runs the existing join (`useConnect().go`,
// the same call the old "Join and register" button makes), only on the person's own press. After it, a lobby shows what
// is being set up: the workspaces, the required apps and the policy, each only as far as Mini already holds it.
//
// With the lab off none of this renders and the invite form behaves exactly as before.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, Pill, Spinner } from "@mini/kit";
import { api } from "../../api/client";
import { labDoor } from "../../state/labSignals";
import { contexts as contextsSignal } from "../../state";
import { SOURCE_TEXT, doorModel, fetchInvitePreview, lobbyModel, type DoorList, type DoorModel, type InvitePreview, type LobbyModel } from "../../state/door";
import { normalisePortalUrl, parseInvite, validateConnect, type ConnectForm } from "./accountsLogic";
import "./door.css";

/** The part of `useConnect` the door needs: the form, its submit (the existing join), and how that went. */
export interface DoorConnect {
  f: ConnectForm;
  go: () => void | Promise<void>;
  busy: boolean;
  editVersion?: { current: number };
  composing?: { current: boolean };
  error?: string;
  /** Counts the joins the person stopped while they were still waiting (Cancel, or Escape). */
  stopped?: number;
}

export type DoorStage =
  | { stage: "form" }
  | { stage: "reading" }
  | { stage: "door"; model: DoorModel; preview?: InvitePreview; portalUrl: string; accepted: boolean; editVersion?: number };

/** Whether the main button opens the door instead of joining at once: the lab is on and the form is an invite. */
export const doorApplies = (f: ConnectForm): boolean => labDoor.value && f.mode === "invite";

/**
 * The door in front of a connect form. `ask` is what the form's main button does: with the lab off, or for anything but an
 * invite, it is the form's own submit, unchanged. For an invite it checks the form (a form with mistakes goes to the
 * existing submit, which only shows them and sends nothing), reads the invite preview, and shows the door.
 */
export function useDoorGate(c: DoorConnect, opts: { fetcher?: typeof fetch } = {}) {
  const [s, setS] = useState<DoorStage>({ stage: "form" });
  const abort = useRef<AbortController | undefined>();
  const previewRead = useRef<symbol>();
  const live = useRef(true);
  /** Set on the person's press of Accept, so the form's onDone knows this join came through the door. */
  const accepted = useRef(false);
  useEffect(() => () => { live.current = false; abort.current?.abort(); }, []);

  const ask = async () => {
    if (c.composing?.current || previewRead.current) return;
    accepted.current = false;
    if (!doorApplies(c.f) || Object.keys(validateConnect(c.f)).length) { await c.go(); return; }
    const inv = parseInvite(c.f.invite)!;
    // The same portal the join itself uses (accountsLogic.connectBody).
    const portalUrl = normalisePortalUrl(c.f.portal) ?? inv.portalUrl ?? "";
    abort.current?.abort();
    const ctl = typeof AbortController === "undefined" ? undefined : new AbortController();
    abort.current = ctl;
    const reading = Symbol();
    previewRead.current = reading;
    const editVersion = c.editVersion?.current;
    setS({ stage: "reading" });
    const r = await fetchInvitePreview(portalUrl, inv.token, opts.fetcher ?? fetch, ctl?.signal);
    if (!live.current || previewRead.current !== reading) return;
    previewRead.current = undefined;
    if (c.editVersion?.current !== editVersion) { notNow(); return; }
    const model = doorModel({ portalUrl, ...(r.ok ? { preview: r.preview } : { previewProblem: r.reason }) });
    setS({ stage: "door", model, preview: r.ok ? r.preview : undefined, portalUrl, accepted: false, editVersion });
  };
  /** Back to the form. Nothing was joined or saved. */
  const notNow = () => { accepted.current = false; previewRead.current = undefined; abort.current?.abort(); abort.current = undefined; setS({ stage: "form" }); };
  /** The person's own press: the existing join, exactly as the old button ran it. */
  const accept = async () => {
    if (s.stage !== "door" || c.busy) return;
    if (c.editVersion?.current !== s.editVersion) {
      if (!accepted.current) notNow();
      return;
    }
    accepted.current = true;
    const joining = c.go();
    setS({ ...s, accepted: true, editVersion: c.editVersion?.current });
    await joining;
  };
  // A join that fails goes back to the form, where the existing error and the field it names are shown.
  useEffect(() => {
    if (s.stage === "door" && s.accepted && !c.busy && c.error) { accepted.current = false; setS({ stage: "form" }); }
  }, [s, c.busy, c.error]);
  // A join the person stopped joined nothing: the door is as it was before Accept, so Not now and Accept both work again.
  const stops = useRef(c.stopped ?? 0);
  useEffect(() => {
    const n = c.stopped ?? 0;
    if (n === stops.current) return;
    stops.current = n;
    accepted.current = false;
    setS((x) => (x.stage === "door" && x.accepted ? { ...x, accepted: false } : x));
  }, [c.stopped]);
  return { ...s, state: s, ask, notNow, accept, showing: s.stage !== "form", throughDoor: () => accepted.current };
}

// ---------------------------------------------------------------- the illustration

/** A door with the organisation's name on its plaque, and Guest under it for a guest. Open once you are inside. */
export function DoorPicture({ org, guest, open = false }: { org: string; guest: boolean; open?: boolean }) {
  const plaque = org.length > 18 ? `${org.slice(0, 17)}…` : org;
  return (
    <svg class={`door-svg${open ? " is-open" : ""}`} viewBox="0 0 160 200" role="img" aria-label={`${open ? "Open door" : "Closed door"} of ${org}${guest ? ", guest" : ""}`}>
      <rect class="door-wall" x="0" y="0" width="160" height="200" />
      <rect class="door-frame" x="38" y="46" width="84" height="140" />
      <rect class="door-light" x="44" y="52" width="72" height="134" />
      <rect class="door-leaf" x="44" y="52" width="72" height="134" />
      <circle class="door-knob" cx="106" cy="122" r="4" />
      <rect class="door-step" x="30" y="186" width="100" height="10" />
      <rect class="door-plaque" x="20" y="10" width="120" height={guest ? 30 : 24} />
      <text class="door-ptext" x="80" y="26" text-anchor="middle">{plaque}</text>
      {guest && <text class="door-ptext door-guest" x="80" y="36" text-anchor="middle">Guest</text>}
    </svg>
  );
}

// ---------------------------------------------------------------- the door

const ICON: Record<DoorList["id"], string> = { manage: "shield", see: "eye", never: "lock" };

function ListCard({ l }: { l: DoorList }) {
  return (
    <section class={`door-list door-${l.id}`} aria-labelledby={`door-h-${l.id}`} data-list={l.id}>
      <h4 id={`door-h-${l.id}`}><Icon name={ICON[l.id]} size={13} /><span>{l.title}</span><span class="muted door-count">{l.items.length}</span></h4>
      <ul>
        {l.items.map((i) => (
          <li data-item={i.id}>
            <b>{i.title}</b>
            <span class="muted">{i.detail}</span>
            <span class="door-src">{SOURCE_TEXT[i.source]}</span>
          </li>
        ))}
      </ul>
      <p class="door-unknown"><b>Not known yet: </b>{l.unknown}</p>
    </section>
  );
}

const fmtDay = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });

/** The door: who, what role, and the three lists side by side, the third as prominent as the first two. */
export function DoorPanel({ m }: { m: DoorModel }) {
  return (
    <div class="door" data-door>
      <div class="door-head">
        <DoorPicture org={m.org} guest={m.guest} />
        <div class="door-who">
          <div class="door-eye">Before you step in</div>
          <h3>{m.org}{m.guest && <Pill kind="warn">Guest</Pill>}</h3>
          <p class="muted">
            {m.inviter ? <>Invited by <b>{m.inviter}</b>{m.inviterEmail ? ` (${m.inviterEmail})` : ""}</> : "Who invited you is not known"}
            {" · "}you will join as <b>{m.roleLabel}</b>{m.roleBlurb ? `: ${m.roleBlurb}` : ""}
          </p>
          <p class="muted door-fine">Portal {m.host}{m.email ? ` · for ${m.email}` : ""}{m.expiresAt ? ` · invite open until ${fmtDay(m.expiresAt)}` : ""}</p>
          {m.message && <blockquote class="door-msg">“{m.message}”<span class="muted"> · their note</span></blockquote>}
          {m.previewProblem && <p role="note" class="door-warn">{m.previewProblem} The lists below are what Mini knows without it.</p>}
          {m.invalid && <p role="note" class="door-warn">{m.invalid}</p>}
        </div>
      </div>
      <div class="door-lists">{m.lists.map((l) => <ListCard l={l} />)}</div>
      <p class="muted door-fine">Nothing changes until you step inside. Not now joins nothing and keeps what you typed.</p>
    </div>
  );
}

// ---------------------------------------------------------------- the lobby

/**
 * After Accept: what is being set up, read from the host's own lists once the join has finished (contexts, the apps of the
 * organisation's first workspace, and the host's copy of its policy). Reads only; nothing is sent to the portal from here.
 */
export function useLobby(preview: InvitePreview | undefined, portalUrl: string, res: unknown): LobbyModel | undefined {
  const [m, setM] = useState<LobbyModel | undefined>();
  useEffect(() => {
    let on = true;
    const accountId = typeof (res as { id?: unknown } | null)?.id === "string" ? (res as { id: string }).id : undefined;
    void (async () => {
      const tree = await api.contexts().catch(() => contextsSignal.value ?? undefined);
      if (!on) return;
      const acct = tree?.accounts.find((a) => (accountId ? a.id === accountId : a.orgs.some((o) => o.id === preview?.org.id)));
      const org = acct?.orgs.find((o) => (preview ? o.id === preview.org.id : true));
      const ws = org?.workspaces[0];
      const ctx = acct && org && ws ? { account: acct.id, org: org.id, workspace: ws.id } : undefined;
      const [apps, policy] = ctx
        ? await Promise.all([api.shellApps(new URLSearchParams(ctx)).catch(() => []), api.policyIn(ctx).catch(() => null)])
        : [[], null];
      if (on) setM(lobbyModel({ preview, portalUrl, accountId, tree, apps, policy }));
    })();
    return () => { on = false; };
  }, []);
  return m;
}

export function LobbyPanel({ l }: { l: LobbyModel | undefined }) {
  if (!l) return <div class="door" role="status"><Spinner size={14} /> Setting things up…</div>;
  return (
    <div class="door door-lobby" data-lobby>
      <div class="door-head">
        <DoorPicture org={l.org} guest={l.guest} open />
        <div class="door-who">
          <div class="door-eye">You're in</div>
          <h3>Welcome to {l.org}{l.guest && <Pill kind="warn">Guest</Pill>}</h3>
          <p class="muted">Joined as <b>{l.roleLabel}</b>. Your Personal workspace is still only yours.</p>
        </div>
      </div>
      <section class="door-list" aria-label="Being set up">
        <h4><Icon name="layers" size={13} /><span>Workspaces</span></h4>
        {l.workspaces.length
          ? <ul>{l.workspaces.map((w) => <li><b>{w}</b><span class="muted">{l.workspacesFrom === "mini" ? "In your workspace menu now" : "Named in the invite, on its way to your workspace menu"}</span></li>)}</ul>
          : <p class="door-unknown">None yet. An admin of {l.org} adds you to its workspaces.</p>}
        <h4><Icon name="grid" size={13} /><span>Required apps</span></h4>
        {l.required.length
          ? <ul>{l.required.map((a) => <li><b>{a}</b><span class="muted">Installed, with a lock in the sidebar</span></li>)}</ul>
          : <p class="door-unknown">None installed yet. Required apps appear in the sidebar with a lock as they arrive.</p>}
        <h4><Icon name="shield" size={13} /><span>What {l.org} sets</span></h4>
        {"sentences" in l.policy
          ? (l.policy.sentences.length
            ? <ul>{l.policy.sentences.map((s) => <li data-sentence={s.id}><b>{s.text}</b>{s.forYou && <span class="muted">For you: {s.forYou}</span>}<span class="door-src">{s.enforcement}</span></li>)}</ul>
            : <p class="door-unknown">{l.org} has not set anything away from Mini's defaults. Your own settings decide.</p>)
          : <p class="door-unknown">{l.policy.unknown}</p>}
      </section>
    </div>
  );
}

export const DOOR_ACCEPT = "Accept and step inside";
export const DOOR_NOT_NOW = "Not now";
export const DOOR_CONTINUE = "Continue";

/** The footer buttons while the door shows. */
export function DoorButtons({ gate, c, busy = false }: { gate: ReturnType<typeof useDoorGate>; c: DoorConnect; /** Work after the join that the caller is still doing. */ busy?: boolean }) {
  if (gate.stage === "reading") return <><Button kind="ghost" onClick={gate.notNow}>{DOOR_NOT_NOW}</Button><Button kind="primary" disabled><Spinner size={12} /> Reading the invite</Button></>;
  const wait = c.busy || busy;
  return (
    <>
      <Button kind="ghost" onClick={gate.notNow} disabled={wait || (gate.stage === "door" && gate.accepted && !c.error)}>{DOOR_NOT_NOW}</Button>
      <Button kind="primary" onClick={() => void gate.accept()} disabled={wait}>{wait ? "Stepping inside..." : DOOR_ACCEPT}</Button>
    </>
  );
}

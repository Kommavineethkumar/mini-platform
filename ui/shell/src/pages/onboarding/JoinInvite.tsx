// "I have an invite" on first run: one field for the link, then who invited you and where, then a name and a password. The invite is
// read from the team's portal only when the person presses Continue, with nothing but its own code (state/door.ts), so a link that
// cannot be used is said before anybody makes up a password. The join itself is Settings' own (`useConnect`), and what happens after
// it is the step's (`Account` in index.tsx). Words: inviteWords.ts.
import { useEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { Avatar, Button, ErrorNote, Field, Icon } from "@mini/kit";
import { fetchInvitePreview } from "../../state/door";
import { CONNECT_ERROR_ID, ConnectProgress, type useConnect } from "../settings/Accounts";
import { inviteFields, normalisePortalUrl, parseInvite } from "../settings/accountsLogic";
import { inviterName, invitedNote, invitedTitle, invitedTo, orgName, privateLine, stageOf, usedSub, type InviteStage } from "./inviteWords";
import "./joinInvite.css";

type Conn = ReturnType<typeof useConnect>;
/** The parts of the step's frame. */
interface Parts { title: string; sub?: string; body: ComponentChildren; right: ComponentChildren }

/** `arrived`: the link that opened Mini. `onByHand`: the full form, to sign in or to type everything. */
export function useJoinInvite({ conn, busy, arrived, onBack, onJoin, onByHand, paste, progress }: {
  conn: Conn; busy: boolean; arrived?: string; onBack: () => void; onJoin: () => void; onByHand: (mode: "signin" | "invite") => void;
  /** "Paste invite link", where the clipboard can be read. */
  paste: ComponentChildren; /** What the step is doing after the join. */ progress: ComponentChildren;
}): Parts {
  const [s, setS] = useState<InviteStage>({ stage: "link" });
  const [missing, setMissing] = useState<string>();
  const reading = useRef<AbortController>();
  const go = useRef<HTMLSpanElement>(null);
  useEffect(() => () => reading.current?.abort(), []);
  const inv = parseInvite(conn.f.invite);
  const portal = inv?.portalUrl ?? normalisePortalUrl(conn.f.portal);
  // The link is there already: the next thing is the button, not the field.
  useEffect(() => { if (arrived) go.current?.querySelector("button")?.focus(); }, [arrived]);
  // What is on screen changed: the keyboard goes to the first thing to fill, or to the one button.
  const shown = s.stage;
  useEffect(() => {
    if (shown === "link" || shown === "reading") return;
    const el = [...conn.root.current?.querySelectorAll("input") ?? []].find((i) => !i.value) ?? go.current?.querySelector<HTMLElement>("button");
    el?.focus();
  }, [shown]);
  const read = async () => {
    if (conn.composing.current || s.stage === "reading") return;
    if (!inv) { setMissing(conn.f.invite.trim() ? "There is no invite in that. Paste the link, or the whole message you were sent." : "Paste the invite link you were sent."); return; }
    if (!portal) { setMissing("This is only the code. Type your team’s address too, like acme.mini.host."); return; }
    setMissing(undefined);
    reading.current?.abort();
    const ctl = new AbortController(), from = s, slow = setTimeout(() => ctl.abort(), 15_000);
    reading.current = ctl;
    setS({ stage: "reading" });
    const r = await fetchInvitePreview(portal, inv.token, fetch, ctl.signal);
    clearTimeout(slow);
    if (reading.current !== ctl) return;
    reading.current = undefined;
    const next = stageOf(r, portal, navigator.onLine !== false);
    if (next.stage === "use" || next.stage === "used") conn.set({ portal, mode: next.stage === "used" ? "signin" : "invite", ...(next.preview.email ? { email: next.preview.email } : {}) });
    setS(next.stage === "link" ? from : next);
  };
  const other = () => { reading.current?.abort(); reading.current = undefined; conn.set({ invite: "", portal: "", mode: "invite", password: "" }); setS({ stage: "link" }); };
  const back = <Button kind="ghost" disabled={busy} onClick={s.stage === "link" || s.stage === "reading" ? onBack : other}>Back</Button>;
  const primary = (label: string, run: () => void, off = false) => <span ref={go} class="join-go"><Button kind="primary" disabled={off} onClick={run}>{label}</Button></span>;

  if (s.stage === "stop") return {
    title: s.title, sub: s.sub,
    body: s.next === "again" && navigator.onLine !== false
      ? <div class="join-form"><Button kind="ghost" size="sm" class="join-aside" onClick={() => onByHand("invite")}>Fill in the details yourself</Button></div> : null,
    right: <>{back}{primary(s.next === "again" ? "Try again" : "Use another link", s.next === "again" ? () => void read() : other)}</>,
  };
  if (s.stage === "use" || s.stage === "used") {
    const p = s.preview, org = orgName(p), used = s.stage === "used", note = invitedNote(p), who = inviterName(p);
    // The email had an account already, and what was typed is not its password: that is what to say, not that a new password is wrong.
    const known = !used && conn.atFault.includes("password");
    return {
      title: used ? "This invite was already used" : invitedTitle(p), sub: used ? usedSub(p) : invitedTo(p),
      body: (
        <div ref={conn.root} class="join-form" data-join-form onCompositionStart={() => { conn.composing.current = true; }} onCompositionEnd={() => { conn.composing.current = false; }}>
          {note && !used && <blockquote class="join-note"><Avatar name={who} size={22} /><span>{note}</span></blockquote>}
          <fieldset disabled={busy}>
            {!used && <Field label="Your name" name="name" value={conn.f.name} onInput={(v) => conn.set({ name: v })} onEnter={onJoin} error={conn.errs.name} hint="Your team sees this name." />}
            {p.email && !used ? <p class="join-as">You join as <b>{p.email}</b>. Only this address can use the invite.</p>
              : <Field label="Email" name="email" type="email" invalid={conn.atFault.includes("email")} describedBy={CONNECT_ERROR_ID} value={conn.f.email} onInput={(v) => conn.set({ email: v })} onEnter={onJoin} error={conn.errs.email} />}
            <Field label={used ? "Password" : "Choose a password"} name="password" type="password" invalid={conn.atFault.includes("password")} describedBy={CONNECT_ERROR_ID} value={conn.f.password} onInput={(v) => conn.set({ password: v })} onEnter={onJoin} error={conn.errs.password}
              hint={used ? undefined : `At least 8 characters. If you have an account at ${org} already, use its password.`} />
          </fieldset>
          {conn.busy && <ConnectProgress onCancel={conn.cancel} />}
          {progress}
          <ErrorNote id={CONNECT_ERROR_ID} error={known ? `${conn.f.email} already has an account at ${org}, and this is not its password. Type that password to join.` : conn.error} />
          <p class="onb-note"><Icon name="lock" size={13} />{privateLine(org)}</p>
        </div>
      ),
      right: <>{back}{primary(conn.busy || busy ? (used ? "Signing in…" : "Joining…") : used ? "Sign in" : `Join ${org}`, onJoin, conn.busy || busy)}</>,
    };
  }
  const host = inv?.portalUrl ? new URL(inv.portalUrl).host : undefined;
  return {
    title: "Join your team", sub: arrived ? `You opened an invite${host ? ` from ${host}` : ""}. Next you see who sent it. You join only when you say so.` : "Paste the invite link you were sent, or the whole message it came in. Next you see who sent it.",
    body: (
      <div class="join-form" onCompositionStart={() => { conn.composing.current = true; }} onCompositionEnd={() => { conn.composing.current = false; }}>
        <Field label="Invite link" name="invite" value={conn.f.invite} onInput={(v) => { conn.set(inviteFields(v)); setMissing(undefined); }} onEnter={() => void read()} placeholder="https://acme.mini.host/invite/…" error={missing} autoFocus={!arrived} />
        {inv && !inv.portalUrl && <Field label="Your team’s address" name="portal" value={conn.f.portal} onInput={(v) => { conn.set({ portal: v }); setMissing(undefined); }} onEnter={() => void read()} placeholder="acme.mini.host" />}
        {!conn.f.invite && paste}
        <Button kind="ghost" size="sm" class="join-aside" onClick={() => onByHand("signin")}>No link? Sign in with a work account</Button>
      </div>
    ),
    right: <>{back}{primary(s.stage === "reading" ? "Reading the invite…" : "Continue", () => void read(), s.stage === "reading")}</>,
  };
}

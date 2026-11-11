import { useEffect, useMemo, useState } from "preact/hooks";
import { Button, Checkbox, Field, KV, Pill, Radio, Section, Select, TextArea, Toggle } from "@mini/kit";
import * as api from "../portal";
import { Async, Note, run, useBusy, useResource } from "../kitx";
import { useSession } from "../session";
import { bare, fmtTime } from "../util";
import { JOIN_MODES, accessBody, accessDirty, draftFromAccess, joinModeLabel, validateAccess, type AccessDraft } from "../access";
import type { OrgAccess } from "../types";

type Loaded = { access: OrgAccess; canEdit: boolean };

/** How people join the organisation and the single sign-on provider it has registered. Everyone can read it; owners and admins edit. */
export function AccessSettings() {
  const s = useSession();
  const org = bare(s.org.id);
  const res = useResource(() => api.orgAccess(org), [org]);
  return (
    <Async res={res} rows={3}>
      {({ access, canEdit }) => (canEdit
        ? <AccessForm key={`${access.updatedAt ?? 0}`} access={access} onSaved={(v) => res.set(v)} />
        : <ReadOnly access={access} />)}
    </Async>
  );
}

const Problem = ({ text }: { text?: string }) => (text ? <span role="alert" style={{ color: "var(--danger-ink)" }}>{text}</span> : undefined);

function AccessForm({ access, onSaved }: { access: OrgAccess; onSaved: (v: Loaded) => void }) {
  const s = useSession();
  const org = bare(s.org.id);
  const [d, setD] = useState<AccessDraft>(() => draftFromAccess(access));
  const [show, setShow] = useState(false);
  const [busy, wrap] = useBusy();
  useEffect(() => setD(draftFromAccess(access)), [access]);
  const errors = useMemo(() => validateAccess(d), [d]);
  const dirty = accessDirty(d, access);
  const set = <K extends keyof AccessDraft>(k: K, v: AccessDraft[K]) => setD((x) => ({ ...x, [k]: v }));

  const save = () => {
    setShow(true);
    if (Object.keys(errors).length) return;
    return wrap(async () => {
      let next: Loaded | undefined;
      await run({ done: "Access settings saved" }, async () => (next = await api.putOrgAccess(org, accessBody(d))));
      if (next) onSaved(next);
    });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
      <Section title="Joining" sub="who can become a member" right={<Button kind="primary" disabled={busy || !dirty} onClick={save}>Save access settings</Button>}>
        <div role="radiogroup" aria-label="How people join" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {JOIN_MODES.map((m) => <Radio key={m.value} name="join-mode" checked={d.joinMode === m.value} onChange={() => set("joinMode", m.value)} label={m.label} sub={m.sub} />)}
        </div>
        {d.joinMode === "invite_only" ? (
          <div><Button onClick={() => s.go("members", { invite: "1" })}>Invite people</Button></div>
        ) : (
          <div style={{ maxWidth: 560 }}>
            <TextArea label="Allowed email domains" rows={2} mono value={d.domains} onInput={(v) => set("domains", v)} placeholder="acme.com, eng.acme.com" />
            {show && errors.domains ? <div class="hint"><Problem text={errors.domains} /></div> : <div class="hint">Separate with commas or new lines. Public mail providers such as gmail.com are not accepted.</div>}
            <div style={{ marginTop: 10 }}>
              {d.joinMode === "domain_auto_join"
                ? <Note icon="warn">This portal does not verify email addresses. Anyone who can register with an address at these domains joins as a member straight away, so use it only for domains where only your people can sign up. People who already have an account are not added; invite them.</Note>
                : <Note>Requests to join are not collected yet. The setting is recorded, and people still join by invitation.</Note>}
            </div>
          </div>
        )}
      </Section>

      <Section title="Single sign-on" right={<Toggle on={d.sso} label="Register a single sign-on provider" onChange={(v) => set("sso", v)} />}>
        {!d.sso ? (
          <div class="muted" style={{ fontSize: 12.5 }}>No provider registered. People sign in with an email address and password.</div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 12, maxWidth: 560 }}>
            <Select label="Protocol" value={d.ssoKind} options={[{ value: "oidc", label: "OpenID Connect (OIDC)" }, { value: "saml", label: "SAML 2.0" }]} width={260} onChange={(v) => set("ssoKind", v)} />
            <Field label={d.ssoKind === "oidc" ? "Issuer URL" : "Identity provider URL"} mono placeholder="https://login.acme.com" value={d.issuerUrl} onInput={(v) => set("issuerUrl", v)} error={show ? errors.issuerUrl : undefined} hint={show ? <Problem text={errors.issuerUrl} /> : undefined} />
            <Field label="Client id" mono value={d.clientId} onInput={(v) => set("clientId", v)} error={show ? errors.clientId : undefined} hint={show ? <Problem text={errors.clientId} /> : undefined} />
            <Checkbox checked={d.enforceSso} onChange={(v) => set("enforceSso", v)} label="Require single sign-on" sub="Recorded for clients that support it." />
            <Note icon="warn">Sign-in with SSO is not available on this portal version yet, so this is stored for your records and for newer Mini clients. Email and password sign-in keeps working, and “Require” does not block it.</Note>
          </div>
        )}
      </Section>
      {access.updatedAt ? <div class="muted" style={{ fontSize: 12 }}>Last changed {fmtTime(access.updatedAt)}{access.updatedBy?.name ? ` by ${access.updatedBy.name}` : ""}.</div> : null}
    </div>
  );
}

function ReadOnly({ access }: { access: OrgAccess }) {
  const sso = access.ssoProvider;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
      <Section title="Joining" right={<Pill>{joinModeLabel(access.joinMode)}</Pill>}>
        <div class="muted" style={{ fontSize: 12.5 }}>{JOIN_MODES.find((m) => m.value === access.joinMode)?.sub}</div>
        {access.joinMode !== "invite_only" && <KV keyWidth={110} rows={[["Email domains", access.allowedDomains.length ? access.allowedDomains.join(", ") : "—"]]} />}
        <Note icon="lock">Only owners and admins can change how people join.</Note>
      </Section>
      <Section title="Single sign-on" right={<Pill kind={sso ? "ok" : "neutral"}>{sso ? "Registered" : "Not configured"}</Pill>}>
        {sso
          ? <KV keyWidth={110} rows={[["Protocol", sso.kind === "oidc" ? "OpenID Connect" : "SAML 2.0"], ["Provider", <span class="mono">{sso.issuerUrl}</span>], ["Required", sso.enforceSso ? "Yes" : "No"]]} />
          : <div class="muted" style={{ fontSize: 12.5 }}>People sign in with an email address and password.</div>}
      </Section>
    </div>
  );
}

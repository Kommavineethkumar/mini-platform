// Enterprise governance on the Organisation page: single sign-on (OIDC) and signed SIEM audit webhooks. Both are newer
// portal routes; an older portal answers 404 and the section says so instead of offering controls that cannot work.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Field, IconButton, KV, Pill, Section, Select, SettingRow, Toggle, agoInline } from "@mini/kit";
import { FitTable } from "../fitTable";
import { newerValues } from "@mini/types/newerValues";
import * as api from "../portal";
import { Async, CopyButton, EmptyState, LoadingRows, Note, confirmDialog, run, toast, useBusy, useResource, ErrorState } from "../kitx";
import { useSession } from "../session";
import { Fold } from "../fold";
import { SSO_ROLES, deliveryEvent, deliveryResult, ssoBody, ssoDirty, ssoDraft, ssoErrors, testWebhookWords, webhookUrlError, type SsoDraft } from "../governance";
import { ROLE_LABEL, type OrgRole } from "../perms";
import { bare, fmtTime } from "../util";
import { NewerNote, SAVED_FIRST, keepTyped, type NewerRow } from "../newer";
import type { SsoConfig, Webhook } from "../types";
import { Rows } from "../moves";

// ---------------------------------------------------------------- single sign-on (OIDC)

const SSO_WORDS: Record<keyof SsoDraft, string> = { enabled: "Use single sign-on", issuer: "Issuer URL", clientId: "Client ID", clientSecret: "Client secret", defaultRole: "Role for new people",
  authorizationEndpoint: "Authorization endpoint", tokenEndpoint: "Token endpoint", jitProvisioning: "Add people on first sign-in" };

export function SsoSection({ editable, onInUse }: { editable: boolean; onInUse?: (inUse: boolean) => void }) {
  const s = useSession();
  const org = bare(s.org.id);
  const res = useResource(() => api.sso(org), [org], false, ["policy"]);
  const cfg = res.data ?? null;
  const [d, setD] = useState<SsoDraft>(ssoDraft(cfg));
  const [show, setShow] = useState(false);
  const [busy, wrap] = useBusy();
  // Read again while somebody types: that stays, and what they did not touch follows.
  const from = useRef(d), typed = useRef(d), savedAt = useRef(cfg?.updatedAt);
  typed.current = d;
  const [theirs, setTheirs] = useState<NewerRow[]>([]);
  const start = (c: SsoConfig | null) => { from.current = ssoDraft(c); setD(from.current); setShow(false); setTheirs([]); };
  useEffect(() => {
    const was = from.current, now = ssoDraft(cfg);
    from.current = now;
    const { next, clash } = keepTyped(typed.current, was, now);
    setD(next);
    // The portal never says a secret, so what was saved meanwhile may hold a new one.
    const secret = !!typed.current.clientSecret && savedAt.current !== cfg?.updatedAt;
    savedAt.current = cfg?.updatedAt;
    if (clash.length || secret) setTheirs([...clash.map((k) => ({ label: SSO_WORDS[k], now: typeof now[k] === "boolean" ? now[k] ? "on" : "off" : String(now[k]) || "empty" })),
      ...(secret ? [{ label: SSO_WORDS.clientSecret, now: "it may be a new one" }] : [])]);
  }, [cfg]);
  // The Organisation page keeps this under Advanced, and opens that fold by itself once single sign-on is set up.
  const inUse = !!cfg && (cfg.enabled || !!cfg.issuer);
  useEffect(() => { onInUse?.(inUse); }, [inUse]);
  const set = <K extends keyof SsoDraft>(k: K, v: SsoDraft[K]) => setD((x) => ({ ...x, [k]: v }));
  const errors = ssoErrors(d, !!cfg?.clientSecretSet);
  const dirty = ssoDirty(d, cfg);
  const status = !cfg ? null : cfg.enabled ? <Pill kind="ok" dot>On</Pill> : cfg.issuer ? <Pill kind="neutral">Set up, off</Pill> : <Pill>Not configured</Pill>;

  const save = () => wrap(async () => {
    setShow(true);
    if (Object.keys(errors).length) return;
    await run({ done: d.enabled ? "Single sign-on is on" : "Single sign-on saved", fail: (e) => {
      if (!newerValues(e)) return undefined;
      // Read again, it goes by the effect above: what was typed stays, and what both changed is shown.
      void res.reload();
      return SAVED_FIRST;
    } }, async () => {
      const now = await api.putSso(org, ssoBody(d), { ...ssoBody(ssoDraft(cfg)), updatedAt: cfg?.updatedAt ?? null });
      // Before the page shows it: a secret that was sent does not stay in the box.
      start(now);
      res.set(now);
    });
  });

  if (res.data === undefined && !res.error) return <Section title="Sign in with your company account" sub="Single sign-on"><LoadingRows rows={2} /></Section>;
  if (res.data === null) {
    return (
      <Section title="Sign in with your company account" sub="Single sign-on" right={<Pill>Not available</Pill>}>
        <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>This portal signs people in with an email address and password. Single sign-on arrives with a newer portal version; ask your operator to update it.</div>
      </Section>
    );
  }
  if (res.error) return <Section title="Sign in with your company account" sub="Single sign-on"><ErrorState error={res.error} onRetry={res.reload} /></Section>;

  return (
    <Section title="Sign in with your company account" sub="Single sign-on" right={status}>
      <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>People sign in with your identity provider, such as Okta, Entra ID or Google Workspace.</div>
      {!editable && <Note icon="lock">Only owners and admins can change single sign-on.</Note>}
      <NewerNote rows={theirs} />
      {cfg?.redirectUri && (
        <KV keyWidth={130} rows={[["Redirect URL", <span style={{ display: "inline-flex", gap: "var(--sp-15)", alignItems: "center", minWidth: 0, flexWrap: "wrap" }}><span class="mono" style={{ fontSize: "var(--fs-sm)", minWidth: 0, overflowWrap: "anywhere" }}>{cfg.redirectUri}</span><CopyButton text={cfg.redirectUri} /></span>]]} />
      )}
      <div class="portal-formgrid">
        <Field label="Issuer URL" value={d.issuer} disabled={!editable} onInput={(v) => set("issuer", v)} placeholder="https://login.example.com" error={show ? errors.issuer : undefined} />
        <Field label="Client ID" mono value={d.clientId} disabled={!editable} onInput={(v) => set("clientId", v)} error={show ? errors.clientId : undefined} />
        <Field label="Client secret" type="password" value={d.clientSecret} disabled={!editable} onInput={(v) => set("clientSecret", v)}
          placeholder={cfg?.clientSecretSet ? "Saved. Type to replace it." : ""} hint={cfg?.clientSecretSet ? "Stored encrypted on the portal and never shown again." : undefined} error={show ? errors.clientSecret : undefined} />
        <Select label="Role for new people" value={d.defaultRole} disabled={!editable} onChange={(v) => set("defaultRole", v)}
          options={SSO_ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r as OrgRole] }))} hint="Used when someone signs in for the first time." />
      </div>
      <Fold id="org-sso-endpoints" title="More sign-in options" sub="Only if your provider does not publish its endpoints"
        autoOpen={!!d.authorizationEndpoint || !!d.tokenEndpoint || (show && !!(errors.authorizationEndpoint || errors.tokenEndpoint))}>
        <div class="portal-formgrid">
          <Field label="Authorization endpoint" value={d.authorizationEndpoint} disabled={!editable} onInput={(v) => set("authorizationEndpoint", v)} placeholder="Read from the issuer" error={show ? errors.authorizationEndpoint : undefined} />
          <Field label="Token endpoint" value={d.tokenEndpoint} disabled={!editable} onInput={(v) => set("tokenEndpoint", v)} placeholder="Read from the issuer" error={show ? errors.tokenEndpoint : undefined} />
        </div>
      </Fold>
      <div>
        <SettingRow first title="Add people on first sign-in" sub="Anyone your identity provider lets in joins with the role above. Off: only people with an invitation." control={<Toggle on={d.jitProvisioning} disabled={!editable} onChange={(v) => set("jitProvisioning", v)} label="Add people on first sign-in" />} />
        <SettingRow title="Use single sign-on" sub="Members see Sign in with your organisation on the portal." control={<Toggle on={d.enabled} disabled={!editable} onChange={(v) => set("enabled", v)} label="Use single sign-on" />} />
      </div>
      {editable && (
        <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center", flexWrap: "wrap" }}>
          <Button disabled={busy || !dirty} onClick={save}>Save single sign-on</Button>
          {dirty && <Button kind="ghost" onClick={() => start(cfg)}>Discard changes</Button>}
          {cfg?.updatedAt ? <span class="muted" style={{ fontSize: "var(--fs-meta)" }}>Changed {agoInline(cfg.updatedAt)}</span> : null}
        </div>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------- SIEM audit webhooks

export function WebhooksSection({ editable, onInUse }: { editable: boolean; onInUse?: (inUse: boolean) => void }) {
  const s = useSession();
  const org = bare(s.org.id);
  const res = useResource(() => api.webhooks(org), [org], false, ["policy"]);
  const [adding, setAdding] = useState(false);
  const inUse = !!res.data && res.data.length > 0;
  useEffect(() => { onInUse?.(inUse); }, [inUse]);
  const [secret, setSecret] = useState<{ url: string; secret: string } | null>(null);
  const testInFlight = useRef(new Set<string>());
  const [testing, setTesting] = useState<ReadonlySet<string>>(new Set());
  // The webhook whose delivery log is open, and a counter that makes it read again after a test event.
  const [log, setLog] = useState<string | null>(null);
  const [logGen, setLogGen] = useState(0);
  // A late test reply must not take over a newer log selection (including Hide).
  const logIntent = useRef(0);

  const test = async (w: Webhook) => {
    if (testInFlight.current.has(w.id)) return;
    testInFlight.current.add(w.id);
    const intent = ++logIntent.current;
    setTesting(new Set(testInFlight.current));
    try {
      const words = testWebhookWords(await api.testWebhook(org, w.id));
      toast(words.text, words.tone);
      if (logIntent.current === intent) {
        setLog(w.id);
        setLogGen((n) => n + 1);
      }
      await res.reload();
    } catch (e) { toast((e as Error).message, "error"); } finally {
      testInFlight.current.delete(w.id);
      setTesting(new Set(testInFlight.current));
    }
  };
  const remove = async (w: Webhook) => {
    if (!(await confirmDialog({ title: "Stop sending audit events here?", body: `${w.url} stops receiving events straight away. Events already sent are not affected.`, confirmLabel: "Remove webhook" }))) return;
    await run({ done: "Webhook removed" }, () => api.deleteWebhook(org, w.id), res.reload);
  };

  if (res.data === null) {
    return (
      <Section title="Send activity to a security tool" sub="Sends the activity log to your security tool" right={<Pill>Not available</Pill>}>
        <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>This portal version cannot send activity as it happens. Download it from Activity instead, or ask the person who runs the server to update the portal.</div>
      </Section>
    );
  }
  return (
    <Section title="Send activity to a security tool" sub="Sends the activity log to your security tool" right={editable && res.data?.length ? <Button size="sm" icon="plus" onClick={() => setAdding(true)}>Add webhook</Button> : undefined}>
      <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Every entry in Activity is sent to your security tool as it happens, signed (JSON with HMAC-SHA256) and retried if it fails. Secret values are never included.</div>
      <Async res={res} rows={2} isEmpty={(d) => !d || d.length === 0}
        empty={<EmptyState icon="send" title="No webhooks" sub="Add your security tool's address to send it the activity log." action={editable ? <Button kind="primary" onClick={() => setAdding(true)}>Add webhook</Button> : undefined} />}>
        {(list) => (
          <Rows keys={(list ?? []).map((w) => w.id)} layout={log ?? ""} class="portal-list" aria-label="Audit webhooks">
            {(list ?? []).map((w) => (
              <li key={w.id} class="portal-row" style={{ flexWrap: "wrap" }}>
                <div style={{ flex: "1 1 220px", minWidth: 0 }}>
                  <div class="mono ell" style={{ fontSize: "var(--fs-sm)" }}>{w.url}</div>
                  <div class="muted ell" style={{ fontSize: "var(--fs-meta)" }}>
                    {w.description ? `${w.description} · ` : ""}{w.lastDeliveryAt ? `Last sent ${agoInline(w.lastDeliveryAt)}` : "Nothing sent yet"}{w.lastStatus ? ` · ${w.lastStatus}` : ""}
                  </div>
                </div>
                {w.failing && <Pill kind="danger" dot>Failing</Pill>}
                {editable && (
                  <span style={{ display: "inline-flex", gap: "var(--sp-1)" }}>
                    <Button size="sm" kind="ghost" expanded={log === w.id} onClick={() => { logIntent.current++; setLog(log === w.id ? null : w.id); }}>{log === w.id ? "Hide delivery log" : "Delivery log"}</Button>
                    <Button size="sm" disabled={testing.has(w.id)} onClick={() => void test(w)}>{testing.has(w.id) ? "Sending…" : "Send test event"}</Button>
                    <IconButton icon="trash" label={`Remove webhook ${w.url}`} onClick={() => void remove(w)} />
                  </span>
                )}
                {editable && log === w.id && <DeliveryLog org={org} webhook={w} gen={logGen} />}
              </li>
            ))}
          </Rows>
        )}
      </Async>
      {adding && <AddWebhook org={org} onClose={() => setAdding(false)} onAdded={async (url, sec) => { setAdding(false); if (sec) setSecret({ url, secret: sec }); await res.reload(); }} />}
      {secret && (
        <Dialog title="Save the signing secret" sub="It is shown once. Your security tool uses it to check each event came from this portal." width={480} onClose={() => setSecret(null)}
          footer={<><CopyButton text={secret.secret} label="Copy secret" /><Button kind="primary" onClick={() => setSecret(null)}>Done</Button></>}>
          <KV keyWidth={80} rows={[["Webhook", <span class="mono ell">{secret.url}</span>], ["Secret", <span class="mono" style={{ overflowWrap: "anywhere" }}>{secret.secret}</span>]]} />
        </Dialog>
      )}
    </Section>
  );
}

/** The newest deliveries of one webhook (PTL-40): when, which event, and what came of it. Reads the portal's own log. */
export function DeliveryLog({ org, webhook, gen }: { org: string; webhook: Webhook; gen: number }) {
  const res = useResource(() => api.webhookDeliveries(org, webhook.id), [org, webhook.id, gen]);
  if (res.data === null) {
    return <div class="muted" style={{ flexBasis: "100%", fontSize: "var(--fs-sm)" }}>This portal version keeps no delivery log. Last sent is the latest it reports.</div>;
  }
  return (
    <div style={{ flexBasis: "100%", minWidth: 0 }}>
      <Async res={res} rows={2} isEmpty={(d) => !d || d.length === 0}
        empty={<div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Nothing sent to this webhook yet. Send a test event to check it.</div>}>
        {(list) => (
          <FitTable at={480} label={`Deliveries to ${webhook.url}`} compact rows={list ?? []} columns={[
            { key: "when", title: "When", width: 130, render: (d) => fmtTime(d.deliveredAt ?? d.createdAt) },
            { key: "event", title: "Event", narrow: "bare", render: (d) => <span class="mono ell" style={{ fontSize: "var(--fs-sm)" }}>{deliveryEvent(d.event)}</span> },
            { key: "result", title: "Result", narrow: "bare", render: (d) => { const r = deliveryResult(d); return <span style={{ display: "inline-flex", gap: "var(--sp-15)", alignItems: "center", minWidth: 0 }}><Pill kind={r.tone}>{r.label}</Pill>{r.detail && <span class="muted ell" style={{ fontSize: "var(--fs-meta)" }} title={r.detail}>{r.detail}</span>}</span>; } },
          ]} />
        )}
      </Async>
    </div>
  );
}

function AddWebhook({ org, onClose, onAdded }: { org: string; onClose: () => void; onAdded: (url: string, secret?: string) => Promise<void> }) {
  const [url, setUrl] = useState("");
  const [description, setDescription] = useState("");
  const [show, setShow] = useState(false);
  const [busy, wrap] = useBusy();
  const err = webhookUrlError(url);
  const add = () => wrap(async () => {
    setShow(true);
    if (err) return;
    try {
      const r = await api.createWebhook(org, { url: url.trim(), ...(description.trim() ? { description: description.trim() } : {}) });
      toast("Webhook added");
      await onAdded(url.trim(), r.secret);
    } catch (e) { toast((e as Error).message, "error"); }
  });
  return (
    <Dialog title="Add an audit webhook" width={480} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={busy} onClick={add}>Add webhook</Button></>}>
      <Field label="Collector URL" value={url} autoFocus onInput={setUrl} onEnter={add} placeholder="https://siem.example.com/collect/mini" error={show ? err ?? undefined : undefined} />
      <Field label="Description" value={description} onInput={setDescription} placeholder="Optional, for example Splunk production" />
      <div class="hint">Events start with the next audit row.</div>
    </Dialog>
  );
}

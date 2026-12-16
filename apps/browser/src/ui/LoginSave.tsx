// Offer to save a login (everyday basics): the chip beside the address after a sign-in form is sent (loginSave.ts), and the question
// it opens. Nothing reaches Vault until the person presses Save: then Vault's `vault.login.save.v1` runs, Mini asks before Vault
// changes, and Vault answers whether it made a new login, changed a password or already had it. The password is never drawn here.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Chip } from "@mini/kit";
import { NEVER_ROW, SAVE_OFFER_NOTE, SAVE_WAITING, neverToast, saveOfferLabel, saveOfferQuestion, saveOfferTitle, savedToast, type SaveOffer } from "../core/loginSave";
import { acceptSave, declineSave, neverSave, neverSites, offerSaveAgain } from "../loginSave";
import { mini } from "../mini";
import { Popup } from "./common";

export function LoginSaveChip({ offer, active, onOpen }: { offer: SaveOffer; active: boolean; onOpen(el: Element): void }) {
  return (
    <Chip class="login-save-chip" icon="key" pressed={active} haspopup="dialog" label={saveOfferTitle(offer)} title={saveOfferTitle(offer)}
      onClick={(e) => onOpen(e.currentTarget as Element)}>{saveOfferLabel(offer.kind)}</Chip>
  );
}

type LoginSaveProps = { offer: SaveOffer; x: number; y: number; onClose(): void };

export function LoginSavePanel(props: LoginSaveProps) {
  return <LoginSaveQuestion key={JSON.stringify([props.offer.tabId, props.offer.host, props.offer.username, props.offer.kind])} {...props} />;
}

function LoginSaveQuestion({ offer, x, y, onClose }: LoginSaveProps) {
  const [msg, setMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const active = useRef(true);
  useLayoutEffect(() => () => { active.current = false; }, []);
  const first = useRef<HTMLDivElement>(null);
  useEffect(() => { first.current?.querySelector<HTMLElement>("button")?.focus(); }, []);
  const close = () => {
    if (!active.current) return;
    active.current = false;
    onClose();
  };
  const save = async () => {
    if (!active.current || pending.current) return;
    pending.current = true;
    setSaving(true);
    setMsg(null);
    try {
      const status = await acceptSave();
      if (!active.current) return;
      if (status) void mini.ui.toast(savedToast(status));
      close();
    } catch (e) {
      if (active.current) setMsg(e instanceof Error && e.message ? e.message : "Couldn't save the login to Vault.");
    } finally {
      pending.current = false;
      if (active.current) setSaving(false);
    }
  };
  const notNow = () => { if (active.current && !pending.current) { declineSave(); close(); } };
  const never = async () => {
    if (!active.current || pending.current) return;
    const host = await neverSave();
    if (host) void mini.ui.toast(neverToast(host));
    close();
  };
  return (
    <Popup label={saveOfferLabel(offer.kind)} x={x} y={y} width={320} onClose={close}>
      <div class="login-save-q">{saveOfferQuestion(offer)}</div>
      <div class="muted login-offer-note">{SAVE_OFFER_NOTE}</div>
      {/* Mini asks the person before Vault changes, and that can take a while: say so while it is pending. */}
      <div role="status" aria-live="polite">{saving && <div class="muted login-offer-note">{SAVE_WAITING}</div>}</div>
      {msg && <div class="login-offer-note login-offer-error" role="alert">{msg}</div>}
      <div class="login-save-acts" ref={first}>
        <Button size="sm" kind="primary" disabled={saving} onClick={() => void save()}>{saveOfferLabel(offer.kind)}</Button>
        <Button size="sm" kind="ghost" disabled={saving} onClick={notNow}>Not now</Button>
        <Button size="sm" kind="ghost" disabled={saving} onClick={() => void never()}>Never for this site</Button>
      </div>
    </Popup>
  );
}

/** Site information: the way back from "Never for this site". Drawn only for a site on that list. */
export function LoginSaveNeverRow({ host }: { host: string }) {
  if (!host || !neverSites.value.includes(host)) return null;
  return (
    <div class="login-save-never">
      <span class="muted">{NEVER_ROW}</span>
      <Button size="sm" kind="ghost" label={`Offer to save logins for ${host} again`} onClick={() => void offerSaveAgain(host)}>Offer again</Button>
    </div>
  );
}

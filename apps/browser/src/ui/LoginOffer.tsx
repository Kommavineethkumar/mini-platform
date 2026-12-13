// Flow BRW-31, autofill a login from the Vault: the offer beside the address while a sign-in field has focus (loginOffer.ts), and the
// list it opens. The list asks the Vault for this site's saved logins only when it opens (the Vault asks the person per use), and a
// pick fills the page through the Vault (`vault.fill`): the login goes into the page, never into the Browser or to the model.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Chip, MenuItem } from "@mini/kit";
import type { MiniApiError } from "@mini/sdk";
import { LOGIN_FILLED, LOGIN_OFFER_LABEL, loginOfferTitle, type LoginOffer } from "../core/loginOffer";
import { dismissLoginOffer, holdLoginOffer } from "../loginOffer";
import { signedInThrough } from "../signIns";
import { mini } from "../mini";
import { pages } from "../pages";
import { Popup } from "./common";

export function LoginOfferChip({ offer, active, onOpen }: { offer: LoginOffer; active: boolean; onOpen(el: Element): void }) {
  return (
    <Chip class="login-chip" icon="key" pressed={active} haspopup="dialog" label={loginOfferTitle(offer.host)} title={loginOfferTitle(offer.host)}
      onClick={(e) => onOpen(e.currentTarget as Element)}>{LOGIN_OFFER_LABEL}</Chip>
  );
}

type Login = { id: string; title: string; username?: string };

type LoginOfferProps = { offer: LoginOffer; x: number; y: number; onClose(): void };

export function LoginOfferPanel(props: LoginOfferProps) {
  return <LoginOfferReview key={JSON.stringify([props.offer.tabId, props.offer.url])} {...props} />;
}

function LoginOfferReview({ offer, x, y, onClose }: LoginOfferProps) {
  const [logins, setLogins] = useState<Login[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const pending = useRef(false);
  const active = useRef(true);
  useLayoutEffect(() => () => { active.current = false; }, []);
  const [filling, setFilling] = useState(false);
  // The list covers the page; keep the offer as it was until the list closes.
  useEffect(() => holdLoginOffer(), []);
  useEffect(() => {
    let live = true;
    mini.vault.list({ site: offer.host }).then((arr) => {
      if (live) setLogins(arr.map((i) => ({ id: String(i.id), title: String(i.title ?? i.name ?? offer.host), username: i.username ? String(i.username) : undefined })));
    }).catch((e: MiniApiError) => {
      if (!live) return;
      setLogins([]);
      setMsg(e.code === "capability_not_granted" ? "The Browser may not use your Vault. Allow it in Settings, Apps, Browser." : e.message);
    });
    return () => { live = false; };
  }, [offer.host]);
  const close = () => {
    if (!active.current) return;
    active.current = false;
    onClose();
  };
  const fill = async (id: string) => {
    if (!active.current || pending.current) return;
    const wv = pages.peek()[offer.tabId]?.wvId;
    if (!wv) { setMsg("This page closed before it could be filled."); return; }
    pending.current = true;
    setFilling(true);
    setMsg(null);
    try {
      await mini.vault.fill({ webviewId: wv, itemId: id });
      signedInThrough(offer.tabId, offer.host);
      if (active.current) { mini.ui.toast(LOGIN_FILLED); close(); }
    } catch (e) {
      if (active.current) setMsg((e as Error).message);
    } finally {
      pending.current = false;
      if (active.current) setFilling(false);
    }
  };
  const notNow = () => { if (active.current) { close(); dismissLoginOffer(); } };
  return (
    <Popup label="Saved logins" x={x} y={y} width={300} onClose={close}>
      <div class="sec-title">Saved logins for {offer.host}</div>
      {logins === null && <div class="muted login-offer-note">Looking in Vault…</div>}
      {logins?.length === 0 && !msg && <div class="muted login-offer-note">No saved login for {offer.host}.</div>}
      {logins?.map((l) => <MenuItem key={l.id} icon="key" sub={l.username} disabled={filling} onClick={() => void fill(l.id)}>{l.title}</MenuItem>)}
      {msg && <div class="login-offer-note login-offer-error" role="alert">{msg}</div>}
      <div class="login-offer-acts">
        <span class="muted">The page gets the login. The Browser and the model never see it.</span>
        <Button size="sm" kind="ghost" onClick={notNow}>Not now</Button>
      </div>
    </Popup>
  );
}

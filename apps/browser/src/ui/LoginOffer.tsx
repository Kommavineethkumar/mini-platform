// Flow BRW-31, autofill a login from the Vault: the offer beside the address while a sign-in field has focus (loginOffer.ts), and the
// list it opens. The list asks the Vault for this site's saved logins only when it opens (the Vault asks the person per use), and a
// pick fills the page through the Vault (`vault.fill`): the login goes into the page, never into the Browser or to the model.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Chip, MenuItem } from "@mini/kit";
import { LOGIN_FILLED, LOGIN_OFFER_LABEL, loginOfferTitle, VAULT_LOOKING, VAULT_WAITING, vaultGlance, vaultRefusal, type LoginOffer } from "../core/loginOffer";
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
// A list nobody approved in time (`request_expired`) can be asked again; a declined or refused one is not offered again here.
const listAccessErrors = new Set(["capability_not_granted", "capability_not_declared", "denied_by_rule", "request_denied", "forbidden", "unauthenticated", "unsupported_role"]);

type LoginOfferProps = { offer: LoginOffer; x: number; y: number; onClose(): void };

export function LoginOfferPanel(props: LoginOfferProps) {
  return <LoginOfferReview key={JSON.stringify([props.offer.tabId, props.offer.url])} {...props} />;
}

function LoginOfferReview({ offer, x, y, onClose }: LoginOfferProps) {
  const [logins, setLogins] = useState<Login[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [retryList, setRetryList] = useState(false);
  const reading = useRef(false);
  const pending = useRef(false);
  const active = useRef(true);
  useLayoutEffect(() => () => { active.current = false; }, []);
  const [filling, setFilling] = useState(false);
  // The list covers the page; keep the offer as it was until the list closes.
  useEffect(() => holdLoginOffer(), []);
  const readLogins = async () => {
    if (!active.current || reading.current) return;
    reading.current = true;
    setLogins(null);
    setMsg(null);
    setRetryList(false);
    try {
      const glance = await vaultGlance(mini.vault);
      if (glance !== "listable") {
        if (!active.current) return;
        setLogins([]);
        if (glance === "locked") setMsg("Vault is locked. Unlock it in Vault to use a saved login.");
        return;
      }
      const arr = await mini.vault.list({ site: offer.host });
      if (active.current) setLogins(arr.map((i) => ({ id: String(i.id), title: String(i.title ?? i.name ?? offer.host), username: i.username ? String(i.username) : undefined })));
    } catch (e) {
      if (!active.current) return;
      const code = e instanceof Error && "code" in e && typeof e.code === "string" ? e.code : "";
      setLogins([]);
      setMsg(code === "capability_not_granted" ? "The Browser may not use your Vault. Allow it in Library › Installed › Browser."
        : vaultRefusal(e, "list") ?? (e instanceof Error && e.message ? e.message : "Couldn't load saved logins from Vault."));
      setRetryList(!listAccessErrors.has(code));
    } finally { reading.current = false; }
  };
  useEffect(() => { void readLogins(); }, [offer.host]);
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
      if (active.current) setMsg(vaultRefusal(e, "fill") ?? ((e as Error)?.message || "Couldn't fill the login."));
    } finally {
      pending.current = false;
      if (active.current) setFilling(false);
    }
  };
  const notNow = () => { if (active.current) { close(); dismissLoginOffer(); } };
  return (
    <Popup label="Saved logins" x={x} y={y} width={300} onClose={close}>
      <div class="sec-title">Saved logins for {offer.host}</div>
      {/* Vault asks the person before each list and fill, and that can take a while: say so, politely, while either is pending. */}
      <div role="status" aria-live="polite">
        {(logins === null || filling) && <div class="muted login-offer-note">{filling ? VAULT_WAITING : VAULT_LOOKING}</div>}
      </div>
      {logins?.length === 0 && !msg && <div class="muted login-offer-note">No saved login for {offer.host}.</div>}
      {logins?.map((l) => <MenuItem key={l.id} icon="key" sub={l.username} disabled={filling} onClick={() => void fill(l.id)}>{l.title}</MenuItem>)}
      {msg && <div class="login-offer-note login-offer-error" role="alert">{msg}</div>}
      {retryList && <div class="login-offer-retry"><Button size="sm" onClick={() => void readLogins()}>Retry saved logins</Button></div>}
      <div class="login-offer-acts">
        <span class="muted">The page gets the login. The Browser and the model never see it.</span>
        <Button size="sm" kind="ghost" onClick={notNow}>Not now</Button>
      </div>
    </Popup>
  );
}

// Look again (Labs): "Forget what Mini saw" on the History page. Shown only with the switch on; deletes every page-text snapshot
// after a confirmation that it can't be undone. Below it, the sites the person chose never to keep ("Never keep this site" in the
// change panel), each with a way to take it off the list. Forgetting does not empty that list: it is a choice, not what Mini saw.
// Then the sites the person signed in to, through Mini (a Vault login filled, the sign-in dialog answered) or on the page's own
// form (core/lookAgainPageSignIn.ts), which are not kept either (core/lookAgainSignedIn.ts), each with a way to keep it again.
// Forgetting leaves that list too: it keeps pages out.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Chip } from "@mini/kit";
import { mini } from "../mini";
import { keepSignedInSiteAgain, keepSiteAgain, loadNeverList, lookAgainOn, ownNeverHosts, signedInSites, snapshots } from "../lookAgain";

export function LookAgainForget() {
  const on = lookAgainOn.value;
  const [count, setCount] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<symbol>();
  const activeReview = useRef<{ id: symbol; workspace: string | undefined; account: string | undefined }>();
  const mounted = useRef(false);
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<"" | "done" | "problem">("");
  const [round, setRound] = useState(0);
  const siteWrites = useRef(new Set<string>());
  const [pendingSites, setPendingSites] = useState<ReadonlySet<string>>(() => new Set());
  const [failedSite, setFailedSite] = useState<string>();
  useLayoutEffect(() => {
    mounted.current = true;
    const unsubscribe = mini.on?.("context", () => {
      activeReview.current = undefined;
      setConfirm(undefined);
      setCount(null);
      setNote("");
      setRound(r => r + 1);
    });
    return () => { mounted.current = false; activeReview.current = undefined; unsubscribe?.(); };
  }, []);
  useEffect(() => {
    if (!on) { activeReview.current = undefined; setConfirm(undefined); setFailedSite(undefined); return; }
    let live = true;
    snapshots().count().then((n) => { if (live) setCount(n); }, () => { if (live) setCount(null); });
    void loadNeverList();
    return () => { live = false; };
  }, [on, round]);
  if (!on) return null;
  const never = ownNeverHosts.value;
  const signedIn = signedInSites.value;

  const pages = count === null ? "the pages you visit" : `${count.toLocaleString()} ${count === 1 ? "page" : "pages"}`;
  const forget = async (review: symbol) => {
    const reviewed = activeReview.current;
    if (!mounted.current || reviewed?.id !== review || inFlight.current || !lookAgainOn.peek()) return;
    const current = () => mounted.current && mini.context?.workspace === reviewed.workspace && mini.context?.account === reviewed.account;
    activeReview.current = undefined;
    if (!current()) { setConfirm(undefined); setRound(r => r + 1); return; }
    inFlight.current = true;
    setBusy(true);
    try { await snapshots().forgetAll(reviewed.workspace); if (current()) setNote("done"); }
    catch { if (current()) setNote("problem"); }
    finally {
      inFlight.current = false;
      if (mounted.current) {
        setBusy(false); setConfirm(undefined);
        if (current()) setRound(r => r + 1);
      }
    }
  };
  const allowSite = async (host: string) => {
    if (!lookAgainOn.peek() || !ownNeverHosts.peek().includes(host) || siteWrites.current.has(host)) return;
    siteWrites.current.add(host);
    setPendingSites(new Set(siteWrites.current));
    setFailedSite(previous => previous === host ? undefined : previous);
    try { await keepSiteAgain(host); }
    catch { if (lookAgainOn.peek()) setFailedSite(host); }
    finally {
      siteWrites.current.delete(host);
      setPendingSites(new Set(siteWrites.current));
    }
  };
  return (
    <section aria-label="What changed on a page" style={{ display: "flex", gap: "var(--sp-25)", alignItems: "center", flexWrap: "wrap" }}>
      <span class="muted" style={{ flex: 1, minWidth: 220 }}>To show what changed, Mini keeps the text of {pages} on this device for up to 30 days, never from private tabs, mail, banking, health or sign-in pages, sites you signed in to, or sites you chose not to keep.</span>
      {confirm
        ? <span style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-15)", alignItems: "center" }}>
            <span class="muted">Forget the text of {pages}? This can’t be undone.</span>
            <Button size="sm" kind="danger" disabled={busy} onClick={() => void forget(confirm)}>Forget</Button>
            <Button size="sm" disabled={busy} onClick={() => { if (activeReview.current?.id === confirm) { activeReview.current = undefined; setConfirm(undefined); } }}>Cancel</Button>
          </span>
        : <Button size="sm" icon="trash" disabled={busy || count === 0} onClick={() => {
          if (inFlight.current || activeReview.current || !lookAgainOn.peek()) return;
          const id = Symbol();
          activeReview.current = { id, workspace:mini.context?.workspace, account:mini.context?.account };
          setNote(""); setConfirm(id);
        }}>Forget what Mini saw</Button>}
      {note === "done" && <p role="status" style={{ flexBasis: "100%", margin: 0 }}>Mini forgot the text of the pages it saw.</p>}
      {note === "problem" && <p role="alert" style={{ flexBasis: "100%", margin: 0 }}>Browser couldn’t confirm that everything was forgotten. Try again.</p>}
      {failedSite && never.includes(failedSite) && <p role="alert" style={{ flexBasis: "100%", margin: 0 }}>
        Browser couldn’t confirm the change for {failedSite}. Try again using its site button.
      </p>}
      {never.length > 0 && (
        <div class="la-never-list" role="group" aria-label="Sites Mini never keeps">
          <span class="muted">Never kept:</span>
          {never.map((host) => <Chip key={host} size="sm" removeLabel={`Keep pages from ${host} again`} disabled={pendingSites.has(host)} onRemove={() => void allowSite(host)}>{host}</Chip>)}
        </div>
      )}
      {signedIn.length > 0 && (
        <fieldset class="la-never-list" aria-label="Sites you signed in to, not kept" style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
          <span class="muted">Signed in, not kept:</span>
          {signedIn.map(({ host, by }) => <Chip key={host} size="sm" title={by === "page"
            ? `You signed in on ${host}'s own sign-in form. Mini keeps only the site's name, never the login.`
            : `You signed in to ${host} with a saved login or the sign-in dialog. Mini keeps only the site's name, never the login.`}
            removeLabel={`Keep pages from ${host} again, although you signed in`} onRemove={() => void keepSignedInSiteAgain(host).catch(() => {})}>{host}</Chip>)}
        </fieldset>
      )}
    </section>
  );
}

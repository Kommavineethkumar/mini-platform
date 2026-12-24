// Shown when the portal no longer knows this sign-in. The person needs a next step, not only a message.
import { useState } from "preact/hooks";
import { Button, Tile } from "@mini/kit";
import { mini } from "./host";

/** Asks the shell to open Settings › Accounts. Returns false when the host refused or is not ready. */
export function openAccountsSettings(open: (o: { app: string; view: string; params: { section: string } }) => void = (o) => mini.ui.openView(o)): boolean {
  try { open({ app: "core", view: "settings", params: { section: "accounts" } }); return true; } catch { return false; }
}

export function SessionEnded({ onRetry, open }: { onRetry: () => void; open?: Parameters<typeof openAccountsSettings>[0] }) {
  const [failed, setFailed] = useState(false);
  return (
    <div role="alert" style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center", padding: "var(--sp-6)" }}>
      <div style={{ maxWidth: 460, display: "flex", flexDirection: "column", gap: "var(--sp-4)" }}>
        <Tile icon="lock" size={44} radius={12} />
        <div>
          <h1 style={{ margin: 0, fontSize: "var(--fs-head)", fontWeight: 650 }}>Your sign-in has ended</h1>
          <p class="muted" style={{ fontSize: "var(--pt-fs-body)", margin: "var(--sp-2) 0 0" }}>The portal no longer recognises this session. Sign in again in Settings › Accounts, then come back and choose Try again. You will return to the page you were on.</p>
        </div>
        <div style={{ display: "flex", gap: "var(--sp-2)", flexWrap: "wrap" }}>
          <Button kind="primary" size="lg" onClick={() => setFailed(!openAccountsSettings(open))}>Open Settings › Accounts</Button>
          <Button size="lg" onClick={onRetry}>Try again</Button>
        </div>
        {failed && <div style={{ fontSize: "var(--pt-fs-sm)" }}>Settings did not open. Choose the account menu in the sidebar, then Settings, then Accounts.</div>}
      </div>
    </div>
  );
}

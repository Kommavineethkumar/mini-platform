import { useEffect, useState } from "preact/hooks";
import { Dot } from "@mini/kit";
import type { Context } from "@mini/sdk";
import * as api from "./portal";
import { mini } from "./host";
import { seesAdminGroup } from "./perms";
import { approvalsText, pendingCount } from "./session";
import { bare, isLocalContext } from "./util";
import { createCoalescer, scopesOf, type HostPortalEvent } from "./live";

/**
 * The topbar island: pending approvals for admins, the org name for everyone else. Refreshes on live org events that
 * can change the count (catalog, members, the org tree), every 60 s while visible (agent requests are not in the feed),
 * and on focus. While hidden it keeps no timer.
 */
export function IslandView() {
  const [ctx, setCtx] = useState<Context>(mini.context);
  useEffect(() => mini.on("context", (c) => setCtx(c)), []);
  const [text, setText] = useState("Portal");
  const [n, setN] = useState(0);
  useEffect(() => {
    if (isLocalContext(ctx) || !ctx.account) { setText("Portal"); setN(0); return; }
    let live = true;
    let visible = document.visibilityState !== "hidden";
    api.setAccount(ctx.account);
    let orgKey = bare(ctx.org);
    const load = async () => {
      try {
        const me = await api.me();
        const org = me.orgs.find((o) => bare(o.id) === bare(ctx.org)) ?? me.orgs[0];
        if (!org || !live) return;
        orgKey = bare(org.id);
        if (!seesAdminGroup(String(org.role))) { setText(org.name); setN(0); return; }
        const c = await pendingCount(bare(org.id));
        const total = c.agent + c.listings;
        if (!live) return;
        setN(total);
        setText(total > 0 ? approvalsText(total) : `${org.name} portal`);
        if (total > 0) mini.ui.island("admin", approvalsText(total)); else mini.ui.island("idle", "");
      } catch { /* the island stays as it was */ }
    };
    void load();
    let t: ReturnType<typeof setInterval> | null = null;
    const setVisible = (v: boolean) => {
      visible = v;
      if (v && !t) t = setInterval(() => void load(), 60_000);
      if (!v && t) { clearInterval(t); t = null; }
    };
    setVisible(visible);
    const co = createCoalescer(() => void load(), 600);
    const onFocus = () => { setVisible(true); co.setVisible(true); void load(); };
    window.addEventListener("focus", onFocus);
    const offs: (() => void)[] = [mini.on("visibility", (v) => { setVisible(v); co.setVisible(v); if (v) void load(); })];
    const onEvent = (e: HostPortalEvent) => {
      const sc = orgKey ? scopesOf(e, ctx.account!, orgKey) : null;
      if (sc && sc.some((x) => x === "catalog" || x === "members" || x === "tree")) co.add(sc);
    };
    for (const type of ["portal.invalidate", "portal.resync"]) {
      try { offs.push(mini.on(type, (e) => onEvent({ ...(e as object), type }))); } catch { /* no host event stream: the timer covers it */ }
    }
    return () => { live = false; if (t) clearInterval(t); co.dispose(); window.removeEventListener("focus", onFocus); offs.forEach((f) => f()); };
  }, [ctx.account, ctx.org]);
  return (
    <button type="button" onClick={() => mini.ui.openView({ view: "main", params: { section: n > 0 ? "approvals" : "home" } })} aria-label={text}
      style={{ display: "flex", alignItems: "center", gap: 8, height: "100%", width: "100%", border: 0, background: "transparent", fontSize: 12.5, fontWeight: 600, padding: "0 10px" }}>
      {n > 0 && <Dot color="var(--agent)" />}{text}
    </button>
  );
}

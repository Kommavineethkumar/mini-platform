import { useEffect, useState } from "preact/hooks";
import { Dot } from "@mini/kit";
import type { Context } from "@mini/sdk";
import * as api from "./portal";
import { mini } from "./host";
import { seesAdminGroup } from "./perms";
import { approvalsText } from "./session";
import { readWaiting, waitingTotal } from "./waitingApprovals";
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
    api.setAccount(ctx.account);
    let orgKey = bare(ctx.org);
    let turn = 0;
    const load = async () => {
      const mine = ++turn;
      // Every reading is made to hear what is new: an answer still held from the one before would say the same again.
      api.clearPortalGetCache(ctx.account);
      try {
        const me = await api.me();
        const org = me.orgs.find((o) => bare(o.id) === bare(ctx.org)) ?? me.orgs[0];
        if (!org || !live || mine !== turn) return;
        orgKey = bare(org.id);
        if (!seesAdminGroup(String(org.role))) { setText(org.name); setN(0); return; }
        const total = waitingTotal(await readWaiting(bare(org.id), ctx.account ?? "", String(org.role)));
        if (!live || mine !== turn) return;
        setN(total);
        setText(total > 0 ? approvalsText(total) : `${org.name} portal`);
        if (total > 0) mini.ui.island("admin", approvalsText(total)); else mini.ui.island("idle", "");
      } catch { /* the island stays as it was */ }
    };
    void load();
    // Polls only while the shell shows this frame and the document is visible; becoming active again reads once at once.
    const stopPoll = mini.activeInterval(() => void load(), 60_000, { resume: "always" });
    const co = createCoalescer(() => void load(), 600);
    const offActive = mini.onActive((active) => co.setVisible(active));
    const onFocus = () => { if (mini.visible) void load(); };
    window.addEventListener("focus", onFocus);
    const offs: (() => void)[] = [];
    const onEvent = (e: HostPortalEvent) => {
      const sc = orgKey ? scopesOf(e, ctx.account!, orgKey) : null;
      if (sc && sc.some((x) => x === "catalog" || x === "members" || x === "tree")) co.add(sc);
    };
    for (const type of ["portal.invalidate", "portal.resync"]) {
      try { offs.push(mini.on(type, (e) => onEvent({ ...(e as object), type }))); } catch { /* no host event stream: the timer covers it */ }
    }
    try { offs.push(mini.onResync?.(() => co.add(["members"])) ?? (() => {})); } catch { /* as above */ }
    return () => { live = false; stopPoll(); offActive(); co.dispose(); window.removeEventListener("focus", onFocus); offs.forEach((f) => f()); };
  }, [ctx.account, ctx.org]);
  return (
    <button type="button" onClick={() => mini.ui.openView({ view: "main", params: { section: n > 0 ? "approvals" : "home" } })} aria-label={text}
      style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)", height: "100%", width: "100%", border: 0, background: "transparent", fontSize: "var(--fs-sm)", fontWeight: "var(--fw-semibold)", padding: "0 var(--sp-25)" }}>
      {n > 0 && <Dot color="var(--agent)" />}{text}
    </button>
  );
}

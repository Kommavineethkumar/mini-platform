// Lazy layout-editor connector for SDK apps: normal mode loads ONLY the override stylesheet + ⌘⇧E/⌘⇧L key
// listener (~2 KB). The full interactive editor (`./layoutEdit`, `./layoutEditEditor`, `./layoutEditDiscover`, ~55 KB)
// is dynamically imported only when the user actually enters layout-edit mode (`layoutEdit.enter`).
import { overridesCss, sanitizeOverrides } from "@mini/types/layoutEdit";
import type { LayoutEditToApp, Overrides } from "@mini/types/layoutEdit";
import { STYLE_ID, makeSheet } from "./layoutEditCss";
import type { LayoutEditConnection, LayoutEditRuntime, LayoutEditRuntimeOptions, LayoutEditTransport } from "./layoutEdit";

const TO_APP_TYPES = [
  "layoutEdit.apply",
  "layoutEdit.enter",
  "layoutEdit.mode",
  "layoutEdit.scope",
  "layoutEdit.overrides",
  "layoutEdit.patch",
  "layoutEdit.select",
  "layoutEdit.exit",
] as const;

const isMacPlatform = (doc: Document) => {
  const nav = doc.defaultView?.navigator as (Navigator & { userAgentData?: { platform?: string } }) | undefined;
  const p = nav?.userAgentData?.platform || nav?.platform || nav?.userAgent || "";
  return /mac|iphone|ipad|ipod/i.test(p);
};

export function connectLayoutEditLazy(t: LayoutEditTransport, opts: Omit<LayoutEditRuntimeOptions, "send">): LayoutEditConnection {
  const { doc } = opts;
  const mac = opts.mac ?? isMacPlatform(doc);
  const trustedOnly = opts.trustedOnly === true;
  const sheet = makeSheet(doc, STYLE_ID);
  let base: Overrides = {};
  let css = "";
  let waitingForHead = false;
  let destroyed = false;
  let announced = false;
  let real: LayoutEditRuntime | null = null;
  let loading: Promise<void> | null = null;
  const pending: LayoutEditToApp[] = [];

  const flush = () => {
    if (destroyed || real) return;
    if (sheet.set(css) || waitingForHead) return;
    waitingForHead = true;
    doc.addEventListener("DOMContentLoaded", () => { waitingForHead = false; flush(); }, { once: true });
  };
  const writeCss = (next: string) => { if (next === css) return; css = next; flush(); };

  const onKey = (e: KeyboardEvent) => {
    if (destroyed || real || e.isComposing || e.defaultPrevented || (trustedOnly && !e.isTrusted)) return;
    const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    if (!mod || !e.shiftKey || e.altKey) return;
    const key = (e.key || "").toLowerCase();
    const combo = (key === "e" || e.code === "KeyE")
      ? "Mod+Shift+E"
      : (!trustedOnly && (key === "l" || e.code === "KeyL"))
        ? "Mod+Shift+L"
        : null;
    if (combo) {
      e.preventDefault();
      if (!e.repeat) t.post("layoutEdit.key", { combo });
    }
  };
  doc.addEventListener("keydown", onKey, true);

  const ensureLoaded = () => {
    if (real || loading || destroyed) return;
    loading = import("./layoutEdit").then(({ createLayoutEditRuntime }) => {
      if (destroyed) return;
      doc.removeEventListener("keydown", onKey, true);
      real = createLayoutEditRuntime({
        ...opts,
        send: ({ type, ...rest }) => t.post(type, rest as Record<string, unknown>),
      });
      if (Object.keys(base).length > 0) real.handle({ type: "layoutEdit.apply", overrides: base });
      for (const queued of pending.splice(0)) real.handle(queued);
    }).catch((err) => {
      loading = null;
      pending.length = 0;
      console.error("[mini] layout editor chunk failed to load", err);
    });
  };

  const handle = (msg: LayoutEditToApp) => {
    if (destroyed) return;
    if (real) { real.handle(msg); return; }
    if (loading) {
      if (msg.type === "layoutEdit.apply") base = sanitizeOverrides((msg as { overrides?: unknown }).overrides);
      pending.push(msg);
      return;
    }
    if (msg.type === "layoutEdit.apply") {
      base = sanitizeOverrides((msg as { overrides?: unknown }).overrides);
      writeCss(overridesCss(base, "html"));
      return;
    }
    if (msg.type === "layoutEdit.enter") {
      pending.push(msg);
      ensureLoaded();
    }
  };

  const offs = TO_APP_TYPES.map((type) => t.on(type, (m) => {
    const { mini: _p, id: _i, re: _r, ...rest } = m as Record<string, unknown>;
    const id = type === "layoutEdit.patch" || type === "layoutEdit.select" ? m.id : undefined;
    handle({ ...rest, ...(id !== undefined ? { id } : {}), type } as LayoutEditToApp);
  }));

  const runtime: LayoutEditRuntime = {
    handle,
    get editing() { return real?.editing ?? false; },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      pending.length = 0;
      doc.removeEventListener("keydown", onKey, true);
      if (real) { real.destroy(); real = null; }
      else { css = ""; sheet.remove(); }
    },
  };

  return {
    runtime,
    announce() { if (!announced) { announced = true; t.post("layoutEdit.ready", { supported: true }); } },
    dispose() { offs.forEach((off) => { off(); }); runtime.destroy(); },
  };
}

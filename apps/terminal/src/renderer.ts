// Renderer choice for one xterm instance: WebGL when the webview can do it, the DOM renderer otherwise, and back to
// DOM when the GL context is lost (GPU reset, too many contexts, sleep/wake). xterm 6 has no canvas renderer.
import type { Terminal } from "@xterm/xterm";
import type { RendererPref } from "./settings";

export type RendererKind = "webgl" | "dom";

export interface GlAddon {
  onContextLoss(cb: () => void): { dispose(): void };
  clearTextureAtlas(): void;
  dispose(): void;
}

export interface GlProbe {
  /** The webview can create a WebGL2 context. */
  webgl: boolean;
  /** ...but it is a software rasteriser (SwiftShader, llvmpipe, WARP): slower than the page renderer for a terminal. */
  software: boolean;
  /** The driver's own name when the webview reveals it. */
  name: string;
}

export interface RendererDeps {
  /** Can this webview create a WebGL2 context, and is it a real GPU? */
  probe(): GlProbe;
  /** Build the addon (the real one may load `@xterm/addon-webgl` asynchronously). */
  createAddon(): GlAddon | Promise<GlAddon>;
  /** Timer used for the single retry after a context loss. */
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
}

export interface RendererHandle {
  readonly kind: RendererKind;
  /** Why the DOM renderer is in use ("setting", "unsupported", "context-lost", "error"), or "" for WebGL. */
  readonly reason: string;
  /** Called whenever the renderer changes (initial attach excluded). */
  onChange(cb: (kind: RendererKind, reason: string) => void): void;
  /** Re-rasterise glyphs (after a font, size, theme or devicePixelRatio change). */
  refresh(): void;
  /** Switch preference at runtime (settings changed). */
  prefer(pref: RendererPref): void;
  /** Release the GL context while the terminal is hidden (browsers cap live contexts at about 16; there can be 32 sessions). */
  suspend(): void;
  /** Take the GL context again when the terminal is shown. */
  resume(): void;
  dispose(): void;
}

/** Names of GL drivers that rasterise on the CPU. */
const SOFTWARE_GL = /swiftshader|llvmpipe|softpipe|lavapipe|software|basic render driver|\bwarp\b/i;
export const isSoftwareGl = (name: string) => SOFTWARE_GL.test(name);

/**
 * Pure decision: which renderer should be tried for a preference on this webview? `auto` uses WebGL only on a real GPU:
 * software GL draws a Retina-sized canvas on the CPU and is several times slower than the page renderer. `webgl` forces it.
 */
export function chooseRenderer(pref: RendererPref, gl: GlProbe): { kind: RendererKind; reason: string } {
  if (pref === "dom") return { kind: "dom", reason: "setting" };
  if (!gl.webgl) return { kind: "dom", reason: "unsupported" };
  if (pref === "auto" && gl.software) return { kind: "dom", reason: "software-gl" };
  return { kind: "webgl", reason: "" };
}

export function probeGl(doc: Document = document): GlProbe {
  try {
    const gl = doc.createElement("canvas").getContext("webgl2") as WebGL2RenderingContext | null;
    if (!gl) return { webgl: false, software: false, name: "" };
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const name = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return { webgl: true, software: isSoftwareGl(name), name };
  } catch { return { webgl: false, software: false, name: "" }; }
}

/** Attach the best renderer to an opened terminal. `retries` bounds how often a lost context is rebuilt. */
export function attachRenderer(term: Terminal, pref: RendererPref, deps: RendererDeps, opts: { retries?: number; retryDelayMs?: number; suspended?: boolean } = {}): RendererHandle {
  const maxRetries = opts.retries ?? 2;
  const delay = opts.retryDelayMs ?? 1500;
  let kind: RendererKind = "dom", reason = "";
  let addon: GlAddon | null = null;
  let lossSub: { dispose(): void } | null = null;
  let retries = 0;
  let timer: unknown = null;
  let disposed = false;
  let currentPref = pref;
  let suspended = !!opts.suspended;
  let loadSeq = 0;
  const subs: ((k: RendererKind, r: string) => void)[] = [];
  const emit = () => subs.forEach((f) => f(kind, reason));

  const dropAddon = () => {
    loadSeq++;
    lossSub?.dispose(); lossSub = null;
    try { addon?.dispose(); } catch { /* the context may already be gone */ }
    addon = null;
  };
  const toDom = (why: string, notify: boolean) => {
    dropAddon();
    const changed = kind !== "dom" || reason !== why;
    kind = "dom"; reason = why;
    if (notify && changed) emit();
  };
  const mountAddon = (a: GlAddon, notify: boolean) => {
    try {
      term.loadAddon(a as never);
      addon = a;
      lossSub = a.onContextLoss(() => {
        // The addon is unusable after a loss: drop it (xterm falls back to the DOM renderer) and try once more later.
        toDom("context-lost", true);
        if (!disposed && !suspended && retries < maxRetries && currentPref !== "dom") {
          retries++;
          timer = deps.setTimeout(() => { timer = null; if (!disposed && !suspended && kind === "dom") { tryWebgl(true); } }, delay * retries);
        }
      });
      const was = kind;
      kind = "webgl"; reason = "";
      if (notify && was !== "webgl") emit();
    } catch {
      try { a.dispose(); } catch { /* ignore */ }
      toDom("error", notify);
    }
  };
  const tryWebgl = (notify: boolean) => {
    const pick = chooseRenderer(currentPref, deps.probe());
    if (pick.kind === "dom") { toDom(pick.reason, notify); return; }
    const seq = ++loadSeq;
    try {
      const created = deps.createAddon();
      if (created && typeof (created as Promise<GlAddon>).then === "function") {
        (created as Promise<GlAddon>).then(
          (a) => {
            if (disposed || suspended || seq !== loadSeq || currentPref === "dom") {
              try { a.dispose(); } catch { /* ignore */ }
              return;
            }
            mountAddon(a, true);
          },
          () => {
            if (!disposed && !suspended && seq === loadSeq) toDom("error", true);
          },
        );
        return;
      }
      mountAddon(created as GlAddon, notify);
    } catch {
      toDom("error", notify);
    }
  };
  if (suspended) { kind = "dom"; reason = "suspended"; } else tryWebgl(false);

  return {
    get kind() { return kind; },
    get reason() { return reason; },
    onChange(cb) { subs.push(cb); },
    refresh() { try { addon?.clearTextureAtlas(); } catch { /* ignore */ } },
    prefer(p) {
      if (p === currentPref) return;
      currentPref = p; retries = 0;
      if (timer) { deps.clearTimeout(timer); timer = null; }
      if (suspended) return; // resume() picks the new preference up
      if (p === "dom") toDom("setting", true);
      else if (kind === "dom") tryWebgl(true);
    },
    suspend() {
      if (suspended) return;
      suspended = true;
      if (timer) { deps.clearTimeout(timer); timer = null; }
      dropAddon();
      kind = "dom"; reason = "suspended";
    },
    resume() {
      if (!suspended) return;
      suspended = false;
      retries = 0;
      tryWebgl(false);
    },
    dispose() {
      disposed = true;
      if (timer) deps.clearTimeout(timer);
      dropAddon();
      subs.length = 0;
    },
  };
}

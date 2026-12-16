import type { VisualBlock } from "./visual";
import type { visualRuntime } from "./visualRuntime";

/** Self-contained runtime for packages produced without a local JavaScript toolchain. */
export function installedRuntime(
  blocks: VisualBlock[],
  mount: typeof visualRuntime,
  preact: {
    h: Parameters<typeof visualRuntime>[2];
    render: Parameters<typeof visualRuntime>[3];
  },
  hooks: { useState: Parameters<typeof visualRuntime>[4] },
) {
  let init: { hostUrl: string; token: string; context: unknown } | null = null;
  let resolveReady: () => void = () => {};
  const ready = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });
  const applyTheme = (dark: boolean) => {
    document.documentElement.classList.toggle("dark", dark);
    document.documentElement.style.colorScheme = dark ? "dark" : "light";
  };
  // Everything below is stringified into the page, so it cannot import: it mirrors the shell's wire shapes (sdk/js mini.ts, protocol.ts).
  const root = document.documentElement;
  const colour = (v: unknown) => {
    if (typeof v !== "string" || v.length > 32) return null;
    const s = v.trim().toLowerCase();
    if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/.test(s)) return s;
    const m = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.exec(s);
    // style-ok: rebuilds a colour the shell sent, after checking each channel; not a hard-coded value.
    return m?.slice(1).every((c) => Number(c) <= 255) ? `rgb(${m[1]}, ${m[2]}, ${m[3]})` : null;
  };
  const setAttr = (name: string, value: string | null) => {
    if (value === null) root.removeAttribute(name);
    else root.setAttribute(name, value);
  };
  let packProps: string[] = [];
  // A message may carry any of these; a field that is absent or invalid changes nothing, and null returns to the kit's own value.
  const applyLook = (m: Record<string, unknown>) => {
    const scale = m.textScale;
    if (scale === null || scale === 1) root.style.removeProperty("--text-scale");
    else if (typeof scale === "number" && Number.isFinite(scale) && scale >= 0.75 && scale <= 1.6)
      root.style.setProperty("--text-scale", String(Math.round(scale * 1000) / 1000));
    if (m.density === "compact" || m.density === null) setAttr("data-density", m.density);
    if (m.transparency === "reduced" || m.transparency === "full" || m.transparency === null)
      setAttr("data-transparency", m.transparency);
    if (m.contrast === "more" || m.contrast === null) setAttr("data-contrast", m.contrast);
    if (m.motion === "full" || m.motion === "reduced") root.setAttribute("data-motion", m.motion);
    else if (m.motion === "system") root.removeAttribute("data-motion");
    // Motion "Off" rides on "reduced"; the kit shortens every animation to 1ms for it.
    if (m.motion === "reduced" && m.off === true) root.setAttribute("data-motion-off", "");
    else if (m.motion !== undefined) root.removeAttribute("data-motion-off");
    if ("accent" in m) {
      const accentProps = ["--sys-accent", "--accent", "--focus-ring"];
      const c = colour(m.accent);
      if (m.accent === null) for (const p of [...accentProps, "--on-accent", "--accent-fill"]) root.style.removeProperty(p);
      else if (c) {
        for (const p of accentProps) root.style.setProperty(p, c);
        const on = colour(m.onAccent);
        if (on) {
          root.style.setProperty("--on-accent", on);
          root.style.setProperty("--accent-fill", c);
        } else {
          root.style.removeProperty("--on-accent");
          root.style.removeProperty("--accent-fill");
        }
      }
    }
    const tokens = "packTokens" in m ? m.packTokens : m.tokens;
    if (tokens === null || (tokens && typeof tokens === "object" && !Array.isArray(tokens))) {
      const next: string[] = [];
      for (const [k, v] of Object.entries(tokens ?? {})) {
        if (/^[a-z][a-z0-9-]{0,40}$/.test(k) && typeof v === "string" && v.length < 80 && /^[#a-zA-Z0-9(),.%\s/+-]+$/.test(v)) {
          root.style.setProperty(`--${k}`, v);
          next.push(`--${k}`);
        }
      }
      for (const p of packProps) if (!next.includes(p)) root.style.removeProperty(p);
      packProps = next;
    }
  };
  const hello = () => parent.postMessage({ mini: 1, type: "hello", bundle: 1 }, "*");
  const retry = setInterval(hello, 150);
  const timeout = setTimeout(() => {
    clearInterval(retry);
    resolveReady();
  }, 5000);
  addEventListener("message", (event) => {
    const data: unknown = event.data;
    if (
      event.source !== parent ||
      !data ||
      typeof data !== "object" ||
      !("mini" in data) ||
      data.mini !== 1 ||
      !("type" in data)
    )
      return;
    if (
      data.type === "init" &&
      "token" in data &&
      typeof data.token === "string" &&
      "hostUrl" in data &&
      typeof data.hostUrl === "string" &&
      /^https?:\/\//.test(data.hostUrl)
    ) {
      init = {
        hostUrl: data.hostUrl,
        token: data.token,
        context: "context" in data ? data.context : undefined,
      };
      applyTheme("theme" in data && data.theme === "dark");
      applyLook(data as Record<string, unknown>);
      if ("visible" in data && data.visible === false)
        document.documentElement.setAttribute("data-frame-hidden", "");
      clearInterval(retry);
      clearTimeout(timeout);
      resolveReady();
    }
    if (data.type === "theme")
      applyTheme("theme" in data && data.theme === "dark");
    if (["appearance", "motion", "accent", "contrast", "pack"].includes(data.type as string))
      applyLook(data as Record<string, unknown>);
    if (data.type === "visibility" && "visible" in data) {
      if (data.visible === false) document.documentElement.setAttribute("data-frame-hidden", "");
      else document.documentElement.removeAttribute("data-frame-hidden");
    }
    if (data.type === "token" && init && "token" in data && typeof data.token === "string" && data.token.length >= 8)
      init.token = data.token;
    if (data.type === "context" && init && "context" in data)
      init.context = data.context;
  });
  hello();
  const mini = {
    call: async (action: string, input: unknown) => {
      await ready;
      if (!init)
        throw Error("Open this app inside Mini to use its connected actions.");
      const response = await fetch(init.hostUrl + "/api/v1/actions/invoke", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${init.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          action,
          input,
          context: init.context,
          waitMs: 15000,
        }),
      });
      const data: unknown = await response.json();
      if (
        !response.ok ||
        !data ||
        typeof data !== "object" ||
        !("status" in data) ||
        data.status !== "ok"
      ) {
        if (
          data &&
          typeof data === "object" &&
          "error" in data &&
          data.error &&
          typeof data.error === "object" &&
          "message" in data.error
        )
          throw Error(String(data.error.message));
        throw Error("Waiting for approval in Mini.");
      }
      return "output" in data ? data.output : null;
    },
  };
  mount(blocks, mini, preact.h, preact.render, hooks.useState);
}

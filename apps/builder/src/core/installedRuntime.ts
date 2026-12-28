import type { PageBridge } from "@mini/sdk/team-records";
import type { MiniTeamGlobal } from "@mini/sdk/team-records.global";
import type { RecordStore } from "./app/records";
import type { OpenAnswer } from "./app/links";
import type { newsLine, NewsConfig } from "./app/news";
import type { tourWay, TourWayConfig } from "./app/tour";
import type { SendAnswer } from "./app/sends";
import type { AppHost } from "./app/runtime";
import type { Said } from "./app/say";
import type { CallHow } from "./app/saving";
import type { VisualBlock } from "./visual";
import type { visualRuntime } from "./visualRuntime";

// Runtimes for packages produced without a local JavaScript toolchain (package.ts). Every function here is serialised
// with `toString()` into the installed page, so none may reference anything outside its own body: what one needs from
// another comes in as an argument.

/** How an installed page talks to Mini once the shell's handshake has arrived. */
/** Who hears each kind of message from Mini. */
export type Heard = Record<string, ((m: Record<string, unknown>) => void)[]>;

export interface InstalledHost {
  /** An action (`/api/v1/actions/invoke`): the visual studio's connected blocks. */
  call(action: string, input: unknown): Promise<unknown>;
  /** A capability (`/api/v1/cap/{capability}/{op}`): what an html app's storage shim uses (build plan §1.8, E12). */
  cap(capability: string, op: string, args: Record<string, unknown>, how?: CallHow): Promise<unknown>;
  /** Tells what Mini says about this page: it closes it in a moment ("leaving"), or it can be reached, again or with a new token ("back"). */
  page(fn: (what: "leaving" | "back") => void): void;
  /** Moves one of this app's own daily triggers (`/api/v1/running/{app}/time`); null puts its own time back. */
  moveTime(app: string, trigger: string, at: string | null): Promise<unknown>;
  /** Calls `fn` with the keys of this app's storage that changed, by whom ever; null when some may have been missed. */
  watch(fn: (keys: string[] | null) => void): void;
  /**
   * Asks the shell to open a web address: the bridge's own `intent.send` with `open.url` (CONTRACT § 3.8), which every app
   * has. `choose: true` makes the shell show its dialog every time, so nothing opens without the person's press there.
   */
  open(url: string): Promise<OpenAnswer>;
  /**
   * Asks the shell to hand a task, a note or an event to the app the person picks (app/sends.ts): the same `intent.send`, and
   * always `choose: true`, so neither one app that takes it nor an "Always use this" from before adds anything unasked.
   */
  send(intent: string, data: Record<string, unknown>): Promise<SendAnswer>;
  /**
   * Asks the shell to open one thing in the app it lives in (app/shows.ts): the same `intent.send`, by the thing's id. Without `choose`,
   * since one of Mini's own apps only shows it, and with `arrive`, so it comes beside this app and not in its place. `to` is the one app
   * that has it: a record of another made app (app/sharedRecordLinks.ts).
   */
  show(intent: string, data: Record<string, unknown>, to?: string): Promise<OpenAnswer>;
  /** After the handshake (or its 5 s timeout): the origin of the Mini that sent it, or null outside Mini. */
  origin(): Promise<string | null>;
  /**
   * What shared records need (sdk/js/src/teamRecordsPage.ts), once the handshake has arrived; null outside Mini. Team room
   * paths of a workspace only, and only the messages about them: the token stays here, and the Portal checks the person.
   */
  bridge(): Promise<PageBridge | null>;
  /** Calls `fn` with the record Mini opened the view at (core/app/openRecord.ts): names from outside, for the page to check. */
  opens(fn: (at: { table: string; record: string }) => void): void;
  /** Opens the app at one of its records, as if Mini had. */
  openAt(at: { table: string; record: string }): void;
  /** Who hears each kind of message from Mini. The tour (core/app/tour.ts) adds itself. */
  heard: Heard;
  /** Answers what Mini asks this view to do for the app's own `-shared` actions. Asked before `fn` is there, it waits. */
  commands(fn: (name: string, args: unknown) => Promise<unknown>): void;
  /** Subscribes to live `shared.data` change/ended notifications from Mini via the shell's multiplexed event stream. */
  onSharedEvent(fn: (ev: { watchId?: string; changed?: boolean; ended?: boolean }) => void): () => void;
}

/**
 * Connects the page to the shell: the handshake, the theme, visibility and token updates. The token stays in this
 * closure. `fetch` is taken now, before any app code runs, so a later script cannot wrap it to read the token; and the
 * shell's messages are taken in the capture phase and stopped, so a listener the app adds later never sees them.
 */
export function installedHost(): InstalledHost {
  const send = fetch.bind(globalThis);
  const Socket = globalThis.WebSocket;
  const encode = globalThis.encodeURIComponent;
  let init: { hostUrl: string; token: string; context: unknown; app: unknown; collab: unknown; remindsDue: boolean } | null = null;
  let resolveAnswerer: (fn: (name: string, args: unknown) => Promise<unknown>) => void = () => {};
  const answerer = new Promise<(name: string, args: unknown) => Promise<unknown>>((resolve) => {
    resolveAnswerer = resolve;
  });
  // Mini's Share window opens the app with `shareRecords` (the time of that press) when the person chose to share its records too.
  // Only the question opens; an old press, as in a tab that Mini opens again, asks nothing.
  let sharePressed = 0;
  let onSharePressed: (() => void) | null = null;
  const pressed = (params: unknown) => {
    const at = params && typeof params === "object" && "shareRecords" in params ? params.shareRecords : 0;
    if (typeof at !== "number" || Math.abs(Date.now() - at) > 120_000) return;
    sharePressed = at;
    onSharePressed?.();
  };
  // Which record the view was opened at: from the launcher, a widget or a link. The newest one waits until the page asks.
  let openedAt: { table: string; record: string } | null = null;
  let onOpened: ((at: { table: string; record: string }) => void) | null = null;
  // Opened from the team's "What changed", which names a table's records and nothing more: the line says what is new in them.
  // An old press is forgotten after the page had its time to open.
  let newsPressed = 0;
  let onNewsPressed: (() => void) | null = null;
  // Opened at one shared record: a teammate handed it over, or it is on the team's shelf. The line above the app brings it up, since
  // the person may still be using records of their own.
  let sent: { table: string; record: string } | null = null;
  let onSent: ((at: { table: string; record: string }) => void) | null = null;
  const opened = (params: unknown) => {
    const item = params && typeof params === "object" && "sharedItem" in params ? params.sharedItem : null;
    if (typeof item === "string" && /^records(?::|$)/.test(item)) {
      newsPressed = Date.now();
      onNewsPressed?.();
      return;
    }
    const one = typeof item === "string" ? /^record:([^:]{1,64}):(.{1,110})$/.exec(item) : null;
    if (one) {
      sent = { table: one[1] ?? "", record: one[2] ?? "" };
      if (onSent) onSent(sent);
      return;
    }
    // Another app opens one record of this one (CONTRACT § 3.8 `show.record`): by its set, which the page knows as a table.
    const told = params && typeof params === "object" ? (params as { intent?: unknown; data?: unknown }) : {};
    const asked = told.intent === "show.record" && told.data && typeof told.data === "object" ? (told.data as { set?: unknown; id?: unknown }) : null;
    const p = asked ? { table: asked.set, record: asked.id } : params && typeof params === "object" ? (params as { table?: unknown; record?: unknown }) : {};
    if (typeof p.table !== "string" || typeof p.record !== "string") return;
    openedAt = { table: p.table, record: p.record };
    onOpened?.(openedAt);
  };
  const command = (m: Record<string, unknown>) => {
    if (m.name === "view.params") {
      pressed(m.args);
      opened(m.args);
    }
    if (typeof m.id !== "string" || typeof m.name !== "string" || !m.name.endsWith("-shared.v1")) return;
    const { id, name, args } = m;
    const say = (answer: object) => parent.postMessage({ ...answer, mini: 1, type: "commandResult", re: id }, "*");
    void answerer.then((fn) => fn(name, args)).then(
      (output) => say({ output }),
      (err) => say({ error: { code: "invalid_input", message: err instanceof Error ? err.message : String(err) }, handled: true }),
    );
  };
  // Mini keeps only the last list of events a page asks for, so the team's records and another app's records ask with one list.
  const events = new Set<string>();
  const subscribe = (types: string[]) => {
    for (const type of types) events.add(type);
    parent.postMessage({ mini: 1, type: "events.sub", types: [...events] }, "*");
  };
  const heard: Heard = {
    init: [],
    command: [command],
    context: [],
    "collab.scope": [],
    "collab.local": [],
    visibility: [],
    "host.event": [],
    "events.status": [],
    "shared.info": [],
    "shared.rolesOpen": [],
    "shared.handed": [],
  };
  const pageHeard: Array<(what: "leaving" | "back") => void> = [];
  const tellPage = (what: "leaving" | "back") => {
    for (const fn of pageHeard) fn(what);
  };
  addEventListener("online", () => tellPage("back"));
  const asked = new Map<string, (answer: SendAnswer) => void>();
  let asks = 0;
  let resolveReady: () => void = () => {};
  const ready = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });
  const applyTheme = (dark: boolean) => {
    document.documentElement.classList.toggle("dark", dark);
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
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
  // On its own in a browser nobody answers. In a frame Mini may be slow, and a page that gave up on it would keep nothing.
  const timeout = setTimeout(() => {
    clearInterval(retry);
    resolveReady();
  }, parent === window ? 5000 : 60_000);
  addEventListener(
    "message",
    (event) => {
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
      event.stopImmediatePropagation();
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
          app: "app" in data ? data.app : undefined,
          collab: "collab" in data ? data.collab : undefined,
          remindsDue: "remindsDue" in data && data.remindsDue === true,
        };
        applyTheme("theme" in data && data.theme === "dark");
        applyLook(data as Record<string, unknown>);
        if ("view" in data && data.view && typeof data.view === "object" && "params" in data.view) {
          pressed(data.view.params);
          // `resume`: this page took the place of one that showed the record already, as after moving the view to a window.
          if (!("resume" in data.view && data.view.resume === true)) opened(data.view.params);
        }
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
      if (data.type === "token" || (data.type === "events.status" && "connected" in data && data.connected === true)) tellPage("back");
      if (data.type === "lifecycle" && "state" in data && data.state === "discarding") tellPage("leaving");
      if (data.type === "context" && init && "context" in data)
        init.context = data.context;
      if (data.type === "collab.scope" && init && "scope" in data) init.collab = data.scope;
      if (init && typeof data.type === "string" && Object.hasOwn(heard, data.type)) for (const cb of heard[data.type]) cb(data as Record<string, unknown>);
      if (data.type === "intent.result" && "re" in data && typeof data.re === "string") {
        const r = data as { re: string; ok?: unknown; status?: unknown; handler?: unknown; error?: { message?: unknown } };
        const done = asked.get(r.re);
        asked.delete(r.re);
        const message = r.error?.message;
        done?.({ ok: r.ok === true, status: typeof r.status === "string" ? r.status : "error", ...(typeof r.handler === "string" ? { handler: r.handler } : {}), ...(typeof message === "string" ? { message } : {}) });
      }
    },
    true,
  );
  hello();
  const post = async (path: string, body: unknown, outside: string, how: CallHow = {}) => {
    await ready;
    if (!init) throw Object.assign(Error(outside), { outside: true });
    // A call that hangs (a network that went away, a computer that slept) is given up, so that it can be made again.
    const stop = how.ms ? new AbortController() : null;
    const late = stop ? setTimeout(() => stop.abort(), how.ms) : undefined;
    const response = await send(init.hostUrl + path, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${init.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      ...(stop ? { signal: stop.signal } : {}),
      ...(how.keepalive ? { keepalive: true } : {}),
    }).finally(() => clearTimeout(late));
    const data: unknown = await response.json().catch(() => null);
    const message =
      data &&
      typeof data === "object" &&
      "error" in data &&
      data.error &&
      typeof data.error === "object" &&
      "message" in data.error
        ? String(data.error.message)
        : null;
    return { ok: response.ok, status: response.status, data, message };
  };
  const intent = async (name: string, data: Record<string, unknown>, outside: string, silent: string, how: object = { choose: true }) => {
    await ready;
    if (!init) throw Error(outside);
    const id = `ask-${++asks}`;
    return new Promise<SendAnswer>((resolve) => {
      // The person may leave the dialog waiting; the SDK gives an intent the same ten minutes.
      const late = setTimeout(() => {
        asked.delete(id);
        resolve({ ok: false, status: "error", message: silent });
      }, 600_000);
      asked.set(id, (answer) => {
        clearTimeout(late);
        resolve(answer);
      });
      parent.postMessage({ mini: 1, type: "intent.send", id, intent: name, data, ...how }, "*");
    });
  };
  return {
    call: async (action, input) => {
      const { ok, data, message } = await post(
        "/api/v1/actions/invoke",
        { action, input, context: init?.context, waitMs: 15000 },
        "Open this app inside Mini to use its connected actions.",
      );
      if (!ok || !data || typeof data !== "object" || !("status" in data) || data.status !== "ok")
        throw Error(message ?? "Waiting for approval in Mini.");
      return "output" in data ? data.output : null;
    },
    cap: async (capability, op, args, how) => {
      const { ok, status, data, message } = await post(
        `/api/v1/cap/${encodeURIComponent(capability)}/${encodeURIComponent(op)}`,
        args,
        "Open this app inside Mini to use this.",
        how,
      );
      if (!ok) throw Object.assign(Error(message ?? `Mini refused ${capability} ${op}.`), { status, code: (data as { error?: { code?: unknown } } | null)?.error?.code, detail: (data as { error?: { detail?: unknown } } | null)?.error?.detail });
      return data;
    },
    page: (fn) => void pageHeard.push(fn),
    moveTime: async (app, trigger, at) => {
      const { ok, data, message } = await post(`/api/v1/running/${encodeURIComponent(app)}/time`, { trigger, at }, "Open this app inside Mini to change its times.");
      if (!ok) throw Error(message ?? "Mini could not change it.");
      return data;
    },
    // Mini's event stream, narrowed to this app's own storage. The address holds the token, so it is built here and never
    // handed out. A socket that closes (a new token, a restart, a sleeping computer) is opened again, slower each time.
    watch: (fn) => {
      let wait = 1000;
      let missed = false;
      const open = () => {
        if (!init || typeof Socket !== "function") return;
        const socket = new Socket(`${init.hostUrl.replace(/^http/, "ws")}/api/v1/events?token=${encode(init.token)}`);
        socket.onopen = () => {
          wait = 1000;
          socket.send(JSON.stringify({ type: "events.sub", types: ["storage.changed"] }));
          if (missed) fn(null);
          missed = false;
        };
        socket.onmessage = (event) => {
          if (typeof event.data !== "string") return;
          let data: { type?: unknown; key?: unknown } | null = null;
          try {
            data = JSON.parse(event.data);
          } catch {
            return;
          }
          if (data?.type === "storage.changed" && typeof data.key === "string") fn([data.key]);
          if (data?.type === "events.lagged") fn(null);
        };
        socket.onclose = () => {
          missed = true;
          setTimeout(open, wait);
          wait = Math.min(wait * 2, 60_000);
        };
      };
      void ready.then(open);
    },
    open: (url) => intent("open.url", { url }, "Open this app inside Mini to open websites.", "Mini did not answer. Try again."),
    send: (name, data) => intent(name, data, "Open this app inside Mini to send things to other apps.", "Mini did not answer. Look in the other app before you send it again."),
    show: (name, data, to) => intent(name, data, "Open this app inside Mini to open this.", "Mini did not answer. Try again.", { arrive: "glow", ...(to ? { to } : {}) }),
    origin: async () => {
      await ready;
      return init ? new URL(init.hostUrl).origin : null;
    },
    opens: (fn) => {
      onOpened = fn;
      if (openedAt) fn(openedAt);
    },
    openAt: opened,
    heard,
    commands: (fn) => resolveAnswerer(fn),
    onSharedEvent: (fn) => {
      const wrap = (m: Record<string, unknown>) => {
        const ev = m.event && typeof m.event === "object" ? (m.event as { type?: unknown; name?: unknown; data?: unknown }) : null;
        if (ev?.type === "app.event" && ev.name === "shared.data" && ev.data && typeof ev.data === "object") {
          fn(ev.data as { watchId?: string; changed?: boolean; ended?: boolean });
        }
      };
      heard["host.event"].push(wrap);
      void ready.then(() => {
        if (init) subscribe(["app.event"]);
      });
      return () => {
        const i = heard["host.event"].indexOf(wrap);
        if (i >= 0) heard["host.event"].splice(i, 1);
      };
    },
    bridge: async () => {
      await ready;
      const context = init?.context, app = init?.app;
      if (!init || !context || typeof context !== "object" || !app || typeof app !== "object" || !("id" in app)) return null;
      const appId = String(app.id), version = "version" in app && typeof app.version === "string" ? app.version : undefined;
      return {
        init: () => ({ context: init?.context as never, appId, collab: init?.collab, remindsDue: init?.remindsDue === true, ...(version ? { version } : {}) }),
        on: (type, cb) => void heard[type]?.push(cb),
        onSharePressed: (cb) => {
          onSharePressed = cb;
          if (sharePressed) cb();
        },
        onNewsPressed: (cb) => {
          onNewsPressed = cb;
          if (Date.now() - newsPressed < 60_000) cb();
        },
        onRecordPressed: (cb) => {
          onSent = cb;
          if (sent) cb(sent);
        },
        // Mini says which app this came from, so the page names none. Builder opens at once: it is the only one that takes this.
        suggest: async () => {
          const r = await intent("builder.suggest", {}, "Open this app inside Mini to suggest a change.", "Mini did not answer. Try again.", { choose: false });
          if (!r.ok && r.status !== "cancelled") throw Error(r.status === "none" ? "Builder is not on in this Mini, so there is nowhere to write it." : r.message ?? "Builder did not open. Try again.");
        },
        post: (type, payload) => {
          if (type === "events.sub") return subscribe(Array.isArray(payload?.types) ? payload.types.map(String) : []);
          // The team script's own; its "toast" gives back words that were not sent, also when Mini has left this app's workspace.
          if (["collab.local", "collab.status", "shared.did", "shared.show", "shared.ask", "shared.roles", "shared.gone", "toast"].includes(type)) parent.postMessage({ ...payload, mini: 1, type }, "*");
        },
        raw: async (method, path, body) => {
          if (!init || !/^\/api\/v1\/collab\/(?:workspace|person)\/[^/?#]+\/[^/?#]+(?:\/ops|\/presence|\/past)?(?:\?|$)/.test(path)) throw Error("This app may not use that.");
          const response = await send(init.hostUrl + path, {
            method,
            headers: { Authorization: `Bearer ${init.token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          });
          return { status: response.status, data: await response.json().catch(() => null), retryAfter: response.headers.get("retry-after") };
        },
        cap: async (capability, op, args) => {
          if (capability !== "storage.kv") throw Error("This app may not use that.");
          const { ok, data, message } = await post(`/api/v1/cap/storage.kv/${encodeURIComponent(op)}`, args, "Open this app inside Mini to use this.");
          if (!ok) throw Error(message ?? `Mini refused storage.kv ${op}.`);
          return data;
        },
      };
    },
  };
}

/** A visual studio project: its blocks, mounted with the actions route. */
export function installedRuntime(
  blocks: VisualBlock[],
  mount: typeof visualRuntime,
  preact: {
    h: Parameters<typeof visualRuntime>[2];
    render: Parameters<typeof visualRuntime>[3];
  },
  hooks: { useState: Parameters<typeof visualRuntime>[4] },
  connect: typeof installedHost = installedHost,
) {
  const host = connect();
  mount(blocks, { call: host.call }, preact.h, preact.render, hooks.useState);
}

/**
 * An html app (build plan E12). Runs after `appBootSource()` and before the app's own script, which `__mb.start` holds
 * until the storage preload is done. The storage shim is bound here to the capability route, and every capability call
 * first waits for a meta CSP that narrows `connect-src` to the one Mini origin that sent the handshake (`'none'` outside
 * Mini): the host's header also allows its WebSocket and the other loopback name, and a meta CSP can only narrow it.
 * `caps.team` is the key an app that keeps records shares them under (core/app/team.ts), and `caps.said` the words of the line
 * above it in the app's language (core/app/teamWords.ts).
 * `caps.watch` (an app that keeps records or has scheduled jobs) leaves that one Mini's WebSocket open too, for its event stream.
 * Without `storage.kv` in the manifest nothing goes to the host: what the app saves stays in the page. `caps.use` is the
 * list of other apps' actions the manifest names (`mini.use`); absent or empty, the app is not given `mini.use` at all.
 * `caps.jobsOf` is the app's id when it has scheduled jobs, whose times the person may move. `caps.uses` names the declared capabilities (core/app/uses.ts) beyond those: `mini.fs` and `mini.activity` exist only
 * for a use the manifest declares, and the host checks the declaration, the grant and the constraints on every call.
 * `caps.records`: the app keeps records, so Mini may open it at one of them (app/openRecord.ts).
 * `caps.open` lets `mini.open` (app/links.ts) ask the shell to open a web address, and `caps.send` lets `mini.send`
 * (app/sends.ts) ask it to hand a task, a note or an event to another app, and `caps.show` lets `mini.show` (app/shows.ts) ask it to
 * open one thing in its own app.
 * `way` and `tour`: the tour for someone who is new to the app (core/app/tour.ts).
 * `news` and `told`: what the app's maker says is new in this version, for someone who used an earlier one (core/app/news.ts).
 */
export function installedAppRuntime(connect: typeof installedHost, caps: { kv: boolean; notify: boolean; watch?: boolean; shared?: boolean; records?: boolean; open?: boolean; send?: boolean; show?: boolean; team?: string; said?: Said; jobsOf?: string; reach?: { sites: string[]; ask: boolean; live: boolean }; use?: readonly string[]; uses?: readonly string[] }, way?: typeof tourWay, tour?: TourWayConfig, news?: typeof newsLine, told?: NewsConfig) {
  const mb = (window as Window & { __mb?: { kv(host: AppHost, opts: { notify: boolean; reach?: unknown; use?: boolean; uses?: string[] }): unknown } }).__mb;

  if (!mb) return;
  const host = connect();
  let fenced: Promise<void> | null = null;
  const fence = () =>
    (fenced ??= host.origin().then((origin) => {
      const meta = document.createElement("meta");
      meta.setAttribute("http-equiv", "Content-Security-Policy");
      // An app that keeps records also hears about changes to them, over the same Mini's event stream.
      meta.setAttribute("content", `connect-src ${origin ? `${origin}${caps.watch ? ` ${origin.replace(/^http/, "ws")}` : ""}` : "'none'"}`);
      document.head.append(meta);
    }));
  // One event stream for the page, however many parts of it listen (records.ts, jobs.ts).
  const watchers: Array<(keys: string[] | null) => void> = [];
  const watch = (fn: (keys: string[] | null) => void) => {
    if (watchers.push(fn) > 1) return;
    void fence().then(() => host.watch((keys) => {
      for (const each of watchers) each(keys);
    }));
  };
  mb.kv(
    {
      cap: async (capability, op, args, how) => {
        await fence();
        if (capability === "storage.kv" && !caps.kv) return op === "getPrefix" ? { entries: [] } : {};
        // `mini.use` (core/app/crossApp.ts): only the actions the manifest names go to Mini, over the actions route,
        // where the host checks the same list and the other app's own rules. Anything else never leaves the page.
        if (capability === "actions.invoke") {
          const action = String(args.action);
          if (op !== "invoke" || !caps.use?.includes(action)) throw Error("This app may not use that.");
          return { output: await host.call(action, args.input) };
        }
        return host.cap(capability, op, args, how);
      },
      page: host.page,
      ...(caps.team
        ? {
            // Records a workspace shares: `__mbTeam` is Mini's own script, put in this page before the app's (package.ts).
            share: async (own: RecordStore, tables: string[], words?: Record<string, { one: string; many?: string; title: string; fields?: { name: string; type: string }[]; read?(value: unknown): Record<string, unknown> | null }>) => {
              const team = (window as Window & { __mbTeam?: MiniTeamGlobal }).__mbTeam;
              await fence();
              const bridge = team ? await host.bridge() : null;
              // The person's own records and what the page remembers for them (runtime.ts), which can go along to their other computers.
              // The widget, the reminders and the mark of a first start only mean something on this one.
              const kept = { records: "tb:", settings: "ls:", stays: ["app:widget", "app:seeded", "app:reminders"], lists: ["app:views:", "app:starts:"], ...(caps.watch ? { watch } : {}), stored: async () => own.stored?.() };
              return team && bridge ? team.open(bridge, { key: String(caps.team), tables, store: own, kept, ...(words ? { words } : {}), ...(caps.said ? { said: caps.said } : {}), open: (table, record) => host.openAt({ table, record }) }) : own;
            },
            onCommand: host.commands,
          }
        : {}),
      ...(caps.watch ? { watch } : {}),
      ...(caps.shared ? { onSharedEvent: host.onSharedEvent } : {}),
      ...(caps.records ? { onOpen: host.opens } : {}),
      ...(caps.jobsOf ? { moveTime: (trigger: string, at: string | null) => fence().then(() => host.moveTime(caps.jobsOf ?? "", trigger, at)) } : {}),
      ...(caps.open ? { open: (url: string) => host.open(url) } : {}),
      ...(caps.send ? { send: (intent: string, data: Record<string, unknown>) => host.send(intent, data) } : {}),
      ...(caps.show ? { show: (intent: string, data: Record<string, unknown>, to?: string) => host.show(intent, data, to) } : {}),
    },
    // `mini.fetch` and `mini.ask` (app/reach.ts) go through the same fenced route; the host checks the manifest's sites again.
    { notify: caps.notify, reach: caps.reach, use: !!caps.use?.length, uses: caps.uses ? [...caps.uses] : [] },
  );
  if (way && tour) way(window, tour, (op, args) => fence().then(() => host.cap("storage.kv", op, args)), host.heard);
  // Outside Mini, or when Mini does not answer, there is nothing to tell.
  if (news && told) void fence().then(() => news(window, told, (op, args) => host.cap("storage.kv", op, args))).catch(() => undefined);
}

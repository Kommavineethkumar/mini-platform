// Test-only: the page of an app made in Builder, taken out of its package and run in a window of its own the way an installed
// app's frame runs it, with `parent` for Mini's shell. Used from the shell's tests too (ui/shell/src/frame/intentChooser.madeApp.ui.test.ts).
import { Window } from "happy-dom";
import { unzipStored } from "../src/core/zip";

export interface InstalledPage {
  /** A message from the shell. */
  hear(data: Record<string, unknown>): void;
  button(text: string): unknown;
  find(selector: string): Element | null;
  text(id: string): string | null | undefined;
  /** A press as the browser reports one (`byPerson`), or one the page's own script made. */
  press(text: string, byPerson?: boolean): void;
  close(): Promise<void>;
}

export function openInstalledPage(made: Uint8Array, url: string, parent: object, get: (url: string, init?: RequestInit) => Promise<Response>): InstalledPage {
  const win = new Window({ url });
  const html = unzipStored(made)["ui/index.html"] ?? "";
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "");
  win.document.write(html.replace(/<script>[\s\S]*?<\/script>/g, ""));
  const env = { window: win, document: win.document, parent, addEventListener: win.addEventListener.bind(win), fetch: get, WebSocket: class { close() {} } };
  new Function(...Object.keys(env), scripts[0] ?? "")(...Object.values(env));
  new Function("window", "document", "__mb", scripts.at(-1) ?? "")(win, win.document, (win as unknown as { __mb: unknown }).__mb);
  const button = (text: string) => [...win.document.querySelectorAll("button")].find((b) => b.textContent === text);
  return {
    hear: (data) => { win.dispatchEvent(new win.MessageEvent("message", { source: parent as never, data })); },
    button,
    find: (selector) => win.document.querySelector(selector) as unknown as Element | null,
    text: (id) => win.document.getElementById(id)?.textContent,
    press: (text, byPerson = true) => {
      const e = new win.MouseEvent("click", { bubbles: true });
      if (byPerson) Object.defineProperty(e, "isTrusted", { value: true });
      const b = button(text);
      if (!b) throw new Error(`No button ${text}`);
      b.dispatchEvent(e);
    },
    close: () => win.happyDOM.close(),
  };
}

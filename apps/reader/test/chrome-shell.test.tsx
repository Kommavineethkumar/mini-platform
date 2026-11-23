// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Empty, readerTitle } from "../src/App";
import { Bar } from "../src/Chrome";
import { DEFAULT_PREFS } from "../src/core";
import { ariaKeys, type CommandId } from "../src/keys";

const host = document.createElement("div");
document.body.append(host);
const realParent = Object.getOwnPropertyDescriptor(window, "parent");
const hostInShell = (on: boolean) => Object.defineProperty(window, "parent", { configurable: true, get: () => (on ? ({} as Window) : window) });
afterEach(() => { render(null, host); if (realParent) Object.defineProperty(window, "parent", realParent); else hostInShell(false); });

const mount = async () => { await act(async () => { render(<Empty recent={[]} notice="" onPick={vi.fn()} onOpen={vi.fn()} />, host); }); };

describe("Reader chrome in and out of Mini's shell", () => {
  it("titles the open document with the app name and position as the subtitle", () => {
    expect(readerTitle(false, "", 1, 1)).toEqual(["Reader", undefined]);
    expect(readerTitle(true, "Attention", 3, 12)).toEqual(["Attention", "Reader · Page 3 of 12"]);
  });

  it("standalone keeps the Reader banner on the open screen", async () => {
    hostInShell(false);
    await mount();
    expect(host.querySelector(".hero")).toBeTruthy();
    expect(host.querySelector("h1")?.textContent).toBe("Reader");
  });

  it("hosted drops the duplicate icon and name but keeps the open controls and a heading", async () => {
    hostInShell(true);
    await mount();
    expect(host.querySelector(".hero")).toBeNull();
    const h1 = host.querySelector("h1")!;
    expect(h1.textContent).toBe("Open a PDF");
    expect(h1.classList.contains("sr")).toBe(true);
    expect(host.querySelector('[aria-label="Workspace PDF path"]')).toBeTruthy();
    expect(host.textContent).toContain("Open a PDF…");
  });
});

describe("toolbar shortcut hints come from the key table", () => {
  const noop = vi.fn();
  const mountBar = async () => {
    await act(async () => {
      render(<Bar hidden={false} page={2} pages={5} view="page" prefs={DEFAULT_PREFS} effective="light" sidebar={false} findOpen={false}
        appearanceOpen={false} moreOpen={false} canReflow onPage={noop} onSidebar={noop} onFind={noop} onAppearance={noop} onMore={noop}
        onView={noop} onSizeStep={noop} onHdr={noop} onOpen={noop} pageInput={{ current: null }} />, host);
    });
  };
  const tool = (label: string) => host.querySelector<HTMLElement>(`button[aria-label="${label}"]`)!;
  const cases: [string, CommandId, string][] = [
    ["Contents and search results", "toggleSidebar", "Contents and search results (S)"],
    ["Find in PDF", "find", "Find in PDF (Control+F)"],
    ["Previous page", "prev", "Previous page (P)"],
    ["Next page", "next", "Next page (N)"],
    ["Smaller zoom", "sizeDown", "Smaller zoom (-)"],
    ["Larger zoom", "sizeUp", "Larger zoom (+)"],
    ["Reading view (reflow)", "toggleView", "Reading view (reflow) (R)"],
    ["Appearance", "cycleMode", "Appearance (T)"],
    ["HDR contrast", "toggleHdr", "HDR contrast (H)"],
  ];

  it("sets aria-keyshortcuts to ariaKeys(command) and keeps today's tooltip text", async () => {
    await mountBar();
    for (const [label, id, title] of cases) {
      expect(tool(label).getAttribute("aria-keyshortcuts"), label).toBe(ariaKeys(id));
      expect(tool(label).title, label).toBe(title);
    }
  });

  it("leaves tools without a shortcut without the attribute", async () => {
    await mountBar();
    expect(tool("More").hasAttribute("aria-keyshortcuts")).toBe(false);
  });
});

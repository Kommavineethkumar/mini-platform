// Shared DOM + snapshot-KV harness for Browser Look Again UI tests.
import { must } from "@mini/kit/src/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, vi } from "vitest";
import type { SnapshotKv } from "../core/lookAgain";

export { must };

export const DAY = 86_400_000;
export const LOOK_FILLER = "lorem ipsum dolor sit amet ".repeat(4);
export const lookParagraph = (name: string): string => `${name} ${LOOK_FILLER}`;
export const lookHtml = (...ps: string[]): string =>
  `<!doctype html><html><head><title>Story</title></head><body><article>${ps.map((p) => `<p>${p}</p>`).join("")}</article></body></html>`;

export function memKv(): SnapshotKv {
  const m = new Map<string, unknown>();
  return {
    async get<T>(k: string) {
      return (m.has(k) ? JSON.parse(JSON.stringify(m.get(k))) : undefined) as T | undefined;
    },
    async set(k, v) {
      m.set(k, JSON.parse(JSON.stringify(v)));
    },
    async delete(k) {
      m.delete(k);
    },
    async list(prefix = "") {
      return [...m.keys()].filter((k) => k.startsWith(prefix));
    },
  };
}

export const settle = async (ticks = 5): Promise<void> => {
  for (let i = 0; i < ticks; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
};

export interface LookAgainEnv {
  readonly root: HTMLElement;
  button: (name: string) => HTMLButtonElement | undefined;
  click: (el: HTMLElement | null | undefined) => Promise<void>;
}

/** Registers `beforeEach`/`afterEach` DOM lifecycle hooks for Look Again UI tests. */
export function useLookAgainEnv(): LookAgainEnv {
  let root!: HTMLElement;

  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
  });

  afterEach(() => {
    act(() => render(null, root));
    root.remove();
    vi.restoreAllMocks();
  });

  return {
    get root() {
      return root;
    },
    button: (name) =>
      [...root.querySelectorAll<HTMLButtonElement>("button")].find(
        (b) => b.textContent?.trim() === name || b.getAttribute("aria-label") === name,
      ),
    click: async (el) => {
      await act(async () => {
        el?.click();
      });
      await settle();
    },
  };
}

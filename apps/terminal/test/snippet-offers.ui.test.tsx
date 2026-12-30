// @vitest-environment happy-dom
// Commands you ran are offered to save under the snippets, and one press opens the form with it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SnippetPicker } from "../src/SnippetPicker";
import { maskedText } from "../src/secretCover";
import { worthSaving, type Snippet } from "../src/profiles";

const saved: Snippet = { id: "s1", name: "Tests", text: "pnpm vitest run --watch", run: true };
const HISTORY = ["pnpm vitest run --watch", "git status", "docker compose up -d --build", "cd ~/work/some/long/folder", "ls -la /var/log/system", "pnpm --filter web build", "clear"];

describe("worthSaving", () => {
  it("keeps the longer commands, newest first, that are not saved and not just looking around", () => {
    expect(worthSaving(HISTORY, [saved])).toEqual(["docker compose up -d --build", "pnpm --filter web build"]);
    expect(worthSaving(HISTORY, [])).toEqual(["pnpm vitest run --watch", "docker compose up -d --build", "pnpm --filter web build"]);
    expect(worthSaving(HISTORY, [], 1)).toHaveLength(1);
    expect(worthSaving(HISTORY, [{ ...saved, text: "cd web\npnpm --filter web build" }])).not.toContain("pnpm --filter web build");
  });
});

describe("the offers", () => {
  let root: HTMLElement;
  const save = vi.fn();
  const mount = (over = {}) => act(() => render(<SnippetPicker snippets={[]} history={HISTORY} ended={false} onPick={() => {}} onSave={save} onClose={() => {}} {...over} />, root));
  const offers = () => [...root.querySelectorAll<HTMLButtonElement>(".snipoffer")];
  const type = (el: HTMLInputElement, v: string) => act(() => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
  beforeEach(() => { save.mockClear(); root = document.body.appendChild(document.createElement("div")); });
  afterEach(() => { act(() => render(null, root)); root.remove(); });

  it("open the form filled in, waiting for a name", async () => {
    await mount();
    expect(offers().map((o) => o.textContent)).toEqual(["pnpm vitest run --watch", "docker compose up -d --build", "pnpm --filter web build"]);
    await act(() => offers()[1].click());
    expect(root.querySelector("textarea")!.value).toBe("docker compose up -d --build");
    await type(root.querySelector('input[placeholder="Run the tests"]')!, "Start it all");
    await act(() => { root.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(save.mock.calls[0][0]).toMatchObject([{ name: "Start it all", text: "docker compose up -d --build", run: false }]);
  });
  it("read covered while secrets are covered", async () => {
    await mount({ history: ["gh auth login ghp_abcdefghijklmnopqrstuvwxyz0123456789"], snippets: [{ ...saved, text: "deploy ghp_zyxwvutsrqponmlkjihgfedcba9876543210" }], cover: maskedText });
    expect(root.innerHTML).not.toContain("ghp_");
    expect(offers()).toHaveLength(1);
  });
  it("step aside while you search and when the session has ended", async () => {
    await mount();
    await type(root.querySelector('[aria-label="Search snippets"]')!, "x");
    expect(offers()).toHaveLength(0);
    await mount({ ended: true, key: "2" });
    expect(offers()).toHaveLength(0);
  });
});

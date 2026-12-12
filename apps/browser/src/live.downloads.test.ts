// Downloads that belong to a page that went away must not stay "started" for the rest of the session.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./mini", () => ({ mini: { kv: { get: vi.fn(async () => null), set: vi.fn(async () => undefined) } } }));
vi.mock("./webview", () => ({ wv: { cancelDownload: vi.fn(async () => ({})) } }));

import { downloads, failDownloadsFor } from "./live";
import type { Download } from "./core/downloads";

const row = (id: string, wvId: string, state: Download["state"]): Download => ({ id, wvId, state, name: `${id}.bin`, url: `https://a.example/${id}`, startedAt: 1 });

describe("failDownloadsFor", () => {
  beforeEach(() => { downloads.value = []; });

  it("fails only the started rows of that webview and stamps endedAt", () => {
    downloads.value = [row("a", "wv1", "started"), row("b", "wv1", "completed"), row("c", "wv2", "started")];
    failDownloadsFor("wv1");
    const [a, b, c] = downloads.value;
    expect(a).toMatchObject({ state: "failed" });
    expect(typeof a?.endedAt).toBe("number");
    expect(b?.state).toBe("completed");
    expect(c?.state).toBe("started");
  });

  it("leaves the list untouched when nothing matches", () => {
    const before = [row("a", "wv2", "started")];
    downloads.value = before;
    failDownloadsFor("wv1");
    expect(downloads.value).toBe(before);
  });
});

import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { describe, expect, it } from "vitest";
import { HELPER_OPTIONS, type Hello } from "../src/helperScript";

const freePort = () => new Promise<number>((resolve, reject) => {
  const s = createServer();
  s.once("error", reject);
  s.listen(0, "127.0.0.1", () => { const { port } = s.address() as { port: number }; s.close(() => resolve(port)); });
});

describe("the helper program", () => {
  it("listens on the port it is given, on loopback, and answers with JSON", async () => {
    const port = await freePort();
    // The same expansion the host does for `${port}`.
    const args = (HELPER_OPTIONS.args ?? []).map((a) => a.replace(`\${port}`, String(port)));
    const child = spawn(process.execPath, args, { stdio: "ignore" });
    try {
      let body: Hello | null = null;
      for (let i = 0; i < 100 && !body; i++) {
        try { body = (await (await fetch(`http://127.0.0.1:${port}/`)).json()) as Hello; } catch { await new Promise((r) => setTimeout(r, 50)); }
      }
      expect(body?.greeting).toBe("Hello from a helper program");
      expect(body?.pid).toBe(child.pid);
    } finally { child.kill(); }
  });
});

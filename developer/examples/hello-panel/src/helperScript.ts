import type { HelperOptions } from "@mini/sdk/helper";

// The program the pane runs. A real panel would ship its own server (a language server, a dashboard, a simulator); this one
// answers every request with a line of JSON, so the example needs nothing but `node`. It must listen on the port it is
// given and on 127.0.0.1 only: Mini reaches it through its authenticated proxy, nothing else should.
export const HELPER_SCRIPT = `
require("http").createServer((req, res) => {
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify({ greeting: "Hello from a helper program", pid: process.pid, at: new Date().toISOString() }));
}).listen(Number(process.argv[1]), "127.0.0.1");
`.trim();

/** The host.service options: `${port}` is replaced by the free port the host picked. */
export const HELPER_OPTIONS: HelperOptions = { id: "hello", command: "node", args: ["-e", HELPER_SCRIPT, `\${port}`], readyTimeoutMs: 10000 };

export interface Hello { greeting: string; pid: number; at: string }

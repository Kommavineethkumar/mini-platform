import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { plainReason } from "./assistantWords";
import { HARNESS_LINES } from "./harnessLogic";
import { searchSettings } from "./search";

/** What the host can say (acp_registration.rs, acp_registry.rs, api.rs), one of each shape. */
const HOST = [
  "The runtime stopped accepting input.", "Could not read runtime output.", "Could not open ACP input.", "The runtime sent invalid JSON.",
  "The ACP agent did not negotiate protocol version 1.", "The runtime rejected the request. Check its setup and protocol compatibility.",
  "Could not start the ACP executable. Check that it is installed and on the host's PATH.", "Could not start the registered runtime. Check its executable and profile.",
  "The runtime did not finish the refresh within eight seconds.", "The portal did not answer properly. Could not reach the ACP Registry.",
  "The ACP Registry returned an invalid catalog.", "ACP Registry agent not found.", "No such ACP registration.", "No such agent registration.",
  "Enter an executable name or absolute path.", "Enter an absolute profile directory for this runtime.",
  "This registration uses a custom command. Sign in with its runtime on the host.",
];

describe("plainReason", () => {
  it("leaves none of the host's own words for it", () => {
    for (const said of HOST) expect(plainReason(said), said).not.toMatch(/runtime|registration|\bACP\b|registry|executable|protocol|JSON|portal/i);
  });
  it("says what to do where it knows, and keeps what it does not know", () => {
    expect(plainReason("No such ACP registration.")).toBe("That assistant is no longer here. It may have been removed.");
    expect(plainReason("The portal did not answer properly. Could not reach the ACP Registry.")).toBe("Mini could not reach the public list. Check your connection, then try again.");
    expect(plainReason("The runtime did not finish the refresh within eight seconds.")).toBe("The assistant did not finish the refresh within eight seconds.");
    expect(plainReason("Your plan's limit is reached until 14:00.")).toBe("Your plan's limit is reached until 14:00.");
    expect(plainReason(undefined)).toBeUndefined();
  });
});

describe("the words on the Models page", () => {
  it("are everyday ones", () => {
    expect(Object.values(HARNESS_LINES).join(" ")).not.toMatch(/harness|runtime|loop|sandbox|\bACP\b|\bturn\b/i);
    const read = (f: string) => readFileSync(join(import.meta.dirname, f), "utf8");
    for (const f of ["AgentHarness.tsx", "Models.tsx", "AcpRegistry.tsx"]) {
      const shown = [...read(f).matchAll(/\b(?:title|sub|label|help|hint|empty|summary)="([^"]+)"/g)].map((m) => m[1]).join("\n");
      expect(shown, f).not.toMatch(/harness|runtime|registered|registry|detected|agent provider|routed|routing/i);
    }
  });
  it("are still found by the old ones", () => {
    const all = [{ value: "models", label: "Agent › Models", icon: "agent" }];
    for (const [q, row] of [["harness", "agent-harness"], ["runtime", "add-acp"], ["agent providers", "add-acp"], ["detected agents", "detected-rescan"], ["acp registry", "add-acp"], ["registered agents", "add-acp"], ["routing", "routing"]] as const)
      expect(searchSettings(all, q)[0], q).toMatchObject({ value: "models", row });
  });
});

// The shell's install-review words are the shared table (sdk/types/capabilities.ts), the same one Builder's preview reads.
import { describe, expect, it } from "vitest";
import * as shared from "@mini/types";
import { capabilityInfo, constraintsOf } from "../common/capabilities";

describe("the shell's capability words", () => {
  it("are the shared table, not a copy", () => {
    expect(capabilityInfo).toBe(shared.capabilityInfo);
    expect(constraintsOf).toBe(shared.constraintsOf);
  });
  it("answer every id the platform knows with its own words, and an unknown id as sensitive", () => {
    for (const id of shared.CAPABILITY_IDS) expect(capabilityInfo(id).sentence, id).not.toContain("Not recognised");
    expect(capabilityInfo("host.service").sensitive).toBe(true);
    expect(capabilityInfo("from.the.future")).toMatchObject({ sensitive: true });
  });
});

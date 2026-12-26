// @vitest-environment node
// Pure tests for Mini Builder's custom Agent setup ("harness") app generator with Canvas integration.
import type { BoardKit } from "@mini/boardkit";
import { AGENT_WORK_GET, AGENT_WORK_SET, readOffer } from "@mini/types/agentSetup";
import { describe, expect, it } from "vitest";
import { buildAgentHarnessDraft, HARNESS_PRESETS } from "../src/core/agentHarnessApp";
import { agentSetupOf, readAgentSetup } from "../src/core/app/agentSetup";
import { checkApp } from "../src/core/app/check";
import { appWorkerSource } from "../src/core/app/surfaces";
import { draftOf } from "../src/core/blueprints";
import { draftToManifest } from "../src/core/generate";
import { installPackage } from "../src/core/package";
import { manifestProblems, validateDraft } from "../src/core/validate";
import { unzipStored } from "../src/core/zip";

const KIT: BoardKit = {
  v: 1,
  id: "harbor-look",
  name: "Harbor look",
  colors: { blue: "#1d6fb8", sun: "#f4b942", leaf: "#2a9d8f" },
};

describe("buildAgentHarnessDraft", () => {
  it("builds every preset with zero checkApp errors or warnings and a valid manifest and package", async () => {
    const base = draftOf("focus");
    for (const preset of HARNESS_PRESETS) {
      const built = await buildAgentHarnessDraft({ ...preset.draft, kit: KIT }, base, `p_${preset.id}`);
      expect(built.app).toBeDefined();
      expect(built.projectId).toBe(`p_${preset.id}`);
      expect(validateDraft(built).filter((i) => i.severity === "error")).toEqual([]);

      const problems = checkApp(built.app!.html, built.app!.header);
      expect(problems, preset.id).toEqual([]);

      const parsed = readAgentSetup(built.app!.html);
      expect(parsed.problems, preset.id).toEqual([]);
      expect(parsed.setup?.name).toBe(preset.draft.name);
      expect(parsed.setup?.kit).toMatchObject({ id: "harbor-look", name: "Harbor look" });

      const manifest = draftToManifest(built) as {
        actions: { id: string; sideEffect: string; handler: string }[];
        capabilities: { id: string; actions?: string[] }[];
      };
      expect(manifestProblems(manifest as never), preset.id).toEqual([]);
      const setupAction = manifest.actions.find((a) => a.id.endsWith(".agent-setup.v1"))!;
      expect(setupAction).toMatchObject({ sideEffect: "none", handler: "worker" });
      expect(manifest.capabilities.find((c) => c.id === "actions.invoke")?.actions).toEqual([AGENT_WORK_GET, AGENT_WORK_SET]);

      const workerSrc = appWorkerSource(built, built.app!)!;
      const table = new Function(workerSrc.replace(/export default/, "return"))() as Record<string, () => Promise<unknown>>;
      const offered = await table[setupAction.id]!();
      const offerRead = readOffer(offered);
      expect("error" in offerRead ? offerRead.error : "ok").toBe("ok");
      if (!("error" in offerRead)) expect(offerRead.kit).toMatchObject({ id: "harbor-look" });

      const files = unzipStored(installPackage(built));
      expect(Object.keys(files).some((k) => k.endsWith("worker.js"))).toBe(true);
      expect(Object.keys(files).some((k) => k.endsWith("index.html"))).toBe(true);
    }
  });

  it("works cleanly without an embedded board kit too", async () => {
    const built = await buildAgentHarnessDraft(HARNESS_PRESETS[1]!.draft, draftOf("focus"), "p_plain");
    expect(checkApp(built.app!.html, built.app!.header)).toEqual([]);
    expect(agentSetupOf(built.app!.html)?.kit).toBeUndefined();
    expect(agentSetupOf(built.app!.html)?.spec.stages?.length).toBeGreaterThanOrEqual(2);
    expect(agentSetupOf(built.app!.html)?.spec.controls?.length).toBeGreaterThanOrEqual(1);
  });
});

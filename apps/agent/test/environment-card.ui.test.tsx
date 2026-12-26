// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { EnvironmentCard } from "../src/ui/EnvironmentCard";
import { Markdown } from "../src/ui/markdown";
import { parseEnvProposal } from "@mini/types/projectEnv";

const host = document.createElement("div");
document.body.append(host);
afterEach(() => act(() => render(null, host)));
const json = JSON.stringify({ project: "pj_abcd1234", kind: "development", guide: "Small steps.", vars: [{ name: "PORT", value: "3000" }], setup: ["npm ci", "npm test"] });

it("draws a whole proposal as what it would set, and leaves anything else as code", () => {
  act(() => render(<Markdown text={`Here it is.\n\n\`\`\`mini-environment\n${json}\n\`\`\``} />, host));
  expect(host.querySelector(".env-card")?.textContent).toContain("Development environment");
  expect(host.querySelector(".env-card")?.textContent).toContain("npm ci\nnpm test");
  for (const bad of [json.slice(0, 40), json.replace("PORT", "API_TOKEN")]) {
    act(() => render(<Markdown text={`\`\`\`mini-environment\n${bad}\n\`\`\``} />, host));
    expect(host.querySelector(".env-card")).toBeNull();
    expect(host.querySelector(".md-pre-wrap")).not.toBeNull();
  }
});
it("hands it to the shell only on the press, whole", () => {
  const proposal = parseEnvProposal(json), post = vi.fn();
  if (!proposal) throw new Error("not read");
  act(() => render(<EnvironmentCard proposal={proposal} post={post} />, host));
  expect(post).not.toHaveBeenCalled();
  act(() => host.querySelector("button")?.click());
  expect(post).toHaveBeenCalledWith({ type: "project.environment", ...JSON.parse(json) });
  expect(host.textContent).toContain("Opened in the project.");
});

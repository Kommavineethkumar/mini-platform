// @vitest-environment happy-dom
import { spawn } from "node:child_process";
import { mkdtemp, open, readFile, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { h, render } from "preact";
import { expect, it, vi } from "vitest";
import { AREAS, ENFORCEMENT, FIELDS, PORTAL_ENFORCEMENT, type Enforcer } from "./policy";
import { FieldRow } from "./sections/Policies";
import * as browser from "../../browser/src/orgPolicy";
import * as dashboard from "../../dashboard/src/core/orgPolicy";

vi.mock("../../browser/src/mini", () => ({ mini: {} }));

const companion = "fixture_c_ac4_effective_policy_readers";
const notes: Record<Enforcer, string> = {
  host: "Enforced by Mini on members' devices.",
  portal: "Enforced by this portal.",
  app: "Enforced by the app on members' devices.",
  warn: "Members are warned; nothing is blocked.",
  none: "Not enforced yet.",
};

// Each row names the behavior test to run. Shared tests cover related decisions together.
const decisions: [Enforcer, string | null, string[]][] = [
  ["none", null, ["browser.allowExtensions", "data.allowExport", "data.syncEnabled", "devices.blockAfterDays", "devices.requireEncryption"]],
  ["host", companion, ["agent.domains", "data.auditRetentionDays", "data.blockSecretsInPrompts", "models.defaultModel"]],
  ["portal", companion, ["devices.approval", "data.defaultSnapshotRetentionDays", "data.maxSnapshotRetentionDays", "data.snapshotPayloadLimitBytes"]],
  ["host", companion, ["data.retention.transcripts.maxDays", "data.retention.transcripts.minDays", "data.retention.audit.maxDays", "data.retention.audit.minDays", "data.retention.history.maxDays", "data.retention.history.minDays"]],
  ["host", "mode_ceiling_steps_down", ["agent.allowAsk", "agent.allowFull", "agent.allowRead"]],
  ["host", "guests_lose_full_unless_allowed", ["agent.fullModeForGuests"]],
  ["host", "high_risk_matching", ["agent.highRisk"]],
  ["host", "stain_rule_reads_member_admin_or_blocked", ["agent.stain"]],
  ["app", "browser", ["browser.httpsOnly", "browser.blockedDomains", "browser.downloads"]],
  ["app", "dashboard", ["dashboard.inlineApprovals", "dashboard.startPage"]],
  ["host", "providers_and_keys", ["models.allowedProviders", "models.allowOwnKeys"]],
  ["host", "run_budget", ["models.maxTokensPerRun"]],
  ["warn", "version_compare", ["devices.minVersion"]],
  ["host", "developer_mode_is_allowed_unless_the_org_says_no", ["devices.allowDeveloperMode"]],
  ["host", "desktop_control_defaults_to_allowed_and_only_false_locks", ["devices.allowDesktopControl"]],
  ["host", "dashboard_audience_ceilings", ["dashboard.audience.person", "dashboard.audience.locked", "dashboard.audience.presenting", "dashboard.audience.team"]],
  ["host", "dashboard_proactive_is_on_unless_the_org_says_off", ["dashboard.proactive"]],
  ["host", "proactive_alerts_are_on_unless_the_org_turns_them_off", ["topbar.proactive"]],
  ["host", "apps_policy_readers", ["apps.autoUpdate", "apps.pins"]],
  ["host", "background_mini_is_allowed_unless_the_org_says_no", ["background.allow"]],
  ["host", "third_party_services_are_allowed_unless_the_org_says_no", ["services.allowThirdParty"]],
  ["host", "notification_details_are_allowed_unless_the_org_says_never", ["notifications.details"]],
  ["portal", companion, ["publishing.publishRequires", "publishing.approverCanApproveOrg", "publishing.memberShare"]],
];

it("fixture_c_ac4_portal_policy_enforcement_labels", async () => {
  const keys = decisions.flatMap(([, , names]) => names).sort();
  expect(keys).toEqual(Object.keys({ ...ENFORCEMENT, ...PORTAL_ENFORCEMENT }).sort());
  expect(keys).toEqual(AREAS.flatMap(({ id }) => FIELDS[id].map(f => id + "." + f.key)).sort());

  const enforced: string[] = [];
  const row = document.body.appendChild(document.createElement("div"));
  for (const { id } of AREAS) {
    for (const field of FIELDS[id]) {
      const key = `${id}.${field.key}`;
      const [who] = decisions.find(([, , names]) => names.includes(key))!;
      render(h(FieldRow, { area: id, f: field, value: field.default, first: true, disabled: false, onChange() {} }), row);
      const label = row.querySelector<HTMLElement>("[data-enforcement]");
      expect(label?.checkVisibility({ opacityProperty: true, visibilityProperty: true }), key).toBe(true);
      // biome-ignore lint/performance/useDomNodeTextContent: the note must be visible text, which textContent would not prove
      const shown = label?.innerText;
      expect(shown, key).toBe(notes[who]);
      expect(label?.dataset.enforcement, key).toBe(who);
      if (shown?.startsWith("Enforced by")) enforced.push(key);
    }
  }
  render(null, row);
  row.remove();

  const checked = new Set<string>();
  const b = browser.parsePolicy({ org: "org", policy: { browser: { httpsOnly: true, blockedDomains: ["bad.example"], downloads: "block" } } });
  expect(browser.blockFor("http://ok.example", {}, b)?.why).toBe("https_only");
  expect(browser.blockFor("https://bad.example", {}, b)?.why).toBe("blocked_domain");
  expect(browser.downloadVerdict(b).rule).toBe("block");
  checked.add("browser");
  const d = dashboard.parsePolicy({ org: "org", policy: { dashboard: { inlineApprovals: "off", startPage: "newtab" } } });
  expect(d.startPage).toBe("newtab");
  expect(dashboard.resolveInline(d.inlineApprovals, true)).toEqual({ on: false, lockedByOrg: true });
  checked.add("dashboard");

  const tests = [...new Set(decisions.map(([, test]) => test).filter((t): t is string => !!t && !checked.has(t)))];
  const output = await runReaderTests(tests);
  for (const test of tests) {
    expect(output, test).toMatch(new RegExp("test (?:\\w+::)*" + test + " \\.\\.\\. ok"));
    checked.add(test);
  }
  expect(enforced.sort()).toEqual(decisions.flatMap(([who, test, names]) => who !== "warn" && test && checked.has(test) ? names : []).sort());
}, 600_000);

// Shells started by editors and CI runners often lack rustup's bin directory, so cargo would fail with ENOENT.
function cargoEnv() {
  const cargoBin = join(process.env.CARGO_HOME ?? join(homedir(), ".cargo"), "bin");
  return { ...process.env, PATH: [process.env.PATH, cargoBin].filter(Boolean).join(delimiter) };
}

// File-backed output also works in sandboxes that prohibit Node's socket-backed child pipes.
async function runReaderTests(tests: string[]) {
  const dir = await mkdtemp(join(tmpdir(), "ac4-"));
  const path = join(dir, "cargo.log");
  const log = await open(path, "w");
  try {
    const code = await new Promise<number | null>((resolve, reject) => {
      const proc = spawn("cargo", ["test", "--offline", "--color", "never", "-p", "mini-host", "-p", "mini-caps", "--lib", "--", "every_key_has_one_label_and_none_is_honest", ...tests], {
        stdio: ["ignore", log.fd, log.fd],
        env: cargoEnv(),
      });
      proc.once("error", reject);
      proc.once("close", resolve);
    });
    const output = await readFile(path, "utf8");
    expect(code, output).toBe(0);
    return output;
  } finally {
    await log.close();
    await rm(dir, { recursive: true });
  }
}

// Adapter for Teamboard's real app token in its opt-in rehearsal.
import { MiniApiError } from "@mini/sdk";
import { guardedHostFixture } from "../../../tools/e2e/guarded-host-fixture";

export async function coverageHostFixture(binary: string) {
  const host = await guardedHostFixture(binary, "dev.mini.teamboard", (code, message, status) =>
    new MiniApiError(code as MiniApiError["code"], message, status));
  const teamboard = (runtime: Awaited<ReturnType<typeof host.open>>) => ({ ...runtime, teamboard:runtime.appRequest });
  return { open: async () => teamboard(await host.open()), restart: async () => teamboard(await host.restart()), close: host.close };
}

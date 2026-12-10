// UPD-07, Where your data lives: the pure words. The platform comes from the folder's own path where it can, the usual place
// matches crates/mini-host/src/lib.rs `default_profile_dir`, and the steps never name a path the host did not give.
import { describe, expect, it } from "vitest";
import { DELETE_LOSES, NO_DELETE_BUTTON, NO_PATH, UNINSTALL_KEEPS, deviceName, folderOs, isUsualPlace, profileSource, removeSteps } from "./dataLocationModel";

describe("folderOs", () => {
  it("reads Windows from a drive letter or a UNC path, whatever the shell runs on", () => {
    expect(folderOs("C:\\Users\\ana\\AppData\\Roaming\\Mini", "mac")).toBe("windows");
    expect(folderOs("D:/mini-data", "linux")).toBe("windows");
    expect(folderOs("\\\\server\\share\\Mini", "other")).toBe("windows");
  });
  it("reads a Mac from /Users/ or a Library folder", () => {
    expect(folderOs("/Users/ana/Library/Application Support/Mini", "linux")).toBe("mac");
    expect(folderOs("/Volumes/x/Library/Mini", "other", true)).toBe("mac");
  });
  it("takes the shell's own platform for other absolute paths, but not over Relay", () => {
    expect(folderOs("/home/ana/.local/share/mini", "linux")).toBe("linux");
    expect(folderOs("/tmp/mini-home", "mac")).toBe("mac");
    expect(folderOs("/home/ana/.local/share/mini", "linux", true)).toBe("unix");
    expect(folderOs("/srv/mini", "windows")).toBe("unix");
    expect(folderOs("/srv/mini", "other")).toBe("unix");
  });
});

describe("isUsualPlace and profileSource", () => {
  it("knows each platform's usual place, with or without a trailing slash", () => {
    expect(isUsualPlace("/Users/ana/Library/Application Support/Mini", "mac")).toBe(true);
    expect(isUsualPlace("/Users/ana/Library/Application Support/Mini/", "mac")).toBe(true);
    expect(isUsualPlace("/home/ana/.local/share/mini", "linux")).toBe(true);
    expect(isUsualPlace("/data/xdg/mini", "linux")).toBe(true);
    expect(isUsualPlace("C:\\Users\\ana\\AppData\\Roaming\\Mini", "windows")).toBe(true);
    expect(isUsualPlace("/Users/ana/mini-test", "mac")).toBe(false);
    expect(isUsualPlace("/tmp/elsewhere", "linux")).toBe(false);
    expect(isUsualPlace("D:\\data", "windows")).toBe(false);
    expect(isUsualPlace("/srv/mini", "unix")).toBe(true);
    expect(isUsualPlace("/srv/other", "unix")).toBe(false);
  });
  it("says the folder is the usual place and how MINI_HOME changes it", () => {
    const s = profileSource("/home/ana/.local/share/mini", "linux");
    expect(s).toContain("usual place");
    expect(s).toContain("MINI_HOME");
    expect(s).not.toContain("not the usual");
  });
  it("says a folder elsewhere was chosen at start, naming the usual place, without claiming which way", () => {
    const s = profileSource("/tmp/mini-home", "mac");
    expect(s).toContain("not the usual place (~/Library/Application Support/Mini)");
    expect(s).toContain("MINI_HOME or --profile");
  });
});

describe("removeSteps", () => {
  it("starts with quitting Mini and copying the path, on every platform", () => {
    for (const os of ["mac", "windows", "linux", "unix"] as const) {
      const steps = removeSteps(os);
      expect(steps[0]).toMatch(/^Quit Mini/);
      expect(steps[1]).toContain("Copy path");
      expect(steps.join(" ")).not.toContain("log folder");
    }
  });
  it("uses each platform's own file manager", () => {
    expect(removeSteps("mac").join(" ")).toContain("Go to Folder");
    expect(removeSteps("windows").join(" ")).toContain("File Explorer");
    expect(removeSteps("windows").join(" ")).toContain("Recycle Bin");
    expect(removeSteps("linux").join(" ")).toContain("Ctrl+L");
    expect(removeSteps("unix").join(" ")).toContain("On macOS");
  });
  it("adds the log folder only when the host reported one, and never writes a path", () => {
    const steps = removeSteps("linux", "/home/ana/.local/state/mini/logs");
    expect(steps.at(-1)).toContain("log folder");
    expect(steps.join(" ")).not.toContain("/home/ana");
  });
});

it("says plainly what uninstalling keeps, what deleting loses, and that there is no delete button", () => {
  expect(UNINSTALL_KEEPS).toContain("keeps this folder");
  expect(UNINSTALL_KEEPS).toContain("--uninstall");
  expect(DELETE_LOSES).toContain("cannot be undone");
  expect(DELETE_LOSES).toContain("chats");
  expect(NO_DELETE_BUTTON).toContain("remove the folder by hand");
  expect(NO_PATH).toContain("did not report");
});

it("names the device, or the computer Mini runs on over Relay", () => {
  expect(deviceName("mac", false)).toBe("this Mac");
  expect(deviceName("linux", false)).toBe("this computer");
  expect(deviceName("mac", true)).toBe("the computer Mini runs on");
});

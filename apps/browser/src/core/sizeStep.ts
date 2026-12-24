// Windows counts file sizes in steps of 1,024 and writes them KB, MB, GB, so a download reads the same here as in File
// Explorer. macOS and Linux file managers count in steps of 1,000.
import { platformKind, type PlatformKind } from "@mini/kit/src/platform";

export const sizeStep = (platform: PlatformKind = platformKind()): 1000 | 1024 => (platform === "windows" ? 1024 : 1000);

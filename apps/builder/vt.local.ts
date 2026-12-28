import { mergeConfig } from "vitest/config";
import c from "./vite.config";
export default mergeConfig(c as object, { server: { fs: { strict: false } } });

// Lets `node --test` resolve the "@/..." alias from tsconfig, so tests can load
// modules that import each other the way the app does. Node strips the types
// itself; this only maps "@/x" to src/x(.ts|.tsx).
import { registerHooks } from "node:module";
import { statSync } from "node:fs";

const src = new URL("../src/", import.meta.url);
const isFile = (url) => {
  try {
    return statSync(url).isFile();
  } catch {
    return false;
  }
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const base = new URL(specifier.slice(2), src).href;
      for (const ext of ["", ".ts", ".tsx", "/index.ts"]) {
        const url = new URL(base + ext);
        if (isFile(url)) return { url: url.href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
});

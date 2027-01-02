import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
// @ts-expect-error type error without @types/node package
import { readFileSync } from "node:fs";

const pkgJson = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8")
) as { version: string };

export default defineConfig({
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(pkgJson.version),
  },
  test: {
    environment: "happy-dom",
    pool: "vmThreads",
    include: ["src-ui/**/*.{test,spec}.{ts,tsx}"],
  },
});

import { defineConfig } from "vitest/config";
import path from "node:path";
import os from "node:os";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    // isolated data dir so tests never touch data/store.json
    env: { AIHAS_DATA_DIR: path.join(os.tmpdir(), `aihas-test-${process.pid}`), OPENAI_API_KEY: "" },
    fileParallelism: false,
    coverage: { provider: "v8", all: false, include: ["src/lib/**/*.ts"], exclude: ["src/lib/types.ts"], reporter: ["text-summary", "html"], thresholds: { statements: 70, functions: 70 } },
  },
});

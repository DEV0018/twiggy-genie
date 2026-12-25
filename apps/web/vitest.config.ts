import path from "node:path";
import { defineConfig } from "vitest/config";
export default defineConfig({ oxc: { jsx: { runtime: "automatic" } }, resolve: { alias: { "@": path.resolve(__dirname) } }, test: { environment: "jsdom", globals: true } } as never);

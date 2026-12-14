// Bundles the extension into dist/ and the planner into dist-cli/. esbuild ships with Vite.
import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";

rmSync("dist", { recursive: true, force: true });
mkdirSync("dist", { recursive: true });
cpSync("extension/static", "dist", { recursive: true });

const common = { bundle: true, target: "firefox142", logLevel: "info", legalComments: "none" };
await build({ ...common, entryPoints: ["extension/src/background.ts", "extension/src/popup.ts"], outdir: "dist", format: "esm" });
await build({ ...common, entryPoints: ["extension/src/capture.ts"], outfile: "dist/capture.js", format: "iife" });
await build({ ...common, entryPoints: ["tools/plan-cli.ts"], outfile: "dist-cli/plan.mjs", format: "esm", platform: "node", target: "node22" });

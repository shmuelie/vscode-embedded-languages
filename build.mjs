// @ts-check
import fs from "fs";
import path from "path";
import esbuild from "esbuild";
import { autoEnv } from "esbuild-plugin-auto-env";

const browserBackendPlugin = {
  name: "browser-temp-file-backend",
  /** @param {import("esbuild").PluginBuild} build */
  setup(build) {
    build.onResolve({ filter: /^\.\/temp-file-backend$/ }, () => ({
      path: path.resolve("src/temp-file-backend.browser.ts"),
    }));
  },
};

const nodeResult = await esbuild.build({
  entryPoints: ["src/extension.ts"],
  bundle: true,
  platform: "node",
  outfile: "dist/extension.js",
  minify: true,
  metafile: true,
  alias: {
    "@package": "../package.json",
  },
  external: ["vscode", "../package.json"],
  plugins: [autoEnv()],
});

const browserResult = await esbuild.build({
  entryPoints: ["src/extension.ts"],
  bundle: true,
  platform: "browser",
  format: "cjs",
  outfile: "dist/extension.browser.js",
  minify: true,
  metafile: true,
  alias: {
    "@package": "./package.json",
  },
  external: ["vscode"],
  plugins: [autoEnv(), browserBackendPlugin],
});

console.log(esbuild.analyzeMetafileSync(nodeResult.metafile, { color: true }));
console.log(
  esbuild.analyzeMetafileSync(browserResult.metafile, { color: true }),
);

const stats = {};
for (const metafile of [nodeResult.metafile, browserResult.metafile]) {
  for (const [output, value] of Object.entries(metafile.outputs)) {
    stats[output] = value.bytes;
  }
}

fs.writeFileSync("stats.json", JSON.stringify(stats));

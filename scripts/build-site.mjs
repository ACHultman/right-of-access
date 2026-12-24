#!/usr/bin/env node
// Builds the static web app into site/: one HTML file, one script, one
// stylesheet, one icon. No runtime dependencies, nothing loaded from anywhere else.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { build } from "esbuild";

const root = fileURLToPath(new URL("..", import.meta.url));
const out = `${root}site`;
const pkg = JSON.parse(readFileSync(`${root}package.json`, "utf8"));
let commit = process.env.GITHUB_SHA ?? "";
if (!commit) {
  try {
    commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    commit = "unknown";
  }
}
commit = commit.slice(0, 12);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
await build({
  entryPoints: [`${root}web/app.ts`],
  outfile: `${out}/app.js`,
  bundle: true,
  format: "esm",
  target: ["es2022"],
  minify: true,
  legalComments: "none",
  define: { __BUILD__: JSON.stringify({ version: pkg.version, commit }) },
  logLevel: "warning",
});
for (const file of ["index.html", "styles.css", "icon.svg"]) copyFileSync(`${root}web/${file}`, `${out}/${file}`);
const law = JSON.parse(readFileSync(`${root}src/data/law.json`, "utf8"));
// What the deployed-site check compares against the commit it expects.
writeFileSync(`${out}/version.json`, `${JSON.stringify({ name: pkg.name, version: pkg.version, commit, lawReadOn: law.readOn }, null, 2)}\n`);
// GitHub Pages runs Jekyll unless told not to.
writeFileSync(`${out}/.nojekyll`, "");
console.log(`site/ built: ${pkg.name} ${pkg.version} (${commit})`);

#!/usr/bin/env node
// Smoke test: the bundled example must keep scoring 21 (before) and 96
// (after), as the README promises. Zero dependencies, Node >= 18.
//
//   node scripts/test.mjs
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const audit = join(root, "skills", "launchscore", "scripts", "audit.mjs");

const cases = [
  { label: "before", dir: join(root, "examples", "before", "jsonpeek"), score: 21 },
  { label: "after", dir: join(root, "examples", "after", "jsonpeek"), score: 96 },
];

let failed = false;
for (const { label, dir, score } of cases) {
  const out = execFileSync(process.execPath, [audit, dir, "--json", "--no-write"], {
    encoding: "utf8",
  });
  const result = JSON.parse(out);
  const problems = [];
  if (result.score !== score) problems.push(`score ${result.score}, expected ${score}`);
  // The examples live inside this repo, so the GitHub checks cannot run
  // and the score must be reported as partial.
  if (result.partial !== true) problems.push(`partial ${result.partial}, expected true`);
  if (problems.length > 0) {
    failed = true;
    console.error(`FAIL ${label}: ${problems.join("; ")}`);
  } else {
    console.log(`ok ${label}: score ${result.score}, partial ${result.partial}`);
  }
}

if (failed) process.exit(1);
console.log("smoke test passed");

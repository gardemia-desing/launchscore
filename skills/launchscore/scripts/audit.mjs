#!/usr/bin/env node
// Launchscore launch-readiness audit. Zero dependencies, Node >= 18.
// Usage: node audit.mjs [repo-path] [--json] [--badge] [--strict] [--no-write] [--help]
//   --badge   print only a Markdown shields.io badge with the score, for pasting into a README
//   --strict  count GitHub checks that could not run (no gh / no remote) as failed

import { readFileSync, existsSync, readdirSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve, dirname, basename, relative } from "node:path";
import { execFileSync } from "node:child_process";

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith("--")));
const repo = resolve(args.find((a) => !a.startsWith("--")) ?? ".");
const asJson = flags.has("--json");
const write = !flags.has("--no-write");
const strict = flags.has("--strict");

const KNOWN_FLAGS = ["--json", "--badge", "--strict", "--no-write", "--help", "-h"];
if (flags.has("--help") || args.includes("-h")) {
  console.log("Usage: node audit.mjs [repo-path] [--json] [--badge] [--strict] [--no-write]\n" +
    "  --json      print the full result as JSON\n" +
    "  --badge     print only a Markdown shields.io badge with the score\n" +
    "  --strict    count GitHub checks that could not run as failed\n" +
    "  --no-write  do not write the report file into the repo");
  process.exit(0);
}
for (const f of flags) {
  if (!KNOWN_FLAGS.includes(f)) console.error(`Unknown flag ignored: ${f} (see --help)`);
}

if (!existsSync(repo)) {
  console.error(`Path not found: ${repo}`);
  process.exit(1);
}

// ---------- helpers ----------
const files = safe(() => readdirSync(repo), []);
const findFile = (re) => files.find((f) => re.test(f));

function safe(fn, fallback) {
  try { return fn(); } catch { return fallback; }
}
function run(cmd, cmdArgs) {
  return execFileSync(cmd, cmdArgs, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 20000 }).trim();
}

const readmeName = findFile(/^readme(\.(md|markdown|mdx|rst|txt))?$/i);
// Windows checkouts often have CRLF line endings; normalise so every check sees the same text.
const readme = readmeName ? readFileSync(join(repo, readmeName), "utf8").replace(/\r\n/g, "\n") : "";
const lines = readme.split(/\r?\n/);
const head = (n) => lines.slice(0, n).join("\n");

// Strip code blocks / html comments for prose analysis
const prose = readme.replace(/```[\s\S]*?```/g, "").replace(/<!--[\s\S]*?-->/g, "");
const words = prose.split(/\s+/).filter((w) => /\w/.test(w)).length;
const headings = [...readme.matchAll(/^#{1,4}\s+(.+)$/gm)].map((m) => m[1].toLowerCase());
if (/\.rst$/i.test(readmeName ?? "")) {
  for (let i = 1; i < lines.length; i++) {
    const underline = lines[i].trimEnd();
    if (!/^([=~^"'*-])\1*$/.test(underline)) continue;
    const title = lines[i - 1].trimEnd();
    if (/^\S/.test(title) && underline.length >= [...title].length) {
      headings.push(title.toLowerCase());
    }
  }
}
const hasHeading = (re) => headings.some((h) => re.test(h));

// ---------- checks ----------
const checks = [];
function check(id, weight, label, fn) {
  let res;
  try { res = fn(); } catch (e) { res = { status: "skipped", note: String(e.message || e) }; }
  if (typeof res === "boolean") res = { status: res ? "pass" : "fail" };
  checks.push({ id, weight, label, ...res });
}

check("readme", 5, "README exists", () =>
  readmeName ? { status: "pass", note: readmeName } : { status: "fail", fix: "Add a README.md — it is your landing page." });

check("one_liner", 8, "Clear one-liner near the top", () => {
  if (!readme) return { status: "fail", fix: "Write a one-line pitch under the title." };
  // first prose line in the first 30 lines that is not a heading/badge/image/html
  const candidate = lines.slice(0, 30).map((l) => l.trim()).find((l) =>
    l && !l.startsWith("#") && !/^(\[!\[|!\[|<|\||```|---|===)/.test(l) && /[a-zа-я]{3,}/i.test(l));
  if (!candidate) return { status: "fail", fix: "Add a bold one-liner (≤ 12 words) right under the title." };
  const plain = candidate.replace(/<[^>]*>/g, "").replace(/[*_`>]/g, "").replace(/\s+/g, " ").trim();
  const n = plain.split(/\s+/).length;
  // ≤ 15 words passes; the advice is ≤ 12, with a little slack for names and punctuation.
  if (n > 25) return { status: "warn", score: 0.5, note: `${n} words: "${plain.slice(0, 80)}…"`, fix: "Cut the one-liner to ≤ 12–15 words." };
  if (n > 15) return { status: "warn", score: 0.75, note: `${n} words: "${plain.slice(0, 80)}…"`, fix: "Tighten the one-liner to ≤ 12–15 words." };
  return { status: "pass", note: `"${plain.slice(0, 100)}"` };
});

check("visual", 15, "Demo GIF / image / video above the fold", () => {
  const top = head(40);
  const media = /!\[[^\]]*\]\([^)]+\)|<img\s|<video\s|user-attachments\/assets|\.(gif|png|jpe?g|webp|svg|mp4|webm)\b/i;
  // an <img> explicitly sized to 200px or less is a logo, not a demo
  const isSmall = (match, rest) => /^<img/i.test(match) &&
    [...(rest.match(/^<img[^>]*>/i)?.[0] ?? "").matchAll(/\s(?:width|height)=["']?(\d+)(?:px)?["'\s/>]/gi)].some((m) => Number(m[1]) <= 200);
  // ignore badge-only images (shields etc.)
  const imgs = [...top.matchAll(/(?:!\[[^\]]*\]\(([^)]+)\)|<img[^>]+src=["']([^"']+)["']|<video[^>]+src=["']([^"']+)["'])/gi)]
    .map((m) => ({ url: m[1] || m[2] || m[3] || "", small: isSmall(m[0], top.slice(m.index)) }))
    .filter(({ url: u }) => !/shields\.io|badge|badgen|img\.shields|actions\/workflows|codecov|npmjs\.com\/badge/i.test(u));
  const demos = imgs.filter(({ url, small }) => !small && !/logo|icon|banner|header|wordmark/i.test(url));
  if (demos.length) return { status: "pass", note: demos[0].url };
  if (imgs.length) return { status: "warn", score: 0.5, note: imgs[0].url, fix: "A logo isn't a demo — add a GIF/screenshot of the tool in action under the logo." };
  if (media.test(top) && /user-attachments/.test(top)) return { status: "pass" };
  const anyLater = /!\[[^\]]*\]\((?![^)]*shields)[^)]+\)|<img\s/i.test(readme);
  return anyLater
    ? { status: "warn", score: 0.4, fix: "Move the demo GIF/screenshot into the first screen (top ~25 lines)." }
    : { status: "fail", fix: "Add a 10–20 s demo GIF or hero screenshot right under the one-liner." };
});

check("quickstart", 12, "Copy-paste quick start near the top", () => {
  // blocks that start in the first 90 lines, even if they end below
  const limit = head(90).length;
  const blocks = [...readme.matchAll(/```[^\n`]*\n([\s\S]*?)```/g)].filter((m) => m.index < limit).map((m) => m[1]);
  const cmd = /(^|\n)\s*(\$\s*)?(npx|npm (i|install)|pnpm|yarn|bunx?|pip3? install|pipx|uvx?|cargo (install|add)|go (install|get)|brew install|(sudo )?(apt(-get)?|dnf|yum) install|(sudo )?pacman -S|docker (run|compose)|curl\s|git clone|deno|gem install|composer require|dotnet add|claude plugin|\/plugin|winget|scoop)/i;
  const hit = blocks.find((b) => cmd.test(b));
  if (hit) {
    const n = hit.split(/\n/).filter((l) => l.trim() && !l.trim().startsWith("#")).length;
    return n <= 4 ? { status: "pass", note: `${n} command line(s)` }
      : { status: "warn", score: 0.6, note: `${n} lines`, fix: "Shrink the quick start to ≤ 3 lines; move the rest to a <details> block." };
  }
  if (blocks.length) return { status: "warn", score: 0.4, fix: "Make the first code block an install/run command." };
  return { status: "fail", fix: "Add a ```bash block with a 1–3 line install + run command near the top." };
});

check("substance", 5, "README has enough substance", () =>
  words >= 250 ? { status: "pass", note: `${words} words` }
    : words >= 100 ? { status: "warn", score: 0.5, note: `${words} words`, fix: "Add a Why / Examples / How it works section." }
    : { status: "fail", note: `${words} words`, fix: "README is too thin — add why, examples and how it works." });

check("examples", 5, "Usage / examples section", () =>
  hasHeading(/usage|example|how to|how it works|what it does|getting started|quick ?start|demo|tutorial|использ|пример/)
    ? true : { status: "fail", fix: "Add an ## Examples section with 2–4 real use cases." });

check("comparison", 4, "Why / comparison with alternatives", () =>
  hasHeading(/why|compar|vs\.?|alternative|motivation|features|зачем|почему|сравн/)
    ? true : { status: "fail", fix: "Add ## Why (3–5 benefit bullets) or a comparison table vs alternatives." });

check("license", 8, "License file", () =>
  findFile(/^(license|licence|copying)([._-]|$)/i) ? true : { status: "fail", fix: "Add a LICENSE (MIT is the most star-friendly)." });

check("contributing", 3, "Contributing guide", () =>
  findFile(/^contributing/i) || existsSync(join(repo, ".github", "CONTRIBUTING.md")) || hasHeading(/contribut/)
    ? true : { status: "fail", fix: "Add CONTRIBUTING.md (short is fine) so people know how to help." });

check("links", 6, "No broken relative links/images in README", () => {
  if (!readme) return { status: "skipped" };
  const refs = [...readme.matchAll(/(?:\]\(|src=["'])(?!https?:|mailto:|#|data:|\/\/)([^)"'\s#?]+)/g)].map((m) => m[1]);
  const broken = [...new Set(refs)].filter((r) => !existsSync(join(repo, decodeURIComponent(r))));
  return broken.length ? { status: "fail", note: broken.slice(0, 5).join(", "), fix: `Fix ${broken.length} broken relative link(s).` } : { status: "pass", note: `${refs.length} checked` };
});

// ---------- GitHub checks (need gh + GitHub remote) ----------
let gh = null;
let ghReason = "";
// A folder inside another repo must not inherit that repo's GitHub metadata.
const sameDir = (a, b) => process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
const top = safe(() => resolve(run("git", ["rev-parse", "--show-toplevel"])), "");
const isRoot = top && sameDir(top, repo);
const remote = isRoot ? safe(() => run("git", ["remote", "get-url", "origin"]), "") : "";
const slug = (remote.match(/github\.com[:/]([^/]+\/[^/.\s]+?)(\.git)?$/) || [])[1];
if (top && !isRoot) ghReason = "folder is inside another git repo, not its root";
else if (!slug) ghReason = "no GitHub remote";
else {
  gh = safe(() => JSON.parse(run("gh", ["repo", "view", slug, "--json",
    "description,homepageUrl,repositoryTopics,stargazerCount,hasIssuesEnabled,latestRelease,usesCustomOpenGraphImage,isPrivate"])), null);
  if (!gh) ghReason = "gh not installed/authenticated or repo not accessible";
}
const ghCheck = (id, weight, label, fn) =>
  check(id, weight, label, () => (gh ? fn(gh) : { status: "skipped", unavailable: true, note: ghReason }));

ghCheck("description", 5, "GitHub description set", (g) =>
  g.description ? { status: "pass", note: g.description } : { status: "fail", fix: `gh repo edit ${slug} --description "<one-liner>"` });

ghCheck("topics", 6, "≥ 5 GitHub topics", (g) => {
  const t = (g.repositoryTopics || []).map((x) => x.name ?? x.topic?.name ?? x);
  return t.length >= 5 ? { status: "pass", note: t.join(", ") }
    : { status: t.length ? "warn" : "fail", score: t.length / 5, note: `${t.length} topic(s)`, fix: `gh repo edit ${slug} --add-topic a,b,c,d,e` };
});

ghCheck("homepage", 3, "Homepage / demo URL set", (g) =>
  g.homepageUrl ? { status: "pass", note: g.homepageUrl } : { status: "fail", fix: `gh repo edit ${slug} --homepage <demo, docs or package page>` });

ghCheck("social_preview", 6, "Custom social preview image", (g) =>
  g.usesCustomOpenGraphImage ? true : { status: "fail", fix: "Upload a 1280×640 image: repo Settings → General → Social preview." });

// version from the package metadata, so an existing project isn't told to release v0.1.0
function projectVersion() {
  const read = (f) => safe(() => readFileSync(join(repo, f), "utf8"), "");
  return safe(() => JSON.parse(read("package.json")).version, null)
    ?? (read("pyproject.toml") || read("Cargo.toml")).match(/^version\s*=\s*["']([^"']+)["']/m)?.[1]
    ?? "0.1.0";
}
ghCheck("release", 5, "Tagged release", (g) =>
  g.latestRelease ? { status: "pass", note: g.latestRelease.tagName } : { status: "fail", fix: `gh release create v${projectVersion()} -R ${slug} --generate-notes` });

ghCheck("good_first_issues", 4, "'good first issue' issues open", (g) => {
  if (!g.hasIssuesEnabled) return { status: "fail", fix: "Enable Issues in repo settings." };
  const n = safe(() => JSON.parse(run("gh", ["issue", "list", "-R", slug, "--label", "good first issue", "--state", "open", "--json", "number"])).length, 0);
  return n >= 3 ? { status: "pass", note: `${n} open` }
    : { status: n ? "warn" : "fail", score: n / 3, note: `${n} open`, fix: "Open 3–5 small issues labeled 'good first issue'." };
});

// A red CI badge on the first screen hurts more than no badge. Neutral (skipped) when there is no badge.
ghCheck("ci_badge", 4, "CI badge in README is green", () => {
  const badges = [...readme.matchAll(/github\.com\/([\w.-]+\/[\w.-]+)\/actions\/workflows\/([\w.-]+)\/badge\.svg(?:\?([^)"'\s]*))?/g)];
  if (!badges.length) return { status: "skipped", note: "no Actions badge in README" };
  const red = [];
  for (const [, repoSlug, workflow, query = ""] of badges) {
    const branch = new URLSearchParams(query.replace(/&amp;/g, "&")).get("branch");
    const runArgs = ["run", "list", "-R", repoSlug, "--workflow", workflow, "--limit", "1", "--json", "conclusion"];
    if (branch) runArgs.push("--branch", branch);
    const last = safe(() => JSON.parse(run("gh", runArgs))[0], null);
    if (last && ["failure", "timed_out", "startup_failure"].includes(last.conclusion)) red.push(`${workflow}${branch ? `@${branch}` : ""}`);
  }
  return red.length
    ? { status: "warn", score: 0.25, note: `last run failed: ${red.join(", ")}`,
        fix: `The CI badge in the README is red (${red.join(", ")}): fix the workflow, or remove the badge until it is green.` }
    : { status: "pass", note: `${badges.length} badge(s)` };
});

// ---------- score ----------
const scoreOf = (c) => (c.status === "pass" ? 1 : c.status === "warn" ? (c.score ?? 0.5) : 0);
// A check skipped because it does not apply (e.g. no CI badge) never counts.
// A check skipped because it could not run (no gh) is left out of the score by default,
// but the coverage is reported, and --strict counts it as failed.
const unavailable = checks.filter((c) => c.unavailable);
const scored = checks.filter((c) => c.status !== "skipped" || (strict && c.unavailable));
const maxW = scored.reduce((s, c) => s + c.weight, 0);
const got = scored.reduce((s, c) => s + c.weight * scoreOf(c), 0);
const score = maxW ? Math.round((got / maxW) * 100) : 0;
const applicableW = checks.filter((c) => c.status !== "skipped" || c.unavailable).reduce((s, c) => s + c.weight, 0);
const checkedW = checks.filter((c) => c.status !== "skipped").reduce((s, c) => s + c.weight, 0);
const coverage = applicableW ? Math.round((checkedW / applicableW) * 100) : 100;
const partial = !strict && unavailable.length > 0;
const fixes = checks
  .filter((c) => c.status === "fail" || c.status === "warn")
  .sort((a, b) => b.weight * (1 - scoreOf(b)) - a.weight * (1 - scoreOf(a)))
  .map((c) => ({ id: c.id, impact: Math.round(c.weight * (1 - scoreOf(c))), fix: c.fix }));

const grade = score >= 90 ? "Ready to launch" : score >= 75 ? "Almost ready" : score >= 50 ? "Needs work" : "Not launch-ready";
// keep the first score, so "before → after" survives re-runs
const reportFile = join(repo, "launch", "audit.json");
const earlier = safe(() => JSON.parse(readFileSync(reportFile, "utf8")), null);
const firstScore = earlier?.firstScore ?? earlier?.score ?? score;
const result = {
  // basename only: audit.json may be committed, so never store absolute local paths
  repo: basename(repo), github: slug ?? null, stars: gh?.stargazerCount ?? null, score, grade,
  firstScore, strict, partial, coverage,
  skipped: checks.filter((c) => c.status === "skipped").map((c) => c.id),
  checks, topFixes: fixes.slice(0, 5), generatedAt: new Date().toISOString(),
};

if (write) {
  safe(() => { mkdirSync(dirname(reportFile), { recursive: true }); writeFileSync(reportFile, JSON.stringify(result, null, 2)); }, null);
}

// shields.io static badge, e.g. ![Launch Score](https://img.shields.io/badge/launch%20score-96%2F100-brightgreen)
const badgeColor = score >= 90 ? "brightgreen" : score >= 75 ? "green" : score >= 50 ? "yellow" : "red";
const badge = `![Launch Score](https://img.shields.io/badge/launch%20score-${score}%2F100-${badgeColor})`;

if (flags.has("--badge")) {
  if (partial) console.error(`Note: ${unavailable.length} GitHub check(s) could not run (${ghReason}); this badge covers ${coverage}% of the checks. Log in to gh or use --strict for a full score.`);
  console.log(badge);
} else if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else {
  const tty = process.stdout.isTTY;
  const c = (code, s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
  const icon = { pass: c(32, "✔"), warn: c(33, "▲"), fail: c(31, "✘"), skipped: c(90, "–") };
  const bar = (p) => "█".repeat(Math.round(p / 5)) + "░".repeat(20 - Math.round(p / 5));
  console.log(`\n  🚀 Launch Score\n`);
  console.log(`  ${c(1, `${score}/100`)}  ${bar(score)}  ${grade}${partial ? c(33, `  (partial: ${coverage}% of checks ran)`) : ""}`);
  console.log(`  ${relative(process.cwd(), repo) || basename(repo)}${slug ? `  (github.com/${slug}${gh ? `, ★ ${gh.stargazerCount}` : ""})` : ""}\n`);
  if (firstScore !== score) console.log(`  First audit: ${firstScore} → now: ${score}\n`);
  for (const ch of checks) {
    const note = ch.note ? c(90, `  ${ch.note}`) : "";
    console.log(`  ${icon[ch.status]} ${ch.label.padEnd(44)} ${String(ch.weight).padStart(2)}pt${note}`);
  }
  if (fixes.length) {
    console.log(`\n  Top fixes:`);
    fixes.slice(0, 5).forEach((f, i) => console.log(`  ${i + 1}. [+${f.impact}] ${f.fix}`));
  }
  if (partial) console.log(c(33, `\n  Partial score: ${unavailable.length} GitHub check(s) could not run (${ghReason}).\n  It covers ${checkedW} of ${applicableW} pts (${coverage}%). Use --strict to count them as failed.`));
  else if (strict && unavailable.length) console.log(c(90, `\n  Strict: ${unavailable.length} GitHub check(s) that could not run counted as failed (${ghReason}).`));
  console.log(c(90, `\n  README badge: ${badge}`));
  console.log("");
}

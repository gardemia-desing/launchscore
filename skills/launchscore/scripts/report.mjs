#!/usr/bin/env node
// Launchscore post-launch report from GitHub traffic. Zero dependencies, Node >= 18.
// Needs the gh CLI, logged in with push access to the repo (GitHub only shows traffic to those).
// Usage: node report.mjs [repo-path] [--json] [--no-write] [--help]
//   Writes launch/report.md: visitors vs new stars per day, conversion, referrers, top pages,
//   and a verdict (distribution problem vs positioning problem) for the next launch.

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { execFileSync } from "node:child_process";

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith("--")));
const repo = resolve(args.find((a) => !a.startsWith("--")) ?? ".");
const asJson = flags.has("--json");
const write = !flags.has("--no-write");

const KNOWN_FLAGS = ["--json", "--no-write", "--help", "-h"];
if (flags.has("--help") || args.includes("-h")) {
  console.log("Usage: node report.mjs [repo-path] [--json] [--no-write]\n" +
    "  --json      print the full result as JSON\n" +
    "  --no-write  do not write launch/report.md into the repo\n" +
    "Needs gh logged in with push access to the repo (GitHub traffic is private to maintainers).");
  process.exit(0);
}
for (const f of flags) {
  if (!KNOWN_FLAGS.includes(f)) console.error(`Unknown flag ignored: ${f} (see --help)`);
}
if (!existsSync(repo)) fail(`Path not found: ${repo}`);

// Thresholds from references/launch-plan.md
const LOW_CONVERSION = 0.03; // below 3% → the first screen isn't convincing
const GOOD_CONVERSION = 0.05; // 5–15% is healthy
const MIN_SAMPLE = 50; // fewer unique visitors than this and conversion is noise
const LOW_TRAFFIC = 300; // unique visitors in 14 days; below this the launch wasn't seen much
const MAX_STAR_PAGES = 30; // 3 000 most recent stars at most; enough for a 14-day window of a young repo

function fail(msg) {
  console.error(msg);
  process.exit(1);
}
function run(cmd, cmdArgs) {
  return execFileSync(cmd, cmdArgs, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 30000, maxBuffer: 64 * 1024 * 1024 }).trim();
}
function api(path, extra = []) {
  try {
    return JSON.parse(run("gh", ["api", ...extra, path]));
  } catch (e) {
    if (e.code === "ENOENT") fail("gh CLI not found. Install it from https://cli.github.com and run `gh auth login`.");
    const err = String(e.stderr || e.message || e);
    if (/HTTP 403|Must have push access/i.test(err)) fail(`GitHub refused ${path}: traffic needs push access to the repo.`);
    fail(`gh api ${path} failed: ${err.trim().split("\n")[0]}`);
  }
}

// ---------- which repo ----------
const remote = (() => { try { return run("git", ["remote", "get-url", "origin"]); } catch { return ""; } })();
const slug = (remote.match(/github\.com[:/]([^/]+\/[^/.\s]+?)(\.git)?$/) || [])[1];
if (!slug) fail("No GitHub remote named origin in this repo.");
try { run("gh", ["auth", "status"]); } catch { fail("gh is not logged in. Run `gh auth login` first."); }

// ---------- data ----------
const meta = api(`repos/${slug}`);
const views = api(`repos/${slug}/traffic/views`);
const clones = api(`repos/${slug}/traffic/clones`);
const referrers = api(`repos/${slug}/traffic/popular/referrers`);
const paths = api(`repos/${slug}/traffic/popular/paths`);

// Traffic covers the last 14 days. Count stars given in the same window, newest pages first.
const day = (iso) => iso.slice(0, 10);
const windowDays = views.views.map((v) => day(v.timestamp));
const since = windowDays[0] ?? new Date(Date.now() - 13 * 864e5).toISOString().slice(0, 10);
const totalStars = meta.stargazers_count;
const lastPage = Math.max(1, Math.ceil(totalStars / 100));
const starDays = [];
// The stargazers API lists oldest first and stops at page 400, so past 40 000 stars
// the newest ones can't be read and the per-day star count is left out.
const starsReadable = lastPage <= 400;
let starsComplete = starsReadable;
for (let page = starsReadable ? lastPage : 0, n = 0; page >= 1; page--, n++) {
  if (n >= MAX_STAR_PAGES) { starsComplete = false; break; }
  const batch = api(`repos/${slug}/stargazers?per_page=100&page=${page}`, ["-H", "Accept: application/vnd.github.star+json"]);
  const dates = batch.map((s) => day(s.starred_at));
  starDays.push(...dates.filter((d) => d >= since));
  if (dates.length && dates[0] < since) break; // older than the window: done
}
const starsByDay = starDays.reduce((m, d) => ((m[d] = (m[d] || 0) + 1), m), {});
const newStars = starDays.length;

// ---------- numbers ----------
const daily = views.views.map((v) => ({ date: day(v.timestamp), views: v.count, visitors: v.uniques, stars: starsByDay[day(v.timestamp)] || 0 }));
const uniques = views.uniques; // unique visitors over the whole window (not the sum of daily uniques)
const conversion = uniques ? newStars / uniques : null;
const peak = daily.reduce((p, d) => (d.visitors > (p?.visitors ?? -1) ? d : p), null);
const refTotal = referrers.reduce((s, r) => s + r.uniques, 0);
const refs = referrers.map((r) => ({ source: r.referrer, visitors: r.uniques, views: r.count, share: refTotal ? r.uniques / refTotal : 0 }));

let verdict;
if (!uniques) verdict = { kind: "no_traffic", text: "No visitors in the last 14 days. Nobody has seen the launch yet: post it (see launch/plan.md)." };
else if (uniques < MIN_SAMPLE)
  verdict = { kind: "distribution", text: `Only ${uniques} visitor(s): too few to judge the README. It's a distribution problem first: the launch hasn't been seen yet (see launch/plan.md).` };
else if (uniques < LOW_TRAFFIC && (conversion ?? 0) >= LOW_CONVERSION)
  verdict = { kind: "distribution", text: `Few visitors (${uniques}) but they convert (${pct(conversion)}). It's a distribution problem: try other channels, another time slot, or an article (Habr, dev.to).` };
else if ((conversion ?? 0) < LOW_CONVERSION)
  verdict = { kind: "positioning", text: `Visitors don't star (${pct(conversion)} of ${uniques}). It's a positioning/README problem: rework the one-liner and the demo, then relaunch with the next release.` };
else if (conversion < GOOD_CONVERSION)
  verdict = { kind: "ok", text: `Conversion ${pct(conversion)} is acceptable but below the healthy 5–15%. Sharpen the first screen before the next launch.` };
else verdict = { kind: "healthy", text: `Healthy: ${uniques} visitors, ${pct(conversion)} starred. Double down on the referrers that worked and plan the next release as the next launch.` };

function pct(x) {
  return x == null ? "n/a" : `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`;
}

const result = {
  github: slug, since, until: windowDays.at(-1) ?? null, totalStars, newStars, starsComplete,
  views: views.count, uniques, clones: clones.count, cloners: clones.uniques,
  conversion, peak, daily, referrers: refs, paths: paths.map((p) => ({ path: p.path, visitors: p.uniques, views: p.count })),
  verdict, generatedAt: new Date().toISOString(),
};

// ---------- markdown ----------
const bar = (n, max) => "█".repeat(max ? Math.round((n / max) * 20) : 0);
const maxVisitors = Math.max(1, ...daily.map((d) => d.visitors));
const md = [
  `# Post-launch report — ${slug}`,
  "",
  `GitHub traffic for ${since} → ${result.until ?? "today"} (GitHub keeps 14 days). Generated ${result.generatedAt.slice(0, 16).replace("T", " ")} UTC.`,
  "",
  `| | |`,
  `|---|---|`,
  `| Unique visitors | **${uniques}** (${views.count} views) |`,
  `| New stars | **${newStars}**${starsComplete ? "" : starsReadable ? " (at least; only the latest 3 000 stars were read)" : " (unknown: GitHub can't list the newest stars past 40 000)"} — ${totalStars} total |`,
  `| Visitor → star conversion | **${pct(conversion)}** (healthy: 5–15%) |`,
  `| Clones | ${clones.count} by ${clones.uniques} people |`,
  peak ? `| Peak day | ${peak.date}: ${peak.visitors} visitors, ${peak.stars} stars |` : "",
  "",
  `## Verdict`,
  "",
  verdict.text,
  "",
  `## Day by day`,
  "",
  "```",
  ...daily.map((d) => `${d.date}  ${String(d.visitors).padStart(5)} visitors  ${String(d.stars).padStart(4)}★  ${bar(d.visitors, maxVisitors)}`),
  "```",
  "",
  `## Where visitors came from`,
  "",
  refs.length ? "| Referrer | Visitors | Share |\n|---|--:|--:|\n" + refs.map((r) => `| ${r.source} | ${r.visitors} | ${pct(r.share)} |`).join("\n") : "_No referrers recorded._",
  "",
  "GitHub lists only the top 10 referrers. `news.ycombinator.com`, `reddit.com`, `t.co` (X), `lobste.rs`, `habr.com` map to the launch posts; `github.com` is mostly Trending, search and profiles.",
  "",
  `## Most visited pages`,
  "",
  paths.length ? "| Page | Visitors |\n|---|--:|\n" + paths.map((p) => `| ${p.path} | ${p.uniques} |`).join("\n") : "_No pages recorded._",
  "",
  `## Next launch`,
  "",
  "- Put the next post where the top referrer came from; drop channels that brought nobody.",
  "- If the README page got visitors but few stars, re-run `audit.mjs` and rework the first screen.",
  "- Ship the next release within a week and treat it as the next launch moment.",
  "",
].join("\n");

if (write) {
  const out = join(repo, "launch", "report.md");
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, md);
}

if (asJson) console.log(JSON.stringify(result, null, 2));
else {
  console.log(`\n  📈 Post-launch report — ${slug}  (${since} → ${result.until ?? "today"})\n`);
  console.log(`  ${uniques} visitors · ${newStars} new stars · conversion ${pct(conversion)}`);
  if (refs.length) console.log(`  Top referrers: ${refs.slice(0, 3).map((r) => `${r.source} (${r.visitors})`).join(", ")}`);
  console.log(`\n  ${verdict.text}`);
  if (write) console.log(`\n  Written: launch/report.md`);
  console.log("");
}

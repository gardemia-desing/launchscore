#!/usr/bin/env node
// Renders a demo GIF and a social preview with render.mjs and checks size and length.
// Needs Chrome/Edge, ffmpeg and ffprobe. Usage: node scripts/test-render.mjs [out-dir]
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = resolve(process.argv[2] ?? "render-test");
const skill = join(root, "skills", "launchscore");
mkdirSync(out, { recursive: true });
const render = (...args) => process.stdout.write(execFileSync(process.execPath, [join(skill, "scripts", "render.mjs"), ...args], { encoding: "utf8" }));
const probe = (file, entries) => execFileSync("ffprobe", ["-v", "error", "-show_entries", entries, "-of", "csv=p=0", file], { encoding: "utf8" }).trim();
const expect = (what, got, ok) => { console.log(`${ok ? "ok" : "FAIL"} ${what}: ${got}`); if (!ok) process.exitCode = 1; };

const scene = join(out, "demo.json"), gif = join(out, "demo.gif");
writeFileSync(scene, JSON.stringify({
  title: "~/projects/jsonpeek", cwd: join(root, "examples", "after", "jsonpeek"),
  steps: [
    { run: "node index.js sample.json", show: "npx jsonpeek sample.json" },
    // the home folder must come out as ~, colours must survive
    { run: `node -p "'\\u001b[32mhome: ' + require('os').homedir() + '\\u001b[0m'"`, show: "pwd" },
  ],
}));
render("demo", scene, gif);
expect("gif size", probe(gif, "stream=width,height"), probe(gif, "stream=width,height") === "960,544");
const seconds = Number(probe(gif, "format=duration"));
expect("gif length", `${seconds} s`, seconds > 6 && seconds < 9);

// the green word is small: it must not be lost to the 256-colour palette
const rgb = execFileSync("ffmpeg", ["-v", "error", "-sseof", "-0.3", "-i", gif, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { maxBuffer: 1 << 26 });
let green = 0;
for (let i = 0; i < rgb.length; i += 3) if (Math.abs(rgb[i] - 0xa6) < 12 && Math.abs(rgb[i + 1] - 0xe3) < 12 && Math.abs(rgb[i + 2] - 0xa1) < 12) green++;
expect("coloured text", `${green} green pixels`, green >= 20);

const page = join(out, "social.html"), png = join(out, "social.png");
const fill = { NAME: "jsonpeek", OWNER: "you", ONE_LINER: "See the shape of any JSON file in one second.", COMMAND: "npx jsonpeek response.json", LICENSE: "MIT" };
writeFileSync(page, readFileSync(join(skill, "assets", "social-preview.html"), "utf8").replace(/\{\{(\w+)\}\}/g, (m, k) => fill[k] ?? m));
render("social", page, png);
expect("social preview size", probe(png, "stream=width,height"), probe(png, "stream=width,height") === "1280,640");

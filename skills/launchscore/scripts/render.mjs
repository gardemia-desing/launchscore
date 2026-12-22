#!/usr/bin/env node
// Launchscore renderer: images for a launch without VHS or Playwright. Zero npm dependencies, Node >= 18.
//
//   node render.mjs demo   launch/demo.json            launch/demo.gif             needs Chrome/Edge + ffmpeg
//   node render.mjs social launch/social-preview.html  launch/social-preview.png   needs Chrome/Edge
//
// demo.json: { "title": "~/projects/app", "cwd": ".", "steps": [{ "run": "node app.js", "show": "app", "hold": 2 }] }
//   run   command that is really executed; its output is what the GIF shows
//   show  what is typed on screen, if it should differ from `run` (e.g. the installed command name)
//   hold  seconds to stay on the output (default 2; the last step stays at least 3)
// Only render a demo.json you wrote or read: its commands run on this machine.

import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [mode, input, output] = process.argv.slice(2);
if (!["demo", "social"].includes(mode) || !input || !output) {
  console.log("Usage: node render.mjs demo <demo.json> <out.gif>\n       node render.mjs social <page.html> <out.png>\n" +
    "Set CHROME_PATH if Chrome, Chromium or Edge is not found.");
  process.exit(mode === "--help" || mode === "-h" ? 0 : 1);
}
const fail = (msg) => { throw new Error(msg); };

function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const win = [process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA].filter(Boolean)
    .flatMap((d) => [join(d, "Google/Chrome/Application/chrome.exe"), join(d, "Microsoft/Edge/Application/msedge.exe")]);
  const mac = ["Google Chrome", "Chromium", "Microsoft Edge"].map((n) => `/Applications/${n}.app/Contents/MacOS/${n}`);
  const file = [...(process.platform === "win32" ? win : mac)].find((p) => existsSync(p));
  if (file) return file;
  const names = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge"];
  return names.find((n) => spawnSync(n, ["--version"], { stdio: "ignore" }).status === 0)
    ?? fail("Chrome, Chromium or Edge not found. Install one or set CHROME_PATH.");
}

const tmp = mkdtempSync(join(tmpdir(), "launchscore-"));
let profiles = 0;
function screenshot(chrome, html, png, width, height) {
  return new Promise((ok, no) => {
    const child = spawn(chrome, ["--headless", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1",
      "--no-first-run", `--user-data-dir=${join(tmp, `profile${profiles++}`)}`, `--window-size=${width},${height}`,
      `--screenshot=${resolve(png)}`, pathToFileURL(resolve(html)).href], { stdio: "ignore", timeout: 60000 });
    child.on("error", no);
    child.on("exit", () => existsSync(png) ? ok() : no(new Error(`Chrome made no image for ${html}`)));
  });
}

// ---------- terminal output → html ----------
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const COLORS = ["#6c7686", "#ff7b72", "#a6e3a1", "#f9c97a", "#8ec8ff", "#d2a8ff", "#7ee0d6", "#e6e8ee"];
function ansiToHtml(text) {
  let color = "", bold = false, html = "";
  for (const part of text.split(/(\x1b\[[\d;]*m)/)) {
    const sgr = part.match(/^\x1b\[([\d;]*)m$/);
    if (!sgr) { if (part) html += color || bold ? `<span style="color:${color || "inherit"};font-weight:${bold ? 700 : 400}">${esc(part)}</span>` : esc(part); continue; }
    for (const n of (sgr[1] || "0").split(";").map(Number)) {
      if (n === 0) { color = ""; bold = false; }
      else if (n === 1) bold = true;
      else if (n === 22) bold = false;
      else if (n === 39) color = "";
      else if (n >= 30 && n <= 37) color = COLORS[n - 30];
      else if (n >= 90 && n <= 97) color = COLORS[n - 90];
    }
  }
  return html;
}
function clean(text) {
  // never show the user's home folder (it contains their name) in a public image
  const home = homedir();
  for (const h of new Set([home, home.replace(/\\/g, "/"), home.replace(/\\/g, "\\\\")])) text = text.replaceAll(h, "~");
  return text.replace(/\r\n/g, "\n")
    .replace(/\x1b\][^\x07]*\x07/g, "").replace(/\x1b\[[\d;?]*[A-Za-ln-z]/g, "") // cursor moves, titles
    .split("\n").map((l) => l.slice(l.lastIndexOf("\r", l.length - 2) + 1).replace(/\r$/, "")).join("\n") // progress bars: last state
    .replace(/^\n+|\s+$/g, "");
}

async function demo() {
  if (spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status !== 0) fail("ffmpeg not found. Install it from https://ffmpeg.org.");
  const chrome = findChrome();
  const scene = JSON.parse(readFileSync(input, "utf8"));
  if (!scene.steps?.length) fail("demo.json needs at least one step.");
  const W = 1200, H = 680, PER_SHEET = 12;

  const frames = []; // [html, seconds]
  const prompt = '<span class="p">$</span> ', cursor = '<span class="cur"></span>';
  let done = "";
  scene.steps.forEach((step, i) => {
    console.log(`Running: ${step.run}`);
    const r = spawnSync(step.run, { shell: true, cwd: resolve(scene.cwd ?? "."), encoding: "utf8", timeout: 60000,
      env: { ...process.env, FORCE_COLOR: "1", CLICOLOR_FORCE: "1", PYTHONIOENCODING: "utf-8" } });
    if (r.status !== 0 && !step.allowFail) fail(`Step ${i + 1} failed (${r.error?.code ?? `exit ${r.status}`}): ${step.run}\n${clean(r.stderr || r.stdout || "")}`);
    const typed = step.show ?? step.run;
    for (let n = 0; n < typed.length; n += 2) frames.push([done + prompt + esc(typed.slice(0, n)) + cursor, n ? 0.08 : 0.5]);
    frames.push([done + prompt + esc(typed) + cursor, 0.4]);
    const last = i === scene.steps.length - 1;
    const out = ansiToHtml(clean(`${r.stdout}${step.allowFail ? r.stderr : ""}`));
    done += `${prompt}${esc(typed)}\n${out}${out ? "\n" : ""}\n`;
    frames.push([done + prompt + cursor, Math.max(step.hold ?? 2, last ? 3 : 0)]);
  });

  // Several frames share one tall page, so Chrome starts once per sheet instead of once per frame.
  const css = `*{box-sizing:border-box}body{margin:0;background:#0b0d12}.f{width:${W}px;height:${H}px;padding:24px;overflow:hidden}
.w{height:100%;border:1px solid #2a303c;border-radius:14px;background:#161a22;overflow:hidden;display:flex;flex-direction:column}
.b{flex:none;height:42px;display:flex;align-items:center;gap:8px;padding:0 18px;border-bottom:1px solid #222836;font:15px system-ui,sans-serif;color:#7f8ea3}
.b i{width:12px;height:12px;border-radius:50%}.b b{margin:auto;font-weight:500;transform:translateX(-30px)}
.t{flex:1;min-height:0;margin:16px 26px;overflow:hidden;display:flex;flex-direction:column-reverse}
pre{margin:0 0 auto;font:21px/1.45 "Cascadia Mono","JetBrains Mono",Menlo,Consolas,"DejaVu Sans Mono",monospace;color:#e6e8ee;white-space:pre-wrap;overflow-wrap:anywhere}
.p{color:#7f8ea3}.cur{display:inline-block;width:11px;height:22px;background:#e6e8ee;vertical-align:-4px}`;
  const bar = `<div class="b"><i style="background:#ff5f57"></i><i style="background:#febc2e"></i><i style="background:#28c840"></i><b>${esc(scene.title ?? "")}</b></div>`;
  const sheets = [];
  for (let i = 0; i < frames.length; i += PER_SHEET) sheets.push(frames.slice(i, i + PER_SHEET));
  const work = sheets.map((sheet, s) => async () => {
    const page = join(tmp, `s${s}.html`), png = join(tmp, `s${s}.png`);
    writeFileSync(page, `<!doctype html><meta charset="utf-8"><style>${css}</style>` +
      sheet.map(([html]) => `<div class="f"><div class="w">${bar}<div class="t"><pre>${html}</pre></div></div></div>`).join(""));
    await screenshot(chrome, page, png, W, H * PER_SHEET);
    const r = spawnSync("ffmpeg", ["-v", "error", "-i", png, "-vf", `untile=1x${PER_SHEET}`, "-frames:v", String(sheet.length), "-start_number", String(s * PER_SHEET), join(tmp, "f%04d.png")], { encoding: "utf8" });
    if (r.status !== 0) fail(`ffmpeg could not split the frames: ${r.stderr}`);
  });
  await Promise.all(Array.from({ length: 3 }, async () => { while (work.length) await work.shift()(); }));

  const name = (i) => `file 'f${String(i).padStart(4, "0")}.png'`;
  writeFileSync(join(tmp, "list.txt"), frames.map(([, sec], i) => `${name(i)}\nduration ${sec}`).join("\n") + `\n${name(frames.length - 1)}\n`);
  const seconds = frames.reduce((sum, [, sec]) => sum + sec, 0);
  mkdirSync(dirname(resolve(output)), { recursive: true });
  // A GIF has 256 colours and rare ones lose to shades of grey, so a short coloured word would turn grey.
  // The palette (not the picture) gets a strip with every terminal colour to keep them all.
  const swatches = [...COLORS, "#ff5f57", "#febc2e", "#28c840"]
    .map((c, i) => `drawbox=x=${i * 80}:y=ih-80:w=80:h=80:c=0x${c.slice(1)}:t=fill`).join(",");
  const gif = spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "concat", "-i", join(tmp, "list.txt"), "-vf",
    `fps=12.5,scale=960:-2:flags=lanczos,split[a][b];[a]pad=iw:ih+80,${swatches},palettegen=stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`,
    "-t", String(seconds), "-loop", "0", resolve(output)], { encoding: "utf8" });
  if (gif.status !== 0) fail(`ffmpeg could not write the GIF: ${gif.stderr}`);
  console.log(`${output}: ${seconds.toFixed(1)} s, ${Math.round(statSync(output).size / 1024)} KB`);
  if (seconds > 20) console.log("Longer than 20 s: shorten the commands or the holds.");
  console.log("Look at the GIF before publishing: no names, paths, tokens or private data should be visible.");
}

async function social() {
  const html = readFileSync(input, "utf8");
  const left = [...new Set(html.replace(/\/\*[\s\S]*?\*\//g, "").match(/\{\{\w+\}\}/g) ?? [])];
  if (left.length) fail(`Fill in the placeholders first: ${left.join(", ")}`);
  mkdirSync(dirname(resolve(output)), { recursive: true });
  rmSync(output, { force: true });
  await screenshot(findChrome(), input, output, 1280, 640);
  console.log(`${output}: 1280×640. Upload it at repo Settings → General → Social preview.`);
}

try {
  await (mode === "demo" ? demo() : social());
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  try { rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* Chrome may still hold a file */ }
}

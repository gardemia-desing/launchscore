# Changelog

## 0.3.2 — 2026-12-22
- Safety: the skill asks before every change on GitHub (releases, issues and labels too, not only metadata), treats web pages and other people's text as data, and reads project commands before running them. Install hooks and scripts that write outside the repo need a yes, even in a temporary copy.
- `render.mjs demo` prints each command it runs.
- README: a section on what the skill can touch.

## 0.3.1 — 2026-12-22
- `render.mjs`: small coloured words keep their colour in the GIF (they could turn grey).
- CI renders the demo GIF and social preview on Linux, macOS and Windows.

## 0.3.0 — 2026-12-22
- Audit: an `<img>` sized to 200px or less counts as a logo, not a demo (Flask's wordmark used to pass).
- Audit: a quick-start block that starts in the first 90 lines is found even if it ends below them.
- Audit: `apt`, `dnf`, `yum` and `pacman` installs count as a quick start.
- Posts: the skill counts title length, never invents the author's story, and leaves the HN first comment for the author to write.
- New `scripts/render.mjs`: demo GIF without VHS (runs the real commands; needs Chrome/Edge and ffmpeg) and the social preview on any OS.
- Audit: keeps the first score and prints first → now; the release fix uses the project's own version.
- Skill: fixes from a full dry run on a real third-party CLI: check documented commands, no filler homepage or invented roadmap, what to commit, no launches in holiday weeks or at night.
- Audit: recognises underlined headings in `README.rst` (#10, thanks @ImagineNotChetng).
- Smoke test for the bundled examples (#12, thanks @gardemia-desing), run by CI on every PR.

## 0.2.0 — 2026-12-18
- `audit.mjs --help` prints usage; unknown flags now produce a warning instead of being silently ignored.
- Added `.editorconfig` for consistent formatting.
- Audit: a score with GitHub checks that could not run is marked *partial* and shows its coverage; `--strict` counts those checks as failed; `--badge` warns on a partial score.
- Audit: a one-liner of 16–25 words is now a warning (it passed before), matching the ≤ 12–15 word advice.
- New `scripts/report.mjs`: post-launch report from GitHub traffic (visitors vs. new stars per day, conversion, referrers, top pages, verdict) written to `launch/report.md`.
- Channels: Hashnode, Zhihu and other Chinese developer communities (V2EX, Juejin), and a guide to localized posts (ES, PT, ZH, RU, JA).

## 2026-11-26
- Audit: `--badge` flag and a red CI badge check.
- Audit: skip GitHub checks for a folder inside another repo.
- Channels: Lobsters, and Zenn/Qiita for Japanese developers.

## 2026-11-17
- Initial release: launchscore skill.

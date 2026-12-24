# Stream 03: video renderer (`media/render`)

Turns an output folder holding `scene-plan.json` + `asset-manifest.json` (and the voice WAVs / visual files they reference) into, in the same folder:

- `video.mp4`: 1920x1080, 30 fps, H.264 + AAC, built with [Remotion](https://www.remotion.dev)
- `captions.srt`: from the voice word timings, at most 2 lines of up to 42 characters per cue
- `render-report.json`: checked with `validateRenderReport` (`renderer: remotion`, sha256 of video and captions, `ai_disclosure_required` copied from the manifest, `human_review.status: PENDING`, `publishing_allowed: false`)

This is its own npm package, so the root Next.js app's dependencies stay as they are. All versions are pinned exactly.

## Install and run
```
cd media/render
npm ci                       # remotion, @remotion/bundler, @remotion/renderer 4.0.540, react 19.3.1, @fontsource/inter
cd ../..
node media/tools/make-sample-manifest.mjs media/fixtures/plan-salt-blood-pressure.english.json <out>   # placeholder folder
node media/render/render.mjs <out>                         # full 1080p render + report
node media/render/render.mjs <out> --scale 0.5             # quick draft (960x540): draft-video.mp4 + draft-captions.srt, no report; allowed while reviews are pending
node media/render/render.mjs <out> --no-burned-captions    # captions only in captions.srt
node media/render/render.mjs <out> --stills 2000,30000,285000   # PNGs in <out>/stills/, no video
```
The first run downloads Chrome Headless Shell (about 130 MB) for Remotion. ffmpeg and ffprobe come with Remotion (`@remotion/compositor-*`), so no system ffmpeg is needed. Exit code 2 means the folder was refused.

Unit tests (`render.test.mjs`) run from the repo root without this package installed: `npm test` or `node --test media/render/*.test.mjs`.

## What it refuses
The renderer runs nothing until the plan hash is intact, `validateAssetManifest(manifest, plan, {baseDir})` passes (files exist and match their sha256, overlays are approved lines, voice says exactly the narration), and the manifest is `ASSETS_READY`. Any visual still `PENDING` or `REVISE` stops it.

## What appears on screen
Only these:
- each visual's `overlay` items, exactly as given;
- the closing scene: the plan `disclaimer` and the `plan.sources` titles;
- the captions, which are the voice's own `words` regrouped into short phrases (no word added, dropped or changed);
- two fixed labels: `Educational — not medical advice` (small, top left, whole video) and `Sources` (above the source list). They are listed in `render-report.json` under `on_screen_text.fixed_renderer_text`.

Scene headings, visual cues and anything else in the plan are not drawn.

## Layout
- Visual types: CARD = `background.color` (default `#12324a`) with a soft vignette, text colour picked for contrast; IMAGE = full-frame cover with a slow 5% zoom and a dark gradient under any overlay; VIDEO = muted clip, cover, 55% black scrim; CHART = the image fitted inside the safe area, overlay text above it.
- Each visual fades in over 0.5 s on top of the previous one (the previous stays on screen for those 0.5 s), and overlay text rises in gently.
- Typography: Inter (bundled from `@fontsource/inter`, no network), sizes stepped by text length (92/76 px title, 80/68/58/50 px overlays, 40 px disclaimer, 19-26 px sources), max text width 1500 px, title-safe side margins of 150 px, top 130 px (corner label), bottom 220 px kept clear for captions.
- Burned-in captions: one line of up to 42 characters, 44 px white on 78% black, bottom centre. `--no-burned-captions` turns them off.
- Timing: scene `i` starts at frame `round(sum of earlier duration_ms * fps / 1000)`, so rounding never builds up; total frames = `round(total_ms * fps / 1000)`. Each scene's voice WAV starts at the scene start.

## Files
- `render.mjs`: CLI; stages only the referenced files into a temporary public folder, bundles `src/`, renders, writes captions, probes the result with Remotion's ffprobe, writes and validates the report.
- `lib/captions.mjs`, `lib/timeline.mjs`, `lib/folder.mjs`: pure logic (cues, SRT, frame math, input props, refusal, report). No Remotion imports.
- `src/`: the Remotion composition (`HealthVideo`), driven entirely by input props.

## Remotion licence (checked on remotion.dev, 24 Nov 2026)
Remotion is not open source. It uses its own licence (https://www.remotion.dev/docs/license, with pricing and FAQ pages linked from there):
- **Free License**: individuals, and companies or teams of **up to 3 people** in total headcount. Commercial use and automated rendering are allowed. Non-profits and anyone evaluating Remotion before commercial use also qualify. No account is needed.
- **Company License**: required above 3 people. "Remotion for Creators" costs $25 per month per seat. "Remotion for Automators" costs $0.01 per render, billed in blocks of 1,000, with a $100 per month minimum. It covers automated or batch rendering through `renderMedia()`/`renderStill()`, which is what this pipeline does. Enterprise starts at $500 per month.
- A Remotion licence does not cover codec patent fees (H.264, AAC).
- Re-check the current terms before production use, and when the team grows past 3 people.

## Known limits
- A VIDEO visual shorter than its slot is not looped. Stream 02 should supply clips at least as long as the visual's `start_ms..end_ms` range.
- `--scale` below 1 is for drafts only: it writes `draft-video.mp4` and `draft-captions.srt`, never `render-report.json`, and leaves any final `video.mp4` and its report untouched. A draft may be made while voices or visuals are still PENDING review (watching it is part of the review); every other check still applies, and the full-size render still needs every review PASS.

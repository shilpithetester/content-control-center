# Media pipeline (Streams 02 and 03)

Turns a finished, research-only script (Agent 06, `READY_FOR_AGENT07`) into a video. Three streams, joined only by these files:

```
Stream 01  Agents 01-06 ──► script dossier (READY_FOR_AGENT07)
                              │  media/contracts/scene-plan.mjs  buildScenePlan()
                              ▼
                          scene-plan.json        (one scene per opening / section / closing)
Stream 02  media/studio ──► asset-manifest.json  (voice + visuals per scene, provenance, review)
Stream 03  media/render ──► video.mp4 + captions.srt + render-report.json
```

## Rules every stream must keep
- **No new words.** The voice says exactly the approved narration. Text drawn on screen is an approved on-screen or narration line of that scene, with the same finding IDs (the closing scene may also show the disclaimer and the source titles). `validateAssetManifest` enforces this.
- **No numbers or medical text inside generated images.** Image models misspell and invent. Text is drawn by the renderer from the manifest's `overlay` items.
- **Every asset records where it came from** (`provenance`: provider, licence, prompt for AI, source URL and author for stock) and passes review before the manifest is `ASSETS_READY`.
- **AI disclosure.** `ai_generated_any` is true when any visual is AI-generated, and the render report carries it as `ai_disclosure_required`.
- **Never publishable automatically.** Every contract keeps `publishing_allowed: false`; a person watches the render first.
- **Files are relative paths inside the output folder**, with their sha256, so any stage can re-check them.

## Output folder for one video
```
<out>/scene-plan.json
<out>/asset-manifest.json
<out>/voice/<scene_id>.wav
<out>/visuals/...           (IMAGE / VIDEO / CHART files; CARD needs no file)
<out>/video.mp4  <out>/captions.srt  <out>/render-report.json
```

## Defaults (v1)
Long-form 16:9 (1920x1080, 30 fps), English (Hinglish plans also build), synthetic voice, free or low-cost visuals only: charts and cards drawn from the approved text, stock footage. No AI video yet.

## Commands
```
node media/tools/build-plans.mjs english          # fixtures/plan-*.english.json from fixtures/script-*.json
node media/tools/make-sample-manifest.mjs <plan.json> <out>   # placeholder voice + cards, for building Stream 03
node media/studio/build-assets.mjs <plan.json> <out> [--voice "<name>"] [--rate n] [--pause-ms 600] [--no-stock]
node media/studio/recording-kit.mjs <plan.json> <recordings>      # teleprompter.html, one card per scene
node media/studio/recording-kit.mjs <plan.json> <recordings> --reference <english-plan.json>   # + each line's English version under it, and script-bilingual.txt
node media/studio/build-assets.mjs <plan.json> <out> --recordings <recordings> --speaker "<name>" [--no-stock]
node media/studio/review.mjs <out> --list | --approve <asset_id> --reviewer <name> | --reject <asset_id> --reviewer <name> --notes "why"
node media/tools/hindi-script.mjs media/fixtures/script-<name>.json   # adds a checked Hindi edition (DeepSeek), same code as Agent 06 HINDI
node media/tools/build-plans.mjs hindi            # fixtures/plan-*.hindi.json (only scripts that have Hindi)
node --test media/contracts/*.test.mjs media/studio/*.test.mjs
```

## Hindi (Devanagari) videos
- **Script**: Agent 06 action `HINDI` (app button "Make Hindi script", or `media/tools/hindi-script.mjs` on a fixture) translates the audited English master line by line. Hindi words are in Devanagari, English medical terms stay in Roman letters (BP, sodium...). Every item keeps the English finding IDs and exactly the English numbers; safety words are blocked in Hindi and Hinglish too; an independent audit checks meaning, safety and the Hinglish copy. It saves a new dossier version (old ones are never changed); a failed run saves nothing.
- **Hinglish copy**: every Hindi line has `text_latn`, the same words in Roman letters, word for word (same word count). It is used for the teleprompter's Hinglish toggle and the second caption track.
- **Teleprompter**: `recording-kit.mjs <hindi-plan> <folder> --reference <english-plan>` shows Hindi lines, a Hinglish toggle and the English line under each.
- **Packaging**: the HINDI step also translates the English YouTube packaging (title options, thumbnail text, Short titles) with the same rules and audit; a failing item is dropped, never blocking the script. `hindi-script.mjs --packaging-only` adds it to a fixture while keeping an existing Hindi script word for word.
- **Fixed text**: Hindi plans use a Hindi disclaimer (`DISCLAIMER_HINDI`) and the renderer's Hindi corner label (`HINDI_LABELS`); English and Hinglish plans are unchanged.
- **Render**: Noto Sans Devanagari is loaded next to Inter. A Hindi render writes `captions.srt` (Hindi) and `captions.hi-Latn.srt` (Hinglish, same cue times); both are listed in render-report.json. Upload both to YouTube: the first as Hindi, the second as a second track named "Hinglish".

## Stream 02: media studio (`media/studio`)
- **Voice**: pluggable provider (`voice/provider.mjs`: `listVoices()`, `synthesize(items,{voice})`). Default is free Windows built-in speech (`voice/windows-speech.ps1`, System.Speech via PowerShell), one 16 kHz WAV per scene with word timings from SpeakProgress events. Voice choice is deterministic: en-IN, then en-GB, then en-US, alphabetical by name; `--voice` overrides. Durations are measured from the WAV header; scene `duration_ms` = voice + 600 ms.
- **Own voice (recommended for anything published)**: `recording-kit.mjs` writes a teleprompter page; the presenter records each scene as `<scene_id>.m4a` (or wav, mp3, aac, ogg, opus, webm, flac). `--recordings` converts each file with ffmpeg (bundled with Remotion in media/render, or `$FFMPEG`) to 48 kHz mono, normalises loudness (about -16 LUFS), trims silence to 150 ms each side, and times caption words from the pauses between narration lines (no speech recognition: typically within about 0.2 s, worse where the reader runs two lines together). Every recorded voice starts `review.status: PENDING` (asset id `<scene_id>-voice`): approve it with review.mjs only after listening that it says exactly the approved narration. YouTube's July 2026 monetisation rules exclude synthetic "expert" health narration, so synthetic speech is for drafts.
- **Cards**: per scene, CARD visuals with only approved text (opening: title; sections: on-screen lines; closing: disclaimer, then source titles), evenly timed over the scene, `studio-cards` provenance, review PASS by `studio-rules`.
- **Stock (optional)**: only when `PEXELS_API_KEY` is set, one background VIDEO (`layer: "background"`, `loop: true`) per SECTION scene, query picked from a fixed list of neutral subjects. Stock starts `review.status: PENDING`, so the manifest is `ASSETS_PENDING_REVIEW` until `review.mjs` approves each clip.

Agent 06 v2 (`agent06-script-v2`) writes in a YouTube style (hook opening, viewer-question title, plain words, everyday Hinglish, approved numbers kept as digits) and adds audited **packaging**: title options, thumbnail text and 2-4 Short moments (line ranges inside one section). `buildScenePlan` copies the packaging for its language into `plan.packaging` (never drawn on the video), and the teleprompter lists the options and marks each Short with ✂.

`media/fixtures/script-*.json` are the three real scripts that passed end to end (salt HT-0121, iron HT-0124, diabetes HT-0125), plus `script-salt-blood-pressure-v2.json`, the salt script rewritten by Agent 06 v2 in a local run (its dossier id exists only in the local database).

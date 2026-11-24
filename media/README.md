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
node --test media/contracts/*.test.mjs
```

`media/fixtures/script-*.json` are the three real scripts that passed end to end (salt HT-0121, iron HT-0124, diabetes HT-0125).

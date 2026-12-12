# Motion library

Branded video from data. A planner (Claude) writes a **spec**; the renderer turns it into an MP4. Everything is ours: no Remotion, no per-render license, no network at render time.

```bash
npm run motion -- gallery out/ --scale 0.5          # a still of every template (add --format 1:1 or 16:9)
npm run motion -- still motion/samples/demo.json 1.2 out/f.png
npm run motion -- render motion/samples/demo.json out/demo.mp4 --scale 0.5   # 0.5 = preview, 1 = final
npm run motion -- catalog                           # the library as JSON schemas, for the planner prompt
```
Needs `ffmpeg` and Chromium on the machine. Set `CHROMIUM_PATH` if Playwright's own browser is not installed.

## How it works
- `templates.ts`  the library. A template is a pure function `(props, ctx) -> HTML + CSS keyframes`. Props are a zod schema; the planner is shown it.
- `spec.ts`       a video = segments (seconds long, optional footage underneath) with template elements stacked on top. `validateSpec` checks everything and says what is wrong in plain words.
- `stage.ts`      one segment -> one self-contained HTML page.
- `render.ts`     opens each page in headless Chromium, freezes all CSS animations, seeks to each frame, pipes frames into ffmpeg. Footage segments: graphics are rendered transparent and ffmpeg lays them over the trimmed footage. Segments are joined and a music bed is added.
- `types.ts`      formats (9:16, 1:1, 16:9), the safe zones platforms cover, brand tokens.

Frames are deterministic (same spec, same pixels), which is what lets a render be retried and a preview match the final.

## Add a template
Copy one in `templates.ts`: id, name, description, `kind` (`scene` fills the frame, `overlay` sits on top), a zod `props` schema with `.describe()` on each field, an `example`, `css`, and `html`. Use only CSS keyframes (the `life`, `arrive` helpers), never JS or randomness. It appears in the gallery and the catalog automatically. Escape every string with `esc()`.

## Safety
The spec is written by a model, so it is treated as untrusted. Text is escaped. Footage, music and logo links must be https on an allowed host (`allowedHosts`); local paths and `file://` are refused unless the command line asks for them (`allowLocal`). ffmpeg is limited to file/http(s) protocols.

## Not here yet
Footage audio (footage is silent; the music bed is the only sound), voiceover mixing, a render queue and worker, and posting the finished video. Those are the next step.

## Render worker

Videos the Social agent plans are queued in `crm_render_jobs` (migration 0013). A long-running worker renders them:

```bash
npm run worker        # needs NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, CHROMIUM_PATH if Chromium is not the Playwright default
docker build -f Dockerfile.worker -t opteva-render . && docker run --env-file .env opteva-render
```

Run one worker on any small VM or container host (Fly, Railway, Render). It uploads the MP4 and a poster to the public `motion` Storage bucket and moves the approval card from "Rendering" to ready. It cannot run on Vercel functions.

import { readFileSync } from "node:fs";
import { libraryCatalog } from "./templates";
import { renderGallery, renderStill, renderVideo } from "./render";
import type { Format } from "./types";

const [cmd, ...rest] = process.argv.slice(2);
const flag = (name: string) => { const i = rest.indexOf(`--${name}`); return i >= 0 ? rest.splice(i, 2)[1] : undefined; };
const scale = Number(flag("scale") ?? 1) || 1;
const format = (flag("format") ?? "9:16") as Format;
const opts = { scale, allowLocal: true };
const usage = `Usage:
  motion render <spec.json> <out.mp4> [--scale 0.5]
  motion still <spec.json> <seconds> <out.png> [--scale 0.5]
  motion gallery <dir> [--format 9:16|1:1|16:9]
  motion catalog`;

async function main() {
  if (cmd === "catalog") return console.log(JSON.stringify(libraryCatalog(), null, 2));
  if (cmd === "gallery" && rest[0]) { for (const f of await renderGallery(rest[0], format, opts)) console.log(f); return; }
  if (cmd === "still" && rest[0] && rest[1] && rest[2]) return renderStill(JSON.parse(readFileSync(rest[0], "utf8")), Number(rest[1]), rest[2], opts);
  if (cmd === "render" && rest[0] && rest[1]) {
    const t0 = Date.now(); let last = 0;
    const r = await renderVideo(JSON.parse(readFileSync(rest[0], "utf8")), rest[1], { ...opts, onProgress: (d, t) => { if (Date.now() - last > 2000 || d === t) { last = Date.now(); process.stderr.write(`\r${d}/${t} frames`); } } });
    return console.log(`\n${r.file}: ${r.seconds}s, ${r.frames} frames, rendered in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  }
  console.log(usage); process.exitCode = 1;
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });

import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Inter, inlined into every page so renders look the same on any machine and need no network. Node only. */
let cache: string | null = null;
export function fontCss(): string {
  if (cache) return cache;
  const dir = process.env.MOTION_FONT_DIR ?? join(process.cwd(), "node_modules/@fontsource/inter/files");
  cache = [500, 700, 800].map((wt) => {
    const b64 = readFileSync(join(dir, `inter-latin-${wt}-normal.woff2`)).toString("base64");
    return `@font-face{font-family:'Inter';font-weight:${wt};font-style:normal;src:url(data:font/woff2;base64,${b64}) format('woff2')}`;
  }).join("\n");
  return cache;
}

import { getTemplate, type Template } from "./templates";
import { DIMS, SAFE, type Brand, type Format, type Tone } from "./types";
import type { Segment } from "./spec";

/**
 * Turns one segment into one self-contained HTML page. Pure: no files, no network, no JS in the page.
 * The renderer opens the page, freezes all animations, and seeks them to each frame.
 */
const KEYFRAMES = `
@keyframes fx-in{from{opacity:0}}@keyframes fx-out{to{opacity:0}}
@keyframes rise{from{opacity:0;transform:translateY(.5em)}}@keyframes pop{from{opacity:0;transform:scale(.55)}}
@keyframes slide{from{opacity:0;transform:translateX(-1.4em)}}@keyframes slide-in{from{opacity:0;transform:translateX(-110%)}}@keyframes slide-out{to{opacity:0;transform:translateX(-110%)}}
@keyframes grow-x{from{transform:scaleX(0)}}@keyframes drift{to{transform:translate(9%,14%) scale(1.15)}}@keyframes drift2{to{transform:translate(-10%,-12%) scale(1.2)}}
@keyframes pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.06)}}
@keyframes cap-show{0%{opacity:0;transform:translateY(-50%) scale(.94)}6%{opacity:1;transform:translateY(-50%) scale(1)}94%{opacity:1}100%{opacity:0}}
@keyframes cap-hl{0%{color:#fff;transform:scale(1)}14%,86%{color:var(--accent);transform:scale(1.1)}100%{color:#fff;transform:scale(1)}}`;

const hexOk = (v: string) => /^#[0-9a-fA-F]{6}$/.test(v);

export function baseCss(brand: Brand, format: Format, tone: Tone, fontCss: string, transparent: boolean) {
  const { w, h } = DIMS[format]; const s = SAFE[format];
  const c = (v: string, fb: string) => (hexOk(v) ? v : fb);
  const bg = transparent ? "transparent" : tone === "light" ? "var(--light)" : tone === "brand" ? "linear-gradient(160deg,var(--primary),var(--secondary))" : "var(--dark)";
  return `${fontCss}
:root{--u:${Math.min(w, h) / 100}px;--h:${h}px;--w:${w}px;--top:${s.top}px;--bottom:${s.bottom}px;--side:${s.side}px;--capy:${s.capY};
--primary:${c(brand.primary, "#182b63")};--secondary:${c(brand.secondary, "#185c8d")};--accent:${c(brand.accent, "#30c6cc")};--dark:${c(brand.dark, "#0d1736")};--light:${c(brand.light, "#f8f8f8")}}
*{box-sizing:border-box}html,body{margin:0;padding:0;width:${w}px;height:${h}px;overflow:hidden;background:${bg};font-family:'Inter',system-ui,sans-serif;-webkit-font-smoothing:antialiased}
.el{position:absolute}.el.sc{inset:0}.safe{position:absolute;left:var(--side);right:var(--side);top:var(--top);bottom:var(--bottom);display:flex;flex-direction:column}
.bd{position:absolute;inset:0;overflow:hidden}.bd i,.bd b{position:absolute;border-radius:50%;width:calc(var(--u)*120);height:calc(var(--u)*120)}
.bd i{left:-30%;top:-18%;background:radial-gradient(circle,var(--accent) 0%,transparent 66%);opacity:.26}.bd b{right:-34%;bottom:-20%;background:radial-gradient(circle,var(--secondary) 0%,transparent 66%);opacity:.55}
${KEYFRAMES}`;
}

export function stageHtml(a: { seg: Segment; format: Format; brand: Brand; fontCss: string; transparent: boolean; segIndex: number }): string {
  const { seg, format, brand } = a;
  const { w, h } = DIMS[format];
  const used = new Map<string, Template>();
  const body = seg.elements.map((el, j) => {
    const t = getTemplate(el.template);
    if (!t) return "";
    used.set(t.id, t);
    return t.html(el.props, { id: `s${a.segIndex}e${j}`, at: el.at, dur: el.duration, format, w, h, brand, tone: seg.background });
  }).join("\n");
  return `<!doctype html><html><head><meta charset="utf-8"><style>${baseCss(brand, format, seg.background, a.fontCss, a.transparent)}\n${[...used.values()].map((t) => t.css).join("\n")}</style></head><body>${body}</body></html>`;
}

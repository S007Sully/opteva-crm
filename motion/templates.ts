import { z } from "zod";
import type { Ctx } from "./types";

/**
 * The motion graphics library. A template is a pure function: (props, where-it-sits) -> HTML with CSS animations.
 * Nothing here runs at render time. The renderer freezes every animation and seeks it to each frame, so a template
 * must be deterministic: no JS, no randomness, no network, only CSS keyframes.
 *
 * To add a template: copy one below, give it a zod `props` schema (the model is shown that schema, so describe fields),
 * an `example`, a `css` string, and an `html` function. It then shows up in the gallery and in the planner automatically.
 *
 * Two kinds:
 *   scene    fills the frame (hook, stat, steps, quote, cta). Sits on the segment's background.
 *   overlay  sits on top of footage or a scene (lower third, captions, progress bar).
 */
export type Template<S extends z.ZodType = z.ZodType> = {
  id: string; name: string; description: string; kind: "scene" | "overlay";
  defaultSeconds: number; minSeconds: number;
  /** When, in seconds, the gallery photographs this template. Default: 80% through. */
  previewAt?: number;
  props: S; example: z.infer<S>; css: string;
  html: (p: z.infer<S>, c: Ctx) => string;
};
const def = <S extends z.ZodType>(t: Template<S>) => t;

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ESC[c]);
const n = (x: number) => Number(x.toFixed(3));

/** Fade the whole element in when it starts and out in its last 0.3s. Spread into a style attribute. */
const life = (c: Ctx, inS = 0.45, outS = 0.3) =>
  `animation-name:fx-in,fx-out;animation-duration:${inS}s,${outS}s;animation-delay:${n(c.at)}s,${n(Math.max(c.at, c.at + c.dur - outS))}s;animation-fill-mode:backwards,forwards;animation-timing-function:ease-out,ease-in`;
/** One piece arriving `d` seconds after its element starts. */
const arrive = (c: Ctx, d: number, name = "rise", dur = 0.6) => `animation:${name} ${dur}s cubic-bezier(.2,.8,.2,1) ${n(c.at + d)}s backwards`;
/** Text colors that read on this segment's background. */
const ink = (c: Ctx) => (c.tone === "light" ? c.brand.dark : "#ffffff");
const soft = (c: Ctx) => (c.tone === "light" ? "rgba(13,23,54,.62)" : "rgba(255,255,255,.72)");

/** Words with *highlight* markup: a word starting with * begins the accent color, a word ending with * ends it. */
function words(text: string, c: Ctx, step = 0.11, start = 0.15): string {
  let hl = false;
  return text.trim().split(/\s+/).map((raw, i) => {
    let w = raw;
    if (w.startsWith("*")) { hl = true; w = w.slice(1); }
    const closes = w.endsWith("*");
    if (closes) w = w.slice(0, -1);
    const html = `<span class="w${hl ? " hl" : ""}" style="${arrive(c, start + i * step)}">${esc(w)}</span>`;
    if (closes) hl = false;
    return html;
  }).join(" ");
}
const plain = (t: string) => t.replace(/\*/g, "");

/** Soft drifting color behind a scene. Cheap: gradients only, no blur. */
const backdrop = (c: Ctx) => `<div class="bd"><i style="animation:drift ${n(c.dur + 1)}s linear ${n(c.at)}s both"></i><b style="animation:drift2 ${n(c.dur + 1)}s linear ${n(c.at)}s both"></b></div>`;

export const TEMPLATES = {
  hook: def({
    id: "hook", name: "Hook headline", kind: "scene", defaultSeconds: 3, minSeconds: 1.5,
    description: "Opening line that stops the scroll. Words pop in one by one. Wrap words in *asterisks* to color them, e.g. 'Stop *losing leads* overnight'.",
    props: z.object({ text: z.string().trim().min(2).max(90).describe("The headline. Under 12 words. Use *asterisks* around the words to highlight."), kicker: z.string().trim().max(40).optional().describe("Small label above, e.g. a topic or 'Tip 3'.") }),
    example: { text: "Stop *losing leads* while you sleep", kicker: "Small business tip" },
    css: `.t-hook .safe{align-items:flex-start;justify-content:center}.t-hook .k{font-weight:700;letter-spacing:.14em;text-transform:uppercase;font-size:calc(var(--u)*2.6);color:var(--accent);margin-bottom:calc(var(--u)*3)}
.t-hook h1{margin:0;font-weight:800;line-height:1.04;letter-spacing:-.025em}.t-hook .w{display:inline-block}.t-hook .hl{color:var(--accent)}
.t-hook .rule{height:calc(var(--u)*1.1);background:var(--accent);border-radius:99px;margin-top:calc(var(--u)*4.5);transform-origin:left}`,
    html: (p, c) => {
      const size = plain(p.text).length <= 28 ? 12.5 : plain(p.text).length <= 56 ? 10 : 8;
      return `<section class="el sc t-hook" style="${life(c)}">${backdrop(c)}<div class="safe">
        ${p.kicker ? `<div class="k" style="${arrive(c, 0)}">${esc(p.kicker)}</div>` : ""}
        <h1 style="font-size:calc(var(--u)*${size});color:${ink(c)}">${words(p.text, c)}</h1>
        <div class="rule" style="width:calc(var(--u)*18);animation:grow-x .7s cubic-bezier(.2,.8,.2,1) ${n(c.at + 0.4 + p.text.split(/\s+/).length * 0.11)}s backwards"></div></div></section>`;
    },
  }),

  stat: def({
    id: "stat", name: "Big number", kind: "scene", defaultSeconds: 3.5, minSeconds: 2, previewAt: 2.9,
    description: "One big number that counts up, with a label. Whole numbers only (no commas); use a suffix like k or % for scale, e.g. value 62 suffix '%'.",
    props: z.object({
      value: z.number().int().min(0).max(999_999).describe("The number to count up to. A whole number, 0 to 999999."),
      prefix: z.string().trim().max(4).optional().describe("Before the number, e.g. $."), suffix: z.string().trim().max(6).optional().describe("After the number, e.g. % or k or x."),
      label: z.string().trim().min(2).max(60).describe("What the number means, e.g. 'of leads go to the first business that replies'."),
      caption: z.string().trim().max(90).optional().describe("A small source or note under the label. Only real, given facts."),
    }),
    example: { value: 78, suffix: "%", label: "of customers buy from the first business that replies", caption: "Speed matters" },
    css: `@property --n{syntax:'<integer>';initial-value:0;inherits:false}.t-stat .safe{align-items:flex-start;justify-content:center}
.t-stat .big{font-weight:800;letter-spacing:-.04em;line-height:.95;color:var(--accent);font-variant-numeric:tabular-nums}
.t-stat .cnt{counter-reset:v var(--n)}.t-stat .cnt::after{content:counter(v)}.t-stat .lab{font-weight:700;line-height:1.15;letter-spacing:-.01em}.t-stat .cap{margin-top:calc(var(--u)*2.5);font-weight:500}`,
    html: (p, c) => {
      const len = `${p.prefix ?? ""}${p.value}${p.suffix ?? ""}`.length;
      const size = len <= 4 ? 34 : len <= 6 ? 26 : 19;
      const k = `cnt-${c.id}`;
      return `<section class="el sc t-stat" style="${life(c)}">${backdrop(c)}<style>@keyframes ${k}{from{--n:0}to{--n:${p.value}}}</style><div class="safe">
        <div class="big" style="font-size:calc(var(--u)*${size});${arrive(c, 0.1)}">${esc(p.prefix)}<span class="cnt" style="animation:${k} 1.7s cubic-bezier(.2,.7,.2,1) ${n(c.at + 0.25)}s both"></span>${esc(p.suffix)}</div>
        <div class="lab" style="font-size:calc(var(--u)*5.2);color:${ink(c)};margin-top:calc(var(--u)*3);${arrive(c, 0.7)}">${esc(p.label)}</div>
        ${p.caption ? `<div class="cap" style="font-size:calc(var(--u)*2.8);color:${soft(c)};${arrive(c, 1.1)}">${esc(p.caption)}</div>` : ""}</div></section>`;
    },
  }),

  steps: def({
    id: "steps", name: "Numbered steps", kind: "scene", defaultSeconds: 5, minSeconds: 3,
    description: "Two to four numbered steps that appear one after another. Good for how-tos and processes.",
    props: z.object({
      title: z.string().trim().max(40).optional().describe("Short heading above the steps."),
      steps: z.array(z.string().trim().min(2).max(70)).min(2).max(4).describe("Two to four short steps, each under 10 words."),
    }),
    example: { title: "How it works", steps: ["A lead comes in", "The agent replies in seconds", "You approve the booking"] },
    css: `.t-steps .safe{align-items:flex-start;justify-content:center}.t-steps h2{margin:0 0 calc(var(--u)*5);font-weight:800;letter-spacing:-.02em;line-height:1.05}
.t-steps .row{display:flex;align-items:center;gap:calc(var(--u)*3.2);margin-bottom:calc(var(--u)*3.6)}.t-steps .num{flex:none;width:calc(var(--u)*8);height:calc(var(--u)*8);border-radius:50%;background:var(--accent);color:var(--dark);font-weight:800;display:flex;align-items:center;justify-content:center;font-size:calc(var(--u)*4)}
.t-steps .txt{font-weight:700;line-height:1.15;letter-spacing:-.01em}`,
    html: (p, c) => {
      const gap = Math.min(0.9, Math.max(0.35, (c.dur - 1.6) / p.steps.length));
      return `<section class="el sc t-steps" style="${life(c)}">${backdrop(c)}<div class="safe">
        ${p.title ? `<h2 style="font-size:calc(var(--u)*6.4);color:${ink(c)};${arrive(c, 0)}">${esc(p.title)}</h2>` : ""}
        ${p.steps.map((s, i) => `<div class="row" style="${arrive(c, 0.4 + i * gap, "slide")}"><div class="num">${i + 1}</div><div class="txt" style="font-size:calc(var(--u)*4.8);color:${ink(c)}">${esc(s)}</div></div>`).join("")}</div></section>`;
    },
  }),

  quote: def({
    id: "quote", name: "Testimonial quote", kind: "scene", defaultSeconds: 4.5, minSeconds: 3,
    description: "A customer quote with their name. Only use quotes the business actually received; never invent one.",
    props: z.object({ quote: z.string().trim().min(8).max(180).describe("The exact words of a real customer."), name: z.string().trim().min(2).max(40), role: z.string().trim().max(50).optional().describe("Their job or business.") }),
    example: { quote: "I woke up to three booked appointments I never had to chase.", name: "Dana R.", role: "Salon owner" },
    css: `.t-quote .safe{align-items:flex-start;justify-content:center}.t-quote .mark{font-weight:800;line-height:.7;color:var(--accent);font-size:calc(var(--u)*30);height:calc(var(--u)*12)}
.t-quote blockquote{margin:0;font-weight:700;line-height:1.14;letter-spacing:-.015em}.t-quote .w{display:inline-block}.t-quote .by{margin-top:calc(var(--u)*5);display:flex;flex-direction:column;gap:calc(var(--u)*.8)}`,
    html: (p, c) => {
      const size = p.quote.length <= 70 ? 7.4 : p.quote.length <= 120 ? 6.2 : 5.2;
      const end = 0.5 + p.quote.split(/\s+/).length * 0.07;
      return `<section class="el sc t-quote" style="${life(c)}">${backdrop(c)}<div class="safe">
        <div class="mark" style="${arrive(c, 0, "pop")}">&ldquo;</div>
        <blockquote style="font-size:calc(var(--u)*${size});color:${ink(c)}">${words(p.quote, c, 0.07, 0.35)}</blockquote>
        <div class="by" style="${arrive(c, end)}"><b style="font-size:calc(var(--u)*3.8);color:var(--accent)">${esc(p.name)}</b>${p.role ? `<span style="font-size:calc(var(--u)*2.9);color:${soft(c)}">${esc(p.role)}</span>` : ""}</div></div></section>`;
    },
  }),

  cta: def({
    id: "cta", name: "Call to action end card", kind: "scene", defaultSeconds: 3.5, minSeconds: 2,
    description: "Closing card with one clear action: a headline, a button label and the handle or link. Use it as the last segment.",
    props: z.object({
      headline: z.string().trim().min(2).max(60).describe("What to do next, in a few words. *Asterisks* highlight."),
      button: z.string().trim().min(2).max(24).describe("The button label, e.g. 'Book a free call'."),
      handle: z.string().trim().max(40).optional().describe("Handle, site or phone to show. Defaults to the brand handle."),
    }),
    example: { headline: "Ready to *stop chasing* leads?", button: "Book a free call", handle: "@opteva" },
    css: `.t-cta .safe{align-items:center;justify-content:center;text-align:center}.t-cta h1{margin:0;font-weight:800;line-height:1.05;letter-spacing:-.025em}.t-cta .w{display:inline-block}.t-cta .hl{color:var(--accent)}
.t-cta .btn{display:inline-block;margin-top:calc(var(--u)*6);background:var(--accent);color:var(--dark);font-weight:800;border-radius:99px;padding:calc(var(--u)*2.6) calc(var(--u)*6.5);font-size:calc(var(--u)*4.4)}
.t-cta .handle{margin-top:calc(var(--u)*4);font-weight:600;letter-spacing:.02em}.t-cta .logo{max-height:calc(var(--u)*9);max-width:calc(var(--u)*40);margin-bottom:calc(var(--u)*6)}`,
    html: (p, c) => {
      const handle = p.handle ?? c.brand.handle ?? c.brand.name;
      const t = c.at + 0.5 + p.headline.split(/\s+/).length * 0.11;
      return `<section class="el sc t-cta" style="${life(c)}">${backdrop(c)}<div class="safe">
        ${c.brand.logo ? `<img class="logo" alt="" src="${esc(c.brand.logo)}" style="${arrive(c, 0)}">` : ""}
        <h1 style="font-size:calc(var(--u)*9.4);color:${ink(c)}">${words(p.headline, c)}</h1>
        <div class="btn" style="animation:pop .6s cubic-bezier(.2,.8,.2,1) ${n(t)}s backwards,pulse 1.4s ease-in-out ${n(t + 0.6)}s infinite">${esc(p.button)}</div>
        <div class="handle" style="font-size:calc(var(--u)*3.4);color:${soft(c)};${arrive(c, t - c.at + 0.2)}">${esc(handle)}</div></div></section>`;
    },
  }),

  lower_third: def({
    id: "lower_third", name: "Name tag (lower third)", kind: "overlay", defaultSeconds: 3.5, minSeconds: 2, previewAt: 1.6,
    description: "A name and title bar that slides in over footage. Use when a person first speaks.",
    props: z.object({ name: z.string().trim().min(2).max(40), title: z.string().trim().max(50).optional().describe("Role or business.") }),
    example: { name: "Stephanie Sullivan", title: "Founder, opteva" },
    css: `.t-lt{position:absolute;left:var(--side);bottom:calc(var(--bottom) + var(--u)*3)}.t-lt .bar{display:flex;align-items:stretch;transform-origin:left}
.t-lt .acc{width:calc(var(--u)*1.3);background:var(--accent)}.t-lt .box{background:rgba(13,23,54,.82);padding:calc(var(--u)*2.2) calc(var(--u)*4);display:flex;flex-direction:column;gap:calc(var(--u)*.6)}
.t-lt b{font-weight:800;font-size:calc(var(--u)*4.4);color:#fff;letter-spacing:-.01em}.t-lt span{font-weight:500;font-size:calc(var(--u)*2.9);color:var(--accent)}`,
    html: (p, c) => `<section class="el t-lt" style="animation-name:slide-in,slide-out;animation-duration:.55s,.4s;animation-delay:${n(c.at)}s,${n(Math.max(c.at, c.at + c.dur - 0.4))}s;animation-fill-mode:backwards,forwards;animation-timing-function:cubic-bezier(.2,.8,.2,1),ease-in">
      <div class="bar"><div class="acc"></div><div class="box"><b>${esc(p.name)}</b>${p.title ? `<span>${esc(p.title)}</span>` : ""}</div></div></section>`,
  }),

  captions: def({
    id: "captions", name: "Kinetic captions", kind: "overlay", defaultSeconds: 6, minSeconds: 1, previewAt: 1.8,
    description: "Word-by-word captions that follow the speech, a few words at a time, with the spoken word highlighted. Needs word timings in seconds from the start of the segment.",
    props: z.object({
      words: z.array(z.object({ w: z.string().trim().min(1).max(30), s: z.number().min(0), e: z.number().min(0) })).min(1).max(400).describe("Each spoken word with start (s) and end (e) in seconds from the start of this element."),
      group: z.number().int().min(1).max(5).default(3).describe("Words shown together."),
    }),
    example: { words: [["Reply", 0.1, 0.5], ["to", 0.5, 0.65], ["every", 0.65, 1.0], ["lead", 1.0, 1.4], ["in", 1.5, 1.65], ["seconds", 1.65, 2.2], ["not", 2.4, 2.65], ["hours", 2.65, 3.2]].map(([w, s, e]) => ({ w: w as string, s: s as number, e: e as number })), group: 3 },
    css: `.t-cap{position:absolute;left:var(--side);right:var(--side);top:calc(var(--h)*var(--capy));transform:translateY(-50%);text-align:center}
.t-cap .g{position:absolute;left:0;right:0;top:50%;transform:translateY(-50%);opacity:0;font-weight:800;line-height:1.12;letter-spacing:-.01em;font-size:calc(var(--u)*7.4);text-transform:uppercase;color:#fff;-webkit-text-stroke:calc(var(--u)*.9) var(--dark);paint-order:stroke fill;text-shadow:0 calc(var(--u)*.7) 0 rgba(13,23,54,.55)}
.t-cap .g span{display:inline-block;margin:0 .1em}.t-cap{height:calc(var(--u)*18)}`,
    html: (p, c) => {
      const ws = [...p.words].filter((w) => w.e >= w.s).sort((a, b) => a.s - b.s);
      const groups: typeof ws[] = [];
      for (let i = 0; i < ws.length; i += p.group) groups.push(ws.slice(i, i + p.group));
      return `<section class="el t-cap">${groups.map((g, gi) => {
        const start = g[0].s; const next = groups[gi + 1]?.[0].s;
        const end = Math.max(g[g.length - 1].e + 0.12, start + 0.3); const stop = next !== undefined ? Math.min(end, next) : end;
        const d = Math.max(0.2, stop - start);
        return `<div class="g" style="animation:cap-show ${n(d)}s linear ${n(c.at + start)}s both">${g.map((w) => `<span style="animation:cap-hl ${n(Math.max(0.12, w.e - w.s))}s linear ${n(c.at + w.s)}s both">${esc(w.w)}</span>`).join(" ")}</div>`;
      }).join("")}</section>`;
    },
  }),

  progress: def({
    id: "progress", name: "Progress bar", kind: "overlay", defaultSeconds: 10, minSeconds: 2, previewAt: 6,
    description: "A thin bar that fills across the top while the video plays. Keeps people watching to the end. It fills across the segment it is placed in, so put one in each segment you want it on.",
    props: z.object({ position: z.enum(["top", "bottom"]).default("top") }),
    example: { position: "top" as const },
    css: `.t-pg{position:absolute;left:0;right:0;height:calc(var(--u)*.9);background:rgba(255,255,255,.18)}.t-pg i{display:block;height:100%;background:var(--accent);transform-origin:left}`,
    html: (p, c) => `<section class="el t-pg" style="${p.position === "bottom" ? "bottom:calc(var(--bottom)*.35)" : "top:calc(var(--top)*.5)"}"><i style="animation:grow-x ${n(c.dur)}s linear ${n(c.at)}s both"></i></section>`,
  }),
};

export type TemplateId = keyof typeof TEMPLATES;
export const templateIds = Object.keys(TEMPLATES) as TemplateId[];
export const getTemplate = (id: string): Template | null => (id in TEMPLATES ? (TEMPLATES[id as TemplateId] as unknown as Template) : null);

/** The library as the planner (Claude) sees it: one entry per template with a JSON schema for its props. */
export function libraryCatalog() {
  return templateIds.map((id) => {
    const t = TEMPLATES[id] as unknown as Template;
    return { id: t.id, name: t.name, kind: t.kind, description: t.description, defaultSeconds: t.defaultSeconds, minSeconds: t.minSeconds, props: z.toJSONSchema(t.props) };
  });
}

import { z } from "zod";
import { getTemplate } from "./templates";
import { Brand, DEFAULT_BRAND, Format } from "./types";

/**
 * A video, as data. This is what the planner (Claude) writes and what the renderer reads.
 * A video is a list of segments. Each segment is some seconds long, optionally has footage underneath,
 * and stacks template elements on top of it (headline, captions, name tag...).
 */
const Source = z.string().trim().min(1).max(2000);
export const Element = z.object({
  template: z.string().trim().min(1).max(40),
  props: z.record(z.string(), z.unknown()).default({}),
  /** Seconds after the segment starts. */
  at: z.number().min(0).max(120).default(0),
  /** Defaults to the rest of the segment. */
  duration: z.number().min(0.3).max(120).optional(),
});
export const Segment = z.object({
  duration: z.number().min(1).max(90),
  footage: z.object({ src: Source, start: z.number().min(0).max(36_000).default(0) }).optional(),
  background: z.enum(["dark", "brand", "light"]).default("dark"),
  /** "fade" dips to black for a quarter second at each end. */
  transition: z.enum(["cut", "fade"]).default("cut"),
  elements: z.array(Element).min(1).max(8),
});
export const VideoSpec = z.object({
  format: Format.default("9:16"),
  fps: z.union([z.literal(24), z.literal(30)]).default(30),
  brand: Brand.partial().default({}),
  music: z.object({ src: Source, volume: z.number().min(0).max(1).default(0.22) }).optional(),
  segments: z.array(Segment).min(1).max(30),
});
export type Segment = { duration: number; footage?: { src: string; start: number }; background: "dark" | "brand" | "light"; transition: "cut" | "fade"; elements: { template: string; props: Record<string, any>; at: number; duration: number }[] };
export type Spec = { format: Format; fps: 24 | 30; brand: Brand; music?: { src: string; volume: number }; segments: Segment[]; seconds: number };

export type ValidateOpts = {
  /** The command line may point at files on this machine. The worker must not. */
  allowLocal?: boolean;
  /** Remote sources (footage, music, logo) must come from one of these hosts. With none and allowLocal, any https host is fine. */
  allowedHosts?: string[];
};

function okSource(src: string, o: ValidateOpts, allowData = false): string | null {
  if (allowData && /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(src)) return null;
  if (/^https:\/\//i.test(src)) {
    let host = "";
    try { host = new URL(src).hostname.toLowerCase(); } catch { return "is not a valid link"; }
    if (o.allowedHosts?.length) return o.allowedHosts.some((h) => host === h.toLowerCase() || host.endsWith("." + h.toLowerCase())) ? null : `comes from ${host}, which is not an allowed host`;
    return o.allowLocal ? null : "must come from an allowed host";
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(src)) return "must be an https link";
  return o.allowLocal ? null : "must be an https link";
}

/** Check a spec end to end: shape, every template's props, timings, and where its files come from. Never throws. */
export function validateSpec(raw: unknown, o: ValidateOpts = {}): { ok: true; spec: Spec } | { ok: false; errors: string[] } {
  const p = VideoSpec.safeParse(raw);
  if (!p.success) return { ok: false, errors: p.error.issues.slice(0, 8).map((i) => `${i.path.join(".") || "spec"}: ${i.message}`) };
  const errors: string[] = [];
  const brand = Brand.safeParse({ ...DEFAULT_BRAND, ...p.data.brand });
  if (!brand.success) return { ok: false, errors: brand.error.issues.slice(0, 4).map((i) => `brand.${i.path.join(".")}: ${i.message}`) };
  if (brand.data.logo) { const e = okSource(brand.data.logo, o, true); if (e) errors.push(`brand.logo ${e}`); }
  if (p.data.music) { const e = okSource(p.data.music.src, o); if (e) errors.push(`music ${e}`); }

  const segments: Segment[] = p.data.segments.map((seg, i): Segment => {
    if (seg.footage) { const e = okSource(seg.footage.src, o); if (e) errors.push(`segments.${i}.footage ${e}`); }
    const elements = seg.elements.map((el, j) => {
      const t = getTemplate(el.template);
      const where = `segments.${i}.elements.${j}`;
      if (!t) { errors.push(`${where}: unknown template "${el.template}"`); return { template: el.template, props: {}, at: el.at, duration: 1 }; }
      const props = t.props.safeParse(el.props);
      if (!props.success) errors.push(...props.error.issues.slice(0, 3).map((x) => `${where}.props.${x.path.join(".")}: ${x.message}`));
      if (el.at >= seg.duration) errors.push(`${where}: starts at ${el.at}s but the segment is only ${seg.duration}s long`);
      const duration = Math.min(el.duration ?? seg.duration - el.at, seg.duration - el.at);
      if (duration < t.minSeconds) errors.push(`${where}: ${t.name} needs at least ${t.minSeconds}s on screen, it gets ${Math.max(0, +duration.toFixed(1))}s`);
      return { template: el.template, props: props.success ? (props.data as Record<string, any>) : {}, at: el.at, duration };
    });
    return { duration: seg.duration, footage: seg.footage ? { src: seg.footage.src, start: seg.footage.start } : undefined, background: seg.background, transition: seg.transition, elements };
  });
  const seconds = segments.reduce((s, x) => s + x.duration, 0);
  if (seconds > 180) errors.push(`The video is ${seconds}s long. The limit is 180s.`);
  if (errors.length) return { ok: false, errors: errors.slice(0, 12) };
  return { ok: true, spec: { format: p.data.format, fps: p.data.fps, brand: brand.data, music: p.data.music, segments, seconds } };
}

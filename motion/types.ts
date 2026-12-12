import { z } from "zod";

/** Output shapes. Everything is laid out in pixels at these sizes; --u (1% of the short side) scales type and spacing. */
export const Format = z.enum(["9:16", "1:1", "16:9"]);
export type Format = z.infer<typeof Format>;
export const DIMS: Record<Format, { w: number; h: number }> = { "9:16": { w: 1080, h: 1920 }, "1:1": { w: 1080, h: 1080 }, "16:9": { w: 1920, h: 1080 } };
/**
 * Keep important things inside these. On vertical video the platforms cover the top (profile, search) and a lot of the
 * bottom (caption, buttons, music bar). `capY` is where captions sit, as a fraction of the height.
 */
export const SAFE: Record<Format, { top: number; bottom: number; side: number; capY: number }> = {
  "9:16": { top: 200, bottom: 400, side: 72, capY: 0.62 },
  "1:1": { top: 90, bottom: 110, side: 90, capY: 0.74 },
  "16:9": { top: 80, bottom: 100, side: 120, capY: 0.8 },
};

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "use a 6 digit hex color like #30c6cc");
export const Brand = z.object({
  name: z.string().trim().min(1).max(60),
  primary: hex, secondary: hex, accent: hex,
  /** Deep background and its opposite. Text colors are chosen from these. */
  dark: hex, light: hex,
  handle: z.string().trim().max(40).optional(),
  /** A data: URL, or an https URL on an allowed host. Shown on the end card. */
  logo: z.string().max(600_000).optional(),
});
export type Brand = z.infer<typeof Brand>;
/** Opteva's own palette, from the CRM design tokens. A client's brand profile overrides these. */
export const DEFAULT_BRAND: Brand = { name: "opteva", primary: "#182b63", secondary: "#185c8d", accent: "#30c6cc", dark: "#0d1736", light: "#f8f8f8", handle: "@opteva" };

export type Tone = "dark" | "brand" | "light";
/** What a template is told about where it sits. Times are in seconds from the start of its segment. */
export type Ctx = { id: string; at: number; dur: number; format: Format; w: number; h: number; brand: Brand; tone: Tone };

import { Brand, DEFAULT_BRAND } from "./types";

/**
 * A client's colors from their saved brand profile, falling back to Opteva's. The profile's shape is not fixed, so this
 * looks in the usual places (colors.primary, primaryColor, brandColors[0]...) and only trusts real hex colors.
 */
const hexOf = (v: unknown): string | null => {
  const t = typeof v === "string" ? v.trim() : "";
  if (/^#[0-9a-fA-F]{6}$/.test(t)) return t.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(t)) return ("#" + [...t.slice(1)].map((c) => c + c).join("")).toLowerCase();
  return null;
};
const mix = (a: string, b: string, k: number) => "#" + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - k) + parseInt(b.slice(i, i + 2), 16) * k).toString(16).padStart(2, "0")).join("");

export function brandFromProfile(name: string, voice: unknown): Brand {
  const v = (voice && typeof voice === "object" ? voice : {}) as Record<string, any>;
  const c = (v.colors ?? v.brandColors ?? v.palette ?? {}) as any;
  const list: unknown[] = Array.isArray(c) ? c : [];
  const primary = hexOf(c.primary ?? v.primaryColor ?? list[0]);
  if (!primary) return { ...DEFAULT_BRAND, name: name || DEFAULT_BRAND.name };
  const secondary = hexOf(c.secondary ?? v.secondaryColor ?? list[1]) ?? mix(primary, "#ffffff", 0.2);
  const accent = hexOf(c.accent ?? v.accentColor ?? list[2]) ?? DEFAULT_BRAND.accent;
  return {
    name: name || DEFAULT_BRAND.name, primary, secondary, accent,
    dark: hexOf(c.dark) ?? mix(primary, "#000000", 0.65), light: hexOf(c.light) ?? DEFAULT_BRAND.light,
    ...(typeof v.handle === "string" && v.handle.trim() ? { handle: v.handle.trim().slice(0, 40) } : {}),
  };
}

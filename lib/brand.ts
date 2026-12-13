/**
 * White-label settings. Every deploy sets its own brand through environment variables;
 * the defaults are the opteva brand. Nothing else in the app should hardcode a brand name.
 */
const env = (k: string, d: string) => (process.env[k] || d).trim();

export const brand = {
  name: env("NEXT_PUBLIC_BRAND_NAME", "opteva"),
  domain: env("NEXT_PUBLIC_BRAND_DOMAIN", "opteva.ai"),
  /** Who clients should contact for help, e.g. "your opteva contact". */
  support: env("NEXT_PUBLIC_BRAND_SUPPORT", "your opteva contact"),
  /** Main colour (sidebar top, text) and secondary (sidebar bottom), accent (highlights). */
  navy: env("NEXT_PUBLIC_BRAND_PRIMARY", "#182b63"),
  steel: env("NEXT_PUBLIC_BRAND_SECONDARY", "#185c8d"),
  aqua: env("NEXT_PUBLIC_BRAND_ACCENT", "#30c6cc"),
};

/** CSS variable overrides for <html style>. */
export const brandVars = { "--navy": brand.navy, "--ink": brand.navy, "--steel": brand.steel, "--aqua": brand.aqua } as React.CSSProperties;

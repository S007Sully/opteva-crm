/**
 * Supabase caps every response at 1,000 rows no matter what .limit() says, so a plain query silently
 * undercounts anything bigger. This reads page after page until the table runs out (or maxRows is hit).
 * The query must have a stable order (add .order("id")), or rows can repeat or go missing between pages.
 */
export const PAGE = 1000;

type Pageable<T> = PromiseLike<{ data: T[] | null; error?: unknown }> & { range: (from: number, to: number) => Pageable<T> };

export async function fetchAll<T>(make: () => Pageable<T>, maxRows = 50_000, page = PAGE): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < maxRows; from += page) {
    const { data, error } = await make().range(from, from + page - 1);
    if (error) throw error instanceof Error ? error : new Error(String((error as { message?: string })?.message ?? error));
    const rows = data ?? [];
    out.push(...rows);
    if (rows.length < page) break;
  }
  return out;
}

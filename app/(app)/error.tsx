"use client";
/** A page failed to load. Say so plainly and let the person try again; the details stay in the server log. */
export default function PageError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="card empty" role="alert">
      <strong>That page did not load.</strong>
      Your data is safe. Check your connection and try again.
      <div style={{ marginTop: 12 }}><button className="btn btn-primary btn-sm" onClick={reset}>Try again</button></div>
    </div>
  );
}

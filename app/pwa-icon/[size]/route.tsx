import { ImageResponse } from "next/og";

// Home screen icon, drawn on demand so there is no binary to keep in the repo.
export async function GET(_: Request, { params }: { params: Promise<{ size: string }> }) {
  const n = (await params).size === "192" ? 192 : 512;
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: "linear-gradient(160deg,#182b63,#185c8d)", color: "#fff", fontSize: n * 0.5, fontWeight: 700 }}>
        o<span style={{ color: "#30c6cc" }}>.</span>
      </div>
    ),
    { width: n, height: n },
  );
}

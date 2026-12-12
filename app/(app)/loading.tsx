/** Shown while a page loads. Same shape as a page so nothing jumps. */
export default function Loading() {
  return (
    <div aria-busy="true" aria-label="Loading">
      <div className="head"><div><div className="skel" style={{ width: 180, height: 28 }} /><div className="skel" style={{ width: 280, height: 14, marginTop: 10 }} /></div></div>
      {[0, 1, 2].map((i) => <div className="card" key={i}><div className="skel" style={{ width: "40%", height: 16 }} /><div className="skel" style={{ width: "90%", height: 12, marginTop: 14 }} /><div className="skel" style={{ width: "70%", height: 12, marginTop: 8 }} /></div>)}
    </div>
  );
}

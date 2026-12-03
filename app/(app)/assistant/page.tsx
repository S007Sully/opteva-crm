import { getContext } from "@/lib/context";
import { Assistant } from "@/components/Assistant";

// One AI answer per request; allow for a slow one.
export const maxDuration = 60;

export default async function AssistantPage() {
  const ctx = await getContext();
  return (
    <>
      <div className="head"><div><h1>Assistant</h1><p>Ask questions and hand off the busywork. Nothing runs until you confirm it.</p></div></div>
      <Assistant business={ctx.current!.name} canWrite={ctx.canWrite} />
    </>
  );
}

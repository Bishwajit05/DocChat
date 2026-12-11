// A static picture of a cited answer, for the landing and sign-in pages. Example text only (the synthetic
// handbook from the test fixtures); no user data.

import { FileText } from "lucide-react";

export function ProductPreview({ compact = false }: { compact?: boolean }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-white/10 bg-[#111116]/90 text-left text-[13px] text-[#ececf1] shadow-2xl shadow-black/40 backdrop-blur">
      {!compact && (
        <div className="flex items-center gap-1.5 border-b border-white/10 px-4 py-2.5">
          <span className="size-2.5 rounded-full bg-white/15" />
          <span className="size-2.5 rounded-full bg-white/15" />
          <span className="size-2.5 rounded-full bg-white/15" />
          <span className="ml-3 text-[11px] text-white/40">DocChat</span>
        </div>
      )}
      <div className="space-y-4 p-5">
        <div className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-white/[0.07] px-3.5 py-2">
          What&apos;s the daily hotel limit, and who approves flights?
        </div>
        <div className="leading-relaxed text-white/90">
          The daily hotel limit is <b className="text-white">$300</b> with manager approval{" "}
          <Cite n={1} active />. Flights are economy only and need <b className="text-white">Director</b> approval <Cite n={2} />.
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Chip n={1} active />
          <Chip n={2} />
        </div>
        {!compact && (
          <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
            <div className="mb-2 text-[11px] text-white/45">Source 1 · handbook · version 2 · page 2</div>
            <div className="grid grid-cols-3 overflow-hidden rounded-lg border border-white/10 text-[11.5px]">
              {["Category", "Daily limit", "Approval"].map((h) => (
                <span key={h} className="border-b border-white/10 bg-white/[0.03] px-2 py-1.5 text-white/50">
                  {h}
                </span>
              ))}
              {["Hotel", "$300", "Manager"].map((c) => (
                <span key={c} className="px-2 py-1.5">
                  <mark className="rounded bg-[#7c6cff]/30 px-1 text-white">{c}</mark>
                </span>
              ))}
              {["Meals", "$75", "None"].map((c) => (
                <span key={c} className="border-t border-white/10 px-2 py-1.5 text-white/70">
                  {c}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Cite({ n, active }: { n: number; active?: boolean }) {
  return (
    <span
      className={`inline-grid h-[17px] min-w-[17px] place-items-center rounded-[5px] px-1 align-[1px] text-[10.5px] font-bold ${
        active ? "bg-[#7c6cff] text-white" : "bg-[#7c6cff]/20 text-[#b7adff]"
      }`}
    >
      {n}
    </span>
  );
}

function Chip({ n, active }: { n: number; active?: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11.5px] ${
        active ? "border-[#7c6cff] bg-[#7c6cff]/10" : "border-white/10 bg-white/[0.03]"
      }`}
    >
      <FileText className="size-3 text-white/50" />
      {n} · handbook · v2 · p. 2
    </span>
  );
}

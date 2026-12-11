import Link from "next/link";
import { ProductPreview } from "@/components/ProductPreview";
import { Brand } from "@/components/ui";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="flex flex-col px-6 py-6 sm:px-10">
        <Link href="/" className="w-fit">
          <Brand />
        </Link>
        <div className="flex flex-1 items-center justify-center py-10">
          <div className="w-full max-w-sm">{children}</div>
        </div>
        <p className="text-center text-xs text-subtle">Only you can see your documents. Delete one and it&apos;s gone, everywhere.</p>
      </div>
      <aside className="dark relative hidden overflow-hidden border-l border-line bg-[#0d0c16] lg:flex lg:flex-col lg:justify-center lg:px-14">
        <div
          aria-hidden
          className="absolute inset-0 bg-[radial-gradient(600px_320px_at_75%_15%,rgba(124,108,255,0.38),transparent),radial-gradient(420px_320px_at_10%_95%,rgba(56,189,248,0.16),transparent)]"
        />
        <div className="relative mx-auto w-full max-w-lg">
          <p className="text-sm font-medium text-accent-text">What you&apos;ll get</p>
          <h2 className="mt-2 text-3xl leading-tight font-semibold tracking-tight text-white">
            Answers you can check, from documents only you can see.
          </h2>
          <div className="mt-8">
            <ProductPreview />
          </div>
          <ul className="mt-6 flex flex-wrap gap-x-5 gap-y-2 text-[13px] text-white/60">
            {["Every answer cites the page", "Latest version only", "Says “not found” instead of guessing"].map((t) => (
              <li key={t} className="flex items-center gap-1.5">
                <span className="text-ok">✓</span> {t}
              </li>
            ))}
          </ul>
        </div>
      </aside>
    </div>
  );
}

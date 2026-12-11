import Link from "next/link";
import { ArrowRight, FileSearch, History, Lock, Quote, ShieldCheck, Table2, Upload } from "lucide-react";
import { ProductPreview } from "@/components/ProductPreview";
import { Brand } from "@/components/ui";
import { AccountDeletedNotice } from "./AccountDeletedNotice";

const FEATURES = [
  { icon: Quote, title: "Cited to the page", body: "Every claim links to the passage it came from. Click a citation to read it beside the answer." },
  { icon: ShieldCheck, title: "Grounded or nothing", body: "If the answer isn't in your documents, DocChat says so instead of guessing." },
  { icon: History, title: "Latest version only", body: "Upload a new version and answers switch to it the moment it's ready. Old text is never used." },
  { icon: Table2, title: "Reads tables properly", body: "Spreadsheets and PDF tables stay whole, row by row, so numbers come from the right cell." },
  { icon: Lock, title: "Private by design", body: "Only you can see your documents. Every query is isolated to your account in the database." },
  { icon: FileSearch, title: "Any office file", body: "PDF, Word, PowerPoint, Excel, HTML, Markdown, text and CSV, up to 50 MB each." },
];

const STEPS = [
  { icon: Upload, title: "Upload", body: "Drop in policies, reports, contracts or decks." },
  { icon: FileSearch, title: "Ask", body: "Ask in plain language, about one document or all of them." },
  { icon: Quote, title: "Check", body: "Open any citation to see the exact passage and page." },
];

export default function Home() {
  return (
    <div className="dark flex min-h-dvh flex-col bg-bg text-fg">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-[720px] bg-[radial-gradient(900px_420px_at_50%_-10%,rgba(124,108,255,0.32),transparent),radial-gradient(500px_300px_at_85%_20%,rgba(56,189,248,0.12),transparent)]"
      />
      <header className="relative z-10 mx-auto flex w-full max-w-6xl items-center justify-between px-6 py-5">
        <Brand />
        <nav className="flex items-center gap-2 text-sm">
          <Link href="/login" className="rounded-lg px-3 py-2 text-muted transition-colors hover:text-fg">
            Sign in
          </Link>
          <Link href="/signup" className="rounded-lg bg-accent px-3.5 py-2 font-medium text-white shadow-sm transition-colors hover:bg-accent-hover">
            Get started
          </Link>
        </nav>
      </header>

      <main className="relative z-10 flex-1">
        <AccountDeletedNotice />
        <section className="mx-auto max-w-6xl px-6 pt-14 pb-20 text-center md:pt-20">
          <span className="inline-flex items-center gap-2 rounded-full border border-line bg-surface/60 px-3 py-1 text-xs text-muted">
            <span className="size-1.5 rounded-full bg-ok" /> Answers with sources, or none at all
          </span>
          <h1 className="mx-auto mt-6 max-w-3xl text-4xl leading-[1.08] font-semibold tracking-tight text-balance md:text-6xl">
            Ask your documents anything.{" "}
            <span className="bg-gradient-to-r from-[#b7adff] to-[#7c6cff] bg-clip-text text-transparent">Every answer shows its source.</span>
          </h1>
          <p className="mx-auto mt-5 max-w-xl text-base leading-relaxed text-muted md:text-lg">
            Upload PDFs, Word, Excel and slides. Get answers that cite the exact page, from the latest version only. If it
            isn&apos;t in your documents, DocChat tells you.
          </p>
          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/signup"
              className="inline-flex h-11 items-center gap-2 rounded-xl bg-accent px-5 text-[15px] font-medium text-white shadow-lg shadow-accent/25 transition-colors hover:bg-accent-hover"
            >
              Create a free account <ArrowRight className="size-4" />
            </Link>
            <Link href="/login" className="inline-flex h-11 items-center rounded-xl border border-line px-5 text-[15px] text-fg transition-colors hover:bg-surface">
              Sign in
            </Link>
          </div>
          <div className="mx-auto mt-14 max-w-2xl">
            <ProductPreview />
          </div>
        </section>

        <section className="border-t border-line bg-surface/40">
          <div className="mx-auto max-w-6xl px-6 py-20">
            <h2 className="text-center text-2xl font-semibold tracking-tight md:text-3xl">Built so you can trust the answer</h2>
            <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map(({ icon: Icon, title, body }) => (
                <div key={title} className="rounded-2xl border border-line bg-raised/60 p-5">
                  <span className="grid size-9 place-items-center rounded-xl bg-accent-soft text-accent-text">
                    <Icon className="size-[18px]" />
                  </span>
                  <h3 className="mt-4 font-semibold">{title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted">{body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-6 py-20">
          <h2 className="text-center text-2xl font-semibold tracking-tight md:text-3xl">Three steps</h2>
          <ol className="mt-10 grid gap-4 md:grid-cols-3">
            {STEPS.map(({ icon: Icon, title, body }, i) => (
              <li key={title} className="flex gap-4 rounded-2xl border border-line p-5">
                <span className="grid size-9 shrink-0 place-items-center rounded-full border border-line text-sm font-semibold text-muted">{i + 1}</span>
                <div>
                  <h3 className="flex items-center gap-2 font-semibold">
                    <Icon className="size-4 text-accent-text" /> {title}
                  </h3>
                  <p className="mt-1 text-sm text-muted">{body}</p>
                </div>
              </li>
            ))}
          </ol>
          <div className="mt-12 text-center">
            <Link
              href="/signup"
              className="inline-flex h-11 items-center gap-2 rounded-xl bg-accent px-5 text-[15px] font-medium text-white transition-colors hover:bg-accent-hover"
            >
              Start with your first document <ArrowRight className="size-4" />
            </Link>
          </div>
        </section>
      </main>

      <footer className="relative z-10 border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-6 py-6 text-[13px] text-muted">
          <Brand className="text-sm" />
          <span>Your documents stay yours. Delete one and it&apos;s gone, everywhere.</span>
        </div>
      </footer>
    </div>
  );
}

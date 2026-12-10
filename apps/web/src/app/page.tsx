import Link from "next/link";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center gap-6 px-6 py-24">
      <h1 className="text-4xl font-semibold tracking-tight">Ask your documents.</h1>
      <p className="text-lg text-zinc-600 dark:text-zinc-400">
        Upload contracts, policies, manuals and reports. Ask questions in plain language. Every answer shows the
        page it came from, and if the answer isn&apos;t in your documents, we say so.
      </p>
      <div className="flex gap-3">
        <Link href="/signup" className="rounded-md bg-zinc-900 px-4 py-2 text-white dark:bg-white dark:text-black">
          Create account
        </Link>
        <Link href="/login" className="rounded-md border border-zinc-300 px-4 py-2 dark:border-zinc-700">
          Sign in
        </Link>
      </div>
    </main>
  );
}

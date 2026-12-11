"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, ArrowRight, Check, Eye, EyeOff } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, cx, Input } from "@/components/ui";
import { api, ApiError } from "@/lib/api";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Where to go after signing in: the page that sent us here (same-site paths only), else the chat. */
function nextPath() {
  const next = new URLSearchParams(window.location.search).get("next");
  return next && next.startsWith("/") && !next.startsWith("//") ? next : null;
}

export function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const router = useRouter();
  const isSignup = mode === "signup";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [touched, setTouched] = useState({ email: false, password: false });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Already signed in: skip the form.
  useEffect(() => {
    api("/auth/me")
      .then(() => router.replace(nextPath() ?? "/chat"))
      .catch(() => {});
  }, [router]);

  const emailError = touched.email && !EMAIL.test(email.trim()) ? "Enter a valid email address" : null;
  const longEnough = password.length >= 8;
  const passwordError = touched.password && isSignup && !longEnough ? "Use at least 8 characters" : null;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setTouched({ email: true, password: true });
    if (!EMAIL.test(email.trim()) || (isSignup && !longEnough) || !password) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/auth/${mode}`, { method: "POST", body: JSON.stringify({ email: email.trim(), password }) });
      // New accounts start on Documents (nothing to ask yet); returning users go back to where they were.
      router.replace(nextPath() ?? (isSignup ? "/documents" : "/chat"));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't reach the server. Check your connection and try again.");
      setBusy(false);
    }
  }

  return (
    <div className="animate-fade-in">
      <h1 className="text-2xl font-semibold tracking-tight">{isSignup ? "Create your account" : "Welcome back"}</h1>
      <p className="mt-1.5 text-sm text-muted">
        {isSignup ? "Start asking your documents in under a minute." : "Sign in to ask your documents."}
      </p>

      <form onSubmit={onSubmit} noValidate className="mt-8 space-y-4">
        {error && (
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2.5 text-sm text-danger">
            <AlertCircle className="mt-0.5 size-4 shrink-0" />
            <span>
              {error}
              {error.includes("already exists") && (
                <>
                  {" "}
                  <Link href="/login" className="font-medium underline">
                    Sign in instead
                  </Link>
                </>
              )}
            </span>
          </div>
        )}
        <div className="space-y-1.5">
          <label htmlFor="email" className="text-[13px] font-medium">
            Email
          </label>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            placeholder="you@company.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onBlur={() => setTouched((t) => ({ ...t, email: true }))}
            invalid={!!emailError}
            aria-describedby={emailError ? "email-error" : undefined}
            autoFocus
          />
          {emailError && (
            <p id="email-error" className="text-[12.5px] text-danger">
              {emailError}
            </p>
          )}
        </div>
        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between">
            <label htmlFor="password" className="text-[13px] font-medium">
              Password
            </label>
          </div>
          <div className="relative">
            <Input
              id="password"
              type={show ? "text" : "password"}
              autoComplete={isSignup ? "new-password" : "current-password"}
              placeholder={isSignup ? "At least 8 characters" : "Your password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onBlur={() => setTouched((t) => ({ ...t, password: true }))}
              invalid={!!passwordError}
              className="pr-10"
              aria-describedby={isSignup ? "password-hint" : undefined}
            />
            <button
              type="button"
              onClick={() => setShow((s) => !s)}
              aria-label={show ? "Hide password" : "Show password"}
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded-md p-1.5 text-muted hover:text-fg"
            >
              {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
          {isSignup && (
            <p id="password-hint" className={cx("flex items-center gap-1.5 text-[12.5px]", passwordError ? "text-danger" : longEnough ? "text-ok" : "text-muted")}>
              <Check className="size-3.5" /> At least 8 characters
            </p>
          )}
        </div>
        <Button type="submit" size="lg" className="w-full justify-center" loading={busy}>
          {isSignup ? "Create account" : "Sign in"}
          {!busy && <ArrowRight className="size-4" />}
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-muted">
        {isSignup ? "Already have an account? " : "New to DocChat? "}
        <Link className="font-medium text-fg hover:underline" href={isSignup ? "/login" : "/signup"}>
          {isSignup ? "Sign in" : "Create an account"}
        </Link>
      </p>
    </div>
  );
}

"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Check, Circle, Eye, EyeOff, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Field, fieldAria, FormError } from "@/components/form";
import { Button, cx, Input } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { type Credentials, loginSchema, PASSWORD_RULES, signupSchema } from "@/lib/credentials";

/** Where to go after signing in: the page that sent us here (same-site paths only), else the chat. */
function nextPath() {
  const next = new URLSearchParams(window.location.search).get("next");
  return next && next.startsWith("/") && !next.startsWith("//") ? next : null;
}

const RULES_MESSAGE = "Your password doesn't meet every rule below";

export function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const router = useRouter();
  const isSignup = mode === "signup";
  const [show, setShow] = useState(false);
  const {
    register,
    handleSubmit,
    control,
    setError,
    formState: { errors, isSubmitting, isSubmitted, touchedFields },
  } = useForm<Credentials>({
    resolver: zodResolver(isSignup ? signupSchema : loginSchema),
    defaultValues: { email: "", password: "" },
    // Sign-up checks a field when you leave it; sign-in waits for submit, so it never nags while you type.
    mode: isSignup ? "onTouched" : "onSubmit",
    reValidateMode: "onChange",
  });
  const password = useWatch({ control, name: "password" }) ?? "";

  // Already signed in: skip the form.
  useEffect(() => {
    api("/auth/me")
      .then(() => router.replace(nextPath() ?? "/chat"))
      .catch(() => {});
  }, [router]);

  const onSubmit = handleSubmit(async (values) => {
    try {
      await api(`/auth/${mode}`, { method: "POST", body: JSON.stringify(values) });
      // New accounts start on Documents (nothing to ask yet); returning users go back to where they were.
      router.replace(nextPath() ?? (isSignup ? "/documents" : "/chat"));
    } catch (err) {
      setError("root.server", {
        message: err instanceof ApiError ? err.message : "Couldn't reach the server. Check your connection and try again.",
      });
    }
  });

  const serverError = errors.root?.server?.message;
  const emailError = errors.email?.message;
  // The checklist under the field explains unmet rules; other password errors (empty, too long) are shown as text.
  const passwordError = errors.password?.message === RULES_MESSAGE ? undefined : errors.password?.message;
  const showRuleFailures = !!errors.password || ((touchedFields.password || isSubmitted) && password.length > 0);

  return (
    <div className="animate-fade-in">
      <h1 className="text-2xl font-semibold tracking-tight">{isSignup ? "Create your account" : "Welcome back"}</h1>
      <p className="mt-1.5 text-sm text-muted">
        {isSignup ? "Start asking your documents in under a minute." : "Sign in to ask your documents."}
      </p>

      <form onSubmit={onSubmit} noValidate className="mt-8 space-y-4">
        {serverError && (
          <FormError>
            {serverError}
            {serverError.includes("already exists") && (
              <>
                {" "}
                <Link href="/login" className="font-medium underline">
                  Sign in instead
                </Link>
              </>
            )}
          </FormError>
        )}

        <Field name="email" label="Email" error={emailError}>
          <Input
            type="email"
            autoComplete="email"
            placeholder="you@company.com"
            autoFocus
            invalid={!!emailError}
            {...fieldAria("email", emailError)}
            {...register("email")}
          />
        </Field>

        <Field name="password" label="Password" error={passwordError}>
          <div className="relative">
            <Input
              type={show ? "text" : "password"}
              autoComplete={isSignup ? "new-password" : "current-password"}
              placeholder={isSignup ? "Create a strong password" : "Your password"}
              className="pr-10"
              invalid={!!errors.password}
              {...fieldAria("password", passwordError)}
              aria-describedby={cx(passwordError && "password-error", isSignup && "password-rules") || undefined}
              {...register("password")}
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
            <ul id="password-rules" aria-label="Password rules" className="grid grid-cols-2 gap-x-3 gap-y-1 pt-0.5 text-[12.5px]">
              {PASSWORD_RULES.map((rule) => {
                const ok = rule.test(password);
                const failed = !ok && showRuleFailures;
                const Icon = ok ? Check : failed ? X : Circle;
                return (
                  <li key={rule.label} className={cx("flex items-center gap-1.5", ok ? "text-ok" : failed ? "text-danger" : "text-muted")}>
                    <Icon className={cx("shrink-0", ok || failed ? "size-3.5" : "size-2.5 mx-0.5")} aria-hidden />
                    {rule.label}
                    <span className="sr-only">{ok ? " (done)" : " (missing)"}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </Field>

        <Button type="submit" size="lg" className="w-full justify-center" loading={isSubmitting}>
          {isSignup ? "Create account" : "Sign in"}
          {!isSubmitting && <ArrowRight className="size-4" />}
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

import { z } from "zod";

// Sign-up and sign-in rules. The web form has the same rules in apps/web/src/lib/credentials.ts: change both.

/** Each rule a new password must pass, in the order the sign-up form lists them. */
export const PASSWORD_RULES = [
  { label: "At least 8 characters", test: (p: string) => p.length >= 8 },
  { label: "One capital letter", test: (p: string) => /[A-Z]/.test(p) },
  { label: "One number", test: (p: string) => /[0-9]/.test(p) },
  { label: "One special character", test: (p: string) => /[^A-Za-z0-9\s]/.test(p) },
] as const;

// bcrypt only reads the first 72 bytes; a longer password would silently match any password with the same start.
const MAX_PASSWORD_BYTES = 72;

export const email = z
  .string({ error: "Enter your email address" })
  .trim()
  .min(1, "Enter your email address")
  .max(254, "That email address is too long")
  .pipe(z.email({ error: "Enter a valid email address, like you@company.com" }))
  .transform((e) => e.toLowerCase());

export const newPassword = z
  .string({ error: "Enter a password" })
  .refine((p) => new TextEncoder().encode(p).length <= MAX_PASSWORD_BYTES, "Use at most 72 characters")
  .superRefine((p, ctx) => {
    const missing = PASSWORD_RULES.filter((r) => !r.test(p)).map((r) => r.label.toLowerCase());
    if (missing.length) ctx.addIssue({ code: "custom", message: `Password needs ${missing.join(", ")}` });
  });

export const signupBody = z.object({ email, password: newPassword });

// Sign-in checks only that something was typed: accounts made before these rules keep working.
export const loginBody = z.object({ email, password: z.string().min(1, "Enter your password").max(200) });

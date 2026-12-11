import { z } from "zod";

// The same rules as the API (apps/api/src/lib/credentials.ts), which enforces them too: change both.

/** Each rule a new password must pass, in the order the sign-up form lists them. */
export const PASSWORD_RULES = [
  { label: "At least 8 characters", test: (p: string) => p.length >= 8 },
  { label: "One capital letter", test: (p: string) => /[A-Z]/.test(p) },
  { label: "One number", test: (p: string) => /[0-9]/.test(p) },
  { label: "One special character", test: (p: string) => /[^A-Za-z0-9\s]/.test(p) },
] as const;

const MAX_PASSWORD_BYTES = 72;

const email = z
  .string()
  .trim()
  .min(1, "Enter your email address")
  .max(254, "That email address is too long")
  .pipe(z.email({ error: "Enter a valid email address, like you@company.com" }));

export const signupSchema = z.object({
  email,
  password: z
    .string()
    .min(1, "Enter a password")
    .refine((p) => new TextEncoder().encode(p).length <= MAX_PASSWORD_BYTES, "Use at most 72 characters")
    .refine((p) => PASSWORD_RULES.every((r) => r.test(p)), "Your password doesn't meet every rule below"),
});

// Sign-in checks only that something was typed: accounts made before these rules keep working.
export const loginSchema = z.object({
  email,
  password: z.string().min(1, "Enter your password"),
});

export type Credentials = z.infer<typeof signupSchema>;

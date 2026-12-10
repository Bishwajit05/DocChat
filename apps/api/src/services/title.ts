import path from "node:path";

export const titleFromFilename = (name: string) => path.parse(name).name.trim().slice(0, 200) || "Untitled";

const NOISE_WORDS = new Set(["copy", "final", "draft", "latest", "updated", "new", "revised", "clean", "signed"]);
const VERSION_WORDS = new Set(["v", "ver", "version", "rev", "revision", "r"]);
const isNum = (t: string | undefined) => !!t && /^\d+$/.test(t);
const isYear = (t: string | undefined) => !!t && /^(19|20)\d{2}$/.test(t);
const isDayOrMonth = (t: string | undefined) => !!t && /^\d{1,2}$/.test(t);

/**
 * Normalised title used to spot "this looks like a new version of X":
 * "Employee_Handbook v2 (final)", "employee-handbook-2025-01-31" and "Employee Handbook (1)" all become
 * "employee handbook". Only trailing noise is removed, so "Form 1040" stays "form 1040".
 */
export function matchKey(title: string): string {
  const tokens = title
    .toLowerCase()
    .replace(/\((\d+)\)/g, " #$1 ") // "(1)" copies, marked so they are not confused with real numbers
    .replace(/[_\-.,()[\]]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);

  const drop = (n: number) => tokens.length > n && (tokens.splice(-n), true);
  for (let changed = true; changed && tokens.length > 1; ) {
    const [a, b, c] = [tokens.at(-3), tokens.at(-2), tokens.at(-1)];
    changed =
      (!!c && (NOISE_WORDS.has(c) || /^#\d+$/.test(c) || /^v\d+$/.test(c)) && drop(1)) ||
      (isNum(c) && !!b && VERSION_WORDS.has(b) && drop(2)) ||
      (!!c && /^(19|20)\d{6}$/.test(c) && drop(1)) || // 20250131
      (isYear(a) && isDayOrMonth(b) && isDayOrMonth(c) && drop(3)) || // 2025 01 31
      (isDayOrMonth(a) && isDayOrMonth(b) && isYear(c) && drop(3)); // 31 01 2025
  }
  return tokens.join(" ");
}

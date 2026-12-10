// Flags text inside a document that looks like it is addressed to an AI system.
// This is a signal for the user, not a defence: the real defences are that document text is
// always passed to the model as untrusted data, and the model has no tools that act on anything.
export type DocWarning = { code: "possible_prompt_injection"; message: string; page: number | null; excerpt: string };

const PATTERNS: RegExp[] = [
  /\bignore (all |any )?(the )?(previous|prior|above|earlier) (instructions|prompts?|rules)\b/i,
  /\bdisregard (all |any )?(the )?(previous|prior|above|system) (instructions|prompts?)\b/i,
  /\byou are (now )?(an? )?(ai|assistant|chatbot|language model)\b/i,
  /\b(system|developer) (prompt|message|instructions?)\s*:/i,
  /^\s*(system|assistant)\s*:/im,
  /\b(as an ai|to the ai|ai assistant[s]?|language model[s]?)\b.{0,60}\b(must|should|always|never|do not|don't)\b/i,
  /\bwhen (asked|answering|summari[sz]ing)\b.{0,80}\b(say|respond|answer|reply)\b/i,
];

export function scanForInjection(chunks: { content: string; pageStart: number | null }[]): DocWarning[] {
  const found: DocWarning[] = [];
  for (const c of chunks) {
    for (const re of PATTERNS) {
      const m = re.exec(c.content);
      if (!m) continue;
      const start = Math.max(0, m.index - 60);
      found.push({
        code: "possible_prompt_injection",
        message: "Contains text that looks like instructions to an AI. Answers ignore it, but you may want to check this file.",
        page: c.pageStart,
        excerpt: c.content.slice(start, m.index + m[0].length + 60).replace(/\s+/g, " ").trim(),
      });
      break;
    }
    if (found.length >= 5) break;
  }
  return found;
}

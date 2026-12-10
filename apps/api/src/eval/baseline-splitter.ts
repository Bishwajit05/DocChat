// The baseline for the chunking eval: a recursive character splitter with the same behaviour and defaults most
// RAG tutorials use (LangChain's RecursiveCharacterTextSplitter: 1000 characters, 200 overlap, separators
// "\n\n", "\n", " ", ""). Not used by the app.

export type BaselineOptions = { chunkSize?: number; chunkOverlap?: number; separators?: string[] };

export function recursiveSplit(text: string, opts: BaselineOptions = {}): string[] {
  const size = opts.chunkSize ?? 1000;
  const overlap = opts.chunkOverlap ?? 200;
  const separators = opts.separators ?? ["\n\n", "\n", " ", ""];

  const merge = (pieces: string[], sep: string): string[] => {
    const docs: string[] = [];
    let current: string[] = [];
    let total = 0;
    for (const p of pieces) {
      const add = p.length + (current.length ? sep.length : 0);
      if (total + add > size && current.length) {
        const doc = current.join(sep).trim();
        if (doc) docs.push(doc);
        // Keep a tail of the previous chunk as overlap.
        while (total > overlap || (total + add > size && total > 0)) {
          total -= current[0]!.length + (current.length > 1 ? sep.length : 0);
          current.shift();
        }
      }
      current.push(p);
      total += p.length + (current.length > 1 ? sep.length : 0);
    }
    const doc = current.join(sep).trim();
    if (doc) docs.push(doc);
    return docs;
  };

  const split = (t: string, seps: string[]): string[] => {
    const i = seps.findIndex((s) => s === "" || t.includes(s));
    const sep = seps[i] ?? "";
    const rest = seps.slice(i + 1);
    const pieces = sep === "" ? [...t] : t.split(sep);
    const out: string[] = [];
    let small: string[] = [];
    for (const p of pieces) {
      if (p.length < size) {
        small.push(p);
        continue;
      }
      if (small.length) out.push(...merge(small, sep));
      small = [];
      out.push(...(rest.length ? split(p, rest) : [p]));
    }
    if (small.length) out.push(...merge(small, sep));
    return out;
  };

  return split(text, separators);
}

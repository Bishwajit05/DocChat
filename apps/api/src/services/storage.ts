import fs from "node:fs/promises";
import path from "node:path";
import { env } from "../env.js";

// Local-disk storage, one folder per user. Swap for S3 behind the same functions.
const root = path.resolve(env.UPLOAD_DIR);
const safe = (id: string) => {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error("invalid storage id");
  return id;
};

export const storageKey = (userId: string, versionId: string) => `${safe(userId)}/${safe(versionId)}`;
const fullPath = (key: string) => {
  const p = path.resolve(root, key);
  if (!p.startsWith(root + path.sep)) throw new Error("invalid storage key");
  return p;
};

export async function saveFile(key: string, data: Buffer): Promise<void> {
  const p = fullPath(key);
  await fs.mkdir(path.dirname(p), { recursive: true, mode: 0o700 });
  await fs.writeFile(p, data, { mode: 0o600 });
}

export const readFile = (key: string) => fs.readFile(fullPath(key));

/** Idempotent: a missing file is already deleted. */
export async function deleteFile(key: string): Promise<void> {
  await fs.rm(fullPath(key), { force: true });
}

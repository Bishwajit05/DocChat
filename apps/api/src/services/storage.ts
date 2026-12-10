import fs from "node:fs/promises";
import path from "node:path";
import { DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { env } from "../env.js";

// Uploaded files, one prefix per user: "<userId>/<versionId>". Two drivers behind the same functions:
// a local folder for development, or an S3-compatible bucket (AWS S3, MinIO, R2) for anything shared.
const safe = (id: string) => {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error("invalid storage id");
  return id;
};
export const storageKey = (userId: string, versionId: string) => `${safe(userId)}/${safe(versionId)}`;
const checkKey = (key: string) => {
  if (!/^[0-9a-f-]{36}\/[0-9a-f-]{36}$/i.test(key)) throw new Error("invalid storage key");
  return key;
};

type Driver = {
  save(key: string, data: Buffer): Promise<void>;
  read(key: string): Promise<Buffer>;
  /** Idempotent: a missing file is already deleted. */
  remove(key: string): Promise<void>;
  /** Keys under a user's prefix (used by tests to prove deletion). */
  list(prefix: string): Promise<string[]>;
};

function localDriver(): Driver {
  const root = path.resolve(env.UPLOAD_DIR);
  const full = (key: string) => {
    const p = path.resolve(root, key);
    if (!p.startsWith(root + path.sep)) throw new Error("invalid storage key");
    return p;
  };
  return {
    async save(key, data) {
      const p = full(key);
      await fs.mkdir(path.dirname(p), { recursive: true, mode: 0o700 });
      await fs.writeFile(p, data, { mode: 0o600 });
    },
    read: (key) => fs.readFile(full(key)),
    remove: (key) => fs.rm(full(key), { force: true }),
    list: async (prefix) => (await fs.readdir(full(prefix)).catch(() => [] as string[])).map((f) => `${prefix}${f}`),
  };
}

function s3Driver(): Driver {
  const client = new S3Client({
    region: env.S3_REGION,
    endpoint: env.S3_ENDPOINT,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
    credentials:
      env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY
        ? { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY }
        : undefined,
  });
  const Bucket = env.S3_BUCKET!;
  return {
    async save(key, data) {
      await client.send(new PutObjectCommand({ Bucket, Key: key, Body: data, ContentType: "application/octet-stream" }));
    },
    async read(key) {
      const r = await client.send(new GetObjectCommand({ Bucket, Key: key }));
      return Buffer.from(await r.Body!.transformToByteArray());
    },
    async remove(key) {
      await client.send(new DeleteObjectCommand({ Bucket, Key: key })); // S3 treats a missing key as deleted
    },
    async list(prefix) {
      const keys: string[] = [];
      let ContinuationToken: string | undefined;
      do {
        const r = await client.send(new ListObjectsV2Command({ Bucket, Prefix: prefix, ContinuationToken }));
        keys.push(...(r.Contents ?? []).map((o) => o.Key!));
        ContinuationToken = r.IsTruncated ? r.NextContinuationToken : undefined;
      } while (ContinuationToken);
      return keys;
    },
  };
}

const driver = env.STORAGE_DRIVER === "s3" ? s3Driver() : localDriver();

export const saveFile = (key: string, data: Buffer) => driver.save(checkKey(key), data);
export const readFile = (key: string) => driver.read(checkKey(key));
export const deleteFile = (key: string) => driver.remove(checkKey(key));
/** Every stored file of one user. */
export const listUserFiles = (userId: string) => driver.list(`${safe(userId)}/`);

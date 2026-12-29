import { requireValid } from "../lib/journal.ts";
export const maxBytes = 4000000;
const size = 131072;
export type Manifest = { version: 2; bytes: number; parts: string[] };
export function manifest(payload: string): Manifest | undefined {
  if (!payload.startsWith('{"version":2,')) return;
  const m: Manifest = JSON.parse(payload);
  requireValid(
    m.version === 2 &&
      Number.isSafeInteger(m.bytes) &&
      m.bytes > 0 &&
      m.bytes < maxBytes &&
      Array.isArray(m.parts) &&
      m.parts.length === Math.ceil(m.bytes / size) &&
      m.parts.every((x) => typeof x === "string" && /^[a-f0-9]{64}$/.test(x)),
  );
  return m;
}
async function key(part: Uint8Array<ArrayBuffer>) {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", part)),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
}
export async function split(payload: string) {
  const bytes = new TextEncoder().encode(payload);
  requireValid(bytes.length < maxBytes);
  const parts: string[] = [],
    unique = new Map<string, Uint8Array<ArrayBuffer>>();
  for (let offset = 0; offset < bytes.length; offset += size) {
    const part = bytes.slice(offset, offset + size);
    const digest = await key(part);
    unique.set(digest, part);
    parts.push(digest);
  }
  return {
    payload: JSON.stringify({ version: 2, bytes: bytes.length, parts }),
    unique,
  };
}
export async function combine(
  m: Manifest,
  records: { digest: string; part: ArrayBuffer | Uint8Array }[],
) {
  const parts = new Map(records.map((row) => [row.digest, row.part]));
  const bytes = new Uint8Array(m.bytes);
  let offset = 0;
  for (const digest of m.parts) {
    const data = parts.get(digest);
    requireValid(data);
    const part = new Uint8Array(data);
    requireValid(
      part.length === Math.min(size, m.bytes - offset) &&
        (await key(part)) === digest,
    );
    bytes.set(part, offset);
    offset += part.length;
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}
export const selectParts =
  "SELECT digest,part FROM rental_backup_parts WHERE workspace=? AND digest IN (SELECT value FROM json_each(?))";

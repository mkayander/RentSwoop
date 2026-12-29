import { requireValid } from "../lib/journal.ts";
export class TooLarge extends Error {}
export async function bounded(req: Request) {
  const reader = req.body?.getReader();
  requireValid(reader);
  const bytes = new Uint8Array(65536);
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.length > bytes.length) throw new TooLarge();
      bytes.set(value, size);
      size += value.length;
    }
  } finally {
    await reader.cancel();
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(
    bytes.subarray(0, size),
  );
}

import { createHmac, randomUUID } from "node:crypto";
import {
  constants,
  openSync,
  closeSync,
  readFileSync,
  writeFileSync,
  fstatSync,
} from "node:fs";
import { isAbsolute } from "node:path";
import { rentalColumn } from "@rentswoop/housing/enrichment";
import { remoteCatalog } from "./catalog-remote.ts";
import type { Selection } from "./catalog-analysis.ts";
import type { Edit, Item, Enrichment } from "../lib/catalog-api.ts";

type Plan = { at: number; before: Item; edit: Extract<Edit, { op: "enrich" }> };
function read(path: string): string {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.size > 1024 * 1024 ||
      stat.uid !== process.getuid?.() ||
      stat.mode & 0o077
    )
      throw Error("backup");
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}

// One immutable approval per home. Back up the exact projected fields and
// original operation before exposing a confirmation. Never persist credentials.
export function enrichmentSession(choice: Selection, path: string) {
  const {
    RENTSWOOP_CATALOG_ORIGIN: origin,
    RENTSWOOP_ENRICHMENT_TOKEN: token,
    RENTSWOOP_INSTALLATION: installation,
    RENTSWOOP_HOUSEHOLD: household,
  } = process.env;
  if (
    !isAbsolute(path) ||
    !origin ||
    !token ||
    !installation ||
    !household ||
    choice.mode !== "d1"
  )
    throw Error("access");
  const target = {
    installation,
    household,
    workspace: choice.workspace,
    epoch: choice.epoch,
  };
  const client = remoteCatalog(
    { origin, role: "enrichment", token, target },
    4,
  );
  const sign = (raw: string) =>
    createHmac("sha256", token)
      .update(JSON.stringify(["enrich-v1", origin, target, raw]))
      .digest("hex");
  return {
    async prepare(before: Item, change: Enrichment, at: number) {
      const { listing, page, version: expected } = before;
      const current = await client.inspect(page);
      if (
        current.listing !== listing ||
        current.version !== expected ||
        current.home !== before.home ||
        current.inactive
      )
        throw Error("identity");
      const fields = [
        ...Object.keys(change.costs),
        ...(change.text !== null ? [rentalColumn] : []),
      ];
      for (const name of fields) {
        const v = before.fields[name];
        if (
          v === undefined ||
          current.fields[name] !== v ||
          (name === rentalColumn ? typeof v !== "string" : v !== null)
        )
          throw Error("projection");
      }
      const plan: Plan = {
        at,
        before,
        edit: { ...change, page, listing, expected, replay: randomUUID() },
      };
      const raw = JSON.stringify(plan);
      if (Buffer.byteLength(raw) > 1024 * 1024) throw Error("backup");
      writeFileSync(path, raw, { flag: "wx", mode: 0o600, flush: true });
      if (read(path) !== raw) throw Error("backup");
      return {
        confirmation: sign(raw),
        expected,
        fields,
        expires: at + 900000,
      };
    },
    async apply(approval: string, now: number, checkOnly = false) {
      const raw = read(path);
      if (sign(raw) !== approval) throw Error("approval");
      const { at, edit }: Plan = JSON.parse(raw);
      if (
        !Number.isSafeInteger(at) ||
        now < at ||
        (!checkOnly && now - at > 900000)
      )
        throw Error("expired");
      const { current } = checkOnly
        ? await client.confirm(edit)
        : await client.apply(edit);
      if (
        current.inactive ||
        Object.entries(edit.costs).some(([k, v]) => current.fields[k] !== v) ||
        (edit.text !== null && current.fields[rentalColumn] !== edit.text)
      )
        throw Error("readback");
      return {
        source: "d1",
        mode: checkOnly ? "check" : "apply",
        verified: 1,
        version: current.version,
      };
    },
  };
}

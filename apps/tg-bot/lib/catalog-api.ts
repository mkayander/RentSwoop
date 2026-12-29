// Public data contract. No database, framework, or source page types.
export const catalogPath = "/api/catalog/v1";
export type Target = {
  installation: string;
  household: string;
  workspace: string;
  epoch: number;
};
export type Intake = {
  created: string;
  edited: string;
  firstSeen: string | null;
  title: string;
  url: string;
  rent?: number | null;
  fees?: number | null;
  parking?: number | null;
  beds?: number | null;
  useful?: number | null;
};
export type Enrichment = {
  op: "enrich";
  watermark: number;
  costs: { Fees?: number; Parking?: number };
  text: string | null;
};
export type Edit = {
  page: string;
  listing: string;
  expected: number;
  replay: string;
} & (
  | Enrichment
  | { op: "claim" }
  | { op: "recover"; owner: string | null }
  | {
      op: "complete";
      result: string;
      state: "Done" | "Blocked" | "Manual" | "Failed" | "Expired";
    }
  | { op: "intake"; source: Intake }
  | { op: "alias"; home: string; proof: "confirmed-unit" }
  | { op: "rate"; rating: number }
  | { op: "notes"; notes: string }
  | { op: "stage"; stage: string }
  | { op: "photo"; url: string }
);
export type Query = {
  op: "read" | "queue";
  after: string;
  watermark?: number;
  exact?: string;
};
export type Command =
  Edit | Query | { op: "receipt"; replay: string } | { op: "capabilities" };
export const roles = {
  housing: ["read"],
  analysis: ["read", "queue"],
  enrichment: ["read", "enrich"],
  discovery: ["read", "intake"],
  mail: ["read", "intake"],
  recovery: ["read", "intake"],
  photo: ["read", "photo"],
  reviewer: ["read", "queue", "claim", "complete"],
  operator: ["read", "queue", "recover", "notes", "stage", "alias", "rate"],
} as const;
export type Role = keyof typeof roles;
export type Item = {
  page: string;
  listing: string;
  home: string;
  version: number;
  created: string;
  edited: string;
  inactive: boolean;
  fields: Record<string, string | number | null>;
  owner?: string | null;
};
export type Page = {
  items: Item[];
  total: number;
  after: string | null;
  watermark: number;
};
export type Receipt = { page: string; version: number; replay: string };
export type CatalogStore = {
  page: (query: Query) => Promise<Page>;
  apply: (edit: Edit) => Promise<number>;
  receipt: (replay: string) => Promise<Receipt | null>;
};
export class Rejected extends Error {
  status: number;
  constructor(status: number) {
    super("Catalog request rejected");
    this.status = status;
  }
}
const attrs = {
  enrich: ["watermark", "costs", "text"],
  claim: [],
  recover: ["owner"],
  complete: ["state", "result"],
  intake: ["source"],
  alias: ["home", "proof"],
  rate: ["rating"],
  notes: ["notes"],
  stage: ["stage"],
  photo: ["url"],
} as const;
const hex = (id: unknown) =>
  typeof id === "string" && /^[a-f0-9]{32}$/.test(id);
const key = (id: unknown) =>
  typeof id === "string" && /^[a-zA-Z0-9_:.-]{1,120}$/.test(id);
function validate(edit: Edit) {
  const { page, listing, replay, expected, op } = edit;
  const keys = ["op", "page", "listing", "expected", "replay", ...attrs[op]];
  if (
    !hex(page) ||
    typeof listing !== "string" ||
    !/^[-\w.]{1,64}:[\w.-]{1,180}$/.test(listing) ||
    !key(replay) ||
    !Number.isSafeInteger(expected) ||
    expected < 0 ||
    Object.keys(edit).length !== keys.length ||
    keys.some((k) => !Object.hasOwn(edit, k))
  )
    throw new Rejected(400);
  if (
    op === "enrich" &&
    (!Number.isSafeInteger(edit.watermark) ||
      edit.watermark < 1 ||
      !edit.costs ||
      typeof edit.costs !== "object" ||
      Array.isArray(edit.costs) ||
      Object.entries(edit.costs).some(
        ([k, v]) =>
          !["Fees", "Parking"].includes(k) || !Number.isFinite(v) || v < 0,
      ) ||
      (edit.text === null
        ? !Object.keys(edit.costs).length
        : typeof edit.text !== "string" ||
          !edit.text ||
          edit.text.length > 12000))
  )
    throw new Rejected(400);
  if (op === "intake") {
    const s = edit.source;
    if (
      !s ||
      typeof s.title !== "string" ||
      !s.title.trim() ||
      s.title.length > 2048 ||
      typeof s.url !== "string" ||
      ![
        s.created,
        s.edited,
        ...(s.firstSeen === null ? [] : [s.firstSeen]),
      ].every(
        (value) =>
          typeof value === "string" && Number.isFinite(Date.parse(value)),
      ) ||
      Object.keys(s).some(
        (k) =>
          ![
            "title",
            "created",
            "edited",
            "firstSeen",
            "url",
            "rent",
            "fees",
            "parking",
            "beds",
            "useful",
          ].includes(k),
      )
    )
      throw new Rejected(400);
  }
  if (
    (op === "alias" && !hex(edit.home)) ||
    (op === "photo" && typeof edit.url !== "string") ||
    (op === "complete" &&
      !["Done", "Manual", "Blocked", "Failed", "Expired"].includes(edit.state))
  )
    throw new Rejected(400);
}
export async function execute(store: CatalogStore, role: Role, cmd: Command) {
  const operations: readonly string[] = roles[role];
  if (cmd.op === "capabilities")
    return {
      version: 1,
      role,
      operations,
      pageSize: 20,
      receipts: role !== "housing" && role !== "analysis",
      projection: false,
    };
  if (cmd.op === "receipt" && role !== "housing" && role !== "analysis") {
    if (!key(cmd.replay)) throw new Rejected(400);
    return { receipt: await store.receipt(cmd.replay) };
  }
  if (!operations.includes(cmd.op)) throw new Rejected(403);
  if (cmd.op === "read" || cmd.op === "queue") {
    if (
      (cmd.exact !== undefined && (!hex(cmd.exact) || cmd.after !== "")) ||
      (cmd.after !== "" &&
        (!hex(cmd.after) || !Number.isSafeInteger(cmd.watermark)))
    )
      throw new Rejected(400);
    const page = await store.page(cmd);
    if (cmd.watermark !== undefined && cmd.watermark !== page.watermark)
      throw new Rejected(409);
    return page;
  }
  if (!("page" in cmd)) throw new Rejected(400);
  validate(cmd);
  const version = await store.apply(cmd);
  return { receipt: { version, page: cmd.page, replay: cmd.replay } };
}

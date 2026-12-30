import {
  catalogPath,
  roles,
  type Role,
  type Target,
  type Edit,
  type Item,
  type Page,
  type Command,
  type Receipt,
} from "../lib/catalog-api.ts";

type Access = {
  shadowOnly?: boolean;
  origin: string;
  target: Target;
  token: string;
  role: Role;
};
// A stopped run never takes ownership of pending work. Its caller retains the
// original replay key and input until both stores have confirmed the outcome.
export function remoteCatalog(
  access: Access,
  requests: number,
  transport = fetch,
) {
  const { origin, target, token, role, shadowOnly } = structuredClone(access);
  const url = new URL(origin);
  if (
    (shadowOnly !== undefined &&
      (typeof shadowOnly !== "boolean" ||
        (shadowOnly && role !== "analysis" && role !== "housing"))) ||
    url.protocol !== "https:" ||
    url.origin !== origin ||
    !/^rsc1_[a-f0-9]{64}$/.test(token) ||
    !Number.isSafeInteger(requests) ||
    requests < 0 ||
    !Object.hasOwn(roles, role)
  )
    throw Error("Invalid private catalog configuration");
  let ready = false;
  async function call<T>(command: Command): Promise<T> {
    if (requests <= 0) throw Error("Catalog request budget exhausted");
    requests--;
    const response = await transport(origin + catalogPath, {
      method: "POST",
      headers: {
        ...(shadowOnly ? { "x-catalog-mode": "shadow" } : {}),
        authorization: "Bearer " + token,
        "content-type": "application/json",
      },
      body: JSON.stringify({ target, command }),
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    }).catch(() => {
      throw Error("Catalog outcome unknown");
    });
    if (response.status !== 200)
      throw Error("Catalog held (" + response.status + ")");
    return response.json().catch(() => {
      throw Error("Unconfirmed catalog response");
    }) as Promise<T>;
  }
  async function capabilities() {
    const report = await call<{
      role: Role;
      operations: string[];
      version: number;
      projection: boolean;
      pageSize: number;
      receipts: boolean;
      ratingProperty?: string;
    }>({ op: "capabilities" });
    if (
      report.version !== 1 ||
      report.role !== role ||
      report.pageSize !== 20 ||
      report.projection !== false ||
      report.receipts !== (role !== "housing" && role !== "analysis") ||
      JSON.stringify(report.operations) !== JSON.stringify(roles[role])
    )
      throw Error("Unexpected catalog grant");
    ready = true;
    return report;
  }
  async function authorize(op: string) {
    if (!(roles[role] as readonly string[]).includes(op))
      throw Error("Operation not granted");
    if (!ready) await capabilities();
  }
  async function inventory(op: "read" | "queue" = "read") {
    await authorize(op);
    const rows: Item[] = [];
    let watermark: number | undefined,
      total: number | undefined,
      after = "";
    for (let n = 0; n < 100; n++) {
      const data: Page = await call({ op, after, watermark });
      watermark ??= data.watermark;
      total ??= data.total;
      if (
        !Number.isSafeInteger(total) ||
        total > 2000 ||
        !Number.isSafeInteger(watermark) ||
        watermark !== data.watermark ||
        total !== data.total ||
        !Array.isArray(data.items) ||
        data.items.length > 20
      )
        throw Error("Catalog drift");
      for (const row of data.items) {
        if (
          !/^[a-f0-9]{32}$/.test(row.page) ||
          row.page <= after ||
          !Number.isSafeInteger(row.version) ||
          row.version < 1 ||
          !row.listing ||
          !row.fields
        )
          throw Error("Invalid catalog row");
        rows.push(row);
        after = row.page;
      }
      if (data.after === null && rows.length === total)
        return { rows, watermark };
      if (data.after !== after || data.items.length !== 20) break;
    }
    throw Error("Incomplete catalog");
  }
  async function inspect(page: string, queue = false) {
    await authorize(queue ? "queue" : "read");
    if (!/^[a-f0-9]{32}$/.test(page)) throw Error("Invalid page");
    const resultPage = await call<Page>({
      op: queue ? "queue" : "read",
      after: "",
      exact: page,
    });
    const current = resultPage.items[0];
    if (
      resultPage.total !== 1 ||
      resultPage.items.length !== 1 ||
      resultPage.after !== null ||
      current?.page !== page ||
      !Number.isSafeInteger(current.version) ||
      current.version < 1 ||
      !current.fields
    )
      throw Error("Missing catalog row");
    return current;
  }
  async function apply(input: Edit) {
    const edit = structuredClone(input);
    await authorize(edit.op);
    if (requests < 3) throw Error("Catalog request budget exhausted");
    const result = await call<{ receipt: Receipt }>(edit);
    if (!result.receipt) throw Error("Unconfirmed catalog receipt");
    return check(edit, result.receipt);
  }
  async function check(edit: Edit, submitted: Receipt | null | undefined) {
    await authorize(edit.op);
    const confirmed = await call<{ receipt: Receipt | null }>({
      op: "receipt",
      replay: edit.replay,
    });
    for (const r of [
      confirmed.receipt,
      ...(submitted === null ? [] : [submitted]),
    ])
      if (
        !r ||
        r.replay !== edit.replay ||
        r.version !== edit.expected + 1 ||
        r.page !== edit.page
      )
        throw Error("Unconfirmed catalog receipt");
    const queue = ["recover", "claim", "complete"].includes(edit.op);
    const current = await inspect(edit.page, queue);
    if (
      current.version !== edit.expected + 1 ||
      current.listing !== edit.listing
    )
      throw Error("Reconcile newer catalog revision");
    return { receipt: confirmed.receipt!, current };
  }
  return {
    capabilities,
    inventory,
    inspect,
    apply,
    confirm: (edit: Edit) => check(structuredClone(edit), null),
  };
}

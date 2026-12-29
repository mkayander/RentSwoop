import { createHmac } from "node:crypto";
import {
  constants,
  openSync,
  closeSync,
  readFileSync,
  fstatSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute } from "node:path";
import { remoteCatalog } from "./catalog-remote.ts";
import { type Edit, type Item } from "../lib/catalog-api.ts";

type Access = Parameters<typeof remoteCatalog>[0] & { ratingProperty: string };
type Change = Extract<
  Edit,
  { op: "rate" | "stage" | "notes" | "recover" | "alias" }
>;
function valid(edit: Change) {
  switch (edit.op) {
    case "stage":
      return ["New", "History", "Shortlist", "Review"].includes(edit.stage);
    case "notes":
      return typeof edit.notes === "string" && edit.notes.length <= 2000;
    case "rate":
      return (
        Number.isInteger(edit.rating) && edit.rating >= 1 && edit.rating <= 5
      );
    case "alias":
      return (
        edit.proof === "confirmed-unit" &&
        typeof edit.home === "string" &&
        /^[a-f0-9]{32}$/.test(edit.home)
      );
    case "recover":
      return (
        edit.owner === null ||
        (typeof edit.owner === "string" && edit.owner.length > 0)
      );
    default:
      return false;
  }
}
function matches(row: Item, edit: Change, ratingProperty: string) {
  switch (edit.op) {
    case "stage":
      return row.fields.Stage === edit.stage;
    case "notes":
      return row.fields.Notes === edit.notes;
    case "rate":
      return row.fields[ratingProperty] === edit.rating;
    case "alias":
      return row.home === edit.home;
    case "recover":
      return row.fields.State === "Queued" && row.owner === null;
  }
}
export async function operator(
  args: string[],
  input: string,
  transport = fetch,
) {
  const [mode, path, output, ...extra] = args;
  if (!path || !isAbsolute(path) || extra.length)
    throw Error("Invalid arguments");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  let access: Access;
  try {
    const stat = fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.size > 8192 ||
      stat.uid !== process.getuid?.() ||
      (stat.mode & 0o077) !== 0
    )
      throw Error("Private profile required");
    access = JSON.parse(readFileSync(fd, "utf8"));
  } finally {
    closeSync(fd);
  }
  if (
    access.role !== "operator" ||
    typeof access.ratingProperty !== "string" ||
    !access.ratingProperty.trim()
  )
    throw Error("Operator scope required");
  const view = mode === "inventory" || mode === "queue";
  const client = remoteCatalog(access, view ? 101 : 4, transport);
  if (view) {
    if (!output || !isAbsolute(output) || input)
      throw Error("Private destination required");
    const data = await client.inventory(mode === "queue" ? "queue" : "read");
    writeFileSync(output, JSON.stringify(data), { flag: "wx", mode: 0o600 });
    return { mode, count: data.rows.length };
  }
  if (
    output !== undefined ||
    !["preview", "apply"].includes(mode) ||
    input.length > 32000
  )
    throw Error("Invalid arguments");
  const { edit, confirmation }: { edit: Change; confirmation?: string } =
    JSON.parse(input);
  if (
    !valid(edit) ||
    typeof edit.page !== "string" ||
    !/^[a-f0-9]{32}$/.test(edit.page) ||
    typeof edit.replay !== "string" ||
    !/^[a-zA-Z0-9_:.-]{1,120}$/.test(edit.replay)
  )
    throw Error("Invalid edit");
  const digest = createHmac("sha256", access.token)
    .update(
      JSON.stringify([
        "catalog-operator-v1",
        access.origin,
        access.target,
        access.ratingProperty,
        edit,
      ]),
    )
    .digest("hex");
  if (mode === "apply" && confirmation !== digest)
    throw Error("Preview required");
  if (
    edit.op === "rate" &&
    (await client.capabilities()).ratingProperty !== access.ratingProperty
  )
    throw Error("Rating mapping changed");
  if (mode === "preview") {
    const current = await client.inspect(edit.page, edit.op === "recover");
    if (
      current.version !== edit.expected ||
      current.listing !== edit.listing ||
      (edit.op === "recover" &&
        (current.owner !== edit.owner || current.fields.State !== "Working"))
    )
      throw Error("Stale target");
    if (
      edit.op === "alias" &&
      edit.home !== edit.page &&
      (await client.inspect(edit.home)).home !== edit.home
    )
      throw Error("Not a root");
    return { mode, op: edit.op, expected: edit.expected, confirmation: digest };
  }

  const { current } = await client.apply(edit);
  if (!matches(current, edit, access.ratingProperty))
    throw Error("Unconfirmed field");
  return { mode, op: edit.op, version: current.version, verified: true };
}
if (import.meta.main) {
  try {
    const args = process.argv.slice(2);
    const input = ["apply", "preview"].includes(args[0])
      ? readFileSync(0, "utf8")
      : "";
    console.log(JSON.stringify(await operator(args, input)));
  } catch {
    console.error(
      "Catalog operation held. Keep the original edit and replay key. Check scope, receipt and current revision privately before retrying.",
    );
    process.exitCode = 1;
  }
}

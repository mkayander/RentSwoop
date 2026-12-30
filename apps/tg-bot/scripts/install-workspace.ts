import {
  hash,
  diff,
  schemas,
  type Profile,
  type State,
  type planner,
  type Role,
} from "./installation.ts";

const options: Record<string, string[]> = {
  Stage: ["New", "Review", "Shortlist"],
  Check: ["Pending", "Verified", "Blocked"],
  Garage: ["Included", "Conflict", "Extra", "Unknown"],
  Pets: ["Allowed", "Ask", "No"],
  State: [
    "Queued",
    "Working",
    "Done",
    "Failed",
    "Manual",
    "Blocked",
    "Expired",
  ],
};
type Source = { id: string; properties: Record<string, { type: string }> };
export type Api = <T>(
  path: string,
  method?: string,
  body?: unknown,
) => Promise<T>;
type Page = {
  has_more: boolean;
  next_cursor: string | null;
  results: { type: string }[];
};
async function inspectParent(api: Api, parent: string) {
  let path = "blocks/" + parent + "/children?page_size=100";
  const seen = new Set<string>();
  let databases = 0;
  while (true) {
    if (seen.has(path)) throw Error("pagination");
    seen.add(path);
    const page = await api<Page>(path);
    databases += page.results.filter((r) => r.type === "child_database").length;
    if (page.has_more === false) return databases;
    if (!page.next_cursor) throw Error("pagination");
    path =
      "blocks/" +
      parent +
      "/children?page_size=100&start_cursor=" +
      encodeURIComponent(page.next_cursor);
  }
}
export async function workspace(
  p: Profile,
  state: State,
  step: ReturnType<typeof planner>["step"],
  api: Api,
  rating = "Rating",
) {
  const roles: Role[] = ["inventory"];
  if (p.mode === "automated") roles.push("queue");
  if (p.monitor) roles.push("contacts");
  if (!p.rights) {
    step(
      "consent",
      "skip",
      "Confirm connection read/update and required insert rights only on the selected sources or parent, then set rights true.",
    );
    return;
  }
  const bound = new Set<string>();
  for (const role of roles) {
    const id = p[role] ?? state.sources[role];
    if (
      id &&
      (bound.has(id) || (state.sources[role] && state.sources[role] !== id))
    )
      throw Error("source drift");
    const current = id ? await api<Source>("data_sources/" + id) : undefined;
    const required: Record<string, string> = { ...schemas[role] };
    if (role === "inventory" && rating !== "Rating") {
      if (
        !rating ||
        Object.hasOwn(required, rating) ||
        ["Location evidence", "Housing facts", "Notes", "__proto__"].includes(
          rating,
        ) ||
        !id
      )
        throw Error("rating");
      delete required.Rating;
      if (current?.properties[rating]?.type !== "number") {
        step(
          role,
          "skip",
          "Check the installed custom rating column. Restore the original Number field before resuming.",
          undefined,
          undefined,
          "failed",
        );
        continue;
      }
    }
    if (role === "inventory" && p.mode === "automated")
      required.Notes = "rich_text";

    if (current && current.id.replaceAll("-", "") !== id)
      throw Error("source identity");
    if (id) {
      bound.add(id);
      state.sources[role] = id;
    }
    const { add, conflicts } = diff(required, current?.properties ?? {});
    const properties = Object.fromEntries(
      Object.entries(add).map(([field, type]) => [
        field,
        {
          [type]:
            type === "select"
              ? { options: options[field].map((name) => ({ name })) }
              : {},
        },
      ]),
    );
    if (conflicts.length) {
      step(
        role,
        "skip",
        "Resolve incompatible fields manually. No rename or deletion.",
        undefined,
        { add, conflicts },
        "failed",
      );
      continue;
    }
    if (!id) {
      if (!p.parent) throw Error("missing parent");
      const count = await inspectParent(api, p.parent);
      if (
        count >
          Object.keys(state.sources).filter((k) => !p[k as Role]).length ||
        state.pending === role
      ) {
        step(
          role,
          "skip",
          "Inspect existing tables. Bind the verified compact data source ID or select a dedicated empty parent.",
          undefined,
          { add },
          "failed",
        );
        continue;
      }
      step(
        role,
        "create",
        "Create a private database under the selected parent.",
        async () => {
          const db = await api<{ data_sources: { id: string }[] }>(
            "databases",
            "POST",
            {
              parent: { type: "page_id", page_id: p.parent },
              title: [{ type: "text", text: { content: "RentSwoop " + role } }],
              initial_data_source: { properties },
            },
          );
          if (db.data_sources.length !== 1) throw Error("creation uncertain");
          const created = db.data_sources[0].id.replaceAll("-", "");
          if (!/^[a-f0-9]{32}$/.test(created)) throw Error("invalid id");
          state.sources[role] = created;
        },
        { add },
      );
    } else if (Object.keys(add).length) {
      step(
        role,
        "change",
        "Add missing properties only.",
        async () => {
          await api("data_sources/" + id, "PATCH", { properties });
        },
        { add },
      );
    } else
      step(role, "reuse", "Verified source identity and required properties.");
  }
}

// The operator supplies a database ID from independent creation evidence.
// Never search by title, repeat a POST or silently bind a pre-existing table.
export async function recoverSource(
  p: Profile,
  state: State,
  database: string,
  api: Api,
  approval?: string,
) {
  const request = state.sourceRequest;
  const role = request?.role;
  const valid = (value: string) =>
    typeof value === "string" && /^[a-f0-9]{32}$/.test(value);
  if (
    !request ||
    typeof role !== "string" ||
    !Object.hasOwn(schemas, role) ||
    !p.rights ||
    !p.parent ||
    !valid(database) ||
    [
      p.inventory,
      p.queue,
      p.contacts,
      p.parent,
      p.journal,
      ...Object.values(state.sources),
    ].includes(database) ||
    (role === "queue" && p.mode !== "automated") ||
    (role === "contacts" && !p.monitor) ||
    state.pending !== role ||
    state.sources[role] ||
    p[role] ||
    state.db ||
    state.worker ||
    state.pair ||
    state.databaseRequest ||
    state.target !== hash([p.account, p.bot, p.installation]) ||
    typeof request.attempt !== "string" ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(request.attempt) ||
    request.profile !== hash([p, state.sources])
  )
    throw Error("No matching interrupted creation");
  const db = await api<{
    id: string;
    in_trash: boolean;
    parent: { type: string; page_id: string };
    data_sources: { id: string }[];
  }>("databases/" + database);
  if (
    db.id.replaceAll("-", "") !== database ||
    db.in_trash !== false ||
    db.parent.type !== "page_id" ||
    db.parent.page_id.replaceAll("-", "") !== p.parent ||
    !Array.isArray(db.data_sources) ||
    db.data_sources.length !== 1
  )
    throw Error("Unexpected database");
  const id = db.data_sources[0].id.replaceAll("-", "");
  if (
    !valid(id) ||
    [
      p.inventory,
      p.queue,
      p.contacts,
      p.journal,
      p.parent,
      database,
      ...Object.values(state.sources),
    ].includes(id)
  )
    throw Error("Unexpected source");
  const source = await api<
    Source & {
      in_trash: boolean;
      parent: { type: string; database_id: string };
    }
  >("data_sources/" + id);
  const desired: Record<string, string> = { ...schemas[role] };
  if (role === "inventory" && p.mode === "automated")
    desired.Notes = "rich_text";
  const { add, conflicts } = diff(desired, source.properties);
  if (
    source.id.replaceAll("-", "") !== id ||
    source.in_trash !== false ||
    source.parent.type !== "database_id" ||
    source.parent.database_id.replaceAll("-", "") !== database ||
    Object.keys(add).length ||
    conflicts.length ||
    Object.keys(source.properties).length !== Object.keys(desired).length
  )
    throw Error("Unexpected source");
  const digest = hash({
    operation: "recover-source",
    state,
    database,
    id,
    desired,
  });
  if (approval === undefined)
    return {
      version: 1,
      exit: 2,
      next: "recover-source",
      role,
      approval: digest,
      effect:
        "Confirm the creation audit before binding the verified source locally.",
    };
  if (approval !== digest) throw Error("Approval changed");
  const next = structuredClone(state);
  next.sources[role] = id;
  next.verified = [...new Set([...(next.verified ?? []), role])];
  delete next.pending;
  delete next.sourceRequest;
  return { version: 1, exit: 2, next: "plan", checkpoint: next };
}

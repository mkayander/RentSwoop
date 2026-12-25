export type TermSource = { page: string; providerId: string };
export type TermObservation = TermSource & {
  observed: string;
  location: "title" | "feature" | "description";
  status?: "published" | "blocked" | "withdrawn";
  pets?: "allowed" | "forbidden";
  lease?: "residential" | "seasonal";
};
export type TermInput = {
  aliases?: readonly (TermSource & { confirmed: boolean })[];
  observations: readonly TermObservation[];
};

function invalid(): never {
  throw Error("Invalid term evidence");
}

function bounded(value: unknown, limit: number): boolean {
  return Array.isArray(value) && value.length <= limit;
}

function identity(source: TermSource) {
  if (
    !source ||
    typeof source.page !== "string" ||
    !/^[a-f0-9]{32}$/.test(source.page) ||
    typeof source.providerId !== "string" ||
    source.providerId.length > 200 ||
    !/^[\w.-]+:[\w.-]+$/.test(source.providerId)
  )
    invalid();
  return source.page + "/" + source.providerId;
}

function validate(o: TermObservation, now: number) {
  const id = identity(o);
  if (
    typeof o.observed !== "string" ||
    o.observed.length !== 24 ||
    !Number.isFinite(Date.parse(o.observed)) ||
    new Date(o.observed).toISOString() !== o.observed ||
    Date.parse(o.observed) > now ||
    !["title", "feature", "description"].includes(o.location) ||
    ![undefined, "published", "blocked", "withdrawn"].includes(o.status) ||
    ![undefined, "allowed", "forbidden"].includes(o.pets) ||
    ![undefined, "residential", "seasonal"].includes(o.lease) ||
    (o.status !== undefined &&
      o.status !== "published" &&
      (o.pets !== undefined || o.lease !== undefined))
  )
    invalid();
  return id;
}

// Process each explicit claim independently. A later feature can correct a
// feature, but never silently override a different portal or a page title.
function claims(primary: TermSource, input: TermInput, now: number) {
  const aliases = input?.aliases === undefined ? [] : input.aliases;
  if (
    !Number.isSafeInteger(now) ||
    now < 0 ||
    !bounded(aliases, 100) ||
    !bounded(input?.observations, 1000)
  )
    invalid();
  const sources = new Map([[identity(primary), true]]);
  for (const alias of aliases) {
    const id = identity(alias);
    if (typeof alias.confirmed !== "boolean" || sources.has(id)) invalid();
    sources.set(id, alias.confirmed);
  }

  const latest = new Map<string, string>();
  const interrupted = {
    blocked: new Map<string, string>(),
    withdrawn: new Map<string, string>(),
  };
  const facts = new Map<
    string,
    { key: string; id: string; fact: TermObservation }
  >();
  for (const o of input.observations) {
    const id = validate(o, now);
    if (!sources.get(id)) continue;
    const { observed, location, page, providerId } = o;
    if (o.status === "blocked" || o.status === "withdrawn") {
      const attempts = interrupted[o.status];
      if (observed > (attempts.get(id) ?? "")) attempts.set(id, observed);
      continue;
    }
    for (const field of ["pets", "lease"] as const) {
      const value = o[field];
      if (!value) continue;
      const key = [id, location, field].join("/");
      if (observed < (latest.get(key) ?? "")) continue;
      latest.set(key, observed);
      facts.set(key + "/" + value, {
        key,
        id,
        fact: { page, providerId, observed, location, [field]: value },
      });
    }
  }

  // Keep simultaneous contradictions, deduplicate replays and use a stable
  // order even when the caller supplied the history in reverse.
  return [...facts.keys()].sort().flatMap((name) => {
    const { fact, id, key } = facts.get(name)!;
    if (latest.get(key) !== fact.observed) return [];
    const status =
      (interrupted.withdrawn.get(id) ?? "") >= fact.observed
        ? "withdrawn"
        : (interrupted.blocked.get(id) ?? "") >= fact.observed
          ? "blocked"
          : "published";
    const restriction = fact.pets === "forbidden" || fact.lease === "seasonal";
    const current =
      now - Date.parse(fact.observed) <= 86_400_000 &&
      (status === "published" || (restriction && status === "blocked"));
    return [{ ...fact, current, status } as const];
  });
}

export function reconcileTerms(
  primary: TermSource,
  input: TermInput,
  now: number,
  requirePets: boolean,
) {
  if (typeof requirePets !== "boolean") invalid();
  const evidence = claims(primary, input, now);
  const ban = evidence.some((e) => e.pets === "forbidden");
  const allowed = evidence.some((e) => e.current && e.pets === "allowed");
  const seasonal = evidence.some((e) => e.lease === "seasonal");
  const residential = evidence.some(
    (e) => e.current && e.lease === "residential",
  );
  const pets = ban
    ? allowed
      ? "conflict"
      : "forbidden"
    : allowed
      ? "allowed"
      : "unknown";
  const lease = seasonal
    ? residential
      ? "conflict"
      : evidence.some((e) => e.location !== "title" && e.lease === "seasonal")
        ? "seasonal"
        : "unknown"
    : residential
      ? "residential"
      : "unknown";

  const exclude = evidence.some(
    (e) =>
      e.current &&
      ((requirePets && e.pets === "forbidden") ||
        (e.location !== "title" && e.lease === "seasonal")),
  );
  const conflict =
    pets === "conflict" ||
    lease === "conflict" ||
    (!exclude && ((requirePets && ban) || seasonal));
  const questions: string[] = [];
  if (ban && (requirePets || allowed))
    questions.push(
      "Can the landlord confirm in writing that the pet ban has been lifted for this unit and pets are permitted in the lease?",
    );
  else if (requirePets && !allowed)
    questions.push("Does the lease for this unit permit pets?");
  if (seasonal)
    questions.push(
      "Can the landlord confirm in writing whether this unit offers a renewable permanent-residence lease despite the seasonal wording?",
    );
  else if (!residential)
    questions.push("Is a permanent-residence lease available for this unit?");
  return { pets, lease, exclude, conflict, questions, evidence } as const;
}

export type TermDecision = ReturnType<typeof reconcileTerms>;

import { previewDraft } from "@rentswoop/housing/setup";
import { checkProfile, hash, type Profile } from "./installation.ts";

// The host selects the account and destination independently of the draft.
// No credentials, policy overrides, live actions or message permissions.
type Binding = Pick<
  Profile,
  | "installation"
  | "account"
  | "bot"
  | "parent"
  | "operators"
  | "schedule"
  | "mailFilter"
  | "reviewer"
  | "rights"
> & {
  version: 1;
  issuedAt: number;
};
export function prepareProfile(
  draft: unknown,
  binding: unknown,
  account: string | undefined,
  now = Date.now(),
) {
  const b = binding as Binding;
  const keys = [
    "version",
    "issuedAt",
    "installation",
    "account",
    "bot",
    "parent",
    "rights",
    "operators",
    "schedule",
    "mailFilter",
    "reviewer",
  ];
  if (
    !b ||
    b.version !== 1 ||
    Object.keys(b).length !== keys.length ||
    keys.some((k) => !Object.hasOwn(b, k)) ||
    !Number.isSafeInteger(b.issuedAt) ||
    !Number.isSafeInteger(now) ||
    b.issuedAt <= 0 ||
    b.issuedAt > now ||
    now - b.issuedAt > 900000 ||
    b.account !== account ||
    typeof b.parent !== "string"
  )
    throw Error("Invalid host binding");
  const { profile: preferences } = previewDraft(draft);
  const {
    installation,
    account: selected,
    bot,
    parent,
    operators,
    schedule,
    mailFilter,
    reviewer,
    rights,
  } = b;
  const profile = checkProfile({
    ...preferences,
    installation,
    account: selected,
    bot,
    parent,
    operators,
    schedule,
    mailFilter,
    reviewer,
    rights,
  });
  const approval = hash({ action: "prepare", issuedAt: b.issuedAt, profile });
  return { profile, approval };
}

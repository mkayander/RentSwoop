import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

function defaultDirectory() {
  const home = process.env.XDG_CONFIG_HOME;
  return join(
    home && isAbsolute(home) ? home : join(homedir(), ".config"),
    "rentswoop",
  );
}

// Only pass token material through pipes. Bind ciphertext to the credential name.
function transform(action: "encrypt" | "decrypt", name: string, input: Buffer) {
  const result = spawnSync(
    "systemd-creds",
    [action, "--user", "--name=rentswoop-" + name, "-", "-"],
    { input, timeout: 10000 },
  );
  if (result.status !== 0 || !result.stdout.length)
    throw Error(
      "Cannot " +
        action +
        " the local credential. Check systemd-creds --user or supply the token through the environment.",
    );
  return result.stdout;
}

export function canCache() {
  try {
    const probe = Buffer.from("probe");
    return transform(
      "decrypt",
      "probe",
      transform("encrypt", "probe", probe),
    ).equals(probe);
  } catch {
    return false;
  }
}

export function credentialStore(dir = defaultDirectory()) {
  const file = (name: string) => {
    if (!["telegram", "notion"].includes(name))
      throw Error("Unknown credential");
    return join(dir, name + ".cred");
  };
  return {
    has: (name: string) => existsSync(file(name)),
    forget: (name: string) => {
      rmSync(file(name), { force: true });
    },
    load(name: string) {
      return transform("decrypt", name, readFileSync(file(name))).toString(
        "utf8",
      );
    },
    save(name: string, value: string) {
      const target = file(name);
      const encrypted = transform("encrypt", name, Buffer.from(value));
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const tmp = target + "." + randomUUID();
      try {
        writeFileSync(tmp, encrypted, { flag: "wx", mode: 0o600 });
        renameSync(tmp, target);
      } finally {
        rmSync(tmp, { force: true });
      }
    },
  };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const store = credentialStore();
  const [, , action, name] = process.argv;
  if (action === "available") process.exitCode = canCache() ? 0 : 1;
  else if (action === "has") process.exitCode = store.has(name) ? 0 : 1;
  else if (action === "forget") {
    for (const key of name ? [name] : ["telegram", "notion"]) store.forget(key);
    console.log(
      "Local credential cache cleared for " + (name || "both tokens") + ".",
    );
  } else throw Error("Expected available, has or forget");
}

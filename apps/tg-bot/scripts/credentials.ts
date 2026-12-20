import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

// Keep plaintext out of command lines, logs, shell history and files.
function dpapi(action: "Protect" | "Unprotect", input: Buffer) {
  const command = `
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.Security
    $bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())
    $result = [Security.Cryptography.ProtectedData]::${action}($bytes, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    [Console]::Out.Write([Convert]::ToBase64String($result))
  `;
  const r = spawnSync(
    join(
      process.env.SystemRoot!,
      "System32/WindowsPowerShell/v1.0/powershell.exe",
    ),
    ["-NoProfile", "-NonInteractive", "-Command", command],
    {
      input: input.toString("base64"),
      encoding: "utf8",
      windowsHide: true,
      timeout: 15000,
    },
  );
  if (r.status !== 0 || !r.stdout)
    throw Error(
      "Windows credential storage failed. Check your Windows account or run bash setup.sh forget to clear the local cache.",
    );
  return Buffer.from(r.stdout.trim(), "base64");
}

function defaultDirectory() {
  const home = process.env.LOCALAPPDATA;
  if (process.platform !== "win32" || !home) return;
  const legacy = join(home, "BarcelonaHousingBot");
  return existsSync(legacy) ? legacy : join(home, "RentSwoop");
}

export function credentialStore(dir = defaultDirectory()) {
  const file = (name: string) => {
    if (!["telegram", "notion"].includes(name))
      throw Error("Unknown credential");
    if (!dir)
      throw Error(
        "No saved credentials. Use bash setup.sh for interactive input.",
      );
    return join(dir, name + ".dpapi");
  };
  return {
    has: (name: string) => !!dir && existsSync(file(name)),
    forget: (name: string) => {
      if (dir) rmSync(file(name), { force: true });
    },
    load(name: string) {
      return dpapi("Unprotect", readFileSync(file(name))).toString("utf8");
    },
    save(name: string, value: string) {
      if (!dir) return;
      const target = file(name);
      const encrypted = dpapi("Protect", Buffer.from(value));
      mkdirSync(dir, { recursive: true });
      const tmp = target + "." + randomUUID();
      try {
        writeFileSync(tmp, encrypted, { flag: "wx" });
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
  if (action === "has") process.exitCode = store.has(name) ? 0 : 1;
  else if (action === "forget") {
    for (const key of name ? [name] : ["telegram", "notion"]) store.forget(key);
    console.log(
      "Local credential cache cleared for " + (name || "both tokens") + ".",
    );
  } else throw Error("Expected has or forget");
}

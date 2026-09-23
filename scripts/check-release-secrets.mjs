// Scan Git's candidate files, never print matching secret values.
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { parse } from "dotenv";

const files = [...new Set(execFileSync("git", ["ls-files", "-co", "--exclude-standard", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean))];
const secrets = [];
for (const file of [".env", "apps/api/.env", "apps/landing/.env.local"]) {
  if (!existsSync(file)) continue;
  for (const [key, value] of Object.entries(parse(readFileSync(file)))) {
    if (!key.startsWith("NEXT_PUBLIC_") && /SECRET|PRIVATE_KEY|API_KEY|ENCRYPTION_KEY|KIT_KEY|DATABASE_URL|DIRECT_URL/.test(key)
      && value.length >= 16 && !/dev-only|change[-_ ]?me|your[-_ ]|placeholder|example/i.test(value)) secrets.push({ key, value });
  }
}
const findings = [];
for (const file of files) {
  if (!existsSync(file)) continue;
  if (/(^|\/)\.env(?:\.|$)/.test(file) && !file.endsWith(".env.example") || /\.(?:db|sqlite3?|pem|key|p12|pfx)$/.test(file) || /(^|\/)\.local-test\//.test(file)) {
    findings.push({ file, reason: "Sensitive/local filename" }); continue;
  }
  const content = readFileSync(file);
  if (content.includes(0)) continue;
  const source = content.toString("utf8");
  for (const secret of secrets) if (source.includes(secret.value)) findings.push({ file, reason: `Contains configured ${secret.key}` });
  if (/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(source)) findings.push({ file, reason: "Private key material" });
  if (/\b(?:ghp_|gho_|github_pat_|sk-proj-)[A-Za-z0-9_]{30,}\b/.test(source)) findings.push({ file, reason: "Credential-shaped token" });
}
console.log(JSON.stringify({ checkedFiles: files.length, findings }));
process.exitCode = findings.length ? 1 : 0;

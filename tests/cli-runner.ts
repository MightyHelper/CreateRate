import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("./cli-under-test.mjs", import.meta.url));

export function run(args: string[], input?: string) {
  const result = spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", input });
  if (result.error) throw result.error;
  return result;
}

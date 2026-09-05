import { readdirSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { spawnSync } from "node:child_process";

function collectJavaScriptFiles(directory) {
  const files = [];

  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    const stats = statSync(path);

    if (stats.isDirectory()) {
      files.push(...collectJavaScriptFiles(path));
    } else if (extname(path) === ".js") {
      files.push(path);
    }
  }

  return files;
}

const files = [
  ...collectJavaScriptFiles("src"),
  ...collectJavaScriptFiles("scripts"),
  ...collectJavaScriptFiles("test"),
];

for (const file of files) {
  const result = spawnSync(process.execPath, ["--check", file], {
    stdio: "inherit",
  });

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

console.info(`Syntax check passed for ${files.length} JavaScript files.`);

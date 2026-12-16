import { spawnSync } from "node:child_process";

// Count the CLI's own walk after ignores. It resolves config even for extensions
// without a parser, so this counts candidate paths, not formatted files.
const result = spawnSync(
  "prettier",
  ["--check", ".", "--log-level", "debug", "--no-color", ...process.argv.slice(2)],
  {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  },
);
// GitHub's runner turns on color, which renders the prefix as "[<ESC>[34mdebug<ESC>[39m]", so
// color is turned off and any color codes left are stripped before matching. Both streams are read.
// eslint-disable-next-line no-control-regex
const plain = (line) => line.replace(/\u001b\[[0-9;]*m/g, "");
let count = 0;
for (const [text, print] of [
  [result.stdout, console.log],
  [result.stderr, console.error],
]) {
  for (const raw of text?.split("\n") ?? []) {
    const line = plain(raw);
    if (line.includes("[debug]")) {
      if (line.includes("resolve config from ")) count++;
    } else if (line) print(line);
  }
}
if (result.error) console.error(result.error.message);
console.log(`format: ${count} candidate paths visited by Prettier.`);
if (count === 0 && result.status === 0)
  console.error("No Prettier paths reported. Check the ignore files and CLI output.");
process.exitCode = result.status === 0 && count === 0 ? 1 : (result.status ?? 1);

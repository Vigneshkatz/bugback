import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn, spawnSync } from "node:child_process";

export const ROOT = path.resolve(import.meta.dirname, "..");
export const TMP = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "bugback-test-"));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

export const write = (dir, files) => {
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
};

const FIXED = "export function last(items: number[]): number | undefined {\n  return items[items.length - 1];\n}\n";
const BROKEN = FIXED.replace("length - 1", "length - 2");
const AGENT = `#!/usr/bin/env node
const fs = require("fs");
const args = process.argv.slice(2);
if (args[0] === "--version") { console.log("fake 1.0"); process.exit(0); }
const answer = (structured_output) => { console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "", structured_output, total_cost_usd: 0.1 })); process.exit(0); };
const input = args[args.indexOf("-p") + 1];
if (args.includes("--json-schema") && args.join(" ").includes("visibleTest")) {
  if (args[args.indexOf("--tools") + 1] !== "Read,Bash") throw new Error("drafts must not write");
  const good = input.includes("Your last draft was rejected") && input.includes("Received: 2");
  answer({
    bug: "last gives the wrong item", request: "Add size(items).",
    visibleTest: "test('size', () => { expect(list.size([4])).toBe(1); });", hiddenTest: "test('size of none', () => { expect(list.size([])).toBe(0); });",
    alsoDrop: [{ file: "tests/list.test.ts", path: ["last of many hints"] }],
    solution: [{ file: "src/list.ts", old: "export function last", new: "export const size = (items: number[]) => items.length" + (good ? "" : " + 1") + ";\\nexport function last" }],
  });
}
if (args.includes("--json-schema")) {
  const fixed = input.includes("+  return items[items.length - 1]");
  answer({ found: true, quote: fixed ? "return items[items.length - 1];" : "words nobody wrote", problems: [{ claim: "c", real: true, reason: "r" }, { claim: "d", real: false, reason: "r" }], unrequestedChanges: [] });
}
const prompt = args[args.indexOf("--append-system-prompt") + 1];
if (prompt.includes("SLEEP")) { require("child_process").spawnSync("sleep", ["60"]); }
const file = "src/list.ts";
let text = fs.readFileSync(file, "utf8") + "export const first = (items: number[]) => items[0];\\n";
if (prompt.includes("LOOK")) text = text.replace("length - 2", "length - 1");
fs.writeFileSync(file, text);
const passed = require("child_process").spawnSync("./check").status === 0;
const failure = prompt.includes("BREAK");
console.log(JSON.stringify({ type: "result", subtype: "success", is_error: failure, result: failure ? "service down" : "done, check " + passed, total_cost_usd: 0.1, num_turns: 3, modelUsage: { fake: {} } }));
`;

export function project(instructions, extra = "") {
  const dir = fs.mkdtempSync(path.join(TMP, "flow-"));
  const repo = path.join(dir, "repo");
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: repo, encoding: "utf8" }).trim();
  write(repo, {
    "package.json": JSON.stringify({ name: "sample" }), ".gitignore": "node_modules\n",
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, module: "commonjs", target: "es2022", types: ["jest"], skipLibCheck: true, noEmit: true }, include: ["src", "tests"] }),
    "jest.config.js": "module.exports = { transform: { '^.+\\\\.ts$': 'ts-jest' } };\n",
    "src/list.ts": BROKEN,
    "tests/list.test.ts": "import { last } from '../src/list';\ntest('empty', () => { expect(last([])).toBeUndefined(); });\n",
  });
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "start");
  write(repo, { "src/list.ts": FIXED });
  fs.appendFileSync(path.join(repo, "tests/list.test.ts"), "test('last of many hints', () => { expect(last([1, 1])).toBe(1); });\ntest('gives the last item', () => { expect(last([1, 2])).toBe(2); });\n");
  git("commit", "-qam", "fix last item");
  fs.symlinkSync(path.join(ROOT, "node_modules"), path.join(repo, "node_modules"));
  write(dir, {
    "agent.js": AGENT,
    "bugback.config.mjs": `export default ${JSON.stringify({
      repo: "./repo", files: ["package.json", "tsconfig.json", "jest.config.js"], repeats: 1, perRun: 0.2, instructions,
      testHeader: "import * as list from '../src/list';",
      tasks: [{
        id: "last", fix: git("rev-parse", "HEAD"), request: "Add first(items).",
        visibleTest: "test('first', () => { expect(list.first([4, 5])).toBe(4); });",
        hiddenTest: "test('first of none', () => { expect(list.first([])).toBeUndefined(); });",
        solution: [["src/list.ts", "export function last", "export const first = (items: number[]) => items[0];\nexport function last"]],
      }],
    })};\n${extra}`,
  });
  fs.chmodSync(path.join(dir, "agent.js"), 0o755);
  const env = { ...process.env, BUGBACK_CLAUDE: path.join(dir, "agent.js") };
  const start = (...args) => spawn(process.execPath, [path.join(ROOT, "bin/bugback.mjs"), ...args], { cwd: dir, env, stdio: "ignore" });
  const cli = (...args) => {
    const result = spawnSync(process.execPath, [path.join(ROOT, "bin/bugback.mjs"), ...args], { cwd: dir, env, encoding: "utf8" });
    return { code: result.status, out: result.stdout + result.stderr };
  };
  const rows = () => fs.readFileSync(path.join(dir, ".bugback/runs.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
  return { dir, cli, start, rows };
}

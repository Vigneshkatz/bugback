import fs from "node:fs";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { readRows } from "./util.mjs";

const ENV = ["PATH", "HOME", "USER", "LOGNAME", "TMPDIR", "LANG", "SHELL", "CLAUDE_CONFIG_DIR", "ANTHROPIC_API_KEY"];
const claude = () => process.env.BUGBACK_CLAUDE ?? "claude";
const quote = (text) => `'${text.replaceAll("'", `'\\''`)}'`;
const live = new Set();
const kill = (child) => { try { process.kill(-child.pid, "SIGKILL"); } catch {} };

export const ledgerFile = (config) => path.join(config.out, "runs.jsonl");
export const helperFile = (config) => path.join(config.out, "helpers.jsonl");
export const cost = (config, row) => row.cost ?? row.perRun ?? config.perRun;
export const spent = (config) => [ledgerFile(config), helperFile(config)].flatMap(readRows).reduce((sum, row) => sum + cost(config, row), 0);

export function append(file, row) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(row)}\n`);
  return row;
}

export function checkIsolation(config) {
  for (let dir = config.work; dir !== path.dirname(dir); dir = path.dirname(dir)) {
    for (const name of ["CLAUDE.md", "AGENTS.md", ".claude"]) if (fs.existsSync(path.join(dir, name))) throw new Error(`${path.join(dir, name)} would change the agent's instructions`);
  }
}

export async function callAgent(config, { workspace, transcript, prompt, system, budget, model, writable, schema }) {
  const gate = [process.execPath, path.join(import.meta.dirname, "gate.mjs"), workspace].map(quote).join(" ");
  const settings = { hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: gate }] }] } };
  const inside = writable ? ["Read", "Write", "Edit"] : ["Read"];
  const args = [
    "-p", prompt, "--model", model, "--output-format", "stream-json", "--verbose",
    "--max-turns", String(config.maxTurns), "--max-budget-usd", String(budget),
    "--append-system-prompt", system, "--setting-sources", "project", "--strict-mcp-config",
    "--no-session-persistence", "--disable-slash-commands", "--tools", [...inside, "Bash"].join(","), "--permission-mode", "dontAsk",
    "--allowedTools", [...inside.map((tool) => `${tool}(/${workspace}/**)`), "Bash(./check)"].join(","),
    "--disallowedTools", "Write(./check),Edit(./check)", "--settings", JSON.stringify(settings),
    ...(schema ? ["--json-schema", JSON.stringify(schema)] : []),
  ];
  const env = Object.fromEntries(ENV.filter((name) => process.env[name]).map((name) => [name, process.env[name]]));
  env.CLAUDE_CODE_DISABLE_AUTO_MEMORY = "1";
  const output = fs.openSync(transcript, "w");
  await new Promise((resolve, reject) => {
    const child = spawn(claude(), args, { cwd: workspace, env, stdio: ["ignore", output, output], detached: true });
    live.add(child);
    const timer = setTimeout(() => kill(child), config.timeoutSeconds * 1000);
    const finish = (next) => (value) => { clearTimeout(timer); live.delete(child); next(value); };
    child.on("exit", finish(resolve));
    child.on("error", finish(reject));
  });
  fs.closeSync(output);
  const events = fs.readFileSync(transcript, "utf8").split("\n").flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
  const result = events.find((event) => event.type === "result");
  const failed = !result || (result.is_error && !String(result.subtype).startsWith("error_max"));
  const problem = failed ? String(result?.result || result?.subtype || "the agent gave no result").slice(0, 300) : undefined;
  return { events, result, problem };
}

export async function paidPool(config, items, { cap, jobs, limit, work, interrupted, log = console.log }) {
  if (!(cap > 0)) throw new Error("this command costs money and needs --cap DOLLARS");
  checkIsolation(config);
  log(`agent ${execFileSync(claude(), ["--version"], { encoding: "utf8" }).trim()}`);
  const queue = [...items];
  const open = new Set();
  let stopped = null;
  const halt = () => {
    live.forEach(kill);
    open.forEach(interrupted);
    process.exit(130);
  };
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
  for (const signal of signals) process.once(signal, halt);
  const worker = async () => {
    while (queue.length && !stopped) {
      if (spent(config) + (open.size + 1) * limit > cap + 1e-9) {
        if (!open.size) stopped = `the cap of $${cap} leaves no room for another call`;
        return;
      }
      const item = queue.shift();
      open.add(item);
      try {
        const { problem, line, again } = await work(item, () => open.delete(item));
        if (problem) stopped = problem;
        if (again) queue.push(again);
        log(`${line} total=$${spent(config).toFixed(2)}`);
      } catch (error) {
        stopped = error.stack;
      } finally {
        open.delete(item);
      }
    }
  };
  while (queue.length && !stopped) await Promise.all(Array.from({ length: jobs }, worker));
  for (const signal of signals) process.off(signal, halt);
  return { left: queue.length, stopped, spent: spent(config) };
}

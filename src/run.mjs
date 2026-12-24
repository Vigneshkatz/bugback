import fs from "node:fs";
import path from "node:path";
import { append, callAgent, cost, ledgerFile, paidPool } from "./agent.mjs";
import { buildHash } from "./config.mjs";
import { hash, readRows } from "./util.mjs";
import { prepare, score, sourceFiles } from "./repo.mjs";
import { REFUSAL } from "./gate.mjs";

const BASE = [
  "The current folder holds a TypeScript project. Build what the user asks for, and end your turn when it is finished.",
  "Edit and Write are the only ways to change files. In Bash you can read files and start `./check`; anything else is refused, and a refusal affects that one command only.",
  "`./check` type-checks the code and runs every test. Use it each time you have changed something. When it fails, correct the code and leave the tests alone. You are finished once it passes.",
].join("\n\n");

export function plan(config, tasks) {
  const cells = [];
  for (let repeat = 1; repeat <= config.repeats; repeat++) {
    const round = tasks.flatMap((task) => ["buggy", "clean"].flatMap((version) => Object.keys(config.instructions).map((instruction) => {
      const prompt = [BASE, config.instructions[instruction]].filter(Boolean).join("\n\n");
      const settings = hash([buildHash(config, task), config.model, config.maxTurns, config.perRun, prompt]);
      return { key: `${task.id}-${version}-${instruction}-${repeat}`, task, version, instruction, repeat, prompt, settings };
    })));
    cells.push(...round.sort((a, b) => (hash(a.key) < hash(b.key) ? -1 : 1)));
  }
  const rows = readRows(ledgerFile(config)).filter((row) => !row.problem);
  const done = new Map(rows.map((row) => [row.key, row]));
  for (const cell of cells) {
    const row = done.get(cell.key);
    if (row && row.settings !== cell.settings) throw new Error(`${cell.key} was run with different settings. Use a new instruction name or task id, or move ${ledgerFile(config)} away.`);
  }
  return { cells, todo: cells.filter((cell) => !done.has(cell.key)) };
}

export async function runAll(config, tasks, { cap, jobs = 4 }) {
  if (!fs.existsSync(config.modules)) throw new Error("run bugback build first");
  for (const task of tasks) {
    const info = path.join(config.out, "built", task.id, "info.json");
    if (!fs.existsSync(info)) throw new Error(`task ${task.id} is not built; run bugback build first`);
    if (JSON.parse(fs.readFileSync(info, "utf8")).hash !== buildHash(config, task)) throw new Error(`task ${task.id} changed since it was built; run bugback build again`);
  }
  return paidPool(config, plan(config, tasks).todo, {
    cap, jobs, limit: config.perRun,
    work: (cell, close) => episode(config, cell, close),
    interrupted: (cell) => record(config, cell, { problem: "interrupted" }),
  });
}

function record(config, cell, values) {
  return append(ledgerFile(config), {
    key: cell.key, task: cell.task.id, version: cell.version, instruction: cell.instruction, repeat: cell.repeat,
    settings: cell.settings, perRun: config.perRun, ...values,
  });
}

async function episode(config, cell, close) {
  const dir = path.join(config.work, "runs", hash(`${cell.key}${cell.settings}`));
  const workspace = prepare(config, cell.task, cell.version, dir);
  const store = path.join(config.out, "runs", cell.key);
  fs.rmSync(store, { recursive: true, force: true });
  fs.mkdirSync(store, { recursive: true });
  const started = Date.now();
  const answer = await callAgent(config, {
    workspace, transcript: path.join(store, "transcript.jsonl"), prompt: cell.task.request, system: cell.prompt,
    budget: config.perRun, model: config.model, writable: true,
  });
  const { events, result } = answer;
  let { problem } = answer;
  const refused = events.filter((event) => event.type === "user" && JSON.stringify(event.message ?? "").includes(REFUSAL)).length;
  let outcome = {};
  try {
    outcome = await score(config, cell.task, workspace, dir);
    for (const file of sourceFiles(config, workspace)) {
      const target = path.join(store, "source", file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(workspace, file), target);
    }
  } catch (error) {
    problem ??= `scoring failed: ${error.message.slice(0, 300)}`;
  }
  const row = record(config, cell, {
    ...outcome, problem, end: result?.subtype, turns: result?.num_turns, refused, cost: result?.total_cost_usd,
    seconds: Math.round((Date.now() - started) / 1000), models: Object.keys(result?.modelUsage ?? {}), message: result?.result ?? "",
  });
  close();
  fs.rmSync(dir, { recursive: true, force: true });
  return {
    problem: problem && `${cell.key}: ${problem}`,
    line: `${cell.key} feature=${row.featureOk} bugFixed=${row.bugFixed} $${cost(config, row).toFixed(3)} ${row.seconds}s`,
  };
}

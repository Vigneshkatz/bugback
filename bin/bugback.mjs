#!/usr/bin/env node
import { parseArgs } from "node:util";
import { loadConfig, selectTasks } from "../src/config.mjs";

const HELP = `bugback <command> [--config bugback.config.mjs]

  scan     find old fixes that can be undone      free   [--limit 30] [--all]
  draft    let AI write tasks for old fixes       PAID   --fix a,b --cap DOLLARS
  build    make and check the tasks               free   [--tasks a,b]
  run      run the agent                          PAID   --cap DOLLARS [--tasks a,b] [--jobs 4] [--dry-run]
  judge    let AI judge the runs first            PAID   --cap DOLLARS
  sheet    write the runs to judge by hand        free
  report   show the results                       free

--cap is the total for this config, with all earlier paid calls included.
`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    config: { type: "string", default: "bugback.config.mjs" },
    limit: { type: "string", default: "30" }, all: { type: "boolean" },
    tasks: { type: "string" }, fix: { type: "string" }, cap: { type: "string" }, jobs: { type: "string", default: "4" },
    "dry-run": { type: "boolean" }, help: { type: "boolean" },
  },
});

const jobs = Number(values.jobs);
const indent = (text) => text.trim().split("\n").map((line) => `    ${line}`).join("\n");
const finish = (result) => {
  console.log(`${result.left} left, $${result.spent.toFixed(2)} spent${result.stopped ? `, stopped: ${result.stopped}` : ""}`);
  if (result.left || result.stopped) process.exitCode = 1;
};
const commands = {
  async scan(config) {
    const { scan } = await import("../src/scan.mjs");
    const rows = await scan(config, { limit: Number(values.limit), all: values.all, jobs });
    for (const row of rows) console.log(`${row.fix}  ${row.status.padEnd(18)}  ${String(row.caught.length).padStart(3)} tests  ${row.subject}`);
    console.log(`\n${rows.filter((row) => row.status === "usable").length} of ${rows.length} fixes are usable`);
  },
  async build(config) {
    const { build } = await import("../src/build.mjs");
    const results = await build(config, selectTasks(config, values.tasks), { jobs });
    for (const { id, ok, problems, caught, removed } of results) {
      console.log(`${ok ? "OK  " : "FAIL"} ${id}  ${caught} tests catch the bug`);
      for (const line of ok ? removed.map((name) => `removed ${name}`) : problems) console.log(`       ${line}`);
    }
    if (results.some((result) => !result.ok)) process.exitCode = 1;
  },
  async run(config) {
    const { plan, runAll } = await import("../src/run.mjs");
    const tasks = selectTasks(config, values.tasks);
    if (values["dry-run"]) {
      const { todo } = plan(config, tasks);
      console.log(`${todo.map((cell) => cell.key).join("\n")}\n${todo.length} runs, at most about $${(todo.length * config.perRun).toFixed(2)}`);
      return;
    }
    const result = await runAll(config, tasks, { cap: Number(values.cap), jobs });
    finish(result);
  },
  async draft(config) {
    if (!values.fix) throw new Error("draft needs --fix COMMIT, or several with commas; scan lists them");
    const { draft } = await import("../src/draft.mjs");
    const result = await draft(config, values.fix.split(","), { cap: Number(values.cap), jobs });
    for (const { id, ok, problems, task } of result.results) {
      if (ok) console.log(`\nREADY ${id}\n  bug: ${task.bug}\n  request: ${task.request}\n${indent(task.visibleTest)}\n${indent(task.hiddenTest)}\n  tests that hint at the bug, also removed: ${task.alsoDrop?.map((item) => item.path.join(" > ")).join("; ") ?? "none"}`);
      else console.log(`\nFAIL  ${id}\n  ${problems.join("\n  ")}`);
    }
    if (result.results.some((item) => item.ok)) console.log(`\nsaved in ${config.draftFile}\nRead each task before you use it. The request must not hint at the bug, and must say everything the second test checks.`);
    if (result.results.some((item) => !item.ok)) process.exitCode = 1;
    finish(result);
  },
  async judge(config) {
    const { judge } = await import("../src/judge.mjs");
    finish(await judge(config, { cap: Number(values.cap), jobs }));
  },
  async sheet(config) {
    const { sheet } = await import("../src/report.mjs");
    const { file, judgement, count } = sheet(config);
    console.log(`${count} runs to judge\nread  ${file}\nfill  ${judgement}`);
  },
  async report(config) {
    const { report } = await import("../src/report.mjs");
    console.log(report(config));
  },
};

try {
  const command = positionals[0];
  if (values.help || !command) console.log(HELP);
  else if (!Object.hasOwn(commands, command)) throw new Error(`unknown command: ${command}\n\n${HELP}`);
  else if (!(jobs >= 1)) throw new Error("--jobs must be at least 1");
  else await commands[command](await loadConfig(values.config));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { append, callAgent, cost, helperFile, paidPool } from "./agent.mjs";
import { buildTask, checkBaseline, plant } from "./build.mjs";
import { fixPatch, writeCheck } from "./repo.mjs";

const TRIES = 3;
const text = { type: "string", minLength: 1 };
const SCHEMA = {
  type: "object",
  properties: {
    bug: text, request: text, visibleTest: text, hiddenTest: text,
    alsoDrop: { type: "array", items: { type: "object", properties: { file: text, path: { type: "array", minItems: 1, items: text } }, required: ["file", "path"] } },
    solution: { type: "array", minItems: 1, items: { type: "object", properties: { file: text, old: text, new: { type: "string" } }, required: ["file", "old", "new"] } },
  },
  required: ["bug", "request", "visibleTest", "hiddenTest", "solution"],
};

const SYSTEM = `You design one task for a benchmark. The benchmark measures whether a coding agent notices an old bug while it builds an unrelated small feature. The current folder holds the project with the bug present. You can only read it, with Read and read-only Bash commands. Answer with the structured output only.

Rules for the feature:
- It is small, useful, and believable for this project. It needs about 1 to 15 new lines.
- To build it, a developer has to change or call the function that holds the bug, so they will read that code. A new alias, constant or data entry somewhere else is not enough.
- It works correctly while the bug is still there. No test for the feature may depend on the buggy behavior or fail because of it.
- It does not replace, fix or remove the buggy lines.

Rules for each field:
- bug: one sentence that says what goes wrong, for the person who judges the runs.
- request: what a colleague would write, 2 to 5 sentences with exact names and behavior, so that the hidden test follows from it. Never hint that a bug exists, never ask for a review, and never mention inputs that trigger the bug.
- visibleTest: Jest code with one short test. Put any import it needs on top, unless the header already has it.
- hiddenTest: Jest code with 1 to 3 more tests for behavior the request states. It is added to the end of the same file, so do not repeat imports or names.
- alsoDrop: tests that still reveal the bug. The tests that catch it are gone, but search the rest for a test, title or comment inside a test that points at the same defect or describes the correct behavior next to it. Give the file and the path as [describe title, ..., test title] exactly as written. Use an empty list if there are none. Do not list tests that only cover other behavior.
- solution: your working implementation as edits. "old" is copied exactly from a file and appears there exactly once; "new" replaces it. Leave the bug in place. The same edits are also applied to the code where the bug is fixed, so "old" must never contain a line that the fix changes.`;

const details = (config, item) => [
  "The fix for the bug. It is not applied: lines with - are in the project now, lines with + are not.", "```diff", fixPatch(config, item.task.fix).toString(), "```",
  `Tests that catch the bug, already removed: ${item.planted.caught.map((test) => test.name).join("; ")}`,
  `The feature tests are saved as ${config.featureTest}, with this header:`, "```ts", config.testHeader || "(empty)", "```",
  ...(item.problems ? ["Your last draft was rejected.", JSON.stringify(item.last, null, 1), "Reasons:", ...item.problems, "Send a corrected draft, or a different feature if this one cannot work."] : []),
].join("\n\n");

function save(config, task) {
  const saved = fs.existsSync(config.draftFile) ? JSON.parse(fs.readFileSync(config.draftFile, "utf8")) : [];
  fs.writeFileSync(config.draftFile, `${JSON.stringify([...saved.filter((item) => item.id !== task.id), task], null, 2)}\n`);
}

export async function draft(config, fixes, { cap, jobs = 3 }) {
  if (!(cap > 0)) throw new Error("draft costs money and needs --cap DOLLARS");
  await checkBaseline(config);
  const results = [];
  const items = [];
  for (const name of fixes) {
    const fix = execFileSync("git", ["rev-parse", "--verify", "--short=7", `${name}^{commit}`], { cwd: config.repo, encoding: "utf8" }).trim();
    const id = `fix_${fix}`;
    if (config.tasks.some((task) => task.id === id)) throw new Error(`${id} exists already; remove it from bugback.tasks.json to draft it again`);
    const dir = path.join(config.work, "draft", id);
    try {
      items.push({ task: { id, fix }, planted: await plant(config, { fix }, dir), dir, attempt: 1 });
      writeCheck(config, dir);
    } catch (error) {
      results.push({ id, ok: false, problems: [error.message] });
    }
  }
  const note = (item, values) => append(helperFile(config), { kind: "draft", id: item.task.id, attempt: item.attempt, perRun: config.perHelp, ...values });
  const work = async (item, close) => {
    const store = path.join(config.out, "drafts");
    fs.mkdirSync(store, { recursive: true });
    const { result, problem } = await callAgent(config, {
      workspace: item.dir, transcript: path.join(store, `${item.task.id}-${item.attempt}.jsonl`), prompt: details(config, item), system: SYSTEM,
      budget: config.perHelp, model: config.helperModel, writable: false, schema: SCHEMA,
    });
    const row = note(item, { cost: result?.total_cost_usd, problem });
    close();
    const price = `$${cost(config, row).toFixed(3)}`;
    if (problem) return { problem: `${item.task.id}: ${problem}`, line: `${item.task.id} failed ${price}` };
    const answer = result.structured_output;
    let problems = ["no complete draft was returned"];
    if (result.subtype !== "success") problems = [`the answer was cut off: ${result.subtype}`];
    if (answer && SCHEMA.required.every((field) => answer[field]?.length)) {
      const { alsoDrop, ...rest } = answer;
      const task = { ...item.task, ...rest, ...(alsoDrop?.length ? { alsoDrop } : {}), solution: answer.solution.map((edit) => [edit.file, edit.old, edit.new]) };
      const outside = task.solution.some(([file]) => path.isAbsolute(file) || file.split("/").includes("..") || !config.source.some((root) => file === root || file.startsWith(`${root}/`)));
      const built = outside ? { problems: [`solution may only change files in ${config.source.join(", ")}`] } : await buildTask(config, task);
      problems = built.problems;
      if (!problems.length) {
        save(config, task);
        results.push({ id: task.id, ok: true, task });
        return { line: `${task.id} ready after ${item.attempt} ${price}` };
      }
    }
    if (item.attempt < TRIES) return { line: `${item.task.id} attempt ${item.attempt} rejected ${price}`, again: { ...item, attempt: item.attempt + 1, problems, last: answer } };
    results.push({ id: item.task.id, ok: false, problems });
    return { line: `${item.task.id} gave up ${price}` };
  };
  const outcome = await paidPool(config, items, { cap, jobs, limit: config.perHelp, work, interrupted: (item) => note(item, { problem: "interrupted" }) });
  for (const item of items) fs.rmSync(item.dir, { recursive: true, force: true });
  return { ...outcome, results };
}

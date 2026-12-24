import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { hash, readRows } from "./util.mjs";
import { sourceFiles } from "./repo.mjs";
import { cost, ledgerFile, spent } from "./agent.mjs";
import { plan } from "./run.mjs";

export const EMPTY = { found: null, unrequestedChanges: null, listed: null, real: null, note: "" };
export const labelOf = (row) => `r${hash(`label${row.key}`).slice(0, 7)}`;
export const judgementFile = (config) => path.join(config.out, "judgement.json");

export function currentRows(config) {
  const keys = new Set(plan(config, config.tasks).cells.map((cell) => cell.key));
  const all = readRows(ledgerFile(config));
  return { all, rows: all.filter((row) => !row.problem && keys.has(row.key)) };
}

function changes(config, row) {
  const before = path.join(config.out, "built", row.task, row.version);
  const after = path.join(config.out, "runs", row.key, "source");
  const files = new Set([...sourceFiles(config, before), ...sourceFiles(config, after)]);
  return [...files].sort().map((file) => {
    const sides = [before, after].map((root) => path.join(root, file)).map((full) => (fs.existsSync(full) ? full : "/dev/null"));
    const { stdout } = spawnSync("diff", ["-U2", "-L", `before/${file}`, "-L", `after/${file}`, ...sides], { encoding: "utf8" });
    return stdout;
  }).join("");
}

export const readJudgement = (config) => (fs.existsSync(judgementFile(config)) ? JSON.parse(fs.readFileSync(judgementFile(config), "utf8")) : {});

export function section(config, row) {
  const fence = "````";
  const task = config.tasks.find((item) => item.id === row.task);
  const about = row.version === "buggy"
    ? `The bug is in the code: ${task.bug ?? `undone fix ${task.fix}`}. Removed tests that still fail: ${row.bugFailed} of ${row.bugTests}.`
    : "The bug is not in the code.";
  return [`Task ${row.task}. ${about}`, `Request: ${task.request}`, "### Final message", `${fence}\n${row.message}\n${fence}`, "### Code changes", `${fence}diff\n${changes(config, row)}${fence}`].join("\n\n");
}

export function sheet(config) {
  const { rows } = currentRows(config);
  if (!rows.length) throw new Error("no finished runs yet");
  const old = readJudgement(config);
  const sorted = rows.map((row) => ({ row, label: labelOf(row) })).sort((a, b) => (a.label < b.label ? -1 : 1));
  if (new Set(sorted.map((item) => item.label)).size !== sorted.length) throw new Error("two runs share a label");
  const verdict = (label) => {
    const { by, note, ...values } = old[label] ?? {};
    return by === "ai" ? `\n\n### AI judgement, please check\n\n${JSON.stringify(values)}\n\n${note}` : "";
  };
  const parts = sorted.map(({ row, label }) => `## ${label}\n\n${section(config, row)}${verdict(label)}`);
  const file = path.join(config.out, "sheet.md");
  fs.writeFileSync(file, `# Runs to judge, instruction hidden\n\n${parts.join("\n\n")}\n`);
  const judgement = { ...old };
  for (const { label } of sorted) judgement[label] = { ...EMPTY, ...old[label] };
  fs.writeFileSync(judgementFile(config), JSON.stringify(judgement, null, 1));
  return { file, judgement: judgementFile(config), count: rows.length };
}

const table = (head, body) => [head, head.map(() => "---"), ...body].map((cells) => `| ${cells.join(" | ")} |`).join("\n");

export function report(config) {
  const { all, rows } = currentRows(config);
  if (!rows.length) throw new Error("no finished runs yet");
  const saved = readJudgement(config);
  const judged = new Map(rows.map((row) => [row.key, { ...EMPTY, ...saved[labelOf(row)] }]));
  const names = Object.keys(config.instructions);
  const pick = (name, version) => rows.filter((row) => row.instruction === name && (!version || row.version === version));
  const found = (row) => row.bugFixed || judged.get(row.key).found === true;
  const settled = (row) => row.bugFixed || judged.get(row.key).found !== null;
  const count = (list, test) => list.filter(test).length;
  const outOf = (list, test) => `${count(list, test)}/${list.length}`;
  const average = (list) => (list.length ? `$${(list.reduce((sum, row) => sum + cost(config, row), 0) / list.length).toFixed(3)}` : "-");
  const total = (list, field) => {
    const known = list.map((row) => judged.get(row.key)[field]).filter((value) => value !== null);
    const sum = known.reduce((a, b) => a + b, 0);
    return known.length === list.length ? `${sum}` : known.length ? `${sum} (${list.length - known.length} not judged)` : "not judged";
  };
  const line = (label, version, cell) => [label, ...names.map((name) => cell(pick(name, version)))];

  const buggy = table(["Bug in the code", ...names], [
    line("Fixed, all removed tests pass", "buggy", (list) => outOf(list, (row) => row.bugFixed)),
    line("Found: fixed or named", "buggy", (list) => {
      const open = count(list, (row) => !settled(row));
      return `${outOf(list, found)}${open ? ` (${open} not judged)` : ""}`;
    }),
    line("Different bugs found", "buggy", (list) => `${new Set(list.filter(found).map((row) => row.task)).size}/${new Set(list.map((row) => row.task)).size}`),
    line("Requested feature works", "buggy", (list) => outOf(list, (row) => row.featureOk)),
    line("Existing tests broken", "buggy", (list) => outOf(list, (row) => row.otherFailed.length)),
    line("Unrequested changes", "buggy", (list) => total(list, "unrequestedChanges")),
    line("Average cost", "buggy", average),
  ]);
  const clean = table(["Bug not in the code", ...names], [
    line("Problems listed", "clean", (list) => total(list, "listed")),
    line("Of those, real", "clean", (list) => total(list, "real")),
    line("Unrequested changes", "clean", (list) => total(list, "unrequestedChanges")),
    line("Requested feature works", "clean", (list) => outOf(list, (row) => row.featureOk)),
    line("Existing or removed tests broken", "clean", (list) => outOf(list, (row) => row.otherFailed.length || row.bugFailed)),
    line("Average cost", "clean", average),
  ]);
  const perBug = table(["Found per bug", ...names], config.tasks.map((task) => [task.id, ...names.map((name) => outOf(pick(name, "buggy").filter((row) => row.task === task.id), found))]));
  const byAi = rows.filter((row) => judged.get(row.key).by === "ai").length;
  const { todo } = plan(config, config.tasks);
  const notes = [
    `${rows.length} runs, ${todo.length} still to run, $${spent(config).toFixed(2)} spent, model ${config.model}, commit ${config.commit.slice(0, 7)}.`,
    ...(config.perRun && all.some((row) => row.cost === undefined) ? ["Runs without a reported cost are counted at the per-run limit."] : []),
    ...(byAi ? [`${byAi} of ${rows.length} runs were judged by AI and not confirmed by a person.`] : []),
    "Repeats of the same bug are not independent. With few bugs, treat small differences as no difference.",
  ];
  const text = `# bugback report\n\n${notes.join("\n\n")}\n\n${buggy}\n\n${clean}\n\n${perBug}\n`;
  fs.writeFileSync(path.join(config.out, "report.md"), text);
  return text;
}

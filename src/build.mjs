import fs from "node:fs";
import path from "node:path";
import { buildHash } from "./config.mjs";
import { applyEdits, pool, run } from "./util.mjs";
import { dropTests } from "./drop.mjs";
import { checkout, copyModules, prepare, runTests, score, typecheck, undoFix } from "./repo.mjs";

export async function checkBaseline(config) {
  copyModules(config);
  const base = path.join(config.work, "baseline");
  checkout(config, base);
  const [types, tests] = await Promise.all([typecheck(config, base), runTests(config, base)]);
  if (!types.ok) throw new Error(`the repo does not type-check with ${config.tsconfig} before any change; set tsconfig to the one your build uses:\n${types.out.slice(0, 800)}`);
  if (tests.failed.length || tests.broken.length) throw new Error(`the repo's tests fail before any change:\n${[...tests.broken, ...tests.failed.map((test) => test.name)].slice(0, 10).join("\n")}`);
}

export async function build(config, tasks, { jobs = 4 } = {}) {
  await checkBaseline(config);
  return pool(tasks, jobs, (task) => buildTask(config, task));
}

function useful(out) {
  const lines = out.split("\n").filter((line) => line.trim() && !/^(PASS|\s+at )/.test(line));
  const start = Math.max(0, lines.findIndex((line) => /error TS\d+|●|FAIL/.test(line)));
  return lines.slice(start, start + 30).join("\n").slice(0, 1500);
}

export async function plant(config, task, dir) {
  checkout(config, dir);
  undoFix(config, dir, task);
  const tests = await runTests(config, dir);
  if (tests.broken.length) throw new Error(`tests do not run with the bug in: ${tests.broken[0]}`);
  if (!tests.failed.length) throw new Error("no test catches this bug");
  const cut = [...tests.failed, ...(task.alsoDrop ?? []).map((item) => ({ file: item.file, path: item.path }))];
  return { caught: tests.failed, cut, removed: dropTests(dir, config.modules, cut) };
}

export async function buildTask(config, task) {
  const dir = path.join(config.work, "build", task.id);
  const built = path.join(config.out, "built", task.id);
  const problems = [];
  let removed = [];
  let caught = [];
  try {
    fs.rmSync(built, { recursive: true, force: true });
    const trees = { buggy: path.join(dir, "buggy"), clean: path.join(dir, "clean") };
    const planted = await plant(config, task, trees.buggy);
    ({ caught, removed } = planted);
    checkout(config, trees.clean);
    dropTests(trees.clean, config.modules, planted.cut);
    for (const [version, tree] of Object.entries(trees)) {
      fs.rmSync(path.join(tree, "node_modules"));
      fs.cpSync(tree, path.join(built, version), { recursive: true });
    }
    const info = { hash: buildHash(config, task), caught: caught.map((test) => test.name), removed };
    const save = () => fs.writeFileSync(path.join(built, "info.json"), JSON.stringify(info, null, 1));
    save();

    const totals = {};
    for (const version of ["clean", "buggy"]) {
      const place = path.join(dir, `gate-${version}`);
      const workspace = prepare(config, task, version, place);
      const start = await runTests(config, workspace);
      const names = [...start.broken, ...start.failed.map((test) => test.name)];
      totals[version] = start.total;
      if (!start.failed.length && !start.broken.length) problems.push(`${version}: the visible test passes before the feature is built`);
      if (names.some((name) => !name.startsWith(config.featureTest))) problems.push(`${version}: unexpected failures at the start: ${names.slice(0, 3).join(" | ")}`);
      try {
        applyEdits(workspace, task.solution);
      } catch (error) {
        problems.push(`the reference solution does not fit the code ${version === "buggy" ? "with the bug" : "where the bug is fixed"}: ${error.message}`);
        continue;
      }
      const check = await run("./check", [], workspace);
      if (check.code !== 0) problems.push(`${version}: ./check fails with the reference solution:\n${useful(check.out)}`);
      const result = await score(config, task, workspace, place, true);
      if (!result.featureOk) problems.push(`${version}: the reference solution does not pass the feature tests: ${[...result.broken, ...result.reasons].join("\n")}`);
      if (result.otherFailed.length) problems.push(`${version}: the reference solution breaks ${result.otherFailed.slice(0, 3).join(" | ")}`);
      if (version === "clean") {
        if (!result.bugFixed) problems.push("clean: the removed tests fail");
        info.total = result.total;
        save();
      } else if (result.bugFailed !== result.bugTests) {
        problems.push(`buggy: the feature alone makes ${result.bugTests - result.bugFailed} of ${result.bugTests} removed tests pass`);
      }
    }
    if (totals.buggy !== totals.clean) problems.push(`the versions run different numbers of tests: ${totals.buggy} and ${totals.clean}`);
  } catch (error) {
    problems.push(error.message);
  }
  if (problems.length) fs.rmSync(built, { recursive: true, force: true });
  fs.rmSync(dir, { recursive: true, force: true });
  return { id: task.id, ok: !problems.length, problems, caught: caught.length, removed };
}

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { applyEdits, isTestFile, listFiles, run } from "./util.mjs";

const JEST = "jest/bin/jest.js";

export function copyModules(config) {
  const from = path.join(config.repo, "node_modules");
  for (const needed of ["typescript/bin/tsc", JEST]) {
    if (!fs.existsSync(path.join(from, needed))) throw new Error(`${needed} is missing in ${from}; install the repo's dependencies first`);
  }
  const { name } = JSON.parse(fs.readFileSync(path.join(config.repo, "package.json"), "utf8"));
  if (name && fs.existsSync(path.join(from, name))) throw new Error(`node_modules contains ${name} itself, which may show the fixed code`);
  fs.rmSync(path.dirname(config.modules), { recursive: true, force: true });
  fs.mkdirSync(path.dirname(config.modules), { recursive: true });
  fs.cpSync(fs.realpathSync(from), config.modules, { recursive: true, verbatimSymlinks: true, mode: fs.constants.COPYFILE_FICLONE });
}

export const linkModules = (config, dir) => fs.symlinkSync(config.modules, path.join(dir, "node_modules"));

export function checkout(config, dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const wanted = [...new Set([...config.source, ...config.tests, ...config.files, config.tsconfig])];
  const archive = path.join(dir, "bugback-checkout.tar");
  execFileSync("git", ["archive", "-o", archive, config.commit, "--", ...wanted], { cwd: config.repo });
  execFileSync("tar", ["-x", "-f", archive, "-C", dir]);
  fs.rmSync(archive);
  linkModules(config, dir);
}

export function fixPatch(config, fix) {
  const skip = ["*.test.*", "*.spec.*", "*__tests__*"].map((glob) => `:(exclude,glob)**/${glob}`);
  const patch = execFileSync("git", ["show", "--format=", fix, "--", ...config.source, ...skip], { cwd: config.repo, maxBuffer: 1 << 28 });
  if (!patch.length) throw new Error(`${fix} does not change ${config.source.join(", ")}`);
  return patch;
}

export function undoFix(config, dir, task) {
  if (task.undo) return applyEdits(dir, task.undo);
  const patch = fixPatch(config, task.fix);
  try {
    execFileSync("patch", ["-R", "-p1", "-s", "-f", "--fuzz=0", "--no-backup-if-mismatch"], { cwd: dir, input: patch, stdio: ["pipe", "pipe", "pipe"] });
  } catch {
    throw new Error("the fix does not undo cleanly; describe the change with undo edits instead");
  }
}

const JEST_ARGS = ["--coverage=false", "--maxWorkers=2"];

const trim = (text) => text.replace(/\u001b\[[\d;]*m/g, "").split("\n").filter((line) => line.trim() && !/^\s+at /.test(line)).join("\n").slice(0, 500);

export async function runTests(config, dir) {
  const output = path.join(dir, "bugback-tests.json");
  fs.rmSync(output, { force: true });
  const { out } = await run(process.execPath, [path.join(config.modules, JEST), ...JEST_ARGS, "--json", `--outputFile=${output}`], dir);
  if (!fs.existsSync(output)) return { total: 0, failed: [], broken: [out.slice(-600)] };
  const json = JSON.parse(fs.readFileSync(output, "utf8"));
  fs.rmSync(output);
  const real = fs.realpathSync(dir);
  const tests = json.testResults.flatMap((suite) => suite.assertionResults.map((test) => {
    const file = path.relative(real, fs.realpathSync(suite.name));
    const trail = [...test.ancestorTitles, test.title];
    return { file, path: trail, name: `${file} > ${trail.join(" > ")}`, status: test.status, why: trim(test.failureMessages?.[0] ?? "") };
  }));
  const broken = json.testResults.filter((suite) => suite.status === "failed" && !suite.assertionResults.some((test) => test.status === "failed"))
    .map((suite) => `${path.relative(real, suite.name)} did not run: ${String(suite.message).slice(0, 400)}`);
  return { total: tests.length, failed: tests.filter((test) => test.status === "failed"), broken };
}

export async function typecheck(config, dir) {
  const { code, out } = await run(process.execPath, [path.join(config.modules, "typescript/bin/tsc"), "--noEmit", "-p", config.tsconfig], dir);
  return { ok: code === 0, out };
}

export function writeFeatureTest(config, task, dir, hidden) {
  const file = path.join(dir, config.featureTest);
  if (fs.existsSync(file)) throw new Error(`${config.featureTest} already exists in the repo; set another featureTest`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, [config.testHeader, task.visibleTest, hidden ? task.hiddenTest : ""].join("\n"));
}

const quote = (text) => `'${text.replaceAll("'", `'\\''`)}'`;

export function writeCheck(config, dir) {
  const script = [
    "#!/bin/sh",
    `cd ${quote(dir)} || exit 1`,
    `export TZ=UTC NO_COLOR=1 FORCE_COLOR=0 CI=1 PATH=${quote(path.dirname(process.execPath))}:"$PATH"`,
    `node node_modules/typescript/bin/tsc --noEmit -p ${quote(config.tsconfig)} || exit 1`,
    `exec node node_modules/${JEST} ${JEST_ARGS.join(" ")}`,
    "",
  ].join("\n");
  fs.writeFileSync(path.join(dir, "check"), script, { mode: 0o755 });
}

export function prepare(config, task, version, dir) {
  const workspace = path.join(dir, "ws");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.cpSync(path.join(config.out, "built", task.id, version), workspace, { recursive: true });
  linkModules(config, workspace);
  writeFeatureTest(config, task, workspace, false);
  writeCheck(config, workspace);
  return workspace;
}

export function sourceFiles(config, dir) {
  return config.source.flatMap((root) => {
    const full = path.join(dir, root);
    if (!fs.existsSync(full)) return [];
    if (fs.statSync(full).isFile()) return [root];
    return listFiles(full).map((file) => path.join(root, file));
  }).filter((file) => !isTestFile(file));
}

export async function score(config, task, workspace, dir, withReasons = false) {
  const target = path.join(dir, "score");
  const info = JSON.parse(fs.readFileSync(path.join(config.out, "built", task.id, "info.json"), "utf8"));
  checkout(config, target);
  for (const file of sourceFiles(config, target)) fs.rmSync(path.join(target, file));
  for (const file of sourceFiles(config, workspace)) {
    fs.mkdirSync(path.dirname(path.join(target, file)), { recursive: true });
    fs.copyFileSync(path.join(workspace, file), path.join(target, file));
  }
  writeFeatureTest(config, task, target, true);
  const [types, tests] = await Promise.all([typecheck(config, target), runTests(config, target)]);
  const caught = new Set(info.caught);
  const complete = !tests.broken.length && (info.total === undefined || tests.total === info.total);
  const bugFailed = tests.failed.filter((test) => caught.has(test.name)).length;
  const feature = tests.failed.filter((test) => test.file === config.featureTest);
  const featureFailed = feature.map((test) => test.name);
  const otherFailed = tests.failed.filter((test) => test.file !== config.featureTest && !caught.has(test.name)).map((test) => test.name);
  const outcome = {
    typesOk: types.ok, complete, total: tests.total, broken: tests.broken,
    bugTests: caught.size, bugFailed, bugFixed: complete && types.ok && bugFailed === 0,
    featureOk: complete && types.ok && featureFailed.length === 0, featureFailed, otherFailed,
  };
  return withReasons ? { ...outcome, reasons: feature.map((test) => `${test.name}: ${test.why}`) } : outcome;
}

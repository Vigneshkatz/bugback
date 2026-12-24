import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { hash } from "./util.mjs";

const DEFAULTS = {
  commit: "HEAD",
  source: ["src"],
  tests: ["tests"],
  files: ["package.json", "tsconfig.json"],
  tsconfig: "tsconfig.json",
  featureTest: "tests/feature.test.ts",
  testHeader: "",
  model: "claude-sonnet-5-5",
  maxTurns: 60,
  perRun: 0.5,
  helperModel: "claude-sonnet-5-5",
  perHelp: 1,
  repeats: 2,
  timeoutSeconds: 600,
  instructions: {},
  tasks: [],
};

const LEAKS = /^(CLAUDE\.md|AGENTS\.md|\.claude|\.git|CHANGELOG.*|HISTORY.*)$/i;

export async function loadConfig(file) {
  const full = path.resolve(file);
  if (!fs.existsSync(full)) throw new Error(`config not found: ${full}`);
  const config = { ...DEFAULTS, ...(await import(pathToFileURL(full).href)).default };
  const root = path.dirname(full);
  config.draftFile = path.join(root, "bugback.tasks.json");
  if (fs.existsSync(config.draftFile)) config.tasks = [...config.tasks, ...JSON.parse(fs.readFileSync(config.draftFile, "utf8"))];
  if (!config.repo) throw new Error("config needs repo");
  config.repo = path.resolve(root, config.repo);
  config.commit = execFileSync("git", ["rev-parse", "--verify", `${config.commit}^{commit}`], { cwd: config.repo, encoding: "utf8" }).trim();
  config.out = path.join(root, ".bugback");
  config.work = path.join(fs.realpathSync(os.tmpdir()), "bugback", hash(full));
  config.modules = path.join(config.work, "deps", "node_modules");

  const paths = [...config.source, ...config.tests, ...config.files, config.featureTest, config.tsconfig];
  for (const item of paths) if (path.isAbsolute(item) || item.split("/").includes("..")) throw new Error(`path must stay inside the repo: ${item}`);
  for (const item of config.files) if (LEAKS.test(path.basename(item))) throw new Error(`${item} can give the answer away or change the instructions; leave it out of files`);
  if (!(config.perRun > 0 && config.perHelp > 0)) throw new Error("perRun and perHelp must be above 0");

  const names = [...Object.keys(config.instructions), ...config.tasks.map((task) => task.id)];
  for (const name of names) if (!/^[a-zA-Z0-9_]+$/.test(name)) throw new Error(`use only letters, digits and _ in names: ${name}`);
  const ids = config.tasks.map((task) => task.id);
  if (new Set(ids).size !== ids.length) throw new Error("task ids must be unique");
  for (const task of config.tasks) {
    for (const field of ["fix", "request", "visibleTest", "hiddenTest", "solution"]) if (!task[field]) throw new Error(`task ${task.id} needs ${field}`);
  }
  return config;
}

export const buildHash = (config, task) => hash([config.commit, config.source, config.tests, config.files, config.tsconfig, config.featureTest, config.testHeader, task]);

export function selectTasks(config, only) {
  if (!only) return config.tasks;
  return only.split(",").map((id) => {
    const task = config.tasks.find((item) => item.id === id);
    if (!task) throw new Error(`no task called ${id}`);
    return task;
  });
}

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { pool } from "./util.mjs";
import { checkBaseline } from "./build.mjs";
import { checkout, runTests, typecheck, undoFix } from "./repo.mjs";

export async function scan(config, { limit = 30, all = false, jobs = 4 }) {
  await checkBaseline(config);
  const log = execFileSync("git", ["log", "--no-merges", "--format=%h%x09%s", config.commit, "--", ...config.source], { cwd: config.repo, encoding: "utf8", maxBuffer: 1 << 28 });
  const commits = log.split("\n").filter(Boolean).map((line) => line.split("\t"))
    .filter(([, subject]) => all || /\b(fix|fixes|fixed|bug|regression|correct)\b/i.test(subject)).slice(0, limit);
  const rows = await pool(commits, jobs, async ([fix, subject]) => {
    const dir = path.join(config.work, "scan", fix);
    try {
      checkout(config, dir);
      undoFix(config, dir, { fix });
      const [types, tests] = await Promise.all([typecheck(config, dir), runTests(config, dir)]);
      const status = !types.ok ? "types fail" : tests.broken.length ? "tests do not run" : tests.failed.length ? "usable" : "no test catches it";
      return { fix, subject, status, caught: tests.failed.map((test) => test.name) };
    } catch (error) {
      return { fix, subject, status: /undo cleanly/.test(error.message) ? "does not undo" : error.message.slice(0, 80), caught: [] };
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  fs.mkdirSync(config.out, { recursive: true });
  fs.writeFileSync(path.join(config.out, "scan.json"), JSON.stringify(rows, null, 1));
  return rows;
}

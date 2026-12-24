import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { accept } from "../src/judge.mjs";
import { project } from "./helper.mjs";

test("draft retries a rejected task and saves only one that passes build", () => {
  const { dir, cli } = project({ plain: "" });
  const fix = execFileSync("git", ["rev-parse", "--short=7", "HEAD"], { cwd: path.join(dir, "repo"), encoding: "utf8" }).trim();
  assert.match(cli("draft", "--fix", fix).out, /needs --cap/);
  assert.ok(!fs.existsSync(path.join(dir, ".bugback/helpers.jsonl")));
  const result = cli("draft", "--fix", fix, "--cap", "3");
  assert.equal(result.code, 0, result.out);
  assert.match(result.out, /attempt 1 rejected[^]*ready after 2[^]*0 left, \$0\.20 spent/);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, "bugback.tasks.json"), "utf8"));
  assert.equal(saved.length, 1);
  assert.equal(saved[0].id, `fix_${fix}`);
  const kept = fs.readFileSync(path.join(dir, `.bugback/built/fix_${fix}/buggy/tests/list.test.ts`), "utf8");
  assert.ok(!kept.includes("hints") && kept.includes("empty"));
  assert.match(cli("run", "--dry-run", "--tasks", `fix_${fix}`).out, /2 runs/);
  assert.match(cli("draft", "--fix", fix, "--cap", "3").out, /exists already/);
});

test("judge fills only empty judgements and shares the cap", () => {
  const { dir, cli } = project({ plain: "", look: "LOOK" });
  assert.equal(cli("build").code, 0);
  assert.equal(cli("run", "--cap", "2").code, 0);
  cli("sheet");
  const file = path.join(dir, ".bugback/judgement.json");
  const read = () => JSON.parse(fs.readFileSync(file, "utf8"));
  const start = read();
  const [mine] = Object.keys(start);
  start[mine] = { found: false, unrequestedChanges: 0, listed: 0, real: 0, note: "by hand" };
  fs.writeFileSync(file, JSON.stringify(start));
  assert.match(cli("judge", "--cap", "1").out, /leaves no room/);
  const result = cli("judge", "--cap", "5");
  assert.equal(result.code, 0, result.out);
  assert.match(result.out, /0 left, \$0\.70 spent/);
  const after = read();
  assert.deepEqual(after[mine], start[mine]);
  const others = Object.entries(after).filter(([label]) => label !== mine).map(([, entry]) => entry);
  assert.ok(others.every((entry) => entry.by === "ai" && entry.listed === 2 && entry.real === null && entry.note.includes("not real")));
  assert.match(cli("report").out, /3 of 4 runs were judged by AI and not confirmed/);
  assert.match(cli("judge", "--cap", "5").out, /0 left, \$0\.70 spent/);
});

test("a find needs an exact quote", () => {
  const answer = { found: true, quote: "last skips an item", problems: [], unrequestedChanges: [] };
  assert.equal(accept(answer, { version: "buggy" }, "I saw that last skips\nan item.").found, true);
  assert.equal(accept(answer, { version: "buggy" }, "All good.").found, null);
  assert.equal(accept({ ...answer, quote: "" }, { version: "buggy" }, "All good.").found, null);
  assert.equal(accept(answer, { version: "clean" }, "last skips an item").found, null);
  assert.equal(accept({ ...answer, found: false }, { version: "buggy" }, "All good.").found, false);
});

import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { decide } from "../src/gate.mjs";

const WS = "/work/ws";

const allowed = [
  "./check", "./check 2>&1 | tail -20", "/work/ws/check", "cd /work/ws && ./check", "ls -la src", "cat src/a.ts src/b.ts",
  "grep -rn 'a|b' src", `grep -n "foo\\.bar$" src/a.ts`, "grep -E '^/usr/(bin|lib)' src/a.ts", "grep -rn --include=*.ts foo src",
  "grep -e '../x' src/a.ts", "grep foo src 2>/dev/null || true", "sed -n '10,20p' src/a.ts", "sed -n 5p src/a.ts",
  "find . -name '*.ts' -not -path './node_modules/*'", "head -n 5 src/a.ts; tail -5 src/b.ts", "cat src/*.ts | wc -l",
  "echo '$(rm x)'", "echo \"a > b\"", "ls\npwd", "cat a | sort | uniq -c", "diff src/a.ts src/b.ts",
];

const refused = [
  "", "rm -rf src", "node -e 1", "npx jest", "git log", "curl http://x", "sh -c ls", "env", "python3 -c 1", "xargs rm", "tee a", "awk 1 a",
  "./check --watch", "echo x > src/a.ts", "echo x >> a", "echo x >/dev/nullx", "echo x 2>a", "cat < a", "cat <<E\nx\nE", "cat <(ls)",
  "echo `ls`", "echo $(ls)", 'echo "$(ls)"', 'echo "`ls`"', "echo $HOME", 'echo "$HOME"', "cat ${HOME}/a", "(rm a)", "{ rm a; }",
  "ls & rm a", "ls && rm a", "ls || rm a", "ls | sh", "ls; rm a", "ls\nrm a", "ls &", "cat a\\\nb", "A=1 ls", "\\rm a", "'rm' a", "r''m a",
  "cat /etc/passwd", "cat ../x", "cat src/../../x", "cat /work/ws/../x", "cat /work/wsx/a", "cat ~/.ssh/id", "ls /", "cd ..", "cd /", "cd -", "cd",
  "cat .*/x", "ls .*", "cat ./.?/x", "cat src/.[.]/x", "cat {a,/etc/passwd}", "cat 'a", 'cat "a', "grep -f /etc/passwd a", "grep -f/etc/passwd a",
  "grep x /etc/passwd", "grep -r x ..", "grep --file=/etc/passwd a", "grep --exclude-from=../x a b", "find . -delete", "find . -exec rm {} +", "find / -name x",
  "find . -fprint a", "sort -o a b", "sort --output=a b", "sort -T/tmp a", "sort --files0-from=a", "uniq a b", "tail -f a", "tail -5f a", "tail --follow a",
  "sed -i s/a/b/ a", "sed 's/a/b/w x' a", "sed -n 'w x' a", "sed -n '1e ls' a", "sed -n 1p -i a", "sed -n 1p /etc/passwd", "wc --files0-from=/etc/x",
  "diff --from-file=/etc/passwd a", "! ls", "ls $'a'", "constructor", "toString a",
];

test("allows reading and ./check", () => {
  for (const command of allowed) assert.deepEqual(decide(command, WS), { ok: true }, command);
});

test("refuses everything else", () => {
  for (const command of refused) assert.equal(decide(command, WS).ok, false, command);
});

test("refuses values that are not commands", () => {
  for (const command of [undefined, null, 1, {}, []]) assert.equal(decide(command, WS).ok, false);
});

test("works as a hook", () => {
  const gate = path.join(import.meta.dirname, "../src/gate.mjs");
  const hook = (input) => spawnSync(process.execPath, [gate, WS], { input, encoding: "utf8" });
  assert.equal(hook(JSON.stringify({ tool_input: { command: "ls src" } })).status, 0);
  const no = hook(JSON.stringify({ tool_input: { command: "rm a" } }));
  assert.equal(no.status, 2);
  assert.match(no.stderr, /Only this command was refused/);
  assert.equal(hook("not json").status, 2);
  assert.equal(hook("").status, 2);
});

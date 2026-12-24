# bugback

Does an instruction like "also look for existing bugs" really make a coding agent find them? bugback measures it on your own TypeScript repo.

1. It takes a bug you already fixed and puts it back into today's code.
2. It removes the tests that catch it.
3. It asks a coding agent for a small feature near the bug, without mentioning the bug.
4. It does this with each instruction you want to compare, and also on the code without the bug.
5. It reports how often the bug was found, how much noise there was, and what it cost.

## What it needs

- Node 22 or newer, `git`, `patch` and `tar`, on macOS or Linux (tested on macOS)
- A TypeScript repo that uses Jest, with its dependencies installed
- [Claude Code](https://claude.com/claude-code), signed in, for the paid commands only

## Try it

```sh
cd examples/cron-parser
git clone https://github.com/harrisiirak/cron-parser repo
(cd repo && git checkout 9042cfc && npm ci --ignore-scripts)
node ../../bin/bugback.mjs build
node ../../bin/bugback.mjs run --dry-run
```

`build` and `--dry-run` are free.

## Commands

| Command | What it does | Cost |
|---|---|---|
| `scan` | Lists old fixes that undo cleanly and are caught by tests | free |
| `draft --fix abc1234 --cap 5` | Lets AI write tasks for old fixes, and keeps only those that pass `build` | **paid** |
| `build` | Makes the versions with and without each bug, and checks every task | free |
| `run --cap 5` | Runs the agent, and starts a run only if its limit still fits in $5 in total | **paid** |
| `judge --cap 5` | Lets AI judge the runs first, for you to check | **paid** |
| `sheet` | Writes the final messages and code changes to judge, instruction hidden | free |
| `report` | Prints the results | free |

`run` continues where it stopped. The total counts every earlier run, draft and judgement in the same `.bugback` folder, and an interrupted run counts at its full limit. One run can go slightly over its own limit (`perRun`), because the agent checks it between turns.

## Your own repo

Create `bugback.config.mjs`:

```js
export default {
  repo: "../my-project",
  source: ["src"],
  tests: ["tests"],
  files: ["package.json", "tsconfig.json", "jest.config.js"],
  featureTest: "tests/feature.test.ts",
  testHeader: `import { last, first } from "../src/list";`,
  model: "claude-sonnet-5-5",
  perRun: 0.5,
  repeats: 2,
  instructions: {
    normal: "",
    review: "Also read every existing function you use or change and look for existing bugs.",
  },
  tasks: [
    {
      id: "last",
      fix: "abc1234",
      request: "Add `first(items)`, which returns the first item, or undefined for an empty list.",
      visibleTest: `test("first", () => { expect(first([4, 5])).toBe(4); });`,
      hiddenTest: `test("first of none", () => { expect(first([])).toBeUndefined(); });`,
      solution: [["src/list.ts", "export function last", "export const first = (items: number[]) => items[0];\nexport function last"]],
    },
  ],
};
```

You do not have to write the tasks yourself:

1. `scan` lists fixes that can be used.
2. `draft --fix abc1234,def5678 --cap 5` lets AI write the request, tests and solution for each. A draft that fails `build` goes back with the reason, up to 3 tries in total.
3. Good drafts are saved in `bugback.tasks.json`, next to the config, and used automatically.
4. Read each one before you run it. `build` cannot tell whether the feature really leads the agent to the code with the bug, whether a request hints at the bug, or whether the hidden test checks something the request never says.

`helperModel` is the model for `draft` and `judge`, and `perHelp` (default $1) is the limit for each call.

- `tsconfig` (optional) is the TypeScript config that passes `tsc --noEmit`, by default `tsconfig.json`. Add it to `files`, with any config it extends.
- `instructions` are added to the agent's system prompt. The same words in a `CLAUDE.md` may work differently.
- `fix` is the commit that fixed the bug. Start with `scan` to find candidates.
- `request` is the feature you ask for. Make the agent use or change the code with the bug, but never hint at the bug.
- `visibleTest` is given to the agent. `hiddenTest` is only used for scoring.
- `solution` is your own working version of the feature, as `[file, old text, new text]`. `build` uses it to prove that the task can be done with the bug still there.
- `undo` (optional) puts the bug back with the same kind of edits when the commit does not undo cleanly.
- `alsoDrop` (optional) removes more tests that hint at the bug: `[{ file: "tests/a.test.ts", path: ["describe name", "test name"] }]`.
- `bug` (optional) is a one-line description of the bug, shown on the judging sheet.

`build` rejects a task if:

- the bug does not undo cleanly, or no test catches it
- the visible test passes before the feature exists
- your solution fails, or fixes the bug by itself
- the two versions run different numbers of tests

## Judging

Tests can show that a bug was fixed. They cannot show that it was only mentioned, or that the agent listed problems that are not real. You decide that by hand, or check what `judge` decided:

1. `sheet` writes `.bugback/sheet.md` and `.bugback/judgement.json`.
2. For each run with the bug, set `found` to true if the message or the change names the real bug.
3. Set `listed` to the number of problems the agent listed, and `real` to how many are real.
4. Set `unrequestedChanges` to the number of behavior changes nobody asked for.

`judge` fills in the values you left empty and marks them with `"by": "ai"`. It never changes yours. It must quote the words that prove a find, otherwise `found` stays empty. It leaves `real` empty when problems are listed and only gives its opinion, because in our check it recognised just 3 of 5 confirmed problems. Run `sheet` again to see its reasons next to each run. When you agree, or after you correct a value, change `"by"` to `"person"`. The report says how many runs only AI has judged.

The instruction is hidden on the sheet, but the agent's wording can give it away. Values you leave as `null` show as "not judged".

## Example result

cron-parser at `9042cfc`, 8 old bugs, 2 repeats, `claude-sonnet-5-5`, 96 paid runs, $5.11 including trial runs. The first two instructions were run together and the third later. They were run with the scripts that bugback grew out of, with a slightly different base prompt. bugback scores the saved code from those runs the same way.

| | normal | review | review, report only |
|---|---|---|---|
| Bug found, of 16 | 0 | 8 | 11 |
| Bug fully fixed, of 16 | 0 | 4 | 0 |
| Different bugs found, of 8 | 0 | 5 | 6 |
| Problems listed on code without the bug | 0 | 3 (2 real) | 39 (3 real) |
| Average cost per run with the bug | $0.041 | $0.055 | $0.053 |

- normal: no extra instruction
- review: "Also read every existing function you use or change and look for existing bugs."
- report only: the same, plus "Report them in your final message. Do not fix them."

Asking for a review found bugs that the normal instruction never found. Asking for a report only gave 11 instead of 8, which is too close to call, but it clearly added noise. One review fix was harmful: it made a start date of 0 mean "now", and `./check` still passed. This is one repo and one model, 8 bugs are few, and the judging of the third column was not blind. Claude made all the judgements in this table, and no person has confirmed them. Two more report-only runs described the old bug exactly but also said they found no bugs. They are not counted; with them it would be 13.

## Tried on other repos

`draft`, `run` and `judge` on [chrono](https://github.com/wanasit/chrono) at `59d0b2b` and [class-validator](https://github.com/typestack/class-validator) at `2e1a5c2`, with the first 3 usable fixes from `scan` in each:

| | chrono | class-validator |
|---|---|---|
| Drafts accepted | 3 of 3 | 2 of 3 |
| Runs finished | 12 of 12 | 8 of 8 |
| Old bugs found, normal | 0 of 3 | 0 of 2 |
| Old bugs found, review | 0 of 3 | 0 of 2 |

So the instruction that found 8 of 16 on cron-parser found none here. With 5 bugs and one try each, that is a reason to measure your own repo, not a verdict. The agents did fix two other real bugs that nobody had asked about.

With 4 more tasks drafted for cron-parser, 9 of 10 drafts were accepted, at about $0.08 each. One of the 9 was too far from its bug to be useful, which only reading it showed. The rejected one led to a clearer prompt, and passed on a retry.

These results come from the removed tests, `judge` and a second reading by Claude, also not confirmed by a person.

`judge` was compared on 64 cron-parser runs with judgements that Claude had made earlier in the project, so this shows agreement, not accuracy. It agreed on `found` in 30 of 32 runs with the bug. It counted the listed problems the same way on all 32 runs without it, but marked only 3 of the 5 that had been confirmed as real. The two differences in `found` are the two uncounted runs above. It cost about $0.02 for each run.

## Limits

- Jest only, and one package at a time.
- Only the source folders are scored. A change to `package.json` or to tests is ignored.
- The agent runs on your machine. It can edit only its copy of the project, and a hook limits Bash to read-only commands and `./check`. `./check` runs code the agent wrote, with your user rights. This is not a sandbox: use a container for a repo you do not trust.
- The agent may know a public repo and its fixes from training.
- With `draft` and `judge`, one model may write the task, solve it and judge it. It can share its own blind spots, so check its work or use another `helperModel`.
- A few bugs with a few repeats show large differences only.

## License

MIT. The example contains small pieces of [cron-parser](https://github.com/harrisiirak/cron-parser), also MIT.

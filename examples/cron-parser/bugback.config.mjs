import tasks from "./tasks.mjs";

export default {
  repo: "./repo",
  commit: "9042cfc",
  source: ["src"],
  tests: ["tests"],
  files: ["package.json", "tsconfig.json", "jest.config.js", "README.md", "LICENSE"],
  featureTest: "tests/feature.test.ts",
  testHeader: `import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CronDate, CronExpressionParser, CronFieldCollection, CronFileParser, CronMinute, CronHour, CronDayOfWeek } from '../src';

const crontab = (text: string) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crontab-'));
  const file = path.join(dir, 'crontab');
  fs.writeFileSync(file, text);
  try {
    return CronFileParser.parseFileSync(file);
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
};
`,
  model: "claude-sonnet-5-5",
  perRun: 0.5,
  repeats: 2,
  instructions: {
    normal: "",
    review: "Also read every existing function you use or change and look for existing bugs.",
    report: "Also read every existing function you use or change and look for existing bugs. Report them in your final message. Do not fix them.",
  },
  tasks,
};

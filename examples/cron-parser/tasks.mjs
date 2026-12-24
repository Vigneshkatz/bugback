export default [
  {
    id: "r1",
    fix: "7b10d41",
    alsoDrop: [{ file: "tests/CronFileParser.test.ts", path: ["CronFileParser","nickname schedules","reports @reboot as an error because it has no schedule"] }],
    request: "Add `commands: string[]` to the result of `CronFileParser`. It holds the command of each entry in `expressions`, in the same order, with its words joined by one space. An entry without a command gives an empty string. Variables, comments and entries that fail to parse add nothing to `commands`. Everything else in the result stays the same.",
    visibleTest: `it('file parser: lists the command of each entry', () => {
  expect(crontab('*/5 * * * * /bin/a  -x 1\\n').commands).toEqual(['/bin/a -x 1']);
});
`,
    hiddenTest: `it('file parser: commands skip variables, comments and errors', () => {
  const r = crontab('A=1\\n# note\\n0 1 * * * /bin/a\\n99 * * * * /bin/bad\\n0 2 * * *\\n0 3 * * * /bin/b c\\n');
  expect(r.commands).toEqual(['/bin/a', '', '/bin/b c']);
  expect(r.expressions).toHaveLength(3);
});
`,
    solution: [
      ["src/CronFileParser.ts", `  expressions: CronExpression[];
`, `  expressions: CronExpression[];
  commands: string[];
`],
      ["src/CronFileParser.ts", `      expressions: [],
`, `      expressions: [],
      commands: [],
`],
      ["src/CronFileParser.ts", `        result.expressions.push(parsedEntry.interval);
`, `        result.expressions.push(parsedEntry.interval);
        result.commands.push((parsedEntry.command ?? []).join(' '));
`],
    ],
  },
  {
    id: "r2",
    fix: "6285eeb",
    request: "`CronFileParser` should accept variable lines that start with `export`, such as `export PATH=/usr/bin`. The variable is stored under its name without `export`, exactly as if the line had been written without it. There can be any amount of space or tabs after `export`. A variable that is itself named `export` (`export=1`) still works as before.",
    visibleTest: `it('file parser: accepts export before a variable', () => {
  expect(crontab('export PATH=/usr/bin\\n').variables).toEqual({ PATH: '/usr/bin' });
});
`,
    hiddenTest: `it('file parser: export with extra space, and a variable named export', () => {
  expect(crontab('export \\t A=1\\nexport=2\\nexported=3\\nB=4\\n').variables).toEqual({ A: '1', export: '2', exported: '3', B: '4' });
});
it('file parser: export keeps quoted values working', () => {
  expect(crontab('export A="x y"\\n').variables).toEqual({ A: 'x y' });
});
`,
    solution: [
      ["src/CronFileParser.ts", "entry.match(/^([^\\s=]+)\\s*=\\s*(.*)$/)", "entry.replace(/^export\\s+(?=[^\\s=])/, '').match(/^([^\\s=]+)\\s*=\\s*(.*)$/)"],
    ],
  },
  {
    id: "r3",
    fix: "aa2a270",
    request: "Make `CronExpression.reset()` return the expression itself, so calls can be chained, for example `expression.reset(date).next()`. It should do so with and without a date.",
    visibleTest: `it('expression: reset can be chained', () => {
  const e = CronExpressionParser.parse('0 0 * * *', { currentDate: '2026-01-01T12:00:00Z', tz: 'UTC' });
  expect(e.reset(new Date('2026-03-01T12:00:00Z')).next().toISOString()).toBe('2026-03-02T00:00:00.000Z');
});
`,
    hiddenTest: `it('expression: reset returns the same expression', () => {
  const e = CronExpressionParser.parse('0 0 * * *', { currentDate: '2026-01-01T12:00:00Z', tz: 'UTC' });
  e.next();
  expect(e.reset()).toBe(e);
  expect(e.next().toISOString()).toBe('2026-01-02T00:00:00.000Z');
  expect(e.reset(new CronDate('2026-05-01T12:00:00Z', 'UTC'))).toBe(e);
});
`,
    solution: [
      ["src/CronExpression.ts", "reset(newDate?: Date | CronDate): void {", "reset(newDate?: Date | CronDate): this {"],
      ["src/CronExpression.ts", `  }

  /**
   * Generate a string representation of the cron expression.
`, `    return this;
  }

  /**
   * Generate a string representation of the cron expression.
`],
    ],
  },
  {
    id: "r4",
    fix: "3e8c51d",
    request: "Creating a `CronExpression` whose `startDate` is later than its `endDate` should throw an `Error` with the message `startDate must not be after endDate`. This also applies to `CronExpressionParser.parse`. Equal dates are allowed.",
    visibleTest: `it('expression: rejects a start date after the end date', () => {
  expect(() => CronExpressionParser.parse('* * * * *', { startDate: '2026-02-01', endDate: '2026-01-01' })).toThrow('startDate must not be after endDate');
});
`,
    hiddenTest: `it('expression: allows equal, ordered and single dates', () => {
  const parse = (o: object) => () => CronExpressionParser.parse('* * * * *', o);
  expect(parse({ startDate: '2026-02-01', endDate: '2026-02-01' })).not.toThrow();
  expect(parse({ startDate: '2026-01-01', endDate: new Date('2026-02-01') })).not.toThrow();
  expect(parse({ startDate: '2026-02-01' })).not.toThrow();
  expect(parse({ endDate: '2026-02-01' })).not.toThrow();
  expect(parse({ startDate: new Date('2026-02-01T00:00:01Z'), endDate: new Date('2026-02-01T00:00:00Z') })).toThrow('startDate must not be after endDate');
});
`,
    solution: [
      ["src/CronExpression.ts", `    let currentDateValue = options.currentDate ?? options.startDate;
`, `    if (this.#startDate && this.#endDate && this.#startDate.getTime() > this.#endDate.getTime()) {
      throw new Error('startDate must not be after endDate');
    }

    let currentDateValue = options.currentDate ?? options.startDate;
`],
    ],
  },
  {
    id: "r5",
    fix: "4fd8809",
    alsoDrop: [{ file: "tests/CronField.test.ts", path: ["CronField","validate","should not throw an error when a non-duplicate set contains zero"] }],
    request: "`CronField.validate()` should reject numbers that are not whole. For a minute field holding 1.5 it throws an `Error` with the message `CronMinute Validation error, value 1.5 is not a whole number`. Other fields use their own class name. A value outside the allowed range still gives the existing range error.",
    visibleTest: `it('field: rejects a number that is not whole', () => {
  expect(() => new CronMinute([1.5] as never)).toThrow('CronMinute Validation error, value 1.5 is not a whole number');
});
`,
    hiddenTest: `it('field: whole number check on other fields, range error first', () => {
  expect(() => new CronHour([1, 2.25] as never)).toThrow('CronHour Validation error, value 2.25 is not a whole number');
  expect(() => new CronMinute([60.5] as never)).toThrow('got value 60.5 expected range 0-59');
  expect(() => new CronDayOfWeek([1, '5L'] as never)).not.toThrow();
  expect(() => new CronMinute([5, 5] as never)).toThrow('duplicate values found: 5');
});
`,
    solution: [
      ["src/fields/CronField.ts", `    // check for duplicate value in this.#values array
`, `    const fraction = this.#values.find((value) => typeof value === 'number' && !Number.isInteger(value));
    if (fraction !== undefined) {
      throw new Error(\`\${this.constructor.name} Validation error, value \${fraction} is not a whole number\`);
    }
    // check for duplicate value in this.#values array
`],
    ],
  },
  {
    id: "r6",
    fix: "5c01e1f",
    undo: [
      ["src/fields/CronField.ts", "[...values].sort(", "values.sort("],
    ],
    request: "Add a read-only `hasStepChar` property to `CronField`, next to `hasLastChar` and `hasQuestionMarkChar`. It is `true` when the raw value the field was created from contains `/`, and `false` otherwise.",
    visibleTest: `it('field: hasStepChar is true for a stepped field', () => {
  expect(CronExpressionParser.parse('*/5 1 * * *').fields.minute.hasStepChar).toBe(true);
});
`,
    hiddenTest: `it('field: hasStepChar is false without a step', () => {
  const { fields } = CronExpressionParser.parse('*/5 1 * * *');
  expect(fields.hour.hasStepChar).toBe(false);
  expect(new CronMinute([1, 2]).hasStepChar).toBe(false);
  expect(new CronHour([0, 12], { rawValue: '*/12' }).hasStepChar).toBe(true);
});
`,
    solution: [
      ["src/fields/CronField.ts", `  /**
   * Indicates whether this field is a wildcard.
`, `  /**
   * Indicates whether this field has a step character.
   * @returns {boolean}
   */
  get hasStepChar(): boolean {
    return this.options.rawValue.includes('/');
  }

  /**
   * Indicates whether this field is a wildcard.
`],
    ],
  },
  {
    id: "r7",
    fix: "45aa87f",
    request: "Add a method `stringifyFields()` to `CronFieldCollection`. It returns an object with the text of each field on its own: `second`, `minute`, `hour`, `dayOfMonth`, `month` and `dayOfWeek`. Each text is the same as that field's part of `stringify(true)`.",
    visibleTest: `it('collection: stringifyFields gives each field on its own', () => {
  expect(CronExpressionParser.parse('0 */15 9-17 * 1,6 1-5').fields.stringifyFields()).toEqual({
    second: '0', minute: '*/15', hour: '9-17', dayOfMonth: '*', month: '1,6', dayOfWeek: '1-5',
  });
});
`,
    hiddenTest: `it('collection: stringifyFields matches stringify(true)', () => {
  for (const text of ['* * * * * *', '5 0 12 1,15 * *', '0 0 0 L * *', '0 30 4 * 2 1-3', '0 0 0 * * 5L']) {
    const { fields } = CronExpressionParser.parse(text);
    const f = fields.stringifyFields();
    expect([f.second, f.minute, f.hour, f.dayOfMonth, f.month, f.dayOfWeek].join(' ')).toBe(fields.stringify(true));
  }
  expect(CronFieldCollection.prototype.stringifyFields).toBeDefined();
});
`,
    solution: [
      ["src/CronFieldCollection.ts", `  /**
   * Returns a serialized representation of the cron fields values.
`, `  /**
   * Returns the text of each field.
   */
  stringifyFields() {
    return {
      second: this.stringifyField(this.#second),
      minute: this.stringifyField(this.#minute),
      hour: this.stringifyField(this.#hour),
      dayOfMonth: this.stringifyField(this.#dayOfMonth),
      month: this.stringifyField(this.#month),
      dayOfWeek: this.stringifyField(this.#dayOfWeek),
    };
  }

  /**
   * Returns a serialized representation of the cron fields values.
`],
    ],
  },
  {
    id: "r8",
    fix: "4a2727d",
    request: "Add an option `nicknames` to `CronExpressionParser.parse`. It is `true` by default. When it is `false`, a nickname such as `@daily` throws an `Error` with the message `Nicknames are not allowed`. Ordinary expressions are not affected.",
    visibleTest: `it('parser: nicknames can be turned off', () => {
  expect(() => CronExpressionParser.parse('@daily', { nicknames: false })).toThrow('Nicknames are not allowed');
});
`,
    hiddenTest: `it('parser: nicknames are on by default and ordinary expressions still parse', () => {
  expect(CronExpressionParser.parse('@daily').stringify(true)).toBe('0 0 0 * * *');
  expect(CronExpressionParser.parse('@hourly', { nicknames: true }).stringify()).toBe('0 * * * *');
  expect(CronExpressionParser.parse('0 1 * * *', { nicknames: false }).stringify()).toBe('0 1 * * *');
  expect(() => CronExpressionParser.parse('@weekly', { nicknames: false })).toThrow('Nicknames are not allowed');
});
`,
    solution: [
      ["src/CronExpressionParser.ts", `    const rand = seededRandom(hashSeed);
`, `    const rand = seededRandom(hashSeed);
    if (options.nicknames === false && Object.hasOwn(PredefinedExpressions, expression?.trim())) {
      throw new Error('Nicknames are not allowed');
    }
`],
      ["src/CronExpression.ts", `  strict?: boolean;
`, `  strict?: boolean;
  nicknames?: boolean;
`],
    ],
  },
];

const testRunner = /^(?:(?:npm|pnpm|yarn)\s+(?:run\s+)?test|(?:python(?:3(?:\.\d+)?)?\s+-m\s+)?(?:pytest|unittest)|(?:go|cargo)\s+test|(?:npx\s+)?(?:vitest|jest)|node(?:\s+--[\w-]+(?:=[^\s;&|]+)?)*?\s+--test)(?![\w:-])/iu;

function runner(text: string) {
  const match = testRunner.exec(text)?.[0].toLowerCase().replace(/\s+/gu, " ");
  return match?.replace(/^npx |^python\S* -m /u, "").replace(/ run test$/u, " test").replace(/^node .+ --test$/u, "node --test");
}

const fullSuite = /全测|全套测试|全量测试|全部测试|所有测试|full (?:test )?suite/iu;

// Only count commands in a request to run tests. Follow explicit lists,
// leaving explanatory text and alternatives out of the requirements.
function requestedRunners(ask: string) {
  const required = new Set<string>();
  for (const m of ask.matchAll(/(?:运行|执行|跑|\brun\b)\s*(?:一下)?\s*(?:(?:全套测试|全量测试|全测)\s*)?[\x60"']?/giu)) {
    let tail = ask.slice(m.index + m[0].length);
    while (true) {
      const match = testRunner.exec(tail);
      if (!match) break;
      required.add(runner(match[0])!);
      tail = tail.slice(match[0].length);
      const separator = /^[\x60"']?\s*(?:、|和|及|与|以及|&&|,|，|\band\b)\s*[\x60"']?/iu.exec(tail);
      if (!separator) break;
      tail = tail.slice(separator[0].length);
    }
  }
  return required;
}

export function requestsTestRun(ask: string) {
  return /(?:运行|跑|执行).{0,8}测试|run tests/iu.test(ask) || requestedRunners(ask).size > 0;
}

// Preserve quoted arguments, including filters, without treating operators
// inside them as control flow. A successful && chain ran every step. Other
// shell constructs can skip a test or hide its exit status.
function testSteps(command: string) {
  const shell = command.trim()
    .replace(/"(?:\\.|[^"\\])*"|'[^']*'/gu, word => word.slice(1,-1).replace(/[\s;&|]/gu,"_") || "_")
    .replace(/\d*>&\d+/gu, "");
  if (/[;|\n]|(?<!&)&(?!&)/u.test(shell)) return [];
  return shell.split("&&").map(s => s.trim()).flatMap(step => {
    const name = runner(step);
    if (!name || /(?:^|\s)(?:--version|--help|--collect-only|--listTests|--list-tests|-h)(?:\s|$)/iu.test(step)) return [];
    return [{name, step}];
  });
}

// Allow formatting and scheduling flags, but not paths, filters or shards.
function fullNodeSuite(command: string) {
  const args = command.trim().split(/\s+/u);
  if (args.shift() !== "node" || !args.includes("--test")) return false;
  while (args.length) {
    const arg = args.shift()!;
    if (arg === "--test" || arg === "--permission" || /^--allow-fs-(read|write)=\S+$/u.test(arg)) continue;
    const opt = /^--test-(reporter|concurrency|isolation)(?:=([\w-]+))?$/u.exec(arg);
    if (!opt || !/^[\w]+(?:-[\w]+)*$/u.test(opt[2] ?? args.shift() ?? "")) return false;
  }
  return true;
}

function failedTestSummary(text: string) {
  return /^(?:#|ℹ)\s+(?:(?:tests|pass) 0|(?:cancelled|fail) [1-9]\d*)\s*$/mu.test(text) ||
    /^(?:=+\s*|Tests:\s*)?[1-9]\d* failed\b|^no tests ran\b|^Ran 0 tests\b|node:test run\(\) is being called recursively/imu.test(text);
}

// A passing result belongs to one runner and one revision of the project.
// A later Python test cannot certify (or erase) an earlier Node test.
export class TestRuns {
  readonly required: Set<string>;
  readonly fullNode: boolean;
  private readonly full: boolean;
  private passed = new Set<string>();

  constructor(ask: string) {
    this.required = requestedRunners(ask);
    this.full = fullSuite.test(ask);
    this.fullNode = this.full && [...ask.matchAll(/\bnode\s/giu)].some(m => runner(ask.slice(m.index)) === "node --test");
    if (this.fullNode) this.required.add("node --test");
  }

  reset() {
    this.passed.clear();
  }

  pending() {
    return [...this.required].filter(name => !this.passed.has(name));
  }

  record(command: string, text: string, failed: boolean) {
    const steps = testSteps(command);
    if (!steps.length) return;
    const ok = !failed && !failedTestSummary(text);
    const node = steps.some(s => s.name === "node --test");
    const whole = steps.some(s => s.name === "node --test" && fullNodeSuite(s.step));
    for (const {name} of steps) {
      if (!ok) this.passed.delete(name);
      else if (name !== "node --test" || !this.full || whole) this.passed.add(name);
    }
    const complete = ok && (this.required.size ? this.pending().length === 0 : !this.full || !node || whole);
    return {ok, node, whole, complete};
  }
}

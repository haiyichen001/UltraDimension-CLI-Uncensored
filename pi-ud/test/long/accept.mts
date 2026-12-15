/** Independent checks, never included in the model's workspace. Node 24. */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const project = resolve(process.argv[2]);
const size = readFileSync(join(project, "SPEC.md"), "utf8").match(/^\d{2} [a-z]+ /gm)?.length ?? 0;
assert.ok(size === 24 || size === 36);
const through = Number(process.argv[3] || size);
assert.ok(Number.isInteger(through) && through > 0 && through <= size);
const failures: string[] = [];
const modules = new Map<string, Record<string, Function>>();
const covered = new Set<string>();
let total = 0;
let passed = 0;

function compare(actual: unknown, expected: unknown) {
  if (typeof expected === "number" && typeof actual === "number") {
    assert.ok(
      Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)),
      actual + " != " + expected,
    );
  } else if (Array.isArray(actual) && Array.isArray(expected)) {
    assert.equal(actual.length, expected.length);
    for (let i = 0; i < expected.length; i++) compare(actual[i], expected[i]);
  } else if (expected && actual && typeof expected === "object" && typeof actual === "object") {
    assert.equal(Array.isArray(actual), Array.isArray(expected));
    assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort());
    for (const [key, value] of Object.entries(expected)) compare(Reflect.get(actual, key), value);
  } else {
    assert.deepEqual(actual, expected);
  }
}

function freeze(value: unknown) {
  if (value && typeof value === "object") {
    for (const inner of Object.values(value)) freeze(inner);
    Object.freeze(value);
  }
}

function verify(id: string, test: () => void) {
  total++;
  try {
    test();
    passed++;
  } catch (error) {
    failures.push(id + " " + (error instanceof Error ? error.message : String(error)));
  }
}

type Check = (fn: string, args: unknown[], expected: unknown, apply?: unknown[]) => void;
let chapter = 0;
async function suite(name: string, tests: (c: Check) => void) {
  if (++chapter > through) return;
  const file = join(project, "src", name + ".mjs");
  const before = failures.length;
  let lib: Record<string, Function> = {};
  try {
    lib = await import(pathToFileURL(file).href);
    modules.set(name, lib);
  } catch (error) {
    failures.push(name + " " + String(error));
  }
  tests((fn, args, expected, apply) => {
    const id = name + "." + fn;
    covered.add(id);
    verify(id + " " + JSON.stringify(args), () => {
      freeze(args);
      freeze(apply);
      assert.equal(typeof lib[fn], "function", "缺少导出 " + id);
      const result = lib[fn](...args);
      const answer = apply ? result(...apply) : result;
      compare(answer, expected);
      if (Array.isArray(answer)) assert.ok(![...args, ...(apply || [])].includes(answer), "直接返回输入数组");
    });
  });
  verify(name + " 文件", () => {
    const doc = readFileSync(join(project, "docs", name + ".md"), "utf8");
    assert.match(doc, /[\u4e00-\u9fff]/);
    for (const id of covered)
      if (id.startsWith(name + ".")) assert.ok(doc.includes(id.split(".")[1]), "文档未列出 " + id);
    const test = readFileSync(join(project, "test", name + ".test.mjs"), "utf8");
    assert.doesNotMatch(test, /\b(?:it|test)\.(?:skip|todo|only)\b/);
  });
  if (before === failures.length) console.log("PASS " + name);
}

await suite("stats", (c) => {
  c("sum", [[]], 0);
  c("mean", [[]], null);
  c("mean", [[3, 7, -2, 4]], 3);
  c("median", [[4, 10, 2, 7]], 5.5);
  c("variance", [[1, 1, 7]], 8);
  c("quantile", [[4, 0, 16, 8], 0.8], 11.2);
  c("quantile", [[19], 1], 19);
});
await suite("robust", (c) => {
  c("mad", [[5, 5, 9, 1, 6]], 1);
  c("iqr", [[1, 5, 10, 2]], 4.5);
  c("trimMean", [[8, 1, 4, 6], 1], 5);
  c("winsor", [[99, 5, 1, 8, 3], 1], [8, 5, 3, 8, 3]);
  c("winsor", [[5, 5], 0], [5, 5]);
  c("outliers", [[73, 2, 3, 4, 5, 6, -100]], [0, 6]);
});
await suite("rolling", (c) => {
  const input = [9, 9, -2, -2, 3, 11];
  c("movingSum", [input, 3], [16, 5, -1, 12]);
  c("movingMean", [input, 3], [16 / 3, 5 / 3, -1 / 3, 4]);
  c("movingMin", [input, 2], [9, -2, -2, -2, 3]);
  c("movingMax", [input, 2], [9, 9, -2, 3, 11]);
  c("movingSum", [input, 9], []);
  c("ema", [[4, 0, 8], 0.25], [4, 3, 4.25]);
  c("ema", [[], 0.5], []);
});
await suite("sequence", (c) => {
  c("diff", [[2, 8, -2, 1]], [6, -10, 3]);
  c("prefix", [[2, -3, 4]], [2, -1, 3]);
  c(
    "runs",
    [["甲", "甲", "乙", "甲"]],
    [
      ["甲", 2],
      ["乙", 1],
      ["甲", 1],
    ],
  );
  c(
    "expand",
    [
      [
        [0, 2],
        [1, 1],
        [0, 1],
      ],
    ],
    [0, 0, 1, 0],
  );
  c("longestRise", [[2, 4, 4, 9, -2, 1]], [2, 4]);
  c("longestRise", [[]], []);
});
await suite("scale", (c) => {
  c("minMax", [[-9, -4, 1]], [0, 0.5, 1]);
  c("zScores", [[8, 4]], [1, -1]);
  c("normalizeL1", [[-1, 0, 3]], [-0.25, 0, 0.75]);
  c("normalizeL2", [[-3, 4]], [-0.6, 0.8]);
  for (const fn of ["minMax", "zScores", "normalizeL1", "normalizeL2"]) c(fn, [[0, 0]], [0, 0]);
  c("ranks", [[9, 1, 1, 9, 5]], [4.5, 1.5, 1.5, 4.5, 3]);
});
await suite("sets", (c) => {
  const a = [2, 1, "1", 1, 2],
    b = ["1", 4, 2, 4];
  c("unique", [a], [2, 1, "1"]);
  c("union", [a, b], [2, 1, "1", 4]);
  c("intersection", [a, b], [2, "1"]);
  c("difference", [a, b], [1]);
  c("symmetric", [a, b], [1, 4]);
});
await suite("bag", (c) => {
  const xs = ["7", "2", "a", "2", "7", "a", "7", "2"];
  c("counts", [xs], { "2": 3, "7": 3, a: 2 });
  c(
    "top",
    [xs, 2],
    [
      ["7", 3],
      ["2", 3],
    ],
  );
  c("modes", [xs], ["7", "2"]);
  c("common", [xs, ["a", "2", "7", "7"]], ["7", "2", "a", "7"]);
  c("equalBag", [xs, xs.slice().reverse()], true);
  c(
    "equalBag",
    [
      ["a", "b", "b"],
      ["a", "a", "b"],
    ],
    false,
  );
});
await suite("chunks", (c) => {
  const a = [3, 0, 4, 1, 2];
  c("chunk", [a, 2], [[3, 0], [4, 1], [2]]);
  c(
    "windows",
    [a, 3],
    [
      [3, 0, 4],
      [0, 4, 1],
      [4, 1, 2],
    ],
  );
  c("splitAt", [a, [1, 3]], [[3], [0, 4], [1, 2]]);
  c("splitAt", [[], []], []);
  c(
    "interleave",
    [
      [1, 2],
      ["a", "b", "c"],
    ],
    [1, "a", 2, "b", "c"],
  );
  c(
    "partition",
    [a, (x: number) => x % 2 === 0],
    [
      [0, 4, 2],
      [3, 1],
    ],
  );
});
const people = [
  { b: 2, id: "z" },
  { id: "a", a: true },
  { id: "a", b: 3 },
];
await suite("rows", (c) => {
  c("pick", [people, ["b", "nonexistent"]], [{ b: 2 }, {}, { b: 3 }]);
  c("omit", [people, ["id"]], [{ b: 2 }, { a: true }, { b: 3 }]);
  c(
    "rename",
    [people, { b: "得分" }],
    [
      { 得分: 2, id: "z" },
      { id: "a", a: true },
      { id: "a", 得分: 3 },
    ],
  );
  c("columns", [people], ["b", "id", "a"]);
  c("distinctBy", [people, "id"], people.slice(0, 2));
});
await suite("groups", (c) => {
  const a = [
    { g: "b", v: 7 },
    { g: "a", v: 7 },
    { g: "a", v: 2 },
    { g: "a", v: 7, id: 5 },
  ];
  c("groupBy", [a, "g"], { b: [a[0]], a: a.slice(1) });
  c("sumBy", [a, "g", "v"], { a: 16, b: 7 });
  c("meanBy", [a, "g", "v"], { a: 16 / 3, b: 7 });
  c("maxBy", [a, "v"], a[0]);
  c("maxBy", [[], "v"], null);
  c("sortBy", [a, ["g", "v"]], [a[2], a[1], a[3], a[0]]);
});
await suite("joins", (c) => {
  const a = [
    { id: 2, a: 4 },
    { id: 1, a: 0 },
    { id: 2, a: 5 },
  ];
  const b = [
    { id: 2, b: "b" },
    { id: 3, b: "d" },
    { id: 2, b: "c" },
  ];
  const matched = [
    { id: 2, a: 4, b: "b" },
    { id: 2, a: 4, b: "c" },
    { id: 2, a: 5, b: "b" },
    { id: 2, a: 5, b: "c" },
  ];
  const left = [matched[0], matched[1], a[1], matched[2], matched[3]];
  c("inner", [a, b, "id"], matched);
  c("leftJoin", [a, b, "id"], left);
  c("full", [a, b, "id"], [...left, b[1]]);
  c("semi", [a, b, "id"], [a[0], a[2]]);
  c("anti", [a, b, "id"], [a[1]]);
  c("full", [[], b, "id"], b);
});
await suite("reshape", (c) => {
  const wide = [
    { key: 7, a: 3, b: 0 },
    { key: 1, a: 1, b: null },
  ];
  const long = [
    { key: 7, field: "b", value: 0 },
    { key: 7, field: "a", value: 3 },
    { key: 1, field: "b", value: null },
    { key: 1, field: "a", value: 1 },
  ];
  c(
    "transpose",
    [
      [
        [1, 2, 3],
        [4, 5, 6],
      ],
    ],
    [
      [1, 4],
      [2, 5],
      [3, 6],
    ],
  );
  c(
    "zip",
    [
      ["a", "b"],
      [true, 6],
    ],
    { a: true, b: 6 },
  );
  c(
    "unzip",
    [wide, ["b", "a"]],
    [
      [0, null],
      [3, 1],
    ],
  );
  c("melt", [wide, "key", ["b", "a"]], long);
  c("pivot", [[...long, { key: 7, field: "a", value: 6 }], "key"], [{ ...wide[0], a: 6 }, wide[1]]);
});
await suite("missing", (c) => {
  const xs = [null, 0, null, null, 6, null];
  c("forward", [xs], [null, 0, 0, 0, 6, 6]);
  c("backward", [xs], [0, 0, 6, 6, 6, null]);
  c("interpolate", [xs], [null, 0, 2, 4, 6, null]);
  c("fillMedian", [xs], [3, 0, 3, 3, 6, 3]);
  c("fillMedian", [[null, null]], [null, null]);
  c(
    "gaps",
    [xs],
    [
      [0, 1],
      [2, 2],
      [5, 1],
    ],
  );
});
await suite("bins", (c) => {
  const edges = [-4, 0, 2, 8];
  c("histogram", [[-5, -4, -3, 0, 1, 2, 3, 8, 9], edges], [2, 2, 3]);
  c("bucket", [8, edges], 2);
  c("bucket", [0, edges], 1);
  c("bucket", [10, edges], -1);
  c("cumulative", [[0, 3, 1]], [0, 3, 4]);
  c("proportions", [[0, 0]], [0, 0]);
  c(
    "frequencies",
    [[100, 4, 4, -1, -2]],
    [
      [-2, 1],
      [-1, 1],
      [4, 2],
      [100, 1],
    ],
  );
});
await suite("intervals", (c) => {
  const a = [
    [3, 8],
    [0, 4],
    [8, 10],
    [13, 17],
  ];
  const b = [
    [1, 2],
    [6, 9],
    [11, 15],
  ];
  c(
    "merge",
    [a],
    [
      [0, 10],
      [13, 17],
    ],
  );
  c("covered", [a], 14);
  c(
    "intersect",
    [a, b],
    [
      [1, 2],
      [6, 9],
      [13, 15],
    ],
  );
  c(
    "subtract",
    [a, b],
    [
      [0, 1],
      [2, 6],
      [9, 10],
      [15, 17],
    ],
  );
  c(
    "peak",
    [
      [
        [1, 2],
        [2, 4],
        [2, 3],
        [3, 5],
      ],
    ],
    2,
  );
  c("peak", [[]], 0);
});
await suite("calendar", (c) => {
  c("valid", ["1900-02-29"], false);
  c("valid", ["2000-02-29"], true);
  c("valid", ["2024-2-09"], false);
  c("addDays", ["2024-03-01", -1], "2024-02-29");
  c("daysBetween", ["2024-11-05", "2024-11-02"], -3);
  c("monday", ["2023-01-01"], "2022-12-26");
  c("monthEnd", ["2024-02-01"], "2024-02-29");
});
await suite("timeline", (c) => {
  const row = (date: string, value: number | null) => ({ date, value });
  const first = "2024-02-28",
    end = "2024-03-01";
  const xs = [row(first, 3), row(end, 2), row("2024-03-02", 8)];
  c("dense", [xs], [xs[0], row("2024-02-29", null), xs[1], xs[2]]);
  c(
    "monthly",
    [xs],
    [
      { month: "2024-02", value: 3 },
      { month: "2024-03", value: 10 },
    ],
  );
  c("lag", [xs, 2], [row(first, null), row(end, null), row("2024-03-02", 3)]);
  c("change", [xs], [row(first, null), row(end, -1), row("2024-03-02", 6)]);
  c("resample", [xs, 2], [xs[0], row(end, 10)]);
  c("resample", [[row(first, 1), row("2024-03-04", 3)], 2], [row(first, 1), row("2024-03-03", 3)]);
});
await suite("text", (c) => {
  c("clean", ["\n风  雨\t 太阳  "], "风 雨 太阳");
  c("tokens", ["L'été_42.明日"], ["l", "été", "42", "明日"]);
  c("ngrams", ["𠮷野家", 2], ["𠮷野", "野家"]);
  c("initials", ["𠮷野家, cotton field"], "𠮷CF");
  c("wordCount", ["潮汐 9 潮汐 Hi-hi"], { 潮汐: 2, 9: 1, hi: 2 });
});
await suite("csv", (c) => {
  const rows = [
    ["a", "x"],
    ["one, two", 'a"b'],
    ["c\nd", ""],
  ];
  const csv = 'a,x\n"one, two","a""b"\n"c\nd",';
  c("encode", [rows], csv);
  c("encode", [[[""]]], '""');
  c("decode", ['a,x\r\n"one, two","a""b"\r\n"c\nd",\r\n'], rows);
  c("decode", [""], []);
  c(
    "toObjects",
    [rows],
    [
      { a: "one, two", x: 'a"b' },
      { a: "c\nd", x: "" },
    ],
  );
  c(
    "fromObjects",
    [
      [{ a: "first" }, { a: "second", b: "2" }],
      ["b", "a"],
    ],
    [
      ["b", "a"],
      ["", "first"],
      ["2", "second"],
    ],
  );
  c(
    "roundTrip",
    [
      [
        ["x\ry", '"'],
        ["风", ""],
      ],
    ],
    [
      ["x\ry", '"'],
      ["风", ""],
    ],
  );
});
await suite("vectors", (c) => {
  c(
    "dot",
    [
      [1, -2, 4],
      [-1, 5, 1],
    ],
    -7,
  );
  c(
    "distance",
    [
      [-1, -1],
      [2, 3],
    ],
    5,
  );
  c(
    "cosine",
    [
      [0, 1],
      [0, -3],
    ],
    -1,
  );
  c("cosine", [[0], [0]], null);
  c(
    "centroid",
    [
      [
        [1, 4],
        [-2, 3],
        [7, 2],
      ],
    ],
    [2, 3],
  );
  c(
    "nearest",
    [
      [
        [2, 3],
        [0, 1],
        [2, 1],
      ],
      [1, 1],
    ],
    1,
  );
});
await suite("regression", (c) => {
  const x = [1, 2, 3],
    y = [4, 2, 0];
  c("covariance", [x, y], -4 / 3);
  c("correlation", [x, y], -1);
  c("correlation", [x, [2, 2, 2]], null);
  c("fit", [x, y], { slope: -2, intercept: 6 });
  c(
    "fit",
    [
      [1, 1],
      [1, 2],
    ],
    null,
  );
  c("predict", [{ slope: -2, intercept: 6 }, [4, 0]], [-2, 6]);
  c(
    "rmse",
    [
      [1, 2, 3],
      [1, 5, 7],
    ],
    Math.sqrt(25 / 3),
  );
});
await suite("metrics", (c) => {
  const pair = [
    [0, 1, 1, 1, 0, 0, 1],
    [0, 1, 0, 0, 1, 0, 1],
  ];
  c("confusion", pair, { tp: 2, fp: 1, tn: 2, fn: 2 });
  c("accuracy", pair, 4 / 7);
  c("precision", pair, 2 / 3);
  c("recall", pair, 1 / 2);
  c("f1", pair, 4 / 7);
  c("f1", [[0], [0]], null);
  c("f1", [[1], [0]], 0);
});
await suite("graph", (c) => {
  const edges = [
    ["a", "c"],
    ["a", "b"],
    ["c", "d"],
    ["b", "d"],
    ["a", "c"],
    ["x", "y"],
  ];
  c("nodes", [edges], ["a", "c", "b", "d", "x", "y"]);
  c("adjacency", [edges], { a: ["c", "b"], b: ["d"], c: ["d"], d: [], x: ["y"], y: [] });
  c("bfs", [edges, "a"], ["a", "c", "b", "d"]);
  c("shortest", [edges, "a", "d"], ["a", "c", "d"]);
  c("shortest", [edges, "d", "a"], []);
  c("hasCycle", [edges], false);
  c("hasCycle", [[...edges, ["y", "x"]]], true);
});
await suite("pipeline", (c) => {
  c("pipe", [(n: number) => n + 4, (n: number) => n * 2], 18, [5]);
  c("mapRows", [(n: number) => n + 1], [2, 4, 6], [[1, 3, 5]]);
  c("filterRows", [(n: number) => n > 3], [5], [[1, 3, 5]]);
  c("take", [0], [], [[1, 2]]);
  c("drop", [1], ["风", "雨"], [["晴", "风", "雨"]]);
});
await suite("weighted", (c) => {
  c(
    "total",
    [
      [2, 8, 1],
      [1, 2, 0],
    ],
    18,
  );
  c(
    "average",
    [
      [6, 3],
      [2, 1],
    ],
    5,
  );
  c("average", [[2], [0]], null);
  c(
    "spread",
    [
      [1, 5],
      [1, 3],
    ],
    3,
  );
  c("shares", [[0, 0]], [0, 0]);
  c(
    "center",
    [
      [
        [3, 0],
        [0, 6],
      ],
      [1, 2],
    ],
    [1, 4],
  );
  c("center", [[], []], null);
});
await suite("streak", (c) => {
  const xs = [0, 1, 1, 0, 1, 0, 0, 1, 1, 1];
  c(
    "ones",
    [xs],
    [
      [1, 3],
      [4, 5],
      [7, 10],
    ],
  );
  c("longest", [xs], 3);
  c("trailing", [[1, 1, 0]], 0);
  c("flips", [xs], [1, 3, 4, 5, 7]);
  c("bridge", [xs, 1], [0, 1, 1, 1, 1, 0, 0, 1, 1, 1]);
  c("bridge", [[0, 1, 0], 4], [0, 1, 0]);
});
await suite("noise", (c) => {
  c("rectify", [[-3, 1, 0, 2]], [3, 1, 0, 2]);
  c("rms", [[3, -4]], Math.sqrt(12.5));
  c("power", [[-3, 4]], 12.5);
  c("peaks", [[9, 1, 4, 1, 5, 5, 0, 2, 1]], [2, 7]);
  c("crossings", [[0, -3, 0, 2, 0, 2, 0, -1, 0]], 2);
  c("crossings", [[0, 0]], 0);
});
await suite("forecast", (c) => {
  c("last", [[6, 8], 3], [8, 8, 8]);
  c("season", [[5, 6, 7, 8], 3, 5], [6, 7, 8, 6, 7]);
  c("season", [[1, 2], 3, 4], []);
  c("trend", [[5, 1, 9], 3], [11, 13, 15]);
  c("trend", [[2], 2], [2, 2]);
  c(
    "errors",
    [
      [1, 2, 4],
      [4, 2, 1],
    ],
    [-3, 0, 3],
  );
  c(
    "mae",
    [
      [1, 2, 4],
      [4, 2, 1],
    ],
    2,
  );
});
await suite("probability", (c) => {
  c("normalize", [[0, 1, 3]], [0, 0.25, 0.75]);
  c("cdf", [[0, 2, 6]], [0, 0.25, 1]);
  c("entropy", [[2, 2, 0]], 1);
  c("entropy", [[0, 0]], null);
  c("gini", [[3, 1]], 0.375);
  c(
    "expect",
    [
      [0, 2, 4],
      [1, 0, 3],
    ],
    3,
  );
});
await suite("schema", (c) => {
  const xs = [
    { k: "a", v: null },
    { k: "b", v: 0 },
    { k: "a", v: 3, w: 2 },
    { k: "a", z: 5 },
  ];
  c("required", [xs, "v"], [0, 3]);
  c("finite", [xs, "v"], [0, 3]);
  c("duplicates", [xs, "k"], [2, 3]);
  c("unknown", [xs, ["k", "w"]], ["v", "z"]);
  c("validRows", [xs, [(r: any) => r.k === "a", (r: any) => r.v > 1]], [xs[2]]);
});
await suite("sampling", (c) => {
  const xs = [0, 1, 2, 3, 4, 5];
  c("every", [xs, 2], [0, 2, 4]);
  c("evenly", [xs, 3], [0, 3, 5]);
  c("evenly", [xs, 1], [0]);
  c("folds", [xs, 4], [[0, 4], [1, 5], [2], [3]]);
  c(
    "split",
    [xs, 4],
    [
      [0, 1, 2, 3],
      [4, 5],
    ],
  );
  c(
    "pairs",
    [[5, 3, 2]],
    [
      [5, 3],
      [5, 2],
      [3, 2],
    ],
  );
});
await suite("search", (c) => {
  const xs = [1, 2, 2, 2, 5, 6];
  c("lower", [xs, 2], 1);
  c("upper", [xs, 2], 4);
  c("upper", [xs, 7], 6);
  c("count", [xs, 2], 3);
  c("has", [xs, 3], false);
  c("between", [xs, 2, 6], [2, 2, 2, 5]);
});
await suite("matrix", (c) => {
  const a = [
    [2, 1, 3],
    [4, 2, 5],
  ];
  c("shape", [a], [2, 3]);
  c("rowSums", [a], [6, 11]);
  c("colSums", [a], [6, 3, 8]);
  c(
    "multiply",
    [
      a,
      [
        [1, 2],
        [0, 1],
        [2, 1],
      ],
    ],
    [
      [8, 8],
      [14, 15],
    ],
  );
  c("diagonal", [a], [2, 2]);
});
await suite("geography", (c) => {
  const pts = [
    [1, 1],
    [1, 5],
    [4, 5],
  ];
  c("bounds", [pts], [1, 1, 4, 5]);
  c("bounds", [[]], null);
  c("length", [pts], 7);
  c("area", [pts], 6);
  c(
    "translate",
    [pts, -2, 3],
    [
      [-1, 4],
      [-1, 8],
      [2, 8],
    ],
  );
  c(
    "inside",
    [
      [1, 5],
      [1, 1, 4, 5],
    ],
    true,
  );
});
await suite("ledger", (c) => {
  const xs = [
    { id: "a", delta: 3 },
    { id: "b", delta: -10 },
    { id: "a", delta: 2 },
    { id: "a", delta: 4 },
  ];
  c("balance", [xs, 2], 1);
  c("history", [xs, 2], [5, -5, -3, 1]);
  c("byId", [xs], { a: 9, b: -10 });
  c("overdraft", [xs, 2], [1, 2]);
  c("drawdown", [xs, 2], 10);
  c("drawdown", [[xs[1]], 1], 10);
});
await suite("audit", (c) => {
  const a = [
    { id: "a", value: 1 },
    { id: "b", value: 2 },
    { id: "c", value: 0 },
  ];
  const b = [{ id: "z", value: 4 }, a[2], { id: "b", value: 5 }, { id: "q", value: 8 }];
  c("added", [a, b], ["z", "q"]);
  c("removed", [a, b], ["a"]);
  c("changed", [a, b], [["b", 2, 5]]);
  c("same", [a, b], ["c"]);
  c("reconcile", [a, b], { added: 2, removed: 1, changed: 1, same: 1 });
});
if (through === size) {
  assert.equal(covered.size, 5 * size);
  let index: Record<string, Record<string, Function>> = {};
  try {
    index = await import(pathToFileURL(join(project, "src", "index.mjs")).href);
  } catch (err) {
    failures.push(String(err));
  }
  verify("总入口导出", () => {
    for (const id of covered) {
      const [name, fn] = id.split(".");
      assert.equal(typeof index[name]?.[fn], "function", id);
    }
  });
  verify("跨模块流水线", () => {
    const { csv, groups, rows, pipeline, stats } = index;
    const analyze = pipeline.pipe(
      csv.decode,
      csv.toObjects,
      pipeline.mapRows((r: { key: string; v: string }) => ({ ...r, v: Number(r.v) })),
      (rs: unknown[]) => rows.pick(rs, ["key", "v"]),
      (rs: unknown[]) => groups.sumBy(rs, "key", "v"),
      Object.values,
      stats.median,
    );
    compare(analyze("key,v\nA,6\nB,0\nA,4\nC,8"), 8);
  });
  for (const file of ["README.md", "PROGRESS.md", "test/integration.test.mjs"]) {
    verify(file, () =>
      assert.ok(
        existsSync(join(project, file)) && readFileSync(join(project, file), "utf8").trim().length > 0,
      ),
    );
  }
}
console.log(JSON.stringify({ through, functions: covered.size, passed, total, failures }, null, 2));
if (failures.length) process.exitCode = 1;

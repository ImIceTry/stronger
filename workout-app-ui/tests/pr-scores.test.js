// Regression test for public/js/app-pr-scores.js -- the client-side copy of
// records.py's set_scores/beats/fold (assist exercises: less is better;
// bodyweight sets: reps). Same cases as test_api.py's own section.
// Run: node tests/pr-scores.test.js
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const SRC = fs.readFileSync(path.join(__dirname, "..", "public", "js", "app-pr-scores.js"), "utf8");
const ctx = vm.createContext({ Math, Object, Array, JSON, Number });
vm.runInContext(SRC, ctx);
const plain = (x) => JSON.parse(JSON.stringify(x));

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test("a weighted set scores weight, 1RM and volume as before", () => {
  assert.deepStrictEqual(plain(ctx.prSetScores({ weight_kg: 60, reps: 8 }, false, null)),
    { kind: "weighted", weight: 60, "1rm": 76, volume: 480, reps: null });
  assert.strictEqual(ctx.prSetScores({ weight_kg: 40, weight_ratio: 0.5, reps: 10 }, false, null).weight, 20);
});

test("no weight (or 0) on a normal exercise: a bodyweight set, reps only", () => {
  assert.deepStrictEqual(plain(ctx.prSetScores({ weight_kg: 0, reps: 12 }, false, null)),
    { kind: "bodyweight", weight: null, "1rm": null, volume: null, reps: 12 });
  assert.strictEqual(ctx.prSetScores({ weight_kg: null, reps: 5 }, false, null).kind, "bodyweight");
  assert.strictEqual(ctx.prSetScores({ weight_kg: 0, reps: 0 }, false, null), null);
});

test("assist: less help scores higher; 1RM/volume only with a bodyweight", () => {
  const a = ctx.prSetScores({ weight_kg: 20, reps: 6 }, true, null);
  assert.deepStrictEqual(plain(a), { kind: "assist", weight: -20, reps: null, "1rm": null, volume: null });
  const b = ctx.prSetScores({ weight_kg: 20, reps: 6 }, true, 60);
  assert.strictEqual(b["1rm"], 48);
  assert.strictEqual(b.volume, 240);
  assert.strictEqual(ctx.prSetScores({ weight_kg: 70, reps: 6 }, true, 60)["1rm"], null); // more help than bodyweight
  assert.strictEqual(ctx.prSetScores({ weight_kg: null, reps: 6 }, true, null).weight, -0); // no help at all is the best
});

test("History walk: assist PRs go DOWN, bodyweight PRs go up in reps, lanes never mix", () => {
  const sessions = [ // newest first, like /history
    { sets: [{ weight_kg: 25, reps: 8 }] },
    { sets: [{ weight_kg: 20, reps: 6 }] },
    { sets: [{ weight_kg: 30, reps: 8 }, { weight_kg: 25, reps: 6 }] },
  ];
  const lanes = plain(ctx.prPriorBests(sessions, true));
  assert.deepStrictEqual(Object.keys(lanes), ["false|assist"]);
  assert.strictEqual(lanes["false|assist"].weight, -20);
  const more = ctx.prSetScores({ weight_kg: 22.5, reps: 8 }, true, null);
  const less = ctx.prSetScores({ weight_kg: 17.5, reps: 5 }, true, null);
  assert.strictEqual(ctx.prBeats(more, lanes["false|assist"]).weight, false);
  assert.strictEqual(ctx.prBeats(less, lanes["false|assist"]).weight, true);

  const knees = ctx.prPriorBests([{ sets: [{ weight_kg: 0, reps: 11 }] }, { sets: [{ weight_kg: 0, reps: 12 }] }], false);
  assert.strictEqual(ctx.prBeats(ctx.prSetScores({ weight_kg: 0, reps: 12 }, false, null), knees["false|bodyweight"]).reps, false);
  assert.strictEqual(ctx.prBeats(ctx.prSetScores({ weight_kg: 0, reps: 13 }, false, null), knees["false|bodyweight"]).reps, true);
  // a weighted push-up never competes with the bodyweight ones
  const mixed = plain(ctx.prPriorBests([{ sets: [{ weight_kg: 10, reps: 5 }, { weight_kg: 0, reps: 20 }] }], false));
  assert.deepStrictEqual(Object.keys(mixed).sort(), ["false|bodyweight", "false|weighted"]);
});

test("warm-up, failure and partner-assisted sets never count", () => {
  ["warmup", "failure", "assisted"].forEach((t) => assert.strictEqual(ctx.prCountsAsSet({ set_type: t }), false));
  assert.strictEqual(ctx.prCountsAsSet({ set_type: "normal" }), true);
  const lanes = ctx.prPriorBests([{ sets: [{ weight_kg: 100, reps: 5, set_type: "warmup" }] }], false);
  assert.deepStrictEqual(plain(lanes), {});
});

test("rounding matches Python's round(x, 1) exactly (records.py)", () => {
  assert.strictEqual(ctx.prRound1(26.25), 26.2);              // a true tie goes to the even neighbour
  assert.strictEqual(ctx.prRound1(26.75), 26.8);
  assert.strictEqual(ctx.prRound1(40.5 * (1 + 23 / 30)), 71.5); // 71.55 is really 71.5499... as a float
  assert.strictEqual(ctx.prRound1((92.5 - 3.25 * 0.3) * 2), 183.1);
});

let failed = 0;
for (const [name, fn] of tests) {
  try { fn(); console.log(`ok   ${name}`); } catch (e) { failed += 1; console.log(`FAIL ${name}\n     ${e.message}`); }
}
if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log(`all ${tests.length} passed`);

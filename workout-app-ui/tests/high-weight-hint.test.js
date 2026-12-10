// The high-weight warning's rule (public/js/app-high-weight-hint.js): more
// than 30% and at least 10 kg above the heaviest working set of last time on
// the same machine or of this workout so far. Runs the app's real functions.
// Run: node tests/high-weight-hint.test.js
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const src = fs.readFileSync(path.join(__dirname, "..", "public", "js", "app-high-weight-hint.js"), "utf8");
const ctx = vm.createContext({ Math });
vm.runInContext(src.slice(0, src.indexOf("// Called from checkForLogAnomaly")), ctx);
const baseline = (prev, earlier) => vm.runInContext(`highWeightBaseline(${JSON.stringify(prev)}, ${JSON.stringify(earlier)})`, ctx);
const high = (w, b) => vm.runInContext(`isHighWeight(${w}, ${b})`, ctx);

const set = (weight_kg, extra = {}) => ({ weight_kg, reps: 8, set_type: "normal", unilateral: false, ...extra });
const last = [set(58), set(53), set(48)];

assert.strictEqual(baseline(last, []), 58, "heaviest set of last time");
assert.strictEqual(high(80, 58), true, "80 typed for 50: asks");
assert.strictEqual(high(60, 58), false, "a normal step up: quiet");
assert.strictEqual(high(75, 58), false, "just under 30%: quiet");
assert.strictEqual(high(12, 6.25), false, "light cable weights: +92% but under 10 kg, quiet");
assert.strictEqual(high(80, null), false, "no history on this machine: quiet");

assert.strictEqual(baseline(last, [set(80)]), 80, "a heavy set already kept this workout raises the baseline");
assert.strictEqual(high(82, baseline(last, [set(80)])), false, "so the next heavy set doesn't ask again");

assert.strictEqual(baseline([set(100, { set_type: "warmup" }), set(100, { unilateral: true }), set(40)], []), 40,
  "warm-ups and one-sided sets don't set the baseline");
assert.strictEqual(baseline([set(0), set(null)], []), null, "bodyweight history: no baseline");

console.log("high-weight-hint: ok");

// The wiring: checkForHighWeight with the app around it stubbed. It must ask
// only with the switch on, compare with the selected machine's last session,
// and count earlier sets of this workout only from the same machine.
{
  const asked = [];
  const ctx2 = vm.createContext({ Math });
  vm.runInContext(src, ctx2);
  vm.runInContext(`
    var switchOn = true;
    function featureEnabled(id) { return id === "highWeightHint" ? switchOn : true; }
    var lastSession = null;
    function previousFor() { return lastSession; }
    var activeWorkout = { sets: [] };
  `, ctx2);
  ctx2.showHighWeightHint = (name, set, baseline) => asked.push([name, set.weight_kg, baseline]);
  const logAndCheck = (weight, variant = null) => vm.runInContext(`(() => {
    const s = { exercise_name: "Curl", weight_kg: ${weight}, reps: 8, set_type: "normal", unilateral: false, variant: ${JSON.stringify(variant)} };
    activeWorkout.sets.push(s);
    return checkForHighWeight("Curl", s);
  })()`, ctx2);

  vm.runInContext(`lastSession = { sets: [{ weight_kg: 58, set_type: "normal" }, { weight_kg: 53, set_type: "normal" }] }`, ctx2);
  assert.strictEqual(logAndCheck(80), true, "80 after a 58 session asks");
  assert.deepStrictEqual(asked.pop(), ["Curl", 80, 58]);
  assert.strictEqual(logAndCheck(82), false, "the kept 80 now counts as baseline");

  vm.runInContext(`activeWorkout.sets = []`, ctx2);
  assert.strictEqual(logAndCheck(80, "Other stack"), true, "an 80 kept on another machine ...");
  asked.pop();
  vm.runInContext(`activeWorkout.sets = activeWorkout.sets.filter((s) => s.variant === "Other stack")`, ctx2);
  assert.strictEqual(logAndCheck(80), true, "... doesn't raise the baseline for this one");
  asked.pop();

  vm.runInContext(`activeWorkout.sets = []; switchOn = false`, ctx2);
  assert.strictEqual(logAndCheck(80), false, "switch off: never asks");
  vm.runInContext(`switchOn = true; lastSession = null`, ctx2);
  assert.strictEqual(logAndCheck(80), false, "no last session on this machine: never asks");
  assert.deepStrictEqual(asked, []);
  console.log("high-weight-hint wiring: ok");
}

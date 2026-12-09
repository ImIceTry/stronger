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

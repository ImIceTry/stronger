// A set above the backend's caps (validation.py: MAX_WEIGHT_KG 500, MAX_REPS
// 200) is refused at log time: the server refuses the whole workout for it,
// which then never leaves the offline queue. Also checks the label of a set
// logged without weight. Runs against the app's real functions.
// Run: node tests/set-limits.test.js
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const js = (f) => fs.readFileSync(path.join(__dirname, "..", "public", "js", f), "utf8");
const grab = (src, start, end) => {
  const i = src.indexOf(start);
  assert.ok(i >= 0, `${start} not found`);
  return src.slice(i, src.indexOf(end, i));
};

const ctx = vm.createContext({});
vm.runInContext(grab(js("app.js"), "const SET_WEIGHT_MAX_KG", "// opts.quiet"), ctx);
vm.runInContext(grab(js("app-render.js"), "function formatSetValue", "// The rest divider"), ctx);
const over = (fields) => vm.runInContext(`setOverServerLimits(${JSON.stringify(fields)})`, ctx);
const label = (unitType, set) => vm.runInContext(`formatSetValue(${JSON.stringify(unitType)}, ${JSON.stringify(set)})`, ctx);

// the server's caps agree with the client's
const py = fs.readFileSync(path.join(__dirname, "..", "..", "workout-app", "validation.py"), "utf8");
assert.strictEqual(Number(py.match(/MAX_WEIGHT_KG = (\d+)/)[1]), vm.runInContext("SET_WEIGHT_MAX_KG", ctx));
assert.strictEqual(Number(py.match(/MAX_REPS = (\d+)/)[1]), vm.runInContext("SET_REPS_MAX", ctx));

assert.strictEqual(over({ weight_kg: 500, reps: 200 }), null, "the caps themselves are allowed");
assert.strictEqual(over({ weight_kg: null, reps: null }), null);
assert.ok(over({ weight_kg: 1000, reps: 10 }), "a four-digit weight typo is refused");
assert.ok(over({ weight_kg: 60, reps: 1000 }), "a four-digit rep typo is refused");

assert.strictEqual(label("weight_reps", { weight_kg: null, reps: 10 }), "10 reps", "no weight: just the reps");
assert.strictEqual(label("weight_reps", { weight_kg: 60, reps: 10 }), "60kg &times; 10");
assert.strictEqual(label("weight_reps", { weight_kg: 0, reps: 10 }), "0kg &times; 10", "a logged 0 kg stays visible");
assert.strictEqual(label("weight_reps", { weight_kg: 25, reps: null }), "25kg &times; -");

console.log("set-limits: ok");

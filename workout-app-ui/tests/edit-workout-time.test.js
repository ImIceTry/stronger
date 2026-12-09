// Converting between the stored start time and the datetime-local input
// (public/js/app-edit-workout-time.js). An untouched dialog must hand back the
// exact stored value, seconds included, so saving it moves nothing.
// Run: node tests/edit-workout-time.test.js
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const src = fs.readFileSync(path.join(__dirname, "..", "public", "js", "app-edit-workout-time.js"), "utf8");
const ctx = vm.createContext({});
vm.runInContext(src.slice(src.indexOf("function workoutTimeToInput"), src.indexOf("function openEditWorkoutTimeModal")), ctx);
const toInput = (v) => vm.runInContext(`workoutTimeToInput(${JSON.stringify(v)})`, ctx);
const fromInput = (v, prev) => vm.runInContext(`inputToWorkoutTime(${JSON.stringify(v)}, ${JSON.stringify(prev)})`, ctx);

assert.strictEqual(toInput("2026-12-09 18:24:09"), "2026-12-09T18:24");
assert.strictEqual(fromInput("2026-12-09T18:24", "2026-12-09 18:24:09"), "2026-12-09 18:24:09", "untouched: the stored seconds stay");
assert.strictEqual(fromInput("2026-12-07T17:30", "2026-12-09 18:24:09"), "2026-12-07 17:30:00", "changed: a full minute");
assert.strictEqual(fromInput("", "2026-12-09 18:24:09"), null, "cleared input: nothing to save");
assert.strictEqual(fromInput("2026-12-07", null), null, "a date without a time is not enough");

console.log("edit-workout-time: ok");

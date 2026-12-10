// Records per machine (public/js/app-records-per-machine.js) with the real
// prPriorBests (app-pr-scores.js): with the switch off everything reads the
// old all-machines values; on, each machine is its own lane.
// Run: node workout-app-ui/tests/records-per-machine.test.js
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const JS = (f) => fs.readFileSync(path.join(__dirname, "..", "public", "js", f), "utf8");
const ctx = vm.createContext({ Math, Number, Object });
vm.runInContext(`var switchOn = false; function featureEnabled(id) { return id === "recordsPerMachine" ? switchOn : true; }
  var activeWorkout = null; function escapeHtml(s) { return String(s); }`, ctx);
vm.runInContext(JS("app-pr-scores.js"), ctx);
vm.runInContext(JS("app-records-per-machine.js"), ctx);
const run = (code) => vm.runInContext(code, ctx);
const plain = (x) => JSON.parse(JSON.stringify(x));
const on = (v) => run(`switchOn = ${v}`);

// lanes for the live PR toast / Finish count
const sessions = [{ sets: [{ weight_kg: 80, reps: 8, variant: "Heavy", set_type: "normal" }, { weight_kg: 25, reps: 8, variant: "Light", set_type: "normal" }] }];
run(`var S = ${JSON.stringify(sessions)}`);
on(false);
assert.deepStrictEqual(Object.keys(plain(run("prPriorBests(S, false)"))), ["false|weighted"], "off: one lane for all machines");
on(true);
const lanes = plain(run("prPriorBests(S, false)"));
assert.deepStrictEqual(Object.keys(lanes).sort(), ["false|weighted|Heavy", "false|weighted|Light"], "on: one lane per machine");
assert.strictEqual(lanes["false|weighted|Light"].weight, 25);
assert.strictEqual(run(`prLaneMachineSuffix({ variant: null })`), "|", "no machine is its own lane");

// History trophies, PR count, muscle map
const set = { is_pr: false, is_pr_weight: false, is_pr_1rm: false, is_pr_volume: false, is_pr_reps: false, machine_pr: { weight: true, "1rm": true, volume: false, reps: false } };
on(false);
assert.strictEqual(plain(run(`setPrFlags(${JSON.stringify(set)})`)).is_pr_weight, false, "off: the old flags");
on(true);
const f = plain(run(`setPrFlags(${JSON.stringify(set)})`));
assert.deepStrictEqual([f.is_pr_weight, f.is_pr_1rm, f.is_pr], [true, true, true], "on: the machine lane's flags");
assert.strictEqual(plain(run(`setPrFlags(${JSON.stringify({ ...set, duration_sec: 30 })})`)).is_pr_weight, false, "timed sets keep their own flags");
assert.strictEqual(run(`workoutPrCountShown({ pr_count: 2, pr_count_by_machine: 5 })`), 5);
assert.strictEqual(run(`workoutPrCountShown({ pr_count: 2 })`), 2, "an older server without the field: the old count");
on(false);
assert.strictEqual(run(`workoutPrCountShown({ pr_count: 2, pr_count_by_machine: 5 })`), 2);
on(true);
const muscles = plain(run(`muscleScoresShown({ lats: { score: 1, progress_pct_delta: -31, strength: 0.7, by_machine: { progress_pct_delta: 4, strength: 0.9, intensity: 0.8, progress: 0.54 } },
  calves: { score: 0, progress_pct_delta: null, by_machine: null }, old: { score: 1, progress_pct_delta: 3 } })`));
assert.deepStrictEqual([muscles.lats.progress_pct_delta, muscles.lats.strength, muscles.lats.score], [4, 0.9, 1], "progress per machine, staleness unchanged");
assert.strictEqual(muscles.calves.progress_pct_delta, null);
assert.strictEqual(muscles.old.progress_pct_delta, 3, "an older server without by_machine: unchanged");

// Records/Charts machine choice
const rec = { max_weight: { value: 82.5 }, weight_is_assist: false, by_machine: {
  Heavy: { max_weight: { value: 82.5 }, last_used: "2026-12-07 18:00:00" }, Light: { max_weight: { value: 27.5 }, last_used: "2026-11-29 18:00:00" } } };
run(`var R = ${JSON.stringify(rec)}`);
let v = plain(run(`recordsMachineView("Pulldown", R)`));
assert.deepStrictEqual([v.machine, v.records.max_weight.value], ["Heavy", 82.5], "first pick: the machine used last");
assert.ok(v.chipsHtml.includes('data-records-machine="Light"'));
run(`recordsMachineChoice = {}; activeWorkout = { exercises: ["Pulldown"], variantByExercise: { Pulldown: "Light" } }`);
v = plain(run(`recordsMachineView("Pulldown", R)`));
assert.strictEqual(v.machine, "Light", "in a workout: the machine selected there");
run(`recordsMachineChoice = {}; activeWorkout = null`);
on(false);
v = plain(run(`recordsMachineView("Pulldown", R)`));
assert.deepStrictEqual([v.machine, v.records.max_weight.value, v.chipsHtml], [null, 82.5, ""], "off: all machines, no chips");
on(true);
v = plain(run(`recordsMachineView("Pulldown", { max_weight: { value: 1 }, by_machine: { "": { last_used: "x" } } })`));
assert.deepStrictEqual([v.machine, v.chipsHtml], [null, ""], "one machine only: no chips");
const filtered = plain(run(`sessionsOnMachine([{ sets: [{ variant: "Heavy" }, { variant: null }] }, { sets: [{ variant: "Heavy" }] }], "")`));
assert.deepStrictEqual(filtered, [{ sets: [{ variant: null }] }], "charts keep only that machine's sets and sessions");

console.log("records-per-machine: ok");

// Two fixes in public/js/app.js and app-finish.js, run with their real code:
// - the template builder's mode is saved with the active workout, so a reload
//   brings back a template being built, not a running workout;
// - Finish's "Complete them" logs quietly, and a set over the server's caps is
//   not logged: completeOpenSet reports it and keeps the typed value.
// Run: node workout-app-ui/tests/workout-restore.test.js
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const JS = (f) => fs.readFileSync(path.join(__dirname, "..", "public", "js", f), "utf8");

// The whole top-level function `name` from src, found by its own braces.
function fn(src, name) {
  const start = src.search(new RegExp(`^(async )?function ${name}\\(`, "m"));
  assert.ok(start >= 0, `${name} not found`);
  let i = src.indexOf(") {\n", start) + 2;
  let depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === "{") depth++;
    if (src[i] === "}" && --depth === 0) return src.slice(start, i + 1);
  }
  throw new Error(`${name}: no closing brace`);
}
const app = JS("app.js");
const consts = app.slice(app.indexOf("const SET_WEIGHT_MAX_KG"), app.indexOf("function setOverServerLimits"));

// --- template builder survives a reload ---
{
  const storage = new Map();
  const placeholder = { placeholder: "Workout name" };
  const ctx = vm.createContext({
    JSON, Array,
    localStorage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v), removeItem: (k) => storage.delete(k) },
    document: { getElementById: () => placeholder },
  });
  vm.runInContext(`var ACTIVE_WORKOUT_KEY = "activeWorkout", activeWorkout = null, editingWorkoutId = null, buildingTemplateMode = false;
    ${fn(app, "persistActiveWorkout")}\n${fn(app, "restoreActiveWorkout")}`, ctx);
  vm.runInContext(`activeWorkout = { name: "Legs", exercises: ["Squat"], sets: [] }; buildingTemplateMode = true; persistActiveWorkout();
    activeWorkout = null; buildingTemplateMode = false;`, ctx);
  assert.strictEqual(vm.runInContext("restoreActiveWorkout()", ctx), true);
  assert.strictEqual(vm.runInContext("buildingTemplateMode", ctx), true, "still building the template after a reload");
  assert.strictEqual(placeholder.placeholder, "Template name");

  storage.set("activeWorkout", JSON.stringify({ activeWorkout: { name: "Push", exercises: [], sets: [] }, editingWorkoutId: null }));
  vm.runInContext("buildingTemplateMode = true", ctx);
  vm.runInContext("restoreActiveWorkout()", ctx);
  assert.strictEqual(vm.runInContext("buildingTemplateMode", ctx), false, "a workout saved before this change restores as a workout");
}

// --- Complete them: quiet, and a set over the caps is refused and kept ---
{
  const alerts = [];
  const ctx = vm.createContext({ alert: (m) => alerts.push(m), parseFloat, parseInt });
  vm.runInContext(`${consts}\n${fn(app, "setOverServerLimits")}\n${fn(app, "logSet")}\n${fn(JS("app-finish.js"), "completeOpenSet")}`, ctx);
  // logSet's body past the cap check needs the whole app; only the refusal is run here
  vm.runInContext(`var unitTypeCache = {}, pendingInputByExercise = { Press: { 0: { weight: "1000", reps: "8" } } };
    function previousFor() { return null; } function previousForSetIndex() { return null; } function historicalIndexFor(n, i) { return i; }`, ctx);
  assert.strictEqual(vm.runInContext(`logSet("Press", 0, { weight_kg: 1000, reps: 8 }, { quiet: true })`, ctx), false);
  assert.deepStrictEqual(alerts, [], "quiet: no alert of its own");
  assert.strictEqual(vm.runInContext(`completeOpenSet("Press", 0)`, ctx), false, "completeOpenSet reports the refused set");
  assert.strictEqual(vm.runInContext(`pendingInputByExercise.Press[0].weight`, ctx), "1000", "and keeps what was typed, to fix it");
  assert.strictEqual(vm.runInContext(`logSet("Press", 0, { weight_kg: 1000, reps: 8 })`, ctx), false);
  assert.strictEqual(alerts.length, 1, "a normal log of the same set does alert");
}

// Finish stops when a set was refused (the check sits right after "complete")
assert.ok(/const refused = unfinished\.filter\(\(u\) => !completeOpenSet\([^)]*\)\);\s*if \(refused\.length > 0\) \{[\s\S]{0,400}?return;/.test(JS("app-finish.js")),
  "finishOrSaveWorkout must stop when completeOpenSet refused a set");

console.log("workout-restore: ok");

// When renaming an exercise is refused (public/js/app-exercise-rename.js):
// anything still waiting to upload under the old name would recreate it.
// Runs the real renameExerciseBlockedReason with the queue/outbox stubbed.
// Run: node workout-app-ui/tests/exercise-rename.test.js
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const src = fs.readFileSync(path.join(__dirname, "..", "public", "js", "app-exercise-rename.js"), "utf8");
const start = src.indexOf("async function renameExerciseBlockedReason");
const body = src.slice(start, src.indexOf("\n}\n", start) + 3);

async function reason({ workout = null, queued = 0, outbox = 0, noOutbox = false } = {}) {
  const ctx = vm.createContext({ Promise });
  vm.runInContext(`var activeWorkout = ${JSON.stringify(workout)};
    var Queue = { count: async () => ${queued} };
    ${noOutbox ? "" : `var Outbox = { pendingCount: async () => ${outbox} };`}
    ${body}`, ctx);
  return vm.runInContext(`renameExerciseBlockedReason("Curl")`, ctx);
}

(async () => {
  assert.strictEqual(await reason(), null, "nothing waiting: allowed");
  assert.match(await reason({ workout: { exercises: ["Curl"], sets: [] } }), /running workout/);
  assert.strictEqual(await reason({ workout: { exercises: ["Row"], sets: [] } }), null, "another exercise in the workout: allowed");
  assert.match(await reason({ queued: 1 }), /finished workout/);
  assert.match(await reason({ outbox: 2 }), /settings change/, "a waiting setting change blocks");
  assert.strictEqual(await reason({ noOutbox: true }), null, "a build without the outbox still works");
  console.log("exercise-rename: ok");
})().catch((e) => { console.error(e); process.exit(1); });

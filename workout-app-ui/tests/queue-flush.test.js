// Queue.flush (public/js/queue.js): a workout the server refused as invalid
// (400/422) stays queued but no longer holds back the ones behind it; offline,
// 5xx and auth/rate answers still stop the run. Runs the real queue.js against
// a small in-memory IndexedDB.
// Run: node workout-app-ui/tests/queue-flush.test.js
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const JS = (f) => fs.readFileSync(path.join(__dirname, "..", "public", "js", f), "utf8");

// The skip reads the status from syncWorkout's error message; if that wording
// changes, this has to fail rather than the skip silently stopping to work.
assert.ok(JS("app-api.js").includes("throw new Error(`sync -> ${res.status}`)"), "syncWorkout's error text changed: update queue.js");

function fakeIndexedDB() {
  const stores = {};
  const later = (fn) => setImmediate(fn);
  return {
    open() {
      const req = {};
      later(() => {
        const db = {
          objectStoreNames: { contains: (n) => n in stores },
          createObjectStore: (n) => { stores[n] = { rows: new Map(), next: 1 }; },
          transaction: (n) => {
            const st = stores[n];
            const tx = {};
            const op = (fn) => { const r = {}; later(() => { r.result = fn(); if (r.onsuccess) r.onsuccess(); later(() => tx.oncomplete && tx.oncomplete()); }); return r; };
            tx.objectStore = () => ({
              add: (v) => op(() => { const id = st.next++; st.rows.set(id, { ...v, id }); return id; }),
              put: (v) => op(() => { st.rows.set(v.id, v); return v.id; }),
              getAll: () => op(() => [...st.rows.values()]),
              get: (k) => op(() => st.rows.get(k)),
              delete: (k) => op(() => { st.rows.delete(k); }),
            });
            return tx;
          },
        };
        req.result = db;
        if (req.onupgradeneeded) req.onupgradeneeded();
        if (req.onsuccess) req.onsuccess();
      });
      return req;
    },
  };
}

async function run(queued, answers) {
  const ctx = vm.createContext({ indexedDB: fakeIndexedDB(), setImmediate, Promise, Error, String });
  vm.runInContext(JS("queue.js") + "\nthis.Queue = Queue;", ctx);
  for (const name of queued) await ctx.Queue.enqueue({ name });
  const sent = [];
  const synced = await ctx.Queue.flush(async (payload) => {
    sent.push(payload.name);
    const a = answers[payload.name];
    if (a) throw new Error(a);
    return { id: 1 };
  });
  const left = (await ctx.Queue.getAll()).map((i) => i.payload.name);
  return { synced, sent, left };
}

(async () => {
  let r = await run(["bad", "good"], { bad: "sync -> 400" });
  assert.deepStrictEqual([r.synced, r.sent, r.left], [1, ["bad", "good"], ["bad"]], "a 400 is kept, the workout behind it uploads");

  r = await run(["bad", "good"], { bad: "sync -> 422" });
  assert.deepStrictEqual(r.left, ["bad"], "422 counts as refused too");

  for (const stop of ["sync -> 500", "sync -> 401", "sync -> 403", "sync -> 429", "Failed to fetch"]) {
    r = await run(["first", "second"], { first: stop });
    assert.deepStrictEqual([r.synced, r.sent, r.left], [0, ["first"], ["first", "second"]], `"${stop}" stops the run, nothing lost`);
  }

  r = await run(["a", "b"], {});
  assert.deepStrictEqual([r.synced, r.left], [2, []], "all good: all uploaded");

  console.log("queue-flush: ok");
})().catch((e) => { console.error(e); process.exit(1); });

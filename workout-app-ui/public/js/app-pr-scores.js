// ---------- what a set competes on (2026-12-04) ----------
// Client-side copy of records.py's set_scores / beats / fold, so the live
// "New PR" toast and the Finish screen's PR count can never disagree with the
// History tab's trophies or the Records tab for the same set:
// - "weighted": real load -- weight, est. 1RM, volume (as always).
// - "bodyweight": no weight (or 0) on a normal exercise (push-ups, knee
//   push-ups, a reps-only exercise) -- only the rep count can be a record.
// - "assist": the exercise's weight is help (its "weight is assistance"
//   setting), so LESS is better; est. 1RM and volume use bodyweight minus the
//   assistance, and only when a bodyweight is known.
// Each kind is its own lane, split by laterality as before.

const PR_SCORE_KEYS = ["weight", "1rm", "volume", "reps"];

// Python's round(x, 1), exactly: toFixed rounds the float's exact binary
// value like Python does; only a true tie differs -- Python goes to the even
// neighbour (26.25 -> 26.2), toFixed up (26.3). A float is exactly halfway
// between two tenths only when it is an odd multiple of 0.25 (x * 4 is exact).
function prRound1(x) {
  const q = x * 4;
  if (Number.isInteger(q) && q % 2 !== 0) {
    const f = Math.floor(x * 10);
    return (f % 2 === 0 ? f : f + 1) / 10;
  }
  return Number(x.toFixed(1));
}

function prEstimated1rm(weight, reps) {
  if (weight == null || reps == null || reps <= 0) return null;
  return prRound1(weight * (1 + reps / 30));
}

function prSetScores(s, weightIsAssist, bodyweightKg) {
  if (s.reps == null || s.reps <= 0) return null;
  const eff = s.weight_kg == null ? null : s.weight_kg * (s.weight_ratio ?? 1);
  if (weightIsAssist) {
    const assist = eff || 0;
    let load = bodyweightKg ? bodyweightKg - assist : null;
    if (load != null && load <= 0) load = null;
    return {
      kind: "assist", weight: -assist, reps: null,
      "1rm": load ? prEstimated1rm(load, s.reps) : null,
      volume: load ? prRound1(load * s.reps) : null,
    };
  }
  if (!eff) return { kind: "bodyweight", weight: null, "1rm": null, volume: null, reps: s.reps };
  return { kind: "weighted", weight: eff, "1rm": prEstimated1rm(eff, s.reps), volume: eff * s.reps, reps: null };
}

function prBeats(sc, best) {
  const hit = {};
  PR_SCORE_KEYS.forEach((k) => { hit[k] = sc[k] != null && (best[k] == null || sc[k] > best[k]); });
  return hit;
}

function prFold(sc, best) {
  PR_SCORE_KEYS.forEach((k) => { if (sc[k] != null && (best[k] == null || sc[k] > best[k])) best[k] = sc[k]; });
}

function prCountsAsSet(s) {
  return !["failure", "warmup", "assisted"].includes(s.set_type);
}

// sessions newest-first (exercise_history's order) -> { "<unilateral>|<kind>": best }
function prPriorBests(sessions, weightIsAssist) {
  const lanes = {};
  sessions.slice().reverse().forEach((session) => {
    (session.sets || []).forEach((s) => {
      if (!prCountsAsSet(s)) return;
      const sc = prSetScores(s, weightIsAssist, session.bodyweight_kg);
      if (!sc) return;
      const key = `${!!s.unilateral}|${sc.kind}${typeof prLaneMachineSuffix === "function" ? prLaneMachineSuffix(s) : ""}`;
      prFold(sc, lanes[key] || (lanes[key] = {}));
    });
  });
  return lanes;
}

// Records per machine (switch recordsPerMachine, off by default; needs the
// machine/variant switch). The PREVIOUS column already follows the machine
// selected for an exercise; records, PR trophies, the PR count and the muscle
// map's progress mixed every machine on one scale, so two stacks that read 25
// and 80 for the same pull made one of them never set a record and read a
// change of station as a 30 % drop. With the switch on, every machine
// (variant; no machine is its own one) is its own lane.
//
// The server always sends both (records.py, muscle_scores.py: by_machine,
// machine_pr, pr_count_by_machine), so nothing here needs another request
// or another offline copy; with the switch off every caller gets the old values.

function recordsPerMachineOn() {
  return featureEnabled("recordsPerMachine");
}

// Appended to a PR lane key ("<unilateral>|<kind>") by the live PR toast, the
// Finish count and prPriorBests, mirroring flag_session_prs' machine lanes.
function prLaneMachineSuffix(s) {
  return recordsPerMachineOn() ? `|${(s && s.variant) || ""}` : "";
}

// A History set's PR flags, as {is_pr_1rm, is_pr_weight, is_pr_volume, is_pr_reps, is_pr}.
function setPrFlags(s) {
  if (!recordsPerMachineOn() || !s.machine_pr || s.duration_sec != null) return s;
  const m = s.machine_pr;
  return { is_pr_1rm: m["1rm"], is_pr_weight: m.weight, is_pr_volume: m.volume, is_pr_reps: m.reps, is_pr: m["1rm"] || m.weight || m.volume || m.reps };
}

function workoutPrCountShown(w) {
  return recordsPerMachineOn() && w && w.pr_count_by_machine != null ? w.pr_count_by_machine : (w && w.pr_count) || 0;
}

// /api/muscle-scores' muscles with strength/intensity/progress taken from the per-machine lanes.
function muscleScoresShown(muscles) {
  if (!recordsPerMachineOn() || !muscles) return muscles;
  const out = {};
  Object.entries(muscles).forEach(([name, d]) => {
    if (!d || d.by_machine === undefined) { out[name] = d; return; }
    const m = d.by_machine || { strength: null, intensity: null, progress: null, progress_pct_delta: null };
    out[name] = { ...d, strength: m.strength, intensity: m.intensity, progress: m.progress, progress_pct_delta: m.progress_pct_delta };
  });
  return out;
}

// Records and Charts tab: which machine's records to show. Chips appear only
// with two or more machines; the first pick is the machine selected in the
// running workout, else the one used last. Kept per exercise for the session.
let recordsMachineChoice = {};

function recordsMachineView(name, r) {
  const machines = recordsPerMachineOn() && r && r.by_machine ? Object.keys(r.by_machine) : [];
  if (machines.length < 2) return { records: r, machine: null, chipsHtml: "" };
  let m = recordsMachineChoice[name];
  if (m == null || !(m in r.by_machine)) {
    const inWorkout = activeWorkout && activeWorkout.exercises.includes(name)
      ? ((activeWorkout.variantByExercise || {})[name] || "") : null;
    m = inWorkout != null && inWorkout in r.by_machine
      ? inWorkout
      : machines.reduce((a, b) => (r.by_machine[a].last_used >= r.by_machine[b].last_used ? a : b));
    recordsMachineChoice[name] = m;
  }
  const chips = machines.sort().map((v) =>
    `<button type="button" class="machine-variant-tag${v === m ? " selected" : ""}" data-records-machine="${escapeHtml(v)}">${escapeHtml(v || "No machine")}</button>`).join("");
  return {
    records: { ...r.by_machine[m], weight_is_assist: r.weight_is_assist },
    machine: m,
    chipsHtml: `<div class="machine-variant-chips" aria-label="Machine">${chips}</div>`,
  };
}

function wireRecordsMachineChips(panel, name, reload) {
  panel.querySelectorAll("[data-records-machine]").forEach((btn) => {
    btn.addEventListener("click", () => {
      recordsMachineChoice[name] = btn.dataset.recordsMachine;
      reload(name);
    });
  });
}

function sessionsOnMachine(sessions, machine) {
  if (machine == null) return sessions;
  return sessions
    .map((session) => ({ ...session, sets: session.sets.filter((s) => (s.variant || "") === machine) }))
    .filter((session) => session.sets.length);
}

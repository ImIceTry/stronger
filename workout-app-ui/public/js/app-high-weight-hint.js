// High-weight warning (switch highWeightHint, off by default; needs the
// low-weight warning's switch). The low-weight hint catches 5 typed for 50;
// this catches 80 typed for 50, which otherwise becomes the all-time record
// and est. 1RM, and the goal line and weight hint build on it from then on.
// Compared with the selected machine's last session (previousFor), so another
// machine's scale never counts as a jump, and with the sets already kept in
// this workout, so a confirmed heavy day asks once, not on every set.

const HIGH_WEIGHT_FACTOR = 1.3; // more than 30% above the baseline ...
const HIGH_WEIGHT_MIN_JUMP_KG = 10; // ... and at least this many kg, so light cable weights don't trip it

// Heaviest working weight among the given sets, or null. One-sided, warm-up,
// assisted and (old) failure sets don't count, as in the low-weight check.
function highWeightBaseline(previousSets, earlierSetsThisWorkout) {
  const weights = [...(previousSets || []), ...(earlierSetsThisWorkout || [])]
    .filter((s) => s && !s.unilateral && s.weight_kg != null && !["warmup", "failure", "assisted"].includes(s.set_type))
    .map((s) => s.weight_kg);
  const best = weights.length ? Math.max(...weights) : null;
  return best != null && best > 0 ? best : null;
}

function isHighWeight(weight, baseline) {
  if (weight == null || baseline == null) return false;
  return weight > baseline * HIGH_WEIGHT_FACTOR && weight - baseline >= HIGH_WEIGHT_MIN_JUMP_KG;
}

// Called from checkForLogAnomaly for a plain bilateral set. True when it asked.
function checkForHighWeight(exerciseName, set) {
  if (!featureEnabled("highWeightHint")) return false;
  const prev = previousFor(exerciseName);
  const machine = set.variant || "";
  const earlier = activeWorkout
    ? activeWorkout.sets.filter((s) => s !== set && s.exercise_name === exerciseName && (s.variant || "") === machine)
    : [];
  const baseline = highWeightBaseline(prev && prev.sets, earlier);
  if (!isHighWeight(set.weight_kg, baseline)) return false;
  showHighWeightHint(exerciseName, set, baseline);
  return true;
}

function showHighWeightHint(exerciseName, set, baseline) {
  openModal(`
    <h3>${escapeHtml(exerciseName)}: ${set.weight_kg}kg is a big jump</h3>
    <p class="modal-hint">Your heaviest set last time was ${Math.round(baseline * 100) / 100}kg. A typo here becomes your record, so check it now:</p>
    <div class="exercise-row" data-action="fix">Typo &mdash; fix the weight</div>
    <div class="exercise-row" data-action="machine">Different machine/variant</div>
    <div class="exercise-row" data-action="keep">Keep it &mdash; real number</div>
  `);
  modalContent.classList.add("size-comfortable");
  // The next panel opens only after the modal's own back-navigation has
  // landed; opened earlier, that popstate would close the new panel again.
  const thenOpen = (open) => {
    window.addEventListener("popstate", () => setTimeout(open, 0), { once: true });
    closeTopNavLayer();
  };
  modalContent.querySelector('[data-action="fix"]').addEventListener("click", () => {
    thenOpen(() => editConfirmedSetField(exerciseName, set.set_order, "weight"));
  });
  modalContent.querySelector('[data-action="machine"]').addEventListener("click", () => {
    thenOpen(() => openMachineVariantModal(exerciseName));
  });
  modalContent.querySelector('[data-action="keep"]').addEventListener("click", () => closeTopNavLayer());
}

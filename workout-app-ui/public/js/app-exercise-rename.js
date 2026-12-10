// Rename an exercise, or merge it into another (switch exerciseRename, off by
// default). Exercise detail -> "..." -> "Rename or merge". A free name just
// renames; a taken one asks before merging the whole history into it (see
// workout-app/exercise_rename.py for what moves and whose settings win).
//
// Online only, and refused while the exercise is in the running workout, a
// finished workout still waits in the queue, or a setting change waits in the
// outbox: those carry the old name and would bring the old exercise back when
// they upload.

function exerciseRenameMenuRow() {
  if (!featureEnabled("exerciseRename")) return "";
  return `<div class="side-panel-row" data-action="rename-exercise"><svg class="side-panel-row-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">${EXERCISE_MENU_ICONS.note}</svg><span class="side-panel-row-label">Rename or merge</span></div>`;
}

function wireExerciseRenameMenuRow(name) {
  const row = sidePanel.querySelector('[data-action="rename-exercise"]');
  if (!row) return;
  row.addEventListener("click", () => {
    closeSidePanel();
    openRenameExerciseModal(name);
  });
}

async function renameExerciseBlockedReason(name) {
  if (activeWorkout && (activeWorkout.exercises.includes(name) || activeWorkout.sets.some((s) => s.exercise_name === name))) {
    return "This exercise is in the running workout. Finish or cancel it first.";
  }
  const queued = await Queue.count().catch(() => 0);
  if (queued > 0) return "A finished workout is still waiting to upload. Try again once it has.";
  // Setting changes saved for later (sticky note, rest default, machine
  // ratios ...) carry the old name too, and the server creates a missing
  // exercise when one arrives. Any waiting one blocks: the outbox can't say
  // cheaply which exercise an entry is for, and it empties on the next signal.
  const settings = typeof Outbox !== "undefined" ? await Outbox.pendingCount().catch(() => 0) : 0;
  if (settings > 0) return "A settings change is still waiting to upload. Try again once it has.";
  return null;
}

async function postExerciseRename(name, newName, merge) {
  const res = await apiFetch(`/api/exercises/${encodeURIComponent(name)}/rename`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ new_name: newName, merge }),
  });
  let body = {};
  try { body = await res.json(); } catch (_e) { /* non-JSON error page */ }
  return { status: res.status, body };
}

async function openRenameExerciseModal(name) {
  const blocked = await renameExerciseBlockedReason(name);
  if (blocked) {
    alert(blocked);
    return;
  }
  openModal(`
    <h3>Rename ${escapeHtml(name)}</h3>
    <input id="ex-rename-input" type="text" class="exercise-note-input" value="${escapeHtml(name)}">
    <p class="modal-hint">If another exercise already has this name, you can merge this one into it: all its workouts move there.</p>
    <div class="modal-actions"><button id="ex-rename-save" class="btn-primary">Save</button></div>
  `);
  modalContent.classList.add("size-comfortable");
  const input = modalContent.querySelector("#ex-rename-input");
  modalContent.querySelector("#ex-rename-save").addEventListener("click", async () => {
    const newName = input.value.trim();
    if (!newName || newName === name) {
      closeTopNavLayer();
      return;
    }
    let result;
    try {
      result = await postExerciseRename(name, newName, false);
      if (result.status === 409 && result.body.exists) {
        const ok = await showConfirmDialog(
          `"${newName}" already exists. Merge "${name}" into it? Every workout, template and note of "${name}" moves to "${newName}", and "${name}" is deleted. This can't be undone.`,
          { confirmLabel: "Merge", danger: true });
        if (!ok) return;
        result = await postExerciseRename(name, newName, true);
      }
    } catch (err) {
      alert("Couldn't rename (offline?). Nothing was changed.");
      return;
    }
    if (result.status !== 200) {
      alert(`Couldn't rename: ${result.body.error || result.status}. Nothing was changed.`);
      return;
    }
    allExercisesCache = null;
    [name, newName].forEach((n) => { delete unitTypeCache[n]; delete exerciseHistoryForPrCache[n]; });
    closeTopNavLayer();
    exerciseDetailCurrentName = newName;
    document.getElementById("exercise-detail-name").textContent = newName;
    document.querySelector('.ed-tab[data-ed-tab="history"]').click();
  });
}

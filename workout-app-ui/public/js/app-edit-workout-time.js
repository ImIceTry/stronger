// Change a saved workout's date, start time and duration (switch
// editWorkoutTime, off by default). While editing a workout from History, the
// line under its name shows when it was and how long it took; tapping it
// opens this dialog. Also the way to enter a workout you forgot to log: log
// it now, then move it to the day it happened.
// Save sends started_at (as every edit already does) and, once changed,
// duration_sec; the server shifts the set times along (db.update_workout).

function renderEditWorkoutTimeLine(el) {
  if (!featureEnabled("editWorkoutTime") || !activeWorkout || editingWorkoutId == null) return;
  const duration = activeWorkout.durationSec != null ? ` · ${formatWorkoutDurationLabel(activeWorkout.durationSec)}` : "";
  el.innerHTML = `<button type="button" class="edit-time-line">${escapeHtml(formatLongDateTime(activeWorkout.started_at))}${duration} &#9998;</button>`;
  el.querySelector(".edit-time-line").addEventListener("click", openEditWorkoutTimeModal);
}

// "YYYY-MM-DD HH:MM:SS" <-> the "YYYY-MM-DDTHH:MM" a datetime-local input takes.
function workoutTimeToInput(startedAt) {
  return startedAt.slice(0, 16).replace(" ", "T");
}

function inputToWorkoutTime(value, previous) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value || "")) return null;
  // Unchanged minute: keep the original seconds, so an untouched dialog changes nothing.
  if (previous && workoutTimeToInput(previous) === value) return previous;
  return `${value.replace("T", " ")}:00`;
}

function openEditWorkoutTimeModal() {
  const minutes = activeWorkout.durationSec != null ? Math.round(activeWorkout.durationSec / 60) : "";
  openModal(`
    <h3>Date and duration</h3>
    <input id="edit-time-start" type="datetime-local" class="exercise-note-input" value="${workoutTimeToInput(activeWorkout.started_at)}">
    <input id="edit-time-minutes" type="number" inputmode="numeric" min="0" max="1440" class="exercise-note-input" placeholder="Duration in minutes" value="${minutes}">
    <p class="modal-hint">Saved with the workout. The sets move along with it.</p>
    <div class="modal-actions"><button id="edit-time-ok" class="btn-primary">OK</button></div>
  `);
  modalContent.classList.add("size-comfortable");
  modalContent.querySelector("#edit-time-ok").addEventListener("click", () => {
    const start = inputToWorkoutTime(modalContent.querySelector("#edit-time-start").value, activeWorkout.started_at);
    const minutesRaw = modalContent.querySelector("#edit-time-minutes").value.trim();
    const mins = minutesRaw === "" ? null : Number(minutesRaw);
    if (!start) {
      alert("Pick a date and a start time.");
      return;
    }
    if (new Date(start.replace(" ", "T")) > new Date()) {
      alert("That start time is in the future.");
      return;
    }
    if (mins != null && (!Number.isInteger(mins) || mins < 0 || mins > 1440)) {
      alert("Duration: whole minutes between 0 and 1440.");
      return;
    }
    activeWorkout.started_at = start;
    const unchangedMinutes = activeWorkout.durationSec != null && mins === Math.round(activeWorkout.durationSec / 60);
    if (!unchangedMinutes) {
      activeWorkout.durationSec = mins == null ? null : mins * 60;
      activeWorkout.durationEdited = true;
    }
    persistActiveWorkout();
    closeTopNavLayer();
    startElapsedTimer(); // redraws the line under the name
  });
}

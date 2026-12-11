"""Personal-record and estimated-1RM logic. No stored PR table -- derived on
read from the sets already in the database, since this is small personal-scale
data (a few thousand rows) and recomputing is cheap and never goes stale."""

from bisect import bisect_right
from datetime import datetime, timedelta


def estimated_1rm(weight_kg, reps):
    """Epley formula. Only meaningful for real working sets with both fields set."""
    if weight_kg is None or reps is None or reps <= 0:
        return None
    return round(weight_kg * (1 + reps / 30), 1)


# What a set competes on (2026-12-04). One rule for every record and PR in
# this file and its replica in app-pr-anomaly.js:
# - "weighted": a set with real load -- weight, est. 1RM and volume, as always.
# - "bodyweight": no weight (or 0) on a normal exercise, e.g. push-ups or a
#   reps_only exercise -- only the rep count can be a record. Before this,
#   such sets could never be a record at all (every score was weight-based).
# - "assist": the exercise's weight is help (exercises.weight_is_assist), so
#   LESS is better: the weight score is the negative assistance. Est. 1RM and
#   volume use what is really lifted (bodyweight - assistance), and only when
#   a bodyweight is logged on or before that day; otherwise they are left out
#   rather than shown wrong.
# Each kind is its own lane (never compared with the others), split by
# laterality as before.
PR_KEYS = ("weight", "1rm", "volume", "reps")


def set_scores(weight_kg, weight_ratio, reps, weight_is_assist=False, bodyweight_kg=None):
    """{"kind", "weight", "1rm", "volume", "reps"} (a score is None when it
    doesn't apply), or None when the set can't be a record (no reps)."""
    if reps is None or reps <= 0:
        return None
    eff = None if weight_kg is None else weight_kg * (weight_ratio or 1.0)
    if weight_is_assist:
        assist = eff or 0.0
        load = bodyweight_kg - assist if bodyweight_kg else None
        if load is not None and load <= 0:
            load = None
        return {"kind": "assist", "weight": -assist, "1rm": estimated_1rm(load, reps) if load else None,
                "volume": round(load * reps, 1) if load else None, "reps": None}
    if not eff:
        return {"kind": "bodyweight", "weight": None, "1rm": None, "volume": None, "reps": reps}
    return {"kind": "weighted", "weight": eff, "1rm": estimated_1rm(eff, reps), "volume": eff * reps, "reps": None}


def beats(scores, best):
    """{key: True/False} -- does this set beat the lane's running best? A key
    with no score never does; a lane with no best yet is beaten by any score."""
    return {k: scores[k] is not None and (best.get(k) is None or scores[k] > best[k]) for k in PR_KEYS}


def fold(scores, best):
    for k in PR_KEYS:
        if scores[k] is not None and (best.get(k) is None or scores[k] > best[k]):
            best[k] = scores[k]


def bodyweight_lookup(conn):
    """started_at -> the latest logged bodyweight on or before that day, or None."""
    rows = conn.execute("SELECT logged_at, weight_kg FROM bodyweight_log ORDER BY logged_at").fetchall()
    days = [r["logged_at"][:10] for r in rows]
    values = [r["weight_kg"] for r in rows]

    def at(started_at):
        i = bisect_right(days, (started_at or "")[:10]) - 1
        return values[i] if i >= 0 else None
    return at


def _assist_flags(conn, exercise_ids):
    ids = list(exercise_ids)
    if not ids:
        return {}
    rows = conn.execute(
        f"SELECT id, weight_is_assist FROM exercises WHERE id IN ({','.join('?' * len(ids))})", ids).fetchall()
    return {r["id"]: bool(r["weight_is_assist"]) for r in rows}


def _empty_record():
    return {"value": None, "date": None}


def _compute_records(sets, weight_is_assist=False, bw_at=None):
    """Shared by exercise_records' bilateral/unilateral lanes -- same math,
    just fed a pre-filtered set list. Every weight used here is the
    *effective* weight (weight_kg * weight_ratio, see sets.weight_ratio's
    own comment in db.py) -- a variant with a saved ratio (e.g. a 4:1-pulley
    machine reading "40" for a true 10kg) reports its records in real,
    comparable resistance terms, not the raw number off the machine. The
    raw number itself is never lost -- it's still exactly what History and
    the numpad's own PREVIOUS prefill show, this function just isn't where
    that's read from."""
    if not sets:
        return None
    best = {k: _empty_record() for k in PR_KEYS}
    by_rep = {}  # reps -> {weight_kg, date, estimated_1rm}; weight_kg is the assistance for an assist exercise
    for s in sets:
        sc = set_scores(s["weight_kg"], s["weight_ratio"], s["reps"], weight_is_assist,
                        bw_at(s["started_at"]) if (bw_at and weight_is_assist) else None)
        if sc is None:
            continue
        date = s["started_at"]
        for k in PR_KEYS:
            if sc[k] is not None and (best[k]["value"] is None or sc[k] > best[k]["value"]):
                best[k] = {"value": sc[k], "date": date}
        if sc["kind"] != "bodyweight" and s["reps"] <= 10:
            cur = by_rep.get(s["reps"])
            if cur is None or sc["weight"] > cur["_score"]:
                by_rep[s["reps"]] = {"_score": sc["weight"], "weight_kg": abs(sc["weight"]), "date": date,
                                     "estimated_1rm": sc["1rm"]}
    if all(best[k]["value"] is None for k in PR_KEYS):
        return None
    if best["weight"]["value"] is not None and weight_is_assist:
        best["weight"]["value"] = abs(best["weight"]["value"])  # shown as the least assistance, a positive kg
    if best["volume"]["value"] is not None:
        best["volume"]["value"] = round(best["volume"]["value"], 1)
    return {
        "estimated_1rm": best["1rm"],
        "max_weight": best["weight"],
        "max_volume": best["volume"],
        "max_reps": best["reps"],
        "weight_is_assist": bool(weight_is_assist),
        "by_rep_count": [{"reps": r, **{k: v for k, v in by_rep[r].items() if k != "_score"}} for r in sorted(by_rep)],
    }


def exercise_records(conn, exercise_name):
    """All-time best weight, best est-1RM, best volume, plus the 1-10 rep-count
    best-performance table Strong shows on its Records tab. Bilateral and
    unilateral sets are never mixed into the same numbers (a one-arm rep
    isn't the same lift as a two-handed one) -- prefers the real bilateral
    history when any exists, but falls back to the unilateral one instead of
    returning empty for an exercise that's always done one-sided (2026-09-16,
    Reverse Fly (Machine) -- ImIceTry does it one-handed essentially every
    time, so excluding unilateral outright would mean this exercise never
    has records at all). The response's own "unilateral" key says which lane
    the caller got, so the UI can tag it rather than presenting a one-arm
    number as a two-handed one.

    'assisted' joins the existing failure/warmup exclusion everywhere in this
    file (2026-09-18, replacing 'failure' as a creatable set_type) -- an
    assisted rep isn't a clean unassisted max effort either, same reasoning
    that already excluded a to-failure set from PR/1RM math. 'failure'
    itself stays in every exclusion list too, not just validation's accepted
    values -- the 2 real historical sets still carrying it need to keep
    being excluded exactly as they always were."""
    row = conn.execute("SELECT id, weight_is_assist FROM exercises WHERE name = ?", (exercise_name.strip(),)).fetchone()
    if row is None:
        return None
    exercise_id, assist = row["id"], bool(row["weight_is_assist"])

    # Sets without a weight count too since 2026-12-04 (bodyweight sets compete on reps, see set_scores).
    all_sets = conn.execute(
        """SELECT s.weight_kg, s.reps, s.logged_at, w.started_at, s.unilateral, s.weight_ratio, s.variant
           FROM sets s JOIN workouts w ON w.id = s.workout_id
           WHERE s.exercise_id = ? AND s.set_type NOT IN ('failure', 'warmup', 'assisted')
                 AND s.reps IS NOT NULL""",
        (exercise_id,),
    ).fetchall()

    bw_at = bodyweight_lookup(conn) if assist else None
    result = _lane_records(all_sets, assist, bw_at)
    # The same records per machine (variant; "" = untagged), next to the
    # all-machines ones above, for the app's "Records per machine" switch
    # (2026-12-10): two stacks that read 25 and 80 for the same pull are on
    # different scales. Always sent; an app without the switch ignores it.
    machines = {}
    for st in all_sets:
        machines.setdefault(st["variant"] or "", []).append(st)
    result["by_machine"] = {
        m: {**_lane_records(sets, assist, bw_at), "last_used": max(x["started_at"] for x in sets)}
        for m, sets in machines.items()
    }
    return result


def _lane_records(all_sets, assist, bw_at):
    """Records of one set list: the bilateral lane, else the unilateral one."""
    bilateral = [s for s in all_sets if not s["unilateral"]]
    unilateral = [s for s in all_sets if s["unilateral"]]
    result = _compute_records(bilateral, assist, bw_at)
    is_unilateral = False
    if result is None:
        result = _compute_records(unilateral, assist, bw_at)
        is_unilateral = True
    if result is None:
        result = {"estimated_1rm": _empty_record(), "max_weight": _empty_record(), "max_volume": _empty_record(),
                  "max_reps": _empty_record(), "weight_is_assist": assist, "by_rep_count": []}
    result["unilateral"] = is_unilateral
    return result


def flag_session_prs(sessions, weight_is_assist=False, bw_at=None):
    """sessions: db.exercise_history()'s output, newest-first. Mutates each set
    dict in place with estimated_1rm (for the History tab's own "1RM" column,
    matching Strong's layout) plus three separate PR flags -- is_pr_1rm,
    is_pr_weight, is_pr_volume -- instead of one combined is_pr (2026-09-12,
    matching Strong's own three distinct trophy pills: "1RM" / "Weight" /
    "Vol." can appear together or separately on the same set, which a single
    boolean can't represent. is_pr is kept too (OR of the three) for any
    caller still relying on the old combined flag. failure/warmup sets and
    blank weight/reps never count as a PR. Unilateral and bilateral sets
    each keep their own running best (2026-09-16) rather than unilateral
    being excluded outright -- a one-arm rep still isn't compared against
    two-handed numbers, but an exercise done consistently one-sided (Reverse
    Fly (Machine)) needs its own real progression track, not a permanent
    "never a PR" verdict."""
    # 2026-12-04: scored by set_scores (assist exercises: less is better;
    # bodyweight sets: reps), so a fourth flag is_pr_reps joins the three.
    # Each session also gets bodyweight_kg (assist exercises only) so the
    # live PR toast can score earlier sets exactly the same way.
    # machine_pr (2026-12-10): the same four flags with each machine
    # (variant) as its own lane, for the app's "Records per machine" switch.
    best = {}  # (unilateral, kind) -> running best per PR key
    best_m = {}  # (unilateral, kind, machine) -> running best per PR key
    for session in reversed(sessions):  # walk oldest-first to build a running best
        bw = bw_at(session["started_at"]) if (bw_at and weight_is_assist) else None
        if weight_is_assist:
            session["bodyweight_kg"] = bw
        for s in session["sets"]:
            raw_weight, reps = s.get("weight_kg"), s.get("reps")
            weight = raw_weight * (s.get("weight_ratio") or 1.0) if raw_weight is not None else None
            sc = None if s.get("set_type") in ("failure", "warmup", "assisted") else \
                set_scores(raw_weight, s.get("weight_ratio"), reps, weight_is_assist, bw)
            if sc is None:
                s["is_pr"] = s["is_pr_1rm"] = s["is_pr_weight"] = s["is_pr_volume"] = s["is_pr_reps"] = False
                s["machine_pr"] = {k: False for k in PR_KEYS}
                s["estimated_1rm"] = estimated_1rm(weight, reps)
                continue
            lane = best.setdefault((bool(s.get("unilateral")), sc["kind"]), {})
            hit = beats(sc, lane)
            s["estimated_1rm"] = sc["1rm"] if weight_is_assist else estimated_1rm(weight, reps)
            s["is_pr_1rm"], s["is_pr_weight"], s["is_pr_volume"], s["is_pr_reps"] = hit["1rm"], hit["weight"], hit["volume"], hit["reps"]
            s["is_pr"] = any(hit.values())
            fold(sc, lane)
            lane_m = best_m.setdefault((bool(s.get("unilateral")), sc["kind"], s.get("variant") or ""), {})
            s["machine_pr"] = beats(sc, lane_m)
            fold(sc, lane_m)
    return sessions


def flag_duration_prs(sessions):
    """Parallel to flag_session_prs, for time-type exercises (Dead Hang etc.)
    where weight/reps are never set so flag_session_prs always marks them
    non-PR. Only touches sets that actually have a duration_sec -- leaves
    whatever flag_session_prs already set on every other set alone, so the
    two compose safely when both are called on the same sessions list."""
    best_duration = 0
    for session in reversed(sessions):  # oldest-first, same convention as flag_session_prs
        for s in session["sets"]:
            duration = s.get("duration_sec")
            if duration is None:
                continue
            if s.get("set_type") in ("failure", "warmup", "assisted"):
                s["is_pr"] = False
                continue
            s["is_pr"] = duration > best_duration
            best_duration = max(best_duration, duration)
    return sessions


def exercise_summary_for_workout(conn, workout_id):
    """Per-exercise "N x Exercise -> Best set" breakdown for one workout --
    feeds both the History list card (Phase 4.2) and the detail view's
    per-exercise grouping (Phase 4.3), one shared query/function so the two
    screens can't quietly disagree about what "best" means. set_count is
    every set actually logged (including warmup/failure -- Strong's own "N x"
    label is a literal count of what was performed); best_set excludes
    warmup/failure, same convention already established in workout_pr_count
    and exercise_records, since a warm-up or a failed rep shouldn't be shown
    off as the session's best effort. unit_type decides which field "best"
    even means (highest weight_kg / longest duration_sec / most reps).
    best_set prefers a real bilateral (non-unilateral) set when the session
    has one, but falls back to the best unilateral set rather than showing
    nothing when every set for that exercise this session was unilateral --
    the returned dict's own "unilateral" key tells the caller which case it
    got, so the UI can tag it (e.g. "(U)") instead of presenting a
    one-sided number as if it were a two-handed/two-legged one."""
    rows = conn.execute(
        """SELECT e.name AS exercise_name, e.unit_type, e.weight_is_assist, s.weight_kg, s.reps,
                  s.duration_sec, s.rpe, s.set_type, s.unilateral, s.weight_ratio
           FROM sets s JOIN exercises e ON e.id = s.exercise_id
           WHERE s.workout_id = ? ORDER BY s.id""",
        (workout_id,),
    ).fetchall()

    order = []
    grouped = {}
    for r in rows:
        name = r["exercise_name"]
        if name not in grouped:
            grouped[name] = {"unit_type": r["unit_type"], "set_count": 0, "best_set": None, "_best_unilateral": None}
            order.append(name)
        entry = grouped[name]
        entry["set_count"] += 1
        if r["set_type"] in ("failure", "warmup", "assisted"):
            continue

        unit_type = entry["unit_type"]
        if unit_type == "time":
            value = r["duration_sec"]
        elif unit_type == "reps_only":
            value = r["reps"]
        elif r["weight_is_assist"]:
            # least assistance is the best set (2026-12-04); the raw number is still what is shown
            value = None if not r["reps"] else -(r["weight_kg"] or 0)  # no weight = no help, same as set_scores
        else:
            value = r["weight_kg"]
            if not value and r["reps"]:
                value = (-1e9, r["reps"])  # a bodyweight set: best by reps, below any weighted set
        if value is None:
            continue
        if not isinstance(value, tuple):
            value = (value, 0)

        # Tracked in a separate bucket, not excluded outright (2026-09-16
        # fix -- excluding it entirely made a session that's ALL unilateral
        # sets, e.g. a unilateral-only exercise, show "-" for Best Set
        # instead of the real number). A real bilateral set in the same
        # session is still always preferred below, so a lighter one-arm rep
        # can never silently become "the" displayed best when a genuine
        # two-handed number exists to show instead.
        bucket_key = "_best_unilateral" if r["unilateral"] else "best_set"
        current_best = entry[bucket_key]
        current_value = None
        if current_best is not None:
            current_value = current_best["_value"]
        if current_best is None or value > current_value:
            entry[bucket_key] = {
                "_value": value,
                "weight_kg": r["weight_kg"], "reps": r["reps"],
                "duration_sec": r["duration_sec"], "rpe": r["rpe"],
                "unilateral": bool(r["unilateral"]),
            }

    for name in order:
        entry = grouped[name]
        if entry["best_set"] is None and entry["_best_unilateral"] is not None:
            entry["best_set"] = entry["_best_unilateral"]
        del entry["_best_unilateral"]
        if entry["best_set"] is not None:
            del entry["best_set"]["_value"]

    return [{"exercise_name": name, **grouped[name]} for name in order]


def workout_pr_counts(conn, workout_ids):
    """{workout_id: pr_count}; see workout_pr_counts_both."""
    return workout_pr_counts_both(conn, workout_ids)[0]


def workout_pr_counts_both(conn, workout_ids):
    """{workout_id: pr_count} for many workouts at once -- same result as
    calling workout_pr_count per id (verified against every real workout,
    2026-09-30), but one query plus a single oldest-first walk instead of a
    baseline query per exercise per workout, which is what made the History
    list's include_pr=1 load (90 workouts) take ~0.4s.

    Same rules as workout_pr_count: baselines only count genuinely earlier
    workouts (started_at strictly less, so a workout sharing a timestamp
    never counts toward another's baseline), lanes split by exercise and
    laterality, and a later set in the same workout may beat an earlier one."""
    wanted = set(workout_ids)
    if not wanted:
        return {}, {}
    marks = ",".join("?" * len(wanted))
    rows = conn.execute(
        f"""SELECT s.workout_id, s.exercise_id, s.unilateral, s.weight_kg, s.reps, s.weight_ratio, w.started_at,
                   COALESCE(s.variant, '') AS machine
            FROM sets s JOIN workouts w ON w.id = s.workout_id
            WHERE s.exercise_id IN (SELECT DISTINCT exercise_id FROM sets WHERE workout_id IN ({marks}))
              AND s.set_type NOT IN ('failure', 'warmup', 'assisted')
              AND s.reps IS NOT NULL
            ORDER BY w.started_at, s.workout_id, s.id""",
        list(wanted),
    ).fetchall()
    # Scored by set_scores (2026-12-04); a set counts when it beats the weight,
    # est. 1RM or (bodyweight sets) rep record, as before volume is not counted.
    assist = _assist_flags(conn, {r["exercise_id"] for r in rows})
    bw_at = bodyweight_lookup(conn) if any(assist.values()) else None

    def scores(r):
        a = assist.get(r["exercise_id"], False)
        return set_scores(r["weight_kg"], r["weight_ratio"], r["reps"], a, bw_at(r["started_at"]) if (a and bw_at) else None)

    # Returns (counts, counts_by_machine): the second with each machine
    # (variant) as its own lane, for the app's "Records per machine" switch.
    lane_of = (lambda r, sc: (r["exercise_id"], bool(r["unilateral"]), sc["kind"]),
               lambda r, sc: (r["exercise_id"], bool(r["unilateral"]), sc["kind"], r["machine"]))
    results = ({wid: 0 for wid in wanted}, {wid: 0 for wid in wanted})
    bests = ({}, {})  # lane -> running best, over workouts already folded in
    i = 0
    while i < len(rows):
        # One group per distinct started_at: score the wanted workouts in it
        # against `best` as it stood before the group, then fold the group in.
        started_at = rows[i]["started_at"]
        j = i
        while j < len(rows) and rows[j]["started_at"] == started_at:
            j += 1
        group = [(r, scores(r)) for r in rows[i:j]]
        for lane_fn, counts, best in zip(lane_of, results, bests):
            local = {}  # (workout_id, lane) -> that workout's own running baseline
            for r, sc in group:
                if r["workout_id"] not in wanted or sc is None:
                    continue
                lane = lane_fn(r, sc)
                key = (r["workout_id"], lane)
                if key not in local:
                    local[key] = dict(best.get(lane, {}))
                hit = beats(sc, local[key])
                if hit["weight"] or hit["1rm"] or hit["reps"]:
                    counts[r["workout_id"]] += 1
                fold(sc, local[key])
            for r, sc in group:
                if sc is not None:
                    fold(sc, best.setdefault(lane_fn(r, sc), {}))
        i = j
    return results


def workout_pr_count(conn, workout_id):
    """How many PRs happened during this specific workout -- feeds the history
    card footer ('N PRs'), matching Strong's own history-card layout. Compares
    each set against only genuinely earlier workouts (by started_at), and lets
    a later set in the same session beat an earlier one in the same session
    (a real progressive-overload PR within one workout should still count)."""
    # Same rules as workout_pr_counts, which since 2026-12-04 is the one
    # implementation (assist exercises, bodyweight sets); kept for callers.
    if conn.execute("SELECT 1 FROM workouts WHERE id = ?", (workout_id,)).fetchone() is None:
        return 0
    return workout_pr_counts(conn, [workout_id]).get(workout_id, 0)

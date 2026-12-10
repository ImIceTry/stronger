"""Rename an exercise, or merge it into another one (switch exerciseRename in
the app). A typo in a name, or the same exercise logged under two names
(names are case-sensitive), could only be fixed with SQL on the server.

Merging moves everything that points at the old exercise onto the target and
deletes the old row, in one transaction. Where both have a value, the
target's own wins: its settings, sticky note and machine ratios are what its
owner already relies on. Columns are read from the table rather than listed
here, so a column added by a later migration is carried over too.
"""

MAX_NAME_LEN = 200

# Tables keyed by exercise_id alone or by (exercise_id, variant): on a clash
# the target's row stays and the old one is dropped.
_KEYED_TABLES = ("exercise_sticky_notes", "exercise_variant_ratios", "exercise_machine_settings")


class NameTaken(ValueError):
    """The new name belongs to another exercise and merge wasn't asked for."""


def rename_exercise(conn, old_name, new_name, merge=False):
    """Returns {"name": new_name, "merged": bool}, or None if old_name doesn't exist."""
    old_name, new_name = old_name.strip(), (new_name or "").strip()
    if not new_name:
        raise ValueError("new_name is required")
    if len(new_name) > MAX_NAME_LEN:
        raise ValueError(f"new_name exceeds {MAX_NAME_LEN} characters")
    conn.execute("BEGIN IMMEDIATE")
    try:
        old = conn.execute("SELECT * FROM exercises WHERE name = ?", (old_name,)).fetchone()
        if old is None:
            conn.rollback()
            return None
        target = conn.execute("SELECT * FROM exercises WHERE name = ?", (new_name,)).fetchone()
        if target is None or target["id"] == old["id"]:
            conn.execute("UPDATE exercises SET name = ? WHERE id = ?", (new_name, old["id"]))
            conn.commit()
            return {"name": new_name, "merged": False}
        if not merge:
            raise NameTaken(f"an exercise named {new_name!r} already exists")
        _merge_into(conn, old, target)
        conn.commit()
        return {"name": new_name, "merged": True}
    except Exception:
        conn.rollback()
        raise


def _merge_into(conn, old, target):
    old_id, target_id = old["id"], target["id"]
    shared_workouts = [r[0] for r in conn.execute(
        "SELECT DISTINCT workout_id FROM sets WHERE exercise_id = ? "
        "INTERSECT SELECT DISTINCT workout_id FROM sets WHERE exercise_id = ?", (old_id, target_id))]
    conn.execute("UPDATE sets SET exercise_id = ? WHERE exercise_id = ?", (target_id, old_id))
    # A workout that logged both names now has two set 1s: number them again
    # in the order they were logged.
    for workout_id in shared_workouts:
        rows = conn.execute("SELECT id FROM sets WHERE workout_id = ? AND exercise_id = ? ORDER BY logged_at, id",
                            (workout_id, target_id)).fetchall()
        for i, r in enumerate(rows):
            conn.execute("UPDATE sets SET set_order = ? WHERE id = ?", (i + 1, r[0]))
    conn.execute("UPDATE template_exercises SET exercise_id = ? WHERE exercise_id = ?", (target_id, old_id))
    # A template that listed both keeps the first of them.
    conn.execute(
        """DELETE FROM template_exercises WHERE exercise_id = ? AND id NOT IN (
               SELECT MIN(id) FROM template_exercises WHERE exercise_id = ? GROUP BY template_id)""",
        (target_id, target_id))
    for table in _KEYED_TABLES:
        conn.execute(f"UPDATE OR IGNORE {table} SET exercise_id = ? WHERE exercise_id = ?", (target_id, old_id))
        conn.execute(f"DELETE FROM {table} WHERE exercise_id = ?", (old_id,))
    # Fill the target's empty optional fields (muscles, category, default rest,
    # ...) from the old exercise; NOT NULL columns keep the target's value.
    for col in conn.execute("PRAGMA table_info(exercises)").fetchall():
        name = col["name"]
        if name in ("id", "name") or col["notnull"]:
            continue
        if target[name] is None and old[name] is not None:
            conn.execute(f"UPDATE exercises SET {name} = ? WHERE id = ?", (old[name], target_id))
    conn.execute("DELETE FROM exercises WHERE id = ?", (old_id,))

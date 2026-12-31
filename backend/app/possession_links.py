"""Invalidate stale possession edits in the transaction changing the source."""

from sqlalchemy import delete, select, update
from sqlalchemy.dialects import postgresql, sqlite

from .models import Film, PossessionPlay, PossessionSheet

TARGET_FIELDS = {"scout.receiver", "player_links.receiver", "scout.unit", "result", "pass_outcome"}


def touch(db, game_ids, *, reset=False):
    # A sheet may not exist yet. Two editors can concurrently change different
    # plays in one session before anyone saves its first possession record.
    ids = sorted({key for key in game_ids if key})
    if not ids:
        return
    table = PossessionSheet.__table__
    insert = postgresql.insert if db.get_bind().dialect.name == "postgresql" else sqlite.insert
    updates = {"revision": table.c.revision + 1}
    if reset:
        updates["red_zone"] = None
    statement = insert(table).on_conflict_do_update(index_elements=["game_id"], set_=updates)
    db.execute(statement, [{"game_id": key, "revision": 1} for key in ids])


def invalidate_edits(db, edits):
    affected = [
        film for film, changes in edits if film.game_id and TARGET_FIELDS.intersection(changes)
    ]
    if not affected:
        return
    records = PossessionPlay.__table__
    db.execute(
        update(records)
        .where(
            records.c.film_id.in_([film.id for film in affected]), records.c.target_id.is_not(None)
        )
        .values(target_id=None)
    )
    touch(db, [film.game_id for film in affected])


def invalidate_sessions(db, game_ids):
    # Called with the locked, authorized session IDs, including sessions in Trash
    # when their effective football mapping changes.
    if not game_ids:
        return
    films = Film.__table__
    records = PossessionPlay.__table__
    db.execute(
        update(records)
        .where(
            records.c.film_id.in_(select(films.c.id).where(films.c.game_id.in_(game_ids))),
            records.c.target_id.is_not(None),
        )
        .values(target_id=None)
    )
    touch(db, game_ids)


def detach(db, film_ids, game_ids, *, reset=False):
    records = PossessionPlay.__table__
    db.execute(delete(records).where(records.c.film_id.in_(film_ids)))
    touch(db, game_ids, reset=reset)

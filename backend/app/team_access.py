"""Request-scoped ORM isolation; workers operate on explicit global jobs."""

from fastapi import Depends, HTTPException
from sqlalchemy import event
from sqlalchemy.orm import Session, configure_mappers, with_loader_criteria
from .accounts import Identity, identity
from .db import get_db as raw_db
from .models import Film, Game, PlayPreset, PlaybookOption


@event.listens_for(Session, "do_orm_execute")
def scope_reads(state):
    team = state.session.info.get("team_id")
    if team:
        for model in (Film, Game, PlayPreset, PlaybookOption):
            state.statement = state.statement.options(
                with_loader_criteria(model, model.team_id == team, include_aliases=True)
            )


@event.listens_for(Session, "before_flush")
def scope_writes(db, context, instances):
    team = db.info.get("team_id")
    if team:
        for obj in db.new:
            if isinstance(obj, (Film, Game, PlayPreset, PlaybookOption)):
                obj.team_id = team
        for obj in db.dirty:
            if isinstance(obj, (Film, Game, PlayPreset, PlaybookOption)) and obj.team_id != team:
                raise HTTPException(404, "Record not found.")


def get_db(user: Identity = Depends(identity), db: Session = Depends(raw_db)):
    if not user.team_id:
        raise HTTPException(403, "Team membership required.")
    db.info["team_id"] = user.team_id
    db.info["audit_identity"] = user
    return db


# Capture user-initiated ORM writes in the same transaction as the change.  The
# allowlist deliberately excludes account credentials, sessions and token data.
from datetime import date, datetime
from sqlalchemy import inspect
from .accounts import audit
from .models import Clip, Comment
from .account_models import Team, User, Membership

_FIELDS = {
    Film: {
        "title",
        "opponent",
        "game_id",
        "position",
        "notes",
        "down",
        "distance",
        "formation",
        "offense_call",
        "defense_call",
        "result",
        "pass_outcome",
        "scout",
        "tags",
        "comment",
        "content_type",
        "size_bytes",
        "status",
        "processing_progress",
        "processing_error",
    },
    Game: {
        "title",
        "opponent",
        "session_type",
        "event",
        "participants",
        "season",
        "played_on",
        "notes",
        "tags",
    },
    PlayPreset: {"unit", "name", "fields", "position"},
    PlaybookOption: {"field", "value"},
    Clip: {"film_id", "title", "start_seconds", "end_seconds", "tag", "notes"},
    Comment: {"film_id", "author", "body"},
    Team: {"name"},
    User: {
        "email",
        "name",
        "first_name",
        "last_name",
        "jersey_number",
        "position",
        "disabled",
        "is_maintainer",
    },
    Membership: {"user_id", "role", "tags", "tags_version"},
}
for model in (Film, Game, PlayPreset, PlaybookOption, Membership):
    _FIELDS[model].add("team_id")
configure_mappers()
for model, fields in _FIELDS.items():
    for key in fields:
        getattr(model, key).impl.active_history = True


def _audit_value(value):
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    return value


@event.listens_for(Session, "before_flush")
def audit_team_writes(db, context, instances):
    actor = db.info.get("audit_identity")
    if not actor:
        return
    for operation, objects in (("create", db.new), ("update", db.dirty), ("delete", db.deleted)):
        for obj in list(objects):
            if type(obj) not in _FIELDS:
                continue
            changes = {}
            state = inspect(obj)
            for column in state.mapper.column_attrs:
                key = column.key
                if key not in _FIELDS[type(obj)]:
                    continue
                history = state.attrs[key].history
                if operation == "update":
                    if not history.has_changes():
                        continue
                    before = history.deleted[0] if history.deleted else None
                    after = history.added[0] if history.added else None
                else:
                    value = getattr(obj, key)
                    before, after = (None, value) if operation == "create" else (value, None)
                changes[key] = {"before": _audit_value(before), "after": _audit_value(after)}
            if not changes:
                continue
            audit(
                db,
                actor.user_id
                or (
                    "development:unauthenticated"
                    if actor.mode == "development"
                    else actor.username
                    if actor.mode == "proxy"
                    else f"{actor.mode}:{actor.username}"
                ),
                f"{obj.__tablename__}.{operation}",
                obj.id,
                None
                if isinstance(obj, User)
                else (
                    obj.id
                    if isinstance(obj, Team)
                    else getattr(obj, "team_id", None) or db.info.get("team_id") or actor.team_id
                ),
                actor_name=actor.username,
                details={"changes": changes},
            )

"""Request-scoped ORM isolation; workers operate on explicit global jobs."""

from fastapi import Depends, HTTPException
from sqlalchemy import event
from sqlalchemy.orm import Session, with_loader_criteria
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
    return db

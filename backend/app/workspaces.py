"""Manager editing of a team's role-specific workspace defaults."""

import json

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from .account_models import Team
from .accounts import Identity, audit
from .db import get_db
from .team_memberships import lock_selection, manager
from .workspace_settings import Workspaces, team_workspaces

router = APIRouter(prefix="/api")


async def checked_settings(request: Request, payload: Workspaces):
    # FastAPI's JSON parser otherwise silently keeps the last repeated key.
    def unique_fields(pairs):
        fields = dict(pairs)
        if len(fields) != len(pairs):
            raise HTTPException(422, "Each workspace field can only appear once.")
        return fields

    json.loads(await request.body(), object_pairs_hook=unique_fields)
    return payload


def current_settings(db: Session, team_id: str):
    settings = db.scalar(select(Team.workspace_defaults).where(Team.id == team_id))
    return team_workspaces(settings)


@router.get("/workspaces", response_model=Workspaces)
def get_workspaces(
    request: Request,
    response: Response,
    actor: Identity = Depends(manager),
    db: Session = Depends(get_db),
):
    lock_selection(db, request, actor)
    response.headers["Cache-Control"] = "private, no-store"
    return current_settings(db, actor.team_id)


@router.put("/workspaces", response_model=Workspaces)
def set_workspaces(
    request: Request,
    actor: Identity = Depends(manager),
    payload: Workspaces = Depends(checked_settings),
    db: Session = Depends(get_db),
):
    # manager() holds the team row lock, serializing the revision check and write.
    lock_selection(db, request, actor)
    current = current_settings(db, actor.team_id)
    if current.revision != payload.revision:
        raise HTTPException(409, "Workspace settings changed. Refresh and try again.")
    if current == payload:
        return current
    saved = payload.model_copy(update={"revision": current.revision + 1})
    db.execute(
        update(Team).where(Team.id == actor.team_id).values(workspace_defaults=saved.model_dump())
    )
    # Audit consumers display scalar values and lists, not whole workspace objects.
    changes = {"revision": {"before": current.revision, "after": saved.revision}}
    for role in ("coach", "analyst", "player"):
        before, after = getattr(current, role), getattr(saved, role)
        if before.start != after.start:
            changes[f"{role}.start"] = {"before": before.start, "after": after.start}
        if before.tools != after.tools:
            changes[f"{role}.tools"] = {"before": before.tools, "after": after.tools}
    audit(
        db,
        actor.user_id,
        "team.workspaces",
        actor.team_id,
        actor.team_id,
        details={"changes": changes},
    )
    db.commit()
    return saved

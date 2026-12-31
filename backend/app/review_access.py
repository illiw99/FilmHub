"""Common team, login and conflict checks for player review."""

from typing import Annotated

from fastapi import Depends, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.orm.exc import StaleDataError

from .accounts import Identity, identity
from .db import get_db
from .roster import require_team
from .team_access import scoped_db


class PrivateRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def validated(request):
            try:
                return await handler(request)
            except RequestValidationError:
                # Validation errors must not echo private answers or coach notes.
                raise HTTPException(422, "Invalid player review request.") from None

        return validated


def review_db(
    request: Request,
    response: Response,
    actor: Identity = Depends(identity),
    db: Session = Depends(get_db),
):
    # Two tabs can share a new login cookie while rendering different drafts.
    # These are preconditions on the authenticated account, never credentials.
    if actor.mode == "accounts":
        if request.headers.getlist("X-Filmhub-Actor") != [actor.user_id]:
            raise HTTPException(409, "Active account changed. Reload Film Hub.")
        if request.headers.getlist("X-Filmhub-Team") != [actor.team_id]:
            raise HTTPException(409, "Active team changed. Reload Film Hub.")
    else:
        require_team(request, actor)
    if actor.upload_only:
        raise HTTPException(403, "Film review access required.")
    writing = request.method != "GET"
    response.headers["Cache-Control"] = "private, no-store"
    return scoped_db(
        request, actor, db, session_trash=False, exclusive=writing, verify_session=True
    )


Review = Annotated[Session, Depends(review_db)]


def commit(db, detail):
    try:
        db.commit()
    except (IntegrityError, StaleDataError):
        db.rollback()
        raise HTTPException(409, detail) from None

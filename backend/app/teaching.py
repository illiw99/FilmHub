"""Team playlists and collections use references, never copies of source media."""

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .accounts import Identity, audit, identity
from .db import get_db
from .models import Film, Game, TeachingBoard, TeachingItem
from .presentation_models import retire_items
from .team_access import scoped_db
from .template_names import Label, label_key

router = APIRouter(prefix="/api/teaching")
Key = Annotated[str, Field(pattern=r"^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$")]
Source = Annotated[str, Field(min_length=1, max_length=36, pattern=r"^[^\x00-\x1f\x7f]+$")]
STALE = "Teaching list changed. Refresh and try again."


class Item(BaseModel, extra="forbid"):
    id: Key
    source: Source | None


class Board(BaseModel, extra="forbid"):
    id: Key
    kind: Literal["playlist", "collection"]
    name: Label
    revision: int = Field(strict=True, ge=0)
    items: list[Item] = Field(max_length=500)

    @model_validator(mode="after")
    def distinct_items(self):
        if len({item.id for item in self.items} | {self.id}) != len(self.items) + 1:
            raise ValueError("Each occurrence needs its own ID.")
        if self.kind == "collection":
            sources = [item.source for item in self.items if item.source is not None]
            if len(set(sources)) != len(sources):
                raise ValueError("A collection can include each session once.")
        return self


def teaching_db(
    request: Request,
    response: Response,
    actor: Identity = Depends(identity),
    db: Session = Depends(get_db),
):
    writing = request.method != "GET"
    if actor.staff_access or (writing and not actor.can_coach):
        raise HTTPException(403, "Teaching access required.")
    expected = request.headers.get("X-Filmhub-Team")
    if (
        expected is not None or (writing and actor.mode == "accounts")
    ) and expected != actor.team_id:
        raise HTTPException(409, "Active team changed. Reload Film Hub.")
    response.headers["Cache-Control"] = "private, no-store"
    # Serialize edits with other board writers, role changes and source transfers.
    return scoped_db(
        request, actor, db, session_trash=False, exclusive=writing, verify_session=True
    )


def catalog(db: Session, board_id: str | None = None) -> list[Board]:
    # Outer joins keep an occurrence in place when the scoped source is unavailable.
    # Only IDs resolved through the active library may leave this query.
    query = (
        select(TeachingBoard, TeachingItem.id, Film.id, Game.id)
        .outerjoin(
            TeachingItem,
            (TeachingItem.board_id == TeachingBoard.id) & TeachingItem.position.is_not(None),
        )
        .outerjoin(Film, (Film.id == TeachingItem.film_id) & (Film.status != "deleting"))
        .outerjoin(Game, Game.id == TeachingItem.game_id)
        .where(TeachingBoard.name.is_not(None))
        .order_by(TeachingBoard.kind, TeachingBoard.name, TeachingBoard.id, TeachingItem.position)
    )
    if board_id:
        query = query.where(TeachingBoard.id == board_id)
    result = []
    for row, item_id, film_id, game_id in db.execute(query):
        if not result or result[-1].id != row.id:
            result.append(
                Board(id=row.id, kind=row.kind, name=row.name, revision=row.revision, items=[])
            )
        if item_id:
            source = film_id if row.kind == "playlist" else game_id
            result[-1].items.append(Item(id=item_id, source=source))
    return result


@router.get("", response_model=list[Board])
def list_boards(db: Session = Depends(teaching_db)):
    return catalog(db)


def validate_items(db: Session, payload: Board, current: Board | None):
    previous = {item.id: item.source for item in current.items} if current else {}
    added = set()
    for item in payload.items:
        if item.id in previous:
            if item.source != previous[item.id]:
                raise HTTPException(409, STALE)
        elif item.source is None:
            raise HTTPException(422, "A new occurrence needs an available source.")
        else:
            added.add(item.source)
    if added:
        if payload.kind == "playlist":
            query = select(Film.id).where(Film.id.in_(added), Film.status != "deleting")
        else:
            query = select(Game.id).where(Game.id.in_(added))
        if set(db.scalars(query)) != added:
            raise HTTPException(404, "Source unavailable.")


def set_items(db: Session, board: Board):
    rows = {
        row.id: row
        for row in db.scalars(
            select(TeachingItem).where(
                TeachingItem.board_id == board.id, TeachingItem.position.is_not(None)
            )
        )
    }
    positions = {item.id: index for index, item in enumerate(board.items)}
    removed = rows.keys() - positions.keys()
    if removed:
        retire_items(db, removed, permanent=True)
    for row in rows.values():
        if row.id not in positions:
            row.film_id = row.game_id = None
        if positions.get(row.id) != row.position:
            row.position = None
    # Release changed positions before assigning the new order. Never delete
    # retained occurrences: their own annotations and questions follow the ID.
    db.flush()
    for index, item in enumerate(board.items):
        if item.id in rows:
            rows[item.id].position = index
        else:
            db.add(
                TeachingItem(
                    id=item.id,
                    board_id=board.id,
                    position=index,
                    film_id=item.source if board.kind == "playlist" else None,
                    game_id=item.source if board.kind == "collection" else None,
                )
            )


def record(db: Session, action: str, board: TeachingBoard, count: int):
    user = db.info["audit_identity"]
    audit(
        db,
        user.user_id or user.username,
        "teaching." + action,
        board.id,
        user.team_id,
        actor_name=user.username,
        details={"kind": board.kind, "revision": board.revision, "item_count": count},
    )


@router.put("/{board_id}", response_model=Board)
def save_board(board_id: Key, payload: Board, db: Session = Depends(teaching_db)):
    if payload.id != board_id:
        raise HTTPException(422, "Teaching list ID mismatch.")
    current = next(iter(catalog(db, board_id)), None)
    if current:
        # A retry after a lost response must not append the same play again.
        if payload.revision in (current.revision, current.revision - 1) and (
            payload.model_copy(update={"revision": current.revision}) == current
        ):
            return current
        if current.revision != payload.revision or current.kind != payload.kind:
            raise HTTPException(409, STALE)
    elif payload.revision != 0:
        raise HTTPException(404, "Teaching list unavailable.")
    validate_items(db, payload, current)
    if not current or current.name != payload.name:
        # A second coach may have opened the same empty list picker. Check
        # under the team lock, after matching confirmed retries.
        names = select(TeachingBoard.name).where(
            TeachingBoard.kind == payload.kind,
            TeachingBoard.id != board_id,
            TeachingBoard.name.is_not(None),
        )
        key = label_key(payload.name)
        if any(label_key(name) == key for name in db.scalars(names)):
            raise HTTPException(409, "Choose a different name.")
    try:
        if current:
            row = db.get(TeachingBoard, board_id)
        else:
            row = TeachingBoard(id=board_id, kind=payload.kind)
            db.add(row)
        row.name = payload.name
        row.revision = payload.revision + 1
        set_items(db, payload)
        record(db, "update" if current else "create", row, len(payload.items))
        db.commit()
    except IntegrityError:
        # Client IDs cannot revive a deleted board or reuse another occurrence.
        db.rollback()
        raise HTTPException(409, STALE) from None
    return payload.model_copy(update={"revision": payload.revision + 1})


@router.delete("/{board_id}", status_code=204)
def remove_board(
    board_id: Key, revision: Annotated[int, Query(ge=1)], db: Session = Depends(teaching_db)
):
    row = db.get(TeachingBoard, board_id)
    if not row or row.name is None:
        raise HTTPException(404, "Teaching list unavailable.")
    if row.revision != revision:
        raise HTTPException(409, STALE)
    row.name = None
    row.revision += 1
    retire_items(
        db, select(TeachingItem.id).where(TeachingItem.board_id == board_id), permanent=True
    )
    db.execute(
        update(TeachingItem)
        .where(TeachingItem.board_id == board_id, TeachingItem.position.is_not(None))
        .values(position=None, game_id=None, film_id=None)
    )
    record(db, "delete", row, 0)
    db.commit()

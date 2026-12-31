"""A question belongs to one playlist occurrence. Player responses are never stored."""

from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import defer

from .player_review_models import TeachingQuiz
from .review_access import PrivateRoute, Review, commit
from .review_media import AnswerText, Prompt, Seconds, source, timed_source
from .teaching import Key

router = APIRouter(prefix="/api/teaching/{board_id}/items/{item_id}/quiz", route_class=PrivateRoute)
STALE = "Lesson question changed. Reload and try again."


class Quiz(BaseModel, strict=True, extra="forbid"):
    revision: int = Field(ge=0)
    question: Prompt
    seconds: Seconds
    explanation: AnswerText | None = None


class Edit(Quiz):
    explanation: AnswerText


class Attempt(BaseModel, strict=True, extra="forbid"):
    revision: int = Field(ge=1)
    answer: AnswerText


class Reveal(BaseModel):
    explanation: str


def teacher(db, *, required=False):
    actor = db.info["audit_identity"]
    if actor.staff_access or (required and not actor.can_coach):
        raise HTTPException(403, "Teaching access required.")
    return actor.can_coach


def record(db, item_id, film_id, *, reveal=True):
    options = [] if reveal else [defer(TeachingQuiz.explanation, raiseload=True)]
    row = db.get(TeachingQuiz, item_id, options=options)
    if row and row.film_id != film_id:
        raise HTTPException(409, STALE)
    return row


def visible(row, include_answer):
    if not row or not row.question:
        return None
    return Quiz(
        revision=row.revision,
        question=row.question,
        seconds=row.seconds,
        explanation=row.explanation if include_answer else None,
    )


@router.get("", response_model_exclude_none=True)
def read_quiz(board_id: Key, item_id: Key, db: Review) -> Quiz | None:
    coach = teacher(db)
    film_id, *_ = source(db, board_id=board_id, item_id=item_id)
    return visible(record(db, item_id, film_id, reveal=coach), coach)


@router.put("")
def save_quiz(board_id: Key, item_id: Key, payload: Edit, db: Review, request: Request) -> Quiz:
    teacher(db, required=True)
    film_id = timed_source(db, request, payload.seconds, board_id=board_id, item_id=item_id)
    row = record(db, item_id, film_id)
    current = visible(row, True)
    if (
        current
        and payload.revision in (0, current.revision, current.revision - 1)
        and current.model_dump(exclude={"revision"}) == payload.model_dump(exclude={"revision"})
    ):
        return current
    if payload.revision != (current.revision if current else 0):
        raise HTTPException(409, STALE)
    if row is None:
        row = TeachingQuiz(item_id=item_id, film_id=film_id, revision=0)
        db.add(row)
    row.revision += 1
    row.question = payload.question
    row.explanation = payload.explanation
    row.seconds = payload.seconds
    result = visible(row, True)
    commit(db, STALE)
    return result


@router.delete("", status_code=204)
def remove_quiz(board_id: Key, item_id: Key, db: Review, revision: int = Query(ge=1)):
    teacher(db, required=True)
    film_id, *_ = source(db, board_id=board_id, item_id=item_id)
    row = record(db, item_id, film_id)
    if row and row.question is None and row.revision == revision + 1:
        return Response(status_code=204)
    if not row or row.question is None or row.revision != revision:
        raise HTTPException(409, STALE)
    row.revision += 1
    row.question = None
    row.explanation = ""
    row.seconds = 0
    commit(db, STALE)
    return Response(status_code=204)


@router.post("/answer")
def answer_quiz(board_id: Key, item_id: Key, payload: Attempt, db: Review) -> Reveal:
    teacher(db)
    film_id, *_ = source(db, board_id=board_id, item_id=item_id)
    row = record(db, item_id, film_id)
    if not row or not row.question or row.revision != payload.revision:
        raise HTTPException(409, STALE)
    return Reveal(explanation=row.explanation)

"""A private in-app conversation between a film reviewer and their team coaches."""

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import aliased

from .account_models import User, now
from .accounts import member_label
from .player_review_models import FilmQuestion
from .models import Film
from .review_access import PrivateRoute, Review, commit
from .review_media import AnswerText, Prompt, Seconds, media, timed_source
from .teaching import Key, Source

router = APIRouter(prefix="/api", route_class=PrivateRoute)
STALE = "Question changed. Check the latest reply."


class Ask(BaseModel, strict=True, extra="forbid"):
    id: Key
    question: Prompt
    seconds: Seconds


class Reply(BaseModel, strict=True, extra="forbid"):
    answer: AnswerText


class Question(Ask):
    film_id: Source
    game_id: Source | None
    answer: str | None
    read: bool
    author: str
    answered_by: str | None
    own: bool


def reviewer(db):
    actor = db.info["audit_identity"]
    if actor.staff_access or actor.mode != "accounts" or not actor.user_id:
        raise HTTPException(403, "Signed-in team access required.")
    return actor


def questions(db, actor, question_id=None):
    author = aliased(User)
    coach = aliased(User)
    query = (
        select(FilmQuestion, Film.game_id, Film.filename, Film.status, author.name, coach.name)
        .join(Film, Film.id == FilmQuestion.film_id)
        .join(author, author.id == FilmQuestion.owner)
        .outerjoin(coach, coach.id == FilmQuestion.answered_by)
        .where(FilmQuestion.team_id == actor.team_id, Film.status.in_(("original", "ready")))
        .order_by(FilmQuestion.created_at.desc(), FilmQuestion.id)
    )
    if not actor.can_coach:
        query = query.where(FilmQuestion.owner == actor.user_id)
    if question_id:
        query = query.where(FilmQuestion.id == question_id)
    playable = {}
    for row, game_id, filename, status, owner, responder in db.execute(query):
        if row.film_id not in playable:
            playable[row.film_id] = media(row.film_id, status, filename) is not None
        if not playable[row.film_id]:
            continue
        yield (
            row,
            Question(
                id=row.id,
                film_id=row.film_id,
                game_id=game_id,
                question=row.question,
                seconds=row.seconds,
                answer=row.answer,
                read=row.read,
                author=member_label(owner, row.owner),
                answered_by=member_label(responder, row.answered_by) if row.answered_by else None,
                own=row.owner == actor.user_id,
            ),
        )


def lookup(db, actor, question_id):
    item = next(questions(db, actor, question_id), None)
    if not item:
        raise HTTPException(404, "Question unavailable.")
    return item


@router.get("/questions")
def inbox(db: Review) -> list[Question]:
    return [view for _, view in questions(db, reviewer(db))]


@router.get("/questions/{question_id}")
def get_question(question_id: Key, db: Review) -> Question:
    return lookup(db, reviewer(db), question_id)[1]


@router.post("/films/{film_id}/questions")
def ask(film_id: Source, payload: Ask, db: Review, request: Request) -> Question:
    actor = reviewer(db)
    timed_source(db, request, payload.seconds, film_id=film_id)
    existing = next(questions(db, actor, payload.id), None)
    if existing:
        row, view = existing
        if (
            view.own
            and row.film_id == film_id
            and row.question == payload.question
            and row.seconds == payload.seconds
        ):
            return view
        raise HTTPException(409, STALE)
    db.add(
        FilmQuestion(
            **payload.model_dump(),
            team_id=actor.team_id,
            film_id=film_id,
            owner=actor.user_id,
            created_at=now(),
        )
    )
    # Keep both the readback and uniqueness check under the same team lock.
    try:
        view = lookup(db, actor, payload.id)[1]
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, STALE) from None
    commit(db, STALE)
    return view


@router.put("/questions/{question_id}/reply")
def reply(question_id: Key, payload: Reply, db: Review) -> Question:
    actor = reviewer(db)
    if not actor.can_coach:
        raise HTTPException(403, "Coach access required.")
    row, view = lookup(db, actor, question_id)
    if view.own:
        raise HTTPException(403, "Ask a different coach to reply.")
    if row.answer is not None:
        if row.answered_by == actor.user_id and row.answer == payload.answer:
            return view
        raise HTTPException(409, STALE)
    row.answered_by = actor.user_id
    row.answer = payload.answer
    view.answer = row.answer
    view.answered_by = actor.member_label
    commit(db, STALE)
    return view


@router.put("/questions/{question_id}/read")
def read(question_id: Key, db: Review) -> Question:
    actor = reviewer(db)
    row, view = lookup(db, actor, question_id)
    if not view.own:
        raise HTTPException(403, "Only the author can mark a reply as read.")
    if row.answer is None:
        raise HTTPException(409, STALE)
    row.read = view.read = True
    commit(db, STALE)
    return view

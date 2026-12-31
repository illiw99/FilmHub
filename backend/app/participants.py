"""Multiple explicit roles per play, independent of user identity and roster links."""

from typing import Annotated

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, StringConstraints, model_validator
from sqlalchemy import delete, func, select, update

from .accounts import audit
from .models import Film, Game, RosterEntry
from .player_review_models import ParticipantSet, ParticipantTag, PersonalParticipant
from .review_access import PrivateRoute, Review, commit
from .teaching import Key, Source
from .template_names import label_key

router = APIRouter(prefix="/api", route_class=PrivateRoute)
STALE = "Participants changed. Reload the play."


class Tag(BaseModel, strict=True, extra="forbid"):
    player_id: Key
    role: Annotated[
        str,
        StringConstraints(
            strip_whitespace=True, min_length=1, max_length=60, pattern=r"^[^\x00-\x1f\x7f]+$"
        ),
    ]


class Play(BaseModel, strict=True, extra="forbid"):
    film_id: Source
    revision: int = Field(ge=0)
    tags: list[Tag] = Field(max_length=40)


class Edit(Play):
    game_id: Source | None
    season: str = Field(max_length=120, pattern=r"^[^\x00]*$")

    @model_validator(mode="after")
    def distinct(self):
        if len({(tag.player_id, label_key(tag.role)) for tag in self.tags}) != len(self.tags):
            raise ValueError("Choose distinct roles for each player.")
        return self


class Selection(BaseModel, strict=True, extra="forbid"):
    selection: Key | None


class Personal(Selection):
    owner: Source
    team_id: Source


class Directory(Selection):
    plays: list[Play]


def visible_player(db, key):
    return db.scalar(select(RosterEntry.id).where(RosterEntry.id == key).limit(1))


@router.get("/participants")
def participants(db: Review) -> Directory:
    actor = db.info["audit_identity"]
    selected = None
    if actor.user_id and actor.mode == "accounts":
        preference = db.get(PersonalParticipant, (actor.user_id, actor.team_id))
        if preference:
            selected = visible_player(db, preference.player_id)
    # Match the current session's season as well as the roster scope. Empty
    # sets retain a revision so a stale tab cannot put deleted tags back.
    query = (
        select(
            ParticipantSet.film_id,
            ParticipantSet.revision,
            ParticipantTag.player_id,
            ParticipantTag.role,
        )
        .join_from(ParticipantSet, Film, Film.id == ParticipantSet.film_id)
        .outerjoin(Game, Game.id == Film.game_id)
        .outerjoin(
            ParticipantTag,
            (ParticipantTag.film_id == Film.id)
            & (ParticipantTag.season == func.coalesce(Game.season, "")),
        )
        .where(Film.status != "deleting")
        .order_by(ParticipantSet.film_id, ParticipantTag.position)
    )
    plays = []
    for film_id, revision, key, role in db.execute(query):
        if not plays or plays[-1].film_id != film_id:
            plays.append(Play(film_id=film_id, revision=revision, tags=[]))
        if key:
            plays[-1].tags.append(Tag(player_id=key, role=role))
    return Directory(plays=plays, selection=selected)


@router.put("/me/participant")
def select_player(payload: Personal, db: Review) -> Selection:
    actor = db.info["audit_identity"]
    if actor.mode != "accounts" or not actor.user_id:
        raise HTTPException(403, "A signed-in film reviewer is required.")
    if (payload.owner, payload.team_id) != (actor.user_id, actor.team_id):
        raise HTTPException(409, "Active account or team changed. Reload Film Hub.")
    key = payload.selection
    if key and not visible_player(db, key):
        raise HTTPException(422, "Choose an available roster entry.")
    row = db.get(PersonalParticipant, (actor.user_id, actor.team_id))
    if row:
        if key:
            row.player_id = key
        else:
            db.delete(row)
    elif key:
        db.add(PersonalParticipant(owner=actor.user_id, team_id=actor.team_id, player_id=key))
    commit(db, "Selection changed. Reload Film Hub.")
    return Selection(selection=key)


@router.put("/films/{film_id}/participants")
def save_tags(film_id: Source, payload: Edit, db: Review) -> Play:
    actor = db.info["audit_identity"]
    if not (actor.can_coach or actor.can_edit_stats):
        raise HTTPException(403, "Play editing access required.")
    if film_id != payload.film_id:
        raise HTTPException(422, "Play ID mismatch.")
    source = db.execute(
        select(Film.game_id, func.coalesce(Game.season, ""))
        .outerjoin(Game, Game.id == Film.game_id)
        .where(Film.id == film_id, Film.status != "deleting")
    ).one_or_none()
    if not source:
        raise HTTPException(404, "Play unavailable.")
    if source != (payload.game_id, payload.season):
        raise HTTPException(409, STALE)
    row = db.get(ParticipantSet, film_id)
    revision = row.revision if row else 0
    existing = [
        Tag(player_id=key, role=role)
        for key, role in db.execute(
            select(ParticipantTag.player_id, ParticipantTag.role)
            .where(ParticipantTag.film_id == film_id, ParticipantTag.season == payload.season)
            .order_by(ParticipantTag.position)
        )
    ]
    if payload.revision in (revision, revision - 1) and existing == payload.tags:
        return Play(film_id=film_id, revision=revision, tags=existing)
    if payload.revision != revision:
        raise HTTPException(409, STALE)
    active = dict(
        db.execute(
            select(RosterEntry.id, RosterEntry.active).where(
                RosterEntry.season == payload.season,
                RosterEntry.id.in_([tag.player_id for tag in payload.tags]),
            )
        ).all()
    )
    if any(
        tag.player_id not in active or (not active[tag.player_id] and tag not in existing)
        for tag in payload.tags
    ):
        raise HTTPException(422, "Select an active player from this season.")
    if row is None:
        row = ParticipantSet(film_id=film_id)
        db.add(row)
    row.revision = revision + 1
    db.execute(delete(ParticipantTag).where(ParticipantTag.film_id == film_id))
    db.add_all(
        ParticipantTag(film_id=film_id, position=i, season=payload.season, **tag.model_dump())
        for i, tag in enumerate(payload.tags)
    )
    audit(
        db,
        actor.user_id or actor.username,
        "film.participants.update",
        film_id,
        actor.team_id,
        actor_name=actor.username,
        details={"revision": row.revision, "tag_count": len(payload.tags)},
    )
    result = Play(film_id=film_id, revision=row.revision, tags=payload.tags)
    commit(db, STALE)
    return result


def detach_tags(db, film_ids):
    # The caller holds the team lock and has checked these source film IDs.
    tags = ParticipantTag.__table__
    sets = ParticipantSet.__table__
    db.execute(delete(tags).where(tags.c.film_id.in_(film_ids)))
    db.execute(
        update(sets).where(sets.c.film_id.in_(film_ids)).values(revision=sets.c.revision + 1)
    )

"""Request-scoped ORM isolation; workers operate on explicit global jobs."""

from fastapi import Depends, HTTPException, Request
from sqlalchemy import event, select
from sqlalchemy.orm import Session, configure_mappers, with_loader_criteria
from .accounts import (
    Identity,
    can_edit_stats,
    effective_teams,
    identity,
    lock_club_grant,
    lock_team_for_reference,
)
from .db import get_db as raw_db
from .staff_access import staff_access
from .team_memberships import lock_selection
from .player_review_models import (
    FilmQuestion,
    ParticipantSet,
    ParticipantTag,
    PersonalParticipant,
    TeachingQuiz,
)
from .models import (
    TEAM_CONTENT,
    Clip,
    Comment,
    DrawingScene,
    Film,
    FilmPlayerLink,
    Game,
    GameMatchup,
    Opponent,
    PlayField,
    PossessionPlay,
    PossessionSheet,
    TeamMetric,
    TeamTemplate,
    TeachingBoard,
    TeachingItem,
    PlayPreset,
    PlaybookOption,
    FilterPreset,
    RosterEntry,
    RosterPlayer,
    outside_session_trash,
)

SCOPED_RECORDS = (*TEAM_CONTENT, TeachingBoard)


@event.listens_for(Session, "do_orm_execute")
def scope_reads(state):
    team = state.session.info.get("team_id")
    if team:
        for model in SCOPED_RECORDS:
            state.statement = state.statement.options(
                with_loader_criteria(model, model.team_id == team, include_aliases=True)
            )
        boards = select(TeachingBoard.id).where(TeachingBoard.team_id == team).correlate(None)
        players = select(RosterPlayer.id).where(RosterPlayer.team_id == team).correlate(None)
        visible_films = select(Film.id).where(Film.status != "deleting").correlate(None)
        actor = state.session.info.get("audit_identity")
        owner = actor.user_id if actor else None
        inbox = (FilmQuestion.team_id == team) & FilmQuestion.film_id.in_(visible_films)
        if not actor or actor.staff_access or not owner:
            inbox = False
        elif not actor.can_coach:
            inbox &= FilmQuestion.owner == owner
        state.statement = state.statement.options(
            with_loader_criteria(FilmQuestion, inbox, include_aliases=True),
            with_loader_criteria(
                PersonalParticipant,
                (PersonalParticipant.team_id == team) & (PersonalParticipant.owner == owner),
                include_aliases=True,
            ),
            with_loader_criteria(
                ParticipantSet, ParticipantSet.film_id.in_(visible_films), include_aliases=True
            ),
            with_loader_criteria(
                ParticipantTag,
                ParticipantTag.film_id.in_(visible_films) & ParticipantTag.player_id.in_(players),
                include_aliases=True,
            ),
            with_loader_criteria(
                TeachingQuiz,
                TeachingQuiz.film_id.in_(visible_films)
                & TeachingQuiz.item_id.in_(select(TeachingItem.id).correlate(None)),
                include_aliases=True,
            ),
            with_loader_criteria(
                GameMatchup,
                GameMatchup.id.in_(select(Game.id).correlate(None)),
                include_aliases=True,
            ),
            with_loader_criteria(
                PossessionSheet,
                PossessionSheet.game_id.in_(select(Game.id).correlate(None)),
                include_aliases=True,
            ),
            with_loader_criteria(
                PossessionPlay,
                PossessionPlay.film_id.in_(select(Film.id).correlate(None)),
                include_aliases=True,
            ),
            with_loader_criteria(RosterEntry, RosterEntry.id.in_(players), include_aliases=True),
            with_loader_criteria(
                FilmPlayerLink, FilmPlayerLink.player_id.in_(players), include_aliases=True
            ),
            with_loader_criteria(
                TeachingItem, TeachingItem.board_id.in_(boards), include_aliases=True
            ),
        )

        if not state.session.info.get("session_trash"):
            state.statement = state.statement.options(
                with_loader_criteria(Game, Game.deleted_at.is_(None), include_aliases=True),
                with_loader_criteria(Film, outside_session_trash(), include_aliases=True),
            )
        scope = state.session.info.get("staff_access")
        if scope is not None:
            seasons = (
                select(Game.season)
                .where(Game.team_id == team, Game.deleted_at.is_(None), Game.id.in_(scope.game_ids))
                .correlate(None)
            )
            state.statement = state.statement.options(
                with_loader_criteria(
                    RosterEntry, RosterEntry.season.in_(seasons), include_aliases=True
                ),
                with_loader_criteria(Game, Game.id.in_(scope.game_ids), include_aliases=True),
                with_loader_criteria(Film, Film.game_id.in_(scope.game_ids), include_aliases=True),
            )
            # A coach can reassign a play after the parent check but before its
            # child query. Require the same visible parent in both statements.
            visible = select(Film.id)
            for child in (Clip, Comment, DrawingScene, FilmPlayerLink):
                state.statement = state.statement.options(
                    with_loader_criteria(child, child.film_id.in_(visible), include_aliases=True)
                )


@event.listens_for(Session, "before_flush")
def scope_writes(db, context, instances):
    team = db.info.get("team_id")
    if team:
        for obj in db.new:
            if isinstance(obj, SCOPED_RECORDS):
                obj.team_id = team
        for obj in db.dirty:
            if isinstance(obj, SCOPED_RECORDS) and obj.team_id != team:
                raise HTTPException(404, "Record not found.")
        scope = db.info.get("staff_access")
        if scope is not None:
            for obj in (*db.new, *db.dirty):
                if isinstance(obj, Film) and obj.game_id not in scope.game_ids:
                    raise HTTPException(404, "Session not found.")


def get_db(request: Request, user: Identity = Depends(identity), db: Session = Depends(raw_db)):
    if user.upload_only:
        raise HTTPException(403, "Film review access required.")
    return scoped_db(request, user, db, session_trash=False)


def upload_db(request: Request, user: Identity = Depends(identity), db: Session = Depends(raw_db)):
    """Only session selection and direct upload may use this dependency."""
    return scoped_db(request, user, db, session_trash=False)


def configuration_db(
    request: Request, user: Identity = Depends(identity), db: Session = Depends(raw_db)
):
    # Serializes changes to definitions, aliases and availability with film writes.
    if not user.can_coach:
        raise HTTPException(403, "Coach access required.")
    return scoped_db(request, user, db, session_trash=False, exclusive=True)


def scoped_db(request, user, db, *, session_trash, exclusive=False, verify_session=False):
    if not user.team_id:
        raise HTTPException(403, "Team membership required.")
    writing = request.method not in {"GET", "HEAD", "OPTIONS"}
    # Trash/restore serialize with transfers, team removal, worker claims and
    # every library writer (including proxy uploads). Never upgrade a shared
    # lock: acquire the required mode before inspecting any games or films.
    exclusive = exclusive or session_trash
    # A player may be narrowed from full access to an empty scope between
    # authentication and this request. Recheck under the same lock as grants.
    recheck = user.mode == "accounts" and (verify_session or writing or user.role == "player")
    if recheck and not exclusive:
        team = lock_team_for_reference(db, user.team_id)
    else:
        query = select(Team).where(Team.id == user.team_id)
        if writing:
            query = query.with_for_update(read=not exclusive, key_share=not exclusive)
        team = db.scalar(query)
        if team and team.deleted_at is not None:
            raise HTTPException(403, "Team membership required.")
    if recheck:
        if not team:
            raise HTTPException(409, "Active team changed. Reload Film Hub.")
        if verify_session or (writing and user.staff_access is not None):
            lock_selection(db, request, user)
        if user.role == "manager":
            lock_club_grant(db, user, team)
        current = db.execute(effective_teams(user.user_id).where(Team.id == user.team_id)).first()
        if (
            not current
            or current.role != user.role
            or can_edit_stats(current) != user.can_edit_stats
            or staff_access(db, current) != user.staff_access
        ):
            raise HTTPException(409, "Active team changed. Reload Film Hub.")
    db.info["session_trash"] = session_trash
    db.info["staff_access"] = user.staff_access
    db.info["team_id"] = user.team_id
    db.info["audit_identity"] = user
    return db


# Capture user-initiated ORM writes in the same transaction as the change.  The
# allowlist deliberately excludes account credentials, sessions and token data.
from datetime import date, datetime
from sqlalchemy import inspect
from .accounts import audit
from .account_models import Team, User, Membership, Audit, ORGANIZATION_AUDIT_PREFIXES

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
        "custom_fields",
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
        "home_team",
        "away_team",
        "event",
        "participants",
        "season",
        "week",
        "played_on",
        "notes",
        "tags",
    },
    # Never copy free-form searches or filter values into audit history.
    FilterPreset: {"name", "revision"},
    TeamMetric: {"name", "revision"},
    Opponent: {"name", "revision"},
    GameMatchup: {"home_id", "away_id", "offense_id", "revision"},
    PlayField: {"label", "kind", "version", "options"},
    TeamTemplate: {"revision", "season"},
    RosterPlayer: set(),
    PlayPreset: {"unit", "name", "fields", "position"},
    PlaybookOption: {"field", "value"},
    Clip: {"film_id", "title", "start_seconds", "end_seconds", "tag", "notes"},
    Comment: {"film_id", "author", "body"},
    # Team and organization provisioning record explicit, semantic events,
    # including branding, transfers and deletion, in their own transactions.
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
for model in (*TEAM_CONTENT, Membership):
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
            action = "delete" if isinstance(obj, TeamMetric) and obj.name is None else operation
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
                f"{obj.__tablename__}.{action}",
                obj.id,
                None
                if isinstance(obj, User)
                else getattr(obj, "team_id", None) or db.info.get("team_id") or actor.team_id,
                actor_name=actor.username,
                details={"changes": changes},
            )


@event.listens_for(Session, "before_flush")
def attribute_organization(db, context, instances):
    """Stamp the team's organization once, including worker and manual audit entries.

    Resolve all teams in this flush together. New and moved Team instances can
    already have a different owner from the value still in the database.
    """
    events = [
        item
        for item in db.new
        if isinstance(item, Audit)
        and item.team_id
        and not item.organization_id
        and item.action.startswith(ORGANIZATION_AUDIT_PREFIXES)
    ]
    if not events:
        return
    ids = {item.team_id for item in events}
    owners = dict(db.execute(select(Team.id, Team.organization_id).where(Team.id.in_(ids))).all())
    for item in (*db.new, *db.dirty):
        if isinstance(item, Team):
            owners[item.id] = item.organization_id
    for item in events:
        item.organization_id = owners.get(item.team_id)

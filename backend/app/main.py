from sqlalchemy.exc import IntegrityError
from contextlib import asynccontextmanager
from datetime import date, datetime
from hashlib import sha256
from pathlib import Path
from stat import S_ISREG
from typing import BinaryIO, Literal
from uuid import uuid4
from collections.abc import Callable

from fastapi import (
    APIRouter,
    Depends,
    FastAPI,
    File,
    Form,
    HTTPException,
    UploadFile,
    Request,
    Response,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from sqlalchemy import delete, func, select, text, update
from sqlalchemy.orm import Session, selectinload

from . import config, pcloud
from .db import engine, get_db as health_db
from .health_alerts import monitoring
from .models import Clip, Comment, Film, FilmPlayerLink, Game, PlayPreset, PlaybookOption


@asynccontextmanager
async def lifespan(app: FastAPI):
    config.MEDIA_ROOT.mkdir(parents=True, exist_ok=True)
    async with monitoring():
        yield
    engine.dispose()


app = FastAPI(title="Film Hub", version="0.1.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=config.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "PATCH"],
    allow_headers=["Content-Type", "Range", "X-Filmhub-Team"],
    expose_headers=["Content-Range", "Accept-Ranges"],
)

from .accounts import (
    Identity,
    identity,
    profile_identity,
    router as account_router,
    audit,
    PrivateValidationRoute,
)
from .avatars import router as avatar_router
from .team_access import configuration_db, get_db, upload_db
from .staff import router as staff_router
from .workspaces import router as workspaces_router
from .desk import router as desk_router
from .teaching import router as teaching_router
from .presentations import router as presentation_router
from .remote import router as remote_router
from . import roster
from .playback import playback_path
from .account_models import PersonalDesk
from .desk_history import forget_last
from .template_names import check_call_name, check_call_removal
from .templates import router as templates_router
from .play_fields import FieldPatch, FieldValue, router as play_fields_router, validate_values


def coach(user: Identity = Depends(identity)):
    if not user.can_coach:
        raise HTTPException(403, "Coach access required.")
    return user


api = APIRouter(dependencies=[Depends(identity)])


cloud = APIRouter(
    prefix="/api/pcloud", route_class=PrivateValidationRoute, dependencies=[Depends(coach)]
)


@cloud.post("/resolve")
def resolve_pcloud_link(payload: pcloud.Share, response: Response):
    response.headers["Cache-Control"] = "private, no-store"
    return pcloud.resolve(payload)


@api.get("/api/me", response_model=Identity)
def me(user: Identity = Depends(identity), db: Session = Depends(health_db)):
    return profile_identity(user, db)


def lock_order(db: Session):
    # One transaction lock covers upload, reassignment, and complete permutations.
    if db.get_bind().dialect.name == "postgresql":
        db.execute(text("SELECT pg_advisory_xact_lock(72410651)"))


def append_position(db: Session, game_id: str | None):
    return (db.scalar(select(func.max(Film.position)).where(Film.game_id == game_id)) or 0) + 1


class FilmOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    title: str
    opponent: str
    notes: str
    game_id: str | None
    position: int
    down: int | None
    distance: int | None
    formation: str
    offense_call: str
    defense_call: str
    result: str
    pass_outcome: Literal["complete", "incomplete", "intercepted", "non_attempt"] | None
    scout: dict[str, str]
    custom_fields: dict[str, FieldValue]
    player_links: dict[str, str]
    tags: list[str]
    comment: str
    size_bytes: int
    status: str
    processing_error: str
    processing_progress: float | None
    created_at: datetime


class DuplicateFilm(FilmOut):
    duplicate: Literal[True] = True


@app.get("/health/live")
def live():
    return {"status": "ok"}


@app.get("/health/ready")
def ready(db: Session = Depends(health_db)):
    try:
        db.execute(select(Film).limit(0))
        db.execute(select(Clip).limit(0))
        db.execute(select(Game).limit(0))
        db.execute(select(Comment).limit(0))
        probe = config.MEDIA_ROOT / f".health-{uuid4()}"
        probe.write_bytes(b"")
        probe.unlink()
    except Exception:
        return JSONResponse(status_code=503, content={"status": "not_ready"})
    return {"status": "ready"}


class GameInput(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=120)
    opponent: str = Field(default="", max_length=120)
    # Two short names plus " vs " fit the existing 120-character title.
    home_team: str = Field(default="", max_length=58)
    away_team: str = Field(default="", max_length=58)
    session_type: Literal["match", "training", "camp", "scout", "other"] = "match"
    event: str = Field(default="", max_length=120)
    participants: str = Field(default="", max_length=240)
    season: str = Field(default="", max_length=120)
    week: int | None = Field(default=None, ge=1, le=999, strict=True)
    played_on: date | None = None
    notes: str = Field(default="", max_length=4000)
    tags: list[str] = Field(default_factory=list)

    @field_validator(
        "title",
        "opponent",
        "home_team",
        "away_team",
        "event",
        "participants",
        "season",
        "notes",
        mode="before",
    )
    @classmethod
    def strip_text(cls, value):
        return value.strip() if isinstance(value, str) else value

    @field_validator("tags")
    @classmethod
    def normalize_tags(cls, values):
        result, seen = [], set()
        for value in values:
            value = value.strip()
            if len(value) > 40:
                raise ValueError("Tags must be at most 40 characters.")
            if value and value.casefold() not in seen:
                result.append(value)
                seen.add(value.casefold())
        if len(result) > 20:
            raise ValueError("At most 20 tags are allowed.")
        return result

    def game_fields(self, previous: Game | None = None):
        data = self.model_dump()
        has_sides = bool({"home_team", "away_team"} & self.model_fields_set)
        if previous:
            if "season" not in self.model_fields_set:
                data["season"] = previous.season
            if "week" not in self.model_fields_set:
                data["week"] = previous.week
            if previous.home_team and "session_type" not in self.model_fields_set:
                data["session_type"] = previous.session_type
            if previous.session_type == data["session_type"] and not has_sides:
                # An older editor cannot round-trip structured short names.
                data["home_team"], data["away_team"] = previous.home_team, previous.away_team
                if previous.home_team and not self.title:
                    data["title"] = previous.title

        home, away = data["home_team"], data["away_team"]
        matchup = data["session_type"] in {"match", "scout"}
        if home or away:
            if not matchup or not (home and away):
                raise HTTPException(422, "Provide both teams for a Match or Scout session.")
            data["title"] = data["title"] or f"{home} vs {away}"
        elif (
            matchup
            and has_sides
            and not (
                previous
                and previous.session_type == data["session_type"]
                and not previous.home_team
            )
        ):
            # Legacy title-only matchups can still be edited without inventing names.
            raise HTTPException(422, "Provide both team names.")
        if data["title"] is None:
            parts = [
                self.event,
                self.participants,
                self.played_on.isoformat() if self.played_on else "",
            ]
            data["title"] = (
                " · ".join(part for part in parts if part) or self.session_type.title()
            )[:120]
        return data


class GameOut(GameInput):
    model_config = ConfigDict(from_attributes=True)
    id: str
    created_at: datetime


class UploadGame(BaseModel):
    id: str
    title: str
    played_on: date | None


@api.get("/api/games", response_model=list[GameOut | UploadGame])
def list_games(db: Session = Depends(upload_db), user: Identity = Depends(identity)):
    if user.upload_only:
        return (
            db.execute(
                select(Game.id, Game.title, Game.played_on).order_by(
                    Game.created_at.desc(), Game.id
                )
            )
            .mappings()
            .all()
        )
    return db.scalars(select(Game).order_by(Game.created_at.desc(), Game.id)).all()


class PlayPresetInput(BaseModel):
    unit: Literal["O", "D"]
    name: str = Field(min_length=1, max_length=120)
    fields: dict[str, str] = Field(default_factory=dict)
    position: int = Field(default=0, ge=0)

    @field_validator("name")
    @classmethod
    def strip_name(cls, value):
        value = value.strip()
        if not value:
            raise ValueError("Preset name must not be blank.")
        return value

    @field_validator("fields")
    @classmethod
    def valid_fields(cls, fields):
        limits = {
            "formation": 120,
            "offense_call": 120,
            "defense_call": 120,
            "alignment": 120,
            "coverage": 120,
            "blitz": 120,
            "modifier": 120,
            "side": 120,
            "receiver": 120,
            "result": 120,
            "position": 120,
            "motion": 120,
            "assignment": 120,
        }
        if any(
            key not in limits or len(value) > limits.get(key, 0) for key, value in fields.items()
        ):
            raise ValueError("Preset fields are invalid.")
        return {key: value.strip() for key, value in fields.items()}

    @model_validator(mode="after")
    def valid_side(self):
        if self.fields.get("side", "") not in {"", "Left", "Right"}:
            raise ValueError("Side must be Left, Right, or empty.")
        return self


class PlayPresetOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    unit: str
    name: str
    fields: dict[str, str]
    position: int


@api.get("/api/playbook", response_model=list[PlayPresetOut])
def list_playbook(db: Session = Depends(get_db)):
    return db.scalars(
        select(PlayPreset).order_by(PlayPreset.unit, PlayPreset.position, PlayPreset.name)
    ).all()


@api.post(
    "/api/playbook", response_model=PlayPresetOut, status_code=201, dependencies=[Depends(coach)]
)
def create_play_preset(payload: PlayPresetInput, db: Session = Depends(get_db)):
    preset = PlayPreset(id=str(uuid4()), **payload.model_dump())
    db.add(preset)
    db.commit()
    db.refresh(preset)
    return preset


@api.put("/api/playbook/{preset_id}", response_model=PlayPresetOut, dependencies=[Depends(coach)])
def update_play_preset(preset_id: str, payload: PlayPresetInput, db: Session = Depends(get_db)):
    preset = db.get(PlayPreset, preset_id)
    if preset is None:
        raise HTTPException(404, "Play preset not found.")
    for key, value in payload.model_dump().items():
        setattr(preset, key, value)
    db.commit()
    db.refresh(preset)
    return preset


@api.delete("/api/playbook/{preset_id}", status_code=204, dependencies=[Depends(coach)])
def delete_play_preset(preset_id: str, db: Session = Depends(get_db)):
    preset = db.get(PlayPreset, preset_id)
    if preset is None:
        raise HTTPException(404, "Play preset not found.")
    db.delete(preset)
    db.commit()


class PlaybookOptionInput(BaseModel):
    field: Literal[
        "formation",
        "motion",
        "offense_call",
        "defense_call",
        "coverage",
        "modifier",
        "result",
        "quarterback",
        "receiver",
        "position",
        "alignment",
        "blitz",
        "assignment",
        "season",
    ]
    value: str = Field(min_length=1, max_length=120)

    @field_validator("value")
    @classmethod
    def strip_value(cls, value):
        value = value.strip()
        if not value:
            raise ValueError("Value must not be blank.")
        return value


class PlaybookOptionOut(PlaybookOptionInput):
    model_config = ConfigDict(from_attributes=True)
    id: str


@api.get("/api/playbook-options", response_model=list[PlaybookOptionOut])
def list_playbook_options(field: Literal["season"] | None = None, db: Session = Depends(get_db)):
    # Keep season choices out of play logging, including in older clients.
    scope = PlaybookOption.field == "season" if field else PlaybookOption.field != "season"
    return db.scalars(
        select(PlaybookOption).where(scope).order_by(PlaybookOption.field, PlaybookOption.value)
    ).all()


def ensure_choice(db: Session, field: str, value: str):
    key = value.casefold() if field == "season" else None
    lookup = select(PlaybookOption).where(
        PlaybookOption.field == field,
        PlaybookOption.season_key == key if key else PlaybookOption.value == value,
    )
    existing = db.scalar(lookup)
    if existing:
        return existing
    check_call_name(db, field, value)
    option = PlaybookOption(id=str(uuid4()), field=field, value=value, season_key=key)
    # SQLite's legacy transaction mode does not start a transaction for SELECT.
    # An outer BEGIN keeps releasing the first savepoint from committing the choice
    # (and its audit entry) independently of the session being saved.
    connection = db.connection()
    if (
        connection.dialect.name == "sqlite"
        and not connection.connection.driver_connection.in_transaction
    ):
        connection.exec_driver_sql("BEGIN")
    try:
        # A concurrent creator may win. Only roll back this insert, not the game.
        with db.begin_nested():
            db.add(option)
            db.flush()
    except IntegrityError:
        existing = db.scalar(lookup)
        if not existing:
            raise
        return existing
    return option


@api.post("/api/playbook-options", response_model=PlaybookOptionOut)
def add_playbook_option(payload: PlaybookOptionInput, db: Session = Depends(configuration_db)):
    option = ensure_choice(db, payload.field, payload.value)
    db.commit()
    db.refresh(option)
    return option


@api.delete("/api/playbook-options/{option_id}", status_code=204)
def delete_playbook_option(option_id: str, db: Session = Depends(configuration_db)):
    option = db.get(PlaybookOption, option_id)
    if option is None:
        raise HTTPException(404, "Playbook option not found.")
    check_call_removal(db, option)
    db.delete(option)
    db.commit()


@api.post("/api/games", response_model=GameOut, status_code=201, dependencies=[Depends(coach)])
def create_game(payload: GameInput, db: Session = Depends(get_db)):
    data = payload.game_fields()
    if data["season"]:
        data["season"] = ensure_choice(db, "season", data["season"]).value
    game = Game(id=str(uuid4()), **data)
    db.add(game)
    db.commit()
    db.refresh(game)
    return game


@api.put("/api/games/{game_id}", response_model=GameOut, dependencies=[Depends(coach)])
def update_game(game_id: str, payload: GameInput, db: Session = Depends(configuration_db)):
    game = db.get(Game, game_id)
    if game is None:
        raise HTTPException(404, "Game not found.")
    data = payload.game_fields(game)
    if data["season"] and data["season"] != game.season:
        data["season"] = ensure_choice(db, "season", data["season"]).value
    if data["season"] != game.season:
        db.execute(
            delete(FilmPlayerLink).where(
                FilmPlayerLink.film_id.in_(select(Film.id).where(Film.game_id == game.id))
            )
        )
    for key, value in data.items():
        setattr(game, key, value)
    db.commit()
    db.refresh(game)
    return game


class AssignSessionInput(BaseModel):
    game_id: str = Field(min_length=1, max_length=36)
    film_ids: list[str] = Field(min_length=1, max_length=1000)

    @field_validator("film_ids")
    @classmethod
    def unique_ids(cls, values):
        if any(not value.strip() or len(value) > 36 for value in values) or len(set(values)) != len(
            values
        ):
            raise ValueError("Film ids must be nonempty and unique.")
        return values


@api.post("/api/films/assign-session", response_model=list[FilmOut], dependencies=[Depends(coach)])
def assign_session(payload: AssignSessionInput, db: Session = Depends(configuration_db)):
    lock_order(db)
    if db.get(Game, payload.game_id) is None:
        raise HTTPException(404, "Game not found.")
    films = db.scalars(
        select(Film)
        .where(Film.id.in_(payload.film_ids))
        .options(selectinload(Film.participants))
        .order_by(Film.position, Film.created_at, Film.id)
    ).all()
    if len(films) != len(payload.film_ids):
        raise HTTPException(404, "Film not found.")
    if any(film.status == "deleting" for film in films):
        raise HTTPException(409, "A selected film is being deleted.")
    position = append_position(db, payload.game_id)
    moved = []
    for film in films:
        if film.game_id != payload.game_id:
            moved.append(film.id)
            film.participants.clear()
            film.game_id = payload.game_id
            film.position = position
            position += 1
    if moved:
        forget_last(db, PersonalDesk.team_id == db.info["team_id"], PersonalDesk.last.in_(moved))
    result = [FilmOut.model_validate(film) for film in films]
    db.commit()
    return result


class FilmGameInput(BaseModel):
    game_id: str | None


@api.post("/api/films/{film_id}/game", response_model=FilmOut, dependencies=[Depends(coach)])
def assign_film_game(film_id: str, payload: FilmGameInput, db: Session = Depends(configuration_db)):
    lock_order(db)
    film = db.get(Film, film_id)
    if film is None:
        raise HTTPException(404, "Film not found.")
    if film.status == "deleting":
        raise HTTPException(409, "Film is being deleted.")
    if payload.game_id is not None and db.get(Game, payload.game_id) is None:
        raise HTTPException(404, "Game not found.")
    if film.game_id != payload.game_id:
        film.position = append_position(db, payload.game_id)
        film.participants.clear()
        film.game_id = payload.game_id
        forget_last(db, PersonalDesk.team_id == film.team_id, PersonalDesk.last == film.id)
    db.commit()
    db.refresh(film)
    return film


class FilmMetadataInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str | None = Field(default=None, min_length=1, max_length=120)
    pass_outcome: Literal["complete", "incomplete", "intercepted", "non_attempt"] | None = None
    down: int | None = Field(
        default=None, ge=0, le=4, strict=True, description="0 = PAT; 1–4 = down"
    )
    distance: int | None = Field(default=None, ge=0, le=2147483647, strict=True)
    formation: str = Field(default="", max_length=120)
    offense_call: str = Field(default="", max_length=120)
    defense_call: str = Field(default="", max_length=120)
    result: str = Field(default="", max_length=120)
    scout: dict[str, str] = Field(default_factory=dict)
    custom_fields: FieldPatch = Field(default_factory=dict)
    player_links: roster.LinkPatch = Field(default_factory=dict)
    expected_players: dict[roster.Role, roster.ExpectedPlayer] = Field(
        default_factory=dict, max_length=502
    )
    tags: list[str] = Field(default_factory=list)
    comment: str = Field(default="", max_length=4000)

    @model_validator(mode="after")
    def matching_players(self):
        explicit = self.model_fields_set & {"player_links", "expected_players"}
        if len(explicit) == 1 or self.player_links.keys() != self.expected_players.keys():
            raise ValueError("Each player link requires the original participant.")
        return self

    @field_validator(
        "title", "formation", "offense_call", "defense_call", "result", "comment", mode="before"
    )
    @classmethod
    def strip_text(cls, value):
        return value.strip() if isinstance(value, str) else value

    @field_validator("title")
    @classmethod
    def nonblank_title(cls, value):
        if value is None or not value.strip():
            raise ValueError("Title must not be blank.")
        return value

    @field_validator("scout", mode="before")
    @classmethod
    def validate_scout(cls, value):
        if not isinstance(value, dict):
            raise ValueError("Scout metadata must be an object.")
        limits = {
            "unit": 120,
            "situation": 120,
            "distance_band": 120,
            "line_to_gain": 120,
            "side": 120,
            "modifier": 120,
            "quarterback": 120,
            "receiver": 120,
            "position": 120,
            "alignment": 120,
            "coverage": 120,
            "blitz": 120,
            "defense_note": 4000,
            "motion": 120,
            "assignment": 120,
        }
        unknown = value.keys() - limits.keys()
        if unknown:
            raise ValueError(f"Unknown scout fields: {', '.join(sorted(unknown))}.")
        result = {}
        for key, text_value in value.items():
            if not isinstance(text_value, str):
                raise ValueError("Scout values must be strings.")
            text_value = text_value.strip()
            if len(text_value) > limits[key]:
                raise ValueError(f"Scout field {key} is too long.")
            if key == "unit" and text_value not in {"", "O", "D"}:
                raise ValueError("Unit must be O, D, or empty.")
            if key == "side" and text_value not in {"", "Left", "Right"}:
                raise ValueError("Side must be Left, Right, or empty.")
            result[key] = text_value
        return result

    @field_validator("tags")
    @classmethod
    def normalize_tags(cls, values):
        return GameInput.normalize_tags(values)


def editable_film(db: Session, film_id: str) -> Film:
    # The deletion request and worker both lock this row. Hold the same lock
    # until commit so a child write cannot outlive the parent status check.
    film = db.scalar(
        select(Film)
        .where(Film.id == film_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if film is None:
        raise HTTPException(404, "Film not found.")
    if film.status == "deleting":
        raise HTTPException(409, "Film is being deleted.")
    return film


@api.patch("/api/films/{film_id}", response_model=FilmOut)
def update_film_metadata(
    film_id: str,
    payload: FilmMetadataInput,
    request: Request,
    db: Session = Depends(roster.metadata_db),
    user: Identity = Depends(identity),
):
    if not user.can_coach and (not user.can_edit_stats or "title" in payload.model_fields_set):
        raise HTTPException(403, "Play editing access required.")
    if "player_links" in payload.model_fields_set:
        roster.require_team(request, user)
    film = editable_film(db, film_id)
    season = roster.check_participants(db, film, payload)
    values = payload.model_dump(exclude_unset=True, exclude={"player_links", "expected_players"})
    validate_values(db, payload.custom_fields, film=film)
    # Compare against the locked row using the same normalization as play-result.ts.
    # A legacy classification only applies to the result it was recorded for.
    if (
        film.pass_outcome is not None
        and "result" in values
        and "pass_outcome" not in values
        and " ".join(values["result"].split()).lower() != " ".join(film.result.split()).lower()
    ):
        values["pass_outcome"] = None
    changes = {}
    for key, value in values.items():
        if key in {"scout", "custom_fields"}:
            original = getattr(film, key)
            updated = dict(original)
            # Legacy scout values clear with ""; typed values only clear with null.
            unset = "" if key == "scout" else None
            for field, new_value in value.items():
                old_value = updated.get(field, unset)
                if new_value == old_value:
                    continue
                changes[f"{key}.{field}"] = {"before": old_value, "after": new_value}
                if new_value == unset:
                    updated.pop(field, None)
                else:
                    updated[field] = new_value
            if updated != original:
                setattr(film, key, updated)
            continue
        before = getattr(film, key)
        if before != value:
            changes[key] = {"before": before, "after": value}
            setattr(film, key, value)
    with db.no_autoflush:
        roster.patch_links(db, film, payload.player_links, changes, season)
    if changes:
        audit(
            db,
            user.user_id or user.username,
            "film.metadata.update",
            film.id,
            film.team_id,
            actor_name=user.username,
            details={"title": film.title, "game_id": film.game_id, "changes": changes},
        )
    result = FilmOut.model_validate(film)
    db.commit()
    return result


@api.post("/api/roster/match", response_model=list[FilmOut])
def match_players(payload: roster.Match, db: Session = Depends(roster.roster_db)):
    result = [FilmOut.model_validate(film) for film in roster.match_plays(db, payload)]
    db.commit()
    return result


@api.get("/api/films", response_model=list[FilmOut])
def list_films(db: Session = Depends(get_db)):
    return db.scalars(
        select(Film)
        .options(selectinload(Film.participants))
        .order_by(Film.game_id, Film.position, Film.created_at, Film.id)
    ).all()


class UploadReceipt(BaseModel):
    game_id: str
    duplicate: bool


async def uploader(request: Request, user: Identity = Depends(identity)):
    if user.can_coach:
        return user
    if not user.upload_only:
        raise HTTPException(403, "Upload access required.")
    form = await request.form()
    if form.keys() - {"game_id", "title", "video", "skip_duplicates"}:
        raise HTTPException(403, "Only video uploads are permitted.")
    return user


@api.post(
    "/api/films",
    response_model=FilmOut | UploadReceipt,
    status_code=201,
    responses={200: {"model": DuplicateFilm | UploadReceipt}},
)
def upload_film(
    title: str = Form(..., min_length=1, max_length=120),
    opponent: str = Form("", max_length=120),
    notes: str = Form("", max_length=4000),
    game_id: str | None = Form(None),
    video: UploadFile = File(...),
    skip_duplicates: bool = Form(False),
    db: Session = Depends(upload_db),
    user: Identity = Depends(uploader),
):
    title = title.strip()
    if not title:
        raise HTTPException(422, "Please enter a title.")
    game_id = game_id or None
    if user.upload_only and not game_id:
        raise HTTPException(403, "An assigned session is required.")
    if game_id is not None and db.get(Game, game_id) is None:
        raise HTTPException(404, "Game not found.")
    extensions = {"video/mp4": ".mp4", "video/webm": ".webm"}
    suffix = extensions.get(video.content_type or "")
    if not suffix or Path(video.filename or "").suffix.lower() != suffix:
        raise HTTPException(415, "Use an MP4 or WebM video with the matching file type.")

    def write_to(target: BinaryIO):
        digest = sha256()
        while chunk := video.file.read(1024 * 1024):
            if target.tell() + len(chunk) > config.MAX_UPLOAD_BYTES:
                raise HTTPException(413, "Video exceeds the configured upload limit.")
            target.write(chunk)
            digest.update(chunk)
        return digest.hexdigest()

    try:
        return save_video(
            db,
            user,
            game_id,
            title,
            video.filename or "",
            video.content_type,
            suffix,
            write_to,
            opponent.strip(),
            notes.strip(),
            skip_duplicates=skip_duplicates,
        )
    finally:
        video.file.close()


@cloud.post(
    "/import", response_model=FilmOut, status_code=201, responses={200: {"model": DuplicateFilm}}
)
def import_pcloud_video(
    payload: pcloud.Import,
    request: Request,
    db: Session = Depends(get_db),
    user: Identity = Depends(coach),
):
    if payload.game_id is not None and db.get(Game, payload.game_id) is None:
        raise HTTPException(404, "Game not found.")
    # Don't hold a database connection or team lock during a remote transfer.
    db.rollback()
    with pcloud.download(payload) as (filename, write_to):
        suffix = Path(filename).suffix.lower()
        title = Path(filename).stem.strip()[:120] or "Untitled play"
        return save_video(
            db,
            user,
            payload.game_id,
            title,
            filename,
            pcloud.TYPES[suffix],
            suffix,
            write_to,
            revalidate=request,
            skip_duplicates=payload.skip_duplicates,
        )


def intact_original(film: Film, size: int) -> bool:
    # Never discard the replacement on the strength of a stale database row.
    if Path(film.filename).name != film.filename or film.filename in {".", ".."}:
        return False
    try:
        info = (config.MEDIA_ROOT / film.filename).lstat()
    except (OSError, ValueError):
        return False
    return S_ISREG(info.st_mode) and info.st_size == film.size_bytes == size


def save_video(
    db: Session,
    user: Identity,
    game_id: str | None,
    title: str,
    original: str,
    content_type: str,
    suffix: str,
    write_to: Callable[[BinaryIO], str],
    opponent: str = "",
    notes: str = "",
    *,
    revalidate: Request | None = None,
    skip_duplicates: bool,
):
    film_id = str(uuid4())
    path = config.MEDIA_ROOT / (film_id + suffix)
    created = False
    try:
        with path.open("xb") as target:
            created = True
            digest = write_to(target)
            size = target.tell()
        if size == 0:
            raise HTTPException(422, "The video file is empty.")
        if revalidate is not None:
            current = coach(identity(revalidate, db))
            if current.team_id != user.team_id or current.user_id != user.user_id:
                raise HTTPException(409, "Active team changed. Reload Film Hub.")
            get_db(revalidate, current, db)
            if game_id is not None and db.get(Game, game_id) is None:
                raise HTTPException(404, "Game not found.")
            user = current
        lock_order(db)
        # Compare inside the same transaction lock as insertion: concurrent
        # retries must see the first commit, including after a lost response.
        if skip_duplicates:
            matches = db.scalars(
                select(Film)
                .where(
                    Film.team_id == user.team_id,
                    Film.game_id == game_id,
                    Film.source_sha256 == digest,
                    Film.status != "deleting",
                )
                .order_by(Film.position, Film.id)
            )
            for existing in matches:
                if not intact_original(existing, size):
                    continue
                result = (
                    UploadReceipt(game_id=game_id, duplicate=True)
                    if user.upload_only
                    else DuplicateFilm.model_validate(existing)
                )
                path.unlink()
                return JSONResponse(status_code=200, content=result.model_dump(mode="json"))
        film = Film(
            id=film_id,
            game_id=game_id,
            position=append_position(db, game_id),
            title=title,
            opponent=opponent,
            notes=notes,
            filename=path.name,
            source_sha256=digest,
            content_type=content_type,
            size_bytes=size,
        )
        db.add(film)
        audit(
            db,
            user.user_id or user.username,
            "film.upload",
            film.id,
            user.team_id,
            actor_name=user.username,
            details={
                "title": title,
                "game_id": game_id,
                "original_filename": Path(original.replace("\\", "/")).name[:255],
                "size_bytes": size,
                "content_type": content_type,
            },
        )
        db.flush()
        result = (
            UploadReceipt(game_id=game_id, duplicate=False)
            if user.upload_only
            else FilmOut.model_validate(film)
        )
        db.commit()
        return result
    except Exception:
        db.rollback()
        if created:
            path.unlink(missing_ok=True)
        raise


@api.get("/api/films/{film_id}/video")
def stream_film(film_id: str, db: Session = Depends(get_db)):
    film = db.get(Film, film_id)
    if film is None:
        raise HTTPException(404, "Film not found.")
    if film.status in {"queued", "processing"}:
        raise HTTPException(409, "Video is still processing.")
    if film.status == "deleting":
        raise HTTPException(409, "This play is being permanently deleted.")
    if film.status == "failed":
        raise HTTPException(409, "Video processing failed. Retry processing first.")
    path = playback_path(film.id, film.status, film.filename)
    if path is None:
        raise HTTPException(404, "Video file is missing.")
    response = FileResponse(
        path,
        media_type="video/mp4" if film.status == "ready" else film.content_type,
        headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"},
    )
    # Streaming can take minutes. Release read locks before sending the authorized range.
    db.rollback()
    return response


class ClipInput(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    start_seconds: float = Field(ge=0, allow_inf_nan=False)
    end_seconds: float = Field(gt=0, allow_inf_nan=False)
    tag: str = Field(default="", max_length=40)
    notes: str = Field(default="", max_length=4000)

    @field_validator("title", "tag", "notes", mode="before")
    @classmethod
    def strip_text(cls, value):
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode="after")
    def valid_range(self):
        if self.end_seconds <= self.start_seconds:
            raise ValueError("Clip end must be after its start.")
        return self


class ClipOut(ClipInput):
    model_config = ConfigDict(from_attributes=True)
    id: str
    film_id: str
    created_at: datetime


@api.get("/api/films/{film_id}/clips", response_model=list[ClipOut])
def list_clips(film_id: str, db: Session = Depends(get_db)):
    if db.get(Film, film_id) is None:
        raise HTTPException(404, "Film not found.")
    return db.scalars(
        select(Clip)
        .where(Clip.film_id == film_id)
        .order_by(Clip.start_seconds, Clip.created_at, Clip.id)
    ).all()


@api.post(
    "/api/films/{film_id}/clips",
    response_model=ClipOut,
    status_code=201,
    dependencies=[Depends(coach)],
)
def create_clip(film_id: str, payload: ClipInput, db: Session = Depends(get_db)):
    editable_film(db, film_id)
    clip = Clip(id=str(uuid4()), film_id=film_id, **payload.model_dump())
    db.add(clip)
    return save_clip(db, clip)


def save_clip(db: Session, clip: Clip) -> ClipOut:
    # Capture the stored timestamp and response before cleanup can remove it.
    db.flush()
    db.refresh(clip)
    response = ClipOut.model_validate(clip)
    db.commit()
    return response


def editable_clip(db: Session, film_id: str, clip_id: str) -> Clip:
    editable_film(db, film_id)
    clip = db.scalar(select(Clip).where(Clip.film_id == film_id, Clip.id == clip_id))
    if clip is None:
        raise HTTPException(404, "Excerpt not found.")
    return clip


@api.put(
    "/api/films/{film_id}/clips/{clip_id}", response_model=ClipOut, dependencies=[Depends(coach)]
)
def edit_clip(film_id: str, clip_id: str, payload: ClipInput, db: Session = Depends(get_db)):
    clip = editable_clip(db, film_id, clip_id)
    for field, value in payload.model_dump().items():
        setattr(clip, field, value)
    return save_clip(db, clip)


@api.delete("/api/films/{film_id}/clips/{clip_id}", status_code=204, dependencies=[Depends(coach)])
def remove_clip(film_id: str, clip_id: str, db: Session = Depends(get_db)):
    db.delete(editable_clip(db, film_id, clip_id))
    db.commit()


@api.post("/api/films/{film_id}/retry", response_model=FilmOut, dependencies=[Depends(coach)])
def retry_processing(film_id: str, db: Session = Depends(get_db), user: Identity = Depends(coach)):
    film = db.get(Film, film_id)
    if film is None:
        raise HTTPException(404, "Film not found.")
    before = {
        "status": film.status,
        "processing_error": film.processing_error,
        "processing_progress": film.processing_progress,
    }
    changed = db.execute(
        update(Film)
        .where(Film.id == film_id, Film.status.in_(["failed", "original"]))
        .values(status="queued", processing_error="", processing_progress=None)
    )
    if changed.rowcount != 1:
        db.rollback()
        raise HTTPException(409, "This video is already queued, processing, or ready.")
    audit(
        db,
        user.user_id or user.username,
        "film.retry",
        film_id,
        film.team_id,
        actor_name=user.username,
        details={
            "before": before,
            "after": {"status": "queued", "processing_error": "", "processing_progress": None},
        },
    )
    db.commit()
    return db.get(Film, film_id)


class PlayOrderInput(BaseModel):
    game_id: str | None
    film_ids: list[str]


@api.post("/api/plays/order", response_model=list[FilmOut], dependencies=[Depends(coach)])
def order_plays(payload: PlayOrderInput, db: Session = Depends(get_db)):
    lock_order(db)
    if payload.game_id is not None and db.get(Game, payload.game_id) is None:
        raise HTTPException(404, "Game not found.")
    films = db.scalars(
        select(Film).where(Film.game_id == payload.game_id).options(selectinload(Film.participants))
    ).all()
    by_id = {film.id: film for film in films}
    if len(payload.film_ids) != len(set(payload.film_ids)) or set(payload.film_ids) != set(by_id):
        raise HTTPException(
            409, "Play list changed. Refresh and submit the complete current order."
        )
    if any(film.status == "deleting" for film in films):
        raise HTTPException(409, "A selected film is being deleted.")
    ordered = [by_id[film_id] for film_id in payload.film_ids]
    for position, film in enumerate(ordered, 1):
        film.position = position
    result = [FilmOut.model_validate(film) for film in ordered]
    db.commit()
    return result


class CommentInput(BaseModel):
    body: str = Field(min_length=1, max_length=4000)

    @field_validator("body", mode="before")
    @classmethod
    def strip_body(cls, value):
        return value.strip() if isinstance(value, str) else value


class CommentOut(CommentInput):
    id: str
    film_id: str
    author: str
    created_at: datetime
    can_delete: bool


def can_delete_comment(comment: Comment, user: Identity) -> bool:
    return user.can_coach or (
        user.mode == "accounts"
        and user.staff_access is None
        and user.user_id is not None
        and comment.author_user_id == user.user_id
    )


def comment_out(comment: Comment, user: Identity) -> CommentOut:
    return CommentOut(
        id=comment.id,
        film_id=comment.film_id,
        author=comment.author,
        body=comment.body,
        created_at=comment.created_at,
        can_delete=can_delete_comment(comment, user),
    )


@api.get("/api/films/{film_id}/comments", response_model=list[CommentOut])
def list_comments(film_id: str, user: Identity = Depends(identity), db: Session = Depends(get_db)):
    if db.get(Film, film_id) is None:
        raise HTTPException(404, "Film not found.")
    comments = db.scalars(
        select(Comment)
        .where(Comment.film_id == film_id)
        .order_by(Comment.created_at.desc(), Comment.id.desc())
    ).all()
    return [comment_out(comment, user) for comment in comments]


@api.post("/api/films/{film_id}/comments", response_model=CommentOut, status_code=201)
def create_comment(
    film_id: str,
    payload: CommentInput,
    user: Identity = Depends(identity),
    db: Session = Depends(get_db),
):
    if user.staff_access is not None:
        raise HTTPException(403, "Discussion editing is unavailable for assigned staff.")
    editable_film(db, film_id)
    comment = Comment(
        id=str(uuid4()),
        film_id=film_id,
        author=user.member_label,
        author_user_id=user.user_id if user.mode == "accounts" else None,
        body=payload.body,
    )
    db.add(comment)
    db.flush()
    db.refresh(comment)
    response = comment_out(comment, user)
    db.commit()
    return response


@api.delete("/api/films/{film_id}/comments/{comment_id}", status_code=204)
def delete_comment(
    film_id: str,
    comment_id: str,
    user: Identity = Depends(identity),
    db: Session = Depends(get_db),
):
    if user.staff_access is not None:
        raise HTTPException(403, "Discussion editing is unavailable for assigned staff.")
    editable_film(db, film_id)
    comment = db.scalar(select(Comment).where(Comment.id == comment_id, Comment.film_id == film_id))
    if comment is None:
        raise HTTPException(404, "Comment not found.")
    if not can_delete_comment(comment, user):
        raise HTTPException(403, "You cannot delete this comment.")
    db.delete(comment)
    db.commit()


@api.delete(
    "/api/films/{film_id}", response_model=FilmOut, status_code=202, dependencies=[Depends(coach)]
)
def delete_film(film_id: str, db: Session = Depends(get_db), user: Identity = Depends(identity)):
    lock_order(db)
    film = db.scalar(select(Film).where(Film.id == film_id).with_for_update())
    if film is None:
        raise HTTPException(404, "Film not found.")
    if film.status == "processing":
        raise HTTPException(409, "Wait for video processing to finish before deleting this play.")
    if film.status != "deleting":
        audit(
            db,
            user.user_id or user.username,
            "film.delete",
            film.id,
            film.team_id,
            actor_name=user.username,
            details={
                "title": film.title,
                "game_id": film.game_id,
                "filename": film.filename,
                "size_bytes": film.size_bytes,
                "status": "deletion_requested",
            },
        )
    film.status = "deleting"
    film.processing_error = ""
    forget_last(db, PersonalDesk.team_id == film.team_id, PersonalDesk.last == film.id)
    response = FilmOut.model_validate(film)
    db.commit()
    return response


from .filter_presets import router as filter_preset_router

app.include_router(play_fields_router)
app.include_router(templates_router)
app.include_router(staff_router)
app.include_router(workspaces_router)
app.include_router(desk_router)
app.include_router(teaching_router)
app.include_router(presentation_router)
app.include_router(remote_router)
app.include_router(roster.router)
app.include_router(filter_preset_router)
from .session_trash import router as session_trash_router

app.include_router(session_trash_router)
app.include_router(api)
app.include_router(cloud)
app.include_router(account_router)
from .team_memberships import router as membership_router

app.include_router(membership_router)
from .organizations import router as organization_router

app.include_router(organization_router)
app.include_router(avatar_router)
from .drawings import router as drawing_router

app.include_router(drawing_router)
from .session_transfers import router as transfer_router

app.include_router(transfer_router)

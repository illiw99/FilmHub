"""Versioned, bounded telestration metadata; footage is never modified."""

from datetime import datetime, timezone
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from .accounts import Identity, audit, identity
from .models import DrawingScene, Film
from .team_access import get_db


class DrawingRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def validated(request):
            try:
                return await handler(request)
            except RequestValidationError:
                # FastAPI's default errors echo inputs, which cannot serialize NaN/Infinity.
                raise HTTPException(422, "Invalid drawing payload.") from None

        return validated


router = APIRouter(prefix="/api/films/{film_id}/drawings", route_class=DrawingRoute)


class Point(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)
    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)


class Shape(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)
    id: str = Field(min_length=1, max_length=64)
    type: Literal["freehand", "line", "arrow", "rectangle", "ellipse", "text"]
    color: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    width: float = Field(ge=0.001, le=0.03)
    style: Literal["solid", "dashed", "dash-dotted"] = "solid"
    points: list[Point] = Field(min_length=1, max_length=1000)
    text: str | None = Field(default=None, max_length=240)
    author: str | None = Field(default=None, max_length=255)

    @model_validator(mode="after")
    def valid_shape(self):
        if self.type == "text":
            if len(self.points) != 1 or not self.text or not self.text.strip():
                raise ValueError("Text requires one point and nonempty text.")
        elif self.type == "freehand":
            if len(self.points) < 2:
                raise ValueError("Freehand requires at least two points.")
        elif len(self.points) != 2:
            raise ValueError("This shape requires two points.")
        return self


class DrawingInput(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    time_us: int = Field(ge=0, le=86400000000)
    schema_version: int = Field(ge=1, le=1)
    shapes: list[Shape] = Field(max_length=100)

    @model_validator(mode="after")
    def valid_scene(self):
        if sum(len(shape.points) for shape in self.shapes) > 5000:
            raise ValueError("A drawing supports at most 5000 points.")
        if len({shape.id for shape in self.shapes}) != len(self.shapes):
            raise ValueError("Shape IDs must be unique within a scene.")
        return self


class DrawingUpdate(DrawingInput):
    revision: int = Field(ge=1)


class DrawingOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    film_id: str
    time_us: int
    schema_version: Literal[1]
    shapes: list[Shape]
    revision: int
    author: str
    created_at: datetime
    updated_at: datetime


def coach(user: Identity = Depends(identity)):
    if not user.can_coach:
        raise HTTPException(403, "Coach access required.")
    return user


def parent(db, film_id, *, mutation=False):
    statement = select(Film).where(Film.id == film_id)
    if mutation:
        # Serializes against deletion requests and worker cleanup on PostgreSQL.
        statement = statement.with_for_update()
    film = db.scalar(statement)
    if film is None:
        raise HTTPException(404, "Film not found.")
    if mutation and film.status == "deleting":
        raise HTTPException(409, "Film is being deleted.")
    return film


def snapshot(scene):
    return {
        "time_us": scene.time_us,
        "schema_version": scene.schema_version,
        "shapes": scene.shapes,
        "revision": scene.revision,
    }


def record(db, user, action, film, scene, before=None):
    audit(
        db,
        user.user_id or user.username,
        f"drawing.{action}",
        scene.id,
        film.team_id,
        actor_name=user.username,
        details={
            "film_id": film.id,
            "time_us": scene.time_us,
            "revision": scene.revision,
            "shape_count": len(scene.shapes),
            "before": before
            if action == "update"
            else (snapshot(scene) if action == "delete" else None),
            "after": None if action == "delete" else snapshot(scene),
        },
    )


@router.get("", response_model=list[DrawingOut])
def list_drawings(film_id: str, db: Session = Depends(get_db)):
    parent(db, film_id)
    return db.scalars(
        select(DrawingScene)
        .where(DrawingScene.film_id == film_id)
        .order_by(DrawingScene.time_us, DrawingScene.created_at, DrawingScene.id)
    ).all()


def attributed_shapes(shapes, user, scene=None):
    previous = {shape["id"]: shape for shape in scene.shapes} if scene else {}
    result = []
    for shape in shapes:
        item = shape.model_dump(exclude_none=True)
        if shape.type == "text":
            old = previous.get(shape.id)
            if old and old.get("type") == "text" and old.get("text") == shape.text:
                item["author"] = old.get("author") or scene.author
            else:
                item["author"] = user.member_label
        else:
            item.pop("author", None)
        result.append(item)
    return result


@router.post("", response_model=DrawingOut, status_code=201)
def create_drawing(
    film_id: str,
    payload: DrawingInput,
    db: Session = Depends(get_db),
    user: Identity = Depends(coach),
):
    film = parent(db, film_id, mutation=True)
    values = payload.model_dump(exclude={"shapes"})
    scene = DrawingScene(
        id=str(uuid4()),
        film_id=film_id,
        author=user.member_label,
        revision=1,
        shapes=attributed_shapes(payload.shapes, user),
        **values,
    )
    db.add(scene)
    record(db, user, "create", film, scene)
    db.commit()
    db.refresh(scene)
    return scene


def existing(db, film_id, scene_id):
    scene = db.scalar(
        select(DrawingScene).where(DrawingScene.id == scene_id, DrawingScene.film_id == film_id)
    )
    if scene is None:
        raise HTTPException(404, "Drawing not found.")
    return scene


@router.put("/{scene_id}", response_model=DrawingOut)
def update_drawing(
    film_id: str,
    scene_id: str,
    payload: DrawingUpdate,
    db: Session = Depends(get_db),
    user: Identity = Depends(coach),
):
    film = parent(db, film_id, mutation=True)
    scene = existing(db, film_id, scene_id)
    before = snapshot(scene)
    values = payload.model_dump(exclude={"revision", "shapes"})
    values["shapes"] = attributed_shapes(payload.shapes, user, scene)
    result = db.execute(
        update(DrawingScene)
        .where(
            DrawingScene.id == scene_id,
            DrawingScene.film_id == film_id,
            DrawingScene.revision == payload.revision,
        )
        .values(
            **values,
            revision=payload.revision + 1,
            updated_at=datetime.now(timezone.utc),
        )
        .execution_options(synchronize_session=False)
    )
    if result.rowcount != 1:
        raise HTTPException(409, "Drawing changed. Reload before saving.")
    db.refresh(scene)
    record(db, user, "update", film, scene, before)
    db.commit()
    db.refresh(scene)
    return scene


@router.delete("/{scene_id}", status_code=204)
def delete_drawing(
    film_id: str,
    scene_id: str,
    revision: int = Query(ge=1),
    db: Session = Depends(get_db),
    user: Identity = Depends(coach),
):
    film = parent(db, film_id, mutation=True)
    scene = existing(db, film_id, scene_id)
    result = db.execute(
        delete(DrawingScene)
        .where(
            DrawingScene.id == scene_id,
            DrawingScene.film_id == film_id,
            DrawingScene.revision == revision,
        )
        .execution_options(synchronize_session=False)
    )
    if result.rowcount != 1:
        raise HTTPException(409, "Drawing changed. Reload before deleting.")
    record(db, user, "delete", film, scene)
    db.commit()
    return Response(status_code=204)

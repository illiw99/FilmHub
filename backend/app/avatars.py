"""Private, size-bounded profile photos and logos. Uploaded source files are never served."""

from io import BytesIO
from uuid import uuid4

from anyio import CapacityLimiter, to_thread
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from PIL import Image, ImageOps
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from .account_models import ProfileAvatar
from .accounts import Identity, audit, identity, lock_managed_account, maintainer
from .db import get_db

router = APIRouter()
MAX_BYTES = 5 * 1024 * 1024
MAX_PIXELS = 16_000_000
FORMATS = {"image/jpeg": "JPEG", "image/png": "PNG", "image/webp": "WEBP"}
# Bound simultaneous full-size decodes independently of the general worker pool.
decode_limit = CapacityLimiter(2)


def _normalize_image(data: bytearray, image_format: str, logo: bool) -> bytes:
    try:
        with Image.open(BytesIO(data), formats=[image_format]) as source:
            if source.width * source.height > MAX_PIXELS or getattr(source, "is_animated", False):
                raise HTTPException(422, "Choose a still image up to 16 megapixels.")
            source.load()
            photo = source.convert("RGBA")
            if logo:
                # A wordmark or crest needs the entire image, including its transparent edges.
                photo.thumbnail((512, 512), Image.Resampling.LANCZOS)
            else:
                photo = ImageOps.fit(photo, (256, 256), method=Image.Resampling.LANCZOS)
            ImageOps.exif_transpose(photo, in_place=True)
            photo.info.clear()
            output = BytesIO()
            photo.save(output, format="PNG")
            return output.getvalue()
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError) as error:
        raise HTTPException(
            422, "Invalid logo image." if logo else "Invalid profile image."
        ) from error


async def _read_image(request: Request, *, logo: bool) -> bytes:
    image_format = FORMATS.get(
        request.headers.get("content-type", "").split(";")[0].strip().lower()
    )
    if not image_format:
        raise HTTPException(415, "Choose a JPEG, PNG or WebP image.")
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > MAX_BYTES:
            raise HTTPException(
                413,
                "Logos must be at most 5 MB." if logo else "Profile images must be at most 5 MB.",
            )
        data.extend(chunk)
    return await to_thread.run_sync(
        _normalize_image, data, image_format, logo, limiter=decode_limit
    )


async def read_photo(request: Request, user: Identity = Depends(identity)) -> bytes:
    return await _read_image(request, logo=False)


async def read_logo(request: Request, user: Identity = Depends(identity)) -> bytes:
    return await _read_image(request, logo=True)


@router.get("/api/me/avatar")
def get_avatar(
    v: str | None = None, user: Identity = Depends(identity), db: Session = Depends(get_db)
):
    query = select(ProfileAvatar.image).filter_by(**user.avatar_owner())
    if v is not None:
        query = query.where(ProfileAvatar.version == v)
    image = db.scalar(query)
    if image is None:
        raise HTTPException(
            404, "Profile photo not found.", headers={"Cache-Control": "private, no-store"}
        )
    return Response(
        content=image,
        media_type="image/png",
        headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"},
    )


@router.put("/api/me/avatar")
def put_avatar(
    user: Identity = Depends(identity),
    image: bytes = Depends(read_photo),
    db: Session = Depends(get_db),
):
    owner = user.avatar_owner()
    values = {"version": str(uuid4()), "image": image}
    insert = pg_insert if db.get_bind().dialect.name == "postgresql" else sqlite_insert
    statement = insert(ProfileAvatar).values(**owner, **values)
    db.execute(statement.on_conflict_do_update(index_elements=list(owner), set_=values))
    db.commit()
    return {"avatar_version": values["version"]}


@router.delete("/api/me/avatar", status_code=204)
def remove_avatar(user: Identity = Depends(identity), db: Session = Depends(get_db)):
    db.execute(delete(ProfileAvatar).filter_by(**user.avatar_owner()))
    db.commit()


@router.put("/admin/users/{user_id}/avatar")
def replace_member_avatar(
    user_id: str,
    expected_actor_id: str,
    version: str,
    request: Request,
    actor: Identity = Depends(maintainer),
    image: bytes = Depends(read_photo),
    db: Session = Depends(get_db),
):
    lock_managed_account(db, request, actor, expected_actor_id, user_id)
    values = {"version": str(uuid4()), "image": image}
    insert = pg_insert if db.get_bind().dialect.name == "postgresql" else sqlite_insert
    statement = insert(ProfileAvatar).values(account_id=user_id, **values)
    # "none" is create-only. Never overwrite a photo changed since opening the editor.
    if version == "none":
        statement = statement.on_conflict_do_nothing(index_elements=["account_id"])
    else:
        statement = (
            ProfileAvatar.__table__.update()
            .where(ProfileAvatar.account_id == user_id, ProfileAvatar.version == version)
            .values(**values)
        )
    if db.scalar(statement.returning(ProfileAvatar.version)) is None:
        raise HTTPException(409, "This account changed. Refresh and try again.")
    audit(db, actor.user_id, "user.photo.update", user_id, actor_name=actor.username)
    db.commit()
    return {"avatar_version": values["version"]}


@router.delete("/admin/users/{user_id}/avatar", status_code=204)
def remove_member_avatar(
    user_id: str,
    expected_actor_id: str,
    version: str,
    request: Request,
    actor: Identity = Depends(maintainer),
    db: Session = Depends(get_db),
):
    lock_managed_account(db, request, actor, expected_actor_id, user_id)
    removed = db.scalar(
        delete(ProfileAvatar)
        .where(ProfileAvatar.account_id == user_id, ProfileAvatar.version == version)
        .returning(ProfileAvatar.version)
    )
    if removed is None:
        raise HTTPException(409, "This account changed. Refresh and try again.")
    audit(db, actor.user_id, "user.photo.remove", user_id, actor_name=actor.username)
    db.commit()

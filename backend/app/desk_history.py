"""Invalidate watch links without loading anyone's private layout or filters."""

from sqlalchemy import update
from sqlalchemy.orm import Session

from .account_models import PersonalDesk


def forget_last(db: Session, scope, *conditions):
    # A previous device must not be able to write the removed link back on reconnect.
    db.execute(
        update(PersonalDesk)
        .where(PersonalDesk.last.is_not(None), scope, *conditions)
        .values(last=None, revision=PersonalDesk.revision + 1)
        .execution_options(synchronize_session=False)
    )

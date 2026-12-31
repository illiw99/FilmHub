"""Identity rules shared by directory edits, season changes and whole-team merges."""

from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from .models import Game, GameMatchup, Opponent, TeamTemplate
from .template_names import label_key


def names(opponent):
    return {label_key(name) for name in (opponent.name, *opponent.aliases)}


def check_opponent_merge(db: Session, source: str, destination: str):
    # Both teams are already locked. Never treat a shared abbreviation as
    # evidence that two independently confirmed participants are the same.
    claimed = set()
    for row in db.scalars(select(Opponent).where(Opponent.team_id.in_([source, destination]))):
        labels = names(row)
        if claimed & labels:
            raise HTTPException(409, "Resolve duplicate opponent names or aliases before merging.")
        claimed.update(labels)


def check_alias_removal(db: Session, opponent: Opponent, removed: set[str]):
    if not removed:
        return
    # Check references in Trash as well, without returning their contents.
    games, links = Game.__table__, GameMatchup.__table__
    query = (
        select(games.c.home_team, games.c.away_team, links.c.home_id)
        .join_from(games, links, games.c.id == links.c.game_id)
        .where(
            games.c.team_id == opponent.team_id,
            (links.c.home_id == opponent.id) | (links.c.away_id == opponent.id),
        )
    )
    for home, away, home_id in db.execute(query):
        if label_key(home if home_id == opponent.id else away) in removed:
            raise HTTPException(409, "A session still uses this alias.")


def clear_unmapped_units(db: Session, team_id: str):
    # A newly frozen season, a default change or a merge can disable football
    # for old matchups, even ones in Trash. A later opt-in must not revive O/D.
    enabled = {}
    versions = (
        select(TeamTemplate.season_key, TeamTemplate.setup["football"].as_boolean())
        .where(TeamTemplate.team_id == team_id)
        .order_by(TeamTemplate.revision.desc())
    )
    for key, football in db.execute(versions):
        enabled.setdefault(key, football)
    if all(enabled.values()):
        return
    games, links = Game.__table__, GameMatchup.__table__
    mapped = (
        select(games.c.id, games.c.season)
        .join_from(games, links, games.c.id == links.c.game_id)
        .where(games.c.team_id == team_id, links.c.offense_id.is_not(None))
    )
    invalid = [
        game_id
        for game_id, season in db.execute(mapped)
        if not enabled.get(label_key(season), enabled.get(None, True))
    ]
    if invalid:
        db.execute(
            update(links)
            .where(links.c.game_id.in_(invalid))
            .values(offense_id=None, revision=links.c.revision + 1)
        )

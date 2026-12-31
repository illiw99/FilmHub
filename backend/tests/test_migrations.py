import os
import json
import subprocess
import sys
from pathlib import Path
from sqlalchemy import BigInteger, create_engine, inspect, text


def test_possession_upgrade_preserves_legacy_film_and_never_infers_targets(tmp_path):
    import pytest

    url = f"sqlite:///{tmp_path / 'possession.db'}"
    env = {**os.environ, "DATABASE_URL": url}
    backend = Path(__file__).resolve().parents[1]

    def migrate(*args):
        subprocess.run([sys.executable, "-m", "alembic", *args], cwd=backend, env=env, check=True)

    migrate("upgrade", "0042")
    engine = create_engine(url)
    original = json.dumps({"unit": "O", "receiver": "#12"})
    with engine.begin() as db:
        db.execute(
            text(
                "INSERT INTO games (id,title,opponent,created_at) VALUES ('g','Practice','','2026-01-01')"
            )
        )
        db.execute(
            text(
                "INSERT INTO films (id,game_id,title,opponent,notes,filename,content_type,size_bytes,"
                "created_at,scout,result) VALUES ('one','g','Play','','','one.webm','video/webm',10,'2026-01-01',:original,'Catch')"
            ),
            {"original": original},
        )
    migrate("upgrade", "0043")
    with engine.begin() as db:
        db.execute(text("PRAGMA foreign_keys=ON"))
        assert db.execute(text("SELECT scout,result FROM films")).one() == (original, "Catch")
        assert not db.scalar(text("SELECT count(*) FROM possession_sheets"))
        assert not db.scalar(text("SELECT count(*) FROM possession_plays"))
        db.execute(
            text("INSERT INTO possession_sheets (game_id,revision,red_zone) VALUES ('g',1,10)")
        )
        db.execute(
            text(
                "INSERT INTO possession_plays (film_id,drive,points,outcome) VALUES ('one','A',0,'Turnover')"
            )
        )
    with pytest.raises(subprocess.CalledProcessError):
        migrate("downgrade", "0042")
    with engine.begin() as db:
        db.execute(text("PRAGMA foreign_keys=ON"))
        assert db.scalar(text("SELECT points FROM possession_plays")) == 0
        db.execute(text("DELETE FROM films"))
        db.execute(text("DELETE FROM games"))
        assert not db.scalar(text("SELECT count(*) FROM possession_plays"))
        assert not db.scalar(text("SELECT count(*) FROM possession_sheets"))
    migrate("downgrade", "0042")
    assert "possession_sheets" not in inspect(engine).get_table_names()
    engine.dispose()


def test_scouting_upgrade_does_not_infer_matchups_from_legacy_labels(tmp_path):
    import pytest

    url = f"sqlite:///{tmp_path / 'scouting.db'}"
    env = {**os.environ, "DATABASE_URL": url}
    backend = Path(__file__).resolve().parents[1]

    def migrate(*args):
        subprocess.run([sys.executable, "-m", "alembic", *args], cwd=backend, env=env, check=True)

    migrate("upgrade", "0041")
    engine = create_engine(url)
    with engine.begin() as db:
        db.execute(
            text(
                "INSERT INTO games (id,title,opponent,home_team,away_team,created_at) "
                "VALUES ('one','Scout','Legacy','A','B','2026-01-01')"
            )
        )
    migrate("upgrade", "0042")
    with engine.begin() as db:
        db.execute(text("PRAGMA foreign_keys=ON"))
        assert db.execute(text("SELECT opponent,home_team,away_team FROM games")).one() == (
            "Legacy",
            "A",
            "B",
        )
        assert not db.scalar(text("SELECT count(*) FROM opponents"))
        assert not db.scalar(text("SELECT count(*) FROM game_matchups"))
        for label in ("A", "B"):
            db.execute(
                text(
                    "INSERT INTO opponents (id,team_id,name,aliases,former_names,revision,notes) "
                    "SELECT :label,id,:label,'[]','[]',1,'' FROM teams"
                ),
                {"label": label},
            )
        db.execute(
            text(
                "INSERT INTO game_matchups (game_id,home_id,away_id,offense_id,revision) "
                "VALUES ('one','A','B','B',1)"
            )
        )
    with pytest.raises(subprocess.CalledProcessError):
        migrate("downgrade", "0041")
    with engine.begin() as db:
        db.execute(text("PRAGMA foreign_keys=ON"))
        assert db.scalar(text("SELECT offense_id FROM game_matchups")) == "B"
        db.execute(text("DELETE FROM games"))
        assert not db.scalar(text("SELECT count(*) FROM game_matchups"))
        db.execute(text("DELETE FROM opponents"))
    migrate("downgrade", "0041")
    assert "opponents" not in inspect(engine).get_table_names()
    engine.dispose()


def test_metric_upgrade_preserves_existing_plays_and_guards_downgrade(tmp_path):
    import pytest

    url = f"sqlite:///{tmp_path / 'metrics.db'}"
    env = {**os.environ, "DATABASE_URL": url}
    backend = Path(__file__).resolve().parents[1]

    def migrate(*args):
        subprocess.run([sys.executable, "-m", "alembic", *args], cwd=backend, env=env, check=True)

    migrate("upgrade", "0040")
    engine = create_engine(url)
    original = json.dumps({"tempo": 0, "success": False})
    with engine.begin() as db:
        db.execute(
            text(
                "INSERT INTO films (id,title,opponent,notes,filename,content_type,size_bytes,"
                "created_at,custom_fields) "
                "VALUES ('one','Play','','','one.webm','video/webm',10,'2026-01-01',:original)"
            ),
            {"original": original},
        )
    migrate("upgrade", "0041")
    with engine.begin() as db:
        assert db.scalar(text("SELECT custom_fields FROM films")) == original
        assert not db.scalar(text("SELECT count(*) FROM metrics"))
        assert inspect(db).get_foreign_keys("metrics")[0]["referred_table"] == "teams"
        db.execute(
            text(
                "INSERT INTO metrics (id,team_id,name,name_key,revision,qualify,count) "
                "SELECT 'one',id,'Rate','rate',1,'[]','[]' FROM teams"
            )
        )
    with pytest.raises(subprocess.CalledProcessError):
        migrate("downgrade", "0040")
    with engine.begin() as db:
        assert db.scalar(text("SELECT name FROM metrics")) == "Rate"
        db.execute(text("DELETE FROM metrics"))
    migrate("downgrade", "0040")
    assert "metrics" not in inspect(engine).get_table_names()
    engine.dispose()


def test_roster_upgrade_leaves_raw_labels_unlinked_and_players_separate_from_accounts(tmp_path):
    import pytest
    from sqlalchemy.exc import IntegrityError

    url = f"sqlite:///{tmp_path / 'roster.db'}"
    env = {**os.environ, "DATABASE_URL": url}
    backend = Path(__file__).resolve().parents[1]

    def migrate(*args):
        subprocess.run([sys.executable, "-m", "alembic", *args], cwd=backend, env=env, check=True)

    migrate("upgrade", "0039")
    engine = create_engine(url)
    original = json.dumps({"receiver": "#12", "legacy": "unknown"})
    with engine.begin() as db:
        db.execute(
            text(
                "INSERT INTO films (id,title,opponent,notes,filename,content_type,size_bytes,created_at,scout) "
                "VALUES ('one','Play','','','one.webm','video/webm',10,'2026-01-01',:original)"
            ),
            {"original": original},
        )
    migrate("upgrade", "0040")
    with engine.begin() as db:
        db.execute(text("PRAGMA foreign_keys=ON"))
        assert db.scalar(text("SELECT scout FROM films")) == original
        assert not db.scalar(text("SELECT count(*) FROM film_player_links"))
        db.execute(text("INSERT INTO roster_players (id,team_id) SELECT 'r',id FROM teams"))
        db.execute(
            text(
                "INSERT INTO roster_entries (id,season,revision,name,number,position,active) "
                "VALUES ('r','',1,'','12','',1),('r','2027',1,'Guest','23','',1)"
            )
        )
        with pytest.raises(IntegrityError):
            db.execute(text("INSERT INTO film_player_links VALUES ('one','receiver','r','wrong')"))
        db.execute(text("INSERT INTO film_player_links VALUES ('one','receiver','r','')"))
        assert not db.scalar(text("SELECT count(*) FROM users"))
    with pytest.raises(subprocess.CalledProcessError):
        migrate("downgrade", "0039")
    with engine.begin() as db:
        db.execute(text("PRAGMA foreign_keys=ON"))
        db.execute(text("DELETE FROM roster_players"))
        assert not db.scalar(text("SELECT count(*) FROM roster_entries"))
        assert not db.scalar(text("SELECT count(*) FROM film_player_links"))
        assert db.scalar(text("SELECT scout FROM films")) == original
    migrate("downgrade", "0039")
    assert "roster_players" not in inspect(engine).get_table_names()
    engine.dispose()


def test_presentation_upgrade_keeps_occurrences_and_expires_control_without_losing_cues(tmp_path):
    import pytest

    url = f"sqlite:///{tmp_path / 'presentation.db'}"
    env = {**os.environ, "DATABASE_URL": url}
    backend = Path(__file__).resolve().parents[1]

    def migrate(*args):
        subprocess.run([sys.executable, "-m", "alembic", *args], cwd=backend, env=env, check=True)

    migrate("upgrade", "0037")
    engine = create_engine(url)
    with engine.begin() as db:
        db.execute(
            text(
                "INSERT INTO users (id,email,name,password_hash,disabled,is_maintainer) "
                "VALUES ('u','u@example.com','U','hash',0,0)"
            )
        )
        db.execute(
            text(
                "INSERT INTO login_sessions (digest,user_id,expires_at,idle_expires_at) "
                "VALUES ('login','u','2026-03-01','2026-03-01')"
            )
        )
        db.execute(
            text(
                "INSERT INTO films (id,title,opponent,notes,filename,content_type,size_bytes,created_at) "
                "VALUES ('f','Practice','','','play.webm','video/webm',10,'2026-01-01')"
            )
        )
        db.execute(
            text(
                "INSERT INTO teaching_boards (id,team_id,kind,name,revision) "
                "SELECT 'board',id,'playlist','Practice',1 FROM teams"
            )
        )
        db.execute(
            text(
                "INSERT INTO teaching_items (id,board_id,position,film_id) "
                "VALUES ('a','board',0,'f'),('b','board',1,'f')"
            )
        )
    migrate("upgrade", "0038")
    with engine.begin() as db:
        db.execute(text("PRAGMA foreign_keys=ON"))
        assert db.execute(
            text("SELECT id,film_id FROM teaching_items ORDER BY position")
        ).all() == [("a", "f"), ("b", "f")]
        db.execute(
            text(
                "INSERT INTO teaching_cues (item_id, owner, film_id, revision, prompt, layers) "
                "VALUES ('b','u','f',1,'Private','[]')"
            )
        )
        db.execute(
            text(
                "INSERT INTO presentations "
                "(id,login_digest,role,item_id,board_revision,cue_revision,revision,playing,time,revealed,clock_at,deadline,expires_at) "
                "VALUES ('p','login','coach','b',1,1,1,0,0,0,'2026-01-01','2026-01-01','2026-01-01')"
            )
        )
        db.execute(
            text(
                "INSERT INTO presentation_commands (presentation_id,command_id,expected,action) "
                "VALUES ('p','one',1,'play')"
            )
        )
    migrate("upgrade", "0039")
    with engine.begin() as db:
        db.execute(text("PRAGMA foreign_keys=ON"))
        db.execute(
            text(
                "INSERT INTO login_sessions (digest,user_id,expires_at,idle_expires_at) "
                "VALUES ('phone','u','2026-03-01','2026-03-01')"
            )
        )
        db.execute(
            text(
                "INSERT INTO presentation_controls (presentation_id,login_digest,paired_revision) "
                "VALUES ('p','phone',1)"
            )
        )
        db.execute(text("DELETE FROM login_sessions WHERE digest='phone'"))
        assert not db.scalar(text("SELECT count(*) FROM presentation_controls"))
        assert db.scalar(text("SELECT count(*) FROM presentations")) == 1
        db.execute(
            text(
                "INSERT INTO presentation_controls (presentation_id,challenge_digest,expires_at) "
                "VALUES ('p','digest','2026-03-01')"
            )
        )
        db.execute(text("DELETE FROM login_sessions"))
        assert not db.scalar(text("SELECT count(*) FROM presentation_controls"))
        assert not db.scalar(text("SELECT count(*) FROM presentations"))
        assert not db.scalar(text("SELECT count(*) FROM presentation_commands"))
        assert db.execute(text("SELECT item_id,prompt FROM teaching_cues")).one() == (
            "b",
            "Private",
        )
    migrate("downgrade", "0038")
    assert "presentation_controls" not in inspect(engine).get_table_names()
    with pytest.raises(subprocess.CalledProcessError):
        migrate("downgrade", "0037")
    with engine.begin() as db:
        db.execute(text("PRAGMA foreign_keys=ON"))
        db.execute(text("DELETE FROM users WHERE id='u'"))
        assert not db.scalar(text("SELECT count(*) FROM teaching_cues"))
    migrate("downgrade", "0037")
    assert "presentations" not in inspect(engine).get_table_names()
    engine.dispose()


def test_teaching_upgrade_repeats_existing_play_without_copying_and_retains_placeholders(tmp_path):
    import pytest

    url = f"sqlite:///{tmp_path / 'teaching.db'}"
    env = {**os.environ, "DATABASE_URL": url}
    backend = Path(__file__).resolve().parents[1]

    def migrate(*args):
        subprocess.run([sys.executable, "-m", "alembic", *args], cwd=backend, env=env, check=True)

    migrate("upgrade", "0036")
    engine = create_engine(url)
    with engine.begin() as db:
        db.execute(
            text(
                "INSERT INTO films (id,title,opponent,notes,filename,content_type,size_bytes,created_at,position) "
                "VALUES ('old','Old','','','old.mp4','video/mp4',10,'2026-01-01',6)"
            )
        )
    migrate("upgrade", "0037")
    with engine.begin() as db:
        db.execute(text("PRAGMA foreign_keys=ON"))
        assert not db.scalar(text("SELECT count(*) FROM teaching_boards"))
        db.execute(
            text(
                "INSERT INTO teaching_boards (id,team_id,kind,name,revision) "
                "SELECT 'board',id,'playlist','Practice',1 FROM teams"
            )
        )
        db.execute(
            text(
                "INSERT INTO teaching_items (id,board_id,position,film_id) "
                "VALUES ('a','board',0,'old'),('b','board',1,'old')"
            )
        )
        assert db.execute(text("SELECT id,position FROM films")).one() == ("old", 6)
        db.execute(text("DELETE FROM films WHERE id='old'"))
        assert db.execute(
            text("SELECT id,film_id FROM teaching_items ORDER BY position")
        ).all() == [("a", None), ("b", None)]
    with pytest.raises(subprocess.CalledProcessError):
        migrate("downgrade", "0036")
    with engine.begin() as db:
        db.execute(text("PRAGMA foreign_keys=ON"))
        db.execute(text("DELETE FROM teaching_boards"))
        assert not db.scalar(text("SELECT count(*) FROM teaching_items"))
    migrate("downgrade", "0036")
    assert "teaching_items" not in inspect(engine).get_table_names()
    engine.dispose()


def test_desk_upgrade_preserves_team_settings_and_deletion_clears_private_data(tmp_path):
    import pytest

    url = f"sqlite:///{tmp_path / 'desks.db'}"
    env = {**os.environ, "DATABASE_URL": url}
    backend = Path(__file__).resolve().parents[1]

    def migrate(*args):
        subprocess.run([sys.executable, "-m", "alembic", *args], cwd=backend, env=env, check=True)

    migrate("upgrade", "0035")
    engine = create_engine(url)
    with engine.begin() as db:
        db.execute(text("UPDATE teams SET workspace_defaults='{}'"))
        db.execute(
            text(
                "INSERT INTO users (id,email,name,password_hash,disabled,is_maintainer) "
                "VALUES ('u','u@example.com','U','hash',0,0)"
            )
        )
        db.execute(
            text(
                "INSERT INTO films (id,title,opponent,notes,filename,content_type,size_bytes,created_at) "
                "VALUES ('old','Old','','','old.mp4','video/mp4',10,'2026-01-01')"
            )
        )
    migrate("upgrade", "0036")
    with engine.begin() as db:
        db.execute(text("PRAGMA foreign_keys=ON"))
        assert db.scalar(text("SELECT workspace_defaults FROM teams")) == "{}"
        assert not db.scalar(text("SELECT count(*) FROM personal_desks"))
        db.execute(
            text(
                "INSERT INTO personal_desks (owner,team_id,revision,preferences,last) "
                "SELECT 'u',id,1,'{}','old' FROM teams"
            )
        )
        db.execute(text("DELETE FROM films WHERE id='old'"))
        assert db.execute(text("SELECT last,revision FROM personal_desks")).one() == (None, 1)
    with pytest.raises(subprocess.CalledProcessError):
        migrate("downgrade", "0035")
    with engine.begin() as db:
        db.execute(text("PRAGMA foreign_keys=ON"))
        db.execute(text("DELETE FROM users WHERE id='u'"))
        assert not db.scalar(text("SELECT count(*) FROM personal_desks"))
    migrate("downgrade", "0035")
    assert "personal_desks" not in inspect(engine).get_table_names()
    engine.dispose()


def test_workspace_upgrade_preserves_staff_and_guards_saved_settings(tmp_path):
    import pytest

    url = f"sqlite:///{tmp_path / 'workspaces.db'}"
    env = {**os.environ, "DATABASE_URL": url}
    backend = Path(__file__).resolve().parents[1]

    def migrate(*args):
        subprocess.run([sys.executable, "-m", "alembic", *args], cwd=backend, env=env, check=True)

    migrate("upgrade", "0034")
    engine = create_engine(url)
    with engine.begin() as db:
        db.execute(
            text(
                "INSERT INTO users (id,email,name,password_hash,disabled,is_maintainer) "
                "VALUES ('u','u@example.com','U','hash',0,0)"
            )
        )
        db.execute(
            text(
                "INSERT INTO memberships (id,user_id,team_id,role,staff_mode,staff_revision) "
                "SELECT 'm','u',id,'player','analyst',7 FROM teams LIMIT 1"
            )
        )
    migrate("upgrade", "0035")
    with engine.begin() as db:
        assert db.execute(text("SELECT workspace_defaults FROM teams")).one() == (None,)
        assert db.execute(text("SELECT role,staff_mode,staff_revision FROM memberships")).one() == (
            "player",
            "analyst",
            7,
        )
        db.execute(text("UPDATE teams SET workspace_defaults='{}'"))
    with pytest.raises(subprocess.CalledProcessError):
        migrate("downgrade", "0034")
    with engine.begin() as db:
        assert db.scalar(text("SELECT workspace_defaults FROM teams")) == "{}"
        db.execute(text("UPDATE teams SET workspace_defaults=NULL"))
    migrate("downgrade", "0034")
    assert "workspace_defaults" not in {col["name"] for col in inspect(engine).get_columns("teams")}
    engine.dispose()


def test_membership_tags_upgrade_preserves_legacy_membership(tmp_path):
    import pytest

    url = f"sqlite:///{tmp_path / 'memberships.db'}"
    env = {**os.environ, "DATABASE_URL": url}
    backend = Path(__file__).resolve().parents[1]

    def migrate(*args):
        subprocess.run([sys.executable, "-m", "alembic", *args], cwd=backend, env=env, check=True)

    migrate("upgrade", "0017")
    engine = create_engine(url)
    with engine.begin() as db:
        db.execute(
            text(
                "INSERT INTO users (id,email,name,password_hash,disabled,is_maintainer) VALUES ('u','u@example.com','U','hash',0,0)"
            )
        )
        db.execute(
            text(
                "INSERT INTO memberships (id,user_id,team_id,role) VALUES ('m','u','00000000-0000-0000-0000-000000000001','coach')"
            )
        )
    migrate("upgrade", "head")
    with engine.begin() as db:
        row = db.execute(
            text(
                "SELECT role,tags,tags_version,staff_mode,staff_revision FROM memberships WHERE id='m'"
            )
        ).one()
        assert row.role == "coach" and json.loads(row.tags) == [] and row.tags_version == 0
        assert row.staff_mode == "member" and row.staff_revision == 0
        assert {fk["referred_table"] for fk in inspect(db).get_foreign_keys("staff_games")} == {
            "memberships",
            "games",
        }
        db.execute(text("UPDATE memberships SET role='player',staff_mode='upload' WHERE id='m'"))
    with pytest.raises(subprocess.CalledProcessError):
        migrate("downgrade", "0033")
    with engine.begin() as db:
        assert db.scalar(text("SELECT staff_mode FROM memberships WHERE id='m'")) == "upload"
        db.execute(text("UPDATE memberships SET role='coach',staff_mode='member' WHERE id='m'"))
    engine.dispose()
    migrate("downgrade", "0017")
    with engine.connect() as db:
        assert db.execute(text("SELECT role FROM memberships WHERE id='m'")).scalar() == "coach"
    engine.dispose()


def test_audit_details_migration_preserves_existing_history(tmp_path):
    url = f"sqlite:///{tmp_path / 'audit-migration.db'}"
    env = {**os.environ, "DATABASE_URL": url}
    backend = Path(__file__).resolve().parents[1]

    def migrate(*args):
        subprocess.run([sys.executable, "-m", "alembic", *args], cwd=backend, env=env, check=True)

    migrate("upgrade", "0009")
    engine = create_engine(url)
    with engine.begin() as db:
        db.execute(
            text(
                "INSERT INTO audit_events (id,created_at,actor,action,target,team_id) VALUES ('a','2026-01-01','coach','film.delete','removed','team')"
            )
        )
    migrate("upgrade", "head")
    with engine.begin() as db:
        row = db.execute(
            text("SELECT actor,action,target,team_id,actor_name,details FROM audit_events")
        ).one()
        assert row[:5] == ("coach", "film.delete", "removed", "team", "")
        assert json.loads(row.details) == {}
        db.execute(
            text("UPDATE audit_events SET actor_name=:name,details=:details"),
            {"name": "Coach", "details": json.dumps({"title": "Final play"})},
        )
    migrate("downgrade", "0009")
    with engine.connect() as db:
        assert db.execute(text("SELECT actor,action,target,team_id FROM audit_events")).one() == (
            "coach",
            "film.delete",
            "removed",
            "team",
        )
    migrate("upgrade", "head")
    with engine.connect() as db:
        assert db.execute(text("SELECT COUNT(*) FROM audit_events")).scalar() == 1
    engine.dispose()


def test_migration_upgrade_downgrade(tmp_path):
    url = f"sqlite:///{tmp_path / 'migration.db'}"
    env = {**os.environ, "DATABASE_URL": url}
    backend = Path(__file__).resolve().parents[1]

    def migrate(*args):
        subprocess.run([sys.executable, "-m", "alembic", *args], cwd=backend, env=env, check=True)

    migrate("upgrade", "0002")
    engine = create_engine(url)
    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO films (id,title,opponent,notes,filename,content_type,size_bytes,created_at) VALUES ('legacy','Old game','','','legacy.mp4','video/mp4',10,'2026-01-01 00:00:00')"
            )
        )
    migrate("upgrade", "head")
    with engine.connect() as connection:
        assert (
            connection.execute(text("SELECT status FROM films WHERE id='legacy'")).scalar()
            == "original"
        )
        assert (
            connection.execute(
                text("SELECT source_sha256 FROM films WHERE id='legacy'")
            ).scalar_one()
            is None
        )
    assert any(
        index["column_names"] == ["source_sha256"] for index in inspect(engine).get_indexes("films")
    )
    assert isinstance(
        next(
            column
            for column in inspect(engine).get_columns("films")
            if column["name"] == "size_bytes"
        )["type"],
        BigInteger,
    )
    assert {"films", "clips", "games", "profile_avatars"} <= set(inspect(engine).get_table_names())
    assert inspect(engine).get_foreign_keys("filter_presets")[0]["referred_table"] == "teams"
    assert inspect(engine).get_foreign_keys("profile_avatars")[0]["referred_table"] == "users"
    with engine.begin() as connection:
        assert (
            connection.execute(text("SELECT game_id FROM films WHERE id='legacy'")).scalar() is None
        )
        connection.execute(
            text(
                "INSERT INTO games (id,title,opponent,created_at) VALUES ('game','Week 1','Falcons','2026-01-02 00:00:00')"
            )
        )
        connection.execute(text("UPDATE films SET game_id='game' WHERE id='legacy'"))
        connection.execute(
            text(
                "INSERT INTO clips (id,film_id,title,start_seconds,end_seconds,tag,notes,created_at) VALUES ('clip','legacy','Play',0,5,'','','2026-01-02 00:00:00')"
            )
        )
    assert any(
        index["column_names"] == ["game_id"] for index in inspect(engine).get_indexes("films")
    )
    assert any(fk["referred_table"] == "games" for fk in inspect(engine).get_foreign_keys("films"))
    migrate("downgrade", "0003")
    assert "games" not in inspect(engine).get_table_names()
    assert "filter_presets" not in inspect(engine).get_table_names()
    assert "profile_avatars" not in inspect(engine).get_table_names()
    assert {"game_id", "source_sha256"}.isdisjoint(
        column["name"] for column in inspect(engine).get_columns("films")
    )
    with engine.connect() as connection:
        assert (
            connection.execute(text("SELECT title FROM films WHERE id='legacy'")).scalar()
            == "Old game"
        )
        assert (
            connection.execute(text("SELECT film_id FROM clips WHERE id='clip'")).scalar()
            == "legacy"
        )
    migrate("upgrade", "head")
    with engine.connect() as connection:
        assert (
            connection.execute(text("SELECT game_id FROM films WHERE id='legacy'")).scalar() is None
        )
        assert (
            connection.execute(text("SELECT film_id FROM clips WHERE id='clip'")).scalar()
            == "legacy"
        )
    migrate("downgrade", "0001")
    assert "clips" not in inspect(engine).get_table_names()
    assert "films" in inspect(engine).get_table_names()
    migrate("downgrade", "base")
    assert "films" not in inspect(engine).get_table_names()
    migrate("upgrade", "head")
    assert {"films", "clips", "games", "profile_avatars"} <= set(inspect(engine).get_table_names())
    assert inspect(engine).get_foreign_keys("profile_avatars")[0]["referred_table"] == "users"
    engine.dispose()


def test_play_order_migration_preserves_games_clips_and_legacy_order(tmp_path):
    url = f"sqlite:///{tmp_path / 'order-migration.db'}"
    env = {**os.environ, "DATABASE_URL": url}
    backend = Path(__file__).resolve().parents[1]

    def migrate(*args):
        subprocess.run([sys.executable, "-m", "alembic", *args], cwd=backend, env=env, check=True)

    migrate("upgrade", "0004")
    engine = create_engine(url)
    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO games (id,title,opponent,created_at) VALUES ('g','Game','','2026-01-01')"
            )
        )
        for film_id, game_id, created_at in [
            ("b", "g", "2026-01-02"),
            ("a", "g", "2026-01-02"),
            ("c", "g", "2026-01-03"),
            ("u", None, "2026-01-01"),
        ]:
            connection.execute(
                text(
                    "INSERT INTO films (id,title,opponent,notes,filename,content_type,size_bytes,created_at,game_id) VALUES (:id,:id,'','',:filename,'video/mp4',10,:created_at,:game_id)"
                ),
                {
                    "id": film_id,
                    "filename": film_id + ".mp4",
                    "game_id": game_id,
                    "created_at": created_at,
                },
            )
        connection.execute(
            text(
                "INSERT INTO clips (id,film_id,title,start_seconds,end_seconds,tag,notes,created_at) VALUES ('clip','b','Play',0,5,'','','2026-01-02')"
            )
        )
    migrate("upgrade", "head")
    with engine.begin() as connection:
        assert connection.execute(text("SELECT id,position FROM films ORDER BY id")).all() == [
            ("a", 1),
            ("b", 2),
            ("c", 3),
            ("u", 1),
        ]
        assert (
            connection.execute(
                text("SELECT COUNT(*) FROM films WHERE pass_outcome IS NULL")
            ).scalar()
            == 4
        )
        assert connection.execute(text("SELECT film_id FROM clips")).scalar() == "b"
        assert connection.execute(text("SELECT title FROM games")).scalar() == "Game"
        assert connection.execute(text("SELECT DISTINCT scout FROM films")).scalars().all() == [
            "{}"
        ]
        assert connection.execute(text("SELECT season FROM games WHERE id='g'")).scalar() == ""
        connection.execute(
            text(
                "INSERT INTO comments (id,film_id,author,body,created_at) VALUES ('comment','b','player','Nice','2026-01-03')"
            )
        )
    migrate("downgrade", "0004")
    assert "comments" not in inspect(engine).get_table_names()
    assert "position" not in {column["name"] for column in inspect(engine).get_columns("films")}
    assert "pass_outcome" not in {column["name"] for column in inspect(engine).get_columns("films")}
    with engine.connect() as connection:
        assert connection.execute(text("SELECT COUNT(*) FROM films")).scalar() == 4
        assert connection.execute(text("SELECT film_id FROM clips")).scalar() == "b"
    engine.dispose()


def test_team_migration_assigns_library_and_preserves_children(tmp_path):
    url = f"sqlite:///{tmp_path / 'accounts-migration.db'}"
    env = {**os.environ, "DATABASE_URL": url}
    backend = Path(__file__).resolve().parents[1]

    def migrate(*args):
        subprocess.run([sys.executable, "-m", "alembic", *args], cwd=backend, env=env, check=True)

    migrate("upgrade", "0006")
    engine = create_engine(url)
    with engine.begin() as c:
        c.execute(
            text(
                "INSERT INTO games (id,title,opponent,created_at) VALUES ('g','Library','','2026-01-01')"
            )
        )
        c.execute(
            text(
                "INSERT INTO films (id,title,opponent,notes,filename,content_type,size_bytes,created_at,game_id) VALUES ('f','Film','','','f.mp4','video/mp4',10,'2026-01-01','g')"
            )
        )
        c.execute(
            text(
                "INSERT INTO clips (id,film_id,title,start_seconds,end_seconds,tag,notes,created_at) VALUES ('c','f','Clip',0,5,'','','2026-01-01')"
            )
        )
        c.execute(
            text(
                "INSERT INTO comments (id,film_id,author,body,created_at) VALUES ('m','f','Coach','Comment','2026-01-01')"
            )
        )
    migrate("upgrade", "head")
    with engine.connect() as c:
        assert (
            c.execute(text("SELECT team_id FROM films")).scalar()
            == "00000000-0000-0000-0000-000000000001"
        )
        assert (
            c.execute(text("SELECT team_id FROM games")).scalar()
            == "00000000-0000-0000-0000-000000000001"
        )
        assert c.execute(text("SELECT film_id FROM clips")).scalar() == "f"
        assert c.execute(text("SELECT film_id FROM comments")).scalar() == "f"
        assert c.execute(text("SELECT COUNT(*) FROM users")).scalar() == 0
    migrate("downgrade", "0006")
    with engine.connect() as c:
        assert c.execute(text("SELECT filename FROM films")).scalar() == "f.mp4"
        assert c.execute(text("SELECT body FROM comments")).scalar() == "Comment"
    engine.dispose()


def test_session_migration_preserves_legacy_games_and_assignments(tmp_path):
    url = f"sqlite:///{tmp_path / 'sessions.db'}"
    env = {**os.environ, "DATABASE_URL": url}
    backend = Path(__file__).resolve().parents[1]

    def migrate(*args):
        subprocess.run([sys.executable, "-m", "alembic", *args], cwd=backend, env=env, check=True)

    migrate("upgrade", "0007")
    engine = create_engine(url)
    with engine.begin() as c:
        c.execute(
            text(
                "INSERT INTO games (id,title,opponent,created_at) VALUES ('g','Legacy','Falcons','2026-01-01')"
            )
        )
        c.execute(
            text(
                "INSERT INTO films (id,title,opponent,notes,filename,content_type,size_bytes,created_at,game_id) VALUES ('f','Play','','','f.mp4','video/mp4',10,'2026-01-01','g')"
            )
        )
    migrate("upgrade", "head")
    with engine.connect() as c:
        assert c.execute(
            text(
                "SELECT title,opponent,session_type,event,participants,played_on,notes,tags FROM games"
            )
        ).one() == ("Legacy", "Falcons", "match", "", "", None, "", "[]")
        assert c.execute(text("SELECT game_id FROM films")).scalar() == "g"
    migrate("downgrade", "0007")
    with engine.connect() as c:
        assert c.execute(text("SELECT title FROM games")).scalar() == "Legacy"
        assert c.execute(text("SELECT game_id FROM films")).scalar() == "g"
    engine.dispose()


def test_play_metadata_migration_preserves_library_and_discussion(tmp_path):
    url = f"sqlite:///{tmp_path / 'play-metadata.db'}"
    env = {**os.environ, "DATABASE_URL": url}
    backend = Path(__file__).resolve().parents[1]

    def migrate(*args):
        subprocess.run([sys.executable, "-m", "alembic", *args], cwd=backend, env=env, check=True)

    migrate("upgrade", "0008")
    engine = create_engine(url)
    with engine.begin() as c:
        c.execute(
            text(
                "INSERT INTO games (id,title,opponent,created_at) VALUES ('g','Game','','2026-01-01')"
            )
        )
        c.execute(
            text(
                "INSERT INTO films (id,title,opponent,notes,filename,content_type,size_bytes,created_at,game_id,position) VALUES ('f','Play','','Legacy note','f.mp4','video/mp4',10,'2026-01-01','g',3)"
            )
        )
        c.execute(
            text(
                "INSERT INTO clips (id,film_id,title,start_seconds,end_seconds,tag,notes,created_at) VALUES ('c','f','Clip',0,5,'','','2026-01-01')"
            )
        )
        c.execute(
            text(
                "INSERT INTO comments (id,film_id,author,body,created_at) VALUES ('m','f','Coach','Discussion','2026-01-01')"
            )
        )
    migrate("upgrade", "head")
    with engine.begin() as c:
        assert c.execute(
            text(
                "SELECT down,distance,formation,offense_call,defense_call,result,tags,comment FROM films"
            )
        ).one() == (None, None, "", "", "", "", "[]", "")
        c.execute(text("UPDATE films SET down=2,distance=8,comment='Observation' WHERE id='f'"))
        assert c.execute(text("SELECT notes,game_id,position,filename FROM films")).one() == (
            "Legacy note",
            "g",
            3,
            "f.mp4",
        )
        assert c.execute(text("SELECT film_id FROM clips")).scalar() == "f"
        assert c.execute(text("SELECT body FROM comments")).scalar() == "Discussion"
    migrate("downgrade", "0008")
    with engine.connect() as c:
        assert c.execute(text("SELECT notes,game_id,position FROM films")).one() == (
            "Legacy note",
            "g",
            3,
        )
        assert c.execute(text("SELECT body FROM comments")).scalar() == "Discussion"
    migrate("upgrade", "head")
    with engine.connect() as c:
        assert c.execute(text("SELECT down,comment FROM films")).one() == (None, "")
    engine.dispose()


def test_drawing_migration_preserves_films_and_cascades(tmp_path):
    url = f"sqlite:///{tmp_path / 'drawings.db'}"
    env = {**os.environ, "DATABASE_URL": url}
    backend = Path(__file__).resolve().parents[1]

    def migrate(*args):
        subprocess.run([sys.executable, "-m", "alembic", *args], cwd=backend, env=env, check=True)

    migrate("upgrade", "0010")
    engine = create_engine(url)
    with engine.begin() as db:
        db.execute(
            text(
                "INSERT INTO films (id,title,opponent,notes,filename,content_type,size_bytes,created_at) VALUES ('f','Play','','','f.mp4','video/mp4',10,'2026-01-01')"
            )
        )
    migrate("upgrade", "head")
    with engine.begin() as db:
        db.execute(text("PRAGMA foreign_keys=ON"))
        db.execute(
            text(
                "INSERT INTO video_drawings (id,film_id,time_us,schema_version,shapes,revision,author,created_at,updated_at) VALUES ('d','f',33367,1,'[]',1,'Coach','2026-01-01','2026-01-01')"
            )
        )
        assert db.execute(text("SELECT time_us FROM video_drawings")).scalar() == 33367
        db.execute(text("DELETE FROM films WHERE id='f'"))
        assert db.execute(text("SELECT COUNT(*) FROM video_drawings")).scalar() == 0
    migrate("downgrade", "0010")
    assert "video_drawings" not in inspect(engine).get_table_names()
    assert "films" in inspect(engine).get_table_names()
    migrate("upgrade", "head")
    assert "video_drawings" in inspect(engine).get_table_names()
    engine.dispose()


def test_idle_expiry_migration_expires_legacy_sessions(tmp_path):
    url = f"sqlite:///{tmp_path / 'idle-expiry.db'}"
    env = {**os.environ, "DATABASE_URL": url}
    backend = Path(__file__).resolve().parents[1]

    def migrate(*args):
        subprocess.run([sys.executable, "-m", "alembic", *args], cwd=backend, env=env, check=True)

    migrate("upgrade", "0007")
    engine = create_engine(url)
    with engine.begin() as db:
        db.execute(
            text(
                "INSERT INTO users (id,email,name,password_hash,disabled,is_maintainer) VALUES ('u','u@example.com','User','hash',0,0)"
            )
        )
        db.execute(
            text(
                "INSERT INTO login_sessions (digest,user_id,expires_at) VALUES ('d','u','2099-01-01 00:00:00')"
            )
        )
    migrate("upgrade", "head")
    with engine.connect() as db:
        assert (
            db.execute(text("SELECT idle_expires_at FROM login_sessions WHERE digest='d'")).scalar()
            == "1970-01-01 00:00:00+00:00"
        )
    migrate("downgrade", "0014")
    assert "idle_expires_at" not in {
        column["name"] for column in inspect(engine).get_columns("login_sessions")
    }
    engine.dispose()


def test_comment_author_upgrade_preserves_legacy_comments(tmp_path):
    url = f"sqlite:///{tmp_path / 'comments.db'}"
    env = {**os.environ, "DATABASE_URL": url}
    backend = Path(__file__).resolve().parents[1]

    def migrate(*args):
        subprocess.run([sys.executable, "-m", "alembic", *args], cwd=backend, env=env, check=True)

    migrate("upgrade", "0018")
    engine = create_engine(url)
    with engine.begin() as db:
        db.execute(
            text(
                "INSERT INTO films (id,title,opponent,notes,filename,content_type,size_bytes,created_at) VALUES ('f','F','','','f.mp4','video/mp4',1,'2026-01-01')"
            )
        )
        db.execute(
            text(
                "INSERT INTO comments (id,film_id,author,body,created_at) VALUES ('c','f','Coach','Text','2026-01-01')"
            )
        )
    migrate("upgrade", "head")
    with engine.connect() as db:
        assert db.execute(text("SELECT author,body,author_user_id FROM comments")).one() == (
            "Coach",
            "Text",
            None,
        )
    migrate("downgrade", "0018")
    with engine.connect() as db:
        assert db.execute(text("SELECT author,body FROM comments")).one() == ("Coach", "Text")
    engine.dispose()


def test_profile_upgrade_preserves_names_without_guessing_boundaries(tmp_path):
    url = f"sqlite:///{tmp_path / 'profile.db'}"
    env = {**os.environ, "DATABASE_URL": url}
    backend = Path(__file__).resolve().parents[1]

    def migrate(*args):
        subprocess.run([sys.executable, "-m", "alembic", *args], cwd=backend, env=env, check=True)

    migrate("upgrade", "0020")
    engine = create_engine(url)
    with engine.begin() as db:
        db.execute(
            text(
                "INSERT INTO users (id,email,name,password_hash,disabled,is_maintainer) VALUES ('u','legacy','Mary Ann de la Cruz','hash',0,0)"
            )
        )
    migrate("upgrade", "head")
    with engine.begin() as db:
        assert db.execute(
            text("SELECT name,first_name,last_name,jersey_number,position FROM users")
        ).one() == ("Mary Ann de la Cruz", None, None, None, None)
        db.execute(
            text(
                "UPDATE users SET first_name='Mary Ann', last_name='Ford', name='Mary Ann Ford', jersey_number='00'"
            )
        )
    migrate("downgrade", "0020")
    with engine.connect() as db:
        assert db.execute(text("SELECT name,email FROM users")).one() == ("Mary Ann Ford", "legacy")
        columns = {column["name"] for column in inspect(db).get_columns("users")}
        assert not columns.intersection({"first_name", "last_name", "jersey_number", "position"})
    engine.dispose()


def test_multi_team_upgrade_pins_previous_selection_and_preserves_memberships(tmp_path):
    url = f"sqlite:///{tmp_path / 'teams.db'}"
    env = {**os.environ, "DATABASE_URL": url}
    backend = Path(__file__).resolve().parents[1]

    def migrate(*args):
        subprocess.run([sys.executable, "-m", "alembic", *args], cwd=backend, env=env, check=True)

    migrate("upgrade", "0021")
    engine = create_engine(url)
    with engine.begin() as db:
        db.execute(text("INSERT INTO teams (id,name) VALUES ('b','B'), ('a','A')"))
        db.execute(
            text(
                "INSERT INTO users (id,email,name,password_hash,disabled,is_maintainer) VALUES ('u','u','U','hash',0,0)"
            )
        )
        db.execute(
            text(
                "INSERT INTO memberships (id,user_id,team_id,role) VALUES ('m1','u','b','coach'), ('m2','u','a','player')"
            )
        )
        db.execute(
            text(
                "INSERT INTO login_sessions (digest,user_id,expires_at,idle_expires_at) VALUES ('d','u','2099-01-01','2099-01-01')"
            )
        )
    migrate("upgrade", "0025")
    with engine.begin() as db:
        assert db.execute(text("SELECT default_team_id FROM users")).scalar() == "a"
        assert db.execute(text("SELECT active_team_id FROM login_sessions")).scalar() == "a"
        db.execute(text("UPDATE memberships SET role='manager' WHERE team_id='b'"))
    migrate("upgrade", "0026")
    with engine.connect() as db:
        assert db.scalar(text("SELECT role FROM memberships WHERE team_id='b'")) == "coach"
        assert not db.scalar(text("SELECT count(*) FROM organization_admins"))
    migrate("downgrade", "0021")
    with engine.connect() as db:
        assert db.execute(text("SELECT team_id,role FROM memberships ORDER BY team_id")).all() == [
            ("a", "player"),
            ("b", "coach"),
        ]
        assert "team_join_codes" not in inspect(db).get_table_names()
    engine.dispose()


def verify_organization_migration(url):
    from app.account_models import INITIAL_ORGANIZATION

    env = {**os.environ, "DATABASE_URL": url}
    backend = Path(__file__).resolve().parents[1]

    def migrate(*args):
        subprocess.run([sys.executable, "-m", "alembic", *args], cwd=backend, env=env, check=True)

    migrate("upgrade", "0022")
    engine = create_engine(url)
    try:
        with engine.begin() as db:
            db.execute(text("INSERT INTO teams (id,name) VALUES ('one','Herren'), ('two','Damen')"))
            db.execute(
                text(
                    "INSERT INTO users (id,email,name,password_hash,disabled,is_maintainer,default_team_id) VALUES ('u','u','U','hash',false,true,'two')"
                )
            )
            db.execute(
                text(
                    "INSERT INTO memberships (id,user_id,team_id,role) VALUES ('m1','u','one','manager'),('m2','u','two','coach')"
                )
            )
            db.execute(
                text(
                    "INSERT INTO login_sessions (digest,user_id,expires_at,idle_expires_at,active_team_id) VALUES ('d','u','2099-01-01','2099-01-01','one')"
                )
            )
            db.execute(
                text(
                    "INSERT INTO films (id,title,team_id,opponent,notes,filename,content_type,size_bytes,created_at) VALUES ('f','F','two','','','f.mp4','video/mp4',1,'2026-01-01')"
                )
            )
            db.execute(
                text(
                    "INSERT INTO audit_events (id,created_at,actor,action,target,team_id) VALUES ('a','2026-01-01','u','film.upload','f','two'),('b','2026-01-01','u','login','u',NULL),('c','2026-01-01','u','teams.delete','previous','previous'),('d','2026-01-01','u','user.password.change','u','two')"
                )
            )
        for stage in range(2):
            migrate("upgrade", "0023")
            with engine.begin() as db:
                assert db.execute(text("SELECT count(*) FROM organizations")).scalar() == 1
                assert db.execute(text("SELECT count(*) FROM organization_admins")).scalar() == 0
                assert db.execute(
                    text("SELECT distinct organization_id FROM teams")
                ).scalars().all() == [INITIAL_ORGANIZATION]
                assert db.execute(
                    text("SELECT organization_id FROM audit_events ORDER BY id")
                ).scalars().all() == [INITIAL_ORGANIZATION, None, None, None]
                assert db.execute(
                    text("SELECT team_id,role FROM memberships ORDER BY id")
                ).all() == [("one", "manager"), ("two", "coach")]
                assert db.execute(text("SELECT team_id,filename FROM films")).one() == (
                    "two",
                    "f.mp4",
                )
                assert db.execute(text("SELECT default_team_id FROM users")).scalar() == "two"
                assert (
                    db.execute(text("SELECT active_team_id FROM login_sessions")).scalar() == "one"
                )
            if stage == 0:
                migrate("downgrade", "0022")
                with engine.connect() as db:
                    assert "organizations" not in inspect(db).get_table_names()
                    assert db.execute(text("SELECT count(*) FROM audit_events")).scalar() == 4
        # Club-only admins, multi-team users, and nonmembers must remain distinct.
        with engine.begin() as db:
            db.execute(
                text(
                    "INSERT INTO users (id,email,name,password_hash,disabled,is_maintainer) VALUES ('admin','club','Admin','hash',false,false),('ops','platform','Ops','hash',false,true)"
                )
            )
            db.execute(
                text(
                    "INSERT INTO organization_admins (organization_id,user_id) VALUES (:id,'admin'),(:id,'u')"
                ),
                {"id": INITIAL_ORGANIZATION},
            )
            db.execute(
                text(
                    "INSERT INTO account_tokens (id,digest,kind,email,team_id,role,expires_at,used) VALUES ('invite','i','invite','invite@example.test','one','coach','2099-01-01',false),('reset','r','reset','u','two','player','2099-01-01',false)"
                )
            )
            db.execute(
                text(
                    "INSERT INTO organizations (id, name) VALUES ('custom','Default organization')"
                )
            )
        for stage in range(3):
            migrate("upgrade", "0025")
            with engine.begin() as db:
                assert (
                    db.execute(
                        text(
                            "SELECT count(*) FROM teams WHERE deleted_at IS NOT NULL OR purge_started_at IS NOT NULL"
                        )
                    ).scalar()
                    == 0
                )
                names = dict(db.execute(text("SELECT id,name FROM organizations")).all())
                assert names["custom"] == "Default organization"
                assert (
                    names[INITIAL_ORGANIZATION]
                    == ["Default club", "DeLaSalle Saints", "Default organization"][stage]
                )
                assert db.execute(
                    text(
                        "SELECT organization_id,user_id FROM organization_memberships ORDER BY user_id"
                    )
                ).all() == [(INITIAL_ORGANIZATION, "admin"), (INITIAL_ORGANIZATION, "u")]
                assert db.execute(
                    text("SELECT user_id FROM organization_admins ORDER BY user_id")
                ).scalars().all() == ["admin", "u"]
                assert db.execute(
                    text("SELECT kind,organization_id,team_id FROM account_tokens ORDER BY id")
                ).all() == [("invite", INITIAL_ORGANIZATION, "one"), ("reset", None, None)]
                assert (
                    db.execute(text("SELECT default_team_id FROM users WHERE id='u'")).scalar()
                    == "two"
                )
                assert (
                    db.execute(text("SELECT active_team_id FROM login_sessions")).scalar() == "one"
                )
                assert db.execute(
                    text("SELECT team_id,role FROM memberships ORDER BY id")
                ).all() == [("one", "manager"), ("two", "coach")]
                if stage == 0:
                    db.execute(
                        text(
                            "INSERT INTO account_tokens (id,digest,kind,email,organization_id,team_id,role,expires_at,used) VALUES ('club','c','invite','club@example.test',:id,NULL,'player','2099-01-01',false)"
                        ),
                        {"id": INITIAL_ORGANIZATION},
                    )
            if stage < 2:
                migrate("downgrade", "0023")
                with engine.begin() as db:
                    db.execute(
                        text("UPDATE organizations SET name=:name WHERE id=:id"),
                        {
                            "id": INITIAL_ORGANIZATION,
                            "name": "DeLaSalle Saints" if stage == 0 else "Default organization",
                        },
                    )
                    if stage == 1:
                        db.execute(
                            text(
                                "INSERT INTO audit_events (id,created_at,actor,action,target,organization_id,details) VALUES ('rename','2026-01-02','u','organization.update',:id,:id,:details)"
                            ),
                            {
                                "id": INITIAL_ORGANIZATION,
                                "details": json.dumps(
                                    {
                                        "changes": {
                                            "name": {
                                                "before": "DeLaSalle Saints",
                                                "after": "Default organization",
                                            }
                                        }
                                    }
                                ),
                            },
                        )
                    assert "organization_memberships" not in inspect(db).get_table_names()
                    assert db.execute(
                        text("SELECT id FROM account_tokens ORDER BY id")
                    ).scalars().all() == ["invite", "reset"]
        # A former team manager cannot silently acquire any club-wide authority.
        with engine.begin() as db:
            db.execute(text("DELETE FROM organization_admins WHERE user_id='u'"))
            db.execute(
                text(
                    "INSERT INTO team_join_codes(digest,issuer_id,role,expires_at) VALUES ('old','m1','coach','2099-01-01')"
                )
            )
            db.execute(
                text(
                    "INSERT INTO account_tokens(id,digest,kind,email,team_id,role,expires_at,used) VALUES ('mgr','mgr','invite','pending@example.test','one','manager','2099-01-01',false)"
                )
            )
        migrate("upgrade", "0026")
        with engine.begin() as db:
            assert db.execute(text("SELECT role FROM memberships ORDER BY id")).scalars().all() == [
                "coach",
                "coach",
            ]
            assert db.execute(text("SELECT user_id FROM organization_admins")).scalars().all() == [
                "admin"
            ]
            assert db.scalar(text("SELECT count(*) FROM team_join_codes")) == 0
            assert db.scalar(text("SELECT count(*) FROM teams WHERE members_can_edit_stats")) == 0
            assert db.execute(
                text("SELECT role, used FROM account_tokens WHERE id='mgr'")
            ).one() == ("coach", True)
            assert not db.scalar(text("SELECT used FROM account_tokens WHERE id='invite'"))
            assert db.scalar(text("SELECT filename FROM films WHERE id='f'")) == "f.mp4"
            assert (
                db.scalar(text("SELECT active_team_id FROM login_sessions WHERE digest='d'"))
                == "one"
            )
            db.execute(
                text(
                    "INSERT INTO team_join_codes(digest,issuer_user_id,team_id,role,expires_at) VALUES ('club','admin','one','coach','2099-01-01')"
                )
            )
        migrate("downgrade", "0025")
        with engine.connect() as db:
            assert "members_can_edit_stats" not in {
                col["name"] for col in inspect(db).get_columns("teams")
            }
            assert db.scalar(text("SELECT count(*) FROM team_join_codes")) == 0
            assert db.scalar(text("SELECT role FROM memberships WHERE id='m1'")) == "coach"
        migrate("upgrade", "0026")
    finally:
        engine.dispose()


def test_organization_migration_preserves_teams_audit_and_footage(tmp_path):
    verify_organization_migration(f"sqlite:///{tmp_path / 'organizations.db'}")


def test_matchup_migration_seeds_only_distinct_nonempty_team_seasons(tmp_path):
    url = f"sqlite:///{tmp_path / 'seasons.db'}"
    backend = Path(__file__).resolve().parents[1]

    def migrate(*args):
        subprocess.run(
            [sys.executable, "-m", "alembic", *args],
            cwd=backend,
            env={**os.environ, "DATABASE_URL": url},
            check=True,
        )

    migrate("upgrade", "0028")
    engine = create_engine(url)
    with engine.begin() as db:
        db.execute(
            text(
                "INSERT INTO games (id,title,opponent,created_at,season,team_id) "
                "VALUES (:id,'Legacy','Other','2026-01-01',:season,:team)"
            ),
            [
                {"id": str(index), "season": season, "team": team}
                for index, (team, season) in enumerate(
                    [("a", "League"), ("a", "league"), ("a", "  "), ("b", "League")]
                )
            ],
        )
        db.execute(
            text(
                "INSERT INTO playbook_options (id, team_id, field, value) VALUES ('o','a','formation','League')"
            )
        )
    for _ in range(2):
        migrate("upgrade", "0029")
        with engine.connect() as db:
            assert db.execute(text("SELECT DISTINCT home_team,away_team FROM games")).all() == [
                ("", "")
            ]
            assert db.execute(
                text(
                    "SELECT team_id,season_key FROM playbook_options WHERE field='season' ORDER BY team_id"
                )
            ).all() == [("a", "league"), ("b", "league")]
        migrate("downgrade", "0028")
        with engine.connect() as db:
            assert db.execute(text("SELECT field,value FROM playbook_options")).all() == [
                ("formation", "League")
            ]
            assert db.execute(
                text("SELECT title,opponent,season FROM games WHERE id='1'")
            ).one() == ("Legacy", "Other", "league")
    engine.dispose()


def test_session_week_migration_preserves_existing_matchups_and_enforces_range(tmp_path):
    import pytest
    from sqlalchemy.exc import IntegrityError

    url = f"sqlite:///{tmp_path / 'session-week.db'}"
    backend = Path(__file__).resolve().parents[1]

    def migrate(*args):
        subprocess.run(
            [sys.executable, "-m", "alembic", *args],
            cwd=backend,
            env={**os.environ, "DATABASE_URL": url},
            check=True,
        )

    migrate("upgrade", "0029")
    engine = create_engine(url)
    with engine.begin() as db:
        db.execute(
            text(
                "INSERT INTO games (id,title,opponent,created_at,season,home_team,away_team) "
                "VALUES ('g','Week 2','','2026-01-01','League','SAI','PAN')"
            )
        )
    migrate("upgrade", "0030")
    with engine.begin() as db:
        assert db.scalar(text("SELECT week FROM games WHERE id='g'")) is None
        for value in (0, 1.5, 1000):
            with pytest.raises(IntegrityError):
                db.execute(text("UPDATE games SET week=:value"), {"value": value})
        db.execute(text("UPDATE games SET week=999"))
    migrate("downgrade", "0029")
    with engine.connect() as db:
        assert "week" not in {col["name"] for col in inspect(db).get_columns("games")}
        assert db.execute(text("SELECT title,season,home_team,away_team FROM games")).one() == (
            "Week 2",
            "League",
            "SAI",
            "PAN",
        )
    engine.dispose()


def test_session_trash_migration_never_exposes_retained_sessions(tmp_path):
    import pytest

    url = f"sqlite:///{tmp_path / 'session-trash.db'}"
    backend = Path(__file__).resolve().parents[1]

    def migrate(*args):
        subprocess.run(
            [sys.executable, "-m", "alembic", *args],
            cwd=backend,
            env={**os.environ, "DATABASE_URL": url},
            check=True,
        )

    migrate("upgrade", "0030")
    engine = create_engine(url)
    with engine.begin() as db:
        db.execute(
            text(
                "INSERT INTO games (id,title,opponent,created_at,week) "
                "VALUES ('game','Legacy','','2026-01-01',6)"
            )
        )
    migrate("upgrade", "0031")
    with engine.begin() as db:
        assert db.execute(text("SELECT week,deleted_at,purge_started_at FROM games")).one() == (
            6,
            None,
            None,
        )
        db.execute(text("UPDATE games SET deleted_at='2026-01-01'"))
    with pytest.raises(subprocess.CalledProcessError):
        migrate("downgrade", "0030")
    with engine.begin() as db:
        assert db.scalar(text("SELECT deleted_at FROM games")) == "2026-01-01"
        db.execute(text("UPDATE games SET deleted_at=NULL"))
    migrate("downgrade", "0030")
    with engine.connect() as db:
        assert db.execute(text("SELECT title,week FROM games")).one() == ("Legacy", 6)
        assert "deleted_at" not in {col["name"] for col in inspect(db).get_columns("games")}
    engine.dispose()


def test_play_field_upgrade_preserves_legacy_data_and_guards_downgrade(tmp_path):
    import pytest
    from app.account_models import INITIAL_TEAM
    from test_filter_presets import FILTERS

    url = f"sqlite:///{tmp_path / 'fields.db'}"
    backend = Path(__file__).resolve().parents[1]

    def migrate(*args):
        subprocess.run(
            [sys.executable, "-m", "alembic", *args],
            cwd=backend,
            env={**os.environ, "DATABASE_URL": url},
            check=True,
        )

    migrate("upgrade", "0031")
    engine = create_engine(url)
    original = {"unit": "O", "receiver": "#12", "retired": "rare"}
    with engine.begin() as db:
        db.execute(
            text(
                "INSERT INTO films (id,title,opponent,notes,filename,content_type,size_bytes,created_at,scout) "
                "VALUES ('film','Trips','','','legacy.mp4','video/mp4',20,'2026-01-01',:scout)"
            ),
            {"scout": json.dumps(original)},
        )
        db.execute(
            text(
                "INSERT INTO filter_presets (id,team_id,name,filters) VALUES ('filter',:team,'Saved',:filters)"
            ),
            {"team": INITIAL_TEAM, "filters": json.dumps(FILTERS)},
        )
        db.execute(
            text(
                "INSERT INTO comments (id,film_id,author,body,created_at) VALUES ('c','film','Coach','Look','2026-01-01')"
            )
        )
        db.execute(
            text(
                "INSERT INTO video_drawings (id,film_id,time_us,schema_version,shapes,revision,author,created_at,updated_at) "
                "VALUES ('d','film',100,1,'[]',2,'Coach','2026-01-01','2026-01-02')"
            )
        )
    # Reconnect after external DDL so SQLite refreshes its cached schema.
    engine.dispose()
    migrate("upgrade", "0032")
    with engine.begin() as db:
        assert inspect(db).get_foreign_keys("play_fields")[0]["referred_table"] == "teams"
        row = db.execute(text("SELECT scout,custom_fields FROM films WHERE id='film'")).one()
        assert json.loads(row.scout) == original and json.loads(row.custom_fields) == {}
        assert json.loads(db.scalar(text("SELECT filters FROM filter_presets"))) == FILTERS
        assert db.execute(text("SELECT film_id,body FROM comments")).one() == ("film", "Look")
        assert db.execute(text("SELECT film_id,time_us,revision FROM video_drawings")).one() == (
            "film",
            100,
            2,
        )
        db.execute(
            text(
                "INSERT INTO play_fields (id,team_id,label,label_key,kind,options,version) "
                "VALUES ('drill',:team,'Drill','drill','choice',:options,1)"
            ),
            {"team": INITIAL_TEAM, "options": json.dumps([{"id": "serve", "label": "Serve"}])},
        )
        db.execute(
            text("UPDATE films SET custom_fields=:values WHERE id='film'"),
            {"values": json.dumps({"drill": "serve"})},
        )
    engine.dispose()
    migrate("upgrade", "0033")
    with engine.begin() as db:
        assert inspect(db).get_foreign_keys("team_templates")[0]["referred_table"] == "teams"
        assert json.loads(db.scalar(text("SELECT custom_fields FROM films"))) == {"drill": "serve"}
        assert db.scalar(text("SELECT label FROM play_fields")) == "Drill"
        assert json.loads(db.scalar(text("SELECT filters FROM filter_presets"))) == FILTERS
        db.execute(
            text(
                "INSERT INTO team_templates (id,team_id,revision,season,season_key,setup) "
                "VALUES ('winter',:team,1,'Winter','winter','{}')"
            ),
            {"team": INITIAL_TEAM},
        )
    with pytest.raises(subprocess.CalledProcessError):
        migrate("downgrade", "0032")
    with engine.begin() as db:
        assert db.scalar(text("SELECT season FROM team_templates")) == "Winter"
        db.execute(text("DELETE FROM team_templates"))
    engine.dispose()
    migrate("downgrade", "0032")
    with pytest.raises(subprocess.CalledProcessError):
        migrate("downgrade", "0031")
    with engine.begin() as db:
        assert db.scalar(text("SELECT label FROM play_fields")) == "Drill"
        db.execute(text("DELETE FROM play_fields"))
    engine.dispose()
    migrate("downgrade", "0031")
    with engine.connect() as db:
        assert "custom_fields" not in {col["name"] for col in inspect(db).get_columns("films")}
        assert json.loads(db.scalar(text("SELECT scout FROM films"))) == original
    engine.dispose()


def test_player_review_upgrade_preserves_participants_cues_and_scoped_children(tmp_path):
    import pytest

    url = f"sqlite:///{tmp_path / 'player-review.db'}"
    env = {**os.environ, "DATABASE_URL": url}
    backend = Path(__file__).resolve().parents[1]

    def migrate(*args):
        subprocess.run([sys.executable, "-m", "alembic", *args], cwd=backend, env=env, check=True)

    migrate("upgrade", "0043")
    engine = create_engine(url)
    with engine.begin() as db:
        db.execute(text("PRAGMA foreign_keys=ON"))
        db.execute(
            text(
                "INSERT INTO users (id,email,name,password_hash,disabled,is_maintainer) VALUES ('u','u@example.test','A','hash',0,0)"
            )
        )
        db.execute(
            text(
                "INSERT INTO films (id,title,opponent,notes,filename,content_type,size_bytes,created_at) VALUES ('f','Practice','','','f.webm','video/webm',1,'2026-01-01')"
            )
        )
        db.execute(text("INSERT INTO roster_players (id,team_id) SELECT 'p',id FROM teams"))
        db.execute(
            text(
                "INSERT INTO roster_entries (id,season,revision,name,number,position,active) VALUES ('p','',1,'','12','',1)"
            )
        )
        db.execute(
            text(
                "INSERT INTO film_player_links (film_id,field,player_id,season) VALUES ('f','receiver','p','')"
            )
        )
        db.execute(
            text(
                "INSERT INTO teaching_boards (id,team_id,kind,name,revision) SELECT 'b',id,'playlist','Practice',1 FROM teams"
            )
        )
        db.execute(
            text("INSERT INTO teaching_items (id,board_id,position,film_id) VALUES ('i','b',0,'f')")
        )
        db.execute(
            text(
                "INSERT INTO teaching_cues (item_id, owner, film_id, revision, prompt, layers) VALUES ('i','u','f',1,'private','[]')"
            )
        )
    migrate("upgrade", "0044")
    tables = (
        "participant_sets",
        "participant_tags",
        "personal_participants",
        "teaching_quizzes",
        "film_questions",
    )
    with engine.begin() as db:
        db.execute(text("PRAGMA foreign_keys=ON"))
        assert db.scalar(text("SELECT player_id FROM film_player_links")) == "p"
        assert db.scalar(text("SELECT prompt FROM teaching_cues")) == "private"
        assert all(not db.scalar(text(f"SELECT count(*) FROM {table}")) for table in tables)
        db.execute(text("INSERT INTO participant_sets (film_id,revision) VALUES ('f',1)"))
        db.execute(
            text(
                "INSERT INTO participant_tags (film_id,position,player_id,season,role) VALUES ('f',0,'p','','Corner')"
            )
        )
        db.execute(
            text(
                "INSERT INTO personal_participants (owner,team_id,player_id) SELECT 'u',id,'p' FROM teams"
            )
        )
        db.execute(
            text(
                "INSERT INTO teaching_quizzes (item_id,film_id,seconds,question,explanation,revision) VALUES ('i','f',4,'Where?','Look',1)"
            )
        )
        db.execute(
            text(
                "INSERT INTO film_questions (id,team_id,film_id,owner,created_at,seconds,question,read) SELECT 'q',id,'f','u','2026-01-01',4,'Why?',0 FROM teams"
            )
        )
    with pytest.raises(subprocess.CalledProcessError):
        migrate("downgrade", "0043")
    with engine.begin() as db:
        db.execute(text("PRAGMA foreign_keys=ON"))
        assert db.scalar(text("SELECT seconds FROM film_questions")) == 4
        db.execute(text("DELETE FROM users"))
        assert not db.scalar(text("SELECT count(*) FROM personal_participants"))
        assert not db.scalar(text("SELECT count(*) FROM film_questions"))
        assert db.scalar(text("SELECT question FROM teaching_quizzes")) == "Where?"
        db.execute(text("DELETE FROM films"))
        assert all(not db.scalar(text(f"SELECT count(*) FROM {table}")) for table in tables)
    migrate("downgrade", "0043")
    assert set(inspect(engine).get_table_names()).isdisjoint(tables)
    engine.dispose()


def test_highlight_upgrade_never_infers_permission_or_drops_export_history(tmp_path):
    import pytest
    from sqlalchemy.exc import IntegrityError

    url = f"sqlite:///{tmp_path / 'highlights.db'}"
    env = {**os.environ, "DATABASE_URL": url}
    backend = Path(__file__).resolve().parents[1]

    def migrate(*args):
        subprocess.run([sys.executable, "-m", "alembic", *args], cwd=backend, env=env, check=True)

    migrate("upgrade", "0044")
    engine = create_engine(url)
    with engine.begin() as db:
        db.execute(
            text(
                "INSERT INTO users (id,email,name,password_hash,disabled,is_maintainer) VALUES ('u','u@example.test','A','hash',0,0)"
            )
        )
        db.execute(
            text(
                "INSERT INTO films (id,title,opponent,notes,filename,content_type,size_bytes,created_at) VALUES ('f','Practice','','private','f.webm','video/webm',1,'2026-01-01')"
            )
        )
    migrate("upgrade", "0045")
    with engine.begin() as db:
        db.execute(text("PRAGMA foreign_keys=ON"))
        assert db.scalar(text("SELECT notes FROM films")) == "private"
        assert not db.scalar(text("SELECT count(*) FROM highlight_nominations"))
        assert not db.scalar(text("SELECT count(*) FROM highlight_jobs"))
        db.execute(
            text(
                "INSERT INTO highlight_nominations (film_id,team_id,revision,nominated,approved,consent,source_stamp) SELECT 'f',id,1,1,0,0,'stamp' FROM teams"
            )
        )
        insert = text(
            "INSERT INTO highlight_jobs (id,owner,team_id,items,created_at,state,attempts,artifact) SELECT :id,'u',id,'[]','2026-01-01','queued',0,:id FROM teams"
        )
        db.execute(insert, {"id": "a"})
        with pytest.raises(IntegrityError):
            db.execute(insert, {"id": "b"})
    with pytest.raises(subprocess.CalledProcessError):
        migrate("downgrade", "0044")
    with engine.begin() as db:
        db.execute(text("PRAGMA foreign_keys=ON"))
        assert db.scalar(text("SELECT id FROM highlight_jobs")) == "a"
        db.execute(text("DELETE FROM users"))
        db.execute(text("DELETE FROM films"))
        assert not db.scalar(text("SELECT count(*) FROM highlight_jobs"))
        assert not db.scalar(text("SELECT count(*) FROM highlight_nominations"))
    migrate("downgrade", "0044")
    assert "highlight_jobs" not in inspect(engine).get_table_names()


def test_preview_upgrade_preserves_existing_status_and_source(tmp_path):
    import pytest
    from sqlalchemy.exc import IntegrityError

    url = f"sqlite:///{tmp_path / 'preview.db'}"
    env = {**os.environ, "DATABASE_URL": url}
    backend = Path(__file__).resolve().parents[1]

    def migrate(*args):
        subprocess.run([sys.executable, "-m", "alembic", *args], cwd=backend, env=env, check=True)

    migrate("upgrade", "0045")
    engine = create_engine(url)
    with engine.begin() as db:
        db.execute(
            text(
                "INSERT INTO films (id,title,opponent,notes,filename,status,content_type,size_bytes,created_at) VALUES ('f','Practice','','private','f.webm','ready','video/webm',1,'2026-01-01')"
            )
        )
    migrate("upgrade", "0046")
    with engine.begin() as db:
        assert db.execute(
            text("SELECT status,filename,notes,preview_status,preview_stamp FROM films")
        ).one() == ("ready", "f.webm", "private", None, None)
        with pytest.raises(IntegrityError):
            db.execute(text("UPDATE films SET preview_status='bad'"))
        db.execute(text("UPDATE films SET preview_status='processing'"))
    with pytest.raises(subprocess.CalledProcessError):
        migrate("downgrade", "0045")
    with engine.begin() as db:
        assert db.scalar(text("SELECT preview_status FROM films")) == "processing"
        db.execute(text("UPDATE films SET preview_status=NULL"))
    migrate("downgrade", "0045")
    with engine.begin() as db:
        assert db.scalar(text("SELECT filename FROM films")) == "f.webm"

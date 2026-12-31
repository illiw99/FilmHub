"""Reversible removal, per-team access boundaries and durable worker cleanup."""

from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select
from test_accounts import ORIGIN, login
from test_organization_memberships import accept
from test_organizations import delegate, provision, ROOT

from app import config, worker, team_trash
from app.account_models import (
    INITIAL_ORGANIZATION,
    INITIAL_TEAM,
    Audit,
    Membership,
    OrganizationMembership,
    Team,
    User,
)
from app.main import app
from app.models import (
    Game,
    Film,
    Clip,
    Comment,
    DrawingScene,
    PlaybookOption,
    PlayPreset,
    FilterPreset,
    PlayField,
    TeamTemplate,
)

pytest_plugins = ("test_accounts",)
OTHER = ROOT + "/teams/other"
CLOCK = datetime(2027, 1, 1, 12, 34, 56, 123456, tzinfo=timezone.utc)
DEADLINE = CLOCK + timedelta(days=30)


def set_time(monkeypatch, instant):
    monkeypatch.setattr(team_trash, "now", lambda: instant)


def test_archive_hides_every_team_surface_without_erasing_film_roles_or_club(accounts, monkeypatch):
    platform, sessions = accounts
    login(platform)
    foreign = provision(platform)
    delegate(platform)
    set_time(monkeypatch, CLOCK)
    (config.MEDIA_ROOT / "other.mp4").write_bytes(b"video")
    with TestClient(app) as coach, TestClient(app) as club:
        login(coach, "other")
        login(club, "player")
        setup = coach.put("/api/templates", headers=ORIGIN, json={"revision": 0, "football": False})
        assert setup.status_code == 200
        assert coach.get("/api/films/other-film/video").content == b"video"
        for action in ["trash", "restore"]:
            assert coach.post(OTHER + "/" + action, headers=ORIGIN).status_code == 403
            assert (
                club.post(
                    f"/api/organizations/{foreign}/teams/other/{action}", headers=ORIGIN
                ).status_code
                == 403
            )
            assert (
                platform.post(
                    f"/api/organizations/{foreign}/teams/other/{action}", headers=ORIGIN
                ).status_code
                == 404
            )
        assert platform.post(OTHER + "/trash").status_code == 403
        assert club.post(OTHER + "/restore", headers=ORIGIN).status_code == 409
        assert (
            club.put("/api/me/active-team", headers=ORIGIN, json={"team_id": "other"}).status_code
            == 200
        )
        code = club.post("/api/team/codes", headers=ORIGIN, json={"role": "player"}).json()["token"]
        pending = club.post(
            "/api/team/invitations",
            headers=ORIGIN,
            json={"team_id": "other", "email": "new@example.com"},
        )
        assert (
            club.put(
                "/api/me/active-team", headers=ORIGIN, json={"team_id": INITIAL_TEAM}
            ).status_code
            == 200
        )
        org_invite = club.post(
            ROOT + "/invitations", headers=ORIGIN, json={"email": "independent@example.com"}
        )
        assert org_invite.status_code == 201
        result = club.post(OTHER + "/trash", headers=ORIGIN)
        assert result.status_code == 200
        archived = result.json()
        assert archived["active_team_id"] == INITIAL_TEAM
        assert datetime.fromisoformat(archived["deleted_at"]) == CLOCK
        assert datetime.fromisoformat(archived["purge_at"]) == DEADLINE
        assert platform.post(OTHER + "/trash", headers=ORIGIN).status_code == 409
        assert coach.get("/api/me", headers={"X-Filmhub-Team": "other"}).status_code == 409
        me = coach.get("/api/me").json()
        assert me["team_id"] is None and me["role"] is None and me["default_team_id"] is None
        assert not me["memberships"] and len(me["organizations"]) == 1
        assert login(coach, "other").json()["role"] is None
        for path in [
            "/api/games",
            "/api/fields",
            "/api/templates",
            "/api/team/members",
            "/api/films",
            "/api/films/other-film/video",
            "/api/films/other-film/clips",
            "/api/films/other-film/comments",
            "/api/films/other-film/drawings",
        ]:
            assert coach.get(path).status_code == 403, path
        assert (
            coach.post("/api/games", headers=ORIGIN, json={"title": "Failure"}).status_code == 403
        )
        assert (
            coach.patch("/api/team/settings", headers=ORIGIN, json={"name": "No"}).status_code
            == 403
        )
        assert (
            coach.put("/api/me/active-team", headers=ORIGIN, json={"team_id": "other"}).status_code
            == 403
        )
        assert (
            coach.put("/api/me/default-team", headers=ORIGIN, json={"team_id": "other"}).status_code
            == 403
        )
        assert club.get("/api/films/other-film/video").status_code == 404
        assert pending.json()["id"] not in platform.get("/admin/invitations").text
        assert (
            platform.delete(
                "/admin/invitations/" + pending.json()["id"], headers=ORIGIN
            ).status_code
            == 404
        )
        assert club.get(OTHER + "/logo").status_code == 404
        assert club.patch(OTHER, headers=ORIGIN, json={"name": "No"}).status_code == 404
        assert club.delete(OTHER, headers=ORIGIN).status_code == 404
        assert (
            club.post(OTHER + "/members/player", headers=ORIGIN, json={"role": "coach"}).status_code
            == 404
        )
        assert club.delete(OTHER + "/memberships/other", headers=ORIGIN).status_code == 404
        assert (
            club.post(
                ROOT + "/invitations",
                headers=ORIGIN,
                json={"team_id": "other", "email": "bad@example.com"},
            ).status_code
            == 404
        )
        assert (
            platform.post(
                "/admin/invitations",
                headers=ORIGIN,
                json={"team_id": "other", "email": "bad@example.com"},
            ).status_code
            == 404
        )
        assert (
            platform.post(
                "/admin/teams/other/members/admin", headers=ORIGIN, json={"role": "player"}
            ).status_code
            == 404
        )
        assert (
            platform.put(
                "/admin/teams/other/members/other/tags",
                headers=ORIGIN,
                json={"membership_id": "other", "tags": ["No"], "version": 0},
            ).status_code
            == 404
        )
        assert (
            platform.patch("/admin/users/other", headers=ORIGIN, json={"role": "coach"}).status_code
            == 409
        )
        assert (
            platform.patch(
                "/admin/teams/other", headers=ORIGIN, json={"organization_id": foreign}
            ).status_code
            == 404
        )
        for source, target in [("other", INITIAL_TEAM), (INITIAL_TEAM, "other")]:
            assert (
                platform.post(
                    f"/admin/teams/{source}/delete",
                    headers=ORIGIN,
                    json={"destination_team_id": target},
                ).status_code
                == 404
            )
        directory = club.get(ROOT).json()
        assert [row["id"] for row in directory["teams"]] == [INITIAL_TEAM]
        assert [row["id"] for row in directory["invitations"]] == [org_invite.json()["id"]]
        assert directory["trash"] == [
            {key: value for key, value in archived.items() if key != "active_team_id"}
        ]
        assert (
            next(row for row in directory["members"] if row["id"] == "other")["memberships"] == []
        )
        assert [r["id"] for r in platform.get("/admin/teams").json()] == [INITIAL_TEAM]
        assert (
            next(
                row
                for row in platform.get("/admin/organizations").json()
                if row["id"] == INITIAL_ORGANIZATION
            )["trashed_team_count"]
            == 1
        )
        assert (
            next(row for row in platform.get("/admin/users").json() if row["id"] == "other")[
                "memberships"
            ]
            == []
        )
        assert not worker.process_next(sessions)
        assert (config.MEDIA_ROOT / "other.mp4").read_bytes() == b"video"
        set_time(monkeypatch, DEADLINE - timedelta(microseconds=1))
        assert not worker.process_next(sessions)
        restored = club.post(OTHER + "/restore", headers=ORIGIN)
        assert restored.status_code == 200 and restored.json()["active_team_id"] == INITIAL_TEAM
        assert coach.get("/api/me").json()["role"] == "coach"
        assert coach.get("/api/templates").json() == setup.json()
        assert coach.get("/api/films/other-film/video").content == b"video"
        assert accept(platform, pending).status_code == 400
        assert (
            platform.post("/api/me/join-team", headers=ORIGIN, json={"token": code}).status_code
            == 400
        )
        assert not club.get(ROOT).json()["trash"]
        events = {
            e["action"]: e for e in club.get(ROOT + "/audit").json() if e["team_id"] == "other"
        }
        assert events["team.trash"]["details"]["title"] == "Other"
        assert events["team.restore"]["details"]["purge_at"] == archived["purge_at"]
        assert events["team.trash"]["actor"] == "player"
        with sessions() as db:
            assert db.get(Team, "other").deleted_at is None
            assert db.get(Membership, "other").role == "coach"
            assert db.get(Film, "other-film").game_id == "other-game"


def test_current_and_preferred_team_recover_without_overwriting_explicit_changes(accounts):
    admin, sessions = accounts
    login(admin)
    assert (
        admin.post(
            "/admin/teams/other/members/admin", headers=ORIGIN, json={"role": "coach"}
        ).status_code
        == 201
    )
    assert (
        admin.put("/api/me/default-team", headers=ORIGIN, json={"team_id": "other"}).status_code
        == 200
    )
    assert (
        admin.put("/api/me/active-team", headers=ORIGIN, json={"team_id": "other"}).status_code
        == 200
    )
    with TestClient(app) as second:
        assert login(second).json()["team_id"] == "other"
        headers = {**ORIGIN, "X-Filmhub-Team": "other"}
        trashed = admin.post(OTHER + "/trash", headers=headers)
        assert trashed.json()["active_team_id"] == INITIAL_TEAM
        me = admin.get("/api/me").json()
        assert me["team_id"] == me["default_team_id"] == INITIAL_TEAM
        assert admin.post("/api/games", headers=headers, json={"title": "No"}).status_code == 409
        assert (
            second.put(
                "/api/me/active-team", headers=ORIGIN, json={"team_id": INITIAL_TEAM}
            ).status_code
            == 200
        )
        assert admin.post(OTHER + "/restore", headers=ORIGIN).json()["active_team_id"] == "other"
        assert admin.get("/api/me").json()["default_team_id"] == "other"
        assert second.get("/api/me").json()["team_id"] == INITIAL_TEAM
        assert admin.post(OTHER + "/trash", headers=ORIGIN).status_code == 200
        assert (
            admin.put(
                "/api/me/default-team", headers=ORIGIN, json={"team_id": INITIAL_TEAM}
            ).status_code
            == 200
        )
        assert (
            admin.post(OTHER + "/restore", headers=ORIGIN).json()["active_team_id"] == INITIAL_TEAM
        )
        assert admin.get("/api/me").json()["default_team_id"] == INITIAL_TEAM


def test_worker_purges_only_owned_data_at_deadline_and_retains_history(accounts, monkeypatch):
    admin, sessions = accounts
    login(admin)
    set_time(monkeypatch, CLOCK)
    with sessions.begin() as db:
        db.add(
            Film(
                id="keep",
                team_id=INITIAL_TEAM,
                title="Kept",
                filename="keep.mp4",
                size_bytes=5,
                content_type="video/mp4",
                status="original",
            )
        )
        db.add(Clip(id="clip", film_id="other-film", title="Part", start_seconds=0, end_seconds=1))
        db.add(Comment(id="comment", film_id="other-film", author="Player", body="Comment"))
        db.add(
            DrawingScene(
                id="draw",
                film_id="other-film",
                author="Coach",
                time_us=0,
                schema_version=1,
                shapes=[],
            )
        )
        db.add(FilterPreset(id="filters", team_id="other", name="A", filters={}))
        db.add(TeamTemplate(id="winter", team_id="other", revision=1, season="", setup={}))
        db.add(
            PlayField(
                id="field",
                team_id="other",
                label="Drill",
                label_key="drill",
                version=1,
                kind="choice",
                options=[{"id": "serve", "label": "Serve"}],
            )
        )
        db.add(PlayPreset(id="preset", team_id="other", unit="O", name="A", fields={}))
        db.add(PlaybookOption(id="option", team_id="other", field="motion", value="Test"))
    delete_names = [
        "other.mp4",
        "other-film.playback.mp4",
        "other-film.pending.mp4",
        "other-film.pending.progress",
    ]
    keep_names = ["keep.mp4", "keep.playback.mp4", "other-film.backup.mp4", ".worker.lock"]
    for filename in delete_names + keep_names:
        (config.MEDIA_ROOT / filename).write_bytes(b"video")
    assert admin.post(OTHER + "/trash", headers=ORIGIN).status_code == 200
    set_time(monkeypatch, DEADLINE)
    assert admin.post(OTHER + "/restore", headers=ORIGIN).status_code == 410
    assert worker.process_next(sessions)
    assert not worker.process_next(sessions)
    assert all(not (config.MEDIA_ROOT / name).exists() for name in delete_names)
    assert all((config.MEDIA_ROOT / name).read_bytes() == b"video" for name in keep_names)
    assert admin.post(OTHER + "/restore", headers=ORIGIN).status_code == 404
    with sessions() as db:
        for cls, key in [
            (Film, "other-film"),
            (Game, "other-game"),
            (Clip, "clip"),
            (DrawingScene, "draw"),
            (Comment, "comment"),
            (PlayPreset, "preset"),
            (FilterPreset, "filters"),
            (PlayField, "field"),
            (TeamTemplate, "winter"),
            (PlaybookOption, "option"),
            (Team, "other"),
            (Membership, "other"),
        ]:
            assert db.get(cls, key) is None
        assert db.get(Film, "keep") and db.get(Team, INITIAL_TEAM)
        assert db.get(User, "other") and db.get(
            OrganizationMembership, (INITIAL_ORGANIZATION, "other")
        )
        assert db.scalar(
            select(Audit).filter_by(
                action="team.purge", actor="system:worker", organization_id=INITIAL_ORGANIZATION
            )
        )
        assert db.scalar(
            select(Audit).filter_by(
                action="team.trash", actor="admin", organization_id=INITIAL_ORGANIZATION
            )
        )


def test_partial_purge_is_irrevocable_safe_to_retry_and_does_not_block_other_jobs(
    accounts, monkeypatch
):
    admin, sessions = accounts
    login(admin)
    set_time(monkeypatch, CLOCK)
    source = config.MEDIA_ROOT / "other.mp4"
    source.write_bytes(b"video")
    playback = config.MEDIA_ROOT / "other-film.playback.mp4"
    playback.write_bytes(b"converted")
    assert admin.post(OTHER + "/trash", headers=ORIGIN).status_code == 200
    set_time(monkeypatch, DEADLINE)
    cooldowns = {}
    unlink = Path.unlink

    def fail(path, *args, **kwargs):
        if path == playback:
            raise OSError("Temporary storage failure")
        return unlink(path, *args, **kwargs)

    with monkeypatch.context() as patch:
        patch.setattr(Path, "unlink", fail)
        assert not worker.process_next(sessions, cooldowns)
    assert not source.exists() and playback.exists()
    with sessions.begin() as db:
        assert db.get(Team, "other").purge_started_at
        assert db.get(Film, "other-film")
        db.add(
            Film(
                id="clean",
                title="Clean",
                filename="clean.mp4",
                content_type="video/mp4",
                size_bytes=1,
                status="deleting",
            )
        )
    assert worker.process_next(sessions, cooldowns)
    set_time(monkeypatch, CLOCK)
    assert admin.post(OTHER + "/restore", headers=ORIGIN).status_code == 410
    assert worker.process_next(sessions)
    assert not playback.exists()
    with sessions() as db:
        assert db.get(Team, "other") is None


@pytest.mark.parametrize("status", ["queued", "processing", "deleting"])
def test_worker_pauses_pending_or_interrupted_jobs_in_trash(accounts, monkeypatch, status):
    admin, sessions = accounts
    login(admin)
    set_time(monkeypatch, CLOCK)
    with sessions.begin() as db:
        db.get(Film, "other-film").status = status
    assert admin.post(OTHER + "/trash", headers=ORIGIN).status_code == 200
    assert not worker.process_next(sessions)
    with sessions() as db:
        assert db.get(Film, "other-film").status == status
    set_time(monkeypatch, DEADLINE)
    if status == "processing":
        assert not worker.process_next(sessions)
        worker.recover_interrupted(sessions)
    assert worker.process_next(sessions)


def test_old_club_cannot_be_deleted_until_its_trash_is_empty(accounts):
    admin, _ = accounts
    login(admin)
    org = provision(admin)
    root = "/api/organizations/" + org
    team = admin.post(root + "/teams", headers=ORIGIN, json={"name": "Trial"}).json()["id"]
    path = root + "/teams/" + team
    assert admin.post(path + "/trash", headers=ORIGIN).status_code == 200
    assert admin.delete("/admin/organizations/" + org, headers=ORIGIN).status_code == 409
    assert admin.post(path + "/restore", headers=ORIGIN).status_code == 200
    assert admin.delete(path, headers=ORIGIN).status_code == 200
    assert admin.delete("/admin/organizations/" + org, headers=ORIGIN).status_code == 200


def test_conversion_claimed_before_trash_finishes_without_losing_media(accounts, monkeypatch):
    platform, sessions = accounts
    login(platform)
    set_time(monkeypatch, CLOCK)
    with sessions.begin() as db:
        db.get(Film, "other-film").status = "queued"
    source = config.MEDIA_ROOT / "other.mp4"
    source.write_bytes(b"source")

    def convert(source_path, destination, on_progress):
        assert source_path.read_bytes() == b"source"
        assert platform.post(OTHER + "/trash", headers=ORIGIN).status_code == 200
        on_progress(50)
        destination.write_bytes(b"processed")

    monkeypatch.setattr(worker, "transcode", convert)
    assert worker.process_next(sessions)
    with sessions() as db:
        assert db.get(Film, "other-film").status == "ready"
        assert db.get(Team, "other").deleted_at is not None
    with TestClient(app) as user:
        assert login(user, "other").json()["role"] is None
        assert user.get("/api/films/other-film/video").status_code == 403
        assert platform.post(OTHER + "/restore", headers=ORIGIN).status_code == 200
        assert user.get("/api/films/other-film/video").content == b"processed"
        assert source.read_bytes() == b"source"


def test_expiry_never_unlinks_a_different_teams_original_or_untrusted_path(accounts, monkeypatch):
    admin, sessions = accounts
    login(admin)
    set_time(monkeypatch, CLOCK)
    root = config.MEDIA_ROOT
    source = root / "other.mp4"
    source.write_bytes(b"source")
    protected = root / "other-film.playback.mp4"
    protected.write_bytes(b"other team")
    with sessions.begin() as db:
        db.add(
            Film(
                id="keep",
                team_id=INITIAL_TEAM,
                title="Kept",
                filename=protected.name,
                content_type="video/mp4",
                size_bytes=10,
                status="original",
            )
        )
    assert admin.post(OTHER + "/trash", headers=ORIGIN).status_code == 200
    set_time(monkeypatch, DEADLINE)
    assert not worker.process_next(sessions)
    assert protected.read_bytes() == b"other team" and source.read_bytes() == b"source"
    with sessions.begin() as db:
        db.get(Film, "keep").filename = "keep.mp4"
        db.get(Film, "other-film").filename = "../unrelated.mp4"
    assert not worker.process_next(sessions)
    assert protected.read_bytes() == b"other team" and source.read_bytes() == b"source"


@pytest.mark.parametrize("operation", ["remove", "delete", "purge"])
def test_removed_unrelated_membership_does_not_replace_a_retained_default(
    accounts, monkeypatch, operation
):
    admin, sessions = accounts
    login(admin)
    set_time(monkeypatch, CLOCK)
    third = admin.post(ROOT + "/teams", headers=ORIGIN, json={"name": "Third"}).json()["id"]
    path = ROOT + "/teams/" + third
    assigned = admin.post(path + "/members/admin", headers=ORIGIN, json={"role": "player"})
    member = assigned.json()["membership_id"]
    assert (
        admin.post(OTHER + "/members/admin", headers=ORIGIN, json={"role": "player"}).status_code
        == 201
    )
    assert (
        admin.put("/api/me/default-team", headers=ORIGIN, json={"team_id": "other"}).status_code
        == 200
    )
    assert (
        admin.put("/api/me/active-team", headers=ORIGIN, json={"team_id": third}).status_code == 200
    )
    if operation == "purge":
        assert admin.post(path + "/trash", headers=ORIGIN).status_code == 200
        set_time(monkeypatch, CLOCK + timedelta(days=1))
    assert admin.post(OTHER + "/trash", headers=ORIGIN).status_code == 200
    if operation == "purge":
        set_time(monkeypatch, DEADLINE)
        assert worker.process_next(sessions)
    elif operation == "delete":
        assert admin.delete(path, headers=ORIGIN).status_code == 200
    else:
        assert admin.delete(path + "/memberships/" + member, headers=ORIGIN).status_code == 200
    with sessions() as db:
        assert db.get(User, "admin").default_team_id == "other"
    assert admin.get("/api/me").json()["team_id"] == INITIAL_TEAM
    assert admin.post(OTHER + "/restore", headers=ORIGIN).json()["active_team_id"] == INITIAL_TEAM
    me = admin.get("/api/me").json()
    assert me["team_id"] == INITIAL_TEAM and me["default_team_id"] == "other"
    assert login(admin).json()["team_id"] == "other"


def test_retention_does_not_prevent_club_manager_revocation_or_deactivation(accounts):
    admin, sessions = accounts
    login(admin)
    path = delegate(admin, "other")
    endpoint = "/admin/teams/other/memberships/other"
    assert admin.post(OTHER + "/trash", headers=ORIGIN).status_code == 200
    assert admin.delete(path, headers=ORIGIN).status_code == 200
    assert (
        admin.patch("/admin/users/other", headers=ORIGIN, json={"disabled": True}).status_code
        == 200
    )
    assert admin.patch(endpoint, headers=ORIGIN, json={"role": "player"}).status_code == 404
    with sessions() as db:
        assert db.get(User, "other").disabled
        assert db.get(Membership, "other").role == "coach"

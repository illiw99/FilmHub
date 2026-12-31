"""Private player review never confers access to film or an account."""

import shutil
import subprocess
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from test_accounts import ORIGIN, login
from test_organizations import delegate
from test_roster import entry, patch, save as register
from test_session_transfers import COPY, MOVE, TRANSFER, seed
from test_session_trash import CLOCK, RESTORE, trash
from test_staff import grant
from test_teaching import HEADERS, board, put, save, remove
from test_team_memberships import choose, create

from app import config, session_trash, worker
from app.account_models import INITIAL_TEAM, Audit
from app.main import app
from app.player_review_models import FilmQuestion, PersonalParticipant, TeachingQuiz

pytest_plugins = ("test_accounts",)
TAGS = "/api/participants"
QUESTIONS = "/api/questions"


def bind_review(client, user, team=INITIAL_TEAM):
    client.headers.update({"X-Filmhub-Actor": user, "X-Filmhub-Team": team})


@pytest.fixture
def coach(accounts):
    client, sessions = accounts
    seed(sessions)
    with sessions.begin() as db:
        db.connection().exec_driver_sql("PRAGMA foreign_keys=ON")
    login(client)
    bind_review(client, "admin")
    return client


def quiz_url(lesson, index=0):
    return "/api/teaching/" + lesson["id"] + "/items/" + lesson["items"][index]["id"] + "/quiz"


def test_player_review_starts_empty_on_legacy_films(coach):
    lesson = save(coach, board("first", "first"))
    results = [coach.get(path) for path in (TAGS, QUESTIONS, quiz_url(lesson))]
    assert [r.status_code for r in results] == [200, 200, 200]
    assert [r.json() for r in results] == [{"selection": None, "plays": []}, [], None]
    assert all("no-store" in r.headers["Cache-Control"] for r in results)


def tags(client, data, headers=HEADERS, **scope):
    return client.put(
        "/api/films/" + data["film_id"] + "/participants",
        headers=headers,
        json={**data, "game_id": "match", "season": "2026", **scope},
    )


def test_multiple_roles_are_ordered_and_never_derive_account_identity(coach):
    player = register(coach, entry())["id"]
    other = register(coach, entry())["id"]
    data = {
        "film_id": "first",
        "revision": 0,
        "tags": [
            {"player_id": player, "role": "Corner"},
            {"player_id": other, "role": "Safety"},
            {"player_id": player, "role": "Wing"},
        ],
    }
    expected = {**data, "revision": 1}
    assert tags(coach, data).json() == tags(coach, data).json() == expected
    assert coach.get(TAGS).json() == {"selection": None, "plays": [expected]}


def test_timed_questions_and_two_distinct_occurrences(coach, monkeypatch):
    monkeypatch.setattr(worker, "probe_duration", lambda path: 6.0)
    lesson = save(coach, board("first", "first"))
    url = quiz_url(lesson)
    quiz = {"revision": 0, "question": "Where?", "seconds": 4, "explanation": "Secret"}
    result = coach.put(url, headers=HEADERS, json=quiz)
    assert result.status_code == 200, result.text
    expected = {**quiz, "revision": 1}
    assert result.json() == coach.get(url).json() == expected
    assert coach.get(quiz_url(lesson, 1)).json() is None
    with TestClient(app) as visitor:
        login(visitor, "player")
        bind_review(visitor, "player")
        hidden = visitor.get(url)
        assert hidden.json() == {"revision": 1, "question": "Where?", "seconds": 4}
        assert "Secret" not in hidden.text
        assert visitor.post(
            url + "/answer", json={"revision": 1, "answer": "There"}, headers=HEADERS
        ).json() == {"explanation": "Secret"}
        q = {"id": str(uuid4()), "question": "Why?", "seconds": 4}
        result = visitor.post("/api/films/first/questions", json=q, headers=HEADERS)
        assert result.status_code == 200, result.text
        expected = {
            **q,
            "film_id": "first",
            "game_id": "match",
            "author": "player",
            "own": True,
            "answer": None,
            "answered_by": None,
            "read": False,
        }
        assert result.json() == expected
        assert coach.get(QUESTIONS).json() == [{**expected, "own": False}]
        detail = QUESTIONS + "/" + q["id"]
        result = coach.put(detail + "/reply", headers=HEADERS, json={"answer": "Spacing"})
        assert result.status_code == 200, result.text
        expected.update(answer="Spacing", answered_by="admin")
        assert result.json() == {**expected, "own": False}
        assert visitor.put(detail + "/read", headers=HEADERS).json() == {**expected, "read": True}


def play(player, role="Safety", film="first", revision=0):
    return {"film_id": film, "revision": revision, "tags": [{"player_id": player, "role": role}]}


def personal(client, player, owner="player", team=INITIAL_TEAM, headers=HEADERS):
    return client.put(
        "/api/me/participant",
        headers=headers,
        json={"selection": player, "owner": owner, "team_id": team},
    )


def quiz(**fields):
    return {
        "revision": 0,
        "question": "Where?",
        "seconds": 4,
        "explanation": "Private explanation",
        **fields,
    }


def question(**fields):
    return {"id": str(uuid4()), "question": "Private time-linked question", "seconds": 4, **fields}


ASK = "/api/films/first/questions"
OTHER = {**ORIGIN, "X-Filmhub-Team": "other"}
EMPTY_TEAM = {**ORIGIN, "X-Filmhub-Team": ""}


@pytest.fixture
def timed(coach, monkeypatch):
    monkeypatch.setattr(worker, "probe_duration", lambda path: 6.0)
    return coach


def test_tags_validate_the_whole_set_against_current_session_and_roster(coach):
    player = register(coach, entry())
    key = player["id"]
    other = register(coach, entry(season="2027"))
    linked = patch(coach, scout={"receiver": "#12"}, player_links={"receiver": key}).json()
    value = play(key)
    assert tags(coach, value, headers=EMPTY_TEAM).status_code == 409
    assert tags(coach, value, season="2027").status_code == 409
    assert tags(coach, value, game_id=None).status_code == 409
    assert tags(coach, play(key, film="other-film")).status_code == 404
    with TestClient(app) as visitor:
        login(visitor, "other")
        bind_review(visitor, "other", "other")
        opponent = entry()
        assert visitor.put("/api/roster/" + opponent["id"], json=opponent, headers=OTHER).is_success
    assert tags(coach, value, headers=OTHER).status_code == 409
    for bad in [
        play(str(uuid4())),
        play(opponent["id"]),
        play(other["id"]),
        play(key, ""),
        play(key, "   "),
        play(key, "x" * 61),
        play(key, "bad\x00"),
        play(key, revision=True),
        {**value, "tags": [{"player_id": key, "role": str(i)} for i in range(41)]},
        {
            **value,
            "tags": [{"player_id": key, "role": " Straße "}, {"player_id": key, "role": "STRASSE"}],
        },
        {**value, "author": "wrong"},
    ]:
        assert tags(coach, bad).status_code == 422
    assert coach.get(TAGS).json()["plays"] == []
    saved = tags(coach, value).json()
    register(coach, {**player, "active": False})
    assert tags(coach, saved).json() == saved
    assert tags(coach, play(key, "Wing", revision=1)).status_code == 422
    assert tags(coach, play(key, "Wing")).status_code == 409
    cleared = tags(coach, {**saved, "tags": []}).json()
    assert cleared["revision"] == 2 and cleared["tags"] == []
    assert tags(coach, saved).status_code == 409
    assert next(f for f in coach.get("/api/films").json() if f["id"] == "first") == linked


def test_private_selection_survives_devices_not_accounts_teams_or_scopes(coach, accounts):
    player = register(coach, entry())["id"]
    hidden = register(coach, entry(season="2027"))["id"]
    target = play(player)
    delegate(coach, "admin")
    assert personal(coach, player).status_code == 409
    with TestClient(app) as visitor, TestClient(app) as other:
        login(visitor, "player")
        bind_review(visitor, "player")
        login(other, "player")
        bind_review(other, "player")
        assert tags(visitor, target).status_code == 403
        assert personal(visitor, player, team="other").status_code == 409
        assert personal(visitor, player, headers=EMPTY_TEAM).status_code == 409
        assert personal(visitor, str(uuid4())).status_code == 422
        assert personal(visitor, player).json() == {"selection": player}
        assert other.get(TAGS).json() == {"plays": [], "selection": player}
        assert coach.get(TAGS).json() == {"plays": [], "selection": None}
        assert player not in coach.get("/api/me").text
        team = create(visitor, "Private team")["team_id"]
        assert visitor.get(TAGS, headers=HEADERS).status_code == 409
        bind_review(visitor, "player", team)
        assert visitor.get(TAGS).json() == {"plays": [], "selection": None}
        assert (
            personal(
                visitor, player, team=team, headers={**ORIGIN, "X-Filmhub-Team": team}
            ).status_code
            == 422
        )
        assert choose(visitor, INITIAL_TEAM).is_success
        bind_review(visitor, "player")
        assert visitor.get(TAGS).json()["selection"] == player
        grant(coach, "analyst", ["match"])
        assert personal(visitor, hidden).status_code == 422
        assert tags(visitor, target).is_success
        assert tags(visitor, play(player, film="else")).status_code == 404
        assert visitor.get(TAGS).json() == {
            "selection": player,
            "plays": [{**target, "revision": 1}],
        }
        grant(coach, "analyst", [], 1)
        assert visitor.get(TAGS).json() == {"selection": None, "plays": []}
        assert tags(visitor, target).status_code == 404
        grant(coach, "upload", ["match"], 2)
        assert visitor.get(TAGS).status_code == personal(visitor, None).status_code == 403
        grant(coach, "member", [], 3)
        assert personal(visitor, None).json() == {"selection": None}
        assert other.get(TAGS).json()["selection"] is None
    with accounts[1]() as db:
        changes = db.scalars(select(Audit)).all()
        assert all(
            "participant" not in event.action or event.action == "film.participants.update"
            for event in changes
        )
        assert not db.get(PersonalParticipant, ("player", INITIAL_TEAM))


def test_season_and_reassignment_clear_tags_even_if_the_film_returns(coach):
    key = register(coach, entry())["id"]
    original = tags(coach, play(key)).json()
    for season in ["2027", "2026"]:
        assert coach.put(
            "/api/games/match", headers=HEADERS, json={"season": season, "title": "Edited"}
        ).is_success
    after = coach.get(TAGS).json()["plays"][0]
    assert after == {**original, "revision": 3, "tags": []}
    assert tags(coach, original).status_code == 409
    assert tags(coach, play(key, revision=3)).is_success
    assert coach.post("/api/films/first/game", json={"game_id": "stay"}, headers=HEADERS).is_success
    assert coach.post(
        "/api/films/assign-session",
        json={"game_id": "match", "film_ids": ["first"]},
        headers=HEADERS,
    ).is_success
    assert coach.get(TAGS).json()["plays"] == [{**original, "revision": 6, "tags": []}]


def test_quiz_requires_visible_occurrence_and_nonempty_answer_and_hides_every_secret(
    timed, accounts
):
    lesson = save(timed, board("first", "first"))
    url = quiz_url(lesson)
    q = quiz()
    assert timed.put(url, json=q, headers=EMPTY_TEAM).status_code == 409
    assert timed.get(url, headers=OTHER).status_code == 409
    assert (
        timed.put(
            quiz_url(save(timed, board("match", kind="collection"))), json=q, headers=HEADERS
        ).status_code
        == 404
    )
    approved = {**q, "revision": 1}
    assert (
        timed.put(url, json=q, headers=HEADERS).json()
        == timed.put(url, json=q, headers=HEADERS).json()
        == approved
    )
    assert timed.put(url, json=quiz(question="Oops"), headers=HEADERS).status_code == 409
    with TestClient(app) as viewer:
        login(viewer, "player")
        bind_review(viewer, "player")
        assert viewer.put(url, json=q, headers=HEADERS).status_code == 403
        assert viewer.delete(url + "?revision=1", headers=HEADERS).status_code == 403
        for submitted in ["", "  ", None, "x" * 2001, "private answer\0", "\n "]:
            response = viewer.post(
                url + "/answer", json={"revision": 1, "answer": submitted}, headers=HEADERS
            )
            assert (
                response.status_code == 422
                and "private answer" not in response.text
                and q["explanation"] not in response.text
            )
        reply = {"revision": 1, "answer": "Private player attempt"}
        assert viewer.post(url + "/answer", json=reply, headers=HEADERS).json() == {
            "explanation": q["explanation"]
        }
        for path in ["/api/me", url, QUESTIONS, "/api/teaching", "/api/films"]:
            response = viewer.get(path)
            assert q["explanation"] not in response.text and reply["answer"] not in response.text
        assert timed.delete(url + "?revision=2", headers=HEADERS).status_code == 409
        for _ in range(2):
            assert timed.delete(url + "?revision=1", headers=HEADERS).status_code == 204
        assert viewer.get(url).json() is None
        new = quiz(explanation="Another explanation")
        latest = timed.put(url, json=new, headers=HEADERS).json()
        assert latest["revision"] > 1
        assert timed.put(url, json=new, headers=HEADERS).json() == latest
        assert viewer.post(url + "/answer", headers=HEADERS, json=reply).status_code == 409
        assert timed.delete(url + "?revision=1", headers=HEADERS).status_code == 409
        assert viewer.get(quiz_url(lesson, 1)).json() is None
        ordered = save(timed, {**lesson, "items": lesson["items"][::-1]})
        assert timed.get(url).json() == latest
        revised = save(timed, {**ordered, "items": ordered["items"][:1]})
        assert viewer.get(url).status_code == 404
        assert timed.put(url, headers=HEADERS, json=q).status_code == 404
        assert put(timed, {**revised, "items": lesson["items"]}).status_code == 409
        assert remove(timed, revised).status_code == 204
    with accounts[1]() as db:
        assert not db.scalars(select(TeachingQuiz)).all()
        for event in db.scalars(select(Audit)):
            assert all(
                text not in str(event.details)
                for text in (q["explanation"], reply["answer"], new["explanation"])
            )


def test_bad_timestamps_and_media_do_not_accept_timed_writes(timed, monkeypatch):
    url = quiz_url(save(timed, board("first")))
    for arg in [False, -0.01, "4", 86400, 6, 6.1]:
        status = 422
        assert timed.put(url, json=quiz(seconds=arg), headers=HEADERS).status_code == status
        assert timed.post(ASK, json=question(seconds=arg), headers=HEADERS).status_code == status
    for prompt in ["  ", "x" * 1001, "private\0"]:
        assert timed.post(ASK, json=question(question=prompt), headers=HEADERS).status_code == 422
        assert timed.put(url, json=quiz(question=prompt), headers=HEADERS).status_code == 422
    assert timed.put(url, json=quiz(explanation=""), headers=HEADERS).status_code == 422
    assert timed.put(url, json=quiz(explanation="A" * 2001), headers=HEADERS).status_code == 422
    assert timed.put(url, json=quiz(seconds=5.999), headers=HEADERS).is_success
    q = question(seconds=0)
    assert timed.post(ASK, json=q, headers=HEADERS).is_success
    path = config.MEDIA_ROOT / "first.webm"
    path.write_bytes(b"not playable anymore")
    monkeypatch.setattr(worker, "probe_duration", lambda _: None)
    assert timed.post(ASK, json=question(), headers=HEADERS).status_code == 503
    path.write_bytes(b"")
    assert timed.get(url).status_code == 404
    assert timed.get(QUESTIONS).json() == []
    path.unlink()
    assert timed.get(url).status_code == 404
    assert (
        timed.post(
            url + "/answer", headers=HEADERS, json={"revision": 1, "answer": "test"}
        ).status_code
        == 404
    )
    assert timed.get(QUESTIONS).json() == []
    assert timed.get(QUESTIONS + "/" + q["id"]).status_code == 404
    assert timed.post(ASK, json=question(), headers=HEADERS).status_code == 404


def test_probe_actual_media_duration_with_ffmpeg_and_ffprobe(coach):
    if not shutil.which(config.FFMPEG_PATH) or not shutil.which(config.FFPROBE_PATH):
        pytest.skip("ffmpeg and ffprobe needed to create and inspect a synthetic clip")
    path = config.MEDIA_ROOT / "second.playback.mp4"
    subprocess.run(
        [
            config.FFMPEG_PATH,
            "-loglevel",
            "error",
            "-nostdin",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "color=c=red:size=160x90:rate=5:duration=5",
            "-c:v",
            "libx264",
            "-threads",
            "1",
            str(path),
        ],
        check=True,
    )
    url = quiz_url(save(coach, board("second")))
    ask = "/api/films/second/questions"
    assert coach.put(url, json=quiz(seconds=4), headers=HEADERS).is_success
    assert coach.post(ask, json=question(seconds=4), headers=HEADERS).is_success
    assert coach.put(url, json=quiz(seconds=5, revision=1), headers=HEADERS).status_code == 422
    assert coach.post(ask, json=question(seconds=5), headers=HEADERS).status_code == 422


def test_questions_recheck_own_coach_staff_access_and_link_privacy(timed, accounts):
    delegate(timed, "admin")
    own = question(question="Coach question")
    own_url = QUESTIONS + "/" + own["id"]
    assert timed.post(ASK, json=own, headers=HEADERS).is_success
    assert (
        timed.put(own_url + "/reply", json={"answer": "My answer"}, headers=HEADERS).status_code
        == 403
    )
    q = question()
    detail = QUESTIONS + "/" + q["id"]
    answer = {"answer": "Private authored reply"}
    with TestClient(app) as visitor:
        assert visitor.get(QUESTIONS).status_code == 401
        login(visitor, "player")
        bind_review(visitor, "player")
        assert visitor.get(QUESTIONS).json() == []
        assert visitor.get(own_url).status_code == 404
        assert visitor.post(ASK, json=own, headers=HEADERS).status_code == 409
        assert visitor.post(ASK, json=q, headers=EMPTY_TEAM).status_code == 409
        assert visitor.post(ASK, json=q, headers=OTHER).status_code == 409
        current = visitor.post(ASK, json=q, headers=HEADERS).json()
        assert (
            current
            == visitor.post(ASK, json=q, headers=HEADERS).json()
            == visitor.get(detail).json()
        )
        assert visitor.post(ASK, json={**q, "seconds": 2}, headers=HEADERS).status_code == 409
        assert visitor.put(detail + "/reply", headers=HEADERS, json=answer).status_code == 403
        assert visitor.put(detail + "/read", headers=HEADERS).status_code == 409
        assert visitor.get(detail, headers=OTHER).status_code == 409
        assert [x["id"] for x in timed.get(QUESTIONS).json()] == [q["id"], own["id"]]
        for invalid in [" ", "x" * 2001, "private answer\0"]:
            result = timed.put(detail + "/reply", headers=HEADERS, json={"answer": invalid})
            assert result.status_code == 422 and "private answer" not in result.text
        replied = timed.put(detail + "/reply", headers=HEADERS, json=answer)
        assert replied.json() == timed.put(detail + "/reply", headers=HEADERS, json=answer).json()
        assert (
            timed.put(detail + "/reply", headers=HEADERS, json={"answer": "Override"}).status_code
            == 409
        )
        assert timed.put(detail + "/read", headers=HEADERS).status_code == 403
        assert visitor.get(QUESTIONS).json() == [{**replied.json(), "own": True}]
        grant(timed, "analyst", ["match"])
        url = quiz_url(save(timed, board("first")))
        for path in [QUESTIONS, detail, url]:
            assert visitor.get(path).status_code == 403
        assert visitor.post(ASK, json=q, headers=HEADERS).status_code == 403
        assert (
            visitor.post(
                url + "/answer", json={"answer": "Attempt", "revision": 1}, headers=HEADERS
            ).status_code
            == 403
        )
        assert visitor.put(detail + "/read", headers=HEADERS).status_code == 403
        grant(timed, "upload", ["match"], 1)
        for path in [QUESTIONS, detail, url]:
            assert visitor.get(path).status_code == 403
        login(visitor, "other")
        bind_review(visitor, "other", "other")
        assert visitor.get(QUESTIONS).json() == []
        assert visitor.get(detail).status_code == visitor.get(url).status_code == 404
        assert visitor.put(detail + "/reply", json=answer, headers=OTHER).status_code == 404
        assert visitor.post(ASK, json=question(), headers=OTHER).status_code == 404
    with accounts[1]() as db:
        for event in db.scalars(select(Audit)):
            assert all(
                value not in str(event.details)
                for value in (q["question"], answer["answer"], own["question"])
            )


def test_restore_keeps_questions_but_session_copy_move_and_return_do_not_transfer_them(
    timed, accounts, monkeypatch
):
    player = register(timed, entry())["id"]
    assert tags(timed, play(player)).is_success
    lesson = save(timed, board("first"))
    url = quiz_url(lesson)
    q = question()
    detail = QUESTIONS + "/" + q["id"]
    assert timed.post(ASK, json=q, headers=HEADERS).is_success
    assert timed.put(url, json=quiz(), headers=HEADERS).is_success
    monkeypatch.setattr(session_trash, "now", lambda: CLOCK)
    restore = trash(timed)
    assert timed.get(QUESTIONS).json() == [] and timed.get(TAGS).json()["plays"] == []
    assert timed.get(url).status_code == timed.get(detail).status_code == 404
    assert timed.post(RESTORE, json=restore, headers=HEADERS).is_success
    assert timed.get(detail).is_success and timed.get(url).json()["question"] == quiz()["question"]
    assert timed.get(TAGS).json()["plays"][0]["tags"] == play(player)["tags"]
    with TestClient(app) as visitor:
        login(visitor, "other")
        bind_review(visitor, "other", "other")
        for action in (COPY, MOVE):
            assert timed.post(TRANSFER, json=action, headers=HEADERS).is_success
            assert visitor.get(detail).status_code == visitor.get(url).status_code == 404
            assert visitor.get(QUESTIONS).json() == []
            assert player not in visitor.get(TAGS).text
            if action == COPY:
                assert timed.get(detail).is_success and timed.get(url).json()["revision"] == 1
        delegate(timed, "other")
        assert visitor.post(
            TRANSFER, json={**MOVE, "destination_team_id": INITIAL_TEAM}, headers=ORIGIN
        ).is_success
        assert timed.get(detail).status_code == timed.get(url).status_code == 404
        assert player not in timed.get(TAGS).text
    with accounts[1]() as db:
        assert not db.scalars(select(TeachingQuiz)).all()
        assert not db.scalars(select(FilmQuestion)).all()


def test_whole_team_merge_moves_compatible_tags_but_not_private_preferences_or_questions(
    timed, accounts
):
    player = register(timed, entry())["id"]
    assert tags(timed, play(player)).is_success
    assert personal(timed, player, owner="admin").is_success
    url = quiz_url(save(timed, board("first")))
    assert timed.put(url, json=quiz(), headers=HEADERS).is_success
    assert timed.post(ASK, json=question(), headers=HEADERS).is_success
    assert timed.post(
        f"/admin/teams/{INITIAL_TEAM}/delete",
        headers=HEADERS,
        json={"destination_team_id": "other"},
    ).is_success
    with TestClient(app) as visitor:
        login(visitor, "other")
        bind_review(visitor, "other", "other")
        assert visitor.get(QUESTIONS).json() == []
        assert visitor.get(url).status_code == 404
        assert visitor.get(TAGS).json() == {"selection": None, "plays": [play(player, revision=1)]}
    with accounts[1]() as db:
        assert not db.scalars(select(PersonalParticipant)).all()
        assert not db.scalars(select(TeachingQuiz)).all()
        assert not db.scalars(select(FilmQuestion)).all()


def test_proxy_and_development_keep_shared_features_but_never_private_preferences(
    timed, monkeypatch
):
    participant = register(timed, entry())["id"]
    url = quiz_url(save(timed, board("first")))
    timed.headers.pop("X-Filmhub-Actor")
    timed.headers.pop("X-Filmhub-Team")
    monkeypatch.setattr(config, "AUTH_MODE", "development")
    assert tags(timed, play(participant), headers={}).is_success
    assert timed.put(url, json=quiz()).is_success
    assert timed.get(QUESTIONS).status_code == 403
    assert personal(timed, participant, headers={}).status_code == 403
    monkeypatch.setattr(config, "AUTH_MODE", "proxy")
    monkeypatch.setattr(config, "FILMHUB_PROXY_KEY", "fixture")
    monkeypatch.setattr(config, "FILMHUB_COACH_USERS", {"coach"})
    viewer = {"X-Filmhub-Proxy-Key": "fixture", "X-Filmhub-User": "viewer"}
    coach = {**viewer, "X-Filmhub-User": "coach"}
    assert timed.get(TAGS, headers=viewer).json()["plays"] == [play(participant, revision=1)]
    assert tags(timed, play(participant), headers=viewer).status_code == 403
    assert tags(timed, play(participant, "Corner", revision=1), headers=coach).is_success
    assert quiz()["explanation"] not in timed.get(url, headers=viewer).text
    assert timed.post(
        url + "/answer", headers=viewer, json={"revision": 1, "answer": "My answer"}
    ).is_success
    assert timed.get(QUESTIONS, headers=coach).status_code == 403
    assert personal(timed, participant, headers=viewer).status_code == 403


def test_stale_browser_identity_cannot_read_or_submit_under_another_team_member(timed):
    url = quiz_url(save(timed, board("first")))
    pending = question()
    detail = QUESTIONS + "/" + pending["id"]
    requests = [
        ("GET", TAGS, None),
        ("GET", QUESTIONS, None),
        ("GET", detail, None),
        ("GET", url, None),
        (
            "PUT",
            "/api/me/participant",
            {"owner": "player", "team_id": INITIAL_TEAM, "selection": None},
        ),
        (
            "PUT",
            "/api/films/first/participants",
            {"game_id": "match", "season": "2026", "film_id": "first", "tags": [], "revision": 0},
        ),
        ("PUT", url, quiz()),
        ("DELETE", url + "?revision=1", None),
        ("POST", url + "/answer", {"answer": "old", "revision": 1}),
        ("POST", ASK, pending),
        ("PUT", detail + "/reply", {"answer": "old"}),
        ("PUT", detail + "/read", None),
    ]
    with TestClient(app) as room:
        login(room, "player")
        old = {**HEADERS, "X-Filmhub-Actor": "player"}
        assert room.get(QUESTIONS, headers=old).is_success
        # The shared cookie changed while a different tab was still typing.
        login(room, "admin")
        result = room.post(ASK, json=pending, headers=old)
        assert result.status_code == 409, result.text
        active = {**HEADERS, "X-Filmhub-Actor": "admin"}
        for method, path, payload in requests:
            for headers in (old, HEADERS, {**HEADERS, "X-Filmhub-User": "admin"}):
                result = room.request(method, path, headers=headers, json=payload)
                assert result.status_code == 409, (path, result.text)
                assert result.json() == {"detail": "Active account changed. Reload Film Hub."}
            for headers in (
                {**ORIGIN, "X-Filmhub-Actor": "admin"},
                {**active, "X-Filmhub-Team": "other"},
            ):
                result = room.request(method, path, headers=headers, json=payload)
                assert result.status_code == 409, (path, result.text)
                assert result.json() == {"detail": "Active team changed. Reload Film Hub."}
        assert room.get(QUESTIONS, headers=active).json() == []
        assert room.post(ASK, json=pending, headers=active).is_success


def test_preflight_allows_expected_identity_only_from_a_configured_origin(coach):
    headers = {
        **ORIGIN,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "Content-Type, X-Filmhub-Team, X-Filmhub-Actor",
    }
    response = coach.options(ASK, headers=headers)
    assert response.status_code == 200
    assert response.headers["Access-Control-Allow-Origin"] == ORIGIN["Origin"]
    assert "X-Filmhub-Actor" in response.headers["Access-Control-Allow-Headers"]
    assert "X-Filmhub-User" not in response.headers["Access-Control-Allow-Headers"]
    for proxy in ("X-Filmhub-User", "X-Filmhub-Proxy-Key"):
        assert (
            coach.options(
                ASK, headers={**headers, "Access-Control-Request-Headers": proxy}
            ).status_code
            == 400
        )
    foreign = coach.options(ASK, headers={**headers, "Origin": "https://unrelated.invalid"})
    assert foreign.status_code == 400 and "Access-Control-Allow-Origin" not in foreign.headers

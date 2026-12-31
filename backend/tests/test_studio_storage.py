"""Load a disposable copy so no test toggles storage in a running checkout."""

from pathlib import Path
import runpy
import shutil

import pytest

BACKEND = Path(__file__).resolve().parents[1]


@pytest.fixture
def local_config(tmp_path, monkeypatch):
    app = tmp_path / "backend" / "app"
    app.mkdir(parents=True)
    config = shutil.copy(BACKEND / "app" / "config.py", app)
    for name in ("DATABASE_URL", "MEDIA_ROOT", "POSTGRES_DB"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("POSTGRES_HOST", "test-host")
    monkeypatch.setenv("POSTGRES_PORT", "15432")
    monkeypatch.setenv("POSTGRES_USER", "test-user")
    monkeypatch.chdir(tmp_path)
    return app.parent / ".studio-local", lambda: runpy.run_path(str(config))


def test_marker_selects_separate_database_and_sibling_media(local_config, monkeypatch):
    marker, load = local_config
    monkeypatch.setenv("POSTGRES_DB", "existing")
    normal = load()
    assert normal["DATABASE_URL"].database == "existing"
    assert normal["MEDIA_ROOT"] == Path("/data/films")
    marker.touch()
    studio = load()
    assert studio["DATABASE_URL"] == normal["DATABASE_URL"].set(database="filmhub_studio")
    assert studio["MEDIA_ROOT"] == Path("/data/studio-films")
    marker.unlink()
    assert load()["DATABASE_URL"] == normal["DATABASE_URL"]
    assert load()["MEDIA_ROOT"] == normal["MEDIA_ROOT"]


def test_explicit_database_and_media_are_unchanged_for_disposable_checks(
    local_config, monkeypatch, tmp_path
):
    marker, load = local_config
    marker.touch()
    url = f"sqlite:///{tmp_path / 'test.db'}"
    media = tmp_path / "test-media"
    monkeypatch.setenv("DATABASE_URL", url)
    monkeypatch.setenv("MEDIA_ROOT", str(media))
    config = load()
    assert config["DATABASE_URL"] == url
    assert config["MEDIA_ROOT"] == media


def test_refuse_shared_storage(local_config, monkeypatch, tmp_path):
    marker, load = local_config
    marker.touch()
    monkeypatch.setenv("POSTGRES_DB", "filmhub_studio")
    with pytest.raises(RuntimeError, match="database"):
        load()
    monkeypatch.setenv("POSTGRES_DB", "existing")
    root = tmp_path / "films"
    root.mkdir()
    monkeypatch.setenv("MEDIA_ROOT", str(root))
    target = tmp_path / "studio-films"
    assert load()["MEDIA_ROOT"] == target
    assert not target.exists()
    target.symlink_to(root, target_is_directory=True)
    with pytest.raises(RuntimeError, match="media"):
        load()

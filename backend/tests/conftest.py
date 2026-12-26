"""Test clients must never start email monitoring from the host environment."""

import pytest


@pytest.fixture(autouse=True)
def disable_health_alerts(monkeypatch):
    from app import config

    monkeypatch.setattr(config, "HEALTH_ALERT_EMAIL", "")

"""Desktop preferences: the file store, and its wiring into the desktop window.

The store (desktop/workspace_preferences.py) is standard-library only, so its
tests run everywhere. The wiring tests need the pinned ``prii-desktop`` and skip
without it, like tests/test_desktop_launchpad.py; desktop-build installs it.
"""

from __future__ import annotations

import json
import os
import sys
import threading
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from desktop.workspace_preferences import (  # noqa: E402
    ALLOWED,
    FILE_NAME,
    PreferenceFile,
    require_workspace_origin,
)

NOTHING = {"locale": None}


@pytest.fixture
def path(tmp_path: Path) -> Path:
    # The parent does not exist yet: a first launch has no state directory.
    return tmp_path / "app-state" / FILE_NAME


def test_a_missing_file_reads_as_nothing_set(path: Path):
    assert PreferenceFile(path).read() == NOTHING
    assert not path.exists()


def test_a_choice_survives_a_new_store(path: Path):
    assert PreferenceFile(path).update("locale", "es") == {"locale": "es"}
    assert PreferenceFile(path).read() == {"locale": "es"}
    assert json.loads(path.read_text(encoding="utf-8")) == {"version": 1, "locale": "es"}
    assert PreferenceFile(path).update("locale", "en") == {"locale": "en"}


def test_writes_leave_no_temporary_files_behind(path: Path):
    store = PreferenceFile(path)
    store.update("locale", "es")
    store.update("locale", "en")
    assert [entry.name for entry in path.parent.iterdir()] == [FILE_NAME]


@pytest.mark.skipif(os.name == "nt", reason="POSIX permission bits")
def test_the_file_is_private_to_the_user(path: Path):
    PreferenceFile(path).update("locale", "es")
    assert path.stat().st_mode & 0o777 == 0o600


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("locale", "fr"),
        ("locale", "es-TEST"),
        ("locale", ""),
        ("locale", None),
        ("locale", ["es"]),
        ("locale", {"es": 1}),
        ("route", "https://example.test"),
        ("../data", "es"),
        ("version", "es"),
        (["locale"], "es"),
        (None, "es"),
    ],
)
def test_an_invalid_write_is_refused_and_never_touches_the_file(path: Path, field, value):
    store = PreferenceFile(path)
    store.update("locale", "es")
    before = path.read_bytes()
    with pytest.raises(ValueError):
        store.update(field, value)
    assert path.read_bytes() == before


def test_an_invalid_first_write_creates_nothing(path: Path):
    with pytest.raises(ValueError):
        PreferenceFile(path).update("locale", "fr")
    assert not path.parent.exists()


@pytest.mark.parametrize(
    "content",
    [
        b"",
        b"broken",
        b"[]",
        b'"es"',
        b'{"locale": "es"}',  # no version
        b'{"version": 2, "locale": "es"}',  # a future layout this code cannot read
        b'{"version": 1, "locale": "fr"}',
        b'{"version": 1, "locale": ["es"]}',
        b'{"version": 1, "locale": "es", "pad": "' + b"x" * 4096 + b'"}',  # oversized
        b"\xff\xfe\x00",
    ],
)
def test_a_damaged_file_reads_as_nothing_set_and_can_be_replaced(path: Path, content: bytes):
    path.parent.mkdir(parents=True)
    path.write_bytes(content)
    store = PreferenceFile(path)
    assert store.read() == NOTHING
    assert store.update("locale", "es") == {"locale": "es"}
    assert store.read() == {"locale": "es"}


def test_fields_this_version_does_not_know_are_ignored(path: Path):
    path.parent.mkdir(parents=True)
    path.write_text(json.dumps({"version": 1, "locale": "es", "theme": "dark"}), encoding="utf-8")
    assert PreferenceFile(path).read() == {"locale": "es"}


@pytest.mark.skipif(not hasattr(os, "O_NOFOLLOW"), reason="needs O_NOFOLLOW")
def test_a_symlink_is_not_read_through_and_is_replaced_not_followed(path: Path, tmp_path: Path):
    elsewhere = tmp_path / "elsewhere.json"
    elsewhere.write_text(json.dumps({"version": 1, "locale": "es"}), encoding="utf-8")
    path.parent.mkdir(parents=True)
    path.symlink_to(elsewhere)
    store = PreferenceFile(path)
    assert store.read() == NOTHING
    store.update("locale", "en")
    assert not path.is_symlink()
    assert json.loads(elsewhere.read_text(encoding="utf-8"))["locale"] == "es"


def test_concurrent_writers_never_leave_a_partial_file(path: Path):
    store = PreferenceFile(path)
    errors: list[BaseException] = []

    def write(value: str) -> None:
        try:
            for _ in range(25):
                PreferenceFile(path).update("locale", value)
                assert store.read()["locale"] in ALLOWED["locale"]
        except BaseException as exc:  # noqa: BLE001 - surfaced by the assert below
            errors.append(exc)

    threads = [threading.Thread(target=write, args=(value,)) for value in ("en", "es") * 2]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert errors == []
    assert store.read()["locale"] in ALLOWED["locale"]
    assert [entry.name for entry in path.parent.iterdir()] == [FILE_NAME]


def test_only_pages_of_the_running_app_may_use_preferences():
    app = "http://127.0.0.1:8123/"
    require_workspace_origin(app, "http://127.0.0.1:8123/")
    require_workspace_origin(app, "http://127.0.0.1:8123/cases?x=1#top")
    for url in (
        None,
        "",
        "about:blank",
        "file:///tmp/a",
        "data:text/html,hi",
        "http://127.0.0.1:8124/cases",  # another local server
        "http://127.0.0.1/cases",
        "https://127.0.0.1:8123/",
        "http://localhost:8123/",
        "https://example.test",
        "http://evil@127.0.0.1:8123/",
        "http://127.0.0.1:8123@example.test/",
        "http://127.0.0.1.example.test:8123/",
        "http://[::1",  # unparsable
    ):
        with pytest.raises(PermissionError):
            require_workspace_origin(app, url)
    # Setup and the Launch Pad run before the app has an address.
    with pytest.raises(PermissionError):
        require_workspace_origin(None, "http://127.0.0.1:8123/")
    with pytest.raises(PermissionError):
        require_workspace_origin("http://example.test:8123/", "http://example.test:8123/")


# --- wiring into the desktop window (needs the pinned prii-desktop) -----------


@pytest.fixture
def bridge_class(monkeypatch):
    """The bridge class the launcher will build once launch.py has extended it."""
    launcher = pytest.importorskip("prii_desktop.launcher")
    # launch.py rebinds a module global; put the runtime's own class back after.
    monkeypatch.setattr(launcher, "DesktopBridge", launcher.DesktopBridge)
    from desktop import launch

    assert launch.install_preferences_bridge() is True
    return launcher.DesktopBridge


class _Window:
    def __init__(self, url):
        self.url = url

    def get_current_url(self):
        return self.url


def _bridge(bridge_class, tmp_path: Path, *, app_url, page_url):
    from desktop import config
    from prii_desktop import DesktopConfig

    bridge = bridge_class(DesktopConfig.from_module(config))
    # Keep the test out of the real per-user state directory.
    bridge.config.state_dir = tmp_path / "state"
    bridge.bind_window(_Window(page_url))
    if app_url:
        bridge.set_app_url(app_url)
    return bridge


def test_the_pinned_runtime_builds_the_extended_bridge(bridge_class):
    """Fails when a new prii-desktop pin drops what launch.py relies on."""
    import prii_desktop

    assert issubclass(bridge_class, prii_desktop.DesktopBridge)
    assert bridge_class is not prii_desktop.DesktopBridge
    # The runtime's own calls are still there for Setup and the Launch Pad.
    for name in ("snapshot", "launchpad_snapshot", "open_launchpad"):
        assert callable(getattr(bridge_class, name))
    # pywebview exposes public methods to page JavaScript: exactly two are added.
    added = {n for n in vars(bridge_class) if not n.startswith("_")}
    assert added == {"read_ovnis_preferences", "save_ovnis_preference"}


def test_the_dashboard_page_reads_and_saves_through_the_bridge(bridge_class, tmp_path: Path):
    app = "http://127.0.0.1:8123/"
    bridge = _bridge(bridge_class, tmp_path, app_url=app, page_url=app + "?view=cases")
    assert bridge.read_ovnis_preferences() == NOTHING
    assert bridge.save_ovnis_preference("locale", "es") == {"locale": "es"}
    # A later launch serves the app from another port; the file is the same.
    later = "http://127.0.0.1:9001/"
    again = _bridge(bridge_class, tmp_path, app_url=later, page_url=later)
    assert again.read_ovnis_preferences() == {"locale": "es"}
    assert (tmp_path / "state" / FILE_NAME).is_file()
    with pytest.raises(ValueError):
        again.save_ovnis_preference("locale", "fr")


@pytest.mark.parametrize(
    ("app_url", "page_url"),
    [
        (None, None),  # Setup / Launch Pad: the app has no address yet
        (None, "about:blank"),
        ("http://127.0.0.1:8123/", None),
        ("http://127.0.0.1:8123/", "https://example.test/"),
        ("http://127.0.0.1:8123/", "http://127.0.0.1:8124/"),
    ],
)
def test_other_pages_in_the_window_are_refused(bridge_class, tmp_path: Path, app_url, page_url):
    bridge = _bridge(bridge_class, tmp_path, app_url=app_url, page_url=page_url)
    with pytest.raises(PermissionError):
        bridge.read_ovnis_preferences()
    with pytest.raises(PermissionError):
        bridge.save_ovnis_preference("locale", "es")
    assert not (tmp_path / "state" / FILE_NAME).exists()


def test_installing_twice_does_not_stack_bridges(bridge_class):
    from desktop import launch

    assert launch.install_preferences_bridge() is False
    import prii_desktop.launcher as launcher

    assert launcher.DesktopBridge is bridge_class

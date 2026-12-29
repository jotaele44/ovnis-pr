"""Launch the app as a local desktop window.

Thin shim: the launcher runtime (uvicorn + native window + single-instance lock
+ --smoke CI mode) now lives in the shared ``prii_desktop`` package
(thehub-pr/packages/prii_desktop), consumed as a local path dep so the code is
edited once for the whole federation. Only ``desktop/config.py`` is per-repo.

Flags (--no-window / --browser / --route PATH / --smoke) are handled by
``prii_desktop.launch``. See the package for details.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from prii_desktop import DesktopConfig, launch  # noqa: E402

from desktop import config  # noqa: E402
from desktop.workspace_preferences import (  # noqa: E402
    FILE_NAME,
    PreferenceFile,
    require_workspace_origin,
)


def install_preferences_bridge() -> bool:
    """Give the dashboard two bridge calls that keep preferences across launches.

    The runtime has no hook for app-specific bridge methods: its launcher builds
    the window's ``js_api`` object from the ``DesktopBridge`` name in its own
    module. So this rebinds that name, in this process only, to a subclass that
    adds ``read_ovnis_preferences`` and ``save_ovnis_preference``. It relies on
    runtime internals (that name, and the bridge's ``_window`` / ``_app_url``),
    which the ``prii-desktop`` pinned in requirements-desktop.txt provides;
    tests/test_workspace_preferences.py fails if a new pin stops providing them.

    Returns False, changing nothing, on a runtime that does not have them (one
    installed before the Launch Pad pin) or when the name is already rebound.
    The app then starts as it always has; without the two calls the dashboard
    keeps its preferences in browser storage only.
    """
    try:
        import prii_desktop.launcher as launcher
        from prii_desktop import DesktopBridge
        from prii_desktop.setup_center import application_support_dir
    except ImportError:
        return False
    if getattr(launcher, "DesktopBridge", None) is not DesktopBridge:
        return False

    class OvnisDesktopBridge(DesktopBridge):  # type: ignore[misc, valid-type]
        # pywebview exposes every public method of this object to page
        # JavaScript, so the helper stays private and the two calls stay narrow.
        def _preferences(self) -> PreferenceFile:
            current = self._window.get_current_url() if self._window is not None else None
            require_workspace_origin(self._app_url, current)
            return PreferenceFile(application_support_dir(self.config) / FILE_NAME)

        def read_ovnis_preferences(self) -> dict[str, str | None]:
            return self._preferences().read()

        def save_ovnis_preference(self, field: str, value: str) -> dict[str, str | None]:
            return self._preferences().update(field, value)

    launcher.DesktopBridge = OvnisDesktopBridge
    return True


def main() -> None:
    install_preferences_bridge()
    launch(DesktopConfig.from_module(config))


if __name__ == "__main__":
    main()

"""所有测试共用的：重试、重连别真等那么久；环境变量清干净。"""
from __future__ import annotations

import pytest


@pytest.fixture(autouse=True)
def _fast(monkeypatch: pytest.MonkeyPatch) -> None:
    """重试、重连别真等那么久（S14 的那个测试自己改回来）"""
    import open_agent_artifacts._base_client as bc
    import open_agent_artifacts._sse as sse

    monkeypatch.setattr(bc, "BACKOFF_INITIAL", 0.001)
    monkeypatch.setattr(sse, "RECONNECT_INITIAL", 0.01)
    for k in ("OAA_BASE_URL", "OAA_TOKEN", "OAD_BASE_URL", "OAD_TOKEN"):
        monkeypatch.delenv(k, raising=False)

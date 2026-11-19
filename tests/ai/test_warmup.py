"""Start-up warm-up of the search model, one shared index client. A fake model and fake Chroma: nothing is downloaded."""
import sys
import threading
import time
import types

import pytest

from app.ai import index
from tests.ai.helpers import make_ai


@pytest.fixture(autouse=True)
def fakes(monkeypatch, tmp_path):
    loads = []

    class FakeModel:
        def __init__(self, name):
            time.sleep(0.15)                                   # a slow load, so threads overlap
            loads.append(name)

        def encode(self, texts, normalize_embeddings=True):
            return types.SimpleNamespace(tolist=lambda: [[0.0] * 4 for _ in texts])

    class FakeClient:
        def __init__(self, path):
            self.path = path
            (__import__("pathlib").Path(path) / "chroma.sqlite3").write_bytes(b"")

    monkeypatch.setitem(sys.modules, "sentence_transformers", types.SimpleNamespace(SentenceTransformer=FakeModel))
    monkeypatch.setitem(sys.modules, "chromadb", types.SimpleNamespace(PersistentClient=FakeClient))
    monkeypatch.setattr(index, "_model", None)
    monkeypatch.setattr(index, "_embedder", None)
    monkeypatch.setattr(index, "_clients", {})
    monkeypatch.delenv("AI_WARMUP", raising=False)
    return loads


def allow_warm_up(monkeypatch):
    """The warm-up is switched off under pytest (pytest sets this variable at the start of every test)."""
    monkeypatch.delenv("PYTEST_CURRENT_TEST", raising=False)


def test_the_model_is_loaded_once_even_when_several_callers_arrive_together(fakes, tmp_path):
    s = make_ai(tmp_path)
    threads = [threading.Thread(target=index._embed, args=(s, ["q"])) for _ in range(5)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert len(fakes) == 1


def test_warm_up_loads_the_model_in_the_background_so_the_first_question_is_fast(fakes, monkeypatch, tmp_path):
    allow_warm_up(monkeypatch)
    s = make_ai(tmp_path)
    t = index.start_warm_up(s)
    assert t is not None
    t.join(5)
    assert len(fakes) == 1 and index._model is not None
    started = time.monotonic()
    index._embed(s, ["first question"])
    assert time.monotonic() - started < 0.1 and len(fakes) == 1       # nothing left to load


def test_a_question_during_warm_up_waits_for_it_instead_of_loading_twice(fakes, monkeypatch, tmp_path):
    allow_warm_up(monkeypatch)
    s = make_ai(tmp_path)
    t = index.start_warm_up(s)
    index._embed(s, ["asked while warming up"])
    t.join(5)
    assert len(fakes) == 1


def test_warm_up_is_skipped_when_ai_is_off_or_switched_off(monkeypatch, tmp_path):
    allow_warm_up(monkeypatch)
    assert index.start_warm_up(make_ai(tmp_path, enabled=False)) is None
    monkeypatch.setenv("AI_WARMUP", "false")
    assert index.start_warm_up(make_ai(tmp_path)) is None
    monkeypatch.delenv("AI_WARMUP")
    monkeypatch.setenv("PYTEST_CURRENT_TEST", "x")
    assert index.start_warm_up(make_ai(tmp_path)) is None


def test_a_failing_warm_up_never_raises(monkeypatch, tmp_path):
    allow_warm_up(monkeypatch)
    def boom(s):
        raise RuntimeError("no network")
    monkeypatch.setattr(index, "_load_model", boom)
    t = index.start_warm_up(make_ai(tmp_path))
    t.join(5)                                                          # the thread ends quietly; the first question retries


def test_the_index_client_is_reused_and_recreated_if_the_folder_was_emptied(tmp_path):
    s = make_ai(tmp_path)
    first = index._client(s)
    assert index._client(s) is first
    (s.index_dir / "chroma.sqlite3").unlink()
    assert index._client(s) is not first

"""Integration test against an actual IPython kernel. Synthetic data only."""
from pathlib import Path
from queue import Empty
import argparse
import shutil
import subprocess
import tempfile
import time

from jupyter_client import KernelManager


def run(client, source, on_frame=None, expected="ok"):
    request = client.execute(source, store_history=False, allow_stdin=False)
    frames = []
    error = None
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        try:
            msg = client.get_iopub_msg(timeout=1)
        except Empty:
            continue
        if msg["parent_header"].get("msg_id") != request:
            continue
        kind, content = msg["msg_type"], msg["content"]
        if kind == "status" and content["execution_state"] == "idle":
            assert (error or "ok") == expected, error
            return frames
        if kind == "error":
            error = content["ename"]
        if kind in ("display_data", "update_display_data"):
            data = content["data"]
            assert "sensitive argument" not in str(data)
            assert "private exception" not in str(data)
            assert len(str(data)) < 300000
            frames.append((content.get("transient", {}).get("display_id"), data["text/plain"]))
            if on_frame:
                on_frame(data["text/plain"])
    raise TimeoutError("No idle message")


def verify(client, manager):
    run(client, """import time, threading
from sdk.orbita import WorkspaceTrace
def wait(value):
    time.sleep(value)
    return 17
def active():
    return sum(t.name == 'OrbitaPreview' for t in threading.enumerate())
""")
    ids = set()
    for _ in range(2):
        frames = run(client, """with WorkspaceTrace(live=True) as t:
    task = t.wrap(wait)
    assert task(.8) == 17
    with t.span("finish", "Save", "output"):
        time.sleep(.8)
assert not active() and not t.stopped and not t.display_failed""")
        assert len({key for key, _ in frames}) == 1
        assert frames[0][0] not in ids
        ids.add(frames[0][0])
        assert any("1 started · 1 active" in text for _, text in frames)
        assert any("2 started · 1 active" in text for _, text in frames)
        assert "Finished · 2 recorded" in frames[-1][1]
    print("Synchronous calls, explicit spans and repeat runs passed")
    frames = run(client, """with WorkspaceTrace(live=True) as t:
    t.wrap(wait)(2.6)
assert not active()""")
    updates = [text for _, text in frames if "1 started · 1 active" in text]
    assert 2 <= len(updates) <= 3 and len(set(updates)) == len(updates)
    print("Elapsed updates during a long synchronous call", len(updates))
    frames = run(client, """with WorkspaceTrace(live=True) as t:
    measured = t.wrap(len)
    for i in range(1024):
        assert measured('sensitive argument') == 18
assert len(t.ids)==1024 and not active() and not t.stopped""")
    assert "Finished · 1024 recorded" in frames[-1][1]
    print("1024 calls, display messages", len(frames))
    frames = run(client, """with WorkspaceTrace(live=True,limit=1) as t:
    op = t.wrap(abs)
    assert [op(-1), op(-2)] == [1,2]
assert t.stopped and not active()""")
    assert "Incomplete" in frames[-1][1]
    frames = run(client, """def fail():
    raise ValueError('private exception')
try:
    with WorkspaceTrace(live=True) as t:
        t.wrap(fail)()
except ValueError as exc:
    assert str(exc) == 'private exception'
else:
    raise AssertionError
assert not active()""")
    assert "Failed · 1 recorded" in frames[-1][1]
    frames = run(client, """with WorkspaceTrace(live=True) as t:
    pass
assert not active()""")
    assert "No measured calls" in frames[-1][1]
    assert not run(client, """with WorkspaceTrace() as t:
    assert t.wrap(abs)(-3) == 3
assert not active()""")
    print("Overflow, exception, empty block and default privacy passed")

    interrupted = False

    def interrupt(text):
        nonlocal interrupted
        if "1 started · 1 active" in text and not interrupted:
            interrupted = True
            manager.interrupt_kernel()

    frames = run(client, """with WorkspaceTrace(live=True) as t:
    t.wrap(wait)(12)""", interrupt, expected="KeyboardInterrupt")
    assert interrupted and "Interrupted · 1 recorded" in frames[-1][1]
    assert run(client, "t.recover(t.tag)")[-1][1] == frames[-1][1]
    frames = run(client, """assert not active()
with WorkspaceTrace(live=True) as t:
    assert t.wrap(abs)(-7) == 7
assert not active()""")
    assert "Finished · 1 recorded" in frames[-1][1]
    print("Kernel interrupt and next capture passed")


def reconnect(manager, client):
    # Disconnect during execution, before the final display update exists.
    request = client.execute("""calls = []
def once():
    calls.append(1)
    time.sleep(2)
with WorkspaceTrace(live=True) as capture:
    capture.wrap(once)()
""", store_history=False, allow_stdin=False)
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        msg = client.get_iopub_msg(timeout=10)
        if msg["parent_header"].get("msg_id") != request:
            continue
        data = msg["content"].get("data", {})
        if "1 started" in data.get("text/plain", ""):
            tag = data["text/plain"].split()[2]
            assert len(tag) == 10 and tag.isalnum()
            sample = data["text/html"]
            assert 'sandbox=""' in sample
            assert "<script" not in data["text/html"] and "infinite" not in data["text/html"]
            break
    else:
        raise TimeoutError("No active frame")
    client.stop_channels()
    time.sleep(2.4)
    other = manager.blocking_client()
    other.start_channels()
    try:
        other.wait_for_ready(timeout=30)
        for _ in range(2):
            restored = run(other, f"capture.recover({tag!r}); assert calls == [1] and not active()")
            assert len(restored) == 1 and tag in restored[0][1]
            assert "Finished · 1 recorded" in restored[0][1]
        assert not run(other, "capture.recover('wrong')", expected="ValueError")
        run(other, "assert calls == [1]")
    finally:
        other.stop_channels()
    print("Different client, two recoveries, one execution and mismatched tag rejected")
    manager.restart_kernel(now=True)
    assert manager.transport_encryption == "required" and manager.curve_publickey
    fresh = manager.blocking_client()
    fresh.start_channels()
    try:
        fresh.wait_for_ready(timeout=30)
        assert not run(fresh, """assert 'capture' not in globals() and 'calls' not in globals()""")
        run(fresh, f"""from sdk.orbita import WorkspaceTrace
with WorkspaceTrace() as capture:
    capture.wrap(abs)(-42)
capture.recover({tag!r})""", expected="ValueError")
        assert "Finished" in run(fresh, "capture.recover(capture.tag)")[0][1]
    finally:
        fresh.stop_channels()
    print("Kernel restart, no previous capture and successful new measurement")
    return sample


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--browser", action="store_true", help="Check orphaned frames in local browsers")
    args = parser.parse_args()
    source = Path(__file__).resolve().parents[1]
    with tempfile.TemporaryDirectory(prefix="orbita live ") as directory:
        root = Path(directory)
        (root / "sdk").mkdir()
        shutil.copy(source / "sdk/orbita.py", root / "sdk")
        shutil.copy(source / "Orbita.html", root)
        manager = KernelManager(kernel_name="python3")
        if not hasattr(manager, "transport_encryption"):
            raise RuntimeError("Use jupyter_client with CurveZMQ transport support")
        manager.transport_encryption = "required"
        manager.start_kernel(cwd=directory)
        client = manager.blocking_client()
        client.start_channels()
        try:
            client.wait_for_ready(timeout=30)
            assert manager.transport_encryption == "required" and manager.curve_publickey
            print("Kernel transport encryption required and provisioned")
            verify(client, manager)
            sample = reconnect(manager, client)
        finally:
            if client.channels_running:
                client.stop_channels()
            manager.shutdown_kernel(now=True)
    if args.browser:
        subprocess.run(["node", str(source / "tests/preview.mjs")], check=True,
                       input=sample.encode("utf-8"), timeout=90)


if __name__ == "__main__":
    main()

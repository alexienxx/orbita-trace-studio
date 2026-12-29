from base64 import b64decode
import json
from pathlib import Path
import tempfile
import unittest

from sdk.orbita import WorkspaceTrace


class Workspace(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def test_future_dependency_is_invalid_even_if_it_finishes_first(self):
        with WorkspaceTrace() as trace:
            with trace.span("child", "Read", after=["parent"]):
                with trace.span("parent", "Fetch"):
                    result = 42
        self.assertEqual(result, 42)
        self.assertTrue(trace.stopped)
        self.assertIn("Incomplete", trace.status)
        with self.assertRaises(RuntimeError):
            trace.save(self.root / "invalid.ndjson")
        self.assertFalse(list(self.root.iterdir()))

    def test_in_memory_then_explicit_save(self):
        trace = WorkspaceTrace(run="Workspace")
        stream = self.root / "sample.ndjson"
        report = self.root / "sample.orbita.html"
        with trace:
            call = trace.wrap(len, name="Length")
            self.assertEqual(call("unrecorded input"), 16)
            with self.assertRaises(RuntimeError):
                trace.save(stream)
        self.assertEqual(list(self.root.iterdir()), [])
        trace.save(stream)
        trace.save(report)
        self.assertNotIn("unrecorded input", stream.read_text())
        self.assertEqual(json.loads(stream.read_text())["status"], "ok")
        html = report.read_text(encoding="utf-8")
        data = html.split('data-orbita-snapshot="', 1)[1].split('"', 1)[0]
        self.assertEqual(b64decode(data, validate=True), stream.read_bytes())
        self.assertNotIn("unrecorded input", html)
        self.assertIn("connect-src 'none'", html)
        for dest in (stream, report):
            before = dest.read_bytes()
            with self.assertRaises(FileExistsError):
                trace.save(dest)
            self.assertEqual(before, dest.read_bytes())

    def test_incomplete_or_empty_never_looks_complete(self):
        with WorkspaceTrace() as empty:
            pass
        with WorkspaceTrace(limit=1) as truncated:
            call = truncated.wrap(abs)
            self.assertEqual([call(-1), call(-2)], [1, 2])
        for trace in [empty, truncated]:
            for ext in (".ndjson", ".html"):
                with self.assertRaises(RuntimeError):
                    trace.save(self.root / ("rejected" + ext))
        self.assertFalse(list(self.root.iterdir()))

    def test_captured_error_contains_no_exception_text(self):
        with self.assertRaises(ValueError):
            with WorkspaceTrace() as capture:
                with capture.span("step", "Read"):
                    raise ValueError("private message")
        output = self.root / "step.jsonl"
        capture.save(output)
        self.assertNotIn("private message", output.read_text())
        self.assertEqual(json.loads(output.read_text())["status"], "error")
        with self.assertRaises(ValueError):
            capture.save(self.root / "script.py")

    def test_live_request_in_headless_python_keeps_result_and_capture(self):
        import subprocess
        import sys
        request = """from sdk.orbita import WorkspaceTrace
with WorkspaceTrace(live=True) as t:
    result = t.wrap(sum)([1, 2, 3])
assert result == 6 and t.display_failed and not t.stopped
assert len(t.ids) == 1
"""
        proc = subprocess.run([sys.executable, "-B", "-S", "-c", request],
                              cwd=Path(__file__).resolve().parents[1], check=True,
                              capture_output=True, timeout=10)
        self.assertEqual((proc.stdout, proc.stderr), (b"", b""))
        with self.assertRaises(TypeError):
            WorkspaceTrace(live="false")

    def test_frozen_result_after_late_wrapped_call(self):
        with WorkspaceTrace() as t:
            operation = t.wrap(abs)
            self.assertEqual(operation(-2), 2)
        original = t._snapshot()
        self.assertEqual(operation(-3), 3)
        with t.span("late", "Late"):
            pass
        self.assertEqual(t._snapshot(), original)
        self.assertNotIn(t.tag.encode(), original)
        self.assertIn("Finished", t.status)
        self.assertEqual(len(t.ids), 1)
        with self.assertRaises(ValueError):
            t.recover(WorkspaceTrace().tag)

    def test_nested_or_reentered_workspace_cannot_claim_old_results(self):
        with WorkspaceTrace() as t:
            with self.assertRaises(RuntimeError):
                with t:
                    self.fail("Second capture started")
            self.assertEqual(t.wrap(abs)(-10), 10)
        before = t._snapshot()
        with self.assertRaises(RuntimeError):
            with t:
                self.fail("Closed capture was reused")
        self.assertEqual(t._snapshot(), before)

    def test_open_span_invalidates_replay_even_without_live_display(self):
        with WorkspaceTrace() as t:
            self.assertIn("still open", t.status)
            t.wrap(abs)(-4)
            pending = t.span("pending", "Pending")
            pending.__enter__()
        pending.__exit__(None, None, None)
        self.assertIn("Incomplete", t.status)
        with self.assertRaises(RuntimeError):
            t.save(self.root / "partial.ndjson")
        self.assertNotIn("iframe", t._terminal_data()["text/html"])

    def test_nested_caught_error_and_unhandled_error_remain_distinct(self):
        with WorkspaceTrace() as t:
            with self.assertRaises(ValueError):
                t.wrap(str.index)("private", "z")
        self.assertIn("Finished with recorded errors", t.status)
        with self.assertRaises(ValueError):
            with WorkspaceTrace() as failed:
                failed.wrap(str.index)("private", "z")
        self.assertIn("Failed", failed.status)
        for obj in (t, failed):
            output = obj._terminal_data()
            self.assertNotIn("private", output["text/plain"])
            self.assertIn(obj.status, output["text/plain"])
            self.assertIn(obj.status, output["text/html"])

    def test_distributed_tutorial_has_no_saved_outputs(self):
        nb = json.loads((Path(__file__).resolve().parents[1] / "Orbita.ipynb").read_text(encoding="utf-8"))
        self.assertTrue(nb["cells"])
        for cell in nb["cells"]:
            self.assertFalse(cell.get("outputs"))
            self.assertIsNone(cell.get("execution_count"))
            self.assertNotIn("attachments", cell)
            self.assertEqual(cell["metadata"], {})

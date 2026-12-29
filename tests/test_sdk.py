import json
from pathlib import Path
import tempfile
import sys
import unittest

from sdk.orbita import Trace, observe


def compute(value):
    return sum(value)


def process():
    return compute([2, 4])


class Recording(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.file = Path(tmp.name) / "local.ndjson"

    def rows(self):
        return [json.loads(row) for row in self.file.read_text().splitlines()]

    def test_limit_has_no_false_incomplete_notice(self):
        with Trace(self.file, limit=2) as t:
            call = t.wrap(abs)
            self.assertEqual([call(-1), call(-2)], [1, 2])
        self.assertFalse(t.stopped)
        self.assertEqual([row["status"] for row in self.rows()], ["ok", "ok"])

    def test_closed_file_stays_sealed_after_late_calls(self):
        with Trace(self.file, limit=1) as t:
            operation = t.wrap(abs)
            self.assertEqual(operation(-1), 1)
        original = self.file.read_bytes()
        self.assertEqual(operation(-2), 2)
        with t.span("late", "Late"):
            pass
        self.assertFalse(t.stopped)
        self.assertEqual(self.file.read_bytes(), original)

    def test_scoped_profile(self):
        before = sys.getprofile()
        with observe(self.file, {__file__: "read"}) as session:
            self.assertEqual(process(), 6)
        self.assertIs(sys.getprofile(), before)
        self.assertFalse(session.stopped)
        root, child = self.rows()
        self.assertEqual(child["after"], [root["id"]])
        self.assertEqual(child["file"], "test_sdk.py")
        self.assertEqual(child["status"], "observed")
        self.assertGreaterEqual(root["ms"],child["ms"])

    def test_no_exception_contents_and_no_overwrite(self):
        with self.assertRaisesRegex(ValueError, "private"):
            with Trace(self.file) as t:
                with t.span("a","example",file=__file__,line=1):
                    pass
                with t.span("b","next",after=["a"]):
                    raise ValueError("private")
        self.assertNotIn("private",self.file.read_text())
        self.assertEqual(self.rows()[1]["status"],"error")
        with self.assertRaises(FileExistsError):
            Trace(self.file)

    def test_bounded_and_interrupted(self):
        with observe(self.file, {__file__:"work"},limit=1) as session:
            process()
        self.assertTrue(session.stopped)
        *spans, notice = self.rows()
        self.assertEqual(len(spans), 1)
        self.assertEqual(spans[0]["name"], "process")
        self.assertEqual(notice, {"run":"Local","capture":"incomplete","records":1})

    def test_incomplete_capture_does_not_change_return(self):
        with Trace(self.file) as t:
            with t.span("entry","work",after=["absent"]):
                result=process()
        self.assertEqual(result,6)
        self.assertTrue(t.stopped)
        self.assertEqual(self.rows(),[])

    def test_unknown_existing_profiler_preserved(self):
        original=sys.getprofile()
        import cProfile
        profiler=cProfile.Profile()
        try:
            profiler.enable()
            monitor = getattr(sys, "monitoring", None)
            if monitor is not None:
                self.assertEqual(monitor.get_tool(monitor.PROFILER_ID), "cProfile")
            with self.assertRaises(RuntimeError):
                with observe(self.file,{__file__:"work"}):
                    pass
            if monitor is None:
                self.assertIs(sys.getprofile(),profiler)
            else:
                self.assertEqual(monitor.get_tool(monitor.PROFILER_ID), "cProfile")
                self.assertIs(sys.getprofile(),original)
                process()
                self.assertTrue(any(x.code is process.__code__ for x in profiler.getstats()))
        finally:
            profiler.disable()
            sys.setprofile(original)
        self.assertFalse(self.file.exists())

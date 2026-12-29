# Record an execution

Open a UTF-8 `.ndjson` or `.jsonl` file. Write one flat JSON object per line. This example starts two overlapping workers. Save it as `job.ndjson`.

```jsonl
{"run":"Batch","id":"a","name":"Read","phase":"input","start":0,"ms":8,"status":"ok"}
{"run":"Batch","id":"b","name":"Index","phase":"work","start":8,"ms":15,"after":["a"]}
{"run":"Batch","id":"c","name":"Check","phase":"work","start":9,"ms":7,"after":["a"]}
{"run":"Batch","id":"d","name":"Store","phase":"output","start":23,"ms":1,"after":["b","c"]}
```

| Field | Contract |
| --- | --- |
| `run`, `id` | 1–32 ASCII letters, digits, underscores or hyphens. No leading hyphen. IDs are unique within each run. |
| `name` | 1–48 ASCII letters, digits, spaces, underscores, dots or hyphens. Start with a letter or digit. |
| `phase` | `input`, `read`, `work`, `state` or `output`. |
| `start`, `ms` | Start and duration in milliseconds, each between 0 and 86,400,000 inclusive. Use one monotonic origin per run. |
| `after` | Optional array of up to 16 distinct IDs already written for the same run. A predecessor may overlap but must start no later. |
| `status` | Optional `ok`, `error` or `observed`. Omission means the outcome is unknown. |
| `file`, `line` | Optional basename up to 80 ASCII letters, digits, dots, underscores or hyphens. Start with a letter, digit or underscore. A line requires a file and an integer from 1 to 10,000,000. |

The reader rejects duplicate or unknown keys and escape sequences. Limits are 2 MiB, 8,192 split lines including a trailing empty line, 768 characters per record, 128 runs and 1,024 spans per run. Use unique, synthetic labels. Never include request bodies or user identifiers.

## Add timing to a function

From the repository root, create a Python script next to `sdk/`. Choose a new output filename. The wrapper times only calls through the returned function. Finish tasks before closing the trace.

```python
from sdk.orbita import Trace

def total(values):
    return sum(values)

with Trace("batch.ndjson", run="Batch") as trace:
    measured = trace.wrap(total, name="Sum", file="batch.py")
    result = measured([2, 4, 6])
if trace.stopped:
    raise RuntimeError("Capture incomplete")
```

See [Python](../examples/pipeline.py) and [Node.js](../examples/pipeline.mjs) for async branches. [Explicit Python source selection](../examples/checkout.py) observes selected code on the current thread. Inspect your labels **before** capture. Wrappers can derive function names and file basenames unless you supply aliases. Timing includes observer overhead.

## Read the result

- Elapsed spans the earliest start through the latest end. Active union counts covered intervals once. File totals sum inclusive durations. They can exceed elapsed time. The example above has 24 ms elapsed and 31 ms of summed work.
- A link records the relationship given by the producer. Nested calls can overlap their parents. Repeated patterns, high event rates, gaps and quiet files are prompts for investigation. Missing instrumentation can cause the same patterns.
- The timeline sorts by start and uses input order to break ties. Follow tracks arrival order. Complete each line with a newline before flushing. The last partial line waits. Replacing or truncating the accepted prefix stops following and retains the last valid snapshot. A same-size, same-timestamp change may take five visible polls to detect. Reopen to accept a replacement.
- A producer that stops early can append `{"run":"Batch","capture":"incomplete","records":4}` after exactly four spans. This closes that run. Absence of the notice gives no guarantee that a producer finished.
- CSV contains all recorded spans in the selected run even when the list is filtered. Keep the original trace for replay.

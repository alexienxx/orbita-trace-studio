# ORBITA Trace Studio

**See where a request spends its time.** Open a trace, play the run, then follow a slow step back to the work that led to it. ORBITA runs in a desktop browser from a local file.

[**Download the signed desktop kit**](https://github.com/alexienxx/orbita-trace-studio/releases/latest) · [English and Italian quick start](START-HERE.txt) · [Trace format](docs/format.md) · [Report a bug](https://github.com/alexienxx/orbita-trace-studio/issues/new?template=bug.yml) · [Request a feature](https://github.com/alexienxx/orbita-trace-studio/issues/new?template=feature.yml)

![ORBITA showing the Inventory and Pricing branches converging at Checkout in the included demo](docs/studio.png)

## Your first minute

1. Download `Orbita-Studio-0.4.0.zip` from [Releases](https://github.com/alexienxx/orbita-trace-studio/releases/tag/v0.4.0). See [file verification](SECURITY.md#verify-the-kit) before opening the HTML. Extract the archive and open **Orbita.html**. No installer, server or sign-in required.
2. Press **Play**. Choose **Checkout** in the demo, then **Inspect**. Two incoming links lead back to Inventory and Pricing. Their work overlaps. The **Active union** metric counts the overlap once.
3. Switch **Run** to **Orbit-02** to inspect a failure and retry. Switch to **Signals** for four diagnostic markers. Choose one to jump to the relevant span.
4. Save the example from **Quick start**, press **Clear**, then use **Open trace** to load it again. The optional **Orbita-Check.html** measures the four graphics settings locally.

## What moves and why

Each dot represents one recorded span. Edges come from explicit predecessor IDs. A module can run several times. Missing instrumentation leaves gaps. The viewer never infers a dependency from two adjacent lines.

- **Guided** stretches quick transitions. **1×** uses recorded time. Select any event to inspect incoming links, source labels and durations.
- **Follow file** checks a selected local file roughly once a second in a visible tab where supported. The newest five arrivals in a batch can light up together. Replay the full run at any time. On snapshot-only browsers use **Refresh file** to choose the updated file again.
- **Auto** adapts to frame delivery. Eco, Studio and Ultra target up to 24, 40 and 60 frames per second. These are ceilings. **List only** releases the drawing surfaces. Add `#list` to the local viewer address to start in this mode. Reduced motion suppresses moving trails.
- **Flow sound** is off by default. Choose water or electric sounds, or listen only for alerts. Synthesis runs on your device.
- **Export CSV** saves the selected run. The file filter helps locate a step. See [measurements and limits](docs/format.md).

## Connect your own code

Any language can emit [newline-delimited JSON](docs/format.md). For optional Python, Node.js or Jupyter capture, use the [source archive](https://github.com/alexienxx/orbita-trace-studio/archive/refs/tags/v0.4.0.zip) or a checkout. The six-file desktop kit runs independently.

From the extracted source directory, run **one** example with Python 3.11+ or Node.js 22+ in a private writable location. On Windows, use `py -3.11` in place of `python3`.

| Example | Command | Open this file |
| --- | --- | --- |
| Python module calls | `python3 examples/checkout.py` | `checkout.ndjson` |
| Python concurrent work | `python3 examples/pipeline.py` | `pipeline.ndjson` |
| Node.js concurrent work | `node examples/pipeline.mjs` | `node-pipeline.ndjson` |

Existing output files are protected. Use a fresh directory or a new trace filename for a second run. For notebooks, open [Orbita.ipynb](Orbita.ipynb) in a trusted local Jupyter environment. The tutorial uses synthetic inputs. Notebook output can be saved by your host.

## Compatibility and support

Start with desktop Chrome or Edge for live file access. Firefox works with snapshots. [Platform tests, build steps and known limits](docs/verification.md) describe what we measured. Keep browser protections enabled. For a slow or unsupported graphics path use **List only**.

Use technical labels only. Files and exports remain on your device. The viewer has no analytics. Your browser, notebook host and GitHub operate separately. [Privacy and security reporting](SECURITY.md).

## Help shape ORBITA

Sign in to GitHub and [choose a feedback form](https://github.com/alexienxx/orbita-trace-studio/issues/new/choose). For a bug, include steps we can repeat with the demo. For a feature, describe the task you want to accomplish and the result you need. Issues are public. Use synthetic examples only and [report security or privacy issues privately](https://github.com/alexienxx/orbita-trace-studio/security/advisories/new).

Original concept and design by Alexièn. Distributed under [Apache-2.0](LICENSE). See [NOTICE](NOTICE).

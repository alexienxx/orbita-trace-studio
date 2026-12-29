# ORBITA 0.4.0 verification

Desktop scope, 2026-12-29. Use local, non-sensitive timing data. The [manual desktop workflow](https://github.com/alexienxx/orbita-trace-studio/actions/workflows/desktop.yml) records the exact source revision and outcome for each hosted OS. Check each job separately.

## Choosing a desktop

| Environment | Coverage and recommendations |
| --- | --- |
| Windows x64 | Chrome 158 and Edge 159 tested with the signed ZIP. Chromium 145 and Firefox 146 also exercised. Use Chrome or Edge for live following. |
| Ubuntu 24.04 x64 under WSL | Chromium 158, Firefox 159 and Playwright WebKit 27.2 passed offline import, export, graphics check and reset. The signed kit passed all three archive paths. WSL shares the host hardware. |
| Ubuntu 24.04 x64 hosted runner | The manual job rebuilds the exact ZIP and exercises installed desktop Chrome in headless mode. Check [the job](https://github.com/alexienxx/orbita-trace-studio/actions/workflows/desktop.yml) for the outcome. |
| macOS 15 Apple silicon hosted runner | Same workflow and checks in Chrome. Safari, Intel Macs and physical display behavior need separate testing. |
| Other desktop Linux distributions | Use a current browser and run the local check before working with traces. No distribution-specific package or driver requirement. |
| Unsupported or restricted environments | Try `#list` for limited graphics and **Open trace** when browser policy blocks live file access. Mobile, managed notebook hosts, network filesystems and shared desktops are outside this release's tested scope. |

The browser check plays 17 synthetic spans in Eco, Studio, Ultra and Auto, reports frame intervals and estimates the bytes in the two drawing surfaces. It cannot certify hardware acceleration, system memory usage, speaker quality or guaranteed FPS. Windows Playwright WebKit 26 had no audio API and rejected strict offline file reads. Its URL-blocked test alone passed. [Playwright WebKit](https://playwright.dev/docs/browsers#webkit) does not certify Apple's Safari.

## Evidence

- 26 JavaScript tests and 24 Python tests on the Windows source tree. An initial run caught a missing notebook in the source package. The included tutorial is output-free.
- The portable kit reproduced byte for byte on Windows and Ubuntu under WSL. Both Node and OpenSSL validated the publisher signature. Browser tests start from the signed ZIP, verify its six members and inventory, compare the checker’s embedded viewer, import and clear an example, and intercept a deliberately blocked control request.
- Real append tests on local files measured motion along a declared edge and checked late arrivals, a changed prefix and recovery. Windows Chrome rendered 13 sampled frames in that check. The sustained Windows Chromium run used 32 batches, 8 split writes, 7 rejected source switches and 1,024 distinct exported span IDs.
- The browser fallback gained an actual file picker. An initial test expected only three chooser events. It now verifies the extra selection, import and reset separately in snapshot-only browsers.
- Windows software rendering covered dense traces, scaling changes, two viewport widths, all three profiles, filtering and reset. Keyboard tests covered forced colors, List only and a 360-pixel viewport in Chrome. Manual screen reader and physical GPU comparisons remain unmeasured.
- A disposable local Jupyter kernel ran the tutorial, explicit exports, interruption, reconnect, failed recovery and restart. After restart the old in-memory capture is gone. Chromium, Firefox and WebKit checked preview expiry with both motion preferences.

## Reproduce from source

Use a fresh checkout. Node.js 22+ and Python 3.11+ build the kit with standard libraries. Chrome and the pinned development dependency are needed only for browser tests. On Windows substitute `py -3.11` for `python3`.

```sh
python3 -I -B tools/package.py
git diff --exit-code -- Orbita.html
npm ci --ignore-scripts --no-audit --no-fund
npm test
python3 -B -m unittest discover -s tests -p "test_*.py"
node tests/offline.mjs chrome
node tests/keyboard.mjs chrome
npm run desktop
node tests/arrivals.mjs chrome
```

Compare the archive hash printed by the build with [the signed release](../SECURITY.md#verify-the-kit). For `tests/kit.mjs` set `ORBITA_TRUSTED_KEY_SHA256` to the independently trusted public-key fingerprint and pass the archive pathname, ZIP digest and browser name as arguments.

Additional tests such as `tests/continuous.mjs` and `tests/display.mjs` require separately provisioned Playwright browser binaries. For notebook checks use an isolated IPython environment with nbclient, nbformat, ipykernel and a jupyter_client supporting required CurveZMQ transport. Run `python3 tests/kernel.py` and `python3 tests/live_kernel.py`. The optional `--browser` check needs the three Playwright engines.

## Release controls

Only a manual dispatch from the public main branch runs the two standard hosted jobs. No push, pull request, release or scheduled triggers, write permission, persistent credentials, uploaded artifacts or explicit Actions cache. See [GitHub runner billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions). See also [the release review](release-review.md).

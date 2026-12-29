# Security and privacy

## Report privately

Report a vulnerability or a privacy issue through [GitHub private vulnerability reporting](https://github.com/alexienxx/orbita-trace-studio/security/advisories/new). Use a synthetic reproduction, the affected version, observed behavior and impact. Never send a real trace, saved notebook, export, password, key or personal information. For ordinary bugs use the [public issue form](https://github.com/alexienxx/orbita-trace-studio/issues/new/choose) with the bundled demo.

The current stable release is supported. A maintainer can reproduce a defect with synthetic data, withdraw affected downloads, issue a notice and publish a freshly verified replacement. Stop using a suspect copy. Preserve the original input separately. Revert to a previously verified release only if it is unaffected.

## Verify the kit

For version 0.4.0, download these three files together from [the release](https://github.com/alexienxx/orbita-trace-studio/releases/tag/v0.4.0).

- `Orbita-Studio-0.4.0.zip`
- `Orbita-Studio-0.4.0.zip.sig`
- `Orbita-publisher.pem`

| Check | SHA-256 |
| --- | --- |
| ZIP | `6d612a70f11959ec2602b23f3b20c4a0288050eb21993acb6c220fd82f23a131` |
| Publisher public key, DER SubjectPublicKeyInfo | `dc6bb0f857a8a5d5f4617dedb95d93722e060f3bda2eafa015884da41cf20b43` |

Compare the key fingerprint with a trusted copy obtained independently of the download. A key, verifier and digest all obtained from the same compromised account would not establish trust. If unsure, request confirmation from the publisher through an established independent channel. The following example uses a trusted checkout, Node.js 22+ and the three files in the current directory.

```sh
node tools/verify-kit.mjs Orbita-Studio-0.4.0.zip 6d612a70f11959ec2602b23f3b20c4a0288050eb21993acb6c220fd82f23a131 dc6bb0f857a8a5d5f4617dedb95d93722e060f3bda2eafa015884da41cf20b43
```

An independent check with OpenSSL uses the following commands in a binary-safe shell. Compare the first two outputs to the trusted values above. In legacy Windows PowerShell, write the DER to a file and hash it separately instead of using a binary pipe.

```sh
openssl dgst -sha256 Orbita-Studio-0.4.0.zip
openssl pkey -pubin -in Orbita-publisher.pem -outform DER | openssl dgst -sha256
openssl dgst -sha256 -verify Orbita-publisher.pem -signature Orbita-Studio-0.4.0.zip.sig -sigopt rsa_padding_mode:pss -sigopt rsa_pss_saltlen:32 Orbita-Studio-0.4.0.zip
```

Stop on any mismatch. Extract into a fresh directory. The signature covers the portable ZIP. GitHub's automatic source archives have different contents.

## Data boundaries

- **Viewer**. Use only non-sensitive technical labels on your own desktop. No application accounts, analytics, remote fonts or application server. The viewer reads a local file only when you choose it or drop it. Follow is visible-tab polling. Clear stops the reader and resets the view. Original files, local reports, browser records, OS caches and backups may remain. Close the tab on a shared device.
- **Diagnostics**. Auto selects a rendering mode using local frame and browser hints. The optional graphics check uses synthetic events and begins on request. Results stay in the tab until cleared or closed unless you save a report. Sound is opt-in. The app does not record your microphone or interactions.
- **Capture**. The optional source SDK can record technical names, source basenames, locations, links, outcomes and timings. Select safe aliases, a local non-synced directory and restrictive permissions before recording. Schema validation cannot tell whether an allowed label is confidential. Browser extensions and hostile input files are outside this trust boundary.
- **Notebooks**. Use only a trusted kernel and frontend. Rendering sends the graph to the frontend. Notebook hosts can retain outputs, sessions, checkpoints or backups. Clear saved outputs before sharing. The tutorial is synthetic. Review a hosted provider separately before any real work.
- **Hosting**. GitHub handles site visits, downloads, reports and repository operations under its [privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement) and [terms](https://docs.github.com/en/site-policy/github-terms/github-terms-of-service). Public reports can persist. Only the maintainer verification workflow installs the pinned test dependency from npm. End users need no registry or browser downloads to run the kit.

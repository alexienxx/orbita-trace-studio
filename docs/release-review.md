# Distribution review · 0.4.0 · 2026-12-29

Public GitHub download of free Apache-2.0 developer software. Local desktop operation for an individual on a trusted device. No web application, remote collector, account, commercial offer, customer database or age-restricted feature. Source and optional development examples are separate from the signed six-file download. This record scopes the supported use and documents engineering checks. It is not a worldwide legal certification.

## Data flow and scope decisions

| Area | Decision | Evidence and boundary |
| --- | --- | --- |
| 1. Age and minors | NON APPLICABILE | Local development tool for technical measurements. No age or identity input, remote registration, user matching, child-directed service or restricted content. A GitHub account is never treated as proof of age. |
| 2. Fonts and resources | VERIFICATO | System fonts and embedded art, [viewer policy](../src/index.html#L6), [check policy](../tests/portable.html#L6). No CDN, pixels, update check or remote font. Offline and ZIP tests observe requests. |
| 3. Interaction tracking | VERIFICATO | No recording of raw input, session replay, analytics SDK, cookies or application storage. Controls execute local commands. [Auto](../src/app.js#L159) uses local frame timing and browser hints for drawing. Optional check starts on request and can be stopped. No interception, other party or outbound data stream. [Offline tests](../tests/offline.mjs#L29). |
| 4. Marketing email | NON APPLICABILE | No mail collection, campaign, tracking links or sender. |
| 5. Billing | NON APPLICABILE | No payment, subscription, trial, renewal or purchase flow. |
| 6. Content and rights | VERIFICATO for original software, NON APPLICABILE for user hosting | [LICENSE](../LICENSE), [NOTICE](../NOTICE), original synthetic example and screenshot. No hosted file upload, shared trace service or user-content library. For rights issues with GitHub-hosted material use [GitHub's notice and counter-notice process](https://docs.github.com/en/site-policy/content-removal-policies/dmca-takedown-policy). |

Worldwide repository availability is subject to the host's terms. No country-specific hosted service or age-verification mechanism is being offered. Scope checks on the review date included [Italy](https://www.agcom.it/sites/default/files/media/allegato/2025/Allegato%20A%20-%20delibera%2096-25-CONS.pdf), [EU](https://eur-lex.europa.eu/eli/reg/2016/679), [United States](https://www.ftc.gov/business-guidance/resources/complying-coppa-frequently-asked-questions), [UK](https://www.ofcom.org.uk/online-safety/protecting-children/age-checks-to-protect-children-online), [Canada](https://www.priv.gc.ca/en/privacy-topics/age-assurance/aa-policy-note/), [Australia](https://www.esafety.gov.au/industry/social-media-age-restrictions) and [Brazil](https://www.gov.br/anpd/pt-br/assuntos/noticias/anpd-publica-guia-sobre-mecanismos-de-afericao-de-idade-e-estende-prazo-para-plataformas-se-adaptarem-a-implantacao-dessas-solucoes). Reassess local rules, age, platform and purpose before any online service, hosted deployment or new audience-specific feature.

## Operational controls

| Control | Implementation and verification |
| --- | --- |
| Minimization, access, disclosure | [Allowlisted parser](../src/trace.js#L13), [reader](../src/app.js#L481), [explicit download](../src/app.js#L573). Selected local file → memory → graph and optional local exports. No collector. The host OS controls access. Use non-sensitive labels only. |
| Storage and secrets | No passwords, token store, private key, updater or persisted viewer session. Public-key verification uses Node crypto. File-based capture and exports are plaintext. Notebook hosts can retain output. No sensitive, shared or managed deployment clearance. |
| Network and dependencies | GitHub serves downloads and user-initiated reports under its [privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement). Reviewers should keep reports synthetic. The six-file kit contains no third-party runtime. [Lockfile](../package-lock.json) pins one dev dependency by version and integrity. npm audit returned zero findings. Install scripts disabled in CI. The sole Action is pinned to a commit and has read-only contents. |
| Input limits and recovery | [Schema](format.md) and [negative tests](../tests/trace.test.mjs). No execution of trace code. Fresh output targets in the SDK. Same-size file rotation is rechecked. Users retain originals on reset. |
| Controls and shared devices | [Clear](../src/app.js#L452) releases the loaded view. [Page exit](../src/app.js#L732) clears a file session. Visibility changes pause animation and polling. Browser switchers, screens, OS history, lock screen previews and backups can retain data. No claim of erasure or protection against a local observer. |
| Release and rollback | [Test evidence](verification.md), [signature and response procedure](../SECURITY.md), independent ZIP reproduction and OpenSSL verification. Separate public source history. The signed kit includes only the viewer, optional graphics check, bilingual guide, license, attribution and [CycloneDX inventory](../tests/build-check.mjs). No installer, server, secrets, customer data or debug captures. No independent human audit claimed. |

**BLOCCATO for expanded scope.** Do not add analytics, hosted processing, sensitive inputs, remote session sharing, paid features or a child-directed experience without a fresh review of applicable local rules, retention, access, disclosure and abuse controls. These capabilities are absent in this release. Review again when packages, providers, visibility, audience or data boundaries change.

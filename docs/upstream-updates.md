# Update the Hermes release baseline

Athena builds its presentation layer against an exact official Hermes release.
`hermes-release.json` records the tag, peeled commit and immutable official
gateway image. `flake.lock` records the same source commit and its Nix fetch hash.
The production Athena image contains the UI and hosting services; the operator's
Hermes server remains separate. The official gateway image is used only as a
disposable integration-test fixture; production builds publish Athena's UI
image without a Hermes runtime.

## Prepare an update

Use the [hermes-release-rebase skill](../.agents/skills/hermes-release-rebase/SKILL.md)
for the full repair, verification and PR workflow. The manual command resolves a
published stable release, peels annotated tags, obtains verified Nix metadata,
and updates the source pins and separate test fixture together:

```sh
pnpm update:hermes v0.23.6 --check
pnpm update:hermes
# Or select a specific published stable release:
pnpm update:hermes v0.23.0
```

Use `--check` from a prepared checkout with dependencies installed. It fetches
the exact candidate into a temporary directory and reports the gateway image,
dependency exceptions, and blocked transforms. The report directory includes both
raw and adapted source for changed modules. The preflight leaves release pins and
reviewed fingerprints intact and needs no Nix installation.

The command needs GitHub CLI authentication, network access and Nix metadata
support. Nix runs only a metadata fetch, never a local image build. If Nix is not
installed locally, run its metadata tooling in a disposable container or use a
GitHub Actions development environment. Do not guess or reuse fetch hashes.

Start from a clean `codex/hermes-release-*` branch based on current `origin/main`.
Resolve the candidate in a fresh checkout: renderer preparation refuses to
replace older or modified source paths. The update command does not merge,
upgrade a running Hermes server, change repository settings or deploy anything.
If the selected stable release is already pinned, it makes no changes.

From the prepared checkout of Athena's current release, you can preview a
candidate before changing the pins. Check out the candidate's exact Hermes
release commit in a separate, clean Hermes checkout, then run:

```sh
pnpm inspect:renderer --candidate /path/to/hermes-checkout --output /tmp/hermes-upgrade-review
git diff --no-index /tmp/hermes-upgrade-review/current /tmp/hermes-upgrade-review/candidate
```

The preview reads the two renderer revisions and writes raw and adapted source
snapshots to a new output directory. By default it includes changed contracts
only. Add `--entry NAME` to inspect an individual contract, including an
unchanged one. The manifest identifies missing files and transforms blocked by
changed source structure. The command returns an error for those entries while
preserving the available output. The installed renderer, release pins, and
reviewed fingerprints stay intact.

After updating the pins in the candidate Athena checkout:

```sh
pnpm prepare:renderer
pnpm sync:renderer-dependencies
pnpm install --no-frozen-lockfile
pnpm check:official-release
pnpm check:upstream
pnpm build
pnpm typecheck
```

Run the production browser build as soon as the dependency and source contracts
are ready. It checks bundle-only integration such as virtual icon exports before
the longer browser runs. The compatibility PR workflow builds immediately after
installing dependencies and uses that output for the browser checks.

Dependency synchronization inherits the upstream manifest and locked Shiki
family. Explicit exceptions remain in `scripts/renderer-dependencies.json` and
must be reviewed when the release changes their upstream versions. Independent
Renovate updates for those renderer packages are disabled; Athena-only tooling
can still update normally. Never remove an exception until its regression check
passes with the official version. The assistant-ui snapshot fixes remain because
the official v0.23.0 baseline reproduces an infinite render loop in Athena.

Athena inherits the official Vite configuration's pure build, CSS and dependency
optimization options. Its own plugins retain browser hosting, UI adapters, assets
and PWA behavior. Fetched sources stay untouched. Upstream's internal composition
interfaces can change; this is a smaller integration surface, not a stable public
renderer SDK.

Athena retains small host adapters for its stable owner identity, guarded file
picker and uploads, sign-in recovery, clipboard selection fallback, notifications,
app windows, account-scoped preferences and mounted UI plugin files. The official
bridge owns server file access and native Webapp transport. Athena's standard
server adapter uses Hermes's existing authenticated tickets and the released
renderer's standard-server wire support when Webapp endpoints are absent.

## Review and repair

Review the upstream compare link printed by the update command. Inspect changes
to the registered modules, browser bridge, profiles, composer and dependencies.
The source-contract report locates changed integration points; a changed hash is
not itself proof of broken behavior. Fix owned adapters, inspect transformed
output, and update fingerprints only after reviewing their new behavior. Keep
all production guards and meaningful behavior checks.

Run the affected workflows, including real sign-in, chat, draft reload, file
staging, sign-out and profile ownership. The separate fixture in
`.github/workflows/remote-gateway.yml` starts the official standard serve listener
with Webapp disabled and checks its installation stamp against the release commit.
Renderer pin changes also check the previous official standard gateway and the
candidate native Webapp listener. The previous-gateway job reuses the published
base UI image for a two-tab PWA upgrade with preserved drafts. Real Athena image
builds run in GitHub Actions.

Commit and push meaningful changes, then open a PR on `origin`. Include the old
and new releases, retained exceptions, tested gateway version, repair summary,
checks and any operator configuration changes. A passing source preflight alone
is insufficient evidence for merging an update.

## Deployment boundary

Keep the existing standard serve/dashboard target, normally port 9119. The image
adapts its connection automatically; an enabled Webapp listener also works.
When deliberately changing the listener address, retain the prior origin in `HERMES_GATEWAY_IDENTITY_URL` to
preserve browser and account namespaces. See [gateway configuration](../wiki/Gateway-Configuration.md).

The moving-main scheduled updater and its automatic merge machinery have been
removed. Updates use the manual command and normal PR review. Existing GitHub
App credentials and repository variables are unnecessary for this path; no
repository settings are changed by this migration.

Merging to `main` builds `dev-latest`; a successful build automatically triggers
the existing Komodo update request. Coordinate required Hermes/Compose changes
before merging. A successful webhook is acceptance of the request, not proof of
completed deployment. See [releases and rollback](releases.md).

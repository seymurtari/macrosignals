# Verify the running MacroSignals web build

## On iPhone

1. Open the published HTTPS address in Safari and sign in. Use the address listed under Replit Publishing. Preview can run different code.
2. Reload once, tap the gear **Settings and backup**, then look under **Web build**. On a wide screen use **Settings & backup** in the sidebar.
3. Compare **Git commit** (all 40 characters), **App version** and **Built (UTC)** against the intended release and its build log. Long-press the commit to copy it.
4. Tap **Check live version**. This compares the server with the information the page loaded at sign-in or reload. A match alone does not establish that GitHub main is deployed. If it changed, reload and check again. If the app was open from the Home Screen, reopen it or reload the published URL in Safari.
5. For raw JSON, visit `/api/version` on the same site in the same signed-in Safari session. A Home Screen app may have a separate login. A 401 means sign in again. A missing panel or a 404 after sign-in can indicate an older release or the wrong address. The public `/healthz` only reports health.

## In Replit

In the project Shell, run these read-only checks to identify the intended checkout.

```sh
git status --short
git rev-parse HEAD
node -p "require('./package.json').version"
git merge-base --is-ancestor 503c91a931e8caf18da77ebae1f60a290af2ec50 HEAD && echo "Contains the CDS parser fix"
```

The first command should print nothing. The last needs Git history. A failure can also mean the checkout is shallow. Compare the output with the intended release in GitHub. On 28 December 2026 the recorded publication was `fd02b57a0514661a0cab40ff21ce2667c377e0ee`. Main was two commits ahead at `503c91a931e8caf18da77ebae1f60a290af2ec50`. A release containing this patch should have its own newer commit. Neither historical SHA is the expected identifier for the patched build.

Open the relevant release in Publishing. Find **Built mobile web interface.** in its build output. Compare the commit, version and time there with the signed-in published site. The shell, Preview and a local rebuild cannot establish what is live. A separate rebuild generates a different time even at the same commit. Restarting the same artifact preserves the time.

## How the fields work

The authenticated, read-only `GET /api/version` returns `{ok:true,result:{version,commit,source,builtAt}}`. Bootstrap includes the same object as `result.build` and retains `result.version`. Responses use the existing session and no-store headers. No API key, password, database URL or cookie is needed in a command.

- **version** comes from package.json, initially 0.1.1. The old fixed web label 0.2.0-web is retired. The settings schema version is independent.
- **builtAt** is the UTC ISO timestamp when the web build finished. It is independent of publication, server startup and data refresh times.
- **source** is `git` for a clean checkout or `snapshot` for matching inputs using the optional procedure below. A dirty checkout returns `dirty` with a null commit. Check staged, unstaged and untracked files. Keep downloaded patches outside the project.
- If Git or the build record is unavailable, **unknown** and a null commit prevent false matches. Missing or invalid records also have a null timestamp. Rebuild from a clean release. Never substitute the current branch tip for an unknown commit.

The build also creates a private `dist-web/source-info.json` record binding those
four fields to the source inputs. On server startup, the runtime checks the record
and current input files without using Git or contacting any provider. If source
files were changed after the build, or either record is missing or inconsistent,
the API reports an unknown commit and timestamp. This prevents an old frontend
build from labelling changed server code with its previous commit. The private
record is not available through the website and contains no credentials. It is
an integrity check within the trusted build process, not a signed attestation.

## When the build environment omits Git

The existing deployment build and start commands need no changes for a clean Git checkout. For a builder without Git history, run this in the clean, trusted Replit checkout of the intended release before the next authorized build.

```sh
node scripts/web-source.mjs
```

Set the complete single line it prints as the build-time environment variable `MACROSIGNALS_SOURCE` for that release. It contains the full Git commit and a SHA-256 digest of the web inputs. Regenerate it on every release. A variable set only at runtime has no effect. If the build environment cannot receive it, the commit remains unknown.

The builder checks package and lock files, TypeScript configuration, the touch icon and the core, data, scripts, src and web directories. It rejects a stale digest when any of these inputs differ. A local Git checkout takes precedence. The snapshot identifies identical web inputs and relies on a trusted person or build system to supply the commit. It is not a signed attestation. Different commits with identical inputs require an explicit comparison against the intended SHA.

Keep the existing `npm run build:web` and `npm run start:web` steps together. Ship
both generated records in the dist-web directory, the server, and the source
directories checked above from the same build. Never reuse dist-web after
changing source or edit either generated JSON record by hand.

[Replit publishing overview](https://docs.replit.com/features/publishing/overview) · [Publishing stages](https://docs.replit.com/features/publishing/after-you-publish)

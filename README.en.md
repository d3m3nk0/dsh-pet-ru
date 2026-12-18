# dsh-pet in Russian

Unofficial Russian localization for the **[dsh-pet](https://github.com/PC2005-cloud/dsh-pet)**
DeepSeek Harness plugin. It patches the installed package in place: the author's code and assets
stay untouched, only user-facing strings are translated.

MIT licensed, so forking and redistribution are allowed (see [LICENSE](LICENSE)).
Supported dsh-pet versions: **0.4.10 – 0.4.14**. Requires Node.js 18+.

Covered are the pet menu, tray, bubbles, chat panel, settings, toasts, notifications, logs and
the new notes panel from 0.4.14 (list, search, categories, archive, Markdown editor, delete
confirmation, empty states and relative dates). Functional lookup keys such as the Chinese
Beaufort wind names returned by the weather API and CSS font/asset names are kept verbatim on
purpose; they are data, not interface text.

## Install

```bash
git clone https://github.com/d3m3nk0/dsh-pet-ru
cd dsh-pet-ru
node tools/apply.mjs        # patch the installed plugin (backup is kept)
node tools/apply.mjs --ui-locale ru   # optional: switch the DSH UI to Russian
```

Then restart DSH or toggle the `dsh-pet` plugin in the plugin manager.

The script finds the package automatically in `~/.dsh/profiles/*/node_modules/dsh-pet`;
use `--plugin <dir>` to point it at a specific installation.

## After a dsh-pet update

The plugin updates itself and overwrites its files, so the translation disappears.
Just run `node tools/apply.mjs` again — it is idempotent and keeps backups in
`~/.dsh/dsh-pet-ru/backups/`. `node tools/apply.mjs --check` reports strings that a newer
version added; add them to [`catalog/strings.json`](catalog/strings.json).

The bundles are parsed with Acorn (vendored, MIT) rather than a hand-written scanner, so regex
literals, comments and nested template literals never hide real UI strings from `--check`.

## Commands

| Command | Purpose |
|---|---|
| `node tools/apply.mjs` | translate the installed plugin |
| `node tools/apply.mjs --check` | coverage report, exit 1 on untranslated strings |
| `node tools/apply.mjs --dry-run` | summary only, no writes |
| `node tools/apply.mjs --restore` | restore the latest backup |
| `node tools/apply.mjs --plugin <dir>` | patch a specific package directory |
| `node tools/apply.mjs --ui-locale ru` | switch the DSH interface language |

## Credits

* dsh-pet — © 2026 [PC2005-cloud](https://github.com/PC2005-cloud/dsh-pet), MIT.
* Russian translation and patcher — © 2026 d3m3nk0 and contributors, MIT.
* [Acorn](https://github.com/acornjs/acorn) parser — MIT, vendored at `tools/lib/vendor/acorn.mjs`.

Not affiliated with the dsh-pet author. If upstream ships official localization, this
repository can be archived.

Документация на русском: [README.md](README.md).

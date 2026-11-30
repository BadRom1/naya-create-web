# Contributing

Thank you for your interest. This tool writes to real hardware whose maker no longer exists, so the main rule is caution.

## Running the tests

Requirements: Node (version pinned in `mise.toml`). There is no dependency to install.

```sh
mise install
npm test
```

All tests must pass before a change is proposed. To try the interface, serve the repository with a static server (for example `python3 -m http.server 8000`) and open http://localhost:8000 in Chrome, Edge or Chromium; “Demo mode” works without a keyboard.

## The golden rule: never flash without a capture-backed test

No new write format may be sent to a real keyboard until a test reproduces, byte for byte, the frames NayaFlow sends for the same change, taken from an anonymised capture (`test/fixtures/*.json`). In practice:

1. capture NayaFlow making the change (`strace -f -tt -xx -s 65536`, see `docs/PROTOCOL.md`);
2. extract an anonymised fixture with `tools/extract-fixtures.mjs`;
3. write a test that replays the capture and checks the frames this tool would send;
4. allow the new frame in the command whitelist (`src/protocol/whitelist.js`) only once that test passes;
5. only then try it on a keyboard, after exporting a backup, and pin the frames of that first real write in a test.

Raw captures are never committed: they may contain identifiers (layer names, Bluetooth addresses, serial numbers). Only the anonymised JSON fixtures go into the repository.

## Conventions

- Plain JavaScript (native ES modules), no framework, no build step, no runtime dependency.
- Code, comments, test titles and tool messages are in English, except the capture/fixture names and their stored descriptions.
- Every user-facing text goes through the dictionaries in `src/i18n/` (`en.js` and `fr.js` must have the same keys; the tests check it).
- Keep the protocol documentation (`docs/PROTOCOL.md` and its French copy `docs/PROTOCOL.fr.md`) in sync with what the code does, and mark what is confirmed and what is still a hypothesis.

By contributing, you agree that your contributions are licensed under GPL-3.0-or-later.

# Shipping the Tally connector with the installer

TallyPrime is read and written through yoraito-core's `yoraito-tally-mcp` program. The installer ships it, so a
normal install connects with no environment variables and no `PATH` change.

## What the app does

- `package:yoraito:windows` stages the folder named by `YORAITO_TALLY_CONNECTOR_DIR` into
  `resources/tally-connector`. That folder must hold `yoraito-tally-mcp.exe` and everything it needs to run.
- When the packaged app starts it finds the program there and records its full path in
  `YORAITO_TALLY_BUNDLED_COMMAND`. The Tally client uses it when the connector command is empty or
  `yoraito-tally-mcp`, or is exactly that path. No approved-list entry is needed for it.
- Any other connector command still has to be a full path on `YORAITO_TALLY_ALLOWED_COMMANDS`.
- A development run, or a build made without the folder, has no bundled connector and falls back to
  `yoraito-tally-mcp` on the `PATH`.

## Building the installer with it

1. In yoraito-core, build `yoraito-tally-mcp` as a standalone program (for example a PyInstaller one-folder
   build of its `mcp` entry point). The result is a folder containing `yoraito-tally-mcp.exe`.
2. Set `YORAITO_TALLY_CONNECTOR_DIR` to that folder.
3. Set `YORAITO_REQUIRE_TALLY_CONNECTOR=1` for a release build. Without it a missing connector only prints a
   warning and the installer is built without one.

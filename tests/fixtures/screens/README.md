# Recorded terminal frames

Frames a provider really drew, used as input for the screen readers. Tests that
only use a hand-written simulator pass whenever the simulator and the reader
share the same guess; these frames are the check against the real layout.

Layout: `<provider>/<release>/<scenario>-<NN>.json`, for example
`claude/2.1.322/picker-03.json`. Each file holds the plain text, the cursor,
the step that produced the frame (`after`) and `expect`. Frames from a live run
also hold Rex's raw VT stream.

## Recording in the sandbox

```sh
npm run compat:claude                      # check the latest Claude Code
npm run compat:claude -- stable            # another channel, or a release number
npm run compat:claude -- 2.1.358 --record  # check it and keep its frames
```

This downloads that Claude Code release from npm and runs it in a temporary
home, in its own terminal, against a pretend API on this computer. There is no
account and no inference, and nothing of an installed Claude, Rex or a real chat
is read, so the frames hold only what `tests/helpers/claude-checks.cjs` typed.
Each check presses a control as the Rex profile does and compares what DeckShep
read with what Claude then did. A failed check prints the screen.

A daily workflow (`.github/workflows/claude-releases.yml`) checks the `latest`
and `stable` releases and fails when DeckShep no longer reads one. To repair it:

1. Run the command above for that release and read the printed screen.
2. Fix the reader. Accept only wording that still proves what the key does, such
   as "this session only".
3. Record the release and run `npm test`. Keep one release for each wording, and
   keep the older ones: people do not all update on the same day.

The sandbox does not cover Rex: its own copy of the screen with colours, which
the settings keys compare before each press, needs a live run. It also signs in
with an API key, so an account's own model list can differ.

## Recording in a live run

This needs the same explicit authorization as any test in `tests/live` (see
`tests/live/README.md`). It uses only the provider process that run starts in
its own private Rex session.

```sh
ASW_RECORD_FRAMES=1 ASW_LIVE=1 ASW_LIVE_REX=1 npm run test:live
```

Without `ASW_RECORD_FRAMES=1` nothing is written.

## Before committing a frame

1. Read it. Home and temp paths, the user and host name, addresses and long
   tokens are masked with `x` of the same length, so columns do not move. Mask
   anything else that is private the same way: never change a line's length.
2. For a live frame, fill in `expect` with what a person sees on that screen.
   The sandbox fills it in itself. The keys are the readers in
   `tests/helpers/claude-frames.cjs`, for example:
   - `"ready": true` for an empty prompt the idle keys may act on,
   - `"effortSlider": "high"` for the highlighted level of the open slider,
   - `"settings": { "effort": "…" }` for the idle screen,
   - `"interruptCue": true` when the working screen offers Escape,
   - `"question": "checkboxes"` for a question that takes several choices.
3. Run `npm test`. A reader that disagrees with `expect` fails by file name.

`src/agents/claude/tested-range.ts` lists releases tried in Rex itself. Sandbox
frames alone do not add a release to it.

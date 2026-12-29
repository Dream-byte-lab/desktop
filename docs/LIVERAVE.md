# liveRave: the DJ engine

liveRave is the autonomous DJ inside Linerave. Given a playlist, it decides
the order, plans each transition from measurements of the two tracks involved,
and performs the join on two decks, selecting only from the playlist supplied
by the listener.

This document describes how the engine is organised and verified. The
[README](../README.md#current-status) states the current performance
boundary; the detail behind it is under
[What is not yet demonstrated](#what-is-not-yet-demonstrated) below.

## How a set is performed

**Analysis** (`src/features/mixer/engine/analyseTrack.ts` and neighbours)
measures each track on the device: tempo and beat grid, phrase structure, key,
energy contour and vocal presence. Analysis runs ahead of playback so the
engine is never deciding blind at the moment of a join, and results are cached
per track.

**Selection and judgement** (`brain.ts`, `selection.ts`, `curatedSet.ts`,
`decisionProfile.ts`, `personality.ts`) choose what plays next and what kind of
join it deserves. Personalities and sliders resolve into a single decision
profile — blend lengths, evidence thresholds, repetition pricing — so the rest
of the engine spends one resolved set of preferences rather than reading
settings directly. At neutral settings the autonomous mode resolves to the
standard profile unchanged.

**Execution** (`twoDeckMixer.ts`, `deck.ts`) performs a transition recipe on
the two decks: crossfading, EQ and bass swaps, loops, jog moves, scratches and
effects, scheduled on the audio clock. The executor reports the outcome of
every recipe — what was requested, what was effective, and, when a recipe was
refused and a plain cut sounded instead, why.

**Session accounting** (`djSession.ts`, `joinHistory.ts`) owns the running set:
lead-in timing, blend landing, pause and resume, and the record of each join.
The record distinguishes the authored transition from what actually sounded,
so a fallback cut is never counted as a performed blend.

**Party mode** (`electron/liverave/`) is separate from autonomous selection.
Guests on the local network join by QR code and request songs; the host
accepts or declines. The party server makes no musical decisions: it serves
the guest page, relays requests and reactions, and publishes the state the
renderer gives it. [PRIVACY.md](PRIVACY.md) describes what guests can see
and send.

## Timing model

Two clocks run at once. Track time advances at the deck's playback rate, which
changes when a track is stretched to match tempo; the audio clock advances in
real time and freezes when the audio context is suspended. Transition lead-in
is converted between the two through the deck's rate segments, so a stretched
deck starts its blend at the intended musical position rather than early or
late. Blend landing re-checks the audio clock instead of trusting a wall-clock
timer, so pausing mid-blend holds the join until playback resumes.

## What is verified

The engine is covered by unit and integration tests alongside the code in
`src/features/mixer/engine/`. In particular, tests verify that:

- a refused recipe produces a fallback cut whose outcome, reason and
  accounting are recorded as a cut, not as the authored blend;
- pausing mid-blend does not land the join while the audio clock is frozen,
  and resuming lands it on the incoming deck;
- lead-in conversion between track time and audio-clock time is correct at
  stretched rates in both directions and across rate segments;
- selection stays within the supplied playlist, and manual actions override
  autonomous decisions.

Run them with `pnpm test`, or the full gate with `pnpm check`.

## What is not yet demonstrated

The following remain outstanding until they are measured in the running
application:

- **Audible end-to-end mixing.** Both decks sounding through a complete
  autonomous transition, recorded at the audio output with requested versus
  actual recipe, timing against the beat grid, levels, clipping and any
  unintended silence.
- **Pause and resume against a real suspended audio context**, including deck
  automation scheduled across the suspend boundary.
- **Metrical ambiguity.** Tempo analysis can read eighth-note subdivisions as
  double tempo on some material. This is a known failure class under work.
- **Gain management in performance.** Level matching is implemented and
  unit-tested; its behaviour across a full set at the output is part of the
  audible demonstration above.

## Roadmap

1. Instrument the audio output and demonstrate complete autonomous transitions
   end to end, with the measurements listed above.
2. Harden tempo analysis against metrical ambiguity, with regression material
   for subdivision-heavy tracks.
3. Continue refining transition planning and gain management against the
   measured output, rather than against internal state alone.

## Related documents

- [Storage](STORAGE.md) — where analysis caches and other data live.
- [Privacy](PRIVACY.md) — what leaves the device. Analysis is on-device.
- [FAQ](FAQ.md) — playback problems and their checks.

# Linerave

Linerave is a desktop music player with a DJ in it. It is a fork of
[Liner](https://github.com/tryliner/desktop), and the part this fork adds is
**liveRave**: an autonomous DJ engine that performs a playlist you supply —
choosing the order, planning each transition from measurements of the two
tracks, and playing the joins on two decks.

With the DJ switched off, Linerave is the upstream player. With it on, the
music comes exclusively from your playlist: liveRave selects only from what
you supplied, and a join it cannot make well from that material is reported
as such in its activity record.

> Accounts, library and synchronized lyrics come from the official Liner
> service, the same service the upstream app uses. This fork changes the
> client; the service is upstream's.

## What liveRave does

liveRave analyses each track on your device — tempo and beat grid, phrase
structure, key, energy contour, vocals — and uses those measurements to decide
what plays next and how the join is performed. Each transition is a recipe
chosen for that pair of songs from a wider vocabulary: beatmatched,
phrase-aligned blends with EQ and bass swaps, loops, jog moves, scratches and
effects, selected on the evidence for the pair.

Six personalities (Club, Battle, House, Open Format, Experimental, Radio) plus
a personality-free autonomous mode change how the engine judges — how long
blends run, how much evidence a theatrical move needs, how repetition is
priced. Eight sliders bend those judgements further. At neutral settings the
autonomous mode is the plain engine, unchanged.

The performance surface is modelled on a two-deck DJ controller: decks, jog
wheels, channel strips, crossfader, hot-cue pads, and an activity strip that
says what the DJ just did and why. A simpler view sits on top of the same
decks for smaller screens. Manual controls stay live alongside the autonomous
DJ, and a manual action always stands.

Around that, the fork adds a Home and For You feed built from your own
listening history and taste profile, Daily Mixes assembled on your device,
your own genre labels for your playlists (respected by the DJ's choices), and
a party mode where guests on your local network join by QR code and request
songs for the host to accept or decline.

## Current status

Linerave is a personal fork, maintained for its author's own devices. Release
installers are built for Windows (ARM64 and x64) and Linux (AppImage) and
published to a private channel. The source builds for macOS; no macOS build
is published, and that route is untested by the maintainer.

The DJ engine is implemented and covered by an extensive test suite.
[docs/LIVERAVE.md](docs/LIVERAVE.md) records what those tests verify.

What is **not** yet demonstrated is the thing that matters most: actual
audible end-to-end mixing in the running app, measured at the audio output —
both decks sounding, transitions landing on the beat, levels and gain
behaving, no unintended silence. Until that instrumentation exists and
passes, the DJ system should be described as implemented and test-verified,
not as proven in performance. This is the authoritative statement of that
boundary; other documents link here or to the detail in
[docs/LIVERAVE.md](docs/LIVERAVE.md#what-is-not-yet-demonstrated).

## Preview

The fork's own surfaces: the DJ stage, a personal Home and For You, the
capsule player, and party mode.

![DJ stage](docs/preview/01-dj-stage-pro.png)

![DJ simple view](docs/preview/02-dj-simple.png)

![Home](docs/preview/03-home.png)

![For You](docs/preview/04-for-you.png)

![Capsule player](docs/preview/05-player.png)

![Party mode](docs/preview/06-party-panel.png)

![Library](docs/preview/07-library.png)

## Getting started

You need Node.js 22 or newer and pnpm 10 or newer, on Windows, macOS or Linux.

```bash
git clone https://github.com/Dream-byte-lab/desktop.git
cd desktop
pnpm install
pnpm dev
```

`pnpm dev` starts the Electron app with Vite hot reload.

### Configuration

Copy `.env.example` to `.env.local` to change configuration. The variables are
`VITE_API_URL` (the Liner API address; production default
`https://api.tryliner.fun`, local development default `http://localhost:1337`)
and `VITE_SHARE_BASE_URL` (the base for share links). The
[licence](LICENSE) restricts running builds to the official Liner services,
so these exist for development against an official or local instance.

## Usage

Sign in with a Liner account, queue a playlist, and switch DJ mode on with
the DJ button in the player bar. The current queue becomes the set:
liveRave analyses its tracks and performs it, and while DJ mode stays on, a
set that ends on its own resumes on the current queue. Watch the activity
strip for what it chose and why, change personality or sliders to bend its
judgement, or take over manually at any point — a manual action always
stands. The simple view offers the same decks in a smaller layout.

For a party, open the party panel and show guests the QR code. Guests join
from phones on the same local network, see what is playing and queued, and
send requests and reactions; you accept or decline each request. Stopping
the party closes guest access. [docs/FAQ.md](docs/FAQ.md) covers playback
problems, and [docs/PRIVACY.md](docs/PRIVACY.md) describes exactly what
party guests can see and send.

## Testing

```bash
pnpm test     # Vitest suite
pnpm check    # lint, format check, API contract, build, tests — what CI runs
```

On Node 25 or newer, some tests need Node's own `localStorage` turned off:
`NODE_OPTIONS=--no-experimental-webstorage pnpm test`.

## Building

```bash
pnpm electron:build:win     # Windows installer
pnpm electron:build:linux   # Linux AppImage and .deb
pnpm electron:build:mac     # macOS .dmg and .zip (Intel and Apple Silicon)
```

Packages land in `release/`.

## Architecture and stack

Linerave is an Electron app: a React 19 and TypeScript renderer built with
Vite and Tailwind CSS, Zustand for state, and a Node main process for
windows, IPC, updates and local services. Vitest runs the tests, oxlint
lints, and Prettier formats. The renderer follows
[Feature-Sliced Design](https://feature-sliced.design): imports point down
the layers (`app` → `widgets` → `features` → `entities` → `shared`). The
fork's additions live mainly in `src/features/mixer/` and
`electron/liverave/`.

```text
electron/
  main.ts          Main process: windows, IPC, updates, deep links
  preload.ts       Context bridge between renderer and main process
  liverave/        Party server and guest page
  local-tracks/    Imported audio files and their protocol
  youtube/         YouTube playback fallback helpers
src/
  app/             App shell, routes, providers, global styles
  widgets/         Sidebar, header, player bar, fullscreen player, modals
  features/        Player, lyrics, library, search, settings, mixer, …
    mixer/
      engine/      Analysis, DJ brain, two-deck executor, session
      store/       DJ state
      ui/          Stage and simple views
  entities/        Track, playlist, artist, user
  shared/          API client, storage, UI kit, contracts, utilities
  languages/       Translations
packages/          YouTube Music and SoundCloud clients
docs/              Product and engineering documentation
```

The DJ engine is split so judgement and execution stay separate: analysis
measures tracks, the brain decides order and transition recipes, the executor
performs a recipe on the two decks and reports what actually happened, and
the session keeps the accounting — including when a recipe was refused and a
plain cut sounded instead. [docs/LIVERAVE.md](docs/LIVERAVE.md) describes
this in more detail.

## Documentation

- [liveRave](docs/LIVERAVE.md) — how the DJ engine is organised and verified.
- [Storage](docs/STORAGE.md) — where data lives on your device and what
  "Clear cache" removes.
- [Privacy](docs/PRIVACY.md) — everything the app sends off your device, and
  what party guests can see.
- [Compliance](docs/COMPLIANCE.md) — the compliance checklist, including
  what is still open.
- [Translations](docs/I18N.md) — adding strings, plurals and languages.
- [FAQ](docs/FAQ.md) — answers to the most common problems.
- [Contributing](CONTRIBUTING.md) — how changes are made, here and upstream.
- [Security](SECURITY.md) — reporting a vulnerability.

## Roadmap

The near-term work is verification before refinement: instrument the audio
output and demonstrate complete autonomous transitions end to end, harden
tempo analysis against metrical ambiguity, then refine transition planning
and gain management against the measured output.
[docs/LIVERAVE.md](docs/LIVERAVE.md#roadmap) holds the detailed list.

## Known limitations

Beyond the outstanding audible demonstration described under
[Current status](#current-status):

- Tempo analysis can still be fooled by metrically ambiguous material —
  subdivisions read as double tempo are a known failure class under work.
- Playback depends on the Liner service and on YouTube Music availability
  from your device and network. If YouTube is blocked or throttled where you
  are, tracks will not play; the [FAQ](docs/FAQ.md) covers the checks.
- Support is limited to the repository's issue tracker.

## Security

Linerave is maintained independently of upstream Liner, including for
security: updates come only from this fork's own release channel, and
vulnerabilities are reported to this fork through the private route in
[SECURITY.md](SECURITY.md), which is the authoritative description.

## Contributing

Bug reports and discussion about Linerave belong in this repository's issues.
Code contributions are not solicited; pull requests are read, but may be
declined with thanks. [CONTRIBUTING.md](CONTRIBUTING.md) explains the
conventions, including how changes intended for upstream Liner are made.

## Acknowledgements

- [Liner](https://github.com/tryliner/desktop) — the upstream project this
  fork is built on.
- [`@braccato/core`](https://github.com/better-lyrics/braccato) and
  `@braccato/parsers` — synchronized lyrics components and format parsers.
- [Kawarp](https://github.com/better-lyrics/kawarp) — the WebGL background
  shader the fullscreen background is based on.
- [Solar Icons](https://solar-icons.com) and
  [MingCute Icons](https://www.mingcute.com) — icon collections.

## Ownership and licence

Upstream Liner's contributors retain copyright in the upstream work this
fork is built on. The whole is distributed under the **Liner Source-Available &
Non-Commercial Contribution License**. In short: personal non-commercial
use, local builds and upstream contributions are allowed; commercial
distribution, public competing forks, extracting core algorithms for
third-party products, and running any build against servers other than the
official Liner services are prohibited. See [LICENSE](LICENSE) for the full
terms.

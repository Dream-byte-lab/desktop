# FAQ and known issues

Answers to the questions that come up most. If yours isn't here, open an
[issue](https://github.com/Dream-byte-lab/desktop/issues) in this repository.
Reports about Linerave belong here, not with upstream Liner.

## Tracks don't play ("Track unavailable", "track failed")

Linerave plays music from your device straight from YouTube Music, so it stops
working when YouTube is blocked or throttled on your network or in your
region.

1. Open <https://music.youtube.com> in a normal browser on the same computer
   and network and play a song there.
2. If that doesn't work either, the problem is your connection: turn on a VPN,
   or sign in to your YouTube account in **Settings → YouTube**, and try again.
3. If YouTube Music works in the browser but Linerave doesn't on the latest
   version, open a bug report with your Linerave version and the error.

## The DJ is on but transitions sound like plain cuts

A transition recipe can be refused — for example when the measured evidence
for the two tracks does not support the planned join — and the engine falls
back to a plain cut rather than forcing a bad blend. The activity strip and
the join history record what actually sounded, including the fallback reason.
Frequent fallbacks usually mean the playlist's tracks have weak or ambiguous
analysis; see [LIVERAVE.md](LIVERAVE.md) for what is verified and what is
still being hardened.

## Playlist import fails

Imports read the playlist from the source (Spotify, Apple Music, Deezer,
SoundCloud, YouTube) and match every track on YouTube Music from your device.
Make sure both the source site and <https://music.youtube.com> open in your
browser, use a VPN if they don't, and check that the playlist is public.

## Is there a macOS build?

No published one. The source builds on macOS (`pnpm electron:build:mac`, see
the [README](../README.md)), but that route is untested by the maintainer and
no macOS installer is released. Published builds are Windows and Linux.

**Settings → About** shows the version of the running app. If it still
shows an older version after an update, quit Linerave fully and reopen it —
an older copy left running can come back to the front instead.

## I can't register ("429")

Registration is limited to one account per IP address, so a 429 means an
account was already created from your network. Sign in with that account.

## Where does Linerave keep my data, and what does it send?

See [STORAGE.md](STORAGE.md) and [PRIVACY.md](PRIVACY.md).

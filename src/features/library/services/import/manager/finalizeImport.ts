import { api, ApiError } from "@/shared/api";
import type { Track } from "@/shared/contracts";

const FALLBACK_CONCURRENCY = 4;

export interface FinalizedPlaylist {
  playlistId: string;
  saved: number;
  /** Tracks the playlist limit turned away (the bulk add reports them as a count). */
  overLimit: number;
  /** Tracks that could not be saved, named — a save failure is never silent and never fatal to the rest. */
  failedTracks: Track[];
}

function uniqueTracks(tracks: Track[]): Track[] {
  return [
    ...new Map(
      tracks
        .filter((track) => Boolean(track?.id))
        .map((track) => [track.id, track] as const),
    ).values(),
  ];
}

async function addOneByOne(
  playlistId: string,
  tracks: Track[],
): Promise<{ saved: number; failedTracks: Track[] }> {
  let saved = 0;
  const failedTracks: Track[] = [];
  let cursor = 0;
  const worker = async () => {
    while (cursor < tracks.length) {
      const track = tracks[cursor++];
      try {
        const result = await api.addPlaylistTrack(playlistId, track.id);
        if (result.rejected > 0 || result.overLimit > 0) {
          failedTracks.push(track);
        } else {
          saved += 1;
        }
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) {
          saved += 1;
        } else {
          failedTracks.push(track);
        }
      }
    }
  };
  await Promise.all(
    Array.from(
      { length: Math.min(FALLBACK_CONCURRENCY, tracks.length) },
      worker,
    ),
  );
  return { saved, failedTracks };
}

async function addTracks(
  playlistId: string,
  tracks: Track[],
): Promise<{ saved: number; failedTracks: Track[]; overLimit: number }> {
  try {
    const result = await api.addPlaylistTracks(
      playlistId,
      tracks.map((track) => track.id),
    );
    const landed = result.added + result.duplicates;
    if (result.overLimit > 0)
      return { saved: landed, failedTracks: [], overLimit: result.overLimit };
    if (landed >= tracks.length)
      return { saved: landed, failedTracks: [], overLimit: 0 };
    // The batch claims a partial save but cannot say which tracks
    // landed; settle it per track instead of guessing or failing.
    return { ...(await addOneByOne(playlistId, tracks)), overLimit: 0 };
  } catch {
    // Any batch failure degrades to per-track saving: one bad song
    // (or one bad batch) must never orphan the whole playlist.
    return { ...(await addOneByOne(playlistId, tracks)), overLimit: 0 };
  }
}

export async function finalizeImportedPlaylist(
  title: string,
  description: string | undefined,
  tracks: Track[],
): Promise<FinalizedPlaylist> {
  const playlist = await api.createPlaylist({
    title: title.trim().slice(0, 200) || "Imported playlist",
    ...(description?.trim()
      ? { description: description.trim().slice(0, 2000) }
      : {}),
  });
  const unique = uniqueTracks(tracks);
  const { saved, failedTracks, overLimit } =
    unique.length > 0
      ? await addTracks(playlist.id, unique)
      : { saved: 0, failedTracks: [] as Track[], overLimit: 0 };
  return { playlistId: playlist.id, saved, failedTracks, overLimit };
}

import type { Track, TrackArtist } from "@/shared/types";
import type {
  LyricsCandidate,
  LyricsSyncLevel,
} from "@/shared/contracts/lyrics";

export interface LyricsProviderOption {
  provider: string;
  syncLevel: LyricsSyncLevel;
  quality: number;
  candidate: LyricsCandidate;
}

export interface CachedTrackRecord {
  id: string;
  title: string;
  artists: string;
  artistId?: string;
  artistList?: TrackArtist[];
  albumTitle?: string;
  albumId?: string;
  coverUrl?: string;
  durationMs: number;
  savedAt: number;
}

export interface CachedAudioRecord {
  trackId: string;
  blob: Blob;
  mimeType: string;
  byteSize: number;
  savedAt: number;
  lastPlayedAt?: number;
}

export type CachedAudioEntry = Pick<
  CachedAudioRecord,
  "trackId" | "byteSize" | "savedAt" | "lastPlayedAt"
>;

export interface CachedLyricsRecord {
  trackId: string;
  syncLevel: LyricsSyncLevel;
  quality: number;
  activeProvider: string;
  availableProviders: LyricsProviderOption[];
  rawLyrics: string;
  rawFormat: string;
  candidate: LyricsCandidate;
  providers?: Record<string, LyricsCandidate>;
  etag?: string;
  lastCheckedAt: number;
  updatedAt: number;
  userLocked?: boolean;
  stale?: boolean;
  // The user's explicit source pick and wrong-source mark for this
  // track, as normalized provider keys — device-local, never sent
  // anywhere (see lyricsLibrary)
  userProvider?: string;
  wrongProvider?: { provider: string; markedAt: number };
}

export interface CachedArtistRecord {
  id: string;
  data: any;
  savedAt: number;
  lastCheckedAt: number;
}

/**
 * A persisted track analysis. The record is keyed by track id and
 * trusted only when BOTH the audio fingerprint and the analysis
 * version match what the caller computed for the audio it actually
 * decoded — the fingerprint discipline lives in the analysis cache
 * module, which is this store's only reader/writer.
 */
export interface CachedAnalysisRecord {
  trackId: string;
  audioHash: string;
  analysisVersion: number;
  /** "fast" | "deep" — the depth the stored analysis was computed at. */
  depth: string;
  analysis: unknown;
  savedAt: number;
}

/**
 * The persisted join history: ONE record holding the session
 * memory's whole log — the joins actually performed, oldest first —
 * so anti-repetition survives restarts. The payload stays `unknown`
 * here, as with analyses: the shape and its validation live in the
 * engine's joinHistory module, this store's only reader/writer.
 */
export interface CachedJoinLogRecord {
  id: string;
  joins: unknown;
  savedAt: number;
}

/**
 * One on-device play event (the hybrid listening record): a play as
 * THIS device observed it, written at the same moment the server
 * playback-event report fires. The statistics surface treats this
 * log as authoritative from its first event on; the server history
 * is the record before it. The snapshot is the client Track shape,
 * stored verbatim so rows and aggregates need no conversion.
 * Records are append-only; the log's discipline (count-once merge,
 * counting rule) lives in the space feature, this store's
 * reader/writer.
 */
export interface CachedPlayEventRecord {
  id: string;
  trackId: string;
  track: Track;
  playedDurationMs: number;
  completionRate: number;
  completed: boolean;
  skipped: boolean;
  loopCount: number;
  hasSeekBackward: boolean;
  contextType?: string;
  contextId?: string;
  /** The playback session the play belonged to (server dedupe key). */
  playbackSessionId: string;
  /** When the play ended on this device, epoch milliseconds. */
  listenedAtMs: number;
}

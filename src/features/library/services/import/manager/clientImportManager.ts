import type {
  ImportPartialInfo,
  ImportResult,
  ImportReview,
  ImportSource,
  Track,
} from "@/shared/contracts";
import { videoThumbnailCover } from "@/shared/youtube";
import {
  parseImportSource,
  type ClientImportedPlaylist,
  type ClientImportedTrack,
} from "../index";
import { findCatalogMatch } from "@/shared/media/matching";
import { logger } from "@/shared/utils/logger";

const SEARCH_CONCURRENCY = 4;
const PROGRESS_THROTTLE_MS = 120;

export type ImportPhase = "loading_source" | "matching" | "saving";

export interface ImportProgress {
  phase: ImportPhase;
  title?: string;
  description?: string;
  result: ImportResult;
}

/**
 * A track that neither matched nor reached review: it failed, and
 * the import must say WHICH song and WHY — never just count it.
 */
export interface FailedImportTrack {
  sourceTrack: ClientImportedTrack;
  reason: string;
}

export interface ClientImportOutcome {
  source: ImportSource;
  title: string;
  description?: string;
  approvedTracks: Track[];
  reviewItems: ImportReview[];
  /** Every song that failed to match, named — the import still completes. */
  failedTracks: FailedImportTrack[];
  result: ImportResult;
  /** Set when the source provably holds more tracks than landed. */
  partial?: ImportPartialInfo;
}

export interface RunImportOptions {
  signal?: AbortSignal;
  onProgress?: (progress: ImportProgress) => void;
}

function newId(): string {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

function canonicalTrack(
  source: ImportSource,
  track: ClientImportedTrack,
): Track {
  const id =
    source === "soundcloud" && !track.sourceId.startsWith("sc:")
      ? `sc:${track.sourceId}`
      : track.sourceId;
  return {
    id,
    title: track.title,
    artists: track.artists.map((name, index) => ({
      id: track.artistIds?.[index] ?? null,
      name,
    })),
    ...(track.album
      ? {
          album: {
            id: track.albumId || `sc_rel_${track.sourceId}`,
            title: track.album,
          },
        }
      : {}),
    durationMs: track.durationMs ?? 0,
    ...(track.coverUrl
      ? { cover: { url: track.coverUrl, width: 480, height: 360 } }
      : source === "soundcloud"
        ? {}
        : { cover: videoThumbnailCover(track.sourceId) }),
  };
}

async function mapConcurrent<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await fn(items[index], index);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  return results;
}

function reviewItem(
  sourceTrack: ClientImportedTrack,
  position: number,
  outcome: Awaited<ReturnType<typeof findCatalogMatch>>,
): ImportReview | null {
  if (outcome.status !== "pending" || !outcome.proposedTrack) return null;
  return {
    id: newId(),
    sourceTrack,
    proposedTrack: outcome.proposedTrack,
    ...(outcome.score !== undefined ? { score: outcome.score } : {}),
    reason: outcome.reason,
    status: "pending",
    position,
    createdAt: new Date().toISOString(),
  };
}

async function matchPlaylist(
  playlist: ClientImportedPlaylist,
  options: RunImportOptions,
): Promise<ClientImportOutcome> {
  const total = playlist.tracks.length;
  const result: ImportResult = { total, imported: 0, skipped: 0 };
  const header = { title: playlist.title, description: playlist.description };
  let lastEmit = 0;
  const emit = (force = false) => {
    const now = Date.now();
    if (!force && now - lastEmit < PROGRESS_THROTTLE_MS) return;
    lastEmit = now;
    options.onProgress?.({
      phase: "matching",
      ...header,
      result: { ...result },
    });
  };

  const outcomes = await mapConcurrent(
    playlist.tracks,
    SEARCH_CONCURRENCY,
    async (track) => {
      const outcome = await findCatalogMatch(track, options.signal).catch(
        (error: unknown) => {
          if (options.signal?.aborted) throw error;
          logger.warn("import", "catalog lookup failed", {
            title: track.title,
            artists: track.artists,
            error,
          });
          return {
            status: "pending" as const,
            reason: "catalog_lookup_failed" as const,
          };
        },
      );
      if (outcome.status === "approved") result.imported += 1;
      else result.skipped += 1;
      emit(result.imported + result.skipped === total);
      return outcome;
    },
  );

  const approvedTracks = outcomes.flatMap((outcome) =>
    outcome.status === "approved" ? [outcome.track] : [],
  );
  const reviewItems = outcomes
    .map((outcome, index) => reviewItem(playlist.tracks[index], index, outcome))
    .filter((item): item is ImportReview => Boolean(item));
  const reviewedIndexes = new Set(reviewItems.map((item) => item.position));
  const failedTracks = outcomes.flatMap((outcome, index) => {
    if (outcome.status === "approved" || reviewedIndexes.has(index)) {
      return [];
    }
    return [
      {
        sourceTrack: playlist.tracks[index],
        reason: outcome.status === "pending" ? outcome.reason : "unknown",
      },
    ];
  });
  return {
    source: playlist.source,
    ...header,
    approvedTracks,
    reviewItems,
    failedTracks,
    result,
  };
}

export async function runClientImport(
  url: string,
  options: RunImportOptions = {},
): Promise<ClientImportOutcome> {
  options.onProgress?.({
    phase: "loading_source",
    result: { total: 0, imported: 0, skipped: 0 },
  });
  const playlist = await parseImportSource(url, options.signal);
  return importParsedPlaylist(playlist, options);
}

/**
 * Imports a playlist that is already in hand — from a Spotify
 * data-export file, say — through the exact same matching,
 * review and failure-keeping as a link import.
 */
export async function runClientImportFromPlaylist(
  playlist: ClientImportedPlaylist,
  options: RunImportOptions = {},
): Promise<ClientImportOutcome> {
  return importParsedPlaylist(playlist, options);
}

/**
 * A source that knows it landed fewer tracks than it holds (a failed
 * page, an early end, records that never resolved) says so on the
 * playlist; the outcome must carry that truth: unresolved records
 * become named failures bound for "Could not import", and `total`
 * stays what the source expected — it is never quietly re-based to
 * the landed subset.
 */
function applyPartialAccounting(
  playlist: ClientImportedPlaylist,
  outcome: ClientImportOutcome,
): ClientImportOutcome {
  const unresolved = playlist.unresolvedTracks ?? [];
  if (!playlist.partial && unresolved.length === 0) return outcome;
  const failedTracks = [
    ...outcome.failedTracks,
    ...unresolved.map((sourceTrack) => ({
      sourceTrack,
      reason: "unresolved_track",
    })),
  ];
  const expectedTotal = playlist.partial?.expectedTotal;
  const total = Math.max(outcome.result.total, expectedTotal ?? 0);
  const result =
    total === outcome.result.total
      ? outcome.result
      : {
          total,
          imported: outcome.result.imported,
          skipped: Math.max(0, total - outcome.result.imported),
        };
  return {
    ...outcome,
    failedTracks,
    result,
    ...(playlist.partial ? { partial: playlist.partial } : {}),
  };
}

async function importParsedPlaylist(
  playlist: ClientImportedPlaylist,
  options: RunImportOptions,
): Promise<ClientImportOutcome> {
  if (playlist.tracks.length === 0) {
    throw new Error(
      "No tracks found in the imported playlist. Make sure the playlist is public and contains available tracks.",
    );
  }
  if (playlist.canonicalTrackIds) {
    const total = playlist.tracks.length;
    return applyPartialAccounting(playlist, {
      source: playlist.source,
      title: playlist.title,
      description: playlist.description,
      approvedTracks: playlist.tracks.map((track) =>
        canonicalTrack(playlist.source, track),
      ),
      reviewItems: [],
      failedTracks: [],
      result: { total, imported: total, skipped: 0 },
    });
  }
  options.onProgress?.({
    phase: "matching",
    title: playlist.title,
    description: playlist.description,
    result: { total: playlist.tracks.length, imported: 0, skipped: 0 },
  });
  return applyPartialAccounting(
    playlist,
    await matchPlaylist(playlist, options),
  );
}

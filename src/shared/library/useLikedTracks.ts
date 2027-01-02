import { useCallback, useEffect, useSyncExternalStore } from "react";
import { queryOptions } from "@tanstack/react-query";
import { api, toClientTrack, toContractTrack } from "@/shared/api";
import {
  getAuthSession,
  subscribeAuthSession,
} from "@/shared/api/auth-session";
import { queryClient } from "@/shared/cache/queryClient";
import {
  LIBRARY_QUERY_ROOT,
  onLibraryChanged,
  refreshLibrary,
} from "@/shared/cache/libraryCache";
import {
  readScreenCache,
  subscribeScreenCache,
  writeScreenCache,
} from "@/shared/cache/screenCache";
import { usePlayerStore } from "@/shared/playback/store/playerStore";
import type { Track } from "@/shared/types";

type LikedData = { tracks: Track[]; total: number };
type LikedFetch = LikedData & { startSeq: number };
type LikedView = { data: LikedData; isLoading: boolean; error: boolean };

const EMPTY: LikedData = { tracks: [], total: 0 };

export const likedTrackKeys = {
  all: [LIBRARY_QUERY_ROOT, "likes"] as const,
  list: (owner: string) => [LIBRARY_QUERY_ROOT, "likes", owner] as const,
};

const listeners = new Set<() => void>();
let view: LikedView = { data: EMPTY, isLoading: true, error: false };
let appliedFetch: LikedFetch | undefined;

/**
 * Stable account identity for liked-tracks work. AuthTokens.user is a
 * PublicUser whose `id` survives token refresh (a refresh mints new
 * access/refresh tokens for the same user), so `user.id` — never a
 * token — is the account key.
 */
export function currentLikedAccountKey(): string | null {
  return getAuthSession()?.user?.id ?? null;
}

/**
 * Optimistic overrides carry ordering/settlement bookkeeping so a load
 * can tell apart three very different entries that used to share one
 * bare boolean:
 * - `seq`: monotonic sequence of the most recent intent for the track.
 * - `pending`: how many mutations for the track are still in flight.
 * - `accountKey`: the account the intent belongs to.
 */
type OptimisticEntry = {
  liked: boolean;
  seq: number;
  pending: number;
  accountKey: string | null;
};
const optimisticOverrides = new Map<string, OptimisticEntry>();
let overrideSeq = 0;

export interface OptimisticHandle {
  seq: number;
  accountKey: string | null;
  /** Settle this operation as failed (see beginOptimistic). */
  settleFailed: () => void;
  /** Settle this operation as succeeded: it stops counting as pending. */
  settleSucceeded: () => void;
}

const desiredLikes = new Map<
  string,
  { liked: boolean; accountKey: string | null }
>();
const syncingLikes = new Map<string, string | null>();
const likeWaiters = new Map<
  string,
  Array<{
    resolve: () => void;
    reject: (error: unknown) => void;
    accountKey: string | null;
  }>
>();

function sessionOwner(): string | null {
  const session = getAuthSession();
  if (!session?.accessToken) return null;
  return session.user?.id ?? "";
}

function likedQuery(owner: string) {
  return queryOptions({
    queryKey: likedTrackKeys.list(owner),
    queryFn: async (): Promise<LikedFetch> => {
      // Overrides settled at or before this sequence were already
      // decided when the fetch started, so the fetched page may speak
      // for them. Anything newer — or still pending — must survive.
      const startSeq = overrideSeq;
      const tracks: Track[] = [];
      let cursor: string | undefined;
      do {
        const page = await api.listLikedTracks(100, cursor);
        tracks.push(
          ...page.items.map(({ track, likedAt }) => ({
            ...toClientTrack(track),
            addedAt: likedAt,
          })),
        );
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      return { tracks, total: tracks.length, startSeq };
    },
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  });
}

function currentState() {
  const owner = sessionOwner();
  if (owner === null) return null;
  return queryClient.getQueryState<LikedFetch>(likedTrackKeys.list(owner));
}

const savedLikesKey = (owner: string) => `library:likes:${owner}`;

function savedLikes(): LikedData | undefined {
  const owner = sessionOwner();
  return owner
    ? readScreenCache<LikedData>(savedLikesKey(owner))?.data
    : undefined;
}

function knownLikes(): LikedData | undefined {
  const data = currentState()?.data;
  return data ? { tracks: data.tracks, total: data.total } : savedLikes();
}

function buildView(): LikedView {
  const owner = sessionOwner();
  const state = currentState();
  const known = knownLikes();
  const base = known ?? EMPTY;
  const isLoading =
    owner !== null &&
    !known &&
    (!state || state.status === "pending" || state.fetchStatus === "fetching");
  const error = owner !== null && state?.status === "error";
  if (optimisticOverrides.size === 0) return { data: base, isLoading, error };

  let tracks = base.tracks.filter(
    (t) => optimisticOverrides.get(t.id)?.liked !== false,
  );
  for (const [id, entry] of optimisticOverrides) {
    if (entry.liked && !tracks.some((t) => t.id === id)) {
      tracks = [
        {
          id,
          title: "",
          artists: "",
          artistId: undefined,
          coverUrl: "",
          durationMs: 0,
          playCount: 0,
        } as Track,
        ...tracks,
      ];
    }
  }
  return { data: { tracks, total: tracks.length }, isLoading, error };
}

function emit() {
  view = buildView();
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function snapshot() {
  return view;
}

const SERVER_SNAPSHOT: LikedView = {
  data: EMPTY,
  isLoading: true,
  error: false,
};

const ignore = () => undefined;

function load(): Promise<void> {
  const owner = sessionOwner();
  if (owner === null) {
    emit();
    return Promise.resolve();
  }
  return queryClient.fetchQuery(likedQuery(owner)).then(ignore, ignore);
}

async function doReload(): Promise<void> {
  const owner = sessionOwner();
  if (owner === null) {
    emit();
    return;
  }
  const running = queryClient
    .getQueryCache()
    .find({ queryKey: likedTrackKeys.list(owner), exact: true });
  if (running?.state.fetchStatus === "fetching") {
    await running.fetch().catch(ignore);
  }
  // The account may have changed while that fetch was out; its page
  // belongs to the previous account and must not be re-read as ours.
  if (sessionOwner() !== owner) return;
  await queryClient
    .fetchQuery({ ...likedQuery(owner), staleTime: 0 })
    .then(ignore, ignore);
}

let activeReload: Promise<void> | null = null;
let queuedReload: Promise<void> | null = null;

function reload(): Promise<void> {
  if (activeReload) {
    // A forced reload during a fetch used to be dropped, leaving the
    // cache stale. Queue exactly one follow-up run after this fetch;
    // further forced reloads coalesce into that same follow-up.
    if (!queuedReload) {
      queuedReload = activeReload.then(() => {
        queuedReload = null;
        return reload();
      });
    }
    return queuedReload;
  }
  activeReload = doReload().finally(() => {
    activeReload = null;
  });
  return activeReload;
}

function dropConfirmedOverrides(startSeq: number) {
  const accountKey = currentLikedAccountKey();
  for (const [id, entry] of optimisticOverrides) {
    if (entry.accountKey !== accountKey) {
      // Intent left over from another account: never let it speak
      // for this account's list.
      optimisticOverrides.delete(id);
      continue;
    }
    if (entry.pending > 0) continue;
    if (syncingLikes.has(id)) continue;
    if (entry.seq > startSeq) continue;
    optimisticOverrides.delete(id);
  }
}

export function isTrackLikedNow(trackId: string): boolean {
  const override = optimisticOverrides.get(trackId);
  if (override !== undefined) return override.liked;
  return Boolean(knownLikes()?.tracks.some((t) => t.id === trackId));
}

function beginOptimistic(trackId: string, liked: boolean): OptimisticHandle {
  const seq = ++overrideSeq;
  const accountKey = currentLikedAccountKey();
  const prev = optimisticOverrides.get(trackId);
  optimisticOverrides.set(trackId, {
    liked,
    seq,
    pending: (prev?.pending ?? 0) + 1,
    accountKey,
  });
  emit();

  let settled = false;
  return {
    seq,
    accountKey,
    settleFailed: () => {
      if (settled) return;
      settled = true;
      const entry = optimisticOverrides.get(trackId);
      // Gone already (e.g. cleared by an account switch), or replaced
      // by the next account's intent for this track: nothing to settle.
      if (!entry || entry.accountKey !== accountKey) return;
      if (entry.seq !== seq) {
        // A newer intent owns the visible state. Only this operation's
        // pending claim ends; the newer override stays untouched.
        entry.pending = Math.max(0, entry.pending - 1);
        return;
      }
      // No newer intent: drop the override entirely so the UI falls
      // back to the last server state. Never resurrect a stale value
      // captured when this operation started.
      optimisticOverrides.delete(trackId);
      emit();
    },
    settleSucceeded: () => {
      if (settled) return;
      settled = true;
      const entry = optimisticOverrides.get(trackId);
      if (!entry || entry.accountKey !== accountKey) return;
      entry.pending = Math.max(0, entry.pending - 1);
    },
  };
}

export function beginOptimisticLike(trackId: string): OptimisticHandle {
  return beginOptimistic(trackId, true);
}

export function beginOptimisticUnlike(trackId: string): OptimisticHandle {
  return beginOptimistic(trackId, false);
}

export function applyOptimisticLike(trackId: string): () => void {
  return beginOptimisticLike(trackId).settleFailed;
}

export function applyOptimisticUnlike(trackId: string): () => void {
  return beginOptimisticUnlike(trackId).settleFailed;
}

function settleLikeWaiters(
  trackId: string,
  error?: unknown,
  accountKey?: string | null,
) {
  const waiters = likeWaiters.get(trackId) ?? [];
  const mine =
    accountKey === undefined
      ? waiters
      : waiters.filter((w) => w.accountKey === accountKey);
  const rest =
    accountKey === undefined
      ? []
      : waiters.filter((w) => w.accountKey !== accountKey);
  if (rest.length > 0) likeWaiters.set(trackId, rest);
  else likeWaiters.delete(trackId);
  for (const waiter of mine) {
    if (error === undefined) waiter.resolve();
    else waiter.reject(error);
  }
}

function dropLikeSyncState() {
  for (const trackId of Array.from(likeWaiters.keys())) {
    settleLikeWaiters(
      trackId,
      new Error("Account changed before this change was sent"),
    );
  }
  desiredLikes.clear();
}

function findKnownTrack(trackId: string): Track | undefined {
  const player = usePlayerStore.getState();
  if (player.currentTrack?.id === trackId) return player.currentTrack;
  const fromQueue = player.queue.find((item) => item.id === trackId);
  if (fromQueue) return fromQueue;
  return knownLikes()?.tracks.find((item) => item.id === trackId);
}

async function syncTrackLike(trackId: string, confirmed: boolean) {
  const accountKey = currentLikedAccountKey();
  syncingLikes.set(trackId, accountKey);
  let serverLiked = confirmed;
  let sent = false;
  let failure: unknown;
  try {
    for (;;) {
      const wanted = desiredLikes.get(trackId);
      if (
        wanted === undefined ||
        wanted.accountKey !== accountKey ||
        wanted.liked === serverLiked
      )
        break;
      // Never send one account's intent in another account's name:
      // re-check immediately before each call, like the mutation queue.
      if (currentLikedAccountKey() !== accountKey) {
        throw new Error("Account changed before this change was sent");
      }
      sent = true;
      if (wanted.liked) {
        const known = findKnownTrack(trackId);
        await api.likeTrack(
          trackId,
          known ? toContractTrack(known) : undefined,
        );
      } else {
        await api.unlikeTrack(trackId);
      }
      serverLiked = wanted.liked;
    }
  } catch (error) {
    failure = error ?? new Error("like sync failed");
  }
  const desired = desiredLikes.get(trackId);
  if (desired && desired.accountKey === accountKey) {
    desiredLikes.delete(trackId);
  }
  if (syncingLikes.get(trackId) === accountKey) {
    syncingLikes.delete(trackId);
  }
  // The visible state settles on the last confirmed server state. The
  // fresh sequence keeps this settle newer than any load that started
  // before it, so a stale refetch cannot speak over it; a load that
  // starts after it may drop the override and speak for the track.
  // An entry belonging to the next account is left untouched.
  const entry = optimisticOverrides.get(trackId);
  if (entry && entry.accountKey === accountKey) {
    optimisticOverrides.set(trackId, {
      liked: serverLiked,
      seq: ++overrideSeq,
      pending: Math.max(0, entry.pending - 1),
      accountKey,
    });
  }
  emit();
  settleLikeWaiters(trackId, failure, accountKey);
  if (sent) refreshLibrary();
}

export function setTrackLiked(trackId: string, liked: boolean): Promise<void> {
  const accountKey = currentLikedAccountKey();
  const settled = new Promise<void>((resolve, reject) => {
    const waiters = likeWaiters.get(trackId) ?? [];
    waiters.push({ resolve, reject, accountKey });
    likeWaiters.set(trackId, waiters);
  });
  const confirmed = isTrackLikedNow(trackId);
  desiredLikes.set(trackId, { liked, accountKey });
  const prev = optimisticOverrides.get(trackId);
  optimisticOverrides.set(trackId, {
    liked,
    seq: ++overrideSeq,
    // One pending claim for the sync loop however many rapid toggles
    // land; a separate beginOptimistic claim keeps its own count.
    pending:
      prev && prev.accountKey === accountKey ? Math.max(prev.pending, 1) : 1,
    accountKey,
  });
  emit();
  if (syncingLikes.get(trackId) !== accountKey) {
    void syncTrackLike(trackId, confirmed);
  }
  return settled;
}

export function toggleTrackLike(trackId: string): {
  liked: boolean;
  settled: Promise<void>;
} {
  const liked = !isTrackLikedNow(trackId);
  return { liked, settled: setTrackLiked(trackId, liked) };
}

export function reloadLikedTracks(): Promise<void> {
  return reload();
}

function forgetLikes() {
  optimisticOverrides.clear();
  dropLikeSyncState();
  appliedFetch = undefined;
  queryClient.removeQueries({ queryKey: likedTrackKeys.all });
  emit();
}

queryClient.getQueryCache().subscribe((event) => {
  const key = event.query.queryKey;
  if (key[0] !== LIBRARY_QUERY_ROOT || key[1] !== "likes") return;
  if (key[2] !== sessionOwner()) return;
  const data = event.query.state.data as LikedFetch | undefined;
  if (data && data !== appliedFetch) {
    appliedFetch = data;
    dropConfirmedOverrides(data.startSeq);
    if (key[2]) {
      const { tracks, total } = data;
      writeScreenCache(savedLikesKey(String(key[2])), { tracks, total });
    }
  }
  emit();
});

let stopWatchingSavedLikes: (() => void) | undefined;

function watchSavedLikes(owner: string | null) {
  stopWatchingSavedLikes?.();
  stopWatchingSavedLikes = owner
    ? subscribeScreenCache(savedLikesKey(owner), emit)
    : undefined;
}

let lastOwner = sessionOwner();
watchSavedLikes(lastOwner);

subscribeAuthSession(() => {
  const owner = sessionOwner();
  if (owner === lastOwner) return;
  lastOwner = owner;
  watchSavedLikes(owner);
  // A different account (or none): nothing from the previous account
  // — cache or optimistic intent — may leak across.
  optimisticOverrides.clear();
  dropLikeSyncState();
  appliedFetch = undefined;
  if (owner === null) forgetLikes();
  else {
    emit();
    void reload();
  }
});

onLibraryChanged(() => {
  if (sessionOwner() === null) forgetLikes();
  else void reload();
});

export const loadLikedTracks = load;
export const subscribeLikedTracks = subscribe;

export function likedTracksSnapshot(): {
  tracks: Track[];
  fromServer: boolean;
} {
  return {
    tracks: view.data.tracks,
    fromServer: Boolean(currentState()?.data),
  };
}

export function useLikedTracks(_params?: { limit?: number; offset?: number }) {
  const state = useSyncExternalStore(
    subscribe,
    snapshot,
    () => SERVER_SNAPSHOT,
  );
  useEffect(() => {
    void load();
  }, []);
  return state;
}

export function useLikedTrackCount() {
  const { data, isLoading } = useLikedTracks();
  return { data: data.total, isLoading };
}

export function useToggleTrackLike() {
  return useCallback(
    (
      trackId: string,
      options?: {
        onSuccess?: (liked: boolean) => void;
        onError?: (error: unknown) => void;
      },
    ): boolean => {
      const { liked, settled } = toggleTrackLike(trackId);
      settled.then(
        () => options?.onSuccess?.(liked),
        (error) => options?.onError?.(error),
      );
      return liked;
    },
    [],
  );
}

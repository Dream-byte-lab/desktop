import { useEffect, useRef, useState } from "react";
import {
  api,
  getAuthSession,
  mediaUrl,
  toMaxQualityAvatarUrl,
} from "@/shared/api";
import type {
  ArtistSnapshotInput,
  CollectionSnapshotInput,
} from "@/shared/contracts";
import { onLibraryChanged } from "@/shared/cache/libraryCache";
import { readScreenCache, writeScreenCache } from "@/shared/cache/screenCache";
import {
  freshFor,
  revalidateResource,
  useCachedResource,
} from "@/shared/cache/useCachedResource";
import { useSessionOwner } from "@/features/home/hooks/sessionAwareLoad";
import { runWorkerPool } from "@/shared/utils/workerPool";
import type { LibraryItemViewModel } from "../types";

export type EntityType = "album" | "artist" | "playlist";

const EMPTY_ITEMS: LibraryItemViewModel[] = [];
const SAVED_ITEMS_POLICY = { isFresh: freshFor(5 * 60_000) };
const HYDRATION_CONCURRENCY = 4;

function hrefOf(type: EntityType, id: string): string {
  const encoded = encodeURIComponent(id);
  return type === "artist"
    ? `/artist?id=${encoded}`
    : `/collection?type=${type}&id=${encoded}`;
}

function savedArtist(
  id: string,
  snapshot: ArtistSnapshotInput | null | undefined,
  savedAt: string,
): LibraryItemViewModel {
  const cover = snapshot?.cover;
  return {
    id,
    title: snapshot?.name ?? id,
    subtitle: "Artist",
    imageUrl: cover ? toMaxQualityAvatarUrl(mediaUrl(cover.url)) : "",
    kind: "artist",
    href: hrefOf("artist", id),
    addedAt: savedAt,
    isOwned: false,
  };
}

function savedCollection(
  type: "album" | "playlist",
  id: string,
  snapshot: CollectionSnapshotInput | null | undefined,
  savedAt: string,
): LibraryItemViewModel {
  const tracks = snapshot?.trackCount
    ? `${snapshot.trackCount} tracks`
    : undefined;
  return {
    id,
    title: snapshot?.title ?? id,
    subtitle:
      type === "playlist"
        ? snapshot?.author || tracks || "Playlist"
        : [snapshot?.author, tracks].filter(Boolean).join(" • "),
    imageUrl: snapshot?.cover ? mediaUrl(snapshot.cover.url) : "",
    kind: type,
    href: hrefOf(type, id),
    addedAt: savedAt,
    trackCount: snapshot?.trackCount,
    isOwned: false,
  };
}

async function loadSavedItems(
  type: EntityType,
): Promise<LibraryItemViewModel[]> {
  if (type === "artist") {
    const response = await api.listSavedCollections("artists");
    return response.items.map((entry) =>
      savedArtist(entry.id, entry.snapshot, entry.savedAt),
    );
  }
  const response = await api.listSavedCollections(
    type === "album" ? "albums" : "playlists",
  );
  return response.items.map((entry) =>
    savedCollection(type, entry.id, entry.snapshot, entry.savedAt),
  );
}

function savedItemsKey(type: EntityType, owner: string): string {
  return `library:saved:${type}:${owner}`;
}

function currentSavedItems(type: EntityType) {
  const owner = getAuthSession()?.user?.id;
  if (!owner) return null;
  const key = savedItemsKey(type, owner);
  return { key, items: readScreenCache<LibraryItemViewModel[]>(key)?.data };
}

export type SavedItemInput =
  | { type: "artist"; id: string; snapshot: ArtistSnapshotInput }
  | {
      type: "album" | "playlist";
      id: string;
      snapshot: CollectionSnapshotInput;
    };

export function rememberSavedItem(input: SavedItemInput) {
  const current = currentSavedItems(input.type);
  if (!current) return;
  const savedAt = new Date().toISOString();
  const item =
    input.type === "artist"
      ? savedArtist(input.id, input.snapshot, savedAt)
      : savedCollection(input.type, input.id, input.snapshot, savedAt);
  const rest = (current.items ?? []).filter((entry) => entry.id !== input.id);
  writeScreenCache(current.key, [item, ...rest]);
}

export function forgetSavedItem(type: EntityType, id: string) {
  const current = currentSavedItems(type);
  if (!current?.items?.some((entry) => entry.id === id)) return;
  writeScreenCache(
    current.key,
    current.items.filter((entry) => entry.id !== id),
  );
}

export async function reloadSavedItems(type: EntityType): Promise<boolean> {
  const current = currentSavedItems(type);
  if (!current) return true;
  let loaded = true;
  const load = () =>
    loadSavedItems(type).catch((error: unknown) => {
      loaded = false;
      throw error;
    });
  await revalidateResource(current.key, load, { force: true });
  return loaded;
}

/**
 * The display fields a catalog detail lookup may fill in for a sparse
 * saved entry. Everything else on the view model (id, href, addedAt,
 * trackCount, subtitle) belongs to the saved entry itself and is never
 * overwritten by detail data.
 */
interface HydratedDetails {
  title?: string;
  imageUrl?: string;
}

interface HydrationState {
  scope: string;
  patches: ReadonlyMap<string, HydratedDetails>;
}

const EMPTY_HYDRATION: HydrationState = { scope: "", patches: new Map() };

/**
 * Maps a catalog detail response onto the patchable fields, using the
 * same mapping loadSavedItems applies to saved summaries. Returns null
 * when the response is not usable for the requested item: not an
 * object, an id that does not exactly match the saved entry's own id
 * (identity is by catalog ID only — never a substitute entity), a type
 * that does not match the list being hydrated, or no usable fields.
 */
function detailPatch(
  type: "album" | "artist",
  requestedId: string,
  detail: unknown,
): HydratedDetails | null {
  if (!detail || typeof detail !== "object") return null;
  const value = detail as {
    id?: unknown;
    type?: unknown;
    title?: unknown;
    name?: unknown;
    cover?: { url?: unknown } | null;
  };
  if (value.id !== requestedId) return null;
  if (value.type != null && value.type !== type) return null;
  const rawTitle = type === "artist" ? value.name : value.title;
  const rawCover =
    value.cover && typeof value.cover.url === "string" && value.cover.url
      ? mediaUrl(value.cover.url)
      : "";
  const imageUrl =
    type === "artist" ? toMaxQualityAvatarUrl(rawCover) : rawCover;
  const patch: HydratedDetails = {
    ...(typeof rawTitle === "string" && rawTitle ? { title: rawTitle } : {}),
    ...(imageUrl ? { imageUrl } : {}),
  };
  return patch.title || patch.imageUrl ? patch : null;
}

function needsHydration(item: LibraryItemViewModel): boolean {
  return Boolean(item.id) && (!item.title || !item.imageUrl);
}

export function useExternalItems(type: EntityType) {
  const owner = useSessionOwner();
  const key = savedItemsKey(type, owner);
  const { data, isLoading } = useCachedResource(
    key,
    () => loadSavedItems(type),
    SAVED_ITEMS_POLICY,
  );

  useEffect(
    () =>
      onLibraryChanged(
        () =>
          void revalidateResource(key, () => loadSavedItems(type), {
            force: true,
          }),
      ),
    [key, type],
  );

  // Hydrated details, scoped to the exact owner+type cache key that
  // produced them: a patch recorded under one scope is never applied
  // under another, so an account switch can never leak one account's
  // resolved details into another account's library.
  const [hydration, setHydration] = useState<HydrationState>(EMPTY_HYDRATION);
  const hydrationRef = useRef(hydration);
  hydrationRef.current = hydration;
  const inFlightRef = useRef<ReadonlySet<string>>(new Set());
  // The latest scope + list, consulted when an async lookup lands: a
  // result is dropped if the scope moved on or the item left the list
  // while the request was in flight.
  const latestRef = useRef<{ key: string; items: LibraryItemViewModel[] }>({
    key,
    items: data ?? EMPTY_ITEMS,
  });
  latestRef.current = { key, items: data ?? EMPTY_ITEMS };

  // Prune resolved details for items that have left the list, so the
  // retained set always mirrors what is actually saved.
  useEffect(() => {
    if (!data) return;
    setHydration((previous) => {
      if (previous.scope !== key) return previous;
      let changed = false;
      const next = new Map(previous.patches);
      for (const id of next.keys()) {
        if (!data.some((item) => item.id === id)) {
          next.delete(id);
          changed = true;
        }
      }
      return changed ? { scope: key, patches: next } : previous;
    });
  }, [data, key]);

  // Hydrate sparse album/artist summaries. Summaries are returned
  // immediately; this effect only fills gaps in once lookups land.
  // Playlists are never hydrated, and complete summaries cost no
  // request. Lookups are pooled at HYDRATION_CONCURRENCY via the
  // shared worker pool; each task swallows its own failure (keeping
  // the summary exactly as-is), which also keeps the pool's fail-fast
  // behaviour from stranding the remaining items.
  useEffect(() => {
    if (!data || type === "playlist") return;
    const detailType = type;
    const resolved =
      hydrationRef.current.scope === key ? hydrationRef.current.patches : null;
    const candidates = data.filter(
      (item) =>
        needsHydration(item) &&
        !resolved?.has(item.id) &&
        !inFlightRef.current.has(`${key}:${item.id}`),
    );
    if (candidates.length === 0) return;
    const inFlight = new Set(inFlightRef.current);
    for (const item of candidates) inFlight.add(`${key}:${item.id}`);
    inFlightRef.current = inFlight;
    const scopeKey = key;
    void runWorkerPool(candidates, HYDRATION_CONCURRENCY, async (item) => {
      try {
        // The scope may have moved on while this task waited its turn.
        if (latestRef.current.key !== scopeKey) return;
        if (!latestRef.current.items.some((entry) => entry.id === item.id))
          return;
        let detail: unknown;
        try {
          detail =
            detailType === "album"
              ? await api.getAlbum(item.id)
              : await api.getArtist(item.id);
        } catch {
          return;
        }
        const patch = detailPatch(detailType, item.id, detail);
        if (!patch) return;
        // Stale discipline: the result must not land if the owner or
        // type changed, or the item left the list, while it was in
        // flight. (The render merge below only ever fills fields the
        // current summary still lacks, so a refreshed complete summary
        // cannot be overwritten either.)
        if (latestRef.current.key !== scopeKey) return;
        if (!latestRef.current.items.some((entry) => entry.id === item.id))
          return;
        setHydration((previous) => {
          if (latestRef.current.key !== scopeKey) return previous;
          const base =
            previous.scope === scopeKey ? previous.patches : new Map();
          if (base.get(item.id) === patch) return previous;
          const next = new Map(base);
          next.set(item.id, patch);
          return { scope: scopeKey, patches: next };
        });
      } finally {
        const remaining = new Set(inFlightRef.current);
        remaining.delete(`${scopeKey}:${item.id}`);
        inFlightRef.current = remaining;
      }
    }).catch(() => undefined);
  }, [data, key, type]);

  const items = data ?? EMPTY_ITEMS;
  const visibleItems =
    hydration.scope === key && hydration.patches.size > 0
      ? items.map((item) => {
          const patch = hydration.patches.get(item.id);
          if (!patch) return item;
          const merged = { ...item };
          if ((!merged.title || merged.title === merged.id) && patch.title)
            merged.title = patch.title;
          if (!merged.imageUrl && patch.imageUrl)
            merged.imageUrl = patch.imageUrl;
          return merged;
        })
      : items;

  return { data: visibleItems, isLoading };
}

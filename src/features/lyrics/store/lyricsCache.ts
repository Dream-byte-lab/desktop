import type {
  LyricsCandidate,
  LyricsSyncLevel,
} from "@/shared/contracts/lyrics";
import type { LyricsProviderOption } from "./lyricsStore";
import { parseRawLyrics } from "../engine/lyricsParser";

export interface CachedLyricsItem {
  trackId: string;
  candidate: LyricsCandidate;
  providers?: Record<string, LyricsCandidate>;
  availableProviders?: LyricsProviderOption[];
  timestamp: number;
  // Wave 4 (wrong-lyrics remedy): the user's explicit source pick and
  // wrong-source mark for this track, as normalized provider keys. Both
  // are device-local — they ride the lyrics record in linerDb alongside
  // this item (see lyricsLibrary), are carried forward across re-sets,
  // and steer only what the fetch displays for this track — nothing is
  // ever sent anywhere.
  userProvider?: string;
  wrongProvider?: { provider: string; markedAt: number };
}

const LEGACY_ITEM_PREFIXES = ["liner_lyrics_v2_item_", "liner_lyrics_item_"];
const LEGACY_KEYS = ["liner_lyrics_v2_index", "liner_lyrics_lru_index"];
const MAX_ENTRIES = 250;

const SYNC_RANK: Record<LyricsSyncLevel, number> = {
  plain: 0,
  line_level: 1,
  syllable_level: 2,
  word_level: 3,
};

// word-level or syllable-level sync check
export function isWordLevelSync(syncLevel: LyricsSyncLevel): boolean {
  return syncLevel === "word_level" || syncLevel === "syllable_level";
}

const DAY_MS = 24 * 60 * 60 * 1000;

// asking again is cheap: the server answers 304 while the text is the one we hold (ETag). A text with
// timings by line or none can still be upgraded to words, so it is asked again every few hours; a text
// timed by words or syllables is already the best there is and only changes when someone replaces it
// by hand, so it is asked again after a week.
const WORD_LEVEL_TTL_MS = 7 * DAY_MS;
const UPGRADABLE_TTL_MS = 6 * 60 * 60 * 1000;

/** How long a stored text of this sync level is used before the server is asked again. */
export function lyricsTtlMs(syncLevel: LyricsSyncLevel): number {
  return isWordLevelSync(syncLevel) ? WORD_LEVEL_TTL_MS : UPGRADABLE_TTL_MS;
}

export function isLyricsCandidate(value: unknown): value is LyricsCandidate {
  const lyrics = (value as { lyrics?: { content?: unknown } } | null)?.lyrics;
  return typeof lyrics?.content === "string" && lyrics.content.length > 0;
}

const LRC_ID_TAG = /^\[[a-z#]+:[^\]]*\]$/i;
const usableLyricsByCandidate = new WeakMap<LyricsCandidate, boolean>();

function parsesIntoReadableLines(content: string, format?: string): boolean {
  const { braccatoLyrics } = parseRawLyrics(content, format);
  return braccatoLyrics.some((line) => {
    const text = (line.words ?? "").trim();
    return text.length > 0 && !LRC_ID_TAG.test(text);
  });
}

export function hasUsableLyrics(candidate?: LyricsCandidate | null): boolean {
  const content = candidate?.lyrics?.content;
  if (typeof content !== "string" || !content.trim()) return false;
  const known = usableLyricsByCandidate.get(candidate!);
  if (known !== undefined) return known;
  const usable = parsesIntoReadableLines(content, candidate!.lyrics.format);
  usableLyricsByCandidate.set(candidate!, usable);
  return usable;
}

export function shouldCacheLyricsCandidate(
  candidate?: LyricsCandidate | null,
): boolean {
  return hasUsableLyrics(candidate);
}

export function isProvisionalLyricsCandidate(
  candidate?: LyricsCandidate | null,
): boolean {
  if (!candidate) return false;
  const p = (candidate.provider || "")
    .toLowerCase()
    .trim()
    .replace(/[-_]/g, " ");
  if (p === "cadence" || p === "polaris" || p === "polaris mono") {
    return !isWordLevelSync(candidate.syncLevel);
  }
  return false;
}

export function mergeLyricsProvider(
  providers: Record<string, LyricsCandidate>,
  candidate: LyricsCandidate,
): void {
  if (!shouldCacheLyricsCandidate(candidate)) return;
  const key = normalizeProviderKey(candidate.provider);
  const existing = providers[key];
  if (
    existing &&
    isProvisionalLyricsCandidate(candidate) &&
    !isProvisionalLyricsCandidate(existing)
  ) {
    return;
  }
  providers[key] = candidate;
}

// ranks lyrics candidates by priority, sync depth, and quality
export function compareLyricsCandidates(
  a: LyricsCandidate,
  b: LyricsCandidate,
): number {
  if (a.topPriority !== b.topPriority) return a.topPriority ? -1 : 1;
  const rankA = SYNC_RANK[a.syncLevel] ?? 0;
  const rankB = SYNC_RANK[b.syncLevel] ?? 0;
  if (rankA !== rankB) return rankB - rankA;
  if (b.quality.total !== a.quality.total) {
    return b.quality.total - a.quality.total;
  }

  const isWordA = isWordLevelSync(a.syncLevel);
  const isWordB = isWordLevelSync(b.syncLevel);
  if (isWordA && isWordB) {
    const provA = (a.provider || "").toLowerCase().trim().replace(/[-_]/g, " ");
    const provB = (b.provider || "").toLowerCase().trim().replace(/[-_]/g, " ");
    if (provA === "polaris mono" || provA === "binimum") return -1;
    if (provB === "polaris mono" || provB === "binimum") return 1;
  }
  return 0;
}

export function isBetterLyricsCandidate(
  next: LyricsCandidate,
  current: LyricsCandidate,
): boolean {
  return compareLyricsCandidates(next, current) < 0;
}

// Wave 4 (wrong-lyrics remedy): pure display resolution for a cached
// candidate. Given the item's stored candidate, the assembled provider
// options and the user's persisted pick / wrong-source mark, decide
// which candidate the fetch should DISPLAY:
//
// - a persisted pick wins outright — a manual choice stands, even of
//   the source the user also marked wrong (the mark only steers the
//   automatic choice). A pick whose provider is not in the assembly
//   cannot be shown and is inert.
// - otherwise, if the stored candidate comes from the marked source
//   and the assembly holds another option, the best unmarked option
//   is displayed instead.
// - a marked sole source is still returned — a mark never leaves the
//   user with nothing.
// - with no pick and no mark against the stored candidate, the stored
//   candidate is returned unchanged.
//
// Only the displayed candidate changes: candidate ranking, cache
// writes and the no-lyrics outcome are unaffected.
export function resolveDisplayedCachedCandidate(input: {
  candidate: LyricsCandidate;
  availableProviders?: LyricsProviderOption[];
  userProvider?: string;
  wrongProvider?: { provider: string; markedAt: number };
}): LyricsCandidate {
  const { candidate } = input;
  const options =
    input.availableProviders && input.availableProviders.length > 0
      ? input.availableProviders
      : [
          {
            provider: candidate.provider,
            syncLevel: candidate.syncLevel,
            quality: candidate.quality.total,
            candidate,
          },
        ];

  const pickKey = input.userProvider
    ? normalizeProviderKey(input.userProvider)
    : null;
  if (pickKey) {
    const picked = options.find(
      (option) => normalizeProviderKey(option.provider) === pickKey,
    );
    if (picked?.candidate) return picked.candidate;
  }

  const wrongKey = input.wrongProvider
    ? normalizeProviderKey(input.wrongProvider.provider)
    : null;
  if (wrongKey && normalizeProviderKey(candidate.provider) === wrongKey) {
    const bestUnmarked = options.find(
      (option) =>
        option.candidate && normalizeProviderKey(option.provider) !== wrongKey,
    );
    if (bestUnmarked?.candidate) return bestUnmarked.candidate;
  }

  return candidate;
}

function normalizeProviderKey(provider: string): string {
  return provider.toLowerCase().trim();
}

function purgeLegacyStorage() {
  try {
    if (typeof localStorage === "undefined") return;
    const doomed: string[] = [...LEGACY_KEYS];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (
        key &&
        LEGACY_ITEM_PREFIXES.some((prefix) => key.startsWith(prefix))
      ) {
        doomed.push(key);
      }
    }
    for (const key of doomed) localStorage.removeItem(key);
  } catch {}
}

class LyricsCache {
  private items = new Map<string, CachedLyricsItem>();

  constructor() {
    purgeLegacyStorage();
  }

  get(trackId: string): CachedLyricsItem | null {
    const item = this.items.get(trackId);
    if (!item) return null;
    this.items.delete(trackId);
    this.items.set(trackId, item);
    return item;
  }

  getProvider(trackId: string, provider: string): LyricsCandidate | null {
    const item = this.get(trackId);
    if (!item?.providers) return null;
    return item.providers[normalizeProviderKey(provider)] || null;
  }

  has(trackId: string, provider?: string): boolean {
    if (provider) {
      return Boolean(this.getProvider(trackId, provider));
    }
    return this.items.has(trackId);
  }

  setProvider(trackId: string, candidate: LyricsCandidate) {
    if (!shouldCacheLyricsCandidate(candidate)) return;

    const existing = this.get(trackId);
    const providers: Record<string, LyricsCandidate> = {
      ...existing?.providers,
    };
    mergeLyricsProvider(providers, candidate);

    const validCandidates = Object.values(providers).filter(
      shouldCacheLyricsCandidate,
    );
    const availableProviders: LyricsProviderOption[] = validCandidates
      .map((c) => ({
        provider: c.provider,
        syncLevel: c.syncLevel,
        quality: c.quality.total,
        candidate: c,
      }))
      .sort((a, b) => compareLyricsCandidates(a.candidate, b.candidate));

    const bestCandidate =
      existing?.candidate && shouldCacheLyricsCandidate(existing.candidate)
        ? isBetterLyricsCandidate(candidate, existing.candidate)
          ? candidate
          : existing.candidate
        : availableProviders[0]?.candidate || candidate;

    const item: CachedLyricsItem = {
      trackId,
      candidate: bestCandidate,
      providers,
      availableProviders,
      timestamp: Date.now(),
      // Wave 4: the pick and the mark ride through a re-set
      userProvider: existing?.userProvider,
      wrongProvider: existing?.wrongProvider,
    };

    this.remember(item);
  }

  set(
    trackId: string,
    candidate: LyricsCandidate,
    availableProviders?: LyricsProviderOption[],
  ) {
    const existing = this.get(trackId);
    const providers: Record<string, LyricsCandidate> = {
      ...existing?.providers,
    };

    mergeLyricsProvider(providers, candidate);

    if (availableProviders) {
      for (const opt of availableProviders) {
        if (opt.candidate) mergeLyricsProvider(providers, opt.candidate);
      }
    }

    const validCandidates = Object.values(providers).filter(
      shouldCacheLyricsCandidate,
    );
    if (validCandidates.length === 0) return;

    const validOptions: LyricsProviderOption[] = validCandidates
      .map((c) => ({
        provider: c.provider,
        syncLevel: c.syncLevel,
        quality: c.quality.total,
        candidate: c,
      }))
      .sort((a, b) => compareLyricsCandidates(a.candidate, b.candidate));

    const bestCandidate = shouldCacheLyricsCandidate(candidate)
      ? candidate
      : validOptions[0].candidate;

    const item: CachedLyricsItem = {
      trackId,
      candidate: bestCandidate,
      providers,
      availableProviders: validOptions,
      timestamp: Date.now(),
      // Wave 4: the pick and the mark ride through a re-set
      userProvider: existing?.userProvider,
      wrongProvider: existing?.wrongProvider,
    };

    this.remember(item);
  }

  // Wave 4: persist the user's explicit provider pick for this track.
  // Annotates the existing item in place (candidates, best choice and
  // timestamp untouched). With no cached item there is no home for the
  // pick and the call is a no-op — the pick then simply is not
  // persisted for that play. lyricsLibrary mirrors the pick into the
  // durable lyrics record.
  rememberUserProvider(trackId: string, provider: string) {
    const existing = this.get(trackId);
    if (!existing) return;
    const key = normalizeProviderKey(provider);
    if (existing.userProvider === key) return;
    this.items.set(trackId, { ...existing, userProvider: key });
  }

  // Wave 4: record that this track's named source is wrong. One mark
  // per track — marking another source later replaces it. The mark
  // never changes what is on screen; it only steers the fetch's
  // automatic choice on later plays.
  markWrongProvider(trackId: string, provider: string, markedAt = Date.now()) {
    const existing = this.get(trackId);
    if (!existing) return;
    this.items.set(trackId, {
      ...existing,
      wrongProvider: { provider: normalizeProviderKey(provider), markedAt },
    });
  }

  clearWrongProvider(trackId: string) {
    const existing = this.get(trackId);
    if (!existing?.wrongProvider) return;
    const item = { ...existing };
    delete item.wrongProvider;
    this.items.set(trackId, item);
  }

  private remember(item: CachedLyricsItem) {
    this.items.delete(item.trackId);
    this.items.set(item.trackId, item);
    while (this.items.size > MAX_ENTRIES) {
      const oldest = this.items.keys().next().value;
      if (oldest === undefined) break;
      this.items.delete(oldest);
    }
  }

  delete(trackId: string) {
    this.items.delete(trackId);
  }

  clear() {
    this.items.clear();
  }

  getStats(): { count: number; bytes: number } {
    return { count: this.items.size, bytes: 0 };
  }
}

export const lyricsCache = new LyricsCache();

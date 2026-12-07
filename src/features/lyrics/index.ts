export {
  parseRawLyrics,
  applyLyricsOffset,
  type ParsedLyrics,
  type WordData,
} from "./engine/lyricsParser";
export {
  useLyricsStore,
  hasSyncedLyricsSources,
  type LyricsProviderOption,
} from "./store/lyricsStore";
export {
  lyricsCache,
  isLyricsCandidate,
  shouldCacheLyricsCandidate,
  isProvisionalLyricsCandidate,
  mergeLyricsProvider,
  compareLyricsCandidates,
  isBetterLyricsCandidate,
  isWordLevelSync,
  lyricsTtlMs,
  resolveDisplayedCachedCandidate,
  type CachedLyricsItem,
} from "./store/lyricsCache";
export {
  readHeldLyrics,
  storeLyrics,
  needsServerCheck,
  conditionalEtag,
  markLyricsChecked,
  rememberUserProvider,
  markWrongProvider,
  clearWrongProvider,
  markLyricsStale,
  markAllLyricsStale,
  hasStoredLyrics,
  removeStoredLyrics,
  type HeldLyrics,
} from "./store/lyricsLibrary";
export {
  useLyricsAnimator,
  type LyricsWord,
  type SyncedLine,
} from "./hooks/useLyricsAnimator";
export {
  LyricsProviderIsland,
  useOffsetControlVisible,
} from "./ui/LyricsProviderIsland";
export { LyricsNotchControls } from "./ui/LyricsNotchControls";
export {
  fetchLrclibCandidate,
  shouldAttemptLrclibFallback,
  hasAttemptedLrclibFallback,
  markLrclibFallbackAttempted,
  isPlainOnlyLrclibFallback,
  type LrclibTrackHint,
  type LrclibFallbackDecision,
} from "./services/lrclib";
export {
  LyricsCanvasRenderer,
  type LyricsClock,
  type EdgesListener,
} from "./canvas/lyricsCanvasRenderer";
export type { LyricsDisplayOptions } from "./canvas/types";
export { LyricsReportMenu } from "./ui/LyricsReportMenu";

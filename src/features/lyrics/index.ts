export {
  useLyricsStore,
  hasSyncedLyricsSources,
  type LyricsProviderOption,
} from "@/shared/lyrics/store/lyricsStore";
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

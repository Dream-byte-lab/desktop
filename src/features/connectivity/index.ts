export { default as ConnectionIssueModal } from "./ui/ConnectionIssueModal";
export {
  useConnectivityStore,
  recordConnectivityFailure,
} from "@/shared/connectivity/store/connectivityStore";
export type { FailureEntry } from "@/shared/connectivity/store/connectivityStore";
export {
  isConnectivityFailure,
  isPlaybackPath,
  statusOf,
  stripQuery,
} from "@/shared/api/http/failureKind";
export {
  useOfflineModeStore,
  isOfflineMode,
  connectionToastsMuted,
  OFFLINE_UNAVAILABLE_MESSAGE,
} from "@/shared/connectivity/store/offlineModeStore";
export type { OfflineSource } from "@/shared/connectivity/store/offlineModeStore";
export {
  noteYoutubeTrouble,
  initOfflineMode as initConnectivity,
  retryConnection,
} from "@/shared/connectivity/engine/offlineController";
export type {
  ConnectionIssue,
  ConnectionVerdict,
  YoutubeReach,
} from "@/shared/connectivity/lib/classify";

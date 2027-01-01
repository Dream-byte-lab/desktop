import {
  forgetStorageAnalytics,
  initBackgroundStorageAnalytics,
} from "@/shared/storage/manager/cacheManager";
import { api, initEdgeKey, registerSignOutTask } from "@/shared/api";
import { initClientVisitorSession } from "@/shared/youtube";
import { initSavedTracks } from "@/shared/library/saved/store/savedTracksStore";
import { initOfflineMode as initConnectivity } from "@/shared/connectivity/engine/offlineController";
import { initLyricsChangeSync } from "@/app/lyricsChangeSync";

export function initMainWindowServices() {
  initBackgroundStorageAnalytics();
  initClientVisitorSession();
  initConnectivity();
  initSavedTracks();
  initLyricsChangeSync();
  initEdgeKey(() => api.fetchEdgeKey());
  registerSignOutTask(forgetStorageAnalytics);
}

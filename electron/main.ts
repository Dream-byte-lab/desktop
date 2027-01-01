import {
  app,
  BrowserWindow,
  globalShortcut,
  screen,
  powerSaveBlocker,
} from "electron";
import { registerAppIconIpc } from "./app-icon-ipc.js";
import { registerPlaybackDeviceIpc } from "./playback-device-ipc.js";
import { installSessionHooks } from "./session-hooks.js";
import { registerDownloadsIpc } from "./downloads-ipc.js";
import { registerCacheStorageIpc } from "./cache-storage-ipc.js";
import { registerCoverIpc } from "./cover-ipc.js";
import { registerNetDiagnoseIpc } from "./net-diagnose-ipc.js";
import { registerUpdaterIpc } from "./updater-ipc.js";
import { killSpawnedChildren } from "./spawn-tracker.js";
import type { Display, Rectangle } from "electron";
import { resolveLinuxPasswordStoreSync } from "./password-store.js";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import {
  DEEP_LINK_SCHEME,
  findDeeplinkArg,
  parseDeeplink,
  type DeeplinkTarget,
} from "./deeplink.js";
import { TouchBarManager } from "./touchbar.js";
import { registerAuthSessionIpc } from "./auth-session-ipc.js";
import { registerPartyIpc } from "./liverave/ipc.js";
import { ThumbarController } from "./thumbar.js";
import { OverlayManager } from "./overlay.js";
import { detectCompositor } from "./compositor/index.js";
import { LineraveBundleChannel } from "./linerave-bundle-channel.js";
import { createBundleErrorStamp } from "./bundle-stamp.js";
import { createSleepBlocker } from "./sleep-blocker.js";
import { createKeepPlayingController } from "./keep-playing.js";
import { devProfileArgs, UPDATES_DISABLED, useChannelData } from "./channel.js";
import {
  applyStorageLocation,
  setupStorageLocation,
} from "./storage-location.js";
import { createShutdown } from "./shutdown.js";
import {
  clampResizeToArea,
  computeDragBounds,
  ensureVisibleBounds,
  isInTopSnapZone,
  minimumSizeFor,
  restoreUnderCursor,
} from "./window-drag.js";
import {
  createWindowStateStore,
  restorableBounds,
  type WindowSnapshot,
} from "./window-state.js";
import { DiscordRpcManager } from "./discord.js";
import { PoTokenService } from "./youtube/potoken.js";
import { confineToApp, handleTrusted, onTrusted } from "./ipc-guard.js";
import { setupLocalTracks } from "./local-tracks/ipc.js";
import {
  createSavedTrackLibrary,
  setupSavedTracks,
} from "./saved-tracks/ipc.js";
import { setupNetProbe } from "./netprobe/ipc.js";
import { registerLocalTrackScheme } from "./local-tracks/protocol.js";
import { attachZoomControls } from "./zoom.js";
import { logger } from "./logger.js";
import { bestEffort } from "./best-effort.js";

process.on("uncaughtException", (error) => {
  logger.error("main error", "uncaught exception:", error);
});

process.on("unhandledRejection", (reason) => {
  logger.error("main error", "unhandled rejection:", reason);
});

// LINERAVE: hardware acceleration is ON (Chromium defaults). The
// diagnostic build ran with app.disableHardwareAcceleration() here,
// which forced every repaint — including the app's backdrop-blur
// surfaces — onto the CPU; on the ARM Surface that was the lag
// multiplier (investigation Note 1). Upstream's own aggressive GPU
// forcing switches (enable-gpu-rasterization, enable-zero-copy,
// ignore-gpu-blocklist, enable-native-gpu-memory-buffers) are
// deliberately NOT reinstated: they were the original "window never
// presents" suspects on ARM/Qualcomm stacks, and the proven launch
// root cause was the packaged frontend's asset base (fixed in the
// vite config), not GPU selection.
// grayscale antialiasing instead of coloured subpixel (ClearType-style) text,
// the soft macOS look; macOS itself has dropped subpixel text already
if (process.platform !== "darwin") {
  app.commandLine.appendSwitch("disable-lcd-text");
}
app.commandLine.appendSwitch("disable-http2");
const enabledFeatures: string[] = [];
if (process.platform === "win32") {
  enabledFeatures.push("RunVideoCaptureServiceInBrowserProcess");
}
const linuxPasswordStore = resolveLinuxPasswordStoreSync();
if (linuxPasswordStore) {
  app.commandLine.appendSwitch("password-store", linuxPasswordStore);
}
if (detectCompositor() !== "none") {
  enabledFeatures.push("GlobalShortcutsPortal");
}
if (enabledFeatures.length > 0) {
  app.commandLine.appendSwitch("enable-features", enabledFeatures.join(","));
}
registerLocalTrackScheme();

const __dirname = path.dirname(fileURLToPath(import.meta.url));

process.env.APP_ROOT = path.join(__dirname, "..");

export const MAIN_DIST = path.join(process.env.APP_ROOT, "dist-electron");
export const RENDERER_DIST = path.join(process.env.APP_ROOT, "dist");

process.env.VITE_PUBLIC = process.env.VITE_DEV_SERVER_URL
  ? path.join(process.env.APP_ROOT, "public")
  : RENDERER_DIST;

let mainWindow: BrowserWindow | null = null;
let touchBarManager: TouchBarManager | null = null;
let overlayManager: OverlayManager | null = null;
let thumbar: ThumbarController | null = null;
let keepPlaying: ReturnType<typeof createKeepPlayingController> | null = null;
let lineraveBundles: LineraveBundleChannel | null = null;
let discordRpcManager: DiscordRpcManager | null = null;
let poTokenService: PoTokenService | null = null;
let windowStateStore: ReturnType<typeof createWindowStateStore> | null = null;

function getWindowStateStore() {
  windowStateStore ??= createWindowStateStore(
    path.join(app.getPath("userData"), "window-state.json"),
  );
  return windowStateStore;
}

function mainWindowSnapshot(): WindowSnapshot | null {
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  if (windowFullscreen) {
    return {
      bounds: windowFullscreen.normal,
      maximized: windowFullscreen.maximized,
    };
  }
  return {
    bounds: mainWindow.getNormalBounds(),
    maximized: mainWindow.isMaximized(),
  };
}

let fullscreenReturn: { bounds: Rectangle; maximized: boolean } | null = null;
let windowFullscreen: {
  normal: Rectangle;
  maximized: boolean;
  onTop: boolean;
} | null = null;
let notifyWindowState: () => void = () => {};

function isWindowFullscreen() {
  if (windowFullscreen) return true;
  return Boolean(
    mainWindow && !mainWindow.isDestroyed() && mainWindow.isFullScreen(),
  );
}

function enterWindowFullscreen() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  windowFullscreen = {
    normal: mainWindow.getNormalBounds(),
    maximized: mainWindow.isMaximized(),
    onTop: mainWindow.isAlwaysOnTop(),
  };
  const display = screen.getDisplayMatching(mainWindow.getBounds());
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  mainWindow.setResizable(true);
  mainWindow.setBounds(display.bounds);
  mainWindow.setAlwaysOnTop(true, "screen-saver");
  syncResizable();
  notifyWindowState();
}

function leaveWindowFullscreen(bounds?: Rectangle) {
  const saved = windowFullscreen;
  windowFullscreen = null;
  if (!saved || !mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.setAlwaysOnTop(saved.onTop);
  mainWindow.setResizable(true);
  mainWindow.setBounds(bounds ?? saved.normal);
  if (!bounds && saved.maximized) maximizeWindow();
  syncResizable();
  notifyWindowState();
}

function toggleWindowFullscreen() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (process.platform === "win32") {
    if (windowFullscreen) leaveWindowFullscreen();
    else enterWindowFullscreen();
    return;
  }
  if (mainWindow.isFullScreen()) {
    mainWindow.setFullScreen(false);
    return;
  }
  fullscreenReturn = {
    bounds: mainWindow.getBounds(),
    maximized: mainWindow.isMaximized(),
  };
  mainWindow.setFullScreen(true);
}

function restoreAfterFullscreen() {
  const back = fullscreenReturn;
  fullscreenReturn = null;
  if (!back || process.platform === "darwin") return;
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (back.maximized) {
    if (!mainWindow.isMaximized()) maximizeWindow();
    return;
  }
  mainWindow.setBounds(back.bounds);
}

function syncResizable() {
  if (process.platform !== "win32" || !mainWindow || mainWindow.isDestroyed())
    return;
  const locked = mainWindow.isMaximized() || isWindowFullscreen();
  if (mainWindow.isResizable() === locked) mainWindow.setResizable(!locked);
}

function maximizeWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.maximize();
  syncResizable();
}

function unmaximizeWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.unmaximize();
  syncResizable();
}

const shutdown = createShutdown({
  cleanup: [
    () => touchBarManager?.unregisterShortcut(),
    () => overlayManager?.dispose(),
    () => {
      discordRpcManager?.destroy();
      discordRpcManager = null;
    },
    () => {
      poTokenService?.destroy();
      poTokenService = null;
    },
    () => globalShortcut.unregisterAll(),
    () => killSpawnedChildren(),
    () => windowStateStore?.flush(mainWindowSnapshot),
    () => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.destroy();
      }
    },
  ],
  quit: () => app.quit(),
  forceExit: () => app.exit(0),
  watchdogMs: 4000,
});

let pendingDeeplink: DeeplinkTarget | null = findDeeplinkArg(process.argv)
  ? parseDeeplink(findDeeplinkArg(process.argv)!)
  : null;

function deliverDeeplink(target: DeeplinkTarget | null) {
  if (!target) return;
  if (mainWindow && deeplinkRendererReady) {
    mainWindow.webContents.send("deeplink:open", target);
  } else {
    pendingDeeplink = target;
  }
}

let deeplinkRendererReady = false;

handleTrusted("deeplink:take", () => {
  deeplinkRendererReady = true;
  const target = pendingDeeplink;
  pendingDeeplink = null;
  return target;
});

const DEFAULT_WINDOW_WIDTH = 1200;
const DEFAULT_WINDOW_HEIGHT = 780;
const MIN_WINDOW_WIDTH = 1100;
const MIN_WINDOW_HEIGHT = 705;

function createWindow() {
  const windowState = getWindowStateStore();
  const restoredBounds = restorableBounds(
    windowState.get(),
    screen.getAllDisplays().map((display) => display.workArea),
    { width: MIN_WINDOW_WIDTH, height: MIN_WINDOW_HEIGHT },
  );
  mainWindow = new BrowserWindow({
    title: "Liner",
    icon: path.join(process.env.VITE_PUBLIC!, "icon.png"),
    ...(restoredBounds ?? {
      width: DEFAULT_WINDOW_WIDTH,
      height: DEFAULT_WINDOW_HEIGHT,
    }),
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: MIN_WINDOW_HEIGHT,
    ...(process.platform === "darwin"
      ? { titleBarStyle: "hidden" as const }
      : { frame: false }),
    // LINERAVE, deliberate: a solid window instead of upstream's
    // transparent one, so a failure to paint is visible, never a ghost.
    // (Originally a launch-era diagnostic; kept as the settled behaviour
    // — the interface's glass lives inside the window, not in the OS
    // window's transparency.)
    transparent: false,
    backgroundColor: "#0e0e13",
    hasShadow: true,
    fullscreenable: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      devTools: !app.isPackaged,
      backgroundThrottling: false,
      webSecurity: true,
    },
  });

  if (process.platform === "darwin")
    mainWindow.setWindowButtonVisibility(false);
  mainWindow.on("focus", () => poTokenService?.warm());

  const broadcastWindowState = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send("window:state-changed", {
      isMaximized: mainWindow.isMaximized(),
      isFullScreen: isWindowFullscreen(),
      isVisible: mainWindow.isVisible() && !mainWindow.isMinimized(),
    });
  };

  notifyWindowState = broadcastWindowState;

  const onMaximizeStateChanged = () => {
    syncResizable();
    broadcastWindowState();
  };
  mainWindow.on("maximize", onMaximizeStateChanged);
  mainWindow.on("unmaximize", onMaximizeStateChanged);
  mainWindow.on("enter-full-screen", onMaximizeStateChanged);
  mainWindow.on("leave-full-screen", onMaximizeStateChanged);
  mainWindow.on("leave-full-screen", restoreAfterFullscreen);
  if (process.platform === "darwin") {
    mainWindow.on("enter-full-screen", () =>
      mainWindow?.setWindowButtonVisibility(true),
    );
    mainWindow.on("leave-full-screen", () =>
      mainWindow?.setWindowButtonVisibility(false),
    );
  }
  mainWindow.on("resize", syncResizable);

  const fitMinimumToDisplay = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const area = screen.getDisplayMatching(mainWindow.getBounds()).workArea;
    const min = minimumSizeFor(
      { width: MIN_WINDOW_WIDTH, height: MIN_WINDOW_HEIGHT },
      area,
    );
    const [width, height] = mainWindow.getMinimumSize();
    if (width !== min.width || height !== min.height) {
      mainWindow.setMinimumSize(min.width, min.height);
    }
  };

  const keepInsideWorkArea = () => {
    if (
      !mainWindow ||
      mainWindow.isDestroyed() ||
      mainWindow.isMaximized() ||
      isWindowFullscreen()
    ) {
      return;
    }
    fitMinimumToDisplay();
    const bounds = mainWindow.getBounds();
    const area = screen.getDisplayMatching(bounds).workArea;
    const next = clampResizeToArea(bounds, area);
    if (
      next.x !== bounds.x ||
      next.y !== bounds.y ||
      next.width !== bounds.width ||
      next.height !== bounds.height
    ) {
      mainWindow.setBounds(next);
    }
  };

  // off-screen recovery (#356): keepInsideWorkArea cannot rescue a window
  // whose bounds no longer intersect any display (clampResizeToArea keeps a
  // no-intersection rect as-is), e.g. restored from the overlay to stale
  // bounds or parked on a display that has since gone away. this runs ONLY
  // at recovery points (restore, display removal / metrics change), never
  // on the drag or resize paths. it is idempotent — a window showing at
  // least the minimum sliver comes back unchanged and setBounds is never
  // called — so these events cannot loop: a recovered window is fully
  // visible, and every later pass is a no-op.
  const ensureWindowVisible = () => {
    if (
      !mainWindow ||
      mainWindow.isDestroyed() ||
      !mainWindow.isVisible() ||
      mainWindow.isMinimized() ||
      mainWindow.isMaximized() ||
      mainWindow.isFullScreen()
    ) {
      return;
    }
    const bounds = mainWindow.getBounds();
    const areas = screen.getAllDisplays().map((display) => display.workArea);
    const next = ensureVisibleBounds(bounds, areas);
    if (
      next.x !== bounds.x ||
      next.y !== bounds.y ||
      next.width !== bounds.width ||
      next.height !== bounds.height
    ) {
      mainWindow.setBounds(next);
    }
  };

  const onDisplayGeometryChanged = () => {
    fitMinimumToDisplay();
    ensureWindowVisible();
  };

  mainWindow.on("resized", keepInsideWorkArea);
  mainWindow.on("moved", fitMinimumToDisplay);
  screen.on("display-metrics-changed", onDisplayGeometryChanged);
  screen.on("display-added", fitMinimumToDisplay);
  screen.on("display-removed", onDisplayGeometryChanged);
  mainWindow.once("closed", () => {
    screen.off("display-metrics-changed", onDisplayGeometryChanged);
    screen.off("display-added", fitMinimumToDisplay);
    screen.off("display-removed", onDisplayGeometryChanged);
  });
  keepInsideWorkArea();
  if (restoredBounds && windowState.get().maximized) {
    mainWindow.maximize();
    syncResizable();
  }
  const trackWindowState = () => windowState.track(mainWindowSnapshot);
  mainWindow.on("resize", trackWindowState);
  mainWindow.on("move", trackWindowState);
  mainWindow.on("maximize", trackWindowState);
  mainWindow.on("unmaximize", trackWindowState);
  mainWindow.on("close", () => windowState.flush(mainWindowSnapshot));
  mainWindow.on("minimize", () => {
    broadcastWindowState();
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send("window:minimized");
  });
  mainWindow.on("restore", () => {
    broadcastWindowState();
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send("window:restored");
    // a restore can land on bounds no display shows anymore (#356: the
    // window comes back from the overlay invisible, process alive) —
    // pull it back onto a connected display if so
    ensureWindowVisible();
  });
  mainWindow.on("hide", broadcastWindowState);
  mainWindow.on("show", broadcastWindowState);

  confineToApp(mainWindow.webContents);

  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    logger.error(
      "crash",
      `renderer process gone (reason: ${details.reason}, exitCode: ${details.exitCode})`,
    );
  });

  mainWindow.webContents.on("unresponsive", () => {
    logger.warn("window", "window is temporarily unresponsive");
  });

  mainWindow.webContents.on("responsive", () => {
    logger.info("window", "window became responsive");
  });

  mainWindow.webContents.on("console-message", (_event, level, message) => {
    const cleanMsg = message.replace(/%c/g, "").trim();
    if (!app.isPackaged) {
      bestEffort(() => {
        fs.appendFileSync(
          path.join(process.cwd(), "renderer.log"),
          `[${level}] ${cleanMsg}\n`,
        );
      });
    }
    if (level >= 3) {
      logger.error("renderer error", `${cleanMsg}`);
    } else if (level === 2) {
      logger.warn("renderer warn", `${cleanMsg}`);
    } else if (process.env.VITE_DEV_SERVER_URL) {
      logger.info("renderer", `${cleanMsg}`);
    }
  });

  const bundleErrorStamp = createBundleErrorStamp(
    {
      getVersionInfo: () => {
        const active = lineraveBundles?.getState().active ?? null;
        return {
          version: active?.bundleVersion || app.getVersion(),
          isOta: Boolean(active),
          sha256: active?.sha256 || null,
        };
      },
      // LINERAVE: upstream's OTA bundle manager is removed; the stamp
      // reports the app version plus our signed channel's active bundle.
      // Release updates run through electron-updater, a separate channel,
      // so the update half reads "latest" — the same value the disabled
      // manager's peekUpdate always short-circuited to in this fork.
      peekUpdate: async () => ({ kind: "latest" }),
    },
    { emit: (line) => mainWindow?.webContents.send("bundle:stamp", line) },
  );
  mainWindow.webContents.on("console-message", (_event, level) => {
    if (level >= 3) bundleErrorStamp.onRendererError();
  });
  mainWindow.on("closed", () => bundleErrorStamp.dispose());

  mainWindow.webContents.on("before-input-event", (_event, input) => {
    if (input.type === "keyDown") {
      if (
        input.key === "F12" ||
        ((input.control || input.meta) &&
          input.shift &&
          input.key.toLowerCase() === "i")
      ) {
        mainWindow?.webContents.toggleDevTools();
      }
    }
  });
  attachZoomControls(mainWindow, MIN_WINDOW_WIDTH, MIN_WINDOW_HEIGHT);

  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    // LINERAVE, deliberate: upstream awaits a network update check
    // (updateBeforeLaunch) before loading the first screen, so a hanging
    // fetch can leave the window blank forever. Upstream's OTA bundle
    // manager is removed in this fork (SA-1); this build loads the
    // built-in screen (or our own signed channel's staged frontend,
    // resolved below) directly.
    const embeddedIndex = path.join(RENDERER_DIST, "index.html");
    // LINERAVE STEP 3: our own signed bundle channel may have a verified
    // frontend staged/active — serve it; upstream's channel is removed.
    // resolveIndexPath() also performs rollback of a bundle
    // whose previous boot was never confirmed healthy.
    lineraveBundles = new LineraveBundleChannel({
      defaultRendererDist: RENDERER_DIST,
    });
    const lineraveIndex = lineraveBundles.resolveIndexPath();
    // LINERAVE STEP 3: a freshly applied bundle must prove a healthy
    // boot — loaded and still alive after a grace period, or closed
    // cleanly after loading — or the next launch rolls back to
    // last-good automatically (see linerave-bundle-channel.ts).
    let lineraveRendererLoaded = false;
    mainWindow.webContents.on("did-finish-load", () => {
      lineraveRendererLoaded = true;
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          lineraveBundles?.confirmBootHealthy();
        }
      }, 5_000);
    });
    mainWindow.on("closed", () => {
      if (lineraveRendererLoaded) lineraveBundles?.confirmBootHealthy();
    });
    void mainWindow.loadFile(lineraveIndex ?? embeddedIndex).catch(() => {});
  }

  mainWindow.once("ready-to-show", () => {
    mainWindow?.show();
    mainWindow?.focus();
  });

  mainWindow.webContents.on("did-start-loading", () => {
    deeplinkRendererReady = false;
  });

  mainWindow.on("closed", () => {
    poTokenService?.destroy();
    mainWindow = null;
    if (process.platform === "darwin") {
      overlayManager?.destroy();
    } else {
      shutdown.quit();
    }
  });

  touchBarManager?.setMainWindow(mainWindow);
  overlayManager?.setMainWindow(mainWindow);
  mainWindow.on("show", () => thumbar?.refresh());
  mainWindow.on("restore", () => thumbar?.refresh());
}

useChannelData(app);
applyStorageLocation();

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  logger.warn(
    "Liner",
    "another instance of Liner is already running in the background. Exiting development instance.\nTo run in development mode, please close the running Liner application first.",
  );
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    const raw = findDeeplinkArg(argv);
    if (shutdown.isQuitting()) {
      app.relaunch({
        args: process.argv.slice(1).filter((a) => !a.startsWith("--inspect")),
      });
      app.exit(0);
      return;
    }
    if (!mainWindow || mainWindow.isDestroyed()) {
      createWindow();
    } else {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
    if (raw) deliverDeeplink(parseDeeplink(raw));
  });

  app.on("open-url", (event, url) => {
    event.preventDefault();
    deliverDeeplink(parseDeeplink(url));
  });

  app.whenReady().then(() => {
    if (process.defaultApp && process.argv.length >= 2) {
      app.setAsDefaultProtocolClient(DEEP_LINK_SCHEME, process.execPath, [
        path.resolve(process.argv[1]!),
        ...devProfileArgs(),
      ]);
    } else {
      app.setAsDefaultProtocolClient(DEEP_LINK_SCHEME);
    }
    setupStorageLocation();
    const savedTracks = createSavedTrackLibrary();
    setupLocalTracks(savedTracks);
    setupSavedTracks(savedTracks);
    setupNetProbe();
    touchBarManager = new TouchBarManager(
      path.join(__dirname, "preload.cjs"),
      RENDERER_DIST,
    );
    touchBarManager.registerShortcut();

    const updateSleepBlocker = createSleepBlocker(powerSaveBlocker);
    keepPlaying = createKeepPlayingController(powerSaveBlocker);
    thumbar = new ThumbarController(
      () => mainWindow,
      (type) => {
        if (mainWindow && !mainWindow.isDestroyed())
          mainWindow.webContents.send("overlay:action", { type });
      },
    );
    onTrusted(
      "touchbar:update-state",
      (
        _event,
        state: {
          status: string;
          track?: unknown;
          djSessionActive?: boolean;
          keepPlayingWhenScreenOff?: boolean;
        },
      ) => {
        updateSleepBlocker(state.status);
        keepPlaying?.update({
          status: state.status,
          djSessionActive: state.djSessionActive === true,
          // The controller defaults to enabled and the renderer
          // always syncs the persisted value; `!== false` only
          // guards a hypothetical sync that lacks the field.
          keepPlayingEnabled: state.keepPlayingWhenScreenOff !== false,
        });
        poTokenService?.setPlaybackActive(
          state.status === "playing" || state.status === "loading",
        );
        thumbar?.update(state);
      },
    );

    overlayManager = new OverlayManager(
      path.join(__dirname, "preload.cjs"),
      RENDERER_DIST,
    );
    // NOTE: upstream's overlay manager no longer accepts an index-path
    // resolver; overlay windows load the embedded frontend even when
    // the signed bundle channel has a staged bundle active.
    overlayManager.setMainWindow(mainWindow);
    overlayManager.registerShortcut();
    overlayManager.registerMediaShortcuts();

    discordRpcManager = new DiscordRpcManager();
    poTokenService = new PoTokenService(path.join(__dirname, "preload.cjs"));
    onTrusted("window:presence", (event) => {
      if (event.sender !== mainWindow?.webContents) return;
      overlayManager?.noteMainPresence();
      poTokenService?.warm();
    });
    onTrusted("overlay:warm", (event) => {
      if (event.sender !== mainWindow?.webContents) return;
      overlayManager?.warmForMinimize();
    });

    const isHyprland = Boolean(
      process.env.HYPRLAND_INSTANCE_SIGNATURE ||
      process.env.XDG_CURRENT_DESKTOP?.toLowerCase().includes("hyprland") ||
      process.env.XDG_SESSION_DESKTOP?.toLowerCase().includes("hyprland"),
    );

    handleTrusted("window:minimize", () => {
      if (!mainWindow || mainWindow.isFullScreen() || isHyprland) return;
      mainWindow.minimize();
    });

    handleTrusted("window:toggle-maximize", () => {
      if (!mainWindow) return;
      if (process.platform === "darwin") {
        mainWindow.setFullScreen(!mainWindow.isFullScreen());
      } else {
        if (isWindowFullscreen()) {
          toggleWindowFullscreen();
        } else if (mainWindow.isMaximized()) {
          unmaximizeWindow();
        } else {
          maximizeWindow();
        }
      }
    });

    handleTrusted("window:toggle-fullscreen", () => {
      toggleWindowFullscreen();
    });

    handleTrusted("window:close", () => {
      mainWindow?.close();
    });

    handleTrusted("window:is-maximized", () => {
      return mainWindow?.isMaximized() ?? false;
    });

    handleTrusted("window:is-fullscreen", () => {
      return isWindowFullscreen();
    });

    handleTrusted("window:get-remember-bounds", () =>
      getWindowStateStore().remembers(),
    );

    handleTrusted("window:set-remember-bounds", (_event, enabled: unknown) => {
      const remember = enabled === true;
      getWindowStateStore().setRemember(
        remember,
        remember ? mainWindowSnapshot() : null,
      );
      return remember;
    });

    handleTrusted("app:get-version", () => {
      return app.getVersion();
    });

    registerAppIconIpc(() => mainWindow);

    registerPlaybackDeviceIpc();

    installSessionHooks();

    registerDownloadsIpc();

    registerCacheStorageIpc();

    let dragStartCursor: { x: number; y: number } | null = null;
    let dragging = false;
    let dragStartBounds: {
      x: number;
      y: number;
      width: number;
      height: number;
    } | null = null;

    const beginDrag = () => {
      if (!mainWindow) return;
      dragStartCursor = screen.getCursorScreenPoint();
      dragStartBounds = mainWindow.getBounds();
    };

    const winBuild =
      process.platform === "win32"
        ? Number(os.release().split(".")[2] ?? 0)
        : 0;
    const snapEnabled = winBuild >= 22000;
    const SNAP_RELEASE_PX = 24;
    let snapArmed = false;
    let snapDisplay: Display | null = null;
    const armSnap = (display: Display) => {
      snapArmed = true;
      snapDisplay = display;
    };

    const disarmSnap = () => {
      snapArmed = false;
      snapDisplay = null;
    };

    const settleSnap = () => {
      const display = snapEnabled && snapArmed ? snapDisplay : null;
      if (
        !display ||
        !mainWindow ||
        mainWindow.isDestroyed() ||
        mainWindow.isMaximized()
      ) {
        if (snapArmed) disarmSnap();
        return;
      }
      snapArmed = false;
      snapDisplay = null;
      const area = display.workArea;
      const from = mainWindow.getBounds();
      const parked = {
        ...from,
        x:
          from.width >= area.width
            ? area.x
            : Math.min(
                Math.max(from.x, area.x),
                area.x + area.width - from.width,
              ),
        y: Math.max(from.y, area.y),
      };
      if (parked.x !== from.x || parked.y !== from.y)
        mainWindow.setBounds(parked);
      mainWindow.maximize();
      syncResizable();
    };

    const trackSnap = (cursor: { x: number; y: number }) => {
      const display = screen.getDisplayNearestPoint(cursor);
      const holding =
        snapArmed &&
        snapDisplay?.id === display.id &&
        isInTopSnapZone(cursor, display.bounds, SNAP_RELEASE_PX);
      if (holding || isInTopSnapZone(cursor, display.bounds)) {
        if (!snapArmed || snapDisplay?.id !== display.id) armSnap(display);
      } else if (snapArmed) {
        disarmSnap();
      }
    };

    const restoreForDrag = () => {
      if (!mainWindow) return;
      const maximized = mainWindow.getBounds();
      const normal = mainWindow.getNormalBounds();
      const restoredSize =
        normal.width > 0 &&
        normal.height > 0 &&
        (normal.width < maximized.width || normal.height < maximized.height)
          ? normal
          : null;
      const targetUnderCursor = (size: { width: number; height: number }) =>
        restoreUnderCursor(maximized, size, screen.getCursorScreenPoint());
      mainWindow.unmaximize();
      mainWindow.setBounds(
        targetUnderCursor(restoredSize ?? mainWindow.getBounds()),
      );
      syncResizable();
      if (dragging) beginDrag();
    };

    const exitFullscreenForDrag = () => {
      if (!mainWindow) return;
      const full = mainWindow.getBounds();
      const size = fullscreenReturn?.bounds ?? full;
      const target = restoreUnderCursor(
        full,
        { width: size.width, height: size.height },
        screen.getCursorScreenPoint(),
      );
      fullscreenReturn = null;
      mainWindow.once("leave-full-screen", () => {
        if (!mainWindow || mainWindow.isDestroyed()) return;
        if (mainWindow.isMaximized()) mainWindow.unmaximize();
        mainWindow.setBounds(target);
        syncResizable();
        if (dragging) beginDrag();
      });
      mainWindow.setFullScreen(false);
    };

    onTrusted("window:drag-start", () => {
      if (!mainWindow) return;
      dragging = true;
      if (windowFullscreen) {
        const full = mainWindow.getBounds();
        const size = windowFullscreen.normal;
        leaveWindowFullscreen(
          restoreUnderCursor(
            full,
            { width: size.width, height: size.height },
            screen.getCursorScreenPoint(),
          ),
        );
        beginDrag();
        return;
      }
      if (mainWindow.isFullScreen()) {
        exitFullscreenForDrag();
        return;
      }
      if (mainWindow.isMaximized()) restoreForDrag();
      beginDrag();
    });

    onTrusted("window:drag-end", () => {
      dragging = false;
      dragStartCursor = null;
      dragStartBounds = null;
      if (snapEnabled) settleSnap();
    });

    onTrusted("window:drag-move", () => {
      if (!mainWindow || isWindowFullscreen()) return;
      if (mainWindow.isMaximized()) {
        restoreForDrag();
        beginDrag();
      }
      if (!dragStartCursor || !dragStartBounds) beginDrag();
      if (!dragStartCursor || !dragStartBounds) return;

      const cursor = screen.getCursorScreenPoint();
      const next = computeDragBounds(dragStartBounds, dragStartCursor, cursor);
      const cur = mainWindow.getBounds();
      if (
        next.x !== cur.x ||
        next.y !== cur.y ||
        next.width !== cur.width ||
        next.height !== cur.height
      ) {
        mainWindow.setBounds(next);
      }
      if (snapEnabled) trackSnap(cursor);
    });

    registerCoverIpc();

    const authSessions = registerAuthSessionIpc();
    registerPartyIpc(() => mainWindow);
    overlayManager?.bindAuthSource(
      () => Boolean(authSessions.get()),
      (listener) => authSessions.onChange(() => listener()),
    );

    createWindow();

    registerNetDiagnoseIpc();

    registerUpdaterIpc(() => mainWindow);

    // OTA bundle updater IPC handlers
    // Upstream's OTA bundle manager is removed in this fork. These
    // handlers keep answering the inactive shapes the renderer's
    // settings UI has always seen here (the disabled manager never
    // served an update), and the status handler reports our own
    // signed channel's active bundle, falling back to the app
    // version and embedded index.
    handleTrusted("bundle:check", async () => {
      return {
        available: false,
        error: "Bundle updater inactive (dev mode)",
      };
    });

    handleTrusted("bundle:download-and-install", async () => {
      return { success: false, error: "Bundle updater inactive (dev mode)" };
    });

    handleTrusted("bundle:hot-swap", () => {
      return false;
    });

    handleTrusted("bundle:rollback", () => {
      return false;
    });

    handleTrusted("bundle:get-status", () => {
      const active = lineraveBundles?.getState().active ?? null;
      return {
        appVersion: app.getVersion(),
        bundleVersion: active?.bundleVersion || app.getVersion(),
        isOta: Boolean(active),
        sha256: active?.sha256 || null,
        effectivePath:
          lineraveBundles?.getActiveIndexPath() ??
          path.join(RENDERER_DIST, "index.html"),
      };
    });

    // Our own signed bundle channel checks quietly on the same
    // cadence as the installer updater — shortly after launch, then
    // every 6 hours. It only ever stages a verified bundle for the
    // next launch; it never prompts and never swaps the running UI.
    if (app.isPackaged && !UPDATES_DISABLED) {
      setTimeout(() => {
        lineraveBundles?.checkInBackground().catch(() => {});
      }, 30_000);
      setInterval(
        () => {
          lineraveBundles?.checkInBackground().catch(() => {});
        },
        6 * 60 * 60 * 1000,
      );
    }

    app.on("activate", () => {
      if (
        !shutdown.isQuitting() &&
        BrowserWindow.getAllWindows().length === 0
      ) {
        createWindow();
      }
    });
  });
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    shutdown.quit();
  }
});

app.on("before-quit", () => shutdown.begin());
app.on("before-quit", () => keepPlaying?.release());
app.on("will-quit", () => shutdown.begin());

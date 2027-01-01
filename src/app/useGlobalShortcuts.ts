import { useEffect, useRef } from "react";
import { playerEngine } from "@/shared/playback/engine/playerEngine";
import { usePlayerStore } from "@/shared/playback/store/playerStore";
import { toVolumeGain, toVolumeLevel } from "@/shared/playback/engine/volume";
import { useShortcutsStore } from "@/shared/shortcuts/shortcutsStore";
import { matchesShortcut } from "@/shared/shortcuts/shortcutMatching";
import { stepVolumeLevel } from "@/shared/shortcuts/volumeStep";
import {
  isBlockingOverlayOpen,
  isKeyHandledByFocusedControl,
  isTypingTarget,
} from "@/shared/shortcuts/shortcutGuards";

const SEEK_STEP_MS = 5_000;
const DEFAULT_UNMUTE_LEVEL = 0.7;

const REPEATABLE_CODES = new Set([
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
]);

export interface GlobalShortcutsOptions {
  enabled?: boolean;
  // The search door (Interface S1): the overlay retired and the
  // binding now navigates to the dedicated search page.
  openSearchPage: () => void;
  rightPanelOpen: boolean;
  openRightPanel: () => void;
  closeRightPanel: () => void;
  fullscreenOpen: boolean;
  openFullscreen: () => void;
  closeFullscreen: () => void;
  // Focus mode (Interface Build 6): optional so existing callers
  // and tests need not know about it; AppFrame always passes them.
  focusOpen?: boolean;
  enterFocus?: () => void;
  exitFocus?: () => void;
  // The DJ stage's Escape slot (Note 26, named as owed in the
  // stage-engine seams report): optional for the same reason as
  // Focus; AppFrame always passes them. Ranked above
  // onEscapeFallback — the stage is the frame's topmost standing
  // surface and route-back is its floor — and below Focus, the
  // right panel and the fullscreen player, which are transient
  // layers that can sit over the stage and keep their first
  // claim on the key.
  stageOpen?: boolean;
  closeStage?: () => void;
  onEscapeFallback?: () => boolean;
}

export function useGlobalShortcuts(options: GlobalShortcutsOptions): void {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const lastUnmutedLevelRef = useRef(DEFAULT_UNMUTE_LEVEL);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const opts = optionsRef.current;
      if (opts.enabled === false) return;
      if (event.defaultPrevented) return;
      if (useShortcutsStore.getState().isRecording) return;

      // ignore shortcuts if window does not have focus
      if (
        typeof document !== "undefined" &&
        typeof document.hasFocus === "function" &&
        process.env.NODE_ENV !== "test" &&
        !document.hasFocus()
      ) {
        return;
      }

      const { code } = event;
      if (event.repeat && !REPEATABLE_CODES.has(code)) return;

      if (code === "Escape" || event.key === "Escape") {
        if (isBlockingOverlayOpen()) return;
        // Focus mode sits above everything else in the frame, so
        // its Escape outranks even Search: one gesture returns
        // everything exactly as it was (the annex's exit rule).
        if (opts.focusOpen && opts.exitFocus) {
          event.preventDefault();
          event.stopPropagation();
          opts.exitFocus();
          return;
        }
        if (opts.rightPanelOpen) {
          event.preventDefault();
          event.stopPropagation();
          opts.closeRightPanel();
          return;
        }
        if (opts.fullscreenOpen) {
          event.preventDefault();
          event.stopPropagation();
          opts.closeFullscreen();
          return;
        }
        // The DJ stage (Note 26): Escape is the guaranteed exit —
        // it lands regardless of focus or pointer state, which is
        // exactly what the stage's own Back pill cannot promise
        // while its pointer path is in doubt. Closing the stage is
        // a view act only (the mode store's proOpen); a running
        // session keeps playing untouched.
        if (opts.stageOpen && opts.closeStage) {
          event.preventDefault();
          event.stopPropagation();
          opts.closeStage();
          return;
        }
        if (opts.onEscapeFallback?.()) {
          event.preventDefault();
          event.stopPropagation();
        }
        return;
      }

      if (isTypingTarget(event.target)) return;
      if (isBlockingOverlayOpen()) return;
      if (isKeyHandledByFocusedControl(event.target, code)) return;

      const { mainApp } = useShortcutsStore.getState();

      if (matchesShortcut(event, mainApp.playPause)) {
        event.preventDefault();
        playerEngine.togglePlayPause();
        return;
      }

      if (matchesShortcut(event, mainApp.nextTrack)) {
        event.preventDefault();
        void playerEngine.skipNext();
        return;
      }

      if (matchesShortcut(event, mainApp.prevTrack)) {
        event.preventDefault();
        void playerEngine.skipPrevious();
        return;
      }

      if (matchesShortcut(event, mainApp.toggleFocusMode)) {
        event.preventDefault();
        // The doorway in reverse is also a way in from the
        // keyboard: the binding toggles Focus, under the same
        // loaded-track condition as the fullscreen doorway.
        if (opts.focusOpen) {
          opts.exitFocus?.();
        } else if (opts.enterFocus) {
          const { currentTrack, status } = usePlayerStore.getState();
          if (currentTrack !== null && status !== "idle") {
            opts.enterFocus();
          }
        }
        return;
      }

      if (matchesShortcut(event, mainApp.toggleFullscreen)) {
        event.preventDefault();
        if (opts.fullscreenOpen) {
          opts.closeFullscreen();
        } else {
          const { currentTrack, status } = usePlayerStore.getState();
          if (currentTrack !== null && status !== "idle") {
            opts.openFullscreen();
          }
        }
        return;
      }

      if (matchesShortcut(event, mainApp.toggleQueue)) {
        event.preventDefault();
        if (opts.rightPanelOpen) opts.closeRightPanel();
        else opts.openRightPanel();
        return;
      }

      if (matchesShortcut(event, mainApp.toggleMute)) {
        event.preventDefault();
        const level = toVolumeLevel(usePlayerStore.getState().volume);
        if (level > 0) {
          lastUnmutedLevelRef.current = level;
          playerEngine.setVolume(0);
        } else {
          playerEngine.setVolume(
            toVolumeGain(lastUnmutedLevelRef.current || DEFAULT_UNMUTE_LEVEL),
          );
        }
        return;
      }

      if (matchesShortcut(event, mainApp.search)) {
        event.preventDefault();
        opts.openSearchPage();
        return;
      }

      if (matchesShortcut(event, mainApp.seekBackward)) {
        event.preventDefault();
        const { positionMs } = usePlayerStore.getState();
        playerEngine.seek(Math.max(0, positionMs - SEEK_STEP_MS));
        return;
      }

      if (matchesShortcut(event, mainApp.seekForward)) {
        event.preventDefault();
        const { positionMs, durationMs } = usePlayerStore.getState();
        const upperBound =
          durationMs > 0 ? durationMs : positionMs + SEEK_STEP_MS;
        playerEngine.seek(Math.min(upperBound, positionMs + SEEK_STEP_MS));
        return;
      }

      const volumeDirection = matchesShortcut(event, mainApp.volumeUp)
        ? 1
        : matchesShortcut(event, mainApp.volumeDown)
          ? -1
          : 0;
      if (volumeDirection !== 0) {
        event.preventDefault();
        const { volumeStep, volumeHoldRepeats } = useShortcutsStore.getState();
        if (event.repeat && !volumeHoldRepeats) return;
        const level = toVolumeLevel(usePlayerStore.getState().volume);
        const nextLevel = stepVolumeLevel(level, volumeDirection, volumeStep);
        playerEngine.setVolume(toVolumeGain(nextLevel));
        if (nextLevel > 0) lastUnmutedLevelRef.current = nextLevel;
        return;
      }
    };

    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, []);
}

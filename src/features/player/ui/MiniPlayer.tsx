import { memo, useSyncExternalStore } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  Sidebar,
  SkipNext,
  SkipPrevious,
  MaximizeSquare3,
  PlaybackSpeed,
  Tuning2,
  Repeat,
  RepeatOne,
  Shuffle,
  VolumeCross,
  VolumeSmall,
  VolumeLoud,
} from "@solar-icons/react";
import { HeartFill, HeartLine, Text2Line } from "@mingcute/react";

import {
  PlayerMorphIcon,
  ICON_PLAY,
  ICON_PAUSE,
} from "@/shared/ui/morphPlayerIcons";

import { useOutputNear } from "@/shared/playback/link";
import { useSound } from "@/shared/playback/link/useSound";
import { usePlayerState } from "@/shared/playback/usePlayerState";
import { playerEngine } from "@/shared/playback/engine/playerEngine";
import {
  isRadioContext,
  nextRepeatMode,
} from "@/shared/playback/engine/radioMode";
import { useTranslation } from "@/languages";
import { useIsTrackLiked } from "@/shared/library/useIsTrackLiked";
import { useToggleTrackLike } from "@/shared/library/useLikedTracks";
import { usePlayerStore } from "@/shared/playback/store/playerStore";
import {
  FULL_VOLUME_LEVEL,
  toVolumeGain,
  toVolumeLevel,
} from "@/shared/playback/engine/volume";
import { VolumeColumn } from "./VolumeColumn";
import { DjModeButton } from "@/features/mixer/ui/DjModeButton";
import { DjProToggle } from "@/features/mixer/ui/DjProView";
import { SpeedPitchPicker } from "./SpeedPitchPicker";
import { DeviceIcon, OutputLabel, useRemoteOutput } from "./OutputDevice";
import { OutputPicker } from "./OutputPicker";
import { EqualizerPicker } from "./EqualizerPicker";
import { isEqActive } from "@/shared/playback/engine/equalizer";
import { TimelineSlider } from "./TimelineSlider";
import { requestLyricsViewOpen } from "./lyricsOpenIntent";
import { resolveBarExpanded, usePlayerBarSizeStore } from "./playerBarSize";
import {
  NOW_PLAYING_ARTWORK_LAYOUT_ID,
  NOW_PLAYING_MORPH_TRANSITION,
} from "./nowPlayingMorph";
import { useTheme } from "next-themes";
import { useCoverReady, loadCoverElement } from "@/shared/cover/coverArt";
import { CoverImage } from "@/entities/cover";
import { useHasPageBackdrop } from "@/shared/preferences/customizationStore";
import { ArtistAvatar, ArtistLink } from "@/entities/artist";
import { isLocalTrackId } from "@/shared/media/local";
import DropdownMenu from "@/shared/ui/DropdownMenu";
import { useSongMenuItems } from "../hooks/useSongMenuItems";

const PROGRESS_STEP_MS = 1000;
const PROGRESS_JUMP_TRANSITION =
  "transform 380ms cubic-bezier(0.22, 1, 0.36, 1)";

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      case b:
        h = (r - g) / d + 4;
        break;
    }
    h /= 6;
  }
  return [h, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  let r: number, g: number, b: number;
  if (s === 0) {
    r = g = b = l;
  } else {
    const hue2rgb = (p: number, q: number, t: number) => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r = hue2rgb(p, q, h + 1 / 3);
    g = hue2rgb(p, q, h);
    b = hue2rgb(p, q, h - 1 / 3);
  }
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}

function extractColorsFromCanvas(
  canvas: HTMLCanvasElement,
  isLight = false,
): {
  accentColor: string;
  accentColorSolid: string;
} {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    return {
      accentColor: "rgba(255, 255, 255, 0.12)",
      accentColorSolid: "rgb(255, 255, 255)",
    };
  }

  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  let totalWeight = 0;
  let weightedR = 0;
  let weightedG = 0;
  let weightedB = 0;
  let totalR = 0;
  let totalG = 0;
  let totalB = 0;
  const count = data.length / 4;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    totalR += r;
    totalG += g;
    totalB += b;

    const [, s, l] = rgbToHsl(r, g, b);
    if (l > 0.08 && l < 0.95 && s > 0.1) {
      const vibrancy = s * (1 - Math.abs(l - 0.5) * 1.5);
      const weight = Math.max(0.01, vibrancy * vibrancy);
      weightedR += r * weight;
      weightedG += g * weight;
      weightedB += b * weight;
      totalWeight += weight;
    }
  }

  let finalR = Math.round(
    totalWeight > 0.5 ? weightedR / totalWeight : totalR / count,
  );
  let finalG = Math.round(
    totalWeight > 0.5 ? weightedG / totalWeight : totalG / count,
  );
  let finalB = Math.round(
    totalWeight > 0.5 ? weightedB / totalWeight : totalB / count,
  );

  const [h, s, l] = rgbToHsl(finalR, finalG, finalB);

  if (isLight) {
    if (s < 0.12) {
      return {
        accentColor: "rgba(0, 0, 0, 0.045)",
        accentColorSolid: "rgb(30, 30, 30)",
      };
    }
    // Luminous vibrant tint for light theme card progress fill
    const tintL = 0.5;
    const tintS = Math.max(0.8, s);
    const [tintR, tintG, tintB] = hslToRgb(h, tintS, tintL);

    // Deep high-contrast tone for bottom timeline line
    const solidL = Math.max(0.36, Math.min(0.46, l > 0.55 ? 0.4 : l));
    const solidS = Math.max(0.75, s);
    const [solidR, solidG, solidB] = hslToRgb(h, solidS, solidL);

    return {
      accentColor: `rgba(${tintR}, ${tintG}, ${tintB}, 0.09)`,
      accentColorSolid: `rgb(${solidR}, ${solidG}, ${solidB})`,
    };
  }

  // If mostly achromatic / monochrome (black, white, or gray cover)
  if (s < 0.12) {
    return {
      accentColor:
        l < 0.5 ? "rgba(255, 255, 255, 0.14)" : "rgba(255, 255, 255, 0.09)",
      accentColorSolid: "rgb(255, 255, 255)",
    };
  }

  // Ensure high contrast and vibrant visibility on dark backgrounds
  const solidL = Math.max(0.65, Math.min(0.82, l < 0.45 ? 0.7 : l));
  const solidS = Math.max(0.7, s);
  const [solidR, solidG, solidB] = hslToRgb(h, solidS, solidL);

  const bgOpacity = l < 0.25 ? 0.22 : l < 0.5 ? 0.18 : 0.12;

  return {
    accentColor: `rgba(${solidR}, ${solidG}, ${solidB}, ${bgOpacity})`,
    accentColorSolid: `rgb(${solidR}, ${solidG}, ${solidB})`,
  };
}

export interface MiniPlayerProps {
  onQueueOpenChange?: (open: boolean) => void;
  onQueueToggle?: () => void;
  onFullscreenOpen?: () => void;
  embedded?: boolean;
}

const OUTPUT_SPRING = {
  type: "spring",
  stiffness: 520,
  damping: 41,
  mass: 0.8,
} as const;

const OUTPUT_SLIDE = {
  initial: { opacity: 0, width: 0 },
  animate: { opacity: 1, width: "auto" },
  exit: { opacity: 0, width: 0 },
  transition: { duration: 0.18, ease: "easeOut" },
} as const;

import { PlayerPopup, NO_PLACEMENT, type PopupPlacement } from "./PlayerPopup";

const reducedMotionQuery = window.matchMedia?.(
  "(prefers-reduced-motion: reduce)",
);

function subscribeReducedMotion(notify: () => void) {
  reducedMotionQuery?.addEventListener("change", notify);
  return () => reducedMotionQuery?.removeEventListener("change", notify);
}

function MiniPlayer({
  onQueueOpenChange,
  onQueueToggle,
  onFullscreenOpen,
  embedded = false,
}: MiniPlayerProps) {
  const player = usePlayerState();
  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    () => reducedMotionQuery?.matches ?? false,
  );
  const { t } = useTranslation();
  const { resolvedTheme } = useTheme();
  const isLight = resolvedTheme
    ? resolvedTheme === "light"
    : typeof document !== "undefined" &&
      document.documentElement.getAttribute("data-theme") === "light";
  const miniPlayerStyle = usePlayerStore((state) => state.miniPlayerStyle);
  // The engine's PlayerState does not carry boost availability; the
  // wheel's travel ceiling reads it from the store.
  const volumeBoostAvailable = usePlayerStore(
    (state) => state.volumeBoostAvailable,
  );
  const volumeCeiling = volumeBoostAvailable ? 1 : FULL_VOLUME_LEVEL;
  const usesRoundedStyle = !embedded && miniPlayerStyle === "rounded";
  const usesBackgroundProgress = true;
  const hasPageBackdrop = useHasPageBackdrop();
  const [accentColor, setAccentColor] = useState(
    isLight ? "rgba(0, 0, 0, 0.06)" : "rgba(255, 255, 255, 0.12)",
  );

  const [accentColorSolid, setAccentColorSolid] = useState(
    isLight ? "rgb(23, 23, 23)" : "rgb(255, 255, 255)",
  );

  const coverUrl = player.currentTrack?.coverUrl || "";

  useEffect(() => {
    if (!coverUrl) {
      setAccentColor(
        isLight ? "rgba(0, 0, 0, 0.06)" : "rgba(255, 255, 255, 0.12)",
      );
      setAccentColorSolid(isLight ? "rgb(23, 23, 23)" : "rgb(255, 255, 255)");
      return;
    }
    let active = true;
    void loadCoverElement(coverUrl).then((img) => {
      if (!active || !img) return;
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 64;
        canvas.height = 64;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, 64, 64);
        const { accentColor: ac, accentColorSolid: acs } =
          extractColorsFromCanvas(canvas, isLight);
        setAccentColor(ac);
        setAccentColorSolid(acs);
      } catch {
        setAccentColor(
          isLight ? "rgba(0, 0, 0, 0.06)" : "rgba(255, 255, 255, 0.12)",
        );
        setAccentColorSolid(isLight ? "rgb(23, 23, 23)" : "rgb(255, 255, 255)");
      }
    });
    return () => {
      active = false;
    };
  }, [coverUrl, isLight]);

  const extractAccentColor = useCallback(
    (img: HTMLImageElement) => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 64;
        canvas.height = 64;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, 64, 64);
        const { accentColor: ac, accentColorSolid: acs } =
          extractColorsFromCanvas(canvas, isLight);
        setAccentColor(ac);
        setAccentColorSolid(acs);
      } catch {
        setAccentColor(
          isLight ? "rgba(0, 0, 0, 0.06)" : "rgba(255, 255, 255, 0.12)",
        );
        setAccentColorSolid(isLight ? "rgb(23, 23, 23)" : "rgb(255, 255, 255)");
      }
    },
    [isLight],
  );

  const [volumeOpen, setVolumeOpen] = useState(false);
  const volumePinnedRef = useRef(false);
  const [volumePopupStyle, setVolumePopupStyle] = useState<React.CSSProperties>(
    { bottom: 52 },
  );
  const [speedOpen, setSpeedOpen] = useState(false);
  const [speedPopupStyle, setSpeedPopupStyle] = useState<React.CSSProperties>(
    {},
  );
  const [eqOpen, setEqOpen] = useState(false);
  const [eqPopupStyle, setEqPopupStyle] = useState<React.CSSProperties>({});
  const outputNear = useOutputNear();
  const remoteOutput = useRemoteOutput();
  const { sound, ready: soundReady } = useSound();
  const speedActive =
    Math.abs(sound.rate - 1) > 0.001 || Math.abs(sound.pitch) > 0.001;
  const [outputOpen, setOutputOpen] = useState(false);
  const [outputPopupPlacement, setOutputPopupPlacement] =
    useState<PopupPlacement>(NO_PLACEMENT);
  const outputPopupRef = useRef<HTMLDivElement>(null);
  const outputToggleRef = useRef<HTMLButtonElement>(null);
  const outputPillRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!outputNear) setOutputOpen(false);
  }, [outputNear]);
  useEffect(() => {
    if (soundReady) return;
    setEqOpen(false);
    setSpeedOpen(false);
  }, [soundReady]);
  const miniPlayerRootRef = useRef<HTMLDivElement>(null);
  const volumePopupRef = useRef<HTMLDivElement>(null);
  const volumeToggleRef = useRef<HTMLButtonElement>(null);
  const speedPopupRef = useRef<HTMLDivElement>(null);
  const speedToggleRef = useRef<HTMLButtonElement>(null);
  const eqPopupRef = useRef<HTMLDivElement>(null);
  const eqToggleRef = useRef<HTMLButtonElement>(null);
  const volumeHoverCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const [isVolumeDragging, setIsVolumeDragging] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);
  const pinnedBarSize = usePlayerBarSizeStore((state) => state.pinned);
  const reduceMotion = useReducedMotion();

  const currentTrack = player.currentTrack;
  // volumeLevel is slider travel (toVolumeLevel of the gain); the icon
  // thresholds run on gain percent, which is a different number now.
  const volumeLevel = toVolumeLevel(player.volume);
  const volumeGainPercent = Math.round(player.volume * 100);
  const isLocal = isLocalTrackId(currentTrack?.id);
  const isLiked = useIsTrackLiked(currentTrack?.id);
  const eqActive = isEqActive(sound.eq.on, sound.eq.gains);
  const toggleLike = useToggleTrackLike();

  const handleLikeToggle = useCallback(() => {
    if (!currentTrack) return;
    toggleLike(currentTrack.id);
  }, [currentTrack, toggleLike]);

  const durationMs =
    player.durationMs > 0
      ? player.durationMs
      : (player.currentTrack?.durationMs ?? 0);
  const progress =
    durationMs > 0
      ? Math.min(1, Math.max(0, player.positionMs / durationMs))
      : 0;

  const isPlaying = player.status === "playing";
  const secondProgress =
    isPlaying && durationMs > 0
      ? Math.min(
          1,
          (Math.floor(player.positionMs / PROGRESS_STEP_MS) + 1) *
            (PROGRESS_STEP_MS / durationMs),
        )
      : progress;
  const isLoading = player.status === "loading";
  const trackTitle = player.currentTrack?.title ?? t("player.nothing_playing");
  const trackArtists = player.currentTrack?.artists ?? t("player.choose_track");

  const isCoverLoaded = useCoverReady(coverUrl);

  const songMenuItems = useSongMenuItems({
    id: currentTrack?.id,
    title: currentTrack?.title ?? "",
    artists: currentTrack?.artists ?? "",
    artistId: currentTrack?.artistId,
    artistList: currentTrack?.artistList,
    coverUrl: currentTrack?.coverUrl ?? "",
    durationMs: currentTrack?.durationMs,
  });
  const trackMenuItems = useMemo(
    () =>
      songMenuItems.filter(
        (item) => item.id !== "like-track" && item.id !== "unlike-track",
      ),
    [songMenuItems],
  );
  const [trackMenuPosition, setTrackMenuPosition] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const handleTrackContextMenu = useCallback(
    (event: React.MouseEvent) => {
      if (!currentTrack || trackMenuItems.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      setTrackMenuPosition({ x: event.clientX, y: event.clientY });
    },
    [currentTrack, trackMenuItems.length],
  );

  const repeatIcon = useMemo(() => {
    if (player.repeat === "one")
      return <RepeatOne size={18} weight="Outline" />;
    return <Repeat size={18} weight="Outline" />;
  }, [player.repeat]);
  const repeatLabel = t(`player.repeat_${player.repeat}`);

  // "on" state for the shuffle / repeat toggles: the accent tint, but opaque, so
  // the progress fill sliding underneath never changes it. The opaque values are
  // the accent pre-composited at 20% over the toolbox's opaque bg-elevated
  // (dark #2F2364, light #FFFFFF); over the glass backdrop the translucent
  // accent reads directly. The toolbox pill itself stays opaque off-backdrop
  // for the same reason.
  const activeToggleClass = hasPageBackdrop
    ? "!bg-accent-primary/25 !text-accent-primary"
    : "!bg-[#D0EBE2] dark:!bg-[#32476D] !text-accent-primary";

  const iconButtonClass =
    "inline-flex h-[30px] w-[30px] items-center justify-center rounded-control text-text-secondary transition-colors duration-150 hover:bg-black/[0.05] dark:hover:bg-white/[0.09] hover:text-text-primary active:scale-[0.96] border-none bg-transparent cursor-pointer";

  const clearVolumeHoverTimer = useCallback(() => {
    if (volumeHoverCloseTimerRef.current) {
      clearTimeout(volumeHoverCloseTimerRef.current);
      volumeHoverCloseTimerRef.current = null;
    }
  }, []);

  const updateVolumePopupPosition = useCallback(() => {
    const toggle = volumeToggleRef.current;
    const root = miniPlayerRootRef.current;
    if (!toggle || !root) return;
    const toggleRect = toggle.getBoundingClientRect();
    const rootRect = root.getBoundingClientRect();
    const bar =
      toggle.closest<HTMLElement>(".bg-bg-toolbox") || toggle.parentElement;
    const barRect = bar?.getBoundingClientRect();

    const popupW = 46;
    const btnW = toggleRect.width;
    const right = rootRect.right - toggleRect.right + (btnW - popupW) / 2;
    const targetTop = barRect ? barRect.top : toggleRect.top;
    const bottom = rootRect.bottom - targetTop + 2;

    setVolumePopupStyle({
      right: Math.max(8, right),
      bottom: Math.round(bottom),
    });
  }, []);

  const handleVolumeMouseEnter = useCallback(() => {
    if (speedOpen || eqOpen) return;
    clearVolumeHoverTimer();
    updateVolumePopupPosition();
    setVolumeOpen(true);
  }, [clearVolumeHoverTimer, updateVolumePopupPosition, speedOpen, eqOpen]);

  const handleVolumeMouseLeave = useCallback(() => {
    clearVolumeHoverTimer();
    // Keep open while user is actively dragging the slider
    if (isVolumeDragging || volumePinnedRef.current) return;
    volumeHoverCloseTimerRef.current = setTimeout(() => {
      setVolumeOpen(false);
    }, 140);
  }, [clearVolumeHoverTimer, isVolumeDragging]);

  const handleVolumeWheel = useCallback(
    (e: React.WheelEvent) => {
      e.stopPropagation();
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.04 : -0.04;
      const nextLevel = Math.min(
        volumeCeiling,
        Math.max(0, volumeLevel + delta),
      );
      playerEngine.setVolume(toVolumeGain(nextLevel));
      setVolumeOpen(true);
      clearVolumeHoverTimer();
      if (volumePinnedRef.current) return;
      volumeHoverCloseTimerRef.current = setTimeout(() => {
        setVolumeOpen(false);
      }, 1200);
    },
    [clearVolumeHoverTimer, volumeCeiling, volumeLevel],
  );

  const handleVolumeDraggingChange = useCallback((dragging: boolean) => {
    setIsVolumeDragging(dragging);
  }, []);

  useEffect(() => {
    return () => {
      clearVolumeHoverTimer();
    };
  }, [clearVolumeHoverTimer]);

  useEffect(() => {
    if (!volumeOpen) {
      volumePinnedRef.current = false;
      return;
    }
    updateVolumePopupPosition();
  }, [volumeOpen, updateVolumePopupPosition]);

  // measured in the click handler, before the popup mounts: positioning it in an
  // effect afterwards moved it on its first open, and framer flew the active
  // preset / tab pills in from the unpositioned spot outside the card
  const popupStyleFor = (toggle: HTMLElement | null): React.CSSProperties => {
    const root = miniPlayerRootRef.current;
    if (!toggle || !root) return {};
    const toggleRect = toggle.getBoundingClientRect();
    const rootRect = root.getBoundingClientRect();
    const popupW = 300;
    const btnW = toggleRect.width;
    const right = rootRect.right - toggleRect.right + (btnW - popupW) / 2;
    return { right: Math.max(8, right) };
  };
  const popupPlacementFor = popupStyleFor as (
    toggle: HTMLElement | null,
  ) => PopupPlacement;

  const toggleOutput = (toggle: HTMLElement | null) => {
    setSpeedOpen(false);
    setEqOpen(false);
    onQueueOpenChange?.(false);
    if (!outputOpen) setOutputPopupPlacement(popupPlacementFor(toggle));
    setOutputOpen((prev) => !prev);
  };

  useEffect(() => {
    const onDocumentPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) {
        return;
      }

      if (volumeOpen) {
        const clickedVolumePopup = volumePopupRef.current?.contains(target);
        const clickedVolumeToggle = volumeToggleRef.current?.contains(target);
        if (!clickedVolumePopup && !clickedVolumeToggle) {
          clearVolumeHoverTimer();
          setVolumeOpen(false);
        }
      }

      if (speedOpen) {
        const clickedSpeedPopup = speedPopupRef.current?.contains(target);
        const clickedSpeedToggle = speedToggleRef.current?.contains(target);
        if (!clickedSpeedPopup && !clickedSpeedToggle) {
          setSpeedOpen(false);
        }
      }

      if (eqOpen) {
        const clickedEqPopup = eqPopupRef.current?.contains(target);
        const clickedEqToggle = eqToggleRef.current?.contains(target);
        if (!clickedEqPopup && !clickedEqToggle) {
          setEqOpen(false);
        }
      }

      if (
        outputOpen &&
        !outputPopupRef.current?.contains(target) &&
        !outputToggleRef.current?.contains(target) &&
        !outputPillRef.current?.contains(target)
      )
        setOutputOpen(false);
    };

    const onDocumentKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (volumeOpen) {
          event.preventDefault();
          event.stopPropagation();
          clearVolumeHoverTimer();
          setVolumeOpen(false);
        }
        if (speedOpen) {
          event.preventDefault();
          event.stopPropagation();
          setSpeedOpen(false);
        }
        if (eqOpen) {
          event.preventDefault();
          event.stopPropagation();
          setEqOpen(false);
        }
        if (outputOpen) {
          event.preventDefault();
          event.stopPropagation();
          setOutputOpen(false);
        }
      }
    };

    document.addEventListener("mousedown", onDocumentPointerDown, true);
    document.addEventListener("keydown", onDocumentKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onDocumentPointerDown, true);
      document.removeEventListener("keydown", onDocumentKeyDown, true);
    };
  }, [clearVolumeHoverTimer, eqOpen, outputOpen, speedOpen, volumeOpen]);

  const [scrubRatio, setScrubRatio] = useState<number | null>(null);
  const activeProgress = scrubRatio !== null ? scrubRatio : secondProgress;

  // anything other than the regular one-step tick (a new track, a seek, a
  // repeat) is a jump: it eases out quickly instead of crawling linearly
  const [shownProgress, setShownProgress] = useState(secondProgress);
  const [progressJumped, setProgressJumped] = useState(false);
  if (secondProgress !== shownProgress) {
    const delta = secondProgress - shownProgress;
    const step = durationMs > 0 ? PROGRESS_STEP_MS / durationMs : 0;
    setProgressJumped(delta < 0 || delta > step * 1.5);
    setShownProgress(secondProgress);
  }

  const popupOpen = volumeOpen || speedOpen || eqOpen;
  const expanded = embedded
    ? resolveBarExpanded({
        pinned: pinnedBarSize,
        hovered,
        focusWithin,
        popupOpen,
      })
    : false;

  return (
    <div
      ref={miniPlayerRootRef}
      className="relative h-[64px] w-full select-none"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocusWithin(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setFocusWithin(false);
        }
      }}
    >
      <AnimatePresence>
        {volumeOpen && (
          <motion.div
            key="volume-popup"
            ref={volumePopupRef}
            initial={{ opacity: 0, y: 8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.96, pointerEvents: "none" }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="absolute bottom-[52px] z-[99] w-[46px] rounded-item p-[4px] bg-surface-glass backdrop-blur-[16px] backdrop-saturate-150 ring-1 ring-inset ring-rim prevent-seek"
            style={volumePopupStyle}
            onPointerDown={(e) => e.stopPropagation()}
            onMouseEnter={clearVolumeHoverTimer}
            onMouseLeave={handleVolumeMouseLeave}
          >
            <div className="absolute inset-x-0 -bottom-[8px] top-0 pointer-events-auto" />

            <VolumeColumn onDraggingChange={handleVolumeDraggingChange} />
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {speedOpen && (
          <motion.div
            key="speed-popup"
            ref={speedPopupRef}
            initial={{ opacity: 0, y: 10, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.985 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className={`absolute ${embedded && expanded ? "bottom-[102px]" : "bottom-[74px]"} z-[92] w-[300px] rounded-item p-[16px] bg-surface-glass backdrop-blur-[16px] backdrop-saturate-150 ring-1 ring-inset ring-rim prevent-seek`}
            style={speedPopupStyle}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <SpeedPitchPicker onClose={() => setSpeedOpen(false)} />
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {eqOpen && (
          <motion.div
            key="eq-popup"
            ref={eqPopupRef}
            initial={{ opacity: 0, y: 10, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.985 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className={`absolute ${embedded && expanded ? "bottom-[102px]" : "bottom-[74px]"} z-[92] w-[300px] rounded-item p-[16px] bg-surface-glass backdrop-blur-[16px] backdrop-saturate-150 ring-1 ring-inset ring-rim prevent-seek`}
            style={eqPopupStyle}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <EqualizerPicker />
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {outputOpen && outputNear && (
          <PlayerPopup
            key="output-popup"
            popupRef={outputPopupRef}
            placement={outputPopupPlacement}
          >
            <OutputPicker />
          </PlayerPopup>
        )}
      </AnimatePresence>

      <div
        className={`${
          embedded
            ? "absolute inset-x-[12px] bottom-[8px] flex flex-col transition-[height] duration-[210ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
            : "relative mx-[12px] my-[4px] h-[56px]"
        } overflow-hidden cursor-pointer shadow-[0_18px_48px_-12px_rgba(0,0,0,0.55)] ${
          usesRoundedStyle
            ? "rounded-full border-[0.5px] border-border-tertiary bg-bg-primary"
            : embedded
              ? `rounded-full ring-1 ring-inset ring-rim ${
                  hasPageBackdrop
                    ? "bg-bg-glass backdrop-blur-[16px] backdrop-saturate-150"
                    : "bg-bg-primary"
                }`
              : "rounded-[24px] border-[0.5px] border-border-tertiary bg-bg-primary"
        }`}
        style={embedded ? { height: expanded ? 84 : 56 } : undefined}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const target = e.target as Element | null;
          if (
            !target ||
            target.closest?.(
              "button, a, input, [role='button'], [role='slider'], .prevent-seek",
            )
          ) {
            return;
          }
          const card = e.currentTarget;
          const rect = card.getBoundingClientRect();
          if (!rect.width || !durationMs) return;

          const calcRatio = (clientX: number) =>
            Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));

          const initialRatio = calcRatio(e.clientX);
          setScrubRatio(initialRatio);

          const onMove = (ev: PointerEvent) => {
            const r = calcRatio(ev.clientX);
            setScrubRatio(r);
          };

          const onUp = (ev: PointerEvent) => {
            const finalRatio = calcRatio(ev.clientX);
            setScrubRatio(null);
            playerEngine.seek(finalRatio * durationMs);
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
            window.removeEventListener("pointercancel", onUp);
          };

          window.addEventListener("pointermove", onMove);
          window.addEventListener("pointerup", onUp);
          window.addEventListener("pointercancel", onUp);
        }}
      >
        {usesBackgroundProgress && (
          <div
            className="absolute inset-0 z-0 pointer-events-none origin-left"
            style={{
              backgroundColor: accentColor,
              transform: `scaleX(${activeProgress})`,
              transition:
                scrubRatio !== null
                  ? "none"
                  : isPlaying && !progressJumped
                    ? `transform ${PROGRESS_STEP_MS}ms linear`
                    : PROGRESS_JUMP_TRANSITION,
            }}
          />
        )}

        {embedded ? null : (
          <div
            className={`absolute z-30 prevent-seek ${
              usesRoundedStyle
                ? "left-[18px] right-[18px] bottom-[2px]"
                : "left-[8px] right-[8px] bottom-[2px]"
            }`}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <TimelineSlider
              positionMs={player.positionMs}
              durationMs={durationMs}
              onSeek={(pos) => playerEngine.seek(pos)}
              size="xs"
              showTime
              fillColor={accentColorSolid || undefined}
              fillClassName={
                !accentColorSolid
                  ? isLight
                    ? "bg-text-primary"
                    : "bg-white"
                  : undefined
              }
              trackBg={
                isLight ? "rgba(0, 0, 0, 0.08)" : "rgba(255, 255, 255, 0.15)"
              }
              trackActiveBg={
                isLight ? "rgba(0, 0, 0, 0.16)" : "rgba(255, 255, 255, 0.32)"
              }
              className="!h-[14px]"
            />
          </div>
        )}
        <div
          className={`relative flex pointer-events-none ${
            embedded ? "h-[56px] shrink-0" : "h-full"
          } ${!embedded ? "pb-[14px]" : ""}`}
        >
          {/* Transport cluster — the reference capsule's left-hand
              group (Ref 29): shuffle, previous, the larger
              play/pause, next, repeat, in that order. */}
          <div
            className="flex h-full shrink-0 items-center gap-[2px] pl-[10px] pr-[4px] pointer-events-auto prevent-seek cursor-default"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              aria-label="Shuffle"
              title={
                player.shuffle
                  ? t("player.shuffle_on")
                  : t("player.shuffle_off")
              }
              className={`${iconButtonClass} ${
                player.shuffle ? activeToggleClass : ""
              }`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => playerEngine.setShuffle(!player.shuffle)}
            >
              <Shuffle size={18} weight="Outline" />
            </button>
            <button
              type="button"
              aria-label="Previous track"
              className={`${iconButtonClass} text-text-secondary hover:text-text-primary`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => {
                void playerEngine.skipPrevious();
              }}
              style={{ cursor: "pointer" }}
            >
              <SkipPrevious size={18} weight="Bold" />
            </button>
            <button
              type="button"
              aria-label={isPlaying ? "Pause" : "Play"}
              className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-full bg-btn-primary-bg text-btn-primary-text transition-all duration-150 ease-out hover:scale-105 active:scale-[0.96] border-none cursor-pointer shadow-sm"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => {
                void playerEngine.togglePlayPause();
              }}
              style={{ cursor: "pointer" }}
            >
              {/* keep the morph icon mounted through the loading state
                  (spinner overlays it) — swapping it out on "loading" would
                  remount MorphIcon when the track starts, which skips the
                  play -> pause morph animation. */}
              <span className="relative flex h-[18px] w-[18px] items-center justify-center">
                <span
                  className={`absolute inset-0 flex items-center justify-center ${
                    isLoading ? "opacity-0" : ""
                  } transition-transform ${
                    isPlaying ? "" : "translate-x-[0.5px]"
                  }`}
                >
                  <PlayerMorphIcon
                    icon={isPlaying ? ICON_PAUSE : ICON_PLAY}
                    size={18}
                  />
                </span>
                {isLoading && (
                  <span
                    className="absolute h-[18px] w-[18px] animate-spin rounded-full border-[2px] border-current border-t-transparent"
                    aria-label="Loading playback"
                  />
                )}
              </span>
            </button>
            <button
              type="button"
              aria-label="Next track"
              className={`${iconButtonClass} text-text-secondary hover:text-text-primary`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => {
                void playerEngine.skipNext();
              }}
              style={{ cursor: "pointer" }}
            >
              <SkipNext size={18} weight="Bold" />
            </button>
            <button
              type="button"
              aria-label={repeatLabel}
              title={repeatLabel}
              className={`${iconButtonClass} ${
                player.repeat !== "off" ? activeToggleClass : ""
              }`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() =>
                playerEngine.setRepeat(
                  // radio has no repeat-all: it refills instead of looping
                  nextRepeatMode(
                    player.repeat,
                    isRadioContext(player.playbackContext),
                  ),
                )
              }
            >
              {repeatIcon}
            </button>
          </div>

          <div
            className="relative flex h-full min-w-0 items-center gap-[12px] px-[6px] pointer-events-none cursor-default"
            onContextMenu={handleTrackContextMenu}
          >
            {trackMenuPosition && (
              <div className="absolute h-0 w-0 pointer-events-auto">
                <DropdownMenu
                  trigger={<span />}
                  items={trackMenuItems}
                  open
                  onOpenChange={(open) => {
                    if (!open) setTrackMenuPosition(null);
                  }}
                  position={trackMenuPosition}
                />
              </div>
            )}
            <motion.div
              layout
              layoutId={
                embedded && !reduceMotion
                  ? NOW_PLAYING_ARTWORK_LAYOUT_ID
                  : undefined
              }
              transition={NOW_PLAYING_MORPH_TRANSITION}
              role="button"
              tabIndex={0}
              aria-label="Open player"
              className={`relative h-[40px] w-[40px] shrink-0 overflow-hidden rounded-control bg-bg-elevated cursor-pointer pointer-events-auto prevent-seek ${
                coverUrl && !isCoverLoaded ? "animate-pulse" : ""
              }`}
              style={{ borderRadius: 8 }}
              onClick={onFullscreenOpen}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <CoverImage
                key={coverUrl}
                src={coverUrl}
                alt="Track artwork"
                width={40}
                height={40}
                priority
                draggable={false}
                onLoad={(e) => {
                  extractAccentColor(e.currentTarget as HTMLImageElement);
                }}
                className="h-[40px] w-[40px] object-cover rounded-control"
              />
            </motion.div>
            <div className="flex min-w-0 flex-col pointer-events-none">
              <p
                className="m-0 truncate text-[14px] font-medium text-text-primary flex items-center gap-[6px] pointer-events-none"
                style={{
                  lineHeight: "17px",
                  letterSpacing: "0",
                }}
              >
                <span
                  role="button"
                  tabIndex={0}
                  aria-label="Open player"
                  className="min-w-0 truncate cursor-pointer pointer-events-auto prevent-seek"
                  onClick={onFullscreenOpen}
                  onPointerDown={(e) => e.stopPropagation()}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onFullscreenOpen?.();
                    }
                  }}
                >
                  {trackTitle}
                </span>
              </p>
              <p
                className="m-0 mt-[2px] flex min-w-0 items-center gap-[5px] text-[13px] font-normal text-text-tertiary pointer-events-none"
                style={{
                  lineHeight: "15px",
                }}
              >
                {player.currentTrack?.explicit && (
                  <span className="inline-flex h-[14px] w-[14px] shrink-0 -translate-y-px items-center justify-center rounded-[3.5px] bg-fill-strong text-[8px] font-[600] leading-none text-text-secondary">
                    <span className="translate-y-[0.5px] [text-box:trim-both_cap_alphabetic]">
                      E
                    </span>
                  </span>
                )}
                {!isLocal && (
                  <ArtistAvatar
                    artistId={player.currentTrack?.artistId}
                    artistList={player.currentTrack?.artistList}
                    size={15}
                    className="-translate-y-px"
                  />
                )}
                <ArtistLink
                  name={trackArtists}
                  artistId={player.currentTrack?.artistId}
                  artistList={player.currentTrack?.artistList}
                  plain={isLocal}
                  className="text-text-tertiary pointer-events-auto"
                />
              </p>
            </div>
            {!isLocal && (
              <motion.button
                layout={reducedMotion ? false : "position"}
                layoutDependency={player.currentTrack?.id}
                transition={{ layout: { duration: 0.25, ease: "easeOut" } }}
                type="button"
                aria-label={isLiked ? "Unlike" : "Like"}
                className={`${iconButtonClass} shrink-0 transition-colors duration-150 pointer-events-auto prevent-seek ${
                  isLiked
                    ? "text-accent-primary"
                    : "text-text-secondary hover:text-text-primary"
                }`}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={handleLikeToggle}
                style={{ cursor: "pointer" }}
              >
                {isLiked ? <HeartFill size={20} /> : <HeartLine size={20} />}
              </motion.button>
            )}
          </div>

          <div className="ml-auto flex h-full shrink-0 items-center pr-[8px] pointer-events-none">
            <div
              className="flex items-center gap-[2px] pointer-events-auto prevent-seek cursor-default"
              onPointerDown={(e) => e.stopPropagation()}
            >
              <DjModeButton
                className={iconButtonClass}
                activeClassName={activeToggleClass}
              />
              <DjProToggle
                className={iconButtonClass}
                activeClassName={activeToggleClass}
              />
              <button
                ref={eqToggleRef}
                type="button"
                aria-label={t("player.equalizer")}
                title={t("player.equalizer")}
                disabled={!soundReady}
                className={`${iconButtonClass} disabled:opacity-40 disabled:cursor-not-allowed ${
                  eqOpen || eqActive ? activeToggleClass : ""
                }`}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => {
                  setVolumeOpen(false);
                  setSpeedOpen(false);
                  onQueueOpenChange?.(false);
                  if (!eqOpen)
                    setEqPopupStyle(popupStyleFor(eqToggleRef.current));
                  setEqOpen((prev) => !prev);
                }}
                style={{ cursor: soundReady ? "pointer" : "not-allowed" }}
              >
                <motion.div
                  animate={{
                    scale: eqOpen ? 1.08 : 1,
                  }}
                  transition={{ type: "spring", stiffness: 350, damping: 22 }}
                  className="flex items-center justify-center"
                >
                  <Tuning2 size={18} weight={eqActive ? "Bold" : "Outline"} />
                  {sound.eq.own && (
                    <span className="absolute -right-[2px] -top-[2px] h-[5px] w-[5px] rounded-full bg-accent-primary" />
                  )}
                </motion.div>
              </button>
              <button
                ref={speedToggleRef}
                type="button"
                aria-label={t("player.speed_pitch")}
                disabled={!soundReady}
                title={`${t("player.speed_pitch")}: x${sound.rate.toFixed(2)}`}
                className={`${iconButtonClass} disabled:opacity-40 disabled:cursor-not-allowed ${
                  speedOpen || speedActive ? activeToggleClass : ""
                }`}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => {
                  clearVolumeHoverTimer();
                  setVolumeOpen(false);
                  setEqOpen(false);
                  onQueueOpenChange?.(false);
                  if (!speedOpen)
                    setSpeedPopupStyle(popupStyleFor(speedToggleRef.current));
                  setSpeedOpen((prev) => !prev);
                }}
                style={{
                  cursor: soundReady ? "pointer" : "not-allowed",
                }}
              >
                <motion.div
                  animate={{
                    scale: speedOpen ? 1.08 : 1,
                  }}
                  transition={{ type: "spring", stiffness: 350, damping: 22 }}
                  className="flex items-center justify-center"
                >
                  <PlaybackSpeed
                    size={18}
                    weight={speedActive ? "Bold" : "Outline"}
                  />
                  {sound.own && (
                    <span className="absolute -right-[2px] -top-[2px] h-[5px] w-[5px] rounded-full bg-accent-primary" />
                  )}
                </motion.div>
              </button>
              <span
                className="mx-[3px] h-[16px] w-px bg-border-toolbox-divider"
                aria-hidden="true"
              />
              <button
                type="button"
                aria-label={t("player.lyrics_view.open")}
                title={t("player.lyrics_view.open")}
                className={iconButtonClass}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => {
                  setSpeedOpen(false);
                  setEqOpen(false);
                  setVolumeOpen(false);
                  if (currentTrack && onFullscreenOpen) {
                    // Land the Now Playing surface on its lyrics
                    // view (the one-shot intent it consumes on
                    // mount — see lyricsOpenIntent).
                    requestLyricsViewOpen();
                    onFullscreenOpen();
                  } else {
                    onFullscreenOpen?.();
                  }
                }}
                style={{ cursor: "pointer" }}
              >
                <Text2Line size={18} />
              </button>
              <button
                type="button"
                aria-label={t("player.queue")}
                title={t("player.queue")}
                className={iconButtonClass}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => {
                  setSpeedOpen(false);
                  setEqOpen(false);
                  setVolumeOpen(false);
                  onQueueToggle?.();
                }}
                style={{ cursor: "pointer" }}
              >
                <Sidebar size={18} weight="Outline" />
              </button>
              {/* as wide as what is in it: the buttons on the left slide over when the sound
                  moves to another device, so a short device name leaves no hole */}
              <div className="flex items-center justify-end">
                <AnimatePresence initial={false}>
                  {remoteOutput ? (
                    <motion.div
                      key="remote"
                      className="flex justify-end overflow-hidden"
                      {...OUTPUT_SLIDE}
                    >
                      <button
                        ref={outputPillRef}
                        type="button"
                        aria-label={remoteOutput.text}
                        title={remoteOutput.text}
                        aria-expanded={outputOpen}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={() => toggleOutput(outputPillRef.current)}
                        className="flex h-[30px] max-w-[126px] shrink-0 cursor-pointer items-center rounded-full border-none bg-black/[0.06] px-[11px] text-[13px] font-[500] text-accent-brand-text transition-colors duration-150 hover:bg-black/[0.1] dark:bg-white/[0.1] dark:hover:bg-white/[0.15]"
                      >
                        <OutputLabel
                          kind={remoteOutput.kind}
                          text={remoteOutput.name}
                          size={16}
                        />
                      </button>
                    </motion.div>
                  ) : (
                    <motion.div
                      key="here"
                      className="flex items-center justify-end gap-[4px] overflow-hidden"
                      {...OUTPUT_SLIDE}
                    >
                      <AnimatePresence initial={false}>
                        {outputNear && (
                          <motion.button
                            ref={outputToggleRef}
                            type="button"
                            initial={{ opacity: 0, scale: 0.6, width: 0 }}
                            animate={{ opacity: 1, scale: 1, width: 30 }}
                            exit={{ opacity: 0, scale: 0.6, width: 0 }}
                            transition={OUTPUT_SPRING}
                            aria-label={t("player.output.title")}
                            title={t("player.output.title")}
                            className={`${iconButtonClass} ${outputOpen ? activeToggleClass : ""}`}
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={() =>
                              toggleOutput(outputToggleRef.current)
                            }
                          >
                            <DeviceIcon size={18} />
                          </motion.button>
                        )}
                      </AnimatePresence>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
              <button
                type="button"
                aria-label={t("player.open_player")}
                title={t("player.open_player")}
                className={iconButtonClass}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => {
                  setSpeedOpen(false);
                  setEqOpen(false);
                  setVolumeOpen(false);
                  onFullscreenOpen?.();
                }}
              >
                <MaximizeSquare3 size={18} weight="Outline" />
              </button>
              <button
                ref={volumeToggleRef}
                type="button"
                aria-label="Volume"
                className={`${iconButtonClass} ${
                  volumeOpen ? "bg-bg-toolbox-active text-text-primary" : ""
                }`}
                onPointerDown={(e) => e.stopPropagation()}
                onMouseEnter={handleVolumeMouseEnter}
                onMouseLeave={handleVolumeMouseLeave}
                onWheel={handleVolumeWheel}
                onClick={(e) => {
                  e.stopPropagation();
                  clearVolumeHoverTimer();
                  if (volumeOpen && volumePinnedRef.current) {
                    setVolumeOpen(false);
                    return;
                  }
                  volumePinnedRef.current = true;
                  updateVolumePopupPosition();
                  setSpeedOpen(false);
                  setEqOpen(false);
                  onQueueOpenChange?.(false);
                  setVolumeOpen(true);
                }}
                style={{ cursor: "pointer" }}
              >
                {volumeGainPercent === 0 ? (
                  <VolumeCross size={18} weight="Outline" />
                ) : volumeGainPercent < 40 ? (
                  <VolumeSmall size={18} weight="Outline" />
                ) : (
                  <VolumeLoud size={18} weight="Outline" />
                )}
              </button>
            </div>
          </div>
        </div>

        {embedded && expanded && (
          <div
            className="prevent-seek relative z-30 flex h-[28px] shrink-0 items-center px-[18px]"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <TimelineSlider
              positionMs={player.positionMs}
              durationMs={durationMs}
              onSeek={(pos) => playerEngine.seek(pos)}
              size="xs"
              showTime
              fillColor={accentColorSolid || undefined}
              fillClassName={
                !accentColorSolid
                  ? isLight
                    ? "bg-text-primary"
                    : "bg-white"
                  : undefined
              }
              trackBg={
                isLight ? "rgba(0, 0, 0, 0.08)" : "rgba(255, 255, 255, 0.15)"
              }
              trackActiveBg={
                isLight ? "rgba(0, 0, 0, 0.16)" : "rgba(255, 255, 255, 0.32)"
              }
              className="!h-[14px]"
            />
          </div>
        )}
      </div>
    </div>
  );
}

export default memo(MiniPlayer);

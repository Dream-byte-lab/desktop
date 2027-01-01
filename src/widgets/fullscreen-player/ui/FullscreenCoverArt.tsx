import { MusicNote } from "@solar-icons/react";
import { motion, useReducedMotion } from "framer-motion";
import {
  NOW_PLAYING_ARTWORK_LAYOUT_ID,
  NOW_PLAYING_MORPH_TRANSITION,
} from "@/features/player/ui/nowPlayingMorph";
import { useCoverReady } from "@/shared/cover/coverArt";
import { CrossfadeCover } from "@/entities/cover";
import { cn } from "@/shared/lib";
import { usePlayerStore } from "@/shared/playback/store/playerStore";
import { useTrackTurn } from "@/shared/playback/useTrackTurn";

interface FullscreenCoverArtProps {
  sizes: string;
}

export function FullscreenCoverArt({ sizes }: FullscreenCoverArtProps) {
  const track = usePlayerStore((s) => s.currentTrack);
  const turn = useTrackTurn();
  const coverUrl = track?.coverUrl || "";
  const isCoverLoaded = useCoverReady(coverUrl);
  const reduceMotion = useReducedMotion();

  return (
    <motion.div
      layout
      layoutId={reduceMotion ? undefined : NOW_PLAYING_ARTWORK_LAYOUT_ID}
      transition={NOW_PLAYING_MORPH_TRANSITION}
      data-ambient-hole
      style={{ borderRadius: 12 }}
      className={cn(
        "relative aspect-square w-full shrink-0 overflow-hidden bg-black/20",
        coverUrl && !isCoverLoaded && "animate-pulse",
      )}
    >
      {coverUrl ? (
        <CrossfadeCover
          url={coverUrl}
          sizes={sizes}
          placeholder={false}
          unoptimized
          turn={turn}
          imageClassName="rounded-item object-cover"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center bg-white/5 text-white/40">
          <MusicNote size={64} />
        </div>
      )}
    </motion.div>
  );
}

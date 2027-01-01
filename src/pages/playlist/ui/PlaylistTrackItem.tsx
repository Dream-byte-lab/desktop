import { memo, useCallback } from "react";
import { LuCheck } from "react-icons/lu";
import { SongCardWithMenu } from "@/features/player";
import { playerEngine } from "@/shared/playback/engine/playerEngine";
import { usePlayerStore } from "@/shared/playback/store/playerStore";
import { isReorderDragActive } from "@/shared/hooks/useListReorder";
import type { Track } from "@/shared/types";

interface TrackItemProps {
  track: Track;
  playlistId?: string;
  editable?: boolean;
  playlistTitle: string;
  playlistCoverUrl: string;
  allTracks: Track[];
  style?: React.CSSProperties;
  showReorderHandle?: boolean;
  onGrabStart?: (e: React.PointerEvent<HTMLDivElement>) => void;
  highlight?: string;
  selectionMode?: boolean;
  selected?: boolean;
  onToggleSelect?: (e: React.MouseEvent) => void;
}

const PlaylistTrackItem = memo(function TrackItem({
  track,
  playlistId,
  editable,
  playlistTitle,
  playlistCoverUrl,
  allTracks,
  style,
  showReorderHandle,
  onGrabStart,
  highlight,
  selectionMode,
  selected,
  onToggleSelect,
}: TrackItemProps) {
  const isCurrent = usePlayerStore(
    (state) => state.currentTrack?.id === track.id,
  );
  const handlePlay = useCallback(() => {
    if (isReorderDragActive()) return;
    const context = playlistId ? `playlist:${playlistId}` : playlistTitle;
    playerEngine.playTrack(track, allTracks, context, playlistCoverUrl);
  }, [track, allTracks, playlistId, playlistTitle, playlistCoverUrl]);

  return (
    <div style={style} data-reorder-item className="flex items-center py-[2px]">
      {selectionMode ? (
        <button
          type="button"
          role="checkbox"
          aria-checked={Boolean(selected)}
          aria-label={track.title}
          onClick={(e) => {
            e.stopPropagation();
            onToggleSelect?.(e);
          }}
          className={`ml-[6px] flex h-[22px] w-[22px] shrink-0 cursor-pointer items-center justify-center rounded-[6px] border p-0 transition-colors ${
            selected
              ? "border-transparent bg-accent-primary text-white"
              : "border-border-primary bg-transparent text-transparent hover:border-text-secondary"
          }`}
        >
          <LuCheck size={14} />
        </button>
      ) : null}
      <div className="min-w-0 flex-1">
        <SongCardWithMenu
          id={track.id}
          className={`rounded-item transition-colors duration-150 ${
            isCurrent ? "bg-fill" : "bg-transparent hover:bg-fill-subtle"
          }`}
          title={track.title}
          artists={track.artists}
          artistId={track.artistId}
          artistList={track.artistList}
          coverUrl={track.coverUrl || playlistCoverUrl}
          playlistId={editable ? playlistId : undefined}
          playlistItemId={editable ? track.playlistItemId : undefined}
          playlistTitle={playlistTitle}
          showReorderHandle={showReorderHandle}
          onGrabStart={onGrabStart}
          highlight={highlight}
          duration={
            track.durationMs
              ? `${Math.floor(track.durationMs / 60000)}:${String(
                  Math.floor((track.durationMs % 60000) / 1000),
                ).padStart(2, "0")}`
              : undefined
          }
          durationMs={track.durationMs}
          explicit={track.explicit}
          onPlay={handlePlay}
        />
      </div>
    </div>
  );
});

export default PlaylistTrackItem;

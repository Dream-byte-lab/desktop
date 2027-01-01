import Button from "@/shared/ui/Button";
import DropdownMenu from "@/shared/ui/DropdownMenu";
import { useTranslation } from "@/languages";
import type { Track } from "@/shared/types";
import { orderPinnedFirst } from "@/features/library/lib/playlistIdentity";
import { trackSelectionKey } from "@/features/library/lib/trackSelection";
import type { PlaylistSelectionState } from "../model/usePlaylistSelection";

interface PlaylistSelectionBarProps {
  selection: PlaylistSelectionState;
  currentTracks: Track[];
  decodedId: string | null;
  isLikesMode: boolean;
  playlists: { id: string; title: string }[];
  pinnedIds: string[];
}

export function PlaylistSelectionBar({
  selection,
  currentTracks,
  decodedId,
  isLikesMode,
  playlists,
  pinnedIds,
}: PlaylistSelectionBarProps) {
  const { t } = useTranslation();
  const {
    selectedTracks,
    confirmingBulkRemove,
    setConfirmingBulkRemove,
    setSelectedKeys,
    exitSelection,
    handleBulkLike,
    handleBulkAdd,
    handleBulkRemove,
  } = selection;

  return (
    <div className="mb-[8px] flex flex-wrap items-center gap-[8px] px-[8px] py-[8px]">
      <span className="text-body font-[500] text-text-primary">
        {t("playlist.selected_count", {
          count: selectedTracks.length,
        }) || `${selectedTracks.length} selected`}
      </span>
      <Button
        variant="secondary"
        onClick={() =>
          setSelectedKeys(
            new Set(currentTracks.map((track) => trackSelectionKey(track))),
          )
        }
        disabled={currentTracks.length === 0}
        className="!h-[32px] !rounded-[9px] !border-0 px-[12px]"
      >
        {t("playlist.select_all") || "Select all"}
      </Button>
      <Button
        variant="secondary"
        onClick={() => setSelectedKeys(new Set())}
        disabled={selectedTracks.length === 0}
        className="!h-[32px] !rounded-[9px] !border-0 px-[12px]"
      >
        {t("playlist.clear_selection") || "Clear"}
      </Button>
      <DropdownMenu
        trigger={
          <Button
            variant="secondary"
            disabled={selectedTracks.length === 0}
            className="!h-[32px] !rounded-[9px] !border-0 px-[12px]"
          >
            {t("common.add_to_playlist")}
          </Button>
        }
        items={orderPinnedFirst(
          playlists.filter((playlist) => playlist.id !== decodedId),
          pinnedIds,
        ).map((playlist) => ({
          id: `bulk-add-${playlist.id}`,
          label: playlist.title,
          onClick: () => void handleBulkAdd(playlist.id, playlist.title),
        }))}
      />
      <Button
        variant="secondary"
        onClick={handleBulkLike}
        disabled={selectedTracks.length === 0}
        className="!h-[32px] !rounded-[9px] !border-0 px-[12px]"
      >
        {t("common.like")}
      </Button>
      {!isLikesMode && decodedId ? (
        confirmingBulkRemove ? (
          <>
            <span className="text-body text-text-secondary">
              {t("playlist.bulk_remove_confirm", {
                count: selectedTracks.length,
              }) ||
                `Remove ${selectedTracks.length} tracks from this playlist?`}
            </span>
            <Button
              variant="secondary"
              onClick={() => void handleBulkRemove()}
              className="!h-[32px] !rounded-[9px] !border-0 px-[12px] text-red-400"
            >
              {t("common.confirm")}
            </Button>
            <Button
              variant="secondary"
              onClick={() => setConfirmingBulkRemove(false)}
              className="!h-[32px] !rounded-[9px] !border-0 px-[12px]"
            >
              {t("common.cancel")}
            </Button>
          </>
        ) : (
          <Button
            variant="secondary"
            onClick={() => setConfirmingBulkRemove(true)}
            disabled={selectedTracks.length === 0}
            className="!h-[32px] !rounded-[9px] !border-0 px-[12px]"
          >
            {t("common.remove_from_playlist")}
          </Button>
        )
      ) : null}
      <Button
        variant="secondary"
        onClick={exitSelection}
        className="!h-[32px] !rounded-[9px] !border-0 px-[12px]"
      >
        {t("common.cancel")}
      </Button>
    </div>
  );
}

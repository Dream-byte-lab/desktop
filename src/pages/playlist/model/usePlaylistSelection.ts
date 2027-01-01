import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError } from "@/shared/api";
import { useToast } from "@/shared/ui";
import { useTranslation } from "@/languages";
import type { Track } from "@/shared/types";
import {
  useAddPlaylistTracks,
  useLikeTrack,
  useRemovePlaylistTracks,
} from "@/features/library";
import { useLikedTracks } from "@/shared/library/useLikedTracks";
import {
  applyRangeSelection,
  toggleSelectionKey,
  trackSelectionKey,
} from "@/features/library/lib/trackSelection";

interface PlaylistSelectionInput {
  decodedId: string | null;
  isLikesMode: boolean;
  currentTracks: Track[];
  visibleTracks: { track: Track; index: number }[];
}

/**
 * Multi-select with checkboxes and shift-range over the visible
 * order. Bulk actions reuse the existing mutations and their exact
 * toasts; there is deliberately no bare "like all" button — liking
 * happens only for an explicit selection, inside this mode.
 */
export function usePlaylistSelection({
  decodedId,
  isLikesMode,
  currentTracks,
  visibleTracks,
}: PlaylistSelectionInput) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { data: likesData } = useLikedTracks();
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const [confirmingBulkRemove, setConfirmingBulkRemove] = useState(false);
  const lastSelectedKeyRef = useRef<string | null>(null);
  const likeTrackBulk = useLikeTrack();
  const addTracksBulk = useAddPlaylistTracks();
  const removeTracksBulk = useRemovePlaylistTracks();

  useEffect(() => {
    setSelectionMode(false);
    setSelectedKeys(new Set());
    setConfirmingBulkRemove(false);
    lastSelectedKeyRef.current = null;
  }, [decodedId, isLikesMode]);

  useEffect(() => {
    setConfirmingBulkRemove(false);
  }, [selectedKeys]);

  const visibleKeys = useMemo(
    () => visibleTracks.map(({ track }) => trackSelectionKey(track)),
    [visibleTracks],
  );

  const handleToggleSelect = useCallback(
    (track: Track, event: React.MouseEvent) => {
      const key = trackSelectionKey(track);
      setSelectedKeys((previous) => {
        if (event.shiftKey && lastSelectedKeyRef.current) {
          return applyRangeSelection(
            previous,
            visibleKeys,
            lastSelectedKeyRef.current,
            key,
            !previous.has(key),
          );
        }
        return toggleSelectionKey(previous, key);
      });
      lastSelectedKeyRef.current = key;
    },
    [visibleKeys],
  );

  const selectedTracks = useMemo(
    () =>
      currentTracks.filter((track) =>
        selectedKeys.has(trackSelectionKey(track)),
      ),
    [currentTracks, selectedKeys],
  );

  const exitSelection = useCallback(() => {
    setSelectionMode(false);
    setSelectedKeys(new Set());
    setConfirmingBulkRemove(false);
    lastSelectedKeyRef.current = null;
  }, []);

  const likedIdSet = useMemo(
    () => new Set((likesData?.tracks ?? []).map((track) => track.id)),
    [likesData],
  );

  const handleBulkLike = useCallback(() => {
    const targets = selectedTracks.filter((track) => !likedIdSet.has(track.id));
    for (const track of targets) likeTrackBulk.mutate(track.id);
    if (targets.length > 0) {
      toast(
        t("playlist.bulk_liked", { count: targets.length }) ||
          `${targets.length} tracks liked`,
        "checkmark",
      );
    } else {
      toast(
        t("playlist.bulk_already_liked") ||
          "All selected tracks are already liked",
        "info",
      );
    }
    exitSelection();
  }, [selectedTracks, likedIdSet, likeTrackBulk, toast, t, exitSelection]);

  const handleBulkAdd = useCallback(
    async (targetId: string, targetTitle: string) => {
      let added = 0;
      let conflicts = 0;
      let failed = 0;
      for (const track of selectedTracks) {
        try {
          await addTracksBulk.mutateAsync({
            playlistId: targetId,
            trackId: track.id,
          });
          added += 1;
        } catch (error) {
          if (error instanceof ApiError && error.status === 409) {
            conflicts += 1;
          } else {
            failed += 1;
          }
        }
      }
      // Same feedback shapes as the single-track modal: success names
      // the playlist, an all-conflict run names the already-added
      // case, anything else is the plain failure toast.
      if (failed === 0 && conflicts === 0) {
        toast(t("common.added_to_playlist"), "checkmark", {
          description: targetTitle,
        });
      } else if (added === 0 && conflicts > 0 && failed === 0) {
        toast(t("common.track_already_in_playlist"), "error");
      } else if (added > 0) {
        toast(
          t("playlist.bulk_added_partial", {
            added,
            skipped: conflicts + failed,
          }) || `${added} tracks added, ${conflicts + failed} skipped`,
          "info",
          { description: targetTitle },
        );
      } else {
        toast(t("common.failed_add_playlist"), "error");
      }
      exitSelection();
    },
    [selectedTracks, addTracksBulk, toast, t, exitSelection],
  );

  const handleBulkRemove = useCallback(async () => {
    if (!decodedId || isLikesMode) return;
    const removed: Track[] = [];
    let failed = 0;
    for (const track of selectedTracks) {
      if (!track.playlistItemId) {
        failed += 1;
        continue;
      }
      try {
        await removeTracksBulk.mutateAsync({
          playlistId: decodedId,
          itemId: track.playlistItemId,
        });
        removed.push(track);
      } catch {
        failed += 1;
      }
    }
    if (removed.length > 0) {
      // Undo is honest with existing server semantics: re-adding a
      // removed track goes through the same add endpoint. Position in
      // the playlist is not restored (the API appends), which is why
      // the remove itself is confirm-first in the bar.
      toast(t("common.removed_from_playlist"), "info", {
        description:
          removed.length === 1 ? removed[0].title : `${removed.length} tracks`,
        action: {
          label: t("common.undo"),
          onClick: () => {
            void (async () => {
              for (const track of removed) {
                await addTracksBulk
                  .mutateAsync({ playlistId: decodedId, trackId: track.id })
                  .catch(() => undefined);
              }
            })();
          },
        },
      });
    }
    if (failed > 0 && removed.length === 0) {
      toast(t("common.failed_to_remove_track"), "error");
    }
    exitSelection();
  }, [
    decodedId,
    isLikesMode,
    selectedTracks,
    removeTracksBulk,
    addTracksBulk,
    toast,
    t,
    exitSelection,
  ]);

  return {
    selectionMode,
    setSelectionMode,
    selectedKeys,
    setSelectedKeys,
    selectedTracks,
    confirmingBulkRemove,
    setConfirmingBulkRemove,
    handleToggleSelect,
    exitSelection,
    handleBulkLike,
    handleBulkAdd,
    handleBulkRemove,
  };
}

export type PlaylistSelectionState = ReturnType<typeof usePlaylistSelection>;

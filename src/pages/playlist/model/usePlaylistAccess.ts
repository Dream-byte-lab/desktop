import { useCallback } from "react";
import type { usePlaylist, usePlaylistsList } from "@/entities/playlist";
import { usePlaylistCover } from "./library";
import { useTranslation } from "@/languages";
import { useToast } from "@/shared/ui";
import { api } from "@/shared/api";
import { buildShareUrl } from "@/shared/utils/share";
import type { PlaylistViewData } from "./playlistViewData";

type PlaylistDetail = ReturnType<typeof usePlaylist>["data"];
type PlaylistList = ReturnType<typeof usePlaylistsList>["data"];
type PlaylistSummary = NonNullable<PlaylistList>["playlists"][number];

interface PlaylistAccessInput {
  decodedId: string | null;
  isLikesMode: boolean;
  currentUserId: string | undefined;
  playlistDetail: PlaylistDetail;
  playlistList: PlaylistList;
  summary: PlaylistSummary | undefined;
  viewData: PlaylistViewData | null;
}

export function usePlaylistAccess({
  decodedId,
  isLikesMode,
  currentUserId,
  playlistDetail,
  summary,
  viewData,
}: PlaylistAccessInput) {
  const { t } = useTranslation();
  const { toast } = useToast();

  const canEdit =
    !isLikesMode &&
    (playlistDetail
      ? playlistDetail.ownerId === currentUserId
      : Boolean(summary));
  const isVisitor = !isLikesMode && !canEdit && Boolean(playlistDetail);
  const cover = usePlaylistCover(canEdit ? decodedId : null);
  const hasCustomCover =
    summary?.customCover ?? playlistDetail?.customCover ?? false;
  // Hide your own byline: a playlist you authored does not need an
  // "originally by" credit naming yourself.
  const authorCandidate = canEdit
    ? (playlistDetail?.author ?? summary?.author ?? null)
    : null;
  const originalAuthor =
    authorCandidate && authorCandidate.id !== currentUserId
      ? authorCandidate
      : null;

  // Sharing copies the link and makes the playlist public so the
  // link works; there is no separate visibility toggle or visitor
  // save-a-copy flow.
  const handleShare = useCallback(() => {
    if (typeof navigator !== "undefined" && navigator.clipboard && decodedId) {
      navigator.clipboard.writeText(buildShareUrl("playlist", decodedId));
      void api.setPlaylistVisibility(decodedId, true).catch(() => {});
      toast(t("common.link_copied"), "checkmark", {
        description: viewData?.title || undefined,
      });
    }
  }, [decodedId, viewData?.title, toast, t]);

  return {
    canEdit,
    isVisitor,
    cover,
    hasCustomCover,
    originalAuthor,
    handleShare,
  };
}

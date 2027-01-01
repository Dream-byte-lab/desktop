import { useAuthStore } from "@/entities/session";
import { userDisplayName } from "@/entities/user";
import { usePlaylist, usePlaylistsList } from "@/entities/playlist";
import { useLikedTracks } from "@/shared/library/useLikedTracks";
import { useLikesCover } from "./library";
import { statusOf } from "@/shared/api/http/failureKind";
import type { Track } from "@/shared/types";
import { useTranslation } from "@/languages";
import type { PlaylistPreview, PlaylistViewData } from "./playlistViewData";
import {
  LIKES_COVER_ID,
  useCustomCover,
  usePinnedPlaylistIds,
} from "@/features/library/lib/playlistIdentity";

export function usePlaylistSource(id: string | null) {
  const { t } = useTranslation();
  const isLikesMode = id === "likes";
  const currentUser = useAuthStore((state) => state.user);
  const likesOwnerName = userDisplayName(currentUser);
  const decodedId = id ? decodeURIComponent(id) : null;
  // Playlist identity: local custom cover + pin state for this
  // page's playlist (Liked Songs uses the reserved "likes" cover id).
  const identityCoverId = isLikesMode ? LIKES_COVER_ID : decodedId;
  const customCover = useCustomCover(identityCoverId);
  const pinnedIds = usePinnedPlaylistIds();
  const isPinned = decodedId ? pinnedIds.includes(decodedId) : false;

  const {
    data: playlistDetail,
    isLoading: playlistLoading,
    error: playlistError,
  } = usePlaylist(isLikesMode ? null : decodedId);

  const {
    data: likesData,
    isLoading: likesLoading,
    error: likesError,
  } = useLikedTracks(isLikesMode ? { limit: 1000, offset: 0 } : undefined);

  const loadFailed = isLikesMode
    ? likesError && likesData.tracks.length === 0
    : !playlistDetail &&
      playlistError !== undefined &&
      statusOf(playlistError) !== 404;

  const isLoading = isLikesMode ? likesLoading : playlistLoading;

  const { data: playlistList } = usePlaylistsList();
  const summary = isLikesMode
    ? undefined
    : playlistList?.playlists?.find((playlist) => playlist.id === decodedId);

  const viewData = ((): PlaylistViewData | null => {
    if (isLikesMode) {
      if (!likesData) return null;
      const tracks: Track[] = (likesData.tracks ?? []).map((track) => ({
        ...track,
        playCount: 0,
      }));
      return {
        title: t("playlist.liked_songs"),
        bio: "",
        countLabel: t("common.tracks", { count: tracks.length }),
        // A local custom cover for Liked Songs, when set, is the
        // hero art; otherwise the palette cover is used.
        coverUrl: customCover ?? "",
        coverUrls: customCover ? [customCover] : [],
        tracks,
        revision: 0,
      };
    }
    if (!playlistDetail) return null;
    const bio = playlistDetail.description?.trim() ?? "";
    return {
      title: playlistDetail.title || t("playlist.untitled_playlist"),
      bio,
      countLabel: t("common.tracks", { count: playlistDetail.trackCount }),
      // The summary carries the live custom-cover overlay (and,
      // after a reset, the restored derived covers) even when the
      // cached detail still holds an older overlay, so it wins
      // when present; the local identity cover wins over both.
      coverUrl:
        customCover ?? summary?.coverUrl ?? playlistDetail.coverUrl ?? "",
      coverUrls: customCover
        ? [customCover]
        : summary?.coverUrls?.length
          ? summary.coverUrls
          : (playlistDetail.coverUrls ??
            (playlistDetail.coverUrl ? [playlistDetail.coverUrl] : [])),
      tracks: playlistDetail.tracks,
      durationMs: playlistDetail.durationMs,
      revision: playlistDetail.revision,
    };
  })();

  const likesCover = useLikesCover();

  const preview: PlaylistPreview | undefined = isLikesMode
    ? {
        title: t("playlist.liked_songs"),
        subtitle: likesOwnerName || undefined,
        coverUrls: [],
      }
    : summary
      ? {
          title: summary.title || t("playlist.untitled_playlist"),
          subtitle: summary.description?.trim() || undefined,
          coverUrls:
            summary.coverUrls?.length > 0
              ? summary.coverUrls
              : summary.coverUrl
                ? [summary.coverUrl]
                : [],
        }
      : undefined;

  return {
    isLikesMode,
    decodedId,
    currentUser,
    likesOwnerName,
    playlistDetail,
    playlistList,
    summary,
    viewData,
    preview,
    likesCover,
    customCover,
    identityCoverId,
    pinnedIds,
    isPinned,
    loadFailed,
    isLoading,
  };
}

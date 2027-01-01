import { useCallback, useEffect, useState } from "react";
import {
  LuRadio,
  LuStepForward,
  LuListPlus,
  LuHeart,
  LuPlus,
  LuTrash2,
  LuFolderPlus,
  LuListMusic,
  LuEraser,
  LuEyeOff,
  LuUserX,
} from "react-icons/lu";
import { ShareForwardLine } from "@mingcute/react";
import type { DropdownMenuItem } from "@/shared/ui/DropdownMenu";
import { ApiError, type HiddenKind } from "@/shared/api";
import type { TrackArtist } from "@/shared/types";
import { playerEngine } from "@/shared/playback/engine/playerEngine";
import { usePlaylistsList } from "@/entities/playlist";
import { useToggleTrackLike } from "@/shared/library/useLikedTracks";
import { useIsTrackLiked } from "@/shared/library/useIsTrackLiked";
import { useModalStore } from "@/shared/library/modalStore";
import { useAddPlaylistTracks } from "@/features/library/hooks/useLibraryMutations";
import { useTranslation } from "@/languages";
import { showToast } from "@/shared/ui";
import { openShare } from "@/shared/share/shareStore";
import { isLocalTrackId } from "@/shared/media/local";
import { useIsTrackCached } from "@/shared/library/cached/hooks/useIsTrackCached";
import { removeTrackFromCache } from "@/shared/storage/manager/cacheManager";
import { hasStoredLyrics } from "@/shared/lyrics/store/lyricsLibrary";
import {
  firstArtist,
  isHiddenTrack,
  useHiddenStore,
} from "@/shared/playback/store/hiddenStore";

const CLOUD_ONLY_ITEMS = new Set([
  "start-radio",
  "like-track",
  "unlike-track",
  "add-to-playlist",
  "remove-from-playlist",
  "share",
  "hide-song",
  "hide-artist",
]);

/** quick-add entries carry their playlist id in the item id */
const QUICK_ADD_PREFIX = "quick-add-to-playlist:";

/** how many one-click playlist entries sit under "Add to playlist" */
const QUICK_ADD_LIMIT = 4;

export interface SongMenuContext {
  id?: string;
  title: string;
  artists: string;
  artistId?: string;
  artistList?: TrackArtist[];
  coverUrl: string;
  duration?: string;
  durationMs?: number;
  searchType?: "track" | "album" | "artist" | "playlist";
  totalTracks?: number;
  playlistId?: string;
  playlistItemId?: string;
  playlistTitle?: string;
  onRemoveFromQueue?: () => void;
  onRemoveFromDevice?: () => void;
}

export function useSongMenuItems(ctx: SongMenuContext): DropdownMenuItem[] {
  const { t } = useTranslation();
  const {
    id,
    title,
    artists,
    artistId,
    artistList,
    coverUrl,
    duration,
    durationMs,
    searchType,
    totalTracks,
    playlistId,
    playlistItemId,
    playlistTitle,
    onRemoveFromQueue,
    onRemoveFromDevice,
  } = ctx;

  const { data: playlistsData } = usePlaylistsList();

  const addPlaylistTrack = useAddPlaylistTracks();

  const toggleLike = useToggleTrackLike();

  const liked = useIsTrackLiked(id);

  const isTrack = searchType === "track" || !searchType;
  const audioCached = useIsTrackCached(isTrack ? id : undefined);
  const [lyricsStored, setLyricsStored] = useState(false);
  useEffect(() => {
    if (!id || !isTrack) {
      setLyricsStored(false);
      return;
    }
    let live = true;
    void hasStoredLyrics(id).then((stored) => {
      if (live) setLyricsStored(stored);
    });
    return () => {
      live = false;
    };
  }, [id, isTrack]);
  const cached = audioCached || lyricsStored;
  const signedIn = useHiddenStore((state) => state.userId !== null);
  const hiddenItems = useHiddenStore((state) => state.items);
  const artist = firstArtist(artists);

  const hideFromRecommendations = useCallback(
    async (kind: HiddenKind) => {
      if (!id) return;
      try {
        const item = await useHiddenStore
          .getState()
          .hide(kind, { id, title, artist, durationMs, coverUrl });
        playerEngine.dropHidden();
        const message =
          kind === "artist" ? "common.hidden_artist" : "common.hidden_song";
        showToast(t(message), "checkmark", {
          description: t("common.hidden_hint"),
          action: {
            label: t("common.undo"),
            onClick: () => void useHiddenStore.getState().restore(item.id),
          },
        });
      } catch {
        showToast(t("common.hide_failed"), "error");
      }
    },
    [id, title, artist, durationMs, coverUrl, t],
  );

  const recommendAgain = useCallback(
    (hiddenId: string) => {
      void useHiddenStore
        .getState()
        .restore(hiddenId)
        .then(() =>
          showToast(t("common.recommended_again"), "checkmark", {
            description: artists ? `${title} — ${artists}` : title,
          }),
        )
        .catch(() => showToast(t("common.hide_failed"), "error"));
    },
    [t, title, artists],
  );

  const hideItems = useCallback((): DropdownMenuItem[] => {
    if (!signedIn || !id || !artist) return [];
    const hiddenAs = (kind: HiddenKind) =>
      hiddenItems.find(
        (item) =>
          item.kind === kind && isHiddenTrack({ id, title, artists }, [item]),
      );
    const song = hiddenAs("track");
    const byArtist = hiddenAs("artist");
    return [
      {
        id: "hide-song",
        label: song
          ? t("common.recommend_song_again")
          : t("common.dont_recommend_song"),
        icon: <LuEyeOff size={15} />,
        onClick: () =>
          song
            ? recommendAgain(song.id)
            : void hideFromRecommendations("track"),
      },
      {
        id: "hide-artist",
        label: byArtist
          ? t("common.recommend_artist_again")
          : t("common.dont_recommend_artist"),
        icon: <LuUserX size={15} />,
        onClick: () =>
          byArtist
            ? recommendAgain(byArtist.id)
            : void hideFromRecommendations("artist"),
      },
    ];
  }, [
    signedIn,
    id,
    title,
    artists,
    artist,
    hiddenItems,
    recommendAgain,
    hideFromRecommendations,
    t,
  ]);

  const handleRemoveFromCache = useCallback(() => {
    if (!id) return;
    void removeTrackFromCache(id).then(() => {
      setLyricsStored(false);
      playerEngine.refreshLyricsOf(new Set([id]));
      showToast(t("common.removed_from_cache"), "checkmark", {
        description: artists ? `${title} — ${artists}` : title,
      });
    });
  }, [id, title, artists, t]);

  const handleLike = useCallback(() => {
    if (!id) return;
    toggleLike(id);
  }, [id, toggleLike]);

  const handleShare = useCallback(() => {
    if (!id) return;
    openShare({
      kind: searchType || "track",
      itemId: id,
      title,
      subtitle: artists,
      artworkUrl: coverUrl,
    });
  }, [id, searchType, title, artists, coverUrl]);

  // One-click add with exactly the AddToPlaylist modal's feedback: success
  // names the playlist, a 409 names the track, anything else is the plain
  // failure toast. Uses the same mutation the modal uses.
  const handleQuickAddToPlaylist = useCallback(
    async (playlistId: string, playlistTitle: string) => {
      if (!id) return;
      try {
        await addPlaylistTrack.mutateAsync({ playlistId, trackId: id });
        showToast(t("common.added_to_playlist"), "checkmark", {
          description: playlistTitle,
        });
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) {
          showToast(t("common.track_already_in_playlist"), "error", {
            description: title,
          });
        } else {
          showToast(t("common.failed_add_playlist"), "error");
        }
      }
    },
    [id, title, addPlaylistTrack, t],
  );

  // Quick-add: the most recently updated playlists, one click, no modal
  // round-trip. LibraryPlaylistSummary.updatedAt is a real recency signal,
  // so a copy is sorted by it (stable: equal or unparseable timestamps keep
  // the server list's order). While the list is loading playlistsData is
  // still the empty list, and with no track id there is nothing to add —
  // both yield no entries. `excludePlaylistId` drops one playlist from the
  // candidates before the cap is applied (the playlist-context branch uses
  // it for the playlist the track already sits in, whose add is a
  // guaranteed 409); the non-playlist branch passes nothing and excludes
  // nothing.
  const buildQuickAddItems = useCallback(
    (excludePlaylistId?: string): DropdownMenuItem[] => {
      if (!id) return [];
      return [...(playlistsData?.playlists ?? [])]
        .filter((playlist) => playlist.id !== excludePlaylistId)
        .sort(
          (a, b) =>
            (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0),
        )
        .slice(0, QUICK_ADD_LIMIT)
        .map((playlist) => ({
          id: `${QUICK_ADD_PREFIX}${playlist.id}`,
          label: playlist.title,
          icon: <LuListMusic size={15} />,
          onClick: () => handleQuickAddToPlaylist(playlist.id, playlist.title),
        }));
    },
    [id, playlistsData, handleQuickAddToPlaylist],
  );

  const buildMenu = useCallback((): DropdownMenuItem[] => {
    const isTrack = searchType === "track" || !searchType;

    if (isTrack) {
      if (playlistId) {
        const quickItems = buildQuickAddItems(playlistId);
        return [
          {
            id: "start-radio",
            label: t("common.start_radio"),
            icon: <LuRadio size={15} />,
            onClick: () => {
              if (!id) return;
              void playerEngine.startRadioStation({
                id,
                title,
                artists,
                artistId,
                artistList,
                coverUrl,
                durationMs: durationMs ?? 0,
                playCount: 0,
              });
            },
          },
          {
            id: "play-next",
            label: t("common.play_next"),
            icon: <LuStepForward size={15} />,
            onClick: () => {
              if (!id) return;
              playerEngine.playNext({
                id,
                title,
                artists,
                artistId,
                artistList,
                coverUrl,
                durationMs: durationMs ?? 0,
                playCount: 0,
              });
            },
          },
          {
            id: "add-to-queue",
            label: t("common.add_to_queue"),
            icon: <LuListPlus size={15} />,
            onClick: () => {
              if (!id) return;
              playerEngine.addToQueue({
                id,
                title,
                artists,
                artistId,
                artistList,
                coverUrl,
                durationMs: durationMs ?? 0,
                playCount: 0,
              });
              showToast(t("common.added_to_queue"), "checkmark", {
                description: artists ? `${title} — ${artists}` : title,
              });
            },
          },
          {
            id: liked ? "unlike-track" : "like-track",
            label: liked ? t("common.unlike") : t("common.like"),
            icon: (
              <LuHeart
                size={15}
                className={
                  liked
                    ? "fill-accent-brand-text text-accent-brand-text"
                    : "text-text-secondary"
                }
              />
            ),
            onClick: handleLike,
          },
          // The modal picker stays only when there is nothing to
          // quick-add to; quick items replace it when they exist.
          ...(quickItems.length === 0
            ? [
                {
                  id: "add-to-playlist",
                  label: t("common.add_to_playlist"),
                  icon: <LuPlus size={15} />,
                  onClick: () => {
                    if (!id) return;
                    useModalStore.getState().openAddToPlaylist({
                      id,
                      title,
                      artists,
                      coverUrl,
                      duration,
                      playlists: playlistsData?.playlists ?? [],
                    });
                  },
                },
              ]
            : []),
          {
            id: "share",
            label: t("common.share"),
            icon: <ShareForwardLine size={15} />,
            onClick: handleShare,
          },
          // Quick-add sits where the modal item would conceptually sit:
          // adds grouped together, the destructive remove stays last. The
          // containing playlist is excluded — the track is already in it.
          ...quickItems,
          ...hideItems(),
          {
            id: "remove-from-playlist",
            label: t("common.remove_from_playlist"),
            icon: <LuTrash2 size={15} />,
            danger: true,
            onClick: () => {
              if (!id) return;
              useModalStore.getState().openRemoveFromPlaylist({
                trackId: id,
                playlistItemId,
                trackTitle: title,
                trackArtists: artists,
                trackCoverUrl: coverUrl,
                playlistId,
                playlistTitle,
              });
            },
          },
        ];
      }

      return [
        {
          id: "start-radio",
          label: t("common.start_radio"),
          icon: <LuRadio size={15} />,
          onClick: () => {
            if (!id) return;
            void playerEngine.startRadioStation({
              id,
              title,
              artists,
              artistId,
              artistList,
              coverUrl,
              durationMs: durationMs ?? 0,
              playCount: 0,
            });
          },
        },
        {
          id: "play-next",
          label: t("common.play_next"),
          icon: <LuStepForward size={15} />,
          onClick: () => {
            if (!id) return;
            playerEngine.playNext({
              id,
              title,
              artists,
              artistId,
              artistList,
              coverUrl,
              durationMs: durationMs ?? 0,
              playCount: 0,
            });
          },
        },
        {
          id: "add-to-queue",
          label: t("common.add_to_queue"),
          icon: <LuListPlus size={15} />,
          onClick: () => {
            if (!id) return;
            playerEngine.addToQueue({
              id,
              title,
              artists,
              artistId,
              artistList,
              coverUrl,
              durationMs: durationMs ?? 0,
              playCount: 0,
            });
            showToast(t("common.added_to_queue"), "checkmark", {
              description: artists ? `${title} — ${artists}` : title,
            });
          },
        },
        {
          id: liked ? "unlike-track" : "like-track",
          label: liked ? t("common.unlike") : t("common.like"),
          icon: (
            <LuHeart
              size={15}
              className={
                liked
                  ? "fill-accent-brand-text text-accent-brand-text"
                  : "text-text-secondary"
              }
            />
          ),
          onClick: handleLike,
        },
        {
          id: "add-to-playlist",
          label: t("common.add_to_playlist"),
          icon: <LuPlus size={15} />,
          onClick: () => {
            if (!id) return;
            useModalStore.getState().openAddToPlaylist({
              id,
              title,
              artists,
              coverUrl,
              duration,
              playlists: playlistsData?.playlists ?? [],
            });
          },
        },
        ...buildQuickAddItems(),
        {
          id: "share",
          label: t("common.share"),
          icon: <ShareForwardLine size={15} />,
          onClick: handleShare,
        },
        ...hideItems(),
        ...(onRemoveFromQueue
          ? [
              {
                id: "remove-from-queue",
                label: t("common.remove_from_queue"),
                icon: <LuTrash2 size={15} />,
                danger: true,
                onClick: onRemoveFromQueue,
              },
            ]
          : []),
      ];
    }

    return [
      {
        id: "add-to-library",
        label: t("common.add_to_library"),
        icon: <LuFolderPlus size={15} />,
        onClick: () => {
          if (!id) return;
          useModalStore.getState().openAddToLibrary({
            id,
            title,
            coverUrl,
            type: (searchType as "album" | "artist" | "playlist") || "album",
            subtitle: artists,
            totalTracks,
          });
        },
      },
      {
        id: "share",
        label: t("common.share"),
        icon: <ShareForwardLine size={15} />,
        onClick: handleShare,
      },
    ];
  }, [
    id,
    title,
    artists,
    artistId,
    artistList,
    coverUrl,
    duration,
    durationMs,
    searchType,
    totalTracks,
    playlistId,
    playlistItemId,
    playlistTitle,
    onRemoveFromQueue,
    liked,
    handleLike,
    handleShare,
    buildQuickAddItems,
    hideItems,
    playlistsData,
    t,
  ]);

  const items = buildMenu();
  if (!isLocalTrackId(id)) {
    if (!cached) return items;
    const removeFromCacheItem: DropdownMenuItem = {
      id: "remove-from-cache",
      label: t("common.remove_from_cache"),
      icon: <LuEraser size={15} />,
      onClick: handleRemoveFromCache,
    };
    const firstDanger = items.findIndex((item) => item.danger);
    if (firstDanger === -1) return [...items, removeFromCacheItem];
    return [
      ...items.slice(0, firstDanger),
      removeFromCacheItem,
      ...items.slice(firstDanger),
    ];
  }
  const deviceItems = items.filter(
    (item) =>
      !CLOUD_ONLY_ITEMS.has(item.id) && !item.id.startsWith(QUICK_ADD_PREFIX),
  );
  if (!onRemoveFromDevice) return deviceItems;
  return [
    ...deviceItems,
    {
      id: "remove-from-device",
      label: t("library.local.remove"),
      icon: <LuTrash2 size={15} />,
      danger: true,
      onClick: onRemoveFromDevice,
    },
  ];
}

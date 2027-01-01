import { More1Fill, ShareForwardLine } from "@mingcute/react";
import {
  LuImage,
  LuImageOff,
  LuPencil,
  LuPin,
  LuRotateCcw,
  LuTrash2,
  LuText,
} from "react-icons/lu";
import Button from "@/shared/ui/Button";
import DropdownMenu from "@/shared/ui/DropdownMenu";
import { HERO_BUTTON_CLASS, HERO_GLASS_BUTTON_CLASS } from "@/shared/ui";
import { useModalStore } from "@/shared/library/modalStore";
import { useTranslation } from "@/languages";

interface PlaylistMoreMenuProps {
  decodedId: string | null;
  playlistTitle: string;
  playlistCoverUrl: string;
  isLikesMode: boolean;
  canEdit: boolean;
  isPinned: boolean;
  hasCustomCover: boolean;
  hasLocalCover: boolean;
  cover: { pick: () => void; remove: () => Promise<void> | void };
  onRename: () => void;
  onEditDescription: () => void;
  onShare: () => void;
  onTogglePin: () => void;
  onChangeLocalCover: () => void;
  onResetLocalCover: () => void;
}

export function PlaylistMoreMenu({
  decodedId,
  playlistTitle,
  playlistCoverUrl,
  isLikesMode,
  canEdit,
  isPinned,
  hasCustomCover,
  hasLocalCover,
  cover,
  onRename,
  onEditDescription,
  onShare,
  onTogglePin,
  onChangeLocalCover,
  onResetLocalCover,
}: PlaylistMoreMenuProps) {
  const { t } = useTranslation();
  return (
    <DropdownMenu
      trigger={
        <Button
          variant="secondary"
          className={`${HERO_BUTTON_CLASS} ${HERO_GLASS_BUTTON_CLASS} !w-[52px] !p-0 text-text-primary`}
          title={t("common.more")}
        >
          <More1Fill size={20} />
        </Button>
      }
      items={[
        ...(!isLikesMode && canEdit
          ? [
              {
                id: "rename",
                icon: <LuPencil size={15} />,
                label: t("common.rename"),
                onClick: onRename,
              },
              {
                id: "edit-description",
                icon: <LuText size={15} />,
                label: t("common.edit_description"),
                onClick: onEditDescription,
              },
            ]
          : []),
        ...(!isLikesMode
          ? [
              {
                id: "share",
                icon: <ShareForwardLine size={15} />,
                label: t("common.share"),
                onClick: onShare,
              },
              {
                id: "pin-playlist",
                icon: <LuPin size={15} />,
                label: isPinned
                  ? t("playlist.unpin_playlist") || "Unpin playlist"
                  : t("playlist.pin_playlist") || "Pin playlist",
                onClick: onTogglePin,
              },
            ]
          : []),
        {
          id: "change-cover",
          icon: <LuImage size={15} />,
          label: t("playlist.change_cover") || "Change cover",
          onClick: onChangeLocalCover,
        },
        ...(hasLocalCover
          ? [
              {
                id: "reset-cover",
                icon: <LuRotateCcw size={15} />,
                label: t("playlist.reset_cover") || "Reset cover",
                onClick: onResetLocalCover,
              },
            ]
          : []),
        ...(canEdit && hasCustomCover
          ? [
              {
                id: "remove-cover",
                icon: <LuImageOff size={15} />,
                label: t("playlist.cover.remove"),
                onClick: () => void cover.remove(),
              },
            ]
          : []),
        ...(!isLikesMode && canEdit
          ? [
              {
                id: "delete",
                icon: <LuTrash2 size={15} />,
                label: t("common.delete"),
                danger: true,
                onClick: () => {
                  if (!decodedId) return;
                  useModalStore.getState().openRemoveFromLibrary({
                    id: decodedId,
                    title: playlistTitle,
                    coverUrl: playlistCoverUrl,
                    type: "playlist",
                    isOwned: true,
                  });
                },
              },
            ]
          : []),
      ]}
    />
  );
}

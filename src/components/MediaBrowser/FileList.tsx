import { useCallback, useEffect, useRef, type PointerEvent } from "react";
import { Folder, Image, Film, File, Video } from "lucide-react";
import { SimpleGrid, Center, Text, Checkbox } from "@mantine/core";
import type { StorageItem } from "../../types/storage";
import { getFileCategory } from "../../utils/fileTypes";
import { Thumbnail } from "./Thumbnail";
import "./FileList.css";

/** アクションメニュー表示用のデータ */
export interface ActionMenuData {
  item: StorageItem;
  position: { x: number; y: number };
}

interface FileListProps {
  items: StorageItem[];
  onFolderClick: (folderName: string) => void;
  onFileClick: (item: StorageItem) => void;
  /** 選択モードが有効か */
  isSelectionMode?: boolean;
  /** 選択中のキー */
  selectedKeys?: ReadonlySet<string>;
  /** 選択トグル */
  onToggleSelection?: (key: string) => void;
  /** 長押し時のアクションメニュー表示コールバック */
  onShowActionMenu?: (data: ActionMenuData) => void;
}

function FileIcon({ item }: { item: StorageItem }) {
  const category = getFileCategory(item);
  switch (category) {
    case "folder":
      return <Folder aria-hidden="true" />;
    case "image":
      return <Image aria-hidden="true" />;
    case "video":
      return <Film aria-hidden="true" />;
    default:
      return <File aria-hidden="true" />;
  }
}

function getFileType(item: StorageItem): "image" | "video" | null {
  const category = getFileCategory(item);
  if (category === "image") return "image";
  if (category === "video") return "video";
  return null;
}

function shouldShowThumbnail(item: StorageItem): boolean {
  return item.type === "file" && getFileType(item) !== null;
}

const LONG_PRESS_MS = 400;
const LONG_PRESS_MOVE_PX = 8;

function FileListItem({
  item,
  isSelected,
  isSelectionMode,
  onItemClick,
  onCheckboxClick,
  onShowActionMenu,
}: {
  item: StorageItem;
  isSelected: boolean;
  isSelectionMode: boolean;
  onItemClick: (item: StorageItem) => void;
  onCheckboxClick: (e: React.MouseEvent, key: string) => void;
  onShowActionMenu?: (data: ActionMenuData) => void;
}) {
  const press = useRef<{ pointerId: number; x: number; y: number; timer: number } | null>(null);
  const suppressClickRef = useRef(false);

  const cancelPress = useCallback(function cancelPress() {
    if (press.current) {
      window.clearTimeout(press.current.timer);
      window.removeEventListener("scroll", cancelPress, true);
      press.current = null;
    }
  }, []);

  useEffect(() => cancelPress, [cancelPress, isSelectionMode, onShowActionMenu]);

  const handlePointerDown = (event: PointerEvent<HTMLLIElement>) => {
    cancelPress();
    suppressClickRef.current = false;
    if (isSelectionMode || !onShowActionMenu || !event.isPrimary || event.button !== 0) return;

    const { pointerId, clientX: x, clientY: y } = event;
    const timer = window.setTimeout(() => {
      cancelPress();
      suppressClickRef.current = true;
      onShowActionMenu({ item, position: { x, y } });
    }, LONG_PRESS_MS);
    press.current = { pointerId, x, y, timer };
    window.addEventListener("scroll", cancelPress, { capture: true, passive: true });
  };

  const handlePointerMove = (event: PointerEvent<HTMLLIElement>) => {
    const active = press.current;
    if (
      active?.pointerId === event.pointerId &&
      Math.hypot(event.clientX - active.x, event.clientY - active.y) >= LONG_PRESS_MOVE_PX
    ) {
      cancelPress();
    }
  };

  const handleClick = () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    onItemClick(item);
  };

  return (
    <li
      key={item.key}
      className={`file-list-item${isSelected ? " file-list-item--selected" : ""}`}
      data-type={item.type}
      onClick={handleClick}
      role="listitem"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={cancelPress}
      onPointerCancel={cancelPress}
      onPointerLeave={cancelPress}
      onLostPointerCapture={cancelPress}
    >
      {isSelectionMode ? (
        <Checkbox
          checked={isSelected}
          onChange={() => {}}
          onClick={(e) => onCheckboxClick(e, item.key)}
          aria-label={`${item.name} を選択`}
          classNames={{ root: "file-list-checkbox" }}
        />
      ) : (
        getFileType(item) === "video" && (
          <span className="video-indicator" aria-label="動画ファイル">
            <Video aria-hidden="true" />
          </span>
        )
      )}
      {shouldShowThumbnail(item) ? (
        <Thumbnail originalKey={item.key} fileName={item.name} fileType={getFileType(item)!} />
      ) : (
        <span className="file-icon">
          <FileIcon item={item} />
        </span>
      )}
      <span className="file-name">{item.name}</span>
    </li>
  );
}

export function FileList({
  items,
  onFolderClick,
  onFileClick,
  isSelectionMode = false,
  selectedKeys = new Set(),
  onToggleSelection,
  onShowActionMenu,
}: FileListProps) {
  if (items.length === 0) {
    return (
      <Center py="xl">
        <Text c="dimmed">ファイルがありません</Text>
      </Center>
    );
  }

  const handleItemClick = (item: StorageItem) => {
    if (isSelectionMode && onToggleSelection) {
      onToggleSelection(item.key);
    } else if (item.type === "folder") {
      onFolderClick(item.name);
    } else {
      onFileClick(item);
    }
  };

  const handleCheckboxClick = (e: React.MouseEvent, key: string) => {
    e.stopPropagation();
    onToggleSelection?.(key);
  };

  return (
    <SimpleGrid cols={{ base: 3, sm: 4, md: 5 }} spacing="md" p="md" role="list">
      {items.map((item) => {
        const isSelected = selectedKeys.has(item.key);
        return (
          <FileListItem
            key={item.key}
            item={item}
            isSelected={isSelected}
            isSelectionMode={isSelectionMode}
            onItemClick={handleItemClick}
            onCheckboxClick={handleCheckboxClick}
            onShowActionMenu={onShowActionMenu}
          />
        );
      })}
    </SimpleGrid>
  );
}

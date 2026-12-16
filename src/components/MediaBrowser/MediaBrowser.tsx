import { useState, useMemo, useCallback } from "react";
import { useStoragePath } from "../../hooks/path";
import { useStorageOperations, sortStorageItems, type MoveProgress } from "../../hooks/storage";
import {
  useSwipeNavigation,
  useSelection,
  useMoveDialog,
  useSortOrder,
  useDeleteConfirm,
} from "../../hooks/ui";
import type { StorageItem } from "../../types/storage";
import { Header } from "./Header";
import { FileList, type ActionMenuData } from "./FileList";
import { FileActions } from "./FileActions";
import { CreateFolderDialog } from "./CreateFolderDialog";
import { DeleteConfirmDialog } from "./DeleteConfirmDialog";
import { PreviewModal } from "./PreviewModal";
import { RenameDialog } from "./RenameDialog";
import { MoveDialog } from "./MoveDialog";
import { SortSelector } from "./SortSelector";
import { ContextMenu } from "./ContextMenu";
import { isPreviewable } from "../../utils/fileTypes";
import "./MediaBrowser.css";

export interface MediaBrowserProps {
  identityId: string;
  onSignOut: () => void;
  onOpenSettings?: () => void;
}

export function MediaBrowser({ identityId, onSignOut, onOpenSettings }: MediaBrowserProps) {
  const { currentPath, navigate, goBack } = useStoragePath();

  const {
    items,
    loading,
    error,
    removeItems,
    createFolder,
    refresh,
    renameItem,
    renameFolder,
    moveItems,
  } = useStorageOperations({ identityId, currentPath });

  // Selection management
  const itemKeys = useMemo(() => items.map((item) => item.key), [items]);
  const {
    isSelectionMode,
    selectedKeys,
    selectedCount,
    isAllSelected,
    enterSelectionMode,
    exitSelectionMode,
    toggleSelection,
    toggleSelectAll,
  } = useSelection({ itemKeys });

  // Move dialog management
  const {
    isOpen: isMoveDialogOpen,
    itemsToMove,
    dialogKey: moveDialogKey,
    openMoveDialog,
    closeMoveDialog,
  } = useMoveDialog();

  // Sort order management
  const { sortOrder, setSortOrder } = useSortOrder();

  // Apply sort order to items
  const sortedItems = useMemo(() => sortStorageItems(items, sortOrder), [items, sortOrder]);

  // Swipe navigation for back gesture
  const {
    bind: swipeBind,
    offsetX,
    isSwiping,
  } = useSwipeNavigation({
    onSwipeBack: goBack,
    isAtRoot: currentPath === "",
  });

  // Delete confirm dialog management (Jotai-based)
  const {
    itemsToDelete,
    isDeleting,
    isOpen: isDeleteConfirmOpen,
    requestDelete,
    cancelDelete,
    startDeleting,
    finishDeleting,
  } = useDeleteConfirm();

  const [showCreateFolder, setShowCreateFolder] = useState(false);
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  // RenameDialog state with key for remount
  const [renameDialogState, setRenameDialogState] = useState<{
    target: StorageItem | null;
    key: number;
  }>({ target: null, key: 0 });

  // Filter previewable items for multi-slide mode
  const previewableItems = useMemo(
    () => sortedItems.filter((item) => item.type === "file" && isPreviewable(item.name)),
    [sortedItems],
  );

  const currentPreviewIndex = previewableItems.findIndex((item) => item.key === previewKey);
  if (previewKey !== null && currentPreviewIndex === -1) {
    setPreviewKey(null);
  }

  // ContextMenu state for long press
  const [contextMenuState, setContextMenuState] = useState<{
    isOpen: boolean;
    item: StorageItem | null;
    position: { x: number; y: number };
  }>({
    isOpen: false,
    item: null,
    position: { x: 0, y: 0 },
  });

  // Get selected items for deletion/move
  const selectedItems = useMemo(
    () => sortedItems.filter((item) => selectedKeys.has(item.key)),
    [sortedItems, selectedKeys],
  );

  const handleFileClick = (item: StorageItem) => {
    if (isPreviewable(item.name)) {
      setPreviewKey(item.key);
    }
  };

  // Header の選択削除ボタンからの削除リクエスト
  const handleDeleteSelected = useCallback(() => {
    requestDelete(selectedItems);
  }, [selectedItems, requestDelete]);

  // 削除確認ダイアログで「削除」を押した時の処理
  const handleConfirmDelete = async () => {
    const wasFromSelection =
      selectedItems.length > 0 &&
      selectedItems.every((item) => itemsToDelete.some((d) => d.key === item.key));

    startDeleting();
    try {
      await removeItems(itemsToDelete);
      finishDeleting();

      // 一括選択からの削除の場合は選択モードを終了
      if (wasFromSelection) {
        exitSelectionMode();
      }

      await refresh();
    } catch (error) {
      finishDeleting();
      throw error;
    }
  };

  const handleRename = async (item: StorageItem) => {
    // リネームダイアログを開く前に最新のアイテムリストを取得
    // これにより、前回のリネーム操作後の古いステートによる誤検知を防ぐ
    await refresh();
    // 新しい key を生成してダイアログを再マウント
    setRenameDialogState((prev) => ({ target: item, key: prev.key + 1 }));
  };

  const handleCloseRenameDialog = useCallback(() => {
    setRenameDialogState((prev) => ({ ...prev, target: null }));
  }, []);

  // 単一アイテムの移動（FileActionMenuから呼ばれる）
  const handleMoveItem = useCallback(
    (item: StorageItem) => {
      openMoveDialog([item]);
    },
    [openMoveDialog],
  );

  // ContextMenu handlers for long press
  const handleShowActionMenu = useCallback((data: ActionMenuData) => {
    setContextMenuState({
      isOpen: true,
      item: data.item,
      position: data.position,
    });
  }, []);

  const handleCloseContextMenu = useCallback(() => {
    setContextMenuState({
      isOpen: false,
      item: null,
      position: { x: 0, y: 0 },
    });
  }, []);

  const handleContextMenuRename = useCallback(async () => {
    if (contextMenuState.item) {
      await handleRename(contextMenuState.item);
    }
  }, [contextMenuState.item]);

  const handleContextMenuMove = useCallback(() => {
    if (contextMenuState.item) {
      handleMoveItem(contextMenuState.item);
    }
  }, [contextMenuState.item, handleMoveItem]);

  // ContextMenu からの削除リクエスト（確認ダイアログを表示）
  const handleContextMenuDelete = useCallback(() => {
    // item を先にキャプチャ（onClose 後に状態が更新されても安全）
    const item = contextMenuState.item;
    if (item) {
      requestDelete([item]);
    }
  }, [contextMenuState.item, requestDelete]);

  // 一括移動（Headerの移動ボタンから呼ばれる）
  const handleMoveSelected = useCallback(() => {
    if (selectedItems.length > 0) {
      openMoveDialog(selectedItems);
    }
  }, [selectedItems, openMoveDialog]);

  const handleMove = async (
    items: StorageItem[],
    destinationPath: string,
    onProgress?: (progress: MoveProgress) => void,
  ) => {
    const result = await moveItems(items, destinationPath, onProgress);
    if (result.success && isSelectionMode) {
      exitSelectionMode();
    }
    return result;
  };

  // MoveDialog用のrootPath
  const rootPath = `media/${identityId}/`;
  const fullCurrentPath = currentPath ? `${rootPath}${currentPath}/` : rootPath;

  if (error) {
    return (
      <div className="media-browser-error">
        <p>エラーが発生しました: {error.message}</p>
        <button onClick={refresh}>再試行</button>
      </div>
    );
  }

  return (
    <div className="media-browser">
      <Header
        currentPath={currentPath}
        onBack={goBack}
        onSignOut={onSignOut}
        isSelectionMode={isSelectionMode}
        selectedCount={selectedCount}
        totalCount={items.length}
        isAllSelected={isAllSelected}
        onEnterSelectionMode={enterSelectionMode}
        onExitSelectionMode={exitSelectionMode}
        onToggleSelectAll={toggleSelectAll}
        onMoveSelected={handleMoveSelected}
        onDeleteSelected={handleDeleteSelected}
        onOpenSettings={onOpenSettings}
      />

      {!loading && !isSelectionMode && (
        <div className="media-browser-toolbar">
          <div className="media-browser-toolbar-left">
            <FileActions
              key={fullCurrentPath}
              currentPath={currentPath}
              identityId={identityId}
              onUploadComplete={refresh}
              onCreateFolder={() => setShowCreateFolder(true)}
              items={items}
            />
          </div>
          <div className="media-browser-toolbar-right">
            <SortSelector currentOrder={sortOrder} onChange={setSortOrder} />
          </div>
        </div>
      )}

      <main
        className={`media-browser-content${isSwiping ? " media-browser-content--swiping" : ""}`}
        {...swipeBind()}
        style={{
          transform: isSwiping && offsetX > 0 ? `translateX(${offsetX}px)` : undefined,
        }}
      >
        {loading ? (
          <div className="media-browser-loading">
            <p>読み込み中...</p>
          </div>
        ) : (
          <FileList
            items={sortedItems}
            onFolderClick={navigate}
            onFileClick={handleFileClick}
            isSelectionMode={isSelectionMode}
            selectedKeys={selectedKeys}
            onToggleSelection={toggleSelection}
            onShowActionMenu={handleShowActionMenu}
          />
        )}
      </main>

      <CreateFolderDialog
        isOpen={showCreateFolder}
        onClose={() => setShowCreateFolder(false)}
        onCreate={createFolder}
        existingItems={items}
      />

      <PreviewModal
        isOpen={currentPreviewIndex !== -1}
        onClose={() => setPreviewKey(null)}
        items={previewableItems}
        currentIndex={Math.max(currentPreviewIndex, 0)}
        onIndexChange={(index) => setPreviewKey(previewableItems[index]?.key ?? null)}
        onRename={async (item) => {
          setPreviewKey(null);
          await refresh();
          setRenameDialogState((prev) => ({ target: item, key: prev.key + 1 }));
        }}
        onMove={(item) => {
          setPreviewKey(null);
          openMoveDialog([item]);
        }}
      />

      {isDeleteConfirmOpen && (
        <DeleteConfirmDialog
          items={itemsToDelete}
          onClose={cancelDelete}
          onConfirm={handleConfirmDelete}
          isDeleting={isDeleting}
        />
      )}

      {renameDialogState.target && (
        <RenameDialog
          key={renameDialogState.key}
          isOpen={renameDialogState.target !== null}
          item={renameDialogState.target}
          existingItems={sortedItems}
          onClose={handleCloseRenameDialog}
          onRenameFile={renameItem}
          onRenameFolder={renameFolder}
        />
      )}

      <MoveDialog
        key={moveDialogKey}
        isOpen={isMoveDialogOpen}
        items={itemsToMove}
        currentPath={fullCurrentPath}
        rootPath={rootPath}
        identityId={identityId}
        onClose={closeMoveDialog}
        onMove={handleMove}
      />

      <ContextMenu
        isOpen={contextMenuState.isOpen}
        item={contextMenuState.item}
        position={contextMenuState.position}
        onClose={handleCloseContextMenu}
        onRename={handleContextMenuRename}
        onMove={handleContextMenuMove}
        onDelete={handleContextMenuDelete}
      />
    </div>
  );
}

export { Header } from "./Header";
export { FileList } from "./FileList";
export { FileActions } from "./FileActions";
export { CreateFolderDialog } from "./CreateFolderDialog";
export { PreviewModal } from "./PreviewModal";
export { Thumbnail } from "./Thumbnail";
export type { ThumbnailProps } from "./Thumbnail";
export { ErrorMessage } from "./ErrorMessage";

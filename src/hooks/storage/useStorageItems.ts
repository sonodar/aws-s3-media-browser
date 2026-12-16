import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "../../stores/queryKeys";
import { listDirectStorageItems } from "./listDirectStorageItems";
import { buildMediaBasePath } from "../../utils/storagePathUtils";
import type { StorageItem } from "../../types/storage";
import type { QueryReturn } from "../types";

export interface UseStorageItemsReturn extends QueryReturn<StorageItem[]> {}

/**
 * ストレージアイテム一覧を取得・管理するフック
 *
 * subpathStrategy: 'exclude' を使用してAPIコールを最適化
 * - 直接の子のみを取得（ネストされたファイルを除外）
 * - excludedSubpaths からサブフォルダ情報を取得
 * - FolderBrowser と MediaBrowser でキャッシュを共有
 */
export function useStorageItems(identityId: string, currentPath: string): UseStorageItemsReturn {
  const query = useQuery({
    queryKey: queryKeys.storageItems(identityId, currentPath),
    queryFn: () => listDirectStorageItems(buildMediaBasePath(identityId, currentPath)),
  });

  const data = query.data ?? [];

  return {
    data,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error as Error | null,
  };
}

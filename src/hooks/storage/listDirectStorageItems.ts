import { list } from "aws-amplify/storage";
import type { StorageItem } from "../../types/storage";
import { toRelativePath } from "../../utils/pathUtils";
import { parseExcludedSubpaths, mergeAndDeduplicateFolders } from "./storageItemParser";

export async function listDirectStorageItems(basePath: string): Promise<StorageItem[]> {
  const result = await list({
    path: basePath,
    options: {
      subpathStrategy: { strategy: "exclude" },
    },
  });

  // items から直接の子を抽出（ファイルと明示的フォルダ）
  const files: StorageItem[] = [];
  const explicitFolders: StorageItem[] = [];

  for (const item of result.items) {
    // 現在のパスマーカーを除外
    if (item.path === basePath) continue;

    // basePath からの相対パスを取得（末尾スラッシュも除去される）
    const name = toRelativePath(item.path, basePath);

    if (item.path.endsWith("/")) {
      // 明示的フォルダ（0バイトのスラッシュオブジェクト）
      explicitFolders.push({
        key: item.path,
        name,
        type: "folder" as const,
      });
    } else {
      // ファイル
      files.push({
        key: item.path,
        name,
        type: "file" as const,
        size: item.size,
        lastModified: item.lastModified,
      });
    }
  }

  // excludedSubpaths から暗黙的フォルダを抽出
  const implicitFolders = parseExcludedSubpaths(result.excludedSubpaths ?? [], basePath);

  // 明示的フォルダと暗黙的フォルダを統合（重複排除）
  const allFolders = mergeAndDeduplicateFolders(explicitFolders, implicitFolders);

  // フォルダとファイルを結合して返す（ソートは呼び出し側で行う）
  return [...allFolders, ...files];
}

import { listDirectStorageItems } from "./listDirectStorageItems";

const MAX_DIRECT_ITEMS = 800;

export class FolderCapacityError extends Error {
  constructor() {
    super(
      `同じ階層に置けるファイルとフォルダは合計${MAX_DIRECT_ITEMS}件までです。フォルダを分けてください。`,
    );
  }
}

export async function checkFolderCapacity(
  basePath: string,
  additionalItems: number,
): Promise<void> {
  const items = await listDirectStorageItems(basePath);
  if (items.length + additionalItems > MAX_DIRECT_ITEMS) {
    throw new FolderCapacityError();
  }
}

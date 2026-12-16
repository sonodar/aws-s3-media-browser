import { useState, useCallback, useMemo, useRef } from "react";
import { FileUploader, type FileListFooterProps } from "@aws-amplify/ui-react-storage";
import { FolderPlus, FilePlus, X } from "lucide-react";
import type { StorageItem } from "../../types/storage";
import { generateUniqueFilename } from "../../utils/generateUniqueFilename";
import { checkFolderCapacity, FolderCapacityError } from "../../hooks/storage/checkFolderCapacity";
import { buildMediaBasePath } from "../../utils/storagePathUtils";
import { ErrorMessage } from "./ErrorMessage";
import "./FileActions.css";

const MAX_UPLOAD_FILES = 100;

const hideUploadPicker = () => null;

interface FileActionsProps {
  currentPath: string;
  /** Identity ID（認証ユーザーのID） */
  identityId: string;
  onUploadComplete: () => void;
  onCreateFolder: () => void;
  /** 現在のフォルダ内の既存アイテム（重複チェック用） */
  items?: StorageItem[];
}

export function FileActions({
  currentPath,
  identityId,
  onUploadComplete,
  onCreateFolder,
  items = [],
}: FileActionsProps) {
  const [showUploader, setShowUploader] = useState(false);
  const uploadPath = buildMediaBasePath(identityId, currentPath);

  return (
    <div className="file-actions">
      <button
        className="action-button upload-button"
        onClick={() => setShowUploader(true)}
        aria-label="ファイルをアップロード"
        title="アップロード"
      >
        <FilePlus size={20} aria-hidden="true" />
      </button>
      <button
        className="action-button create-folder-button"
        onClick={onCreateFolder}
        aria-label="フォルダを作成"
        title="新規フォルダ"
      >
        <FolderPlus size={20} aria-hidden="true" />
      </button>

      {showUploader && (
        <UploadDialog
          uploadPath={uploadPath}
          items={items}
          onUploadComplete={onUploadComplete}
          onClose={() => setShowUploader(false)}
        />
      )}
    </div>
  );
}

function UploadDialog({
  uploadPath,
  items,
  onUploadComplete,
  onClose,
}: {
  uploadPath: string;
  items: StorageItem[];
  onUploadComplete: () => void;
  onClose: () => void;
}) {
  const [uploadErrors, setUploadErrors] = useState<string[]>([]);
  const [uploadCheckError, setUploadCheckError] = useState<string | null>(null);
  const [isCheckingUpload, setIsCheckingUpload] = useState(false);
  const [uploadStarted, setUploadStarted] = useState(false);

  // 複数ファイルアップロード時に同一ファイル名が選択された場合に備えて
  // このアップロードセッション中に使用したファイル名を追跡
  const pendingFilenamesRef = useRef<Set<string>>(new Set());

  /**
   * アップロード前にファイル名の重複をチェックし、必要に応じてリネームする
   */
  const processFile = useCallback(
    async ({ file, key }: { file: File; key: string }) => {
      // 既存アイテムからファイル名リストを取得（ファイルのみ）
      const existingNames = items.filter((item) => item.type === "file").map((item) => item.name);

      // このセッションで既に処理済みのファイル名も含める
      const allExistingNames = [...existingNames, ...pendingFilenamesRef.current];

      // ファイル名を取得（キーの最後の部分）
      const originalFilename = key.split("/").pop() || file.name;

      // 一意なファイル名を生成
      const result = generateUniqueFilename({
        originalName: originalFilename,
        existingNames: allExistingNames,
      });

      if (!result.success) {
        throw new Error(result.error);
      }

      // 処理済みファイル名として追跡
      pendingFilenamesRef.current.add(result.filename!);

      // ファイル名が変わった場合はキーを更新
      if (result.renamed) {
        const pathParts = key.split("/");
        pathParts[pathParts.length - 1] = result.filename!;
        return { file, key: pathParts.join("/") };
      }

      return { file, key };
    },
    [items],
  );

  const handleUploadError = useCallback((message: string, { key }: { key: string }) => {
    const name = key.split("/").pop();
    setUploadErrors((errors) => [...errors, `${name} のアップロードに失敗しました（${message}）`]);
  }, []);

  const closeUploader = () => {
    if (!isCheckingUpload) onClose();
  };

  const startUpload = useCallback(
    async (count: number, queueFiles: () => void) => {
      if (count > MAX_UPLOAD_FILES) return;
      // 選択内容を固定してから、直下件数を取り直す。
      setIsCheckingUpload(true);
      setUploadCheckError(null);
      try {
        await checkFolderCapacity(uploadPath, count);
        queueFiles();
        setUploadStarted(true);
      } catch (error) {
        setUploadCheckError(
          error instanceof FolderCapacityError
            ? error.message
            : "アップロード先の件数を確認できませんでした",
        );
      } finally {
        setIsCheckingUpload(false);
      }
    },
    [uploadPath],
  );

  const uploaderComponents = useMemo(
    () => ({
      DropZone: uploadStarted ? hideUploadPicker : FileUploader.DropZone,
      FileListFooter: (props: FileListFooterProps) =>
        uploadStarted ? null : (
          <FileUploader.FileListFooter
            {...props}
            onClearAll={() => {
              setUploadCheckError(null);
              props.onClearAll();
            }}
            onUploadAll={() => void startUpload(props.remainingFilesCount, props.onUploadAll)}
          />
        ),
    }),
    [startUpload, uploadStarted],
  );

  return (
    <div className="uploader-modal">
      <div className="uploader-backdrop" onClick={closeUploader} />
      <div className="uploader-content">
        <div className="uploader-header">
          <h3>ファイルをアップロード</h3>
          <button
            className="close-button"
            onClick={closeUploader}
            disabled={isCheckingUpload}
            aria-label="閉じる"
          >
            <X size={24} aria-hidden="true" />
          </button>
        </div>
        <div inert={isCheckingUpload}>
          <FileUploader
            acceptedFileTypes={["image/*", "video/*"]}
            path={uploadPath}
            maxFileCount={MAX_UPLOAD_FILES}
            autoUpload={false}
            isResumable
            components={uploaderComponents}
            processFile={processFile}
            onUploadSuccess={onUploadComplete}
            onUploadError={handleUploadError}
          />
        </div>
        {isCheckingUpload && <p>アップロード先の件数を確認中...</p>}
        {uploadCheckError && <ErrorMessage message={uploadCheckError} />}
        {uploadErrors.length > 0 && (
          <ErrorMessage message="アップロードに失敗したファイルがあります">
            <ul>
              {uploadErrors.map((error, index) => (
                <li key={index}>{error}</li>
              ))}
            </ul>
          </ErrorMessage>
        )}
      </div>
    </div>
  );
}

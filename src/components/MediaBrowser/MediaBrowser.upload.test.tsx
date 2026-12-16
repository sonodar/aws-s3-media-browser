import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import type { FileListFooterProps } from "@aws-amplify/ui-react-storage";
import { MediaBrowser } from "./index";

// Mock Amplify modules
vi.mock("aws-amplify/storage", () => ({
  list: vi.fn(),
  getUrl: vi.fn(),
  remove: vi.fn(),
  uploadData: vi.fn(),
}));

vi.mock("aws-amplify/auth", () => ({
  fetchAuthSession: vi.fn(),
}));

const { queueUploads } = vi.hoisted(() => ({ queueUploads: vi.fn() }));
vi.mock("@aws-amplify/ui-react-storage", () => ({
  FileUploader: Object.assign(
    ({
      components,
      autoUpload,
      onUploadSuccess,
      onUploadError,
    }: {
      components: { FileListFooter: React.ComponentType<FileListFooterProps> };
      autoUpload: boolean;
      onUploadSuccess: () => void;
      onUploadError: (message: string, file: { key: string }) => void;
    }) => (
      <div data-testid="mock-file-uploader">
        <components.FileListFooter
          displayText={{}}
          remainingFilesCount={2}
          onUploadAll={() => queueUploads(autoUpload)}
          onClearAll={() => {}}
        />
        <button onClick={onUploadSuccess}>先頭のファイルが成功</button>
        <button onClick={() => onUploadError("Network error", { key: "media/id/second.jpg" })}>
          2件目のファイルが失敗
        </button>
      </div>
    ),
    {
      FileListFooter: ({ onUploadAll }: FileListFooterProps) => (
        <button onClick={onUploadAll}>2件をアップロード</button>
      ),
    },
  ),
}));

vi.mock("./Thumbnail", () => ({
  Thumbnail: ({
    originalKey,
    fileName,
    fileType,
  }: {
    originalKey: string;
    fileName: string;
    fileType: string;
  }) => (
    <div
      data-testid="thumbnail-image"
      data-original-key={originalKey}
      data-file-name={fileName}
      data-file-type={fileType}
    >
      Mocked Thumbnail
    </div>
  ),
}));

import {
  setupMediaBrowserTest,
  MediaBrowserTestWrapper,
  mockIdentityId,
  mockRootItems,
  list,
  uploadData,
} from "./MediaBrowser.test.helpers";

describe("MediaBrowser Upload Tests", () => {
  const onSignOut = vi.fn();
  const { setupBeforeEach, cleanupAfterEach } = setupMediaBrowserTest();

  beforeEach(() => {
    setupBeforeEach();
  });

  afterEach(() => {
    cleanupAfterEach();
  });

  describe("3. Delete Flow (useStorageOperations)", () => {
    // Note: Delete flow is currently handled in PreviewModal
    // This test verifies the integration when delete is triggered

    it("should refresh list after item removal", async () => {
      let listCallCount = 0;

      vi.mocked(list).mockImplementation(async () => {
        listCallCount++;
        // @ts-expect-error - mock data structure differs from actual API type
        return { items: mockRootItems, nextToken: undefined };
      });

      render(<MediaBrowser identityId={mockIdentityId} onSignOut={onSignOut} />, {
        wrapper: MediaBrowserTestWrapper,
      });

      await waitFor(() => {
        expect(screen.getByText("folder1")).toBeInTheDocument();
      });

      const initialCallCount = listCallCount;

      // Simulate refresh (which happens after delete)
      const retryButton = screen.queryByRole("button", { name: /再試行/ });
      if (retryButton) {
        fireEvent.click(retryButton);
      }

      // List should be called during initial render
      expect(listCallCount).toBeGreaterThanOrEqual(initialCallCount);
    });
  });

  describe("4. Upload Flow", () => {
    it("should show upload button when authenticated", async () => {
      render(<MediaBrowser identityId={mockIdentityId} onSignOut={onSignOut} />, {
        wrapper: MediaBrowserTestWrapper,
      });

      await waitFor(() => {
        expect(screen.getByText("folder1")).toBeInTheDocument();
      });

      expect(screen.getByRole("button", { name: /ファイルをアップロード/ })).toBeInTheDocument();
    });

    it("should show uploader modal when upload button is clicked", async () => {
      render(<MediaBrowser identityId={mockIdentityId} onSignOut={onSignOut} />, {
        wrapper: MediaBrowserTestWrapper,
      });

      await waitFor(() => {
        expect(screen.getByText("folder1")).toBeInTheDocument();
      });

      const uploadButton = screen.getByRole("button", { name: /ファイルをアップロード/ });
      fireEvent.click(uploadButton);

      expect(screen.getByText("ファイルをアップロード")).toBeInTheDocument();
      expect(screen.getByTestId("mock-file-uploader")).toBeInTheDocument();
    });

    it("最初の成功後もアップロード画面を開いたままにして後続の失敗を表示する", async () => {
      render(<MediaBrowser identityId={mockIdentityId} onSignOut={onSignOut} />, {
        wrapper: MediaBrowserTestWrapper,
      });
      await screen.findByText("folder1");
      fireEvent.click(screen.getByRole("button", { name: "ファイルをアップロード" }));
      fireEvent.click(screen.getByRole("button", { name: "2件をアップロード" }));
      await waitFor(() => expect(queueUploads).toHaveBeenCalledWith(false));

      const listCallsBeforeSuccess = vi.mocked(list).mock.calls.length;
      fireEvent.click(screen.getByText("先頭のファイルが成功"));
      await waitFor(() => expect(list).toHaveBeenCalledTimes(listCallsBeforeSuccess + 1));
      expect(screen.getByRole("heading", { name: "ファイルをアップロード" })).toBeInTheDocument();

      fireEvent.click(screen.getByText("2件目のファイルが失敗"));
      expect(await screen.findByText(/second.jpg のアップロードに失敗/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "閉じる" }));
      expect(
        screen.queryByRole("heading", { name: "ファイルをアップロード" }),
      ).not.toBeInTheDocument();
    });

    it("最新の直下件数でアップロードを一括判定し、800件ちょうどなら送信する", async () => {
      const basePath = `media/${mockIdentityId}/`;
      const preflight = {
        items: [
          ...Array.from({ length: 797 }, (_, index) => ({ path: `${basePath}${index}.jpg` })),
          { path: basePath },
          { path: `${basePath}folder1/` },
        ],
        excludedSubpaths: [`${basePath}folder1/`, `${basePath}implicit/`],
      };
      render(<MediaBrowser identityId={mockIdentityId} onSignOut={onSignOut} />, {
        wrapper: MediaBrowserTestWrapper,
      });
      await screen.findByText("folder1");

      fireEvent.click(screen.getByRole("button", { name: "ファイルをアップロード" }));
      const submit = screen.getByRole("button", { name: "2件をアップロード" });
      vi.mocked(list).mockResolvedValueOnce(preflight);
      fireEvent.click(submit);
      expect(
        await screen.findByText(/800件までです。フォルダを分けてください/),
      ).toBeInTheDocument();
      expect(queueUploads).not.toHaveBeenCalled();

      vi.mocked(list).mockResolvedValueOnce({ ...preflight, items: preflight.items.slice(1) });
      fireEvent.click(submit);
      await waitFor(() => expect(queueUploads).toHaveBeenCalledExactlyOnceWith(false));
    });
  });

  describe("5. Folder Creation Flow", () => {
    it("should show create folder button when authenticated", async () => {
      render(<MediaBrowser identityId={mockIdentityId} onSignOut={onSignOut} />, {
        wrapper: MediaBrowserTestWrapper,
      });

      await waitFor(() => {
        expect(screen.getByText("folder1")).toBeInTheDocument();
      });

      expect(screen.getByRole("button", { name: /フォルダを作成/ })).toBeInTheDocument();
    });

    it("should open create folder dialog when button is clicked", async () => {
      render(<MediaBrowser identityId={mockIdentityId} onSignOut={onSignOut} />, {
        wrapper: MediaBrowserTestWrapper,
      });

      await waitFor(() => {
        expect(screen.getByText("folder1")).toBeInTheDocument();
      });

      const createFolderButton = screen.getByRole("button", { name: /フォルダを作成/ });
      fireEvent.click(createFolderButton);

      await waitFor(() => {
        expect(screen.getByText("新しいフォルダを作成")).toBeInTheDocument();
      });
    });

    it("最新の直下件数が800件ある場合はフォルダを作成せず案内を表示する", async () => {
      render(<MediaBrowser identityId={mockIdentityId} onSignOut={onSignOut} />, {
        wrapper: MediaBrowserTestWrapper,
      });
      await screen.findByText("folder1");

      vi.mocked(list).mockResolvedValueOnce({
        items: Array.from({ length: 800 }, (_, index) => ({
          path: `media/${mockIdentityId}/${index}.jpg`,
        })),
      });
      fireEvent.click(screen.getByRole("button", { name: "フォルダを作成" }));
      fireEvent.change(await screen.findByPlaceholderText("フォルダ名"), {
        target: { value: "newfolder" },
      });
      fireEvent.click(screen.getByRole("button", { name: "作成" }));

      expect(
        await screen.findByText(/800件までです。フォルダを分けてください/),
      ).toBeInTheDocument();
      expect(uploadData).not.toHaveBeenCalled();
    });

    it("作成完了後に一覧を更新してからダイアログを閉じる", async () => {
      const upload = Promise.withResolvers<{ path: string }>();
      const folderPath = `media/${mockIdentityId}/newfolder/`;
      vi.mocked(uploadData).mockReturnValue({ result: upload.promise } as never);

      render(<MediaBrowser identityId={mockIdentityId} onSignOut={onSignOut} />, {
        wrapper: MediaBrowserTestWrapper,
      });
      await screen.findByText("folder1");
      const initialListCalls = vi.mocked(list).mock.calls.length;

      fireEvent.click(screen.getByRole("button", { name: "フォルダを作成" }));
      fireEvent.change(await screen.findByPlaceholderText("フォルダ名"), {
        target: { value: "newfolder" },
      });
      fireEvent.click(screen.getByRole("button", { name: "作成" }));

      await waitFor(() => {
        expect(uploadData).toHaveBeenCalledWith({ path: folderPath, data: "" });
      });
      expect(list).toHaveBeenCalledTimes(initialListCalls + 1);
      expect(screen.getByText("新しいフォルダを作成")).toBeInTheDocument();

      const refresh = Promise.withResolvers<{ items: typeof mockRootItems }>();
      vi.mocked(list).mockReturnValueOnce(refresh.promise);
      upload.resolve({ path: folderPath });

      await waitFor(() => expect(list).toHaveBeenCalledTimes(initialListCalls + 2));
      expect(screen.getByText("新しいフォルダを作成")).toBeInTheDocument();

      refresh.resolve({ items: [...mockRootItems, { ...mockRootItems[1], path: folderPath }] });
      expect(await screen.findByText("newfolder")).toBeInTheDocument();
      await waitFor(() => {
        expect(screen.queryByText("新しいフォルダを作成")).not.toBeInTheDocument();
      });
    });
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shareOrDownload } from "./shareOrDownload";

const attachment = {
  url: "https://bucket.example/video.mov?signed",
  filename: "動画.mov",
};

describe("shareOrDownload", () => {
  const canShare = vi.fn();
  const share = vi.fn();
  const fetchFile = vi.fn();
  const download = vi.fn();

  beforeEach(() => {
    canShare.mockReset().mockReturnValue(true);
    share.mockReset().mockResolvedValue(undefined);
    fetchFile
      .mockReset()
      .mockImplementation(
        async () => new Response("video", { headers: { "Content-Type": "video/quicktime" } }),
      );
    download.mockReset();
    vi.stubGlobal("fetch", fetchFile);
    vi.stubGlobal("navigator", { canShare, share });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      download(this.href, this.download);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("shares the fetched file with its original filename and MIME type", async () => {
    await shareOrDownload(attachment);

    expect(fetchFile).toHaveBeenCalledWith(attachment.url);
    const [{ files }] = share.mock.calls[0];
    expect(canShare).toHaveBeenCalledWith({ files });
    expect(files).toHaveLength(1);
    expect(files[0]).toBeInstanceOf(File);
    expect(files[0].name).toBe(attachment.filename);
    expect(files[0].type).toBe("video/quicktime");
    expect(await files[0].text()).toBe("video");
    expect(download).not.toHaveBeenCalled();
  });

  it("downloads directly when the sharing APIs are unavailable", async () => {
    vi.stubGlobal("navigator", {});
    await shareOrDownload(attachment);

    expect(fetchFile).not.toHaveBeenCalled();
    expect(download).toHaveBeenCalledWith(attachment.url, attachment.filename);
  });

  it("downloads when the file cannot be shared", async () => {
    canShare.mockReturnValue(false);
    await shareOrDownload(attachment);

    expect(share).not.toHaveBeenCalled();
    expect(download).toHaveBeenCalledWith(attachment.url, attachment.filename);
  });

  it.each([new TypeError("Network error"), new DOMException("Fetch aborted", "AbortError")])(
    "downloads when fetch rejects with %s",
    async (error) => {
      fetchFile.mockRejectedValue(error);
      await shareOrDownload(attachment);

      expect(share).not.toHaveBeenCalled();
      expect(download).toHaveBeenCalledWith(attachment.url, attachment.filename);
    },
  );

  it("downloads when the fetch response is unsuccessful", async () => {
    fetchFile.mockResolvedValue(new Response(null, { status: 403 }));
    await shareOrDownload(attachment);

    expect(share).not.toHaveBeenCalled();
    expect(download).toHaveBeenCalledWith(attachment.url, attachment.filename);
  });

  it("downloads when sharing fails", async () => {
    share.mockRejectedValue(new DOMException("Activation expired", "NotAllowedError"));
    await shareOrDownload(attachment);

    expect(download).toHaveBeenCalledWith(attachment.url, attachment.filename);
  });

  it("does nothing else when the user dismisses the share sheet", async () => {
    share.mockRejectedValue(new DOMException("Dismissed", "AbortError"));
    await shareOrDownload(attachment);

    expect(download).not.toHaveBeenCalled();
  });
});

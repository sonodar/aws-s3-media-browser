export async function shareOrDownload({
  url,
  filename,
}: {
  url: string;
  filename: string;
}): Promise<void> {
  if (typeof navigator.canShare === "function" && typeof navigator.share === "function") {
    let file: File | undefined;
    try {
      const response = await fetch(url);
      if (response.ok) {
        const blob = await response.blob();
        file = new File([blob], filename, { type: blob.type });
      }
    } catch {
      // A failed fetch can still be followed by a regular browser download.
    }

    try {
      if (file && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({ files: [file] });
          return;
        } catch (error) {
          if (error instanceof Error && error.name === "AbortError") return;
        }
      }
    } catch {
      // A failed capability check also falls back to the signed attachment.
    }
  }

  // The signed GET responds with Content-Disposition: attachment. Avoid the
  // plugin's HEAD probe because the S3 signature is specific to GET.
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
}

const SMALL_ENOUGH = 200 * 1024;

/**
 * Makes a photo smaller in the browser, so a slow connection sends about 200 KB instead of
 * several MB. The backend still checks and resizes every file; whatever cannot be made
 * smaller here (a PDF, an unreadable photo, an old browser) is sent as it is.
 * @param {File} file
 * @param {number} maxSide longest side in pixels (the size the backend keeps)
 * @returns {Promise<Blob>}
 */
export async function shrinkImage(file, maxSide) {
  if (!file.type.startsWith("image/") || file.size <= SMALL_ENOUGH) return file;
  try {
    const picture = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, maxSide / Math.max(picture.width, picture.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(picture.width * scale));
    canvas.height = Math.max(1, Math.round(picture.height * scale));
    const context = canvas.getContext("2d");
    context.fillStyle = "#ffffff"; // JPEG has no transparency
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingQuality = "high";
    context.drawImage(picture, 0, 0, canvas.width, canvas.height);
    picture.close();
    const smaller = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
    return smaller && smaller.size < file.size ? smaller : file;
  } catch {
    return file;
  }
}

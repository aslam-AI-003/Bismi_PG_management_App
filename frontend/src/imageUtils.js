// Phone photos are often 3-8MB but the server accepts at most 4MB per upload.
// Shrinks images to max 1600px JPEG before upload. PDFs and small files are returned unchanged.
export async function compressImage(file, maxDim = 1600, quality = 0.8) {
  if (!file || !file.type.startsWith('image/')) return file;
  try {
    let bitmap;
    try { bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch (e) { bitmap = await createImageBitmap(file); }
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch (e) {
    return file;
  }
}

export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

// Stored files can be photos or PDFs (for example an e-Aadhaar). Signed URLs end with the file name then ?token=...
export const isPdfUrl = (url) => /\.pdf(\?|$)/i.test(url || '');

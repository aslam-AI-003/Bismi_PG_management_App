import jsQR from 'jsqr';

async function pixels(file, maxDim) {
  let bitmap;
  try { bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch (e) { bitmap = await createImageBitmap(file); }
  const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

// Read a UPI QR image and return { upiId, name }. Throws a readable message when it is not a UPI QR.
export async function readUpiFromQr(file) {
  let raw = null;
  for (const size of [1400, 900, 2000]) {          // different sizes help when the screenshot is blurry or tiny
    const img = await pixels(file, size);
    const code = jsQR(img.data, img.width, img.height);
    if (code && code.data) { raw = code.data; break; }
  }
  if (!raw) throw new Error('QR padikka mudiyala. GPay / PhonePe-la irundhu clear-aana QR screenshot upload pannunga.');
  if (!/^upi:\/\//i.test(raw)) throw new Error('Idhu UPI payment QR illa. GPay / PhonePe-oda "Scan to pay" QR upload pannunga.');
  const params = new URLSearchParams(raw.split('?')[1] || '');
  const upiId = (params.get('pa') || '').trim();
  if (!upiId) throw new Error('QR-la UPI ID illa.');
  return { upiId, name: params.get('pn') || '' };
}

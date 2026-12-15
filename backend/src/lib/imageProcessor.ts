export type DetectedImageFormat = 'jpeg' | 'png' | 'webp';

/**
 * Inspects file header magic bytes to reject spoofed image uploads.
 */
export function detectImageFormat(buffer: Buffer): DetectedImageFormat | null {
  if (buffer.length < 12) return null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'png';
  }

  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }

  return null;
}

export interface ProcessedImageVariants {
  mainWebp: Buffer;
  thumbnailWebp: Buffer;
}

/**
 * Converts uploaded image to EXIF-stripped WebP variants using Sharp.
 */
export async function processImageToWebP(
  buffer: Buffer,
  purpose: 'logo' | 'product'
): Promise<ProcessedImageVariants> {
  const format = detectImageFormat(buffer);
  if (!format) {
    throw new Error('Archivo inválido: las firmas binarias no corresponden a JPG, PNG ni WebP.');
  }

  const { default: sharp } = await import('sharp');

  const maxMainSize = purpose === 'logo' ? 512 : 1200;
  const mainWebp = await sharp(buffer)
    .rotate()
    .resize(maxMainSize, maxMainSize, { fit: 'inside', withoutEnlargement: true })
    .webp(purpose === 'logo' ? { quality: 90, alphaQuality: 100 } : { quality: 82 })
    .toBuffer();

  const thumbnailWebp =
    purpose === 'logo'
      ? mainWebp
      : await sharp(buffer)
          .rotate()
          .resize(400, 400, { fit: 'cover' })
          .webp({ quality: 80 })
          .toBuffer();

  return { mainWebp, thumbnailWebp };
}

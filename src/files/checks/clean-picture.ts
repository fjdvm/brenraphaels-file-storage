import sharp, { type Sharp } from 'sharp';
import type { CheckContext } from './pipeline.ts';
import type { Rejection } from './reasons.ts';

// About 50 megapixels: the largest picture the service will decode, so one upload cannot exhaust memory.
export const MAX_PIXELS = 50_000_000;

type Encode = (image: Sharp) => Sharp;
const ENCODERS: Record<string, Encode> = {
  'image/jpeg': image => image.jpeg({ quality: 92 }),
  'image/png': image => image.png({ compressionLevel: 9 }),
  'image/webp': image => image.webp({ quality: 92 }),
};

// A JPEG, PNG or WebP comes out re-encoded without EXIF, GPS or any other metadata, with its orientation applied. sharp drops
// metadata unless asked to keep it, and converts an embedded colour profile to sRGB first so the picture looks the same.
// GIF, MP4 and MOV are not touched.
export async function cleanPicture({ bytes, declaredType }: CheckContext): Promise<Rejection | { bytes: Uint8Array } | null> {
  const encode = ENCODERS[declaredType];
  if (!encode) return null;
  try {
    const { width, height } = await sharp(bytes, { limitInputPixels: false }).metadata();
    if (!width || !height) return { reason: 'unreadable-image' };
    if (width * height > MAX_PIXELS) return { reason: 'image-too-large' };
    const input = sharp(bytes, { animated: declaredType === 'image/webp', limitInputPixels: MAX_PIXELS });
    return { bytes: new Uint8Array(await encode(input.rotate()).toBuffer()) };
  } catch {
    return { reason: 'unreadable-image' };
  }
}

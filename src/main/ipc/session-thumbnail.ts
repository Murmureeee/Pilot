// @env node
import { nativeImage } from "electron";

import { IMAGE_ATTACHMENT_MAX_BYTES } from "../../shared/constants";
import { imageMimeType } from "../../shared/image-attachments";
import {
  SESSION_IMAGE_HEADER_LIMIT,
  SESSION_IMAGE_PIXEL_LIMIT,
  SESSION_THUMBNAIL_EDGE,
} from "./constants";

function jpegSize(bytes: Buffer): [number, number] | undefined {
  // Preserve EXIF orientation via the browser. Skip unfamiliar or oversized headers.
  for (let offset = 2; offset + 9 < bytes.length && offset < SESSION_IMAGE_HEADER_LIMIT;) {
    if (bytes[offset] !== 0xff) return;
    const marker = bytes[offset + 1];
    const length = bytes.readUInt16BE(offset + 2);
    if (length < 2 || offset + length + 2 > bytes.length || marker === 0xda || marker === 0xd9)
      return;
    if (marker === 0xe1 && bytes.toString("ascii", offset + 4, offset + 8) === "Exif") return;
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (length < 8) return;
      return [bytes.readUInt16BE(offset + 7), bytes.readUInt16BE(offset + 5)];
    }
    offset += length + 2;
  }
}

export function createSessionThumbnail(data: string): string | undefined {
  if (data.length > Math.ceil(IMAGE_ATTACHMENT_MAX_BYTES / 3) * 4) return;
  const bytes = Buffer.from(data, "base64");
  if (bytes.length > IMAGE_ATTACHMENT_MAX_BYTES) return;
  const mimeType = imageMimeType(bytes);
  let size: [number, number] | undefined;
  if (mimeType === "image/png") {
    if (bytes.length < 33 || bytes.toString("ascii", 12, 16) !== "IHDR" || bytes.includes("acTL"))
      return;
    size = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  } else if (mimeType === "image/jpeg") {
    size = jpegSize(bytes);
  }
  // Animated images and formats not handled by nativeImage keep their original payload.
  if (!size) return;
  const [width, height] = size;
  const edge = Math.max(width, height);
  if (
    !width ||
    !height ||
    width * height > SESSION_IMAGE_PIXEL_LIMIT ||
    edge <= SESSION_THUMBNAIL_EDGE
  )
    return;
  try {
    const image = nativeImage.createFromBuffer(bytes);
    if (image.isEmpty()) return;
    const actual = image.getSize();
    if (actual.width !== width || actual.height !== height) return;
    const thumbnail = image.resize({
      width: Math.max(1, Math.round((width * SESSION_THUMBNAIL_EDGE) / edge)),
      height: Math.max(1, Math.round((height * SESSION_THUMBNAIL_EDGE) / edge)),
      quality: "good",
    });
    if (thumbnail.isEmpty()) return;
    const encoded = mimeType === "image/png" ? thumbnail.toPNG() : thumbnail.toJPEG(82);
    if (encoded.length && encoded.length < bytes.length) return encoded.toString("base64");
  } catch {
    // Keep a readable original when a legacy image or platform codec cannot resize it.
    return;
  }
}

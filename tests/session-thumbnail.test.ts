// @env node
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createSessionThumbnail } from "../src/main/ipc/session-thumbnail";
import { IMAGE_ATTACHMENT_MAX_BYTES } from "../src/shared/constants";

const codec = vi.hoisted(() => {
  const toPNG = vi.fn<() => Buffer>(() => Buffer.from("png"));
  const toJPEG = vi.fn<(quality: number) => Buffer>(() => Buffer.from("jpeg"));
  const thumbnail = { isEmpty: () => false, toPNG, toJPEG };
  const resize = vi.fn<() => typeof thumbnail>(() => thumbnail);
  const source = { isEmpty: () => false, getSize: () => ({ width: 512, height: 256 }), resize };
  const decode = vi.fn<(input: Buffer) => typeof source>(() => source);
  return { decode, resize, toPNG, toJPEG };
});

vi.mock("electron", () => ({ nativeImage: { createFromBuffer: codec.decode } }));

function png(width: number, height: number): Buffer {
  const result = Buffer.alloc(64);
  result.write("89504e470d0a1a0a0000000d49484452", 0, "hex");
  result.writeUInt32BE(width, 16);
  result.writeUInt32BE(height, 20);
  return result;
}

describe("native session thumbnails", () => {
  beforeEach(() => vi.clearAllMocks());
  it("fits static PNG and JPEG inside the same edge and uses their original MIME format", () => {
    const source = png(512, 256);
    expect(createSessionThumbnail(source.toString("base64"))).toBe(
      Buffer.from("png").toString("base64"),
    );
    const jpeg = Buffer.from("ffd8ffe000040000ffc2000b080100020001011100ffd9", "hex");
    expect(createSessionThumbnail(jpeg.toString("base64"))).toBe(
      Buffer.from("jpeg").toString("base64"),
    );
    expect(codec.resize).toHaveBeenCalledTimes(2);
    expect(codec.resize).toHaveBeenCalledWith({ width: 144, height: 72, quality: "good" });
    expect(codec.toJPEG).toHaveBeenCalledWith(82);
    expect(codec.toPNG).toHaveBeenCalledTimes(1);
  });

  it("skips native decoding for animation, tiny images, EXIF, malformed headers and oversized input", () => {
    const animated = png(512, 256);
    animated.write("acTL", 37);
    for (const input of [
      animated,
      png(144, 72),
      png(0, 512),
      png(65535, 65535),
      Buffer.from("GIF89a"),
      Buffer.from("RIFF0000WEBP"),
      Buffer.from("ffd8ffe1000645786966ffc2000b080100020001011100ffd9", "hex"),
      Buffer.from("ffd8ffe0ffff0000ffc2000b080100020001011100ffd9", "hex"),
      Buffer.from("ffd8ffc0000b08fffffff001011100ffd9", "hex"),
      Buffer.concat([png(512, 256), Buffer.alloc(IMAGE_ATTACHMENT_MAX_BYTES)]),
    ])
      expect(createSessionThumbnail(input.toString("base64"))).toBeUndefined();
    expect(codec.decode).not.toHaveBeenCalled();
  });

  it("falls back when the native codec fails or re-encoding would inflate the payload", () => {
    const source = png(512, 256).toString("base64");
    codec.decode.mockImplementationOnce(() => {
      throw new Error("unsupported");
    });
    expect(createSessionThumbnail(source)).toBeUndefined();
    codec.toPNG.mockReturnValueOnce(Buffer.alloc(128));
    expect(createSessionThumbnail(source)).toBeUndefined();
    expect(createSessionThumbnail(png(256, 512).toString("base64"))).toBeUndefined();
    expect(codec.resize).toHaveBeenCalledTimes(1);
  });
});

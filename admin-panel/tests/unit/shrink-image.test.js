import { afterEach, describe, expect, it, vi } from "vitest";
import { shrinkImage } from "@/lib/shrink-image";

const file = (type, size) => new File([new Uint8Array(size)], "a", { type });
const BIG = 3 * 1024 * 1024;

function browser({ width, height, resultSize }) {
  const canvas = {
    getContext: () => ({ fillRect() {}, drawImage() {} }),
    toBlob: (done, type) => done(new Blob([new Uint8Array(resultSize)], { type })),
  };
  vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width, height, close() {} })));
  vi.spyOn(document, "createElement").mockReturnValue(canvas);
  return canvas;
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("shrinkImage", () => {
  it("sends a large photo as a smaller JPEG and keeps its shape", async () => {
    const canvas = browser({ width: 4000, height: 3000, resultSize: 1000 });
    const result = await shrinkImage(file("image/png", BIG), 1200);
    expect([result.type, result.size, canvas.width, canvas.height]).toEqual(["image/jpeg", 1000, 1200, 900]);
  });

  it("sends the original when it is a PDF, already small, unreadable, or would not get smaller", async () => {
    browser({ width: 4000, height: 3000, resultSize: BIG + 1 });
    for (const f of [file("application/pdf", BIG), file("image/png", 1000), file("image/png", BIG)]) expect(await shrinkImage(f, 1200)).toBe(f);
    vi.stubGlobal("createImageBitmap", async () => Promise.reject(new Error("broken")));
    const broken = file("image/jpeg", BIG);
    expect(await shrinkImage(broken, 1200)).toBe(broken);
  });
});

import { tablePairs } from "./layout";
import mupdf from "mupdf";
import { createWorker, PSM, OEM } from "tesseract.js";
import { resolve } from "node:path";

export class InvalidPdf extends Error {}
export async function pages(
  input: Uint8Array,
  onPage?: (page: number, total: number) => void,
) {
  let doc: InstanceType<typeof mupdf.Document>;
  try {
    doc = mupdf.Document.openDocument(input, "application/pdf");
  } catch {
    throw new InvalidPdf();
  }
  let ocr: Awaited<ReturnType<typeof createWorker>> | undefined;
  const out: string[] = [];
  try {
    if (doc.needsPassword() || doc.countPages() < 1 || doc.countPages() > 50)
      throw new InvalidPdf();
    for (let i = 0; i < doc.countPages(); i++) {
      onPage?.(i + 1, doc.countPages());
      const page = doc.loadPage(i);
      const st = page.toStructuredText("preserve-whitespace,preserve-images");
      let text = st.asText();
      const pairs = tablePairs(st);
      let imageArea = 0;
      st.walk({
        onImageBlock([a, b, c, d]) {
          imageArea += (c - a) * (d - b);
        },
      });
      st.destroy();
      const [x, y, x2, y2] = page.getBounds();
      const size = Math.max(x2 - x, y2 - y);
      if (!size || !Number.isFinite(size)) throw new InvalidPdf();
      async function recognize(contrast: boolean) {
        ocr ??= await createWorker("eng", OEM.LSTM_ONLY, {
          langPath: resolve("tessdata"),
          gzip: false,
          cacheMethod: "none",
        });
        await ocr.setParameters({
          tessedit_pageseg_mode: contrast ? PSM.SINGLE_BLOCK : PSM.AUTO,
        });
        const n = contrast ? Math.min(3, 2800 / size) : 2200 / size;
        const pix = page.toPixmap(
          mupdf.Matrix.scale(n, n),
          mupdf.ColorSpace.DeviceGray,
          false,
        );
        try {
          if (contrast) {
            const pixels = pix.getPixels();
            for (let j = 0; j < pixels.length; j++)
              pixels[j] = pixels[j] < 220 ? 0 : 255;
          }
          const png = Buffer.from(pix.asPNG());
          return (await ocr.recognize(png)).data.text;
        } finally {
          pix.destroy();
        }
      }
      try {
        const mixed = imageArea > 0.22 * (x2 - x) * (y2 - y);
        const sparse = text.replace(/[^a-z0-9]/gi, "").length < 65;
        if (mixed || sparse || text.includes("\uFFFD\uFFFD"))
          text = text.trim() + "\n" + (await recognize(false));
        if (/Vehicle Registration No|Final Premium/i.test(text))
          text += "\n" + (await recognize(true));
        out.push([text, ...pairs].join("\n"));
      } finally {
        page.destroy();
      }
    }
    return out;
  } finally {
    doc.destroy();
    await ocr?.terminate();
  }
}

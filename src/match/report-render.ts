// Turns a match report PDF into a PNG: reads the PDF on stdin, writes the PNG
// on stdout, exits non-zero with the reason on stderr.
//
// Run as its own short-lived process (see report-image.ts), never imported by
// the bot for rendering: drawing the PDF's embedded logos takes about 200 MB
// that Node doesn't hand back, and the bot's Render plan has 512 MB. Here it's
// freed when the process exits. Imports only pdf.js and the canvas, loaded in
// main(), so a test importing contentBox loads neither.
import { pathToFileURL } from 'node:url';

// Render scale: page 1 of a letter landscape PDF at 2x is 1584x1224 before the crop.
const SCALE = 2;

// A pixel counts as page margin when every channel is at least this light.
const MARGIN_MIN = 245;

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

// The smallest box holding every pixel that isn't the page's white margin.
// `data` is RGBA, row by row. Undefined when the page is all margin.
export function contentBox(data: Uint8ClampedArray, width: number, height: number): Box | undefined {
  let [x0, y0, x1, y1] = [width, height, -1, -1];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (data[i] < MARGIN_MIN || data[i + 1] < MARGIN_MIN || data[i + 2] < MARGIN_MIN) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? undefined : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

export async function pdfToPng(pdf: Uint8Array): Promise<Buffer> {
  const { createCanvas } = await import('@napi-rs/canvas');
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: pdf });
  try {
    const page = await (await task.promise).getPage(1);
    const viewport = page.getViewport({ scale: SCALE });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    // pdf.js types its canvas as the DOM one; @napi-rs/canvas is compatible.
    await page.render({ canvas: canvas as never, canvasContext: ctx as never, viewport }).promise;

    const box = contentBox(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
    if (!box) throw new Error('Page 1 of the report is blank');
    const cropped = createCanvas(box.width, box.height);
    cropped.getContext('2d').drawImage(canvas, box.x, box.y, box.width, box.height, 0, 0, box.width, box.height);
    return cropped.toBuffer('image/png');
  } finally {
    await task.destroy();
  }
}

async function main() {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  const png = await pdfToPng(new Uint8Array(Buffer.concat(chunks)));
  process.stdout.write(png, () => process.exit(0));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}

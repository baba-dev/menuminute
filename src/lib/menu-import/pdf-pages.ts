/**
 * Browser-side conversion of a PDF menu into page photographs.
 *
 * The PDF is opened and drawn in the visitor's own browser, so the untrusted file is never parsed
 * on the shared server. Each page becomes an ordinary JPEG that then follows exactly the same
 * private upload, credit and review path as a photograph. Nothing here is sent anywhere.
 */
import { PhotoError } from "./prepare-photo";

/** A menu PDF is a few MB; anything larger is a poster or a scan batch and could exhaust memory. */
export const PDF_BYTE_LIMIT = 25 * 1024 * 1024;
const TARGET_BYTES = Math.floor(4.5 * 1024 * 1024);
/** The reader works from a 1600 px copy; 2400 px keeps small printed prices legible. */
const TARGET_EDGE = 2400;
const TARGET_PIXELS = 9_000_000;
/** Pages whose size is absurd (a CAD sheet) are refused instead of being drawn. */
const MAX_PAGE_POINTS = 14_400;

export function isPdf(file: File): boolean {
  return file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
}
const label = (file: File) => (file.name ? "“" + file.name + "”" : "This PDF");

function encode(canvas: HTMLCanvasElement, quality: number) {
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
}

/**
 * Renders every page of `file` to a JPEG, in page order. Refuses (never truncates) a PDF with more
 * than `maxPages` pages, an encrypted or damaged file, and one with no pages.
 */
export async function renderPdfPages(file: File, maxPages: number): Promise<File[]> {
  if (file.size === 0) throw new PhotoError(label(file) + " is empty. Choose the PDF again.");
  if (file.size > PDF_BYTE_LIMIT)
    throw new PhotoError(
      label(file) + " is larger than 25 MB. Export a smaller PDF or upload photos of the pages."
    );
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    "pdfjs-dist/build/pdf.worker.min.mjs",
    import.meta.url
  ).toString();
  let document: Awaited<ReturnType<typeof pdfjs.getDocument>["promise"]>;
  const task = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    // Menus need neither scripts nor forms.
    enableXfa: false,
    stopAtErrors: false,
  });
  try {
    document = await task.promise;
  } catch (error) {
    if (error instanceof Error && error.name === "PasswordException")
      throw new PhotoError(
        label(file) + " is password protected. Remove the password and choose it again."
      );
    throw new PhotoError(
      label(file) + " could not be opened. It may be damaged; export the PDF again."
    );
  }
  try {
    const total = document.numPages;
    if (total < 1) throw new PhotoError(label(file) + " has no pages.");
    if (total > maxPages)
      throw new PhotoError(
        label(file) +
          " has " +
          total +
          " pages, but this import has room for " +
          maxPages +
          " more (12 in total). Split the PDF, or start another import for the rest."
      );
    const base = file.name.replace(/\.pdf$/i, "") || "menu";
    const pages: File[] = [];
    for (let number = 1; number <= total; number++) {
      const page = await document.getPage(number);
      try {
        const natural = page.getViewport({ scale: 1 });
        if (
          !(natural.width > 0 && natural.height > 0) ||
          Math.max(natural.width, natural.height) > MAX_PAGE_POINTS
        )
          throw new PhotoError(
            label(file) + " has a page of an unusable size (page " + number + ")."
          );
        const scale = Math.min(
          TARGET_EDGE / Math.max(natural.width, natural.height),
          Math.sqrt(TARGET_PIXELS / (natural.width * natural.height))
        );
        const viewport = page.getViewport({ scale });
        const canvas = globalThis.document.createElement("canvas");
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        const context = canvas.getContext("2d");
        if (!context)
          throw new PhotoError(label(file) + " is too large for this browser to convert.");
        // A PDF page is transparent where nothing is printed; JPEG would turn that black.
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvas, canvasContext: context, viewport }).promise;
        let blob: Blob | null = null;
        for (const quality of [0.88, 0.78, 0.66]) {
          const candidate = await encode(canvas, quality);
          if (candidate && candidate.type === "image/jpeg" && candidate.size <= TARGET_BYTES) {
            blob = candidate;
            break;
          }
        }
        canvas.width = canvas.height = 0;
        if (!blob)
          throw new PhotoError(
            label(file) + " page " + number + " could not be made small enough to upload."
          );
        pages.push(
          new File([blob], base + "-page-" + String(number).padStart(2, "0") + ".jpg", {
            type: "image/jpeg",
          })
        );
      } catch (error) {
        if (error instanceof PhotoError) throw error;
        throw new PhotoError(
          label(file) + " page " + number + " could not be drawn. Export the PDF again."
        );
      } finally {
        page.cleanup();
      }
    }
    return pages;
  } finally {
    await task.destroy();
  }
}

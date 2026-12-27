// Small, parseable replacements for the header-only HTTP test placeholders.
import { PDFDocument } from "pdf-lib";
export async function testPdf(
  count = 1,
  text = "Synthetic vehicle service invoice, odometer: 58000 km",
  size: [number, number] = [595, 842],
) {
  const pdf = await PDFDocument.create();
  for (let i = 0; i < count; i++) {
    const page = pdf.addPage(size);
    if (text) page.drawText(text, { x: 25, y: 250, size: 10 });
  }
  return Buffer.from(await pdf.save({ useObjectStreams: false }));
}

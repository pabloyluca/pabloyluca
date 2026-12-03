import "server-only";
import sharp from "sharp";
import { PDFDocument } from "pdf-lib";
import { HttpError } from "../errors";
import { labelPage, renderLabel } from "./render";
import type { Block } from "./model";

export async function labelPdf(blocks: Block[]) {
  const { svg, issue } = renderLabel(blocks);
  if (issue) throw new HttpError(422, issue);
  const pixels = await sharp(Buffer.from(svg)).greyscale().threshold(160).png({ colours: 2 }).toBuffer();
  const pdf = await PDFDocument.create({ updateMetadata: false });
  const image = await pdf.embedPng(pixels);
  const { width, height } = labelPage;
  pdf.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
  return Buffer.from(await pdf.save());
}

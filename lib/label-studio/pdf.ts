import "server-only";
import sharp from "sharp";
import { PDFDocument } from "pdf-lib";
import { HttpError } from "../errors";
import { labelPage, renderLabel } from "./render";
import { renderPizza } from "./order";
import type { PizzaLabel } from "../domain/label-jobs";
import type { Block } from "./model";

async function raster({ svg, issue }: ReturnType<typeof renderLabel>) {
  if (issue) throw new HttpError(422, issue);
  return sharp(Buffer.from(svg)).greyscale().threshold(160).png({ colours: 2 }).toBuffer();
}

export function pizzaPng(label: PizzaLabel) {
  return raster(renderPizza(label));
}

async function documentFor<T>(pages: T[], imageFor: (page: T) => Promise<Buffer>) {
  const pdf = await PDFDocument.create({ updateMetadata: false });
  const { width, height } = labelPage;
  for (const page of pages) {
    const image = await pdf.embedPng(await imageFor(page));
    pdf.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
  }
  return Buffer.from(await pdf.save());
}

export function labelPdf(blocks: Block[]) {
  return documentFor([blocks], page => raster(renderLabel(page)));
}

export function orderPdf(labels: PizzaLabel[]) {
  return documentFor(labels, pizzaPng);
}

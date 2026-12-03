import { z } from "zod";

const spacing = z.number().int().min(0).max(36);
const block = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("text"), text: z.string().max(1000),
    size: z.number().int().min(8).max(40), bold: z.boolean(),
    align: z.enum(["left", "center"]), spacing }),
  z.object({ kind: z.literal("rule"), spacing }),
]);
export const blocksSchema = z.array(block).max(24);
export const designSchema = z.object({ name: z.string().trim().min(1).max(100), blocks: blocksSchema });
export type Block = z.infer<typeof block>;
export type Design = z.infer<typeof designSchema>;
export type Template = Design & { id: string; revision: number; created_at: string; updated_at: string };
export function textBlock(): Extract<Block, {kind: "text"}> {
  return { kind: "text", text: "", size: 16, bold: false, align: "left", spacing: 8 };
}

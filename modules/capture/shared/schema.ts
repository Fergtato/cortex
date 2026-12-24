import { z } from "zod";
import { MAX_TEXT } from "./types";

export const ID = z.string().min(1).max(64).regex(/^[\w-]+$/);
const ISO = z.iso.datetime({ offset: true });

export const captureText = z.string().trim().min(1, "Write something first").max(MAX_TEXT, "Captures hold up to 20,000 characters");
/** A new capture. The device may pick its id (so a retry never saves twice) and its time. */
export const captureCreate = z.object({ id: ID.optional(), text: captureText, createdAt: ISO.optional() });
export const capturePatch = z.object({ text: captureText });
export const captureBulk = z.object({ ids: z.array(ID).min(1).max(500), action: z.enum(["delete", "filed"]) });

export type CaptureCreate = z.infer<typeof captureCreate>;

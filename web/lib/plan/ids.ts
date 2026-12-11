import { randomBytes } from "node:crypto";

export const newItemId = () => `it_${randomBytes(3).toString("hex")}`;
export const newShareToken = () => randomBytes(9).toString("base64url");

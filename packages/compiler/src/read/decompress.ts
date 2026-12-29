/** Limits and error mapping shared by WOFF and WOFF2 decompression. */

export const MAX_UNPACKED_MB = 512;
export const MAX_UNPACKED = MAX_UNPACKED_MB * 1024 * 1024;
export const tooLargeError = () =>
  new Error(`The font has more than ${MAX_UNPACKED_MB} MB when unpacked; open its TTF or OTF file instead`);

const isLimitError = (error: unknown): boolean =>
  error instanceof RangeError ||
  (typeof error === "object" && error !== null && (error as { code?: unknown }).code === "ERR_BUFFER_TOO_LARGE");

export function unpackLimited(
  decompress: (data: Uint8Array, maxOutputLength?: number) => Uint8Array,
  data: Uint8Array,
  expectedLength: number
): Uint8Array {
  let unpacked: Uint8Array;
  try {
    unpacked = decompress(data, expectedLength);
  } catch (error) {
    if (isLimitError(error)) throw new Error("The font file is damaged");
    throw error;
  }
  if (unpacked.length !== expectedLength) throw new Error("The font file is damaged");
  return unpacked;
}

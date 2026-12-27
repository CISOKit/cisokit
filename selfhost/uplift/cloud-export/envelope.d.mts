export const maxArchiveBytes: number;
export function validPhrase(value: unknown): boolean;
export function unlockZip(bytes: Uint8Array, phrase: string): Promise<ArrayBuffer>;
export function protectZip(bytes: Uint8Array, phrase: string): Promise<Uint8Array>;

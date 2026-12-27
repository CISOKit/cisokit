export const fields: string[];
export function suggest(headers: string[]): number[];
export function validMapping(map: number[], width: number): boolean;
export function parseCsv(input: string): { headers: string[], records: { line: number, cells: string[] }[] };

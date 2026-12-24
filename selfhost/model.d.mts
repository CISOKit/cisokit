export const sections: Record<string, string[]>;
export const derived: string[];
export const adminKinds: string[];
export const providers: Record<string, string>;
export const levels: string[];
export const singleton: string;
export const release: string;
export const frictions: string[];
export const choices: Record<string, string[]>;
export const optionalChoices: string[];
export const routes: string[];
export const requirements: string[];
export function requiredConfig(provider: string, protocol: string, jit: boolean): string[];
export const sampleRoutes: Record<string,string>;

export declare const COMPLIANCE_DISCLAIMER: string;

export const libraries: { library: string; links: { ref: string; baseline: string[] }[] }[];
export function validateLibrary(library: { library: string; links: { ref: string; baseline: string[] }[] }): void;
export const policyTypes: { type: string; requirements: string[] }[];
export function suggestPolicyType(title: string): string;
export function validatePolicyTypes(types: { type: string; requirements: string[] }[]): void;

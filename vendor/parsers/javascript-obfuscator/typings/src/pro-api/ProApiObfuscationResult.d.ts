import { TIdentifierNamesCache } from '../types/TIdentifierNamesCache';
import { IProObfuscationResult, IProObfuscationResultInit } from '../interfaces/pro-api/IProApiClient';
export declare class ProApiObfuscationResult implements IProObfuscationResult {
    private readonly obfuscatedCode;
    private readonly sourceMapValue;
    private readonly identifierNamesCache;
    constructor({ code, sourceMap, identifierNamesCache }: IProObfuscationResultInit);
    getObfuscatedCode(): string;
    getSourceMap(): string;
    getIdentifierNamesCache(): TIdentifierNamesCache;
    toString(): string;
}

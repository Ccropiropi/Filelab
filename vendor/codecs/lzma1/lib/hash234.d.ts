/**
 * Hash tables of the last positions of 2-, 3- and 4-byte sequences.
 *
 * Ported from XZ for Java (0BSD), `src/org/tukaani/xz/lz/Hash234.java` and
 * `CRC32Hash.java` (the table itself comes from `crc32.ts`), by Lasse
 * Collin and Igor Pavlov.
 */
export declare class Hash234 {
    private readonly hash4Mask;
    private readonly hash2Table;
    private readonly hash3Table;
    private readonly hash4Table;
    private hash2Value;
    private hash3Value;
    private hash4Value;
    constructor(dictSize: number);
    calcHashes(buf: Uint8Array, off: number): void;
    getHash2Pos(): number;
    getHash3Pos(): number;
    getHash4Pos(): number;
    updateTables(pos: number): void;
    clear(): void;
    normalize(offset: number): void;
}

import * as ESTree from 'estree';
import { IObfuscatingGuard } from '../../../interfaces/node-transformers/preparing-transformers/obfuscating-guards/IObfuscatingGuard';
import { IOptions } from '../../../interfaces/options/IOptions';
import { ObfuscatingGuardResult } from '../../../enums/node/ObfuscatingGuardResult';
export declare class VMConditionalCommentObfuscatingGuard implements IObfuscatingGuard {
    private static readonly vmConditionalCommentRegExp;
    private ignoreRangeEnd?;
    private readonly options;
    constructor(options: IOptions);
    static isVMConditionalComment(comment: ESTree.Comment): boolean;
    static collectMarkedRanges(programNode: ESTree.Node): [number, number][];
    private static isTargetKindNode;
    private static containsFunctionTarget;
    private static hasVMLeadingComment;
    private static markedTargetRangeEnd;
    check(node: ESTree.Node): ObfuscatingGuardResult;
}

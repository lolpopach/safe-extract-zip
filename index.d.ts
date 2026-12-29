/** `Buffer`, or `Uint8Array` in a project without `@types/node`. */
type Bytes = typeof globalThis extends { Buffer: { isBuffer (value: any): value is infer B } } ? B : Uint8Array;

declare namespace extract {
  /** One entry, with the field names yauzl uses. Changes to `fileName` or `externalFileAttributes` made in `onEntry` are honoured and checked again. */
  interface Entry {
    fileName: string;
    readonly uncompressedSize: number;
    readonly compressedSize: number;
    readonly crc32: number;
    /** 0 is stored, 8 is deflate. Nothing else is accepted. */
    readonly compressionMethod: number;
    /** The Unix mode, if any, is in the upper 16 bits. */
    externalFileAttributes: number;
    readonly internalFileAttributes: number;
    readonly versionMadeBy: number;
    readonly versionNeededToExtract: number;
    readonly generalPurposeBitFlag: number;
    readonly lastModFileTime: number;
    readonly lastModFileDate: number;
    readonly fileNameLength: number;
    readonly extraFieldLength: number;
    readonly fileCommentLength: number;
    readonly extraFields: { id: number; data: Bytes }[];
    readonly fileComment: string;
    readonly comment: string;
    readonly relativeOffsetOfLocalHeader: number;
    getLastModDate(): Date;
    isEncrypted(): boolean;
    isCompressed(): boolean;
  }

  /** Not yauzl's class: there is no `close()`. Throw from `onEntry` to stop. */
  interface ZipFile {
    readonly entryCount: number;
    /** The position of this entry in the archive, from 1. Skipped `__MACOSX` entries count. */
    readonly entriesRead: number;
    readonly fileSize: number;
    readonly comment: string;
  }

  interface Options {
    /** Absolute path. Created if it does not exist. */
    dir: string;
    /** Mode for directories the archive gives no mode for. Default 0o755. */
    defaultDirMode?: number;
    /** Mode for files the archive gives no mode for. Default 0o644. */
    defaultFileMode?: number;
    /** Called before each entry is written. Throw to stop. If it returns a promise, the extraction waits for it. */
    onEntry?: (entry: Entry, zipfile: ZipFile) => void | Promise<void>;
    /** Stops the extraction. Files finished before that stay. */
    signal?: AbortSignal;
    /** Files, links and directories, implied parents included. Default 200,000. */
    maxEntries?: number;
    /** Total uncompressed bytes. Default 16 GiB. */
    maxSize?: number;
    /** Uncompressed bytes divided by archive bytes. Only applied above 256 MiB. Default 200. */
    maxRatio?: number;
  }

  /** Errors thrown for archives that are refused carry one of these as `code`. */
  type ErrorCode = 'ERR_ZIP_INVALID' | 'ERR_ZIP_UNSAFE' | 'ERR_ZIP_LIMIT' | 'ERR_ZIP_UNSUPPORTED';
}

/** Extracts a zip file, given as a path or as its bytes, into `opts.dir`. */
declare function extract(file: string | Uint8Array, opts: extract.Options): Promise<void>;

export = extract;

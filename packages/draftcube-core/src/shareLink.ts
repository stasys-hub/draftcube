import { type DiagramDocument, diagramDocumentSchema } from './schema/diagram.js';

/** URL hash fragment prefix used for stateless Draftcube snapshot links (ADR-0010). */
export const SHARE_HASH_PREFIX = '#s=';

/** Current snapshot wire format version tag. */
export const SHARE_FORMAT_VERSION = 'v1';

/** Soft URL length threshold above which chat clients may truncate shared links. */
export const SOFT_URL_WARNING_CHARS = 8_000;

/** Hard cap on encoded payload characters (`v1.<base64url>`) on both encode and decode. */
export const MAX_ENCODED_CHARS = 32_768;

/** Hard cap on decompressed UTF-8 JSON bytes (256 KiB) to guard against decompression bombs. */
export const MAX_DECOMPRESSED_BYTES = 262_144;

const BASE64URL_REGEX = /^[A-Za-z0-9_-]+$/;

/** Options controlling diagram preparation prior to URL snapshot encoding. */
export interface EncodeSnapshotOptions {
  /** When true, drops all embedded custom icons and remaps affected nodes to `core:server`. */
  stripCustomIcons?: boolean;
}

/** Result returned by {@link encodeDiagramSnapshot}. */
export interface EncodedSnapshotResult {
  /** Versioned encoded payload (`v1.<base64url>`). */
  payload: string;
  /** Full URL hash fragment (`#s=v1.<base64url>`). */
  fragment: string;
  /** Character length of `payload`. */
  encodedChars: number;
  /** Uncompressed UTF-8 JSON byte length. */
  uncompressedBytes: number;
  /** True when the fragment length exceeds {@link SOFT_URL_WARNING_CHARS}. */
  exceedsSoftLimit: boolean;
  /** Number of unreferenced custom icons pruned automatically. */
  prunedCustomIconCount: number;
  /** Number of referenced custom icons stripped when `stripCustomIcons` is enabled. */
  strippedCustomIconCount: number;
}

const bytesToBase64Url = (bytes: Uint8Array): string => {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const base64UrlToBytes = (encoded: string): Uint8Array => {
  if (!encoded || !BASE64URL_REGEX.test(encoded)) {
    throw new Error('Invalid share link: payload contains illegal base64url characters.');
  }
  const padLength = (4 - (encoded.length % 4)) % 4;
  if (padLength === 3) {
    throw new Error('Invalid share link: malformed base64url length.');
  }
  const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLength);
  let binary: string;
  try {
    binary = atob(base64);
  } catch {
    throw new Error('Invalid share link: failed to decode base64url payload.');
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
};

const concatChunks = (chunks: readonly Uint8Array[], totalBytes: number): Uint8Array => {
  const out = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
};

const compressRawDeflate = async (input: Uint8Array): Promise<Uint8Array> => {
  if (typeof CompressionStream !== 'function') {
    throw new Error(
      'This browser does not support CompressionStream needed for shareable URL links.'
    );
  }
  const stream = new CompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  const writePromise = writer.write(input as Uint8Array<ArrayBuffer>).then(() => writer.close());

  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.byteLength;
    }
  }

  await writePromise;
  return concatChunks(chunks, total);
};

const decompressRawDeflateBounded = async (
  input: Uint8Array,
  maxBytes: number
): Promise<Uint8Array> => {
  if (typeof DecompressionStream !== 'function') {
    throw new Error(
      'This browser does not support DecompressionStream needed to open shared URL links.'
    );
  }

  const stream = new DecompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  // Catch rejection on writer if reader cancels early due to size overflow or corrupt stream.
  const writePromise = writer
    .write(input as Uint8Array<ArrayBuffer>)
    .then(() => writer.close())
    .catch(() => undefined);

  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw new Error(
            `Shared snapshot exceeds maximum decompressed size of ${Math.round(maxBytes / 1024)} KiB.`
          );
        }
        chunks.push(value);
      }
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('maximum decompressed size')) {
      throw error;
    }
    throw new Error('Invalid share link: failed to decompress snapshot payload.');
  } finally {
    await writePromise;
  }

  return concatChunks(chunks, total);
};

/**
 * Extracts the raw versioned snapshot payload (`v1.<base64url>`) from a URL hash string,
 * or returns `null` when the hash is not a Draftcube share snapshot link.
 *
 * @param hash - Raw `window.location.hash` string (e.g. `"#s=v1...."`).
 * @returns Extracted payload string or `null`.
 */
export const extractSharePayloadFromHash = (hash: string): string | null => {
  const trimmed = hash.trim();
  if (trimmed.startsWith(SHARE_HASH_PREFIX)) {
    const payload = trimmed.slice(SHARE_HASH_PREFIX.length).trim();
    return payload.length > 0 ? payload : null;
  }
  return null;
};

/**
 * Encodes a Draftcube v2 `DiagramDocument` into a stateless, compressed URL hash fragment
 * (`#s=v1.<base64url>`) using native `CompressionStream('deflate-raw')`.
 *
 * Automatically prunes unused custom icons and enforces strict compressed and uncompressed
 * size caps per ADR-0010.
 *
 * @param doc - Diagram document to encode.
 * @param options - Optional custom-icon stripping toggle.
 * @returns Encoded payload, fragment, and size telemetry.
 * @throws {Error} When the diagram exceeds size caps or compression is unavailable.
 */
export const encodeDiagramSnapshot = async (
  doc: DiagramDocument,
  options: EncodeSnapshotOptions = {}
): Promise<EncodedSnapshotResult> => {
  const referencedIcons = new Set(doc.items.map((item) => item.icon));
  let prunedCustomIconCount = 0;
  let strippedCustomIconCount = 0;

  let preparedDoc: DiagramDocument;
  if (options.stripCustomIcons) {
    const strippedIds = new Set(doc.customIcons.map((icon) => icon.id));
    for (const icon of doc.customIcons) {
      if (referencedIcons.has(icon.id)) {
        strippedCustomIconCount += 1;
      } else {
        prunedCustomIconCount += 1;
      }
    }
    preparedDoc = {
      ...doc,
      customIcons: [],
      items: doc.items.map((item) =>
        strippedIds.has(item.icon) ? { ...item, icon: 'core:server' } : item
      )
    };
  } else {
    const keptIcons = doc.customIcons.filter((icon) => referencedIcons.has(icon.id));
    prunedCustomIconCount = doc.customIcons.length - keptIcons.length;
    preparedDoc = {
      ...doc,
      customIcons: keptIcons
    };
  }

  const jsonBytes = new TextEncoder().encode(JSON.stringify(preparedDoc));
  if (jsonBytes.byteLength > MAX_DECOMPRESSED_BYTES) {
    throw new Error(
      `Diagram is too large for a shareable link (${Math.round(jsonBytes.byteLength / 1024)} KiB exceeds ${Math.round(MAX_DECOMPRESSED_BYTES / 1024)} KiB limit). Try excluding custom icons or exporting JSON.`
    );
  }

  const compressed = await compressRawDeflate(jsonBytes);
  const payload = `${SHARE_FORMAT_VERSION}.${bytesToBase64Url(compressed)}`;
  if (payload.length > MAX_ENCODED_CHARS) {
    throw new Error(
      `Encoded share link exceeds the ${MAX_ENCODED_CHARS.toLocaleString()} character limit (${payload.length.toLocaleString()} chars). Try excluding custom icons or exporting JSON.`
    );
  }

  const fragment = `${SHARE_HASH_PREFIX}${payload}`;
  return {
    payload,
    fragment,
    encodedChars: payload.length,
    uncompressedBytes: jsonBytes.byteLength,
    exceedsSoftLimit: fragment.length > SOFT_URL_WARNING_CHARS,
    prunedCustomIconCount,
    strippedCustomIconCount
  };
};

/**
 * Decodes and strictly validates a Draftcube URL snapshot payload (`v1.<base64url>` or
 * `#s=v1.<base64url>`) with streaming decompression-bomb protection and Zod v4 validation.
 *
 * @param rawInput - Full URL hash fragment or bare versioned payload.
 * @returns Validated `DiagramDocument`.
 * @throws {Error} On malformed input, unsupported version, size overflow, or schema failure.
 */
export const decodeDiagramSnapshot = async (rawInput: string): Promise<DiagramDocument> => {
  const trimmed = rawInput.trim();
  const payload = trimmed.startsWith(SHARE_HASH_PREFIX)
    ? trimmed.slice(SHARE_HASH_PREFIX.length).trim()
    : trimmed;

  if (payload.length === 0) {
    throw new Error('Invalid share link: empty snapshot payload.');
  }
  if (payload.length > MAX_ENCODED_CHARS) {
    throw new Error(
      `Invalid share link: encoded payload exceeds maximum ${MAX_ENCODED_CHARS.toLocaleString()} characters.`
    );
  }

  const dotIdx = payload.indexOf('.');
  if (dotIdx <= 0) {
    throw new Error('Invalid share link: missing snapshot format version.');
  }

  const version = payload.slice(0, dotIdx);
  if (version !== SHARE_FORMAT_VERSION) {
    throw new Error(`Unsupported share link format version "${version}".`);
  }

  const encodedBody = payload.slice(dotIdx + 1);
  const compressedBytes = base64UrlToBytes(encodedBody);
  const decompressedBytes = await decompressRawDeflateBounded(
    compressedBytes,
    MAX_DECOMPRESSED_BYTES
  );

  let jsonText: string;
  try {
    jsonText = new TextDecoder('utf-8', { fatal: true }).decode(decompressedBytes);
  } catch {
    throw new Error('Invalid share link: decompressed payload is not valid UTF-8.');
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(jsonText);
  } catch {
    throw new Error('Invalid share link: snapshot payload is not valid JSON.');
  }

  const validated = diagramDocumentSchema.safeParse(parsedJson);
  if (!validated.success) {
    const firstIssue = validated.error.issues[0];
    throw new Error(
      `Invalid share link: diagram schema validation failed${firstIssue ? ` (${firstIssue.message})` : ''}.`
    );
  }

  return validated.data;
};

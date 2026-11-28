import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { DOMParser } from '@xmldom/xmldom';
import {
  parseBuffer,
  setMaxExpandedObjectCount,
  setMaxObjectCount,
  setMaxObjectSize,
} from 'bplist-parser';
import { inspectInside, sameItem, type Boundary } from './filesystem.ts';

const MAX_PLIST_BYTES = 512 * 1024;
setMaxObjectSize(MAX_PLIST_BYTES);
setMaxObjectCount(32_000);
setMaxExpandedObjectCount(64_000);

export interface BundleInfo {
  id: string | null;
  version: string | null;
}

function parseXml(data: Buffer): Record<string, unknown> {
  const source = data.toString('utf8');
  if (/<!ENTITY\b/i.test(source)) return {};

  const parser = new DOMParser({
    onError(level, message) {
      if (level !== 'warning') throw new Error(message);
    },
  });
  const root = parser.parseFromString(source, 'text/xml').documentElement;
  const dictionary = root?.children.item(0);
  if (root?.tagName !== 'plist' || dictionary?.tagName !== 'dict') return {};

  const output: Record<string, unknown> = Object.create(null);
  const values = Array.from(dictionary.children);
  for (let i = 0; i + 1 < values.length; i += 2) {
    const key = values[i].textContent;
    if (
      values[i].tagName === 'key' && values[i + 1].tagName === 'string'
      && (key === 'CFBundleIdentifier' || key === 'CFBundleShortVersionString')
    ) {
      output[key] = values[i + 1].textContent;
    }
  }
  return output;
}

export function parseBundleInfo(data: Buffer): BundleInfo {
  try {
    if (data.byteLength > MAX_PLIST_BYTES) throw new Error('Property list exceeds size limit');
    const isBinary = data.subarray(0, 8).toString('ascii') === 'bplist00';
    const contents = isBinary ? parseBuffer<Record<string, unknown>>(data)[0] : parseXml(data);
    const id = contents?.CFBundleIdentifier;
    const version = contents?.CFBundleShortVersionString;
    return {
      id: typeof id === 'string' && id.length <= 255
        && /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(id) ? id : null,
      version: typeof version === 'string' && /^[a-z0-9.+ _-]{1,35}$/i.test(version)
        ? version : null,
    };
  } catch {
    return { id: null, version: null };
  }
}

export async function readBundleInfo(boundary: Boundary, path: string): Promise<BundleInfo> {
  const plist = join(path, 'Contents', 'Info.plist');
  const before = await inspectInside(boundary, plist);
  if (!before?.isFile() || before.size > BigInt(MAX_PLIST_BYTES)) {
    return { id: null, version: null };
  }

  try {
    if (await realpath(plist) !== plist) return { id: null, version: null };
    const handle = await open(plist, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const current = await handle.stat({ bigint: true });
      if (!sameItem(before, current)) return { id: null, version: null };
      const buffer = Buffer.alloc(Number(current.size));
      let offset = 0;
      while (offset < buffer.length) {
        const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
        if (!bytesRead) return { id: null, version: null };
        offset += bytesRead;
      }
      return parseBundleInfo(buffer);
    } finally {
      await handle.close();
    }
  } catch {
    return { id: null, version: null };
  }
}

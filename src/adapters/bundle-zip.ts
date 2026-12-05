import { strToU8, zipSync, type Zippable } from "fflate";

import type { BundleArchivePort, BundleArchiveEntry } from "../ports/export.js";
import { assertSafeArchivePath } from "../domain/portable-bundle.js";

export class FflateBundleArchive implements BundleArchivePort {
  async create(entries: BundleArchiveEntry[]): Promise<Uint8Array> {
    const archive: Zippable = {};
    const seen = new Set<string>();
    for (const entry of [...entries].sort((left, right) => left.path.localeCompare(right.path))) {
      assertSafeArchivePath(entry.path);
      if (seen.has(entry.path)) {
        throw new Error("Duplicate bundle archive path.");
      }
      seen.add(entry.path);
      archive[entry.path] = [strToU8(entry.content), { level: 9, mtime: new Date("1980-01-01T00:00:00.000Z") }];
    }
    return zipSync(archive, { level: 9 });
  }
}

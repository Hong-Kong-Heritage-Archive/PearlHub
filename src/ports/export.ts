export interface BundleArchiveEntry {
  path: string;
  content: string;
}

export interface BundleArchivePort {
  create(entries: BundleArchiveEntry[]): Promise<Uint8Array>;
}

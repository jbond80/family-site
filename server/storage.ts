import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { MEDIA_DIR } from './db.js';

export interface StorageProvider {
  saveBuffer(relPath: string, data: Buffer): Promise<string>;
  saveFile(relPath: string, sourceFilePath: string): Promise<string>;
  getReadStream(relPath: string, options?: { start?: number; end?: number }): fs.ReadStream;
  getFileStat(relPath: string): Promise<fs.Stats>;
  deleteFile(relPath: string | null | undefined): Promise<void>;
  exists(relPath: string): Promise<boolean>;
  resolvePath(relPath: string): string;
}

export const MEDIA_SUBDIRS = ['originals', 'thumbs', 'web', 'large'] as const;

export class LocalDiskStorage implements StorageProvider {
  private root: string;

  constructor(rootDir: string) {
    this.root = path.resolve(rootDir);
    for (const dir of MEDIA_SUBDIRS) {
      fs.mkdirSync(path.join(this.root, dir), { recursive: true });
    }
  }

  resolvePath(relPath: string): string {
    const clean = relPath.replace(/^\/+/, '');
    const full = path.resolve(this.root, clean);
    if (full !== this.root && !full.startsWith(this.root + path.sep)) {
      throw new Error('Invalid storage path');
    }
    return full;
  }

  async saveBuffer(relPath: string, data: Buffer): Promise<string> {
    const target = this.resolvePath(relPath);
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.writeFile(target, data);
    return relPath;
  }

  async saveFile(relPath: string, sourceFilePath: string): Promise<string> {
    const target = this.resolvePath(relPath);
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.copyFile(sourceFilePath, target);
    return relPath;
  }

  getReadStream(relPath: string, options?: { start?: number; end?: number }): fs.ReadStream {
    return fs.createReadStream(this.resolvePath(relPath), options);
  }

  async getFileStat(relPath: string): Promise<fs.Stats> {
    return fsp.stat(this.resolvePath(relPath));
  }

  async deleteFile(relPath: string | null | undefined): Promise<void> {
    if (!relPath) return;
    try {
      await fsp.unlink(this.resolvePath(relPath));
    } catch {
      // Ignore already missing files
    }
  }

  async exists(relPath: string): Promise<boolean> {
    try {
      await fsp.access(this.resolvePath(relPath));
      return true;
    } catch {
      return false;
    }
  }
}

export const storage: StorageProvider = new LocalDiskStorage(MEDIA_DIR);

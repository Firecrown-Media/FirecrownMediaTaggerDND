import { createHash } from 'crypto';
import { readFile } from 'fs/promises';

/**
 * Calculate SHA-256 hash of file content for duplicate detection
 */
export async function calculateFileHash(filePath: string): Promise<string> {
  try {
    const fileBuffer = await readFile(filePath);
    const hash = createHash('sha256');
    hash.update(fileBuffer);
    return hash.digest('hex');
  } catch (error) {
    console.error('Error calculating file hash:', error);
    throw new Error('Failed to calculate file hash');
  }
}

/**
 * Calculate hash from buffer (for uploaded files)
 */
export function calculateBufferHash(buffer: Buffer): string {
  const hash = createHash('sha256');
  hash.update(buffer);
  return hash.digest('hex');
}
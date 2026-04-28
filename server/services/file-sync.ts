import fs from 'fs';
import path from 'path';
import { mkdir } from 'fs/promises';

interface SyncResult {
  success: boolean;
  photoId: number;
  filename: string;
  error?: string;
}

export class FileSyncService {
  private deploymentUrl: string;
  private uploadsDir: string;
  private thumbnailsDir: string;

  constructor() {
    // Auto-detect deployment URL from environment or use default
    this.deploymentUrl = process.env.DEPLOYMENT_URL || 'https://your-app.replit.app';
    this.uploadsDir = path.join(process.cwd(), 'uploads', 'photos');
    this.thumbnailsDir = path.join(process.cwd(), 'uploads', 'thumbnails');
  }

  async ensureDirectoriesExist(): Promise<void> {
    await mkdir(this.uploadsDir, { recursive: true });
    await mkdir(this.thumbnailsDir, { recursive: true });
  }

  async downloadFile(url: string, localPath: string): Promise<boolean> {
    try {
      const response = await fetch(url);
      if (!response.ok) {
        console.log(`File not found at ${url}: ${response.status}`);
        return false;
      }

      const buffer = await response.arrayBuffer();
      await fs.promises.writeFile(localPath, Buffer.from(buffer));
      console.log(`Downloaded: ${path.basename(localPath)}`);
      return true;
    } catch (error) {
      console.error(`Failed to download ${url}:`, error);
      return false;
    }
  }

  async syncPhotoFile(photoId: number, filename: string): Promise<SyncResult> {
    try {
      await this.ensureDirectoriesExist();

      const originalPath = path.join(this.uploadsDir, filename);
      const thumbnailPath = path.join(this.thumbnailsDir, filename);

      // Check if files already exist locally
      const originalExists = fs.existsSync(originalPath);
      const thumbnailExists = fs.existsSync(thumbnailPath);

      if (originalExists && thumbnailExists) {
        return { success: true, photoId, filename, error: 'Files already exist locally' };
      }

      let downloadedAny = false;

      // Download original if missing
      if (!originalExists) {
        const originalUrl = `${this.deploymentUrl}/api/photos/${photoId}/original`;
        const downloaded = await this.downloadFile(originalUrl, originalPath);
        if (downloaded) downloadedAny = true;
      }

      // Download thumbnail if missing
      if (!thumbnailExists) {
        const thumbnailUrl = `${this.deploymentUrl}/api/photos/${photoId}/thumbnail`;
        const downloaded = await this.downloadFile(thumbnailUrl, thumbnailPath);
        if (downloaded) downloadedAny = true;
      }

      return {
        success: downloadedAny,
        photoId,
        filename,
        error: downloadedAny ? undefined : 'No files were downloaded'
      };

    } catch (error) {
      return {
        success: false,
        photoId,
        filename,
        error: error.message
      };
    }
  }

  async syncMultiplePhotos(photos: Array<{ id: number; filename: string }>): Promise<SyncResult[]> {
    console.log(`Starting sync for ${photos.length} photos from ${this.deploymentUrl}`);
    
    const results = await Promise.all(
      photos.map(photo => this.syncPhotoFile(photo.id, photo.filename))
    );

    const successful = results.filter(r => r.success).length;
    console.log(`Sync complete: ${successful}/${photos.length} photos downloaded`);

    return results;
  }

  setDeploymentUrl(url: string): void {
    this.deploymentUrl = url;
  }
}

export const fileSyncService = new FileSyncService();
import { db } from '../db';
import { photos } from '@shared/schema';
import { eq, and, lt } from 'drizzle-orm';
import fs from 'fs';
import path from 'path';

export class TrashCleanupService {
  private static instance: TrashCleanupService;
  private cleanupInterval: NodeJS.Timeout | null = null;

  private constructor() {}

  static getInstance(): TrashCleanupService {
    if (!TrashCleanupService.instance) {
      TrashCleanupService.instance = new TrashCleanupService();
    }
    return TrashCleanupService.instance;
  }

  /**
   * Start the automatic cleanup process
   * Runs every 24 hours to check for photos older than 30 days in trash
   */
  startAutomaticCleanup(): void {
    if (this.cleanupInterval) {
      return; // Already running
    }

    console.log('Starting automatic trash cleanup service...');
    
    // Run cleanup immediately on startup
    this.performCleanup();
    
    // Schedule cleanup every 24 hours (86400000 ms)
    this.cleanupInterval = setInterval(() => {
      this.performCleanup();
    }, 24 * 60 * 60 * 1000);

    console.log('Automatic trash cleanup scheduled every 24 hours');
  }

  /**
   * Stop the automatic cleanup process
   */
  stopAutomaticCleanup(): void {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
      console.log('Automatic trash cleanup service stopped');
    }
  }

  /**
   * Perform the actual cleanup of photos older than 30 days in trash
   */
  async performCleanup(): Promise<{ deletedCount: number; errors: string[] }> {
    console.log('🗑️ Starting trash cleanup process...');
    
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const errors: string[] = [];
    let deletedCount = 0;

    try {
      // Find photos that are trashed and older than 30 days
      const photosToDelete = await db
        .select()
        .from(photos)
        .where(
          and(
            eq(photos.status, 'trashed'),
            lt(photos.trashedAt, thirtyDaysAgo)
          )
        );

      console.log(`Found ${photosToDelete.length} photos eligible for permanent deletion`);

      for (const photo of photosToDelete) {
        try {
          // Delete physical files
          await this.deletePhysicalFiles(photo.filePath, photo.thumbnailPath);
          
          // Delete database record
          await db.delete(photos).where(eq(photos.id, photo.id));
          
          deletedCount++;
          console.log(`✓ Permanently deleted photo: ${photo.originalName} (ID: ${photo.id})`);
        } catch (error) {
          const errorMsg = `Failed to delete photo ${photo.originalName} (ID: ${photo.id}): ${error.message}`;
          console.error('✗', errorMsg);
          errors.push(errorMsg);
        }
      }

      console.log(`🗑️ Cleanup complete: ${deletedCount} photos permanently deleted`);
      if (errors.length > 0) {
        console.log(`⚠️ ${errors.length} errors occurred during cleanup`);
      }

    } catch (error) {
      const errorMsg = `Trash cleanup process failed: ${error.message}`;
      console.error('✗', errorMsg);
      errors.push(errorMsg);
    }

    return { deletedCount, errors };
  }

  /**
   * Move a photo to trash (set status to 'trashed' and record trashedAt timestamp)
   */
  async moveToTrash(photoId: number): Promise<boolean> {
    try {
      const result = await db
        .update(photos)
        .set({ 
          status: 'trashed',
          trashedAt: new Date()
        })
        .where(eq(photos.id, photoId))
        .returning();

      if (result.length > 0) {
        console.log(`Photo ${photoId} moved to trash`);
        return true;
      }
      return false;
    } catch (error) {
      console.error(`Failed to move photo ${photoId} to trash:`, error);
      return false;
    }
  }

  /**
   * Restore a photo from trash (set status back to 'needs_review' and clear trashedAt)
   */
  async restoreFromTrash(photoId: number): Promise<boolean> {
    try {
      const result = await db
        .update(photos)
        .set({ 
          status: 'needs_review',
          trashedAt: null
        })
        .where(eq(photos.id, photoId))
        .returning();

      if (result.length > 0) {
        console.log(`Photo ${photoId} restored from trash`);
        return true;
      }
      return false;
    } catch (error) {
      console.error(`Failed to restore photo ${photoId} from trash:`, error);
      return false;
    }
  }

  /**
   * Get count of photos in trash
   */
  async getTrashCount(): Promise<number> {
    try {
      const result = await db
        .select({ count: db.$count() })
        .from(photos)
        .where(eq(photos.status, 'trashed'));
      
      return result[0]?.count || 0;
    } catch (error) {
      console.error('Failed to get trash count:', error);
      return 0;
    }
  }

  /**
   * Delete physical files from filesystem
   */
  private async deletePhysicalFiles(filePath: string, thumbnailPath?: string): Promise<void> {
    const filesToDelete = [filePath];
    if (thumbnailPath) {
      filesToDelete.push(thumbnailPath);
    }

    for (const file of filesToDelete) {
      try {
        if (fs.existsSync(file)) {
          fs.unlinkSync(file);
          console.log(`  ✓ Deleted file: ${file}`);
        }
      } catch (error) {
        console.log(`  ⚠️ Could not delete file: ${file} - ${error.message}`);
        // Don't throw error for file deletion failures
      }
    }
  }
}

// Export singleton instance
export const trashCleanupService = TrashCleanupService.getInstance();
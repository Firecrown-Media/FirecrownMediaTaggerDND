import { exiftool } from 'exiftool-vendored';
import type { Tag, Photo } from '@shared/schema';
import { storage } from '../storage';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { ObjectStorageService } from '../objectStorage';

export interface IptcMetadata {
  keywords?: string[];
}

/**
 * Writes IPTC keywords to an image file based on the photo's tags in the database
 * Works with cloud storage: downloads file, modifies IPTC, uploads back
 */
export async function writeIptcTagsToPhoto(photoId: number): Promise<void> {
  let tempFilePath: string | null = null;
  
  try {
    // Get photo details with all related data
    const photo = await storage.getPhoto(photoId);
    if (!photo) {
      throw new Error(`Photo with ID ${photoId} not found`);
    }

    // Skip if no tags to write
    const keywords = photo.tags?.map(tag => tag.name) || [];
    if (keywords.length === 0) {
      console.log(`No tags to write for photo ${photoId}, skipping IPTC write`);
      return;
    }

    // Download file from cloud storage
    const objectStorage = new ObjectStorageService();
    const filename = path.basename(photo.filePath);
    const photoFile = await objectStorage.getPhoto(filename);
    
    if (!photoFile) {
      console.warn(`Photo file not found in cloud storage: ${filename}, skipping IPTC write`);
      return;
    }

    // Download to temporary file
    const [fileBuffer] = await photoFile.download();
    tempFilePath = path.join(os.tmpdir(), `iptc_${Date.now()}_${filename}`);
    fs.writeFileSync(tempFilePath, fileBuffer);

    // Write IPTC keywords to the temporary file
    await writeIptcToFile(tempFilePath, { keywords });
    
    // Read the modified file
    const modifiedBuffer = fs.readFileSync(tempFilePath);
    
    // Upload the modified file back to cloud storage
    const mimeType = photo.mimeType || 'image/jpeg';
    await objectStorage.uploadPhoto(modifiedBuffer, filename, mimeType);
    
    console.log(`Successfully wrote IPTC tags to photo ${photoId} (${photo.filename}): ${keywords.join(', ')}`);
  } catch (error) {
    console.error(`Failed to write IPTC tags to photo ${photoId}:`, error);
    throw error;
  } finally {
    // Clean up temporary file
    if (tempFilePath && fs.existsSync(tempFilePath)) {
      try {
        fs.unlinkSync(tempFilePath);
      } catch (cleanupError) {
        console.warn(`Failed to clean up temp file ${tempFilePath}:`, cleanupError);
      }
    }
  }
}

/**
 * Writes IPTC tags to all photos in the database
 */
export async function writeIptcTagsToAllPhotos(): Promise<{ processedCount: number; failedCount: number }> {
  try {
    // Get all photos (excluding trashed ones)
    const photos = await storage.getPhotos();
    const eligiblePhotos = photos.filter(photo => photo.status !== 'trashed');
    
    console.log(`Starting IPTC tags write for ${eligiblePhotos.length} photos...`);
    
    let successCount = 0;
    let failureCount = 0;
    
    for (const photo of eligiblePhotos) {
      try {
        await writeIptcTagsToPhoto(photo.id);
        successCount++;
      } catch (error) {
        console.error(`Failed to write IPTC tags for photo ${photo.id}:`, error);
        failureCount++;
      }
    }
    
    console.log(`IPTC tags write completed: ${successCount} successful, ${failureCount} failed`);
    
    return { processedCount: successCount, failedCount: failureCount };
  } catch (error) {
    console.error('Failed to write IPTC tags to all photos:', error);
    throw error;
  }
}

/**
 * Writes IPTC metadata to a file using exiftool
 */
async function writeIptcToFile(filePath: string, iptcData: IptcMetadata): Promise<void> {
  const exiftoolTags: Record<string, any> = {};

  // Map our IPTC data to ExifTool field names
  if (iptcData.keywords && iptcData.keywords.length > 0) {
    exiftoolTags['IPTC:Keywords'] = iptcData.keywords;
    exiftoolTags['XMP-dc:Subject'] = iptcData.keywords;
  } else {
    // Clear keywords if empty
    exiftoolTags['IPTC:Keywords'] = '';
    exiftoolTags['XMP-dc:Subject'] = '';
  }

  // Write the metadata to the file
  await exiftool.write(filePath, exiftoolTags);
}

/**
 * Cleanup function to close exiftool process
 */
export async function closeExiftool(): Promise<void> {
  await exiftool.end();
}
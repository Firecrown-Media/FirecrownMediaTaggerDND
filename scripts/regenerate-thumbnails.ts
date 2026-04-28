import { ObjectStorageService } from '../server/objectStorage';
import { db } from '../server/db';
import { photos } from '../shared/schema';
import sharp from 'sharp';

async function regenerateThumbnails() {
  console.log('Starting thumbnail regeneration...');
  
  const objectStorage = new ObjectStorageService();
  
  // Get all photos
  const allPhotos = await db.select().from(photos);
  console.log(`Found ${allPhotos.length} photos to process`);
  
  let success = 0;
  let failed = 0;
  
  for (const photo of allPhotos) {
    try {
      // Get the original photo from cloud storage
      const photoFilename = photo.filePath.split('/').pop();
      if (!photoFilename) {
        console.log(`Skipping photo ${photo.id}: no filename`);
        failed++;
        continue;
      }
      
      const file = await objectStorage.getPhoto(photoFilename);
      if (!file) {
        console.log(`Skipping photo ${photo.id}: original not found in cloud`);
        failed++;
        continue;
      }
      
      // Download the original
      const chunks: Buffer[] = [];
      const stream = await file.download();
      for await (const chunk of stream) {
        chunks.push(Buffer.from(chunk));
      }
      const originalBuffer = Buffer.concat(chunks);
      
      // Generate thumbnail (300x300 at 75% quality)
      const thumbnailBuffer = await sharp(originalBuffer)
        .resize(300, 300, { 
          fit: 'inside',
          withoutEnlargement: true 
        })
        .jpeg({ quality: 75 })
        .toBuffer();
      
      // Upload the new thumbnail (overwrites existing)
      await objectStorage.uploadThumbnail(thumbnailBuffer, photoFilename, 'image/jpeg');
      
      success++;
      if (success % 20 === 0) {
        console.log(`Progress: ${success}/${allPhotos.length} thumbnails regenerated`);
      }
    } catch (error) {
      console.error(`Error processing photo ${photo.id}:`, error);
      failed++;
    }
  }
  
  console.log(`\nThumbnail regeneration complete!`);
  console.log(`Success: ${success}, Failed: ${failed}`);
}

regenerateThumbnails().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
